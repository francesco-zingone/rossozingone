import { DurableObject } from 'cloudflare:workers';

const BOT = /bot|crawl|spider|slurp|preview|fetch|python|curl|wget|httpclient|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|facebookexternalhit|whatsapp|telegram|skype|embedly|chatgpt|gpt|claude|anthropic|perplexity|bytespider|amazonbot|applebot|bingpreview|google-inspectiontool|ahrefs|semrush|mj12|dotbot|petal|yandex|baidu|duckduck/i;
const AZIONI = { calendario: 'Ha aperto il calendario per prenotare', whatsapp: 'Ha cliccato WhatsApp', telefono: 'Ha cliccato il telefono', email: "Ha cliccato l'indirizzo email", modulo: 'Ha inviato il modulo di contatto' };

function cors(origine, env) {
  const ok = env.ORIGINI.split(',').includes(origine);
  return { ok, headers: ok ? { 'Access-Control-Allow-Origin': origine, 'Vary': 'Origin' } : {} };
}

async function impronta(testo) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(testo));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

function dispositivo(ua) {
  const tipo = /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'telefono' : 'computer';
  const sistema = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'altro';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'altro';
  return `${tipo} (${sistema}, ${browser})`;
}

function provenienza(ref, utm) {
  if (utm && utm.utm_source) {
    return `${utm.utm_source}${utm.utm_campaign ? ', campagna ' + utm.utm_campaign : ''}${utm.utm_content ? ' (' + utm.utm_content + ')' : ''}`;
  }
  if (!ref) return 'Diretto (indirizzo scritto, preferiti, app o link senza provenienza)';
  let h = '';
  try { h = new URL(ref).hostname.replace(/^www\./, ''); } catch { return ref; }
  if (h.endsWith('rossozingone.it')) return 'Diretto';
  const noti = [
    [/google\./, 'Google'], [/bing\.com/, 'Bing'], [/duckduckgo/, 'DuckDuckGo'], [/ecosia/, 'Ecosia'],
    [/linkedin\.com|lnkd\.in/, 'LinkedIn'], [/facebook\.com|fb\.com/, 'Facebook'], [/instagram\.com/, 'Instagram'],
    [/chatgpt\.com|openai\.com/, 'ChatGPT'], [/perplexity\.ai/, 'Perplexity'], [/claude\.ai/, 'Claude'],
    [/copilot\.microsoft\.com/, 'Copilot'], [/gemini\.google/, 'Gemini'],
  ];
  for (const [re, nome] of noti) if (re.test(h)) return nome;
  return h;
}

function durata(sec) {
  if (sec == null) return '';
  if (sec < 60) return `${Math.round(sec)} s`;
  return `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`;
}

const ora = ts => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ts);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export default {
  async fetch(request, env) {
    const origine = request.headers.get('Origin') || '';
    const { ok, headers } = cors(origine, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/e' || !ok) return new Response('', { status: 404 });

    const ua = request.headers.get('User-Agent') || '';
    if (!ua || BOT.test(ua)) return new Response('', { status: 204, headers });

    let ev;
    try { ev = JSON.parse(await request.text()); } catch { return new Response('', { status: 400, headers }); }
    if (!ev || typeof ev.p !== 'string' || ev.p.length > 500) return new Response('', { status: 400, headers });

    // Impronta della visita: stessa rete + stesso browser, nella stessa giornata.
    // L'indirizzo IP non viene salvato: serve solo a calcolare l'impronta, che è irreversibile.
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const giorno = new Date().toISOString().slice(0, 10);
    const chiave = await impronta(`${ip}|${ua}|${giorno}|${env.SALE}`);

    const consenso = ev.c === true;
    const cf = request.cf || {};
    const dati = {
      t: ev.t, p: ev.p, a: ev.a, d: ev.d, r: typeof ev.r === 'string' ? ev.r.slice(0, 500) : '', ts: Date.now(), consenso,
      dispositivo: dispositivo(ua),
      luogo: consenso ? [cf.city, cf.region, cf.country].filter(Boolean).join(', ') : '',
      rete: consenso ? (cf.asOrganization || '') : '',
    };
    const stub = env.VISITA.get(env.VISITA.idFromName(chiave));
    await stub.registra(dati);
    return new Response('', { status: 204, headers });
  },
};

export class Visita extends DurableObject {
  async registra(e) {
    const v = (await this.ctx.storage.get('v')) || { inizio: e.ts, pagine: [], azioni: [], consenso: false };
    if (v.pagine.length > 300) return; // protezione
    v.fine = e.ts;
    v.dispositivo = v.dispositivo || e.dispositivo;
    if (e.consenso) { v.consenso = true; v.luogo = e.luogo || v.luogo; v.rete = e.rete || v.rete; }
    if (e.t === 'pv') {
      if (!v.pagine.length) {
        v.ref = e.r || '';
        try { const q = new URL(e.p, 'https://rossozingone.it').searchParams; const u = {}; for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) if (q.get(k)) u[k] = q.get(k); v.utm = u; } catch {}
      }
      v.pagine.push({ p: e.p.split('?')[0], ts: e.ts, d: null });
    } else if (e.t === 'leave') {
      // Il tempo arriva anche più volte (cambio scheda, chiusura): si tiene il più lungo.
      const ultima = [...v.pagine].reverse().find(x => x.p === e.p.split('?')[0]);
      if (ultima && typeof e.d === 'number' && e.d >= 0 && e.d < 86400) ultima.d = Math.max(ultima.d || 0, e.d);
    } else if (e.t === 'azione' && AZIONI[e.a]) {
      v.azioni.push({ a: e.a, p: e.p.split('?')[0], ts: e.ts });
    }
    if (!v.pagine.length) return; // nessuna pagina vista: niente visita
    await this.ctx.storage.put('v', v);
    const minuti = Number(this.env.MINUTI_FINE_VISITA || 30);
    await this.ctx.storage.setAlarm(Date.now() + minuti * 60 * 1000);
  }

  async alarm() {
    const v = await this.ctx.storage.get('v');
    await this.ctx.storage.deleteAll();
    if (!v || !v.pagine.length) return;

    const da = provenienza(v.ref, v.utm);
    const prima = v.pagine[0].p;
    const minuti = Math.max(1, Math.round(((v.fine || v.inizio) - v.inizio) / 60000));
    const oggetto = `Visita: ${prima} · ${da.split(' (')[0]}${v.luogo ? ' · ' + v.luogo.split(',')[0] : ''}${v.azioni.length ? ' · ' + v.azioni.length + ' azion' + (v.azioni.length > 1 ? 'i' : 'e') : ''}`;

    const righe = [
      ['Quando', `${ora(v.inizio)}, circa ${minuti} min, ${v.pagine.length} ${v.pagine.length === 1 ? 'pagina' : 'pagine'}`],
      ['Da dove arriva', da],
      ['Dispositivo', v.dispositivo],
    ];
    if (v.consenso) {
      if (v.luogo) righe.push(['Luogo (approssimativo)', v.luogo]);
      if (v.rete) righe.push(['Rete', v.rete]);
    } else {
      righe.push(['Consenso', 'Non ha accettato i cookie: luogo e rete non vengono raccolti']);
    }
    const tab = righe.map(([k, x]) => `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">${esc(k)}</td><td style="padding:4px 0">${esc(x)}</td></tr>`).join('');
    const percorso = v.pagine.map(x => `<li>${esc(x.p)}${x.d != null ? ` <span style="color:#666">(${esc(durata(x.d))})</span>` : ''}</li>`).join('');
    const azioni = v.azioni.length ? `<h3 style="font-size:15px;margin:20px 0 6px">Cosa ha fatto</h3><ul>${v.azioni.map(x => `<li><strong>${esc(AZIONI[x.a])}</strong> <span style="color:#666">da ${esc(x.p)}, ${esc(ora(x.ts))}</span></li>`).join('')}</ul>` : '';
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1a2332;max-width:600px">
<table style="border-collapse:collapse">${tab}</table>
<h3 style="font-size:15px;margin:20px 0 6px">Percorso</h3><ol>${percorso}</ol>${azioni}
<p style="color:#999;font-size:12px;margin-top:24px">Mail automatica, una per visita, inviata 30 minuti dopo l'ultima pagina vista. Le tue visite sono escluse se hai aperto una volta il sito con ?io=1 da quel browser.</p></div>`;

    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${this.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.env.MITTENTE, to: [this.env.DESTINATARIO], subject: oggetto, html }),
    });
    if (!r.ok) console.log('Resend errore', r.status, await r.text());
  }
}
