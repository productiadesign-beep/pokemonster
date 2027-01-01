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
  const pools = S.villagePools(); assert.equal(pools.length, 2); assert.ok(pools[1].island && !pools[0].island);      // um anel só: margem de fora e a ilha do prédio
  assert.ok(V.roads.every(R => R.bridge), 'toda travessia é ponte: a água passa por baixo');
  for (const p of pools[1]) assert.ok(Math.hypot(p[0] - V.x, p[1] - V.z) < 62); for (const p of pools[0]) assert.ok(Math.hypot(p[0] - V.x, p[1] - V.z) > 70);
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

test('prainhas: enseadas escavadas no piso, fundas na boca e subindo até o nível do pátio, sem nada construído dentro da água', () => {
  assert.ok(V.ramps.length >= 6 && V.ramps.some(M => M.inner) && V.ramps.some(M => !M.inner));
  for (const M of V.ramps) {
    const deg = M.a * 180 / Math.PI, d = M.inner ? -1 : 1, h = u => H(...at(M.rm + d * u, deg));
    assert.ok(Math.abs(h(0.01) - (wy - 3)) < 0.1, `boca da prainha de ${deg}° fora da profundidade`);      // funda o bastante para quem boia entrar
    let prev = h(0.01); for (let u = 0.5; u <= M.len + 1; u += 0.5) { const now = h(u); assert.ok(now >= prev - 1e-9 && now - prev < 0.6, `degrau na prainha de ${deg}° a ${u} m`); prev = now; }
    assert.equal(h(M.len + 0.5), V.y);                                                                    // termina no piso
    assert.ok(h(M.len * 0.9) > wy, `a prainha de ${deg}° não tem areia seca`);
    assert.ok(H(...at(M.rm - d * 1.5, deg)) <= wy - 8, 'a água diante da boca continua funda');            // nada foi construído dentro do espelho
    const off = (M.w / 2 + 1.5) / M.rm * 180 / Math.PI; for (const s of [-1, 1]) { const th = (deg + s * off) * Math.PI / 180; assert.equal(H(...at((M.inner ? V.pin(th) : V.pout(th)) + d * 2, deg + s * off)), V.y); }      // ao lado da boca o piso segue inteiro
    for (const R of V.roads) assert.ok(Math.abs(Math.atan2(Math.sin(M.a - R.a), Math.cos(M.a - R.a))) * M.rm > M.w / 2 + R.w / 2 + 2, 'prainha em cima de uma travessia');
  }
  for (let d = 0; d < 360; d += 1) { const th = d * Math.PI / 180; assert.ok(V.pinE(th) > V.foot(0, th) + 1, `prainha encosta no prédio em ${d}°`); assert.ok(V.poutE(th) < V.R - 15); }
});

test('da água da vila só se sai pelas prainhas: a margem e a ponte barram; a boca da prainha e quem voa, não', () => {
  const floatY = wy - 0.5, wall = (a, b, y = floatY) => S.poolWall(a[0], a[1], b[0], b[1], y);
  for (const deg of [90, 200, 236, 340]) {                                       // longe das prainhas, das travessias e das bocas dos canais
    const th = deg * Math.PI / 180, mid = (V.pin(th) + V.pout(th)) / 2;
    assert.ok(wall(at(V.pin(th) + 0.3, deg), at(V.pin(th) - 0.3, deg)), `margem de dentro aberta em ${deg}°`);
    assert.ok(wall(at(V.pout(th) - 0.3, deg), at(V.pout(th) + 0.3, deg)), `margem de fora aberta em ${deg}°`);
    assert.ok(!wall(at(V.pin(th) - 0.3, deg), at(V.pin(th) + 0.3, deg)), 'do piso para a água é livre');
    assert.ok(!wall(at(mid, deg), at(mid + 0.5, deg)), 'dentro da água é livre');
    assert.ok(!wall(at(V.pin(th) + 0.3, deg), at(V.pin(th) - 0.3, deg), V.y + 1.5), 'quem voa passa por cima');
  }
  for (const R of V.roads) if (R.bridge) {                                       // a ponte tem dois níveis: por baixo se nada, por cima se anda
    const deg = R.a * 180 / Math.PI, r = (R.a0 + R.a1) / 2, side = (R.w / 2 + 0.4) / r * 180 / Math.PI, in_ = (R.w / 2 - 0.4) / r * 180 / Math.PI;
    for (const y of [floatY, wy - 3]) { assert.ok(!wall(at(r, deg + side), at(r, deg + in_), y), 'a ponte barra quem nada'); assert.ok(!wall(at(r, deg), at(r, deg - side), y)); }
    assert.ok(S.underBridge(...at(r, deg), floatY) && !S.underBridge(...at(r, deg), V.y + 0.5) && !S.underBridge(...at(r, deg + side), floatY));
    assert.equal(S.mediumAt(O, at(r, deg)[0], wy - 3, at(r, deg)[1], 1), 'water');                              // debaixo da ponte é água, não rocha
    assert.equal(S.villageZone(...at(r, deg)), 'bridge'); assert.ok(H(...at(r, deg)) > V.y);                     // em cima continua sendo ponte
    const pin = V.pin(R.a); assert.ok(wall(at(pin + 0.3, deg), at(pin - 0.3, deg)), 'debaixo da ponte dá para subir a margem');
  }
  for (const M of V.ramps) {                                                     // pela prainha: da água funda até o piso, passo a passo, sem barreira
    const deg = M.a * 180 / Math.PI, d = M.inner ? -1 : 1; let y = floatY, p = at(M.rm - d * 2, deg);
    for (let u = -1.5; u <= M.len + 1; u += 0.5) { const q = at(M.rm + d * u, deg); assert.ok(!wall(p, q, y), `barrado na prainha de ${deg}° a ${u} m`); y = Math.max(y, H(q[0], q[1]) + 0.05); p = q; }
    assert.equal(S.villageZone(p[0], p[1]), 'plaza');
  }
});
