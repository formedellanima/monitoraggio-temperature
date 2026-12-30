// Calcoli condivisi fra app, raccolta dati e test.
const FMT_GIORNO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' });
export const giornoRoma = (ms) => FMT_GIORNO.format(ms);
export const PASSO_MAX = 90 * 60e3; // oltre 90 minuti senza dati c'è un buco

// "2026-12-30T12:07Z,serra-tulsi,14.2"
export function leggiLetture(testo) {
  return testo.split('\n').flatMap((r) => {
    const [quando, locale, t] = r.trim().split(',');
    const ms = Date.parse(quando), v = parseFloat(t);
    return Number.isFinite(ms) && Number.isFinite(v) ? [{ ms, locale, t: v }] : [];
  });
}

// "2026-12-30,serra-tulsi,min,media,max,letture"
export function leggiGiorni(testo) {
  return testo.split('\n').flatMap((r) => {
    const [giorno, locale, min, media, max, n] = r.trim().split(',');
    return /^\d{4}-\d\d-\d\d$/.test(giorno) ? [{ giorno, locale, min: +min, media: +media, max: +max, n: +n }] : [];
  });
}

export function statistiche(serie) {
  if (!serie.length) return null;
  let min = serie[0], max = serie[0], somma = 0;
  for (const p of serie) { if (p.t < min.t) min = p; if (p.t > max.t) max = p; somma += p.t; }
  return { min, max, media: somma / serie.length, n: serie.length };
}

export function perGiorno(letture) {
  const m = new Map();
  for (const p of letture) {
    const k = giornoRoma(p.ms) + ',' + p.locale;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p);
  }
  return [...m].map(([k, serie]) => {
    const [giorno, locale] = k.split(','), s = statistiche(serie);
    return { giorno, locale, min: s.min.t, media: s.media, max: s.max.t, n: s.n };
  });
}

// Periodi fuori soglia; un buco nei dati chiude il periodo.
export function episodi(serie, { min, max }) {
  const out = [];
  let e = null, prec = null;
  for (const p of serie) {
    const tipo = p.t < min ? 'freddo' : max != null && p.t > max ? 'caldo' : null;
    const buco = prec && p.ms - prec.ms > PASSO_MAX;
    if (e && !buco) e.a = p.ms;
    if (e && (buco || tipo !== e.tipo)) { out.push(e); e = null; }
    if (tipo && !e) e = { tipo, da: p.ms, a: p.ms, estremo: p.t };
    if (e) e.estremo = tipo === 'freddo' ? Math.min(e.estremo, p.t) : Math.max(e.estremo, p.t);
    prec = p;
  }
  if (e) out.push({ ...e, aperto: true });
  return out;
}

export function stato(ultima, l, adesso) {
  if (!ultima) return 'assente';
  if (adesso - ultima.ms > PASSO_MAX) return 'vecchio';
  if (ultima.t < l.min) return 'freddo';
  if (l.max != null && ultima.t > l.max) return 'caldo';
  if (l.preavviso > 0 && ultima.t < l.min + l.preavviso) return 'attenzione';
  return 'ok';
}
