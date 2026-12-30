// Legge le temperature dal cloud Shelly e le aggiunge ai file del ramo "dati".
// Uso: SHELLY_HOST=... SHELLY_KEY=... node raccolta/raccogli.mjs <cartella dati>
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leggiLetture, leggiGiorni, perGiorno, giornoRoma } from '../docs/calcoli.js';

const valida = (t) => typeof t === 'number' && t >= -50 && t < 85;

// Con più sonde vale la più fredda, come per gli allarmi.
export function estrai(risposta, locali, ms) {
  const quando = new Date(ms).toISOString().slice(0, 16) + 'Z';
  return locali.flatMap((l) => {
    const d = risposta.find((x) => String(x.id).toLowerCase() === l.device.toLowerCase());
    if (!d || !d.online || !d.status) return [];
    const t = Object.entries(d.status).filter(([k]) => /^temperature:1\d\d$/.test(k)).map(([, v]) => v?.tC).filter(valida);
    return t.length ? [`${quando},${l.id},${Math.min(...t).toFixed(1)}`] : [];
  });
}

const leggi = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');

export function salva(cartella, righe, ms) {
  mkdirSync(cartella, { recursive: true });
  const mese = (m) => join(cartella, new Date(m).toISOString().slice(0, 7) + '.csv');
  const file = mese(ms);
  writeFileSync(file, leggi(file) + righe.map((r) => r + '\n').join(''));
  // Ricalcola oggi e ieri (il giorno italiano può stare a cavallo di due file)
  const ieri = ms - 864e5, giorni = new Set([giornoRoma(ms), giornoRoma(ieri)]);
  const file2 = [...new Set([mese(ms - 2 * 864e5), mese(ieri), file])];
  const nuovi = perGiorno(file2.flatMap((f) => leggiLetture(leggi(f)))).filter((g) => giorni.has(g.giorno));
  const fg = join(cartella, 'giorni.csv');
  const vecchi = leggiGiorni(leggi(fg)).filter((g) => !giorni.has(g.giorno));
  writeFileSync(fg, [...vecchi, ...nuovi].map((g) =>
    [g.giorno, g.locale, g.min.toFixed(1), g.media.toFixed(2), g.max.toFixed(1), g.n].join(',') + '\n').join(''));
}

async function main() {
  const { SHELLY_HOST: host, SHELLY_KEY: key } = process.env;
  if (!host || !key) throw new Error('Mancano i segreti SHELLY_HOST e SHELLY_KEY');
  const cfg = JSON.parse(readFileSync(new URL('../docs/config.json', import.meta.url), 'utf8'));
  const locali = cfg.locali.filter((l) => l.device);
  if (!locali.length) throw new Error('Nessun "device" compilato in docs/config.json');
  const righe = [], ms = Date.now();
  for (let i = 0; i < locali.length; i += 10) {
    if (i) await new Promise((r) => setTimeout(r, 1500)); // limite: 1 richiesta al secondo
    const gruppo = locali.slice(i, i + 10);
    const r = await fetch(`https://${host.replace(/^https?:\/\//, '')}/v2/devices/api/get?auth_key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ ids: gruppo.map((l) => l.device), select: ['status'] }),
    });
    if (!r.ok) throw new Error('Il cloud Shelly ha risposto ' + r.status);
    righe.push(...estrai(await r.json(), gruppo, ms));
  }
  if (!righe.length) throw new Error('Nessun dispositivo in linea');
  salva(process.argv[2], righe, ms);
  console.log(`Salvate ${righe.length} temperature su ${locali.length} locali`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
