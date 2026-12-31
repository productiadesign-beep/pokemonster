// Preço dos cristais de captura nos totens (shopCost, shared.js). Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../shared.js');

const packs = S.SHOP.filter(o => o[0] === S.CAP_ITEM);
const typesOf = id => S.SPECIES[id].types || [S.SPECIES[id].type];
const totemTypes = [...new Set(S.TOTEMS().map(t => t.type))];
const anySp = Object.keys(S.SPECIES).find(id => typesOf(id).length === 1);
const dualSp = Object.keys(S.SPECIES).find(id => typesOf(id).length > 1);

test('os totens vendem pacotes de 100, 200 e 400 cristais', () => {
  assert.deepEqual(packs.map(o => o[1]), [100, 200, 400]);
});

test('no totem do tipo da criatura em campo, 1 moeda por cristal', () => {
  const type = typesOf(anySp)[0];
  assert.deepEqual(packs.map(o => S.shopCost(o, type, anySp)), [100, 200, 400]);
});

test('em totem de outro tipo, 6 moedas por cristal', () => {
  const other = totemTypes.find(t => !typesOf(anySp).includes(t));
  assert.deepEqual(packs.map(o => S.shopCost(o, other, anySp)), [600, 1200, 2400]);
  assert.deepEqual(packs.map(o => S.shopCost(o, other, 'especie-que-nao-existe')), [600, 1200, 2400]);
});

test('criatura de dois tipos paga barato nos totens dos dois', { skip: !dualSp }, () => {
  for (const type of typesOf(dualSp)) assert.equal(S.shopCost(packs[0], type, dualSp), 100);
});

test('o preço das poções não depende do totem nem da criatura', () => {
  for (const o of S.SHOP.filter(o => o[0] !== S.CAP_ITEM)) for (const t of totemTypes) assert.equal(S.shopCost(o, t, anySp), o[2]);
});

test('toda conta começa com um pote pequeno de vida e outro de energia', () => {
  assert.equal(S.POT_START, Math.min(...S.POT_DROP.sizes.map(s => s[0])));
  for (const id of ['pocao-vida', 'pocao-energia']) assert.ok(S.isPotion(id) && !S.ITEMS[id].pot.buff);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8'), /!old \|\| !old\.pot0/);
});

test('o maior pacote cabe no Baú', () => assert.ok(400 <= S.ITEM_MAX));

test('cada poção tem um frasco: tubo de ensaio, garrafa ou jarro, conforme a força', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  for (const [id, p] of Object.entries(S.POTIONS)) {
    assert.ok(['vial', 'bottle', 'jar'].includes(p.shape), `${id}: frasco ${p.shape}`);
    assert.equal(S.ITEMS[id].shape, p.shape);
    assert.match(html, new RegExp(`\\n  ${p.shape}: '<path`), `ícone de ${p.shape} no index.html`);
    if (!p.buff) assert.equal(p.shape, { 0.25: 'vial', 0.5: 'bottle', 1: 'jar' }[p.pct], id);
  }
});

test('poções temporárias: três tamanhos (30 min, 1 h e 2 h), e só a pequena cai dos selvagens', () => {
  assert.deepEqual(S.BUFF_KEYS, ['atk', 'speed', 'def']);
  for (const k of S.BUFF_KEYS) {
    const ps = Object.values(S.POTIONS).filter(p => p.buff === k);
    assert.deepEqual(ps.map(p => p.mins), [30, 60, 120], k);
    assert.deepEqual(ps.map(p => p.shape), ['vial', 'bottle', 'jar'], k);
    assert.deepEqual(ps.map(p => !!p.drop), [true, false, false], k);
    assert.ok(ps.every(p => p.mins * 60e3 <= S.BUFF_MAX && p.pct === 0.5));
  }
  assert.equal(S.POTIONS['pocao-escudo'].name, 'Poção Escudo Forte Pequena');
  for (const id of Object.keys(S.POTIONS).filter(id => S.POTIONS[id].buff)) assert.equal(S.SHOP.filter(o => o[0] === id).length, 1, id);
  const metal = Object.keys(S.SPECIES).find(id => typesOf(id).includes('Metal') && !typesOf(id).includes('Elétrico') && !typesOf(id).includes('Voador'));
  assert.deepEqual(S.buffRoll(metal, true), [['pocao-escudo', 2]]);
  assert.deepEqual(S.buffRoll(metal, false, () => 0.99), []);
});

test('poção temporária: o clique liga, pausa e religa, e só gasta quando não há tempo nenhum', () => {
  const add = 30 * 60e3;
  assert.deepEqual(S.buffClick(0, 0, add), { left: add, off: 0, spend: true, tog: 'new' });
  assert.deepEqual(S.buffClick(12 * 60e3, 0, add), { left: 0, off: 12 * 60e3, spend: false, tog: 'off' });
  assert.deepEqual(S.buffClick(0, 12 * 60e3, add), { left: 12 * 60e3, off: 0, spend: false, tog: 'on' });
  // ligar, pausar e religar não cria nem perde tempo
  let st = S.buffClick(0, 0, add); st = S.buffClick(st.left - 5 * 60e3, st.off, add); st = S.buffClick(st.left, st.off, add);
  assert.equal(st.left, 25 * 60e3); assert.equal(st.spend, false);
});
