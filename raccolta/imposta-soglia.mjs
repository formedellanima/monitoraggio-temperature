// Cambia le soglie di un locale in docs/config.json (usato dal modulo "Cambia soglie").
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function imposta(cfg, id, { min, max, preavviso }) {
  const l = cfg.locali.find((x) => x.id === id);
  if (!l) throw new Error('Locale sconosciuto: ' + id);
  const num = (s, nome) => {
    const v = Number(String(s).trim().replace(',', '.'));
    if (!Number.isFinite(v) || v < -30 || v > 60) throw new Error(`${nome} non valido: ${s}`);
    return v;
  };
  const vuoto = (s) => s == null || String(s).trim() === '';
  if (!vuoto(min)) l.min = num(min, 'Minimo');
  if (!vuoto(max)) l.max = /^no$/i.test(String(max).trim()) ? null : num(max, 'Massimo');
  if (!vuoto(preavviso)) l.preavviso = num(preavviso, 'Preavviso');
  if (l.preavviso < 0) throw new Error('Il preavviso non può essere negativo');
  if (l.max != null && l.max <= l.min + l.preavviso) throw new Error('Il massimo deve superare minimo + preavviso');
  return cfg;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const f = new URL('../docs/config.json', import.meta.url);
  const { LOCALE, MIN, MAX, PREAVVISO } = process.env;
  const cfg = imposta(JSON.parse(readFileSync(f, 'utf8')), LOCALE, { min: MIN, max: MAX, preavviso: PREAVVISO });
  writeFileSync(f, '{\n  "locali": [\n' + cfg.locali.map((l) => '    ' + JSON.stringify(l)).join(',\n') + '\n  ]\n}\n');
}
