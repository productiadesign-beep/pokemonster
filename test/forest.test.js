// Florestas do Mundo Aberto (FOREST, forestAt, floraChunk, forestTree em shared.js). Rode com: npm test
const test = require('node:test'), assert = require('node:assert/strict');
const S = require('../shared.js');

const big = (cx, cz) => S.floraChunk(cx, cz).filter(t => t.big);
const area = []; for (let cx = -20; cx <= 20; cx++) for (let cz = -20; cz <= 20; cz++) area.push([cx, cz]);

test('a mata é a mesma para o mesmo bloco (cliente e servidor concordam)', () => {
  const a = JSON.stringify(S.floraChunk(-7, 0)), b = JSON.stringify(S.floraChunk(-7, 0));
  assert.equal(a, b);
  assert.ok(big(-7, 0).length > 15, 'o bloco (-7, 0) é miolo de floresta');
});

test('há florestas densas e há campo aberto', () => {
  const n = area.map(([cx, cz]) => big(cx, cz).length), dense = n.filter(v => v > 20).length, none = n.filter(v => v === 0).length;
  assert.ok(dense > 100, 'blocos de mata fechada: ' + dense);
  assert.ok(none > n.length * 0.4, 'blocos sem mata: ' + none);
  assert.ok(Math.max(...n) <= Math.round(S.CHUNK / S.FOREST.cell) ** 2);
});

test('as árvores da mata ficam fora da água, da vila, do acampamento e dos biomas sem mata', () => {
  const A = S.ARENAS[S.OPEN];
  for (const [cx, cz] of area) for (const t of big(cx, cz)) {
    assert.ok(S.heightA(S.OPEN, t.x, t.z) >= A.waterY + 0.6);
    assert.ok(S.villageMask(t.x, t.z) <= 0.05);
    assert.ok(Math.hypot(t.x - S.SPAWN.x, t.z - S.SPAWN.z) >= 14);
    assert.ok(S.FOREST.kinds[t.b] === t.kind);
    assert.ok(S.forestAt(t.x, t.z) > 0);
  }
});

test('dá para caminhar entre os troncos e as copas se tocam', () => {
  let pairs = 0, touch = 0;
  for (const [cx, cz] of area) {
    const l = big(cx, cz); if (l.length < 20) continue;
    for (const t of l) {
      let near = Infinity, nb = null;
      for (const u of l) if (u !== t) { const d = Math.hypot(u.x - t.x, u.z - t.z); if (d < near) { near = d; nb = u; } }
      const a = S.forestTree(t), b = S.forestTree(nb);
      assert.ok(near - a.r - b.r > 1.1, 'vão entre troncos vizinhos: ' + (near - a.r - b.r).toFixed(2));
      pairs++; if (near < a.crown + b.crown) touch++;
    }
  }
  assert.ok(touch / pairs > 0.8, 'copas que tocam a vizinha: ' + (touch / pairs).toFixed(2));
});

test('as florestas não têm todas a mesma altura', () => {
  const h = []; for (const [cx, cz] of area) { const l = big(cx, cz); if (l.length > 20) h.push(l.reduce((s, t) => s + S.forestTree(t).trunk, 0) / l.length); }
  assert.ok(Math.max(...h) / Math.min(...h) > 1.4, 'da mata mais baixa à mais alta: ' + Math.min(...h).toFixed(1) + ' a ' + Math.max(...h).toFixed(1) + ' m');
});

test('as árvores esparsas de antes continuam onde estavam', () => {
  const l = S.floraChunk(3, -2).filter(t => !t.big);
  assert.ok(l.length <= 8);
  for (const t of l) assert.ok(['oak', 'pine', 'cactus', 'spire', 'dead', 'crystal'].includes(t.kind));
});
