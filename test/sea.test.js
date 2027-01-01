// Mar agitado: manchas do mar onde as ondas crescem e atrapalham o nado. Só o mar tem, e a orla é sempre calma.
const test = require('node:test'), assert = require('node:assert');
const S = require('../shared.js');

test('o mar agitado fica só no mar, longe da praia, e vale de 0 a 1', () => {
  const [sx, sz, R] = S.SEA;
  let max = 0, p1 = 0, p2 = 0;
  for (let T = 0; T < 3000; T += 211) {                     // em vários momentos do relógio: o mar nunca fica todo calmo nem todo agitado
    [p1, p2] = S.seaPhase(T);
    let rough = 0, n = 0;
    for (let x = sx - R; x <= sx + R; x += 8) for (let z = sz - R; z <= sz + R; z += 8) {
      const d = Math.hypot(x - sx, z - sz), r = S.seaRough(x, z, p1, p2);
      assert.ok(r >= 0 && r <= 1, `fora de 0..1 em ${x},${z}: ${r}`);
      if (d > R - S.SEA_WAVE.shore) assert.strictEqual(r, 0, `a orla e a terra são calmas (${x},${z})`);
      if (d < R - S.SEA_WAVE.calm) { n++; if (r > 0.3) rough++; max = Math.max(max, r); }
    }
    assert.ok(rough / n > 0.02 && rough / n < 0.8, `há mar agitado e mar calmo ao mesmo tempo (T=${T}: ${(rough / n).toFixed(2)})`);
  }
  assert.ok(max > 0.9, 'existe mancha bem agitada');
  for (const [x, z] of [[S.VILLAGE.x, S.VILLAGE.z], [-16, 10], [S.SPAWN.x, S.SPAWN.z]]) assert.strictEqual(S.seaRough(x, z, p1, p2), 0, 'vila, lago do acampamento e acampamento são calmos');
});

test('as manchas mudam com o relógio e a onda nunca passa da altura combinada', () => {
  const [sx, sz, R] = S.SEA, W = S.SEA_WAVE, a = S.seaPhase(0), b = S.seaPhase(150);
  let diff = 0;
  for (let x = sx - R / 2; x <= sx + R / 2; x += 10) for (let z = sz - R / 2; z <= sz + R / 2; z += 10) diff += Math.abs(S.seaRough(x, z, a[0], a[1]) - S.seaRough(x, z, b[0], b[1]));
  assert.ok(diff > 1, 'em 150 s as manchas já saíram do lugar');
  for (let t = 0; t < 20; t += 0.37) for (let x = 0; x < 60; x += 7) { const h = S.seaWaveH(x, x * 0.3, t, 1); assert.ok(Math.abs(h) <= W.a1 + W.a2 + 1e-9); }
  assert.ok(Math.abs(S.seaWaveH(10, 20, 3, 0)) === 0, 'mar calmo: sem onda');
  assert.ok(Math.abs(Math.hypot(W.dir[0], W.dir[1]) - 1) < 1e-9, 'a direção do arrasto é um vetor unitário');
});

test('flutuação: aquático não afunda, o denso afunda mais depressa que o leve, e nadar segura a descida', () => {
  const ids = Object.keys(S.SPECIES), K = S.SINK, rho = id => (S.SPECIES[id].kg || 30) / Math.max(0.2, S.SPECIES[id].h || 1) ** 3;
  for (const id of ids) { const v = S.sinkOf(id); assert.ok(v === 0 || (v >= K.float * K.amph && v <= K.max), id + ': ' + v); if (S.SPECIES[id].hab === 'aquatic') assert.strictEqual(v, 0, id + ' é aquático'); }
  const land = ids.filter(id => (S.SPECIES[id].hab || 'land') === 'land' && S.SPECIES[id].kg).sort((a, b) => rho(a) - rho(b));
  for (let i = 1; i < land.length; i++) assert.ok(S.sinkOf(land[i]) >= S.sinkOf(land[i - 1]) - 1e-9, 'mais denso nunca afunda mais devagar');
  assert.strictEqual(S.sinkOf(land[0]), 0, 'o mais leve boia'); assert.ok(S.sinkOf(land[land.length - 1]) > 1.2, 'o mais denso afunda depressa');
  const amph = ids.find(id => S.SPECIES[id].hab === 'water' && S.sinkOf(id) > 0), twin = land.find(id => rho(id) >= rho(amph));
  assert.ok(S.sinkOf(amph) < S.sinkOf(twin), 'anfíbio afunda bem menos que um terrestre da mesma densidade');
  assert.ok(S.buoyancy(1, 0) === -1 && S.buoyancy(1, 1) > 0 && S.buoyancy(1.6, 0.5) < 0, 'parado desce; correndo na água fica à tona; o muito pesado, só andando, ainda desce');
  assert.strictEqual(S.sinkOf('nao-existe'), 0);
});

test('dia e noite: um dia dura 2 horas reais, o sol nasce às 6h e se põe às 18h, e a lua cheia fica oposta ao sol', () => {
  assert.strictEqual(S.DAY.len, 7200);
  const at = h => S.dayAt(h / 24 * S.DAY.len), near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, m + ': ' + a);
  near(at(6).sun[1], 0, 'sol no horizonte às 6h'); near(at(18).sun[1], 0, 'sol no horizonte às 18h');
  assert.ok(at(6).sun[0] > 0.99 && at(18).sun[0] < -0.99, 'nasce no leste e se põe no oeste');
  assert.ok(at(12).sun[1] > 0.9 && at(0).sun[1] < -0.9, 'a pino ao meio-dia, do outro lado à meia-noite');
  assert.ok(at(12).light === 1 && at(0).light === 0 && at(6).light > 0 && at(6).light < 1, 'luz cheia de dia, nenhuma de noite, parcial na aurora');
  near(S.dayAt(3600).hour, 12, '1 hora real = 12 horas do jogo');
  for (let s = 0; s < S.DAY.len * S.DAY.moonDays; s += 977) { const d = S.dayAt(s); near(Math.hypot(...d.sun), 1, 'sol unitário'); near(Math.hypot(...d.moon), 1, 'lua unitária'); assert.ok(d.lit >= 0 && d.lit <= 1 && d.hour >= 0 && d.hour < 24); }
  const M = S.DAY.len * S.DAY.moonDays, full = S.dayAt(M / 2), nova = S.dayAt(0);
  near(full.lit, 1, 'cheia no meio do ciclo'); near(nova.lit, 0, 'nova no começo');
  near(full.sun[0] * full.moon[0] + full.sun[1] * full.moon[1] + full.sun[2] * full.moon[2], -1, 'lua cheia oposta ao sol');
  near(nova.sun[0] * nova.moon[0] + nova.sun[1] * nova.moon[1] + nova.sun[2] * nova.moon[2], 1, 'lua nova junto do sol');
});
