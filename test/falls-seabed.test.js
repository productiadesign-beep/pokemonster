// Cachoeiras e vida do fundo d'água: o terreno e os enfeites saem de contas iguais no servidor e no navegador.
const test = require('node:test'), assert = require('node:assert');
const S = require('../shared.js');
const wy = S.ARENAS[S.OPEN].waterY, H = (x, z) => S.heightA(S.OPEN, x, z);
const at = (f, u, v) => [f.x + f.dx * u - f.dz * v, f.z + f.dz * u + f.dx * v];

test('cachoeira: poço fundo na base, paredão a pique e riacho com nascente em cima', () => {
  assert.ok(S.FALLS.length >= 8);
  for (const f of S.FALLS) {
    const top = wy + f.h;
    assert.ok(H(...at(f, 0, 0)) < wy - 2.5, 'poço fundo');
    assert.ok(H(...at(f, S.FALL.lip - 4, 0)) < wy - 1, 'a queda cai dentro d\'água');
    assert.ok(Math.abs(H(...at(f, S.FALL.lip + 8, 0)) - (top - 0.6)) < 0.05, 'leito do riacho na altura da borda');
    assert.ok(Math.abs(H(...at(f, S.FALL.lip + S.FALL.run, 0)) - (top - 1.4)) < 0.05, 'bacia da nascente');
    assert.ok(H(...at(f, S.FALL.lip + 8, 7)) >= top - 0.01 && H(...at(f, S.FALL.lip + 8, -7)) >= top - 0.01, 'margens acima do leito');
    assert.ok(f.h >= 18, 'queda alta');
  }
});

test('cachoeira: não nasce árvore no corredor', () => {
  for (const f of S.FALLS) {
    const cx = Math.floor(f.x / S.CHUNK), cz = Math.floor(f.z / S.CHUNK);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of S.floraChunk(cx + a, cz + b)) assert.ok(!S.fallZone(t.x, t.z), 'árvore no corredor');
  }
});

test('fundo do mar: relevo e zonas variadas, praia intacta', () => {
  const [sx, sz, R] = S.SEA, zones = {}, hs = [];
  for (let x = sx - R; x <= sx + R; x += 11) for (let z = sz - R; z <= sz + R; z += 11) if (Math.hypot(x - sx, z - sz) < R * 0.7) { zones[S.seabedAt(x, z)] = 1; hs.push(H(x, z)); }
  assert.deepStrictEqual(Object.keys(zones).sort(), [...S.SEABED.zones].sort());
  assert.ok(Math.max(...hs) < wy - 1.5, 'nenhum recife fura a água');
  assert.ok(Math.max(...hs) - Math.min(...hs) > 25, 'fundo com relevo');
});

test('vida do fundo: determinística, só em água funda, com cardumes, tocas e bolhas', () => {
  const [sx, sz] = S.SEA, kinds = {};
  for (let cx = Math.floor((sx - 150) / S.CHUNK); cx <= Math.floor((sx + 150) / S.CHUNK); cx++) for (let cz = Math.floor((sz - 150) / S.CHUNK); cz <= Math.floor((sz + 150) / S.CHUNK); cz++) {
    const l = S.seaChunk(cx, cz);
    assert.ok(l.length <= 140, 'bloco leve');
    assert.ok(l.filter(t => t.kind === 'den').length <= 1);
    for (const t of l) { kinds[t.kind] = 1; assert.ok(t.deep >= 3 && Math.abs(H(t.x, t.z) - t.y) < 1e-9); if (t.kind === 'school') assert.ok(t.y + t.up < wy - 1, 'cardume dentro d\'água'); }
  }
  for (const k of ['coral', 'kelp', 'grass', 'boulder', 'anemone', 'fan', 'brain', 'tube', 'den', 'school', 'vent']) assert.ok(kinds[k], 'falta ' + k);
  assert.deepStrictEqual(S.seaChunk(0, 11), S.seaChunk(0, 11));
  assert.strictEqual(S.seaChunk(0, 0).length, 0, 'acampamento: terra firme, nada de fundo');
});
