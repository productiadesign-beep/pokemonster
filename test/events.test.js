// Eventos (events.js): período, presente uma vez por conta e bônus de XP. Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const S = require('../shared.js');
const make = require('../events.js');

const EV = make(S), ny = EV.list.find(e => e.id === 'ano-novo-2027');
const at = iso => Date.parse(iso);

test('Ano Novo: vale de 31/12 até o fim do dia 8 de janeiro (horário de Brasília)', () => {
  assert.equal(EV.active(at('2026-12-30T23:59:00-03:00')).length, 0);
  assert.equal(EV.active(at('2026-12-31T12:00:00-03:00'))[0].id, 'ano-novo-2027');
  assert.equal(EV.active(at('2027-01-08T23:00:00-03:00')).length, 1);
  assert.equal(EV.active(at('2027-01-09T00:00:01-03:00')).length, 0);
});

test('Ano Novo: as três poções grandes e +10% de XP só durante o evento', () => {
  assert.deepEqual(ny.gifts.map(g => S.ITEMS[g[0]].pot.buff).sort(), ['atk', 'def', 'speed']);
  assert.ok(ny.gifts.every(g => S.ITEMS[g[0]].pot.mins === 120 && g[1] === 1));
  assert.equal(Math.round(100 * EV.xpMult(at('2027-01-02T10:00:00-03:00'))), 110);
  assert.equal(EV.xpMult(at('2027-01-10T10:00:00-03:00')), 1);
  assert.equal(EV.coinMult(at('2027-01-02T10:00:00-03:00')), 1);
});

test('o presente entra uma vez por conta, e nada depois que o evento acaba', () => {
  const done = {}, t = at('2027-01-02T10:00:00-03:00');
  assert.deepEqual(EV.claim(done, t), [{ id: ny.id, gifts: ny.gifts }]);
  assert.deepEqual(EV.claim(done, t + 60e3), []);
  assert.deepEqual(EV.claim(EV.load(JSON.parse(JSON.stringify(done))), t + 60e3), []);
  assert.deepEqual(EV.claim({}, at('2027-01-09T08:00:00-03:00')), []);
});

test('o que vai para o navegador traz a arte, e a arte existe', () => {
  const pub = EV.pub(at('2027-01-02T10:00:00-03:00'));
  assert.equal(pub.length, 1); assert.equal(pub[0].until, ny.until);
  for (const e of EV.list) assert.ok(/^assets\/[\w.\/-]+$/.test(e.art) && fs.existsSync(path.join(__dirname, '..', e.art)), e.art);
});

test('catálogo com erro não sobe: item que não existe, datas trocadas, id repetido', () => {
  const ok = { id: 'x', name: 'X', from: '2027-02-01T00:00:00-03:00', until: '2027-02-02T00:00:00-03:00' };
  assert.throws(() => make(S, [{ ...ok, gifts: [['item-que-nao-existe', 1]] }]));
  assert.throws(() => make(S, [{ ...ok, from: ok.until, until: ok.from }]));
  assert.throws(() => make(S, [ok, ok]));
  assert.equal(make(S, [{ ...ok, xp: 0.2 }, { ...ok, id: 'y', xp: 0.1, coins: 0.5 }]).coinMult(at('2027-02-01T12:00:00-03:00')), 1.5);
});
