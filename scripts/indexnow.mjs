// Avvisa Bing (e gli altri motori IndexNow) delle pagine nuove, cambiate o tolte.
// Si lancia dopo il push, a sito pubblicato, dentro `npm run sync:ai`.
// Uso a parte: `node scripts/indexnow.mjs` (oppure --prova per vedere l'elenco senza inviare).
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const HOST = 'rossozingone.it';
const DIST = 'dist';
const STATO = '.indexnow-state.json';
const PROVA = process.argv.includes('--prova');

const chiave = readdirSync('public').find(f => /^[0-9a-f]{32}\.txt$/.test(f))?.slice(0, -4);
if (!chiave) { console.error('IndexNow: file della chiave non trovato in public/'); process.exit(1); }

// Pagine da avvisare: solo quelle della sitemap (niente pagine noindex)
const indice = readFileSync(join(DIST, 'sitemap-index.xml'), 'utf8');
const sitemap = [...indice.matchAll(/<loc>[^<]*\/(sitemap-\d+\.xml)<\/loc>/g)].map(m => m[1]);
const urls = sitemap.flatMap(f => [...readFileSync(join(DIST, f), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]));

// Impronta del contenuto: la versione Markdown se c'è (solo testo), altrimenti l'HTML
const impronta = url => {
  const dir = join(DIST, new URL(url).pathname);
  const file = [join(dir, 'index.md'), join(dir, 'index.html')].find(existsSync);
  return file ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
};

const prima = existsSync(STATO) ? JSON.parse(readFileSync(STATO, 'utf8')) : {};
const ora = Object.fromEntries(urls.map(u => [u, impronta(u)]));
const cambiate = urls.filter(u => prima[u] !== ora[u]);
const tolte = Object.keys(prima).filter(u => !(u in ora));
const daInviare = [...cambiate, ...tolte];

if (!daInviare.length) { console.log('IndexNow: nessuna pagina cambiata, niente da inviare.'); process.exit(0); }
console.log(`IndexNow: ${cambiate.length} pagine nuove o cambiate, ${tolte.length} tolte.`);
daInviare.forEach(u => console.log('  ' + u));
if (PROVA) { console.log('Prova: non invio niente.'); process.exit(0); }

// Il file della chiave deve essere già online, altrimenti Bing rifiuta
const online = await fetch(`https://${HOST}/${chiave}.txt`).then(r => r.ok ? r.text() : '').catch(() => '');
if (online.trim() !== chiave) {
  console.error('IndexNow: il file della chiave non è ancora online. Aspetta un minuto che finisca la pubblicazione e lancia: node scripts/indexnow.mjs');
  process.exit(1);
}

const risposta = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: chiave, keyLocation: `https://${HOST}/${chiave}.txt`, urlList: daInviare }),
});
const esito = { 200: 'ricevuto', 202: 'ricevuto, chiave in verifica', 400: 'formato non valido', 403: 'chiave non valida', 422: 'indirizzi o chiave non corrispondono al sito', 429: 'troppe richieste, riprova più tardi' }[risposta.status] || 'risposta inattesa';
console.log(`IndexNow: ${risposta.status} (${esito})`);
if (risposta.status === 200 || risposta.status === 202) writeFileSync(STATO, JSON.stringify(ora, null, 1));
else process.exit(1);
