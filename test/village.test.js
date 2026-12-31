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
  for (let d = 0; d < 360; d += 5) assert.ok(Math.abs(H(...at(V.R + 0.5, d)) - V.y) < 0.4);
  assert.equal(S.villageMask(...at(V.R + V.blend + 1, 0)), 0);
});
