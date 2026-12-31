// Chance de captura (catchChance, shared.js). Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../shared.js');

const MAX_HP = 1000;
// chance em pontos percentuais, com a vida do selvagem dada como fração (1 = cheia)
const pct = (life, level, vs, legend, mask = 0) => S.catchChance(MAX_HP * life, MAX_HP, level, legend, vs, S.fxCatchMul(mask)) * 100;
// os valores das tabelas são arredondados para o inteiro mais próximo
const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 0.5 + 1e-9, `${what}: esperado ${want}%, veio ${got.toFixed(2)}%`);

test('jogador de nível 30: tabela da proposta (issue #1)', () => {
  const rows = [   // nível do selvagem, vida cheia, 50% da vida, 10% da vida
    [20, 6, 43, 73],
    [30, 5, 38, 68],
    [40, 5, 13, 43],
  ];
  for (const [level, full, half, low] of rows) {
    near(pct(1, level, 30), full, `nível ${level}, vida cheia`);
    near(pct(0.5, level, 30), half, `nível ${level}, 50% da vida`);
    near(pct(0.1, level, 30), low, `nível ${level}, 10% da vida`);
  }
});

test('a vida do selvagem importa em todos os níveis de 1 a 40', () => {
  for (let level = 1; level <= 40; level++) {
    const full = pct(1, level, level), half = pct(0.5, level, level), low = pct(0.1, level, level);
    assert.ok(half > full + 20, `nível ${level}: 50% da vida (${half.toFixed(1)}%) deve valer bem mais que vida cheia (${full.toFixed(1)}%)`);
    assert.ok(low > half + 20, `nível ${level}: 10% da vida (${low.toFixed(1)}%) deve valer bem mais que 50% (${half.toFixed(1)}%)`);
  }
  near(pct(1, 40, 40), 5, 'nível 40, vida cheia');
  near(pct(0.1, 40, 40), 63, 'nível 40, 10% da vida');
});

test('o caso do defeito: do nível 22 em diante a chance não fica mais presa em 5%', () => {
  for (const level of [22, 26, 30, 35, 40]) assert.ok(pct(0.1, level, level) > 60, `nível ${level} com 10% da vida`);
});

test('selvagem do nível do jogador ou mais fraco não sofre penalidade relativa', () => {
  for (const life of [1, 0.5, 0.1, 0.01])
    for (const level of [1, 10, 20, 30])
      for (const vs of [level, level + 1, level + 10, 40])
        assert.equal(pct(life, level, vs), pct(life, level, level), `selvagem nível ${level} contra jogador nível ${vs}`);
});

test('selvagem 10 níveis acima continua difícil', () => {
  near(pct(0.1, 40, 30), 43, '10 níveis acima, 10% da vida');
  near(pct(0.1, 30, 30), 68, 'mesmo nível, 10% da vida');
  assert.ok(pct(0.5, 31, 30) < pct(0.5, 31, 31), 'cada nível acima do jogador custa');
});

test('sem o nível de quem lança, vale o nível do próprio selvagem', () => {
  assert.equal(S.catchChance(100, 1000, 25), S.catchChance(100, 1000, 25, false, 25));
});

test('a chance fica sempre entre 5% e 95%', () => {
  for (let level = 1; level <= 40; level++)
    for (const vs of [1, 20, 40])
      for (const life of [1, 0.75, 0.5, 0.25, 0.01, 0]) {
        const c = S.catchChance(MAX_HP * life, MAX_HP, level, false, vs);
        assert.ok(c >= 0.05 && c <= 0.95, `nível ${level} contra ${vs}, vida ${life}: ${c}`);
      }
  assert.equal(S.catchChance(0, MAX_HP, 1, false, 40), 0.9);
});

test('lendários: curva própria, de 2% a 30%, sem olhar o nível', () => {
  near(pct(1, 36, 10, true), 2, 'vida cheia');
  near(pct(0.5, 36, 10, true), 14, '50% da vida');
  near(pct(0.1, 36, 10, true), 27, '10% da vida');
  near(pct(0, 36, 10, true), 30, 'sem vida');
  for (const level of [32, 36, 40]) for (const vs of [1, 20, 40]) assert.equal(pct(0.3, level, vs, true), pct(0.3, 32, 40, true));
});

test('a mira e o servidor fazem a mesma chamada (vida, nível, lendário, nível de quem lança e as condições do selvagem)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('server.js'), /S\.catchChance\(w\.hp, w\.maxHp, w\.level, w\.legend, p\.level, S\.fxCatchMul\(S\.fxMask\(w\.cond, t\)\)\)/);
  assert.match(read('index.html'), /S\.catchChance\(hoverWild\.hp, hoverWild\.maxHp, hoverWild\.level, hoverWild\.legend, \(me \|\| hoverWild\)\.level, S\.fxCatchMul\(hoverWild\.cx \|\| 0\)\)/);
});

test('dormindo ou congelado dobra a chance; paralisado dá 30% a mais; sempre dentro do teto', () => {
  const base = pct(0.3, 20, 20);
  assert.ok(Math.abs(pct(0.3, 20, 20, false, S.FX.sleep) - Math.min(95, base * 2)) < 1e-9);
  assert.ok(Math.abs(pct(0.3, 20, 20, false, S.FX.freeze) - Math.min(95, base * 2)) < 1e-9);
  assert.ok(Math.abs(pct(0.3, 20, 20, false, S.FX.para) - Math.min(95, base * 1.3)) < 1e-9);
  assert.equal(pct(0.3, 20, 20, false, S.FX.burn), base);
  near(pct(0.5, 36, 10, true, S.FX.sleep), 28, 'lendário pela metade, dormindo');   // 14% × 2
  near(pct(0.1, 36, 10, true, S.FX.sleep), 30, 'lendário dormindo continua preso no teto de 30%');
});
