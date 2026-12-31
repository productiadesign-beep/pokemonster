// Golpes com efeito: status e efeitos imediatos (shared.js) e o equilíbrio medido no simulador (tools/balance.js). Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../shared.js');
const B = require('../tools/balance.js');

const FIRE = 'regular-355',                                                      // âncoras de tipo (só o tipo importa): a primeira espécie de cada um
  fire = S.SPECIES[FIRE].type === 'Fogo' ? FIRE : Object.keys(S.SPECIES).find(id => S.SPECIES[id].type === 'Fogo'),
  water = Object.keys(S.SPECIES).find(id => S.SPECIES[id].type === 'Água'), grass = Object.keys(S.SPECIES).find(id => S.SPECIES[id].type === 'Planta');
const T0 = 100000;
// Duas criaturas genéricas: a bate em b com o golpe de tipo `type` no espaço `idx`.
function pair(spA = fire, spB = grass) {
  const a = { id: 'p1', kind: 'player', sp: spA, hp: 100, maxHp: 100, dead: false }, b = { id: 'w1', kind: 'wild', sp: spB, hp: 100, maxHp: 100, dead: false };
  return { a, b, hit: (idx, dmg = 10, t = T0, rng = () => 0) => S.fxHit(b, a, S.moveFx(S.SPECIES[spA].type, idx), dmg, t, rng) };
}
const always = () => 0, never = () => 0.99;

test('os 136 golpes: 17 tipos × 4 espaços × 2 golpes, cada um com o seu efeito, e o básico sem nenhum', () => {
  assert.equal(Object.keys(S.MOVES).length, 17);
  let withFx = 0; const names = new Set();
  for (const [type, moves] of Object.entries(S.MOVES)) {
    assert.equal(moves.length, 4, type);
    assert.equal(S.MOVE_FX[type].length, 4, type);
    for (let i = 0; i < 4; i++) {
      assert.equal(moves[i].length, 2, `${type} espaço ${i}: dois golpes`);
      for (const n of moves[i]) { assert.ok(!names.has(n), `nome repetido: ${n}`); names.add(n); }
      for (let v = 0; v < 2; v++) {
        const fx = S.moveFx(type, i, v);
        assert.ok(fx === null || fx.every(([k, p, mag]) => (S.FX_KINDS[k] || k === 'push' || k === 'drain' || k === 'shield') && p > 0 && p <= 1 && (mag === undefined || mag > 0)), `${type} espaço ${i} golpe ${v}`);
        if (fx) withFx++;
      }
    }
    assert.equal(S.moveFx(type, S.BASIC.id), null);
  }
  assert.equal(names.size, 136);
  assert.equal(withFx, 135);                                // só a Garra de Aço (Metal, espaço 1) é puro dano
  assert.equal(S.moveFxText('Fogo', 1), `${Math.round(S.moveFx('Fogo', 1)[0][1] * 100)}% de queimadura`);
  assert.match(S.moveFxText('Água', 3), /empurrão de [\d.]+ m · \d+% de paralisia/);
  assert.match(S.moveFxText('Luta', 2), /escudo por [\d.]+ s/);
  assert.equal(S.moveFxText('Metal', 0), '');
});

test('cada tipo tem uma identidade: Fogo e Veneno castigam, Elétrico e Gelo atrasam, Fantasma e Fada tiram da luta, Luta e Psíquico atordoam, Metal e Neutro protegem', () => {
  const kit = t => S.MOVE_FX[t].flat(2).filter(Boolean).map(e => e[0]);      // os dois golpes de cada espaço
  for (const t of ['Fogo', 'Veneno']) assert.ok(kit(t).includes(t === 'Fogo' ? 'burn' : 'poison'), t);
  for (const t of ['Elétrico', 'Gelo']) assert.ok(kit(t).includes('para'), t);
  for (const t of ['Fantasma', 'Fada']) assert.ok(kit(t).includes('sleep'), t);
  for (const t of ['Luta', 'Psíquico']) assert.ok(kit(t).includes('stun'), t);
  for (const t of ['Metal', 'Neutro']) assert.ok(kit(t).includes('shield'), t);
  for (const t of ['Água', 'Terra', 'Voador']) assert.ok(kit(t).includes('push'), t);
});

test('queimadura: dano contínuo de quem aplicou, quem é de Fogo não pega, e não renova', () => {
  const { b, hit } = pair(fire, grass);
  const out = hit(3);                                        // Meteoro de Magma
  assert.deepEqual(out.got, ['burn']); assert.equal(out.push, 0);
  assert.ok(b.cond.burn > T0);
  assert.deepEqual(S.fxTick(b, T0 + 1000, (k, dmg, by) => { assert.deepEqual([k, dmg, by], ['burn', Math.ceil(100 * S.FX_KINDS.burn.dot), 'p1']); return true; }) === undefined, true);
  const again = hit(3, 10, T0 + 500);                        // já está queimado: não recebe de novo (todo status chega ao fim)
  assert.deepEqual(again.got, []);
  const dragon = Object.keys(S.SPECIES).find(id => S.SPECIES[id].type === 'Dragão');
  const immune = pair(dragon, fire).hit(1, 10, T0, always);    // Sopro Dracônico num alvo de Fogo: resistiu
  assert.equal(immune.got.length, 0); assert.equal(immune.res, 'burn');
});

test('janela de imunidade: terminado o status, o alvo fica 6 s sem receber o mesmo', () => {
  const { b, hit } = pair(fire, grass);
  hit(3);
  const end = b.cond.burn;
  assert.deepEqual(hit(3, 10, end + 1).got, []);             // acabou agora: começa a janela
  assert.deepEqual(hit(3, 10, end + S.FX_IMM / 2).got, []);
  assert.deepEqual(hit(3, 10, end + S.FX_IMM + 1).got, ['burn']);   // passou a janela: pega de novo
});

test('quem não sorteou não recebe; sorteou, recebe com a duração da tabela', () => {
  const { b, hit } = pair(fire, grass);
  assert.deepEqual(hit(1, 10, T0, never).got, []);           // Bola de Fogo: chance baixa, não sorteou
  assert.equal(b.cond, undefined);
  hit(1, 10, T0, always);
  assert.equal(b.cond.burn, T0 + S.FX_KINDS.burn.dur * 1000);
});

test('lendário e chefe recebem cada status por metade do tempo', () => {
  for (const flag of [{ legend: true }, { boss: true }]) {
    const { b, hit } = pair(fire, grass); Object.assign(b, flag);
    hit(3);
    assert.equal(b.cond.burn, T0 + S.FX_KINDS.burn.dur * 500, JSON.stringify(flag));
  }
});

test('sono: cada golpe recebido tem 50% de acordar; depois de acordar abre a janela', () => {
  const { a, b, hit } = pair(Object.keys(S.SPECIES).find(id => S.SPECIES[id].type === 'Sombra'), grass);   // Eclipse: sono garantido
  hit(3); assert.ok(b.cond.sleep > T0);
  const woke = S.fxHit(b, a, null, 5, T0 + 300, always);    // always() < 0,5: acorda
  assert.equal(woke.woke, true); assert.equal(b.cond.sleep, T0 + 300);
  assert.deepEqual(S.fxHit(b, a, S.moveFx('Sombra', 3), 5, T0 + 300, () => 0).got, []);   // não volta a dormir no mesmo golpe
});

test('dano de Fogo derrete o congelamento na hora', () => {
  const { b, hit } = pair(Object.keys(S.SPECIES).find(id => S.SPECIES[id].type === 'Gelo'), grass);
  hit(3, 10, T0, always);                                   // Lança Glacial
  assert.ok(b.cond.freeze > T0);
  const thaw = S.fxHit(b, { id: 'p2', sp: fire, hp: 100, maxHp: 100 }, null, 5, T0 + 100, never);
  assert.equal(thaw.thaw, true); assert.equal(b.cond.freeze, T0 + 100);
});

test('dreno devolve vida a quem bateu; empurrão só mede; escudo acende ao usar o golpe', () => {
  const { a, hit } = pair(grass, fire);
  a.hp = 50;
  hit(3, 40);                                               // Semente Explosiva
  assert.equal(a.hp, 50 + Math.round(40 * S.moveFx('Planta', 3)[0][2]));
  const push = pair(water, fire).hit(1, 10);                // Jato d'Água
  assert.equal(push.push, S.moveFx('Água', 1)[0][2]); assert.equal(push.got.length, 0);
  assert.equal(S.fxUse(a, S.moveFx('Planta', 3), T0), false);
  assert.equal(S.fxUse(a, S.moveFx('Neutro', 2), T0), true); assert.equal(a.cond.shield, T0 + S.moveFx('Neutro', 2)[0][2] * 1000);
});

test('o que cada condição faz: lentidão, recarga, dano causado e recebido', () => {
  const F = S.FX;
  assert.equal(S.fxSpeedMul(0), 1); assert.equal(S.fxCanAct(0), true);
  assert.ok(S.fxSpeedMul(F.para) < 1, 'paralisado anda mais devagar'); assert.ok(S.fxCdMul(F.para) > 1); assert.equal(S.fxCanAct(F.para), true);
  for (const k of ['sleep', 'freeze', 'stun']) { assert.equal(S.fxCanAct(F[k]), false, k); assert.equal(S.fxSpeedMul(F[k]), 0, k); }
  assert.ok(S.fxAtkMul(F.burn) < 1); assert.equal(S.fxAtkMul(F.para), 1);
  assert.ok(S.fxDefMul(F.shield) < 1); assert.equal(S.fxDefMul(F.burn), 1);
});

test('captura: dormindo ou congelado vale o dobro, paralisado 30% a mais, sempre dentro do teto', () => {
  assert.equal(S.fxCatchMul(S.FX.sleep), 2); assert.equal(S.fxCatchMul(S.FX.freeze), 2); assert.equal(S.fxCatchMul(S.FX.para), 1.3); assert.equal(S.fxCatchMul(S.FX.burn | S.FX.poison), 1);
  const hp = 300, max = 1000, lv = 20, base = S.catchChance(hp, max, lv, false, lv);
  assert.equal(S.catchChance(hp, max, lv, false, lv, 1), base);
  assert.ok(Math.abs(S.catchChance(hp, max, lv, false, lv, 2) - Math.min(0.95, base * 2)) < 1e-12);
  assert.equal(S.catchChance(hp, max, lv, true, lv, 2), Math.min(0.3, S.catchChance(hp, max, lv, true, lv, 1) * 2));
});

test('nada fica guardado: terminado o status e a janela, some', () => {
  const { b, hit } = pair(fire, grass);
  hit(3);
  S.fxTick(b, b.cond.burn + S.FX_IMM - 1, () => true);
  assert.ok(b.cond, 'ainda na janela');
  S.fxTick(b, b.cond.burn + S.FX_IMM + 1, () => true);
  assert.equal(b.cond, null); assert.equal(b.condBy, null);
  S.fxClear(b); assert.equal(b.cond, null);
});

// ---------- fitness functions: o que o simulador mede ----------
test('sem chance de status, o tempo médio de abate entre duas criaturas iguais não muda', () => {
  const n = 300, off = B.pair('Fogo', 'Planta', n, 5, { fx: false }), leg = B.pair('Fogo', 'Planta', n, 5, { fx: false, legacy: true });
  assert.ok(Math.abs(off.secs - leg.secs) / leg.secs < 0.01, `duração média ${off.secs} s pela conta de hoje e ${leg.secs} s pela conta de antes`);
  // a fórmula de dano é a mesma conta de sempre, golpe a golpe
  for (let i = 0; i < 200; i++) {
    const atk = 5 + (i * 7919) % 600, def = 2 + (i * 104729) % 400, power = [0.7, 1.6, 1.9, 1.5, 3.2][i % 5], roll = 0.85 + (i % 30) / 100, crit = i % 7 === 0;
    const old = Math.max(1, Math.round(atk * (1 + 0.12 * 19) * (1 + S.battlePerks(0).atk) * power * 12 / (12 + def * (1 + 0.10 * 19)) * roll * (crit ? 1.5 : 1)));
    assert.equal(S.damageOf(S.attackOf(atk, 20, 1 + S.battlePerks(0).atk), S.defenseOf(def, 20, 1), power, { roll, crit }), old);
  }
});

test('nenhum tipo esmaga outro: todo confronto neutro de mesma força fica entre 35% e 65%', () => {
  const M = B.matrix(400, 11), out = [];
  for (const a of B.TYPES) for (const b of B.TYPES) if (a !== b && (M[a][b].win < 0.35 || M[a][b].win > 0.65)) out.push(`${a} × ${b}: ${(M[a][b].win * 100).toFixed(1)}%`);
  assert.deepEqual(out, []);
});

test('e cada tipo sente o próprio kit: contra um adversário sem efeito, todos ganham mais do que perdem', () => {
  const St = B.strength(300, 11), weak = B.TYPES.filter(t => St[t].win <= 0.55);
  assert.deepEqual(weak, [], `kits sem efeito prático: ${weak.join(', ')}`);
});

// ---------- integração: o servidor avisa cada golpe com as condições, e o cliente obedece às mesmas contas ----------
const read = f => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', f), 'utf8');
const between = (s, a, b) => { const i = s.indexOf(a); return i < 0 ? '' : s.slice(i, s.indexOf(b, i)); };

test('o servidor manda um hit por golpe, dentro de damage(), com as condições de cada um; e quem não age não anda', () => {
  const srv = read('server.js'), dmg = between(srv, 'function damage(src, tgt, power, fx) {', '\nfunction kill(');
  assert.match(dmg, /broadcastA\(tgt\.arena, \{ t: 'hit', src: src\.id, tgt: tgt\.id, dmg,/);
  assert.match(dmg, /cxOf\(tgt\) \|\| null\), \.\.\.\(cxOf\(src, 'sx'\) \|\| null\)/);
  assert.match(dmg, /fx: out\.got/);                                              // o que o alvo recebeu vai na mensagem
  assert.match(dmg, /blk && fx \? fx\.filter\(\(\[k\]\) => k === 'drain' \|\| k === 'push'\)/);   // golpe bloqueado não deixa status, nem quando a defesa quebra
  assert.doesNotMatch(between(srv, 'function giveLoot(', '\n}\n'), /t: 'hit'/);   // o broadcast já tinha escapado para cá uma vez
  assert.match(srv, /now\(\) < \(p\.pushUntil \|\| 0\) \|\| S\.fxCanAct\(S\.fxMask\(p\.cond, now\(\)\)\)/);   // dormindo, congelado ou atordoado: a posição só entra durante o empurrão
});

test('o cliente usa as contas do servidor: não bate nem anda sem poder agir, recarga e velocidade pelas condições, e a máscara em toda mensagem', () => {
  const html = read('index.html'), body = between(html, '// ---------- condições de combate', 'class Ent {');
  assert.ok((html.match(/if \(!canAct\(\)\) return;/g) || []).length === 2, 'ataque básico e golpes checam se podem agir');
  assert.match(body, /S\.fxCanAct\(me\.cx \|\| 0\)/); assert.match(html, /cdDur\[i\] = slot\.cd \* 1000 \* S\.fxCdMul\(me\.cx \|\| 0\)/);
  assert.match(html, /const cxMul = S\.fxSpeedMul\(me\.cx \|\| 0\)/); assert.match(html, /\* wind \* cxMul/);
  assert.match(html, /for \(const \[id, x, z, y, f, d, sf, en, air, cx\] of m\.p\)/); assert.match(html, /for \(const \[id, x, z, f, y, cx\] of m\.w\)/);
  for (const k of [...Object.keys(S.FX_KINDS), 'push', 'drain']) assert.ok(html.includes(`${k}: [`), `som de ${k}`);
  assert.match(html, /<div id="condveil"><\/div>\n<div id="condcry"><\/div>\n<div id="mvtip"><\/div>/); assert.match(html, /condHud\.id = 'condhud'/);   // a vinheta entra antes do resto da interface, para ficar por baixo dela
});

// ---------- segunda fase: um kit por linha evolutiva ----------
const LINES = {}; for (const id of Object.keys(S.SPECIES)) (LINES[S.SPECIES[id].type] ||= new Map()).set(S.kitLineOf(id), S.kitOf(id).join(''));

test('duas linhas do mesmo tipo jogam diferente: cada tipo com mais de uma linha tem pelo menos dois kits entre elas', () => {
  let types = 0;
  for (const [type, lines] of Object.entries(LINES)) {
    const kits = new Set(lines.values());
    if (lines.size > 1) { assert.ok(kits.size >= 2, `${type}: ${lines.size} linhas e um kit só`); types++; }
    for (const k of kits) assert.ok(/^[01]{4}$/.test(k), `${type}: ${k}`);
  }
  assert.equal(types, 17);
});

test('o kit é da linha: a forma evoluída usa o mesmo kit da básica, e os golpes de sempre continuam sendo a identidade do tipo', () => {
  for (const id of Object.keys(S.SPECIES)) {
    const sp = S.SPECIES[id];
    if (!sp.evolves || !S.SPECIES[sp.evolves]) continue;
    assert.equal(S.kitOf(sp.evolves).join(''), S.kitOf(id).join(''), `${sp.name} → ${S.SPECIES[sp.evolves].name}`);
    if (S.SPECIES[sp.evolves].type === sp.type) for (let i = 0; i < 4; i++) assert.equal(S.moveOf(sp.evolves, i), S.moveOf(id, i), `${sp.name} espaço ${i}`);   // mudou o tipo (Rattata de Alola → Raticate): os nomes são do tipo, o kit é o mesmo
  }
  for (const type of Object.keys(S.MOVES)) for (let i = 0; i < 4; i++) {
    assert.equal(S.moveFx(type, i), S.MOVE_FX[type][i][0], `${type} espaço ${i}: sem variante, vale o golpe de sempre`);
    assert.equal(S.moveFxText(type, i), S.MOVE_FX[type][i][0] ? S.MOVE_FX[type][i][0].map(S.fxText).join(' · ') : '');
  }
});

test('estável entre sessões: o kit sai só da raiz da linha, e carregar o shared.js de novo dá os mesmos kits', () => {
  const file = require.resolve('../shared.js'), first = Object.fromEntries(Object.keys(S.SPECIES).map(id => [id, S.kitOf(id).join('')]));
  delete require.cache[file];
  const again = require(file);
  for (const id of Object.keys(first)) assert.equal(again.kitOf(id).join(''), first[id], S.SPECIES[id].name);
  assert.equal(again.kitOf('linha-que-nao-existe').length, 4);   // espécie desconhecida não derruba ninguém: só dá um kit qualquer
});

test('igual no cliente e no servidor: os dois pedem o golpe pelo kit da criatura, não pelo tipo', () => {
  assert.match(read('server.js'), /fx = S\.moveFxOf\(src\.sp, idx\)/);
  assert.doesNotMatch(read('server.js'), /S\.moveFx\(S\.SPECIES\[src\.sp\]\.type/);
  const html = read('index.html');
  assert.match(html, /const b = document\.createElement\('button'\), locked = me\.level < slot\.unlock, v = S\.kitOf\(me\.species\)\[i\], fx = S\.moveFxOf\(me\.species, i\), fxTxt = S\.moveFxTextOf\(me\.species, i\), name = S\.moveOf\(me\.species, i\);/);
  assert.match(html, /key = me\.species \+ ':' \+ me\.level/);        // trocar de linha, mesmo tipo, ou evoluir mudando de tipo, refaz os botões
  assert.match(html, /<h3>Ataques da linha<\/h3>\$\{S\.SLOTS\.map\(\(s, i\) => `<div>\$\{S\.moveOf\(id, i\)\}/);
  assert.doesNotMatch(html, /S\.MOVES\[type\]\[i\]<\/span>/);
});

test('nenhum kit de linha esmaga nem é esmagado: cada um dos 16 kits de cada tipo ganha de 50% a 80% de um adversário sem efeito', () => {
  const out = [];
  for (const type of B.TYPES) for (const { kit, win } of B.kitStrength(type, 300, 11)) if (win < 0.5 || win > 0.8) out.push(`${type}${kit.join('')}: ${(win * 100).toFixed(0)}%`);
  assert.deepEqual(out, []);
});

test('o simulador não pende para um lado: num espelho, cada lado vence metade', () => {
  // com quem age primeiro alternando fixo (A, B, A, B…), as recargas de 2,5 s, 5 s e 9 s vencem sempre na mesma paridade de passo e o lado A
  // dava a primeira batida em todo encontro de projéteis: chegou a haver 22 pontos entre "como A" e "como B" no mesmo confronto
  for (const [type, kit] of [['Água', B.BASE_KIT], ['Inseto', B.BASE_KIT], ['Metal', B.KITS[15]], ['Veneno', B.KITS[10]]]) {
    const w = B.pair({ type, kit }, { type, kit }, 1500, 11).win;
    assert.ok(Math.abs(w - 0.5) < 0.04, `${type}${kit.join('')}: o lado A vence ${(w * 100).toFixed(1)}%`);
  }
});

test('os kits alternativos não esmagam nem são esmagados: os quatro cantos de cada par de tipos (de sempre e alternativo, dos dois lados) ficam entre 30% e 70%', () => {
  const out = [], A = B.BASE_KIT, Z = B.KITS[15];
  for (const a of B.TYPES) for (const b of B.TYPES) if (a !== b) for (const [ka, kb] of [[A, A], [Z, A], [A, Z], [Z, Z]]) {
    const w = B.pair({ type: a, kit: ka }, { type: b, kit: kb }, 200, 11).win;    // 200 duelos: com menos, o ruído já raspa na faixa
    if (w < 0.3 || w > 0.7) out.push(`${a}${ka.join('')} × ${b}${kb.join('')}: ${(w * 100).toFixed(0)}%`);
  }
  assert.deepEqual(out, []);
});
