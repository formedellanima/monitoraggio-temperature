import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as K from '../docs/calcoli.js';
import { estrai, salva } from '../raccolta/raccogli.mjs';
import { imposta } from '../raccolta/imposta-soglia.mjs';

// Finto Shelly: temperature decise dal test, rete accendibile e spegnibile.
function shelly({ kvs = null, config = null } = {}) {
  const w = { t: { 100: 20, 101: 20 }, rete: true, push: [], ping: [], kvs, sveglie: 0, inVolo: 0, maxInVolo: 0 };
  let tick; const attese = [];
  const Shelly = {
    getComponentStatus: (_, id) => (id in w.t ? { id, tC: w.t[id] } : null),
    call(m, p, cb) {
      w.maxInVolo = Math.max(w.maxInVolo, ++w.inVolo);
      attese.push(() => {
        w.inVolo--;
        cb ??= () => {};
        if (m === 'KVS.Get') return w.kvs ? cb({ value: w.kvs }, 0) : cb(undefined, -105);
        if (m === 'KVS.Set') { w.kvs = p.value; return cb({}, 0); }
        if (!w.rete) return cb(undefined, -114);
        if (p.url === 'https://ntfy.sh/') w.push.push(JSON.parse(p.body));
        else if (p.url.startsWith('hc')) w.ping.push(p.url);
        else if (p.url === 'gh') w.sveglie++;
        else if (p.url === 'cfg') return cb({ code: 200, body: config }, 0);
        cb({ code: 200 }, 0);
      });
    },
  };
  const src = readFileSync(new URL('../shelly/allarme.js', import.meta.url), 'utf8')
    .replace('ntfy: ""', 'ntfy: "canale"').replace('controllo: ""', 'controllo: "hc"').replace('config: ""', 'config: "cfg"')
    .replace('github: ""', 'github: "gh"').replace('tokenGithub: ""', 'tokenGithub: "x"')
    .replace(/min: [-\d.]+, preavviso: [\d.]+, max: [\d.]+/, 'min: 10, preavviso: 2, max: 40'); // soglie fisse per le prove
  vm.runInNewContext(src, { Shelly, Timer: { set: (_, __, f) => { tick = f; } }, print() {} });
  const svuota = () => { while (attese.length) attese.shift()(); };
  svuota();
  w.passa = (n) => { for (let i = 0; i < n; i++) { tick(); svuota(); } };
  w.titoli = () => w.push.map((p) => p.title);
  return w;
}

test('freddo: preavviso, allarme dopo 3 minuti, ripetizione, rientro', () => {
  const s = shelly(); s.passa(5); assert.deepEqual(s.push, []);
  s.t[101] = 11.5; s.passa(2); assert.equal(s.push.length, 0);
  s.passa(1); assert.match(s.push[0].title, /Attenzione/);
  s.t[101] = 9.9; s.passa(3);
  assert.match(s.push[1].title, /ALLARME FREDDO/); assert.equal(s.push[1].priority, 5);
  s.passa(14); assert.equal(s.push.length, 2);
  s.passa(1); assert.equal(s.push.length, 3);
  assert.ok(s.ping.at(-1).endsWith('/fail'));
  s.t[101] = 10.3; s.passa(1); assert.equal(s.push.length, 3); // dentro l'isteresi
  s.t[101] = 20; s.passa(1); assert.match(s.push[3].title, /Rientrato/);
  s.passa(6); assert.equal(s.ping.at(-1), 'hc');
  assert.ok(s.maxInVolo <= 5);
});
test('un picco di un minuto non allarma', () => {
  const s = shelly(); for (let i = 0; i < 10; i++) { s.t[100] = 5; s.passa(1); s.t[100] = 20; s.passa(1); }
  assert.deepEqual(s.push, []);
});
test('caldo', () => { const s = shelly(); s.t[100] = 41; s.passa(3); assert.match(s.push[0].title, /CALDO/); });
test('rete assente: l\'allarme resta in coda e parte al ritorno', () => {
  const s = shelly(); s.rete = false; s.t[100] = 3; s.passa(10); assert.equal(s.push.length, 0);
  s.rete = true; s.passa(1); assert.deepEqual(s.titoli(), ['ALLARME FREDDO: Serra Tulsi']);
});
test('sonde: una guasta, tutte guaste, valore 85, ripristino', () => {
  const s = shelly(); s.t[100] = null; s.passa(5); assert.match(s.push[0].title, /Una sonda/);
  s.passa(30); assert.equal(s.push.length, 1);
  s.t[101] = 85; s.passa(5); assert.match(s.push[1].title, /SONDA GUASTA/);
  s.t[100] = s.t[101] = 20; s.passa(1); assert.match(s.push[2].title, /ripristinata/);
});
test('soglie lette da config.json e ricordate al riavvio; config rotta ignorata', () => {
  const s = shelly({ config: readFileSync(new URL('../docs/config.json', import.meta.url), 'utf8').replace(/("id":\s*"serra-tulsi".*?"min":)\s*[-\d.]+/s, '$1 18') });
  s.t[100] = 17; s.passa(6); assert.match(s.push.at(-1).message, /minimo 18\.0/);
  const r = shelly({ kvs: s.kvs, config: '{rotto' }); r.t[100] = 17; r.passa(3); assert.match(r.push[0].title, /FREDDO/);
  assert.ok(s.sveglie > 0);
});
test('locale non urgente: notifica normale, senza seconda strada', () => {
  const s = shelly({ config: '{"locali":[{"id":"serra-tulsi","min":0,"ripeti":360,"urgente":false}]}' });
  s.passa(3); s.t[100] = -3; s.passa(10);
  assert.deepEqual(s.push.map((p) => p.priority), [3]); assert.ok(s.ping.every((p) => p === 'hc'));
});
test('raccolta: sonda più fredda, offline e guaste escluse, giorni ricalcolati', () => {
  const loc = [{ id: 'a', device: 'AA' }, { id: 'b', device: 'bb' }, { id: 'c', device: 'cc' }];
  const ms = Date.parse('2027-01-01T00:07Z');
  const r = estrai([{ id: 'aa', online: 1, status: { 'temperature:100': { tC: 12.34 }, 'temperature:101': { tC: 11 }, 'switch:0': { temperature: { tC: 50 } } } },
    { id: 'bb', online: 0, status: { 'temperature:100': { tC: 9 } } }, { id: 'cc', online: 1, status: { 'temperature:100': { tC: null } } }], loc, ms);
  assert.deepEqual(r, ['2027-01-01T00:07Z,a,11.0']);
  const d = mkdtempSync(join(tmpdir(), 'temp-'));
  salva(d, ['2026-12-31T23:30Z,a,5.0'], Date.parse('2026-12-31T23:30Z')); // è già il 1° gennaio in Italia
  salva(d, r, ms); 
  assert.deepEqual(K.leggiGiorni(readFileSync(join(d, 'giorni.csv'), 'utf8')), [{ giorno: '2027-01-01', locale: 'a', min: 5, media: 8, max: 11, n: 2 }]);
});
test('episodi e stato', () => {
  const m = 15 * 60e3, serie = [12, 9, 8, 11, 9].map((t, i) => ({ ms: i * m, t }));
  const e = K.episodi(serie, { min: 10, max: null });
  assert.deepEqual(e.map((x) => [x.da / m, x.a / m, x.estremo, !!x.aperto]), [[1, 3, 8, false], [4, 4, 9, true]]);
  const l = { min: 10, preavviso: 2, max: 30 };
  assert.deepEqual([9, 11, 20, 31].map((t) => K.stato({ ms: 0, t }, l, 0)), ['freddo', 'attenzione', 'ok', 'caldo']);
  assert.equal(K.stato({ ms: 0, t: 20 }, l, 3 * 36e5), 'vecchio');
});
test('soglie: virgola, "no", valori rifiutati', () => {
  const c = () => ({ locali: [{ id: 'a', min: 10, preavviso: 2, max: 40 }] });
  assert.equal(imposta(c(), 'a', { min: '12,5' }).locali[0].min, 12.5);
  assert.equal(imposta(c(), 'a', { max: 'no' }).locali[0].max, null);
  for (const v of [{ min: 'x' }, { min: '39' }, { min: '99' }]) assert.throws(() => imposta(c(), 'a', v));
});
