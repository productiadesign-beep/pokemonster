// Mapas separados e portais: cada mapa é uma região distante do mesmo mundo, de um bioma só; viaja-se por portais, que formam uma teia.
const test = require('node:test'), assert = require('node:assert');
const S = require('../shared.js');
const H = (x, z) => S.heightA(S.OPEN, x, z), wy = S.ARENAS[S.OPEN].waterY;
const Q = require('../quests.js')(S, { send() {}, players: new Map() });

test('mapas: cinco mundos, cada um de um bioma só, longe uns dos outros', () => {
  assert.strictEqual(S.MAPS.length, 5);
  assert.deepStrictEqual(S.MAPS.map(M => M.theme), [0, 1, 2, 3, 4]);
  assert.strictEqual(S.mapAt(0, 0).id, 0);
  for (const M of S.MAPS) {
    const h = S.mapHome(M); assert.strictEqual(S.mapAt(h.x, h.z), M); assert.deepStrictEqual(S.mapHome(M), h);
    for (let i = 0; i < 300; i++) { const x = h.x + (i * 37 % 3000) - 1500, z = h.z + (i * 91 % 3000) - 1500; assert.strictEqual(S.biomeAt(x, z), M.theme); }
    assert.ok(H(h.x, h.z) > wy + 0.3 && !S.lastSheet(), 'centro em chão firme');
    for (const N of S.MAPS) if (N !== M) { const g = S.mapHome(N); assert.ok(Math.hypot(g.x - h.x, g.z - h.z) > 5000, 'longe demais para ir a pé'); }
  }
});

test('mapas: vulcão só nas Terras de Fogo', () => {
  const F = S.MAPS[4], h = S.mapHome(F), [vx, vz] = S.volcanoNear(h.x, h.z), d = Math.hypot(vx - h.x, vz - h.z);
  assert.ok(d > S.VOLCANO.r && d < S.VOLCANO.r + 270 && H(vx + 20, vz) > 30);
  const [cx, cz] = S.volcanoNear(0, 0); assert.ok(H(cx + 20, cz) < 30, 'na Campina não há cone'); assert.notStrictEqual(S.sheetAt(S.OPEN, cx, cz), 'lava');
});

test('portais: teia que liga todos os mapas; da Campina sai-se para dois lugares', () => {
  const P = S.PORTALS(), n = S.MAPS.length;
  for (const M of S.MAPS) assert.ok(P.filter(p => p.map === M.id).length >= 1);
  assert.strictEqual(P.filter(p => p.map === 0).length, 2);
  assert.strictEqual(new Set(P.filter(p => p.map === 0).map(p => p.to)).size, 2);
  for (const p of P) assert.ok(P.some(q => q.map === p.to && q.to === p.map), 'todo portal tem volta');
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (a !== b) { const r = S.portalRoute(a, b); assert.ok(r && r.map === a, `rota de ${a} a ${b}`); }
  assert.strictEqual(S.portalRoute(2, 2), null);
  assert.strictEqual(new Set(P.map(p => p.id)).size, P.length);
});

test('portais: longe do centro em todo mapa, em chão firme, e cada um leva para junto do outro', () => {
  const P = S.PORTALS();
  for (const p of P) {
    const h = S.mapHome(S.MAPS[p.map]), back = P.find(q => q.map === p.to && q.to === p.map);
    assert.strictEqual(S.mapAt(p.x, p.z).id, p.map);
    assert.ok(Math.hypot(p.x - h.x, p.z - h.z) >= 10000, 'longe do centro');
    assert.ok(S.villageMask(p.x, p.z) <= 0);
    assert.ok(H(p.x, p.z) > wy + 0.8 && !S.lastSheet(), 'portal em chão firme'); assert.ok(H(p.ax, p.az) > wy + 0.3 && !S.lastSheet(), 'chegada em chão firme');
    assert.ok(Math.hypot(p.ax - back.x, p.az - back.z) < 14, 'sai perto do portal do outro lado');
    for (const q of P) if (q !== p && q.map === p.map) assert.ok(Math.hypot(q.x - p.x, q.z - p.z) >= S.PORTAL_TRIP * 60 * S.PORTAL_PACE - 300, 'de um portal ao outro, uma jornada de 40 minutos');
    const cx = Math.floor(p.x / S.CHUNK), cz = Math.floor(p.z / S.CHUNK); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of S.floraChunk(cx + a, cz + b)) assert.ok(Math.hypot(t.x - p.x, t.z - p.z) >= 8, 'árvore em cima do portal');
  }
});

test('nível dos selvagens: calmo no centro e nos portais, mais forte no meio do caminho', () => {
  assert.strictEqual(S.regionLevel(0, 0), 1); assert.strictEqual(S.regionLevel(800, 0), 11); assert.ok(S.regionLevel(3000, 2000) >= 20);
  for (const p of S.PORTALS()) {
    const M = S.MAPS[p.map], h = S.mapHome(M), base = M.id ? M.lv : 5;
    assert.strictEqual(S.regionLevel(p.x + 3, p.z), base);
    if (M.id) { assert.strictEqual(S.regionLevel(h.x + 3, h.z), M.lv); const mid = S.regionLevel((p.x + h.x) / 2, (p.z + h.z) / 2); assert.ok(mid >= M.lv + 10 && mid <= 40, 'meio do caminho: ' + mid); }
  }
});

test('totens: um de cada tipo; fora da Campina, o do tema fica no centro do mapa', () => {
  const T = S.TOTEMS();
  assert.strictEqual(T.length, 17); assert.strictEqual(new Set(T.map(t => t.type)).size, 17);
  for (const M of S.MAPS.slice(1)) { const h = S.mapHome(M), c = T.find(t => t.type === M.totem); assert.ok(c && Math.hypot(c.x - h.x, c.z - h.z) < 1, 'totem no centro de ' + M.name); assert.ok(T.filter(t => S.mapAt(t.x, t.z) === M).length >= 2); }
  for (const a of T) for (const b of T) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= S.TOTEM_RANGE * 20, 'totens afastados');
  for (const t of T) if (t.place !== 'sea' && t.place !== 'sky') assert.ok(H(t.x, t.z) > wy && !S.lastSheet(), 'Totem de ' + t.type + ' em chão firme');
});

test('árvores supremas: cada mapa tem as suas (uma ou duas), longe do totem do centro e dos portais', () => {
  assert.strictEqual(Q.NPCS.length, 8); assert.strictEqual(new Set(Q.NPCS.map(n => n.id)).size, 8, 'nenhuma árvore repetida');
  for (const M of S.MAPS) {
    const mine = Q.NPCS.filter(n => S.mapAt(n.x, n.z) === M), h = S.mapHome(M);
    assert.ok(mine.length >= 1 && mine.length <= 2, M.name + ': ' + mine.length);
    for (const n of mine) {
      assert.ok(H(n.x, n.z) > wy + 0.3 && !S.lastSheet(), n.id + ' em chão firme');
      if (M.id) { assert.ok(Math.hypot(n.x - h.x, n.z - h.z) >= 250, 'longe do totem'); for (const p of S.PORTALS()) assert.ok(Math.hypot(n.x - p.x, n.z - p.z) >= 180, 'longe do portal'); }
    }
  }
});
