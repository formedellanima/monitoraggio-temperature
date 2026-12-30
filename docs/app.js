import { leggiLetture, leggiGiorni, statistiche, perGiorno, episodi, stato, giornoRoma, PASSO_MAX } from './calcoli.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const q = new URLSearchParams(location.search);
const demo = q.has('demo');
const ORA = 36e5, GIORNO = 24 * ORA;
const PERIODI = { '24h': ['24 ore', GIORNO], '7g': ['7 giorni', 7 * GIORNO], '30g': ['30 giorni', 30 * GIORNO], '1a': ['1 anno', 365 * GIORNO] };
const NOMI = { ok: ['Regolare', 'ok'], attenzione: ['Vicina al minimo', 'att'], freddo: ['Troppo freddo', 'male'], caldo: ['Troppo caldo', 'male'], vecchio: ['Non aggiornato', 'att'], assente: ['Nessun dato', 'att'] };
const tz = { timeZone: 'Europe/Rome' };
const g1 = (n) => n.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace('-', '\u2212') + ' °C';
const quando = (ms) => new Date(ms).toLocaleString('it-IT', { ...tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const soloGiorno = (ms) => new Date(ms).toLocaleDateString('it-IT', { ...tz, day: 'numeric', month: 'short' });
const msGiorno = (g) => Date.parse(g + 'T12:00Z');
const durata = (ms) => { const m = Math.round(ms / 6e4); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

// Su GitHub Pages l'indirizzo è UTENTE.github.io/REPO
const [utente] = location.hostname.split('.'), repo = location.pathname.split('/')[1];
const suPages = location.hostname.endsWith('.github.io');
const base = suPages ? `https://raw.githubusercontent.com/${utente}/${repo}/dati/` : 'dati/';

let locali = [], letture = [], giorni = [], adesso = Date.now(), scelto = q.get('locale'), periodo = '24h';

function simula() {
  const passo = 15 * 6e4, base = { 'serra-tulsi': [17, 3], 'serra-orchidee': [20, 2.5], stalla: [9, 3], 'casa-comune': [6, 5], scuola: [17, 2.5], asilo: [17.5, 2.5] };
  const out = [], fine = Math.floor(adesso / passo) * passo;
  for (const [id, [m, a]] of Object.entries(base)) for (let i = 365 * 96; i >= 0; i--) {
    const ms = fine - i * passo, d = ms / GIORNO;
    const esterna = ['casa-comune', 'stalla'].includes(id) ? 9 * Math.sin((d - 110) / 365 * 2 * Math.PI) + 5 : 0;
    let t = m + esterna + a * Math.sin((d % 1 - 0.35) * 2 * Math.PI) + Math.sin(d * 1.7 + m) + 0.3 * Math.sin(i * 12.9898);
    if (id === 'serra-tulsi' && i > 20 && i < 40) t -= 9 * Math.sin((i - 20) / 20 * Math.PI); // riscaldamento spento
    if (id === 'asilo' && i > 300 && i < 330) continue; // connessione caduta
    out.push({ ms, locale: id, t: Math.round(t * 10) / 10 });
  }
  return out;
}

async function testo(f) {
  const r = await fetch(base + f, { cache: 'no-cache' });
  if (r.status === 404) return '';
  if (!r.ok) throw new Error('Risposta ' + r.status);
  return r.text();
}

async function carica() {
  adesso = Date.now();
  try {
    locali = (await (await fetch('config.json', { cache: 'no-cache' })).json()).locali;
    if (demo) { letture = simula(); giorni = perGiorno(letture); }
    else {
      const mesi = [...new Set([30, 15, 0].map((g) => new Date(adesso - g * GIORNO).toISOString().slice(0, 7)))];
      const [gg, ...mm] = await Promise.all([testo('giorni.csv'), ...mesi.map((m) => testo(m + '.csv'))]);
      giorni = leggiGiorni(gg); letture = mm.flatMap(leggiLetture).sort((a, b) => a.ms - b.ms);
    }
    if (!locali.some((l) => l.id === scelto)) scelto = locali[0].id;
    disegna();
  } catch (e) {
    $('riepilogo').innerHTML = '<div class="avviso male">Non riesco a scaricare i dati. Controlla la connessione: riprovo fra 5 minuti.</div>';
    console.error(e);
  }
}

const recenti = (id, ms) => letture.filter((p) => p.locale === id && p.ms >= adesso - ms);
// Oltre 30 giorni si usano i riassunti giornalieri
function dati(id) {
  if (periodo !== '1a') return { serie: recenti(id, PERIODI[periodo][1]) };
  const g = giorni.filter((x) => x.locale === id && msGiorno(x.giorno) >= adesso - 365 * GIORNO).sort((a, b) => (a.giorno < b.giorno ? -1 : 1));
  return { giorni: g.map((x) => ({ ...x, ms: msGiorno(x.giorno), t: x.media })) };
}
function riassunto(d) {
  if (d.serie) return statistiche(d.serie);
  if (!d.giorni.length) return null;
  const mn = d.giorni.reduce((a, b) => (b.min < a.min ? b : a)), mx = d.giorni.reduce((a, b) => (b.max > a.max ? b : a));
  const n = d.giorni.reduce((s, x) => s + x.n, 0);
  return { min: { ms: mn.ms, t: mn.min }, max: { ms: mx.ms, t: mx.max }, media: d.giorni.reduce((s, x) => s + x.media * x.n, 0) / n, n };
}

function mini(serie, l) {
  if (serie.length < 2) return '';
  const v = serie.map((p) => p.t), a = Math.min(...v, l.min), b = Math.max(...v, l.min + 1), Y = (t) => 40 - (t - a) / (b - a) * 36;
  const X = (ms) => (ms - adesso + GIORNO) / GIORNO * 240;
  return `<svg class="mini" viewBox="0 0 240 44" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="240" y1="${Y(l.min)}" y2="${Y(l.min)}" stroke="var(--male)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/><path d="${tracciato(serie, X, Y, PASSO_MAX)}" fill="none" stroke="var(--serie)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
function tracciato(serie, X, Y, buco) {
  return serie.map((p, i) => (i && p.ms - serie[i - 1].ms <= buco ? 'L' : 'M') + X(p.ms).toFixed(1) + ' ' + Y(p.t).toFixed(1)).join('');
}

function grafico(d, l) {
  const serie = d.serie ?? d.giorni, box = $('grafico');
  if (!serie.length) { box.innerHTML = '<p class="muto">Nessuna temperatura registrata in questo periodo.</p>'; return; }
  const W = Math.max(300, box.clientWidth), H = W < 560 ? 230 : 300, L = 44, R = 10, T = 14, B = 28;
  const da = adesso - PERIODI[periodo][1], valori = serie.flatMap((p) => (d.giorni ? [p.min, p.max] : [p.t]));
  let a = Math.min(...valori, l.min), b = Math.max(...valori, l.min + 2);
  const passo = [1, 2, 5, 10, 20].find((s) => (b - a) / s <= 6) ?? 20;
  a = Math.floor((a - .3) / passo) * passo; b = Math.ceil((b + .3) / passo) * passo;
  const X = (ms) => L + (ms - da) / (adesso - da) * (W - L - R), Y = (t) => T + (b - t) / (b - a) * (H - T - B);
  let s = '';
  for (let t = a; t <= b; t += passo) s += `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--riga)"/><text x="${L - 6}" y="${Y(t) + 4}" text-anchor="end">${String(t).replace('-', '\u2212')}°</text>`;
  const n = W < 560 ? 3 : 6;
  for (let i = 0; i <= n; i++) {
    const ms = da + (adesso - da) * i / n;
    const e = periodo === '24h' ? new Date(ms).toLocaleTimeString('it-IT', { ...tz, hour: '2-digit', minute: '2-digit' }) : soloGiorno(ms);
    s += `<text x="${X(ms)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n ? 'end' : 'middle'}">${e}</text>`;
  }
  const linea = (t, nome) => (t == null || t > b || t < a ? '' : `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--male)" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${W - R}" y="${Y(t) - 5}" text-anchor="end">${nome} ${g1(t)}</text>`);
  if (d.giorni) for (const p of serie) s += `<line x1="${X(p.ms)}" x2="${X(p.ms)}" y1="${Y(p.max)}" y2="${Y(p.min)}" stroke="var(--banda)" stroke-width="${Math.max(1, (W - L - R) / 365)}"/>`;
  s += `<path d="${tracciato(serie, X, Y, d.giorni ? 1.5 * GIORNO : PASSO_MAX)}" fill="none" stroke="var(--serie)" stroke-width="2" stroke-linejoin="round"/>` + linea(l.min, 'minimo') + linea(l.max, 'massimo');
  s += `<g id="mirino" visibility="hidden"><line y1="${T}" y2="${H - B}" stroke="var(--txt2)"/><circle r="4.5" fill="var(--serie)" stroke="var(--sup)" stroke-width="2"/></g>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Andamento della temperatura, ${PERIODI[periodo][0]}">${s}</svg><div id="punta" hidden></div>${d.giorni ? '<p class="muto">Linea: media del giorno. Fascia chiara: dal minimo al massimo del giorno.</p>' : ''}`;
  const mira = $('mirino'), punta = $('punta');
  const muovi = (ev) => {
    const r = box.getBoundingClientRect(), ms = da + ((ev.clientX - r.left) * W / r.width - L) / (W - L - R) * (adesso - da);
    const p = serie.reduce((x, y) => (Math.abs(y.ms - ms) < Math.abs(x.ms - ms) ? y : x));
    mira.setAttribute('visibility', 'visible');
    mira.firstChild.setAttribute('x1', X(p.ms)); mira.firstChild.setAttribute('x2', X(p.ms));
    mira.lastChild.setAttribute('cx', X(p.ms)); mira.lastChild.setAttribute('cy', Y(p.t));
    punta.hidden = false;
    punta.textContent = d.giorni ? `${soloGiorno(p.ms)}: media ${g1(p.media)}, da ${g1(p.min)} a ${g1(p.max)}` : `${quando(p.ms)}: ${g1(p.t)}`;
    punta.style.left = Math.max(0, Math.min(r.width - punta.offsetWidth, X(p.ms) / W * r.width - punta.offsetWidth / 2)) + 'px';
  };
  box.onpointermove = box.onpointerdown = muovi;
  box.onpointerleave = () => { mira.setAttribute('visibility', 'hidden'); punta.hidden = true; };
}

const tab = (testa, righe) => `<table><thead><tr>${testa.map((x) => `<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${righe.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

function disegna() {
  const ult = letture.at(-1);
  const cards = locali.map((l) => {
    const serie = recenti(l.id, GIORNO), u = letture.findLast((p) => p.locale === l.id), st = stato(u, l, adesso), s = statistiche(serie);
    return { l, u, st, html: `<button class="locale" data-id="${esc(l.id)}" aria-pressed="${l.id === scelto}"><span class="testa"><b>${esc(l.nome)}</b><span class="etichetta ${NOMI[st][1]}">${NOMI[st][0]}</span></span><span class="valore" style="display:block">${u ? g1(u.t) : '–'}</span><span class="muto">${u ? `${st === 'vecchio' ? quando(u.ms) : durata(Math.max(0, adesso - u.ms)) + ' fa'}${s ? ` · 24 h: ${g1(s.min.t)} / ${g1(s.max.t)}` : ''}` : 'Sensore non ancora collegato'}</span>${mini(serie, l)}</button>` };
  });
  const elenco = (x) => x.map((c) => esc(c.l.nome)).join(', ');
  const male = cards.filter((c) => ['freddo', 'caldo'].includes(c.st)), fermi = cards.filter((c) => ['vecchio', 'assente'].includes(c.st)), att = cards.filter((c) => c.st === 'attenzione');
  $('riepilogo').innerHTML = !ult ? '<div class="avviso att">Nessuna temperatura ricevuta finora. <a href="?demo">Guarda l\'app con dati simulati</a></div>'
    : (male.length ? `<div class="avviso male">Fuori soglia: ${elenco(male)}</div>` : '') + (fermi.length ? `<div class="avviso att">Senza dati recenti: ${elenco(fermi)}</div>` : '')
    + (att.length ? `<div class="avviso att">Vicino al minimo: ${elenco(att)}</div>` : '') || '<div class="avviso ok">Tutti i locali sono nelle soglie.</div>';
  $('demo').hidden = !demo;
  $('aggiornato').textContent = ult ? 'Ultima lettura: ' + quando(ult.ms) : '';
  $('locali').innerHTML = cards.map((c) => c.html).join('');

  const l = locali.find((x) => x.id === scelto), d = dati(l.id), s = riassunto(d), nome = PERIODI[periodo][0];
  $('dettaglio').hidden = false;
  $('titolo').textContent = l.nome;
  $('periodi').innerHTML = Object.entries(PERIODI).map(([k, [n]]) => `<button data-p="${k}" aria-pressed="${k === periodo}">${n}</button>`).join('');
  $('soglie').innerHTML = `Allarme sotto ${g1(l.min)}${l.max != null ? ` o sopra ${g1(l.max)}` : ''}${l.preavviso > 0 ? `, preavviso sotto ${g1(l.min + l.preavviso)}` : ''}.`
    + (suPages ? ` <a href="https://github.com/${esc(utente)}/${esc(repo)}/actions/workflows/soglie.yml" target="_blank" rel="noopener">Cambia soglie</a>` : '');
  grafico(d, l);
  const ep = d.serie ? episodi(d.serie, l) : null;
  const fuori = ep ? durata(ep.reduce((t, e) => t + e.a - e.da, 0)) : d.giorni.filter((x) => x.min < l.min || (l.max != null && x.max > l.max)).length + ' giorni';
  const dove = d.serie ? quando : soloGiorno;
  $('numeri').innerHTML = s ? [['Minima', g1(s.min.t), dove(s.min.ms)], ['Media', g1(s.media), nome], ['Massima', g1(s.max.t), dove(s.max.ms)], ['Fuori soglia', fuori, 'con le soglie attuali']]
    .map(([a, b, c]) => `<div><span class="muto">${a}</span><b>${b}</b><span class="muto">${c}</span></div>`).join('') : '';
  $('episodi').innerHTML = !s ? '<p class="muto">Nessun dato.</p>' : ep
    ? (ep.length ? tab(['Inizio', 'Durata', 'Tipo', 'Estremo'], ep.toReversed().slice(0, 50).map((e) => [quando(e.da), e.aperto ? 'in corso' : durata(e.a - e.da), e.tipo, g1(e.estremo)])) : '<p class="muto">Nessuno in questo periodo.</p>')
    : (() => { const f = d.giorni.filter((x) => x.min < l.min || (l.max != null && x.max > l.max)).toReversed(); return f.length ? tab(['Giorno', 'Minima', 'Massima'], f.slice(0, 50).map((x) => [soloGiorno(x.ms), g1(x.min), g1(x.max)])) : '<p class="muto">Nessuno in questo periodo.</p>'; })();
  const righe = (d.serie ? perGiorno(d.serie) : d.giorni).toSorted((a, b) => (a.giorno < b.giorno ? 1 : -1));
  $('tabella').innerHTML = tab(['Giorno', 'Minima', 'Media', 'Massima', 'Letture'], righe.map((x) => [soloGiorno(msGiorno(x.giorno)), g1(x.min), g1(x.media), g1(x.max), x.n]));
  $('confrontoPeriodo').textContent = 'Periodo: ' + nome;
  $('confronto').innerHTML = tab(['Locale', 'Minima', 'Media', 'Massima', 'Escursione'], locali.map((x) => { const r = riassunto(dati(x.id)); return [esc(x.nome), ...(r ? [g1(r.min.t), g1(r.media), g1(r.max.t), g1(r.max.t - r.min.t)] : ['–', '–', '–', '–'])]; }));
}

$('locali').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) { scelto = b.dataset.id; disegna(); $('dettaglio').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' }); } };
$('periodi').onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) { periodo = b.dataset.p; disegna(); } };
$('scarica').onclick = () => {
  const d = dati(scelto), num = (n) => n.toFixed(1).replace('.', ',');
  const csv = d.serie ? ['data e ora;temperatura', ...d.serie.map((p) => new Date(p.ms).toLocaleString('sv-SE', tz) + ';' + num(p.t))]
    : ['giorno;minima;media;massima', ...d.giorni.map((x) => [x.giorno, num(x.min), num(x.media), num(x.max)].join(';'))];
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\ufeff' + csv.join('\n')], { type: 'text/csv' })), download: `${demo ? 'SIMULATI-' : ''}${scelto}-${periodo}-${giornoRoma(adesso)}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
let attesa; addEventListener('resize', () => { clearTimeout(attesa); attesa = setTimeout(() => locali.length && disegna(), 150); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - adesso > 6e4) carica(); });
setInterval(carica, 5 * 6e4);
carica();
