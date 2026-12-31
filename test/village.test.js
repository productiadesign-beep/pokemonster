// Vila principal (S.VILLAGE, shared.js): pátio plano, espelhos d'água, pontes e o Centro de Combate. Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../shared.js');
const V = S.VILLAGE, O = S.OPEN, wy = S.ARENAS[O].waterY, H = (x, z) => S.heightA(O, x, z);
const at = (r, deg) => [V.x + Math.sin(deg * Math.PI / 180) * r, V.z + Math.cos(deg * Math.PI / 180) * r];

test('quem entra no jogo nasce no piso do pátio, em terra firme', () => {
  assert.equal(S.villageZone(S.SPAWN.x, S.SPAWN.z), 'plaza');
  assert.equal(H(S.SPAWN.x, S.SPAWN.z), V.y);
  assert.ok(V.y > wy + 0.3);
});

test('o piso é plano: fora do prédio, das pontes e da água, a altura é uma só', () => {
  for (let x = V.x - V.R; x <= V.x + V.R; x += 3) for (let z = V.z - V.R; z <= V.z + V.R; z += 3) {
    const k = S.villageZone(x, z); if (k !== 'plaza') continue;
    assert.equal(H(x, z), V.y, `${x},${z}`); assert.equal(S.sheetAt(O, x, z), null);
  }
});

test('a vila é maciça: pátio, lagos e prédio ficam dentro da área onde não se cava', () => {
  for (let d = 0; d < 360; d += 15) for (const r of [0, 30, 70, V.R]) assert.ok(S.villageSolid(...at(r, d)));
  assert.ok(!S.villageSolid(...at(V.R + 10, 0)));
});

test('os espelhos d\'água são fundos o bastante para as criaturas grandes', () => {
  assert.ok(V.bottom <= wy - 8);
  for (const [r, deg] of [[66, 36], [70, 180], [64, 324]]) { const [x, z] = at(r, deg); assert.equal(S.villageZone(x, z), 'water'); assert.ok(H(x, z) <= wy - 8, `raso em ${deg}°`); }
});

test('de cada espelho d\'água sai um Grande Canal, sempre alagado e fundo, até um mar diferente', () => {
  const C = S.CANAL, seas = new Set();
  assert.ok(C.gates.length >= 3 && C.hw >= 10);
  for (const G of C.gates) {
    const s = G.pts[0], e = G.pts[G.pts.length - 1];
    assert.equal(S.villageZone(s[0], s[1]), 'water', G.name + ' não começa num espelho d\'água');
    assert.ok(S.inSea(e[0], e[1]) && H(e[0], e[1]) < wy - 8, G.name + ' não chega ao mar');
    seas.add(G.sea.join());
    for (let i = 0; i < G.pts.length - 1; i++) for (let t = 0; t < 1; t += 0.25) {      // o eixo e as duas laterais da água
      const a = G.pts[i], b = G.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      for (const o of [-(C.hw - 3), 0, C.hw - 3]) { const px = x - (b[1] - a[1]) / L * o, pz = z + (b[0] - a[0]) / L * o; assert.ok(H(px, pz) <= wy - 8, `${G.name}: raso em ${px.toFixed(0)},${pz.toFixed(0)}`); assert.equal(S.lastSheet(), null); }
    }
  }
  assert.equal(seas.size, C.gates.length);
});

test('os canais têm calçada seca dos dois lados e não passam pelo ponto de chegada', () => {
  const C = S.CANAL; let dry = 0, all = 0;
  for (const G of C.gates) for (let i = 30; i < G.pts.length - 30; i += 5) {
    const a = G.pts[i], b = G.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const s of [-1, 1]) { const o = s * (C.hw + C.path / 2), x = a[0] - (b[1] - a[1]) / L * o, z = a[1] + (b[0] - a[0]) / L * o; if (S.inSea(x, z)) continue; all++; if (H(x, z) > wy && H(x, z) <= V.y + 0.01) dry++; }
  }
  assert.ok(all > 50 && dry / all > 0.6, `calçada seca em ${dry} de ${all} pontos`);
  assert.ok(S.canalDist(S.SPAWN.x, S.SPAWN.z) > C.hw + C.path + 10);
});

test('há espelhos d\'água em volta do prédio, fundos o bastante para os peixes, e perto do ponto de chegada', () => {
  const pools = S.villagePools(); assert.equal(pools.length, V.roads.filter(R => !R.bridge).length);
  for (let d = 20; d < 360; d += 72) { const [x, z] = at((V.pin(d * Math.PI / 180) + V.pout(d * Math.PI / 180)) / 2, d); assert.equal(S.villageZone(x, z), 'water'); assert.ok(H(x, z) < wy - S.AQ_DEPTH); }
  assert.ok(S.findWater(O, S.SPAWN.x, S.SPAWN.z, 60));
});

test('as cinco travessias cruzam a água em seco: três estradas no nível do piso e duas pontes em arco', () => {
  for (const R of V.roads) {
    const deg = R.a * 180 / Math.PI, mid = (R.a0 + R.a1) / 2, [x, z] = at(mid, deg), h = H(x, z);
    if (R.bridge) { assert.equal(S.villageZone(x, z), 'bridge'); assert.ok(Math.abs(h - V.y - V.rise) < 0.01); }
    else { assert.equal(h, V.y); assert.equal(S.villageZone(x, z), 'plaza'); }
    for (let a = R.a0 - 3; a <= R.a1 + 3; a += 0.5) assert.ok(H(...at(a, deg)) >= V.y);
  }
});

test('o Centro de Combate fica no meio, em três camadas, e cabe dentro do anel de água', () => {
  assert.equal(S.villageZone(V.x, V.z), 'hall');
  const top = V.layers.map(L => L.base + L.wall + L.rise);
  assert.ok(top[0] < top[1] && top[1] < top[2]);
  assert.ok(Math.abs(H(V.x, V.z) - V.y - top[2]) < 1e-9);
  for (let d = 0; d < 360; d += 2) { const th = d * Math.PI / 180; assert.ok(V.foot(0, th) < V.pin(th) - 6 && V.foot(0, th) < V.hallR); assert.ok(V.pout(th) < V.R - 20); }
});

test('nada cresce no pátio, e o relevo em volta chega ao piso sem degrau', () => {
  for (let cx = -4; cx <= 4; cx++) for (let cz = -6; cz <= 2; cz++) for (const f of S.floraChunk(cx, cz)) assert.ok(S.villageMask(f.x, f.z) <= 0.35);
  for (let d = 0; d < 360; d += 5) { const p = at(V.R + 0.5, d); if (S.canalDist(...p) > S.CANAL.hw + 1) assert.ok(Math.abs(H(...p) - V.y) < 0.4); }      // fora das bocas dos canais
  for (let cx = -30; cx <= 30; cx++) for (const f of S.floraChunk(cx, 3)) assert.ok(S.canalDist(f.x, f.z) > S.CANAL.hw + S.CANAL.path);
  assert.equal(S.villageMask(...at(V.R + V.blend + 1, 0)), 0);
});
