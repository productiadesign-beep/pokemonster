// Simulador sem interface: duelo automático entre duas criaturas de mesma força, tipo contra tipo.
// Serve para duas perguntas da issue #2 (golpes com efeito): nenhum tipo passou a esmagar outro? e, sem chance de status, o tempo
// médio de abate continua o de antes? Usa as mesmas funções do jogo (shared.js: damageOf, fxHit, fxUse, fxTick), então o que se mede
// aqui é o que acontece no servidor. Rode com: node tools/balance.js [duelos por par] [--csv]
//
// O duelo: dois lutadores com a mesma ficha (SIM), um de cada tipo, a SIM.start metros um do outro e com a energia cheia, como num
// duelo entre jogadores. Cada tipo pode vir como 'Fogo' (o kit de sempre, a identidade do tipo) ou como { type, kit } (um kit de linha:
// kit[i] diz se o espaço i usa o golpe de sempre, 0, ou a alternativa, 1: segunda fase da issue #2). Cada um anda até o corpo a corpo e solta o golpe mais forte que a recarga, a energia e o alcance deixarem
// (golpe forte, de área, projétil, golpe comum e o básico), respeitando os 300 ms entre golpes do jogo e uma reação de quem joga. Sem defesa, sem joias, sem poções e
// sem vantagem de tipo: o confronto é neutro, de modo que só os efeitos dos golpes separam os dois. O empurrão afasta o alvo, que
// precisa voltar correndo; a cada segundo, o dano contínuo de quem queima ou está envenenado. Vence quem zerar a vida do outro; no
// tempo (SIM.max segundos), quem tiver mais vida.
//
//   opts.fx      false desliga todo efeito (nenhum golpe traz status, dreno, escudo ou empurrão): é o jogo de antes
//   opts.legacy  true calcula o dano pela conta que estava em linha no servidor antes de damageOf existir
// Cada golpe sai 300 ms (o mínimo do jogo) depois do anterior mais uma reação de 0 a SIM.gap ms: ninguém joga no milissegundo exato, e
// é essa variação que impede o duelo de acabar sempre 'no mesmo golpe' — sem ela, qualquer efeito que valha um golpe daria vitória certa.
const path = require('path');
const S = require(path.join(__dirname, '..', 'shared.js'));

const SIM = { dt: 50, max: 30000, start: 6, near: 2.4, run: 3.4, react: 300, gap: 250, level: 20, hp: 50, atk: 10, def: 6 };   // o relógio corre em ms, como no servidor: dt por passo · max de duelo · react de cada um até o primeiro golpe   // ficha média das mecânicas (vida ~50, ataque ~10, defesa ~6) no nível 20, meio da progressão · react: até quando cada um demora a dar o primeiro golpe
const TYPES = Object.keys(S.MOVES), NONE = 'Nenhum';           // Nenhum: adversário de referência, com os mesmos golpes e sem efeito algum
const BASE_KIT = [0, 0, 0, 0];                                // o kit de sempre: os quatro golpes de sempre do tipo
const KITS = []; for (let n = 0; n < 16; n++) KITS.push([0, 1, 2, 3].map(i => n >> i & 1));   // os 16 kits possíveis de cada tipo
// Uma criatura de cada tipo (a primeira da biblioteca com um tipo só e que não seja lendária): serve só para as regras que olham a espécie.
const ANCHOR = {}; for (const t of TYPES) ANCHOR[t] = Object.keys(S.SPECIES).find(id => !S.SPECIES[id].legend && S.SPECIES[id].type === t && (S.SPECIES[id].types || []).length === 1);
ANCHOR[NONE] = ANCHOR.Neutro;
const PERKS = S.battlePerks(0);                                 // experiência de batalha zero: 3% de crítico, sem esquiva
const REACH = [2.9, 14, 4.5, 16], ORDER = [3, 2, 1, 0, S.BASIC.id];   // alcance de cada espaço · a ordem em que o lutador tenta os golpes
// A conta do dano como era, em linha no servidor (para a pergunta "o tempo de abate mudou?").
const legacyDamage = (atkStat, atkLv, defStat, defLv, power, roll, crit) =>
  Math.max(1, Math.round(atkStat * (1 + 0.12 * (atkLv - 1)) * (1 + PERKS.atk) * power * 12 / (12 + defStat * (1 + 0.10 * (defLv - 1))) * roll * (crit ? 1.5 : 1)));

function rng(seed) {                                            // mulberry32: mesma semente, mesmo duelo
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function fighter(id, type, kit, x, r, wake = 0) {
  const maxHp = Math.round(SIM.hp * (1 + 0.15 * (SIM.level - 1)));   // a mesma ficha para todos: a espécie-âncora só serve às regras que olham o tipo
  return { id, kind: 'player', sp: ANCHOR[type], type, kit, level: SIM.level, bx: 0, x, hp: maxHp, maxHp, atk: S.attackOf(SIM.atk, SIM.level, 1 + PERKS.atk), def: S.defenseOf(SIM.def, SIM.level, 1),
           energy: 100, cds: [0, 0, 0, 0, 0], hold: -1, ready: wake, r, dead: false, cond: null, condBy: null };   // r: sorteios próprios (o que um sorteia nunca muda o que o outro rola)   // ready: ninguém solta o primeiro golpe no mesmo instante
}
// Os efeitos do golpe de um espaço para um lutador com o seu kit (null se o golpe não tem, ou se os efeitos estão desligados). O calibrador
// pode pedir uma intensidade para a alternativa (opt.bScale, por espaço) ou trocar a alternativa por uma composição sua (opt.replace).
function effectOf(f, i, opt) {
  if (!opt.fx || f.type === NONE) return null;
  const v = f.kit[i];
  return v && opt.replace && opt.replace[i] ? scaleFx(opt.replace[i], 1) : scaleFx(S.moveFx(f.type, i, v), (opt.scale || 1) * (v && opt.bScale ? opt.bScale[i] || 1 : 1));
}
// Escala (cópia): mesma identidade, outra intensidade; as chances têm teto de 100%.
function scaleFx(raw, sc) { return !raw ? null : sc === 1 ? raw : raw.map(e => [e[0], Math.min(1, e[1] * sc), e[2] == null ? undefined : e[2] * sc]); }
// Um lutador dá um passo: anda até o adversário e, se der, solta o golpe mais forte disponível.
function act(f, foe, opt, t) {
  const r = f.r;
  const mask = S.fxMask(f.cond, t);
  if (!S.fxCanAct(mask)) return;                                // dormindo, congelado ou atordoado: não anda e não bate
  const dir = foe.x > f.x ? 1 : -1, dist = Math.abs(foe.x - f.x);
  if (dist > SIM.near) f.x += dir * Math.min(dist - SIM.near, SIM.run * S.fxSpeedMul(mask) * SIM.dt / 1000);
  if (t < f.ready || t < f.hold) return;                       // tempo de reação até o primeiro golpe e o intervalo até o próximo
  for (const i of ORDER) {
    const slot = i === S.BASIC.id ? S.BASIC : S.SLOTS[i], k = i === S.BASIC.id ? 4 : i;
    if (t < f.cds[k] || f.energy < slot.cost || dist > (i === S.BASIC.id ? 2.9 : REACH[i]) || f.level < slot.unlock) continue;   // fora de alcance: corpo a corpo até 2,9 m
    f.energy -= slot.cost; f.cds[k] = t + slot.cd * 1000 * S.fxCdMul(mask); f.hold = t + 300 + r() * SIM.gap;   // reação de quem joga: o próximo golpe sai 300 a 300+gap ms depois deste
    const fx = effectOf(f, i, opt);
    if (fx) S.fxUse(f, fx, t);
    const crit = r() < PERKS.crit, roll = 0.85 + r() * 0.3, tm = S.fxMask(foe.cond, t);
    let dmg = opt.legacy ? legacyDamage(SIM.atk, SIM.level, SIM.def, SIM.level, slot.power, roll, crit) : S.damageOf(f.atk * S.fxAtkMul(mask), foe.def, slot.power, { roll, crit });
    if (S.fxDefMul(tm) !== 1) dmg = Math.max(1, Math.round(dmg * S.fxDefMul(tm)));
    foe.hp = Math.max(0, foe.hp - dmg); foe.dead = foe.hp <= 0;
    if (opt.log) opt.log.push(`${t} ${f.id} golpe ${i} dano ${dmg} dist ${dist.toFixed(1)} → ${foe.hp}`);
    if (!foe.dead && fx && dmg > 0) {                           // acertou: os efeitos do golpe valem (aqui não há esquiva nem defesa)
      const out = S.fxHit(foe, f, fx, dmg, t, r);
      if (out.push) { foe.x += dir * out.push; if (opt.log) opt.log.push(`${t} ${f.id} empurra ${out.push} m (${out.got.join(',') || 'nada'})`); }   // empurrão: para longe de quem bateu
    }
    return;
  }
}
// Um duelo. Devolve 1 se o tipo a venceu, 0 se perdeu, 0,5 se empatou; e quantos segundos durou.
function duel(a, b, opts = {}, seed = 1) {
  // opts.log: array que recebe o relato do duelo (para entender um resultado)
  const fa = typeof a === 'string' ? { type: a, kit: BASE_KIT } : a, fb = typeof b === 'string' ? { type: b, kit: BASE_KIT } : b;
  const r0 = rng(seed), A = fighter('a', fa.type, fa.kit, 0, rng(seed * 7919 + 17), r0() * SIM.react), B = fighter('b', fb.type, fb.kit, SIM.start, rng(seed * 104729 + 31), r0() * SIM.react), opt = { fx: opts.fx !== false, legacy: !!opts.legacy, scale: opts.scale || 1, bScale: opts.bScale, replace: opts.replace, log: opts.log };
  const bite = f => (k, dmg) => { f.hp = Math.max(0, f.hp - dmg); f.dead = f.hp <= 0; return !f.dead; };
  let nextSec = 1000, t = 0;
  for (; t < SIM.max && !A.dead && !B.dead; t += SIM.dt) {
    // Quem age primeiro em cada passo é sorteado, como a latência de cada jogador. Alternando fixo (A, B, A, B…), as recargas múltiplas
    // de 100 ms vencem sempre na mesma paridade de passo e o lado A daria a primeira batida em todo encontro de projéteis: um viés de
    // até 20 pontos que não existe no jogo.
    if (r0() < 0.5) { act(A, B, opt, t); if (!A.dead) act(B, A, opt, t); } else { act(B, A, opt, t); if (!B.dead) act(A, B, opt, t); }
    if (t + 1e-9 >= nextSec) { nextSec += 1000; for (const f of [A, B]) S.fxTick(f, t, bite(f)); }   // o segundo virou: dano contínuo
  }
  return { win: A.dead && B.dead || (!A.dead && !B.dead && A.hp === B.hp) ? 0.5 : A.dead ? 0 : B.dead ? 1 : A.hp > B.hp ? 1 : 0, secs: t / 1000 };
}
// Taxa de vitória de a sobre b em n duelos (cada um com a sua semente) e a duração média.
function pair(a, b, n = 200, seed = 1, opts = {}) {
  let w = 0, secs = 0;
  for (let i = 0; i < n; i++) { const d = duel(a, b, opts, seed + i); w += d.win; secs += d.secs; }
  return { a: typeof a === 'string' ? a : `${a.type}${a.kit.join('')}`, b: typeof b === 'string' ? b : `${b.type}${b.kit.join('')}`, win: w / n, secs: secs / n };
}
// A força dos 16 kits de um tipo contra o adversário sem efeito (a mesma leitura de strength, kit a kit).
function kitStrength(type, n = 200, seed = 11, opts = {}) { return KITS.map(kit => ({ kit, ...pair({ type, kit }, NONE, n, seed, opts) })); }
// A intensidade de que as alternativas de um tipo precisam para o kit todo alternativo valer o kit de sempre (busca binária sobre os
// quatro espaços de uma vez; os kits mistos ficam entre os dois).
function kitFit({ type, target }, n = 160, seed = 11) {
  let lo = 0.02, hi = 4;
  for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2; if (pair({ type, kit: KITS[15] }, NONE, n, seed, { bScale: [mid, mid, mid, mid] }).win > target) hi = mid; else lo = mid; }
  return { scale: +((lo + hi) / 2).toFixed(3), win: pair({ type, kit: KITS[15] }, NONE, n, seed, { bScale: [(lo + hi) / 2, (lo + hi) / 2, (lo + hi) / 2, (lo + hi) / 2] }).win };
}
// A força de cada tipo: a taxa de vitória contra o adversário sem efeito (50% = o kit não muda nada; quanto acima, mais forte o kit).
function strength(n = 200, seed = 1, opts = {}) { const out = {}; for (const a of TYPES) out[a] = pair(a, NONE, n, seed, opts); return out; }
// Para cada tipo, a escala de chances e magnitudes que dá a força pedida contra o adversário sem efeito (busca binária).
function fit(target = 0.56, n = 160, seed = 11) {
  const out = {};
  for (const a of TYPES) {
    let lo = 0.02, hi = 1;
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (pair(a, NONE, n, seed, { scale: mid }).win > target) hi = mid; else lo = mid; }
    out[a] = { scale: +((lo + hi) / 2).toFixed(3), win: pair(a, NONE, n, seed, { scale: (lo + hi) / 2 }).win };
  }
  return out;
}
// A matriz inteira: todo tipo contra todo tipo (só a metade sem espelho; a outra é o complemento).
function matrix(n = 200, seed = 1, opts = {}) {
  const out = {};
  for (const a of TYPES) { out[a] = {}; for (const b of TYPES) if (b >= a) out[a][b] = pair(a, b, n, seed, opts); }
  for (const a of TYPES) for (const b of TYPES) if (out[a][b] === undefined) { const m = out[b][a]; out[a][b] = { a, b, win: 1 - m.win, secs: m.secs }; }
  return out;
}
module.exports = { SIM, TYPES, NONE, BASE_KIT, KITS, duel, pair, matrix, strength, fit, kitStrength, kitFit };

if (require.main === module) {
  const n = Number(process.argv[2]) || 200, csv = process.argv.includes('--csv'), only = process.argv.includes('--strength'), fitting = process.argv.includes('--fit'), tracing = process.argv.includes('--trace'), kits = process.argv.find(x => x.startsWith('--kits'));
  if (tracing) { const ti = process.argv.indexOf('--trace'), log = [], d = duel(process.argv[ti + 1], process.argv[ti + 2] || NONE, { log }, Number(process.argv[ti + 3]) || 11); console.log(log.join('\n'), '\n→', d); process.exit(0); }
  // --kits[=Tipo]: a força dos 16 kits de cada tipo (ou de um só) contra o adversário sem efeito · --kits-fit: a intensidade de que cada alternativa precisa
  if (kits) {
    const one = kits.includes('=') ? [kits.split('=')[1]] : TYPES;
    for (const type of one) {
      if (process.argv.includes('--kits-fit')) { const a = pair(type, NONE, n, 11).win, f = kitFit({ type, target: a }, n, 11); console.log(type.padEnd(10) + 'de sempre ' + (a * 100).toFixed(0).padStart(3) + '%   alternativo ×' + f.scale + ' → ' + (f.win * 100).toFixed(0) + '%'); continue; }
      const St = kitStrength(type, n, 11), out = St.filter(o => o.win < 0.55 || o.win > 0.79);
      console.log(type.padEnd(10) + 'de sempre ' + (pair(type, NONE, n, 11).win * 100).toFixed(0).padStart(3) + '%   kits ' + St.length + ': de ' + (Math.min(...St.map(o => o.win)) * 100).toFixed(0) + '% a ' + (Math.max(...St.map(o => o.win)) * 100).toFixed(0) + '%' + (out.length ? '   fora de 55% a 79%: ' + out.map(o => o.kit.join('') + ' ' + (o.win * 100).toFixed(0) + '%').join('  ') : ''));
    }
    process.exit(0);
  }
  const M = only || fitting ? null : matrix(n, 11);
  if (fitting) {
    const target = Number((process.argv.find(x => x.startsWith('--target=')) || '').split('=')[1]) || 0.56, F = fit(target, n, 11);
    console.log(`Escala de cada kit para a força de ${(target * 100).toFixed(0)}% contra o adversário sem efeito (${n} duelos)`);
    for (const a of TYPES) console.log(a.padEnd(10) + F[a].scale.toFixed(3) + '   ' + (F[a].win * 100).toFixed(0) + '%');
  }
  else if (only) {
    const St = strength(n, 11), off = strength(n, 11, { fx: false });
    console.log(`Força de cada tipo contra um adversário sem efeito (%, ${n} duelos) · duração média`);
    for (const a of TYPES) console.log(a.padEnd(10) + (St[a].win * 100).toFixed(0).padStart(4) + '%  ' + St[a].secs.toFixed(2) + ' s   sem efeito: ' + (off[a].win * 100).toFixed(0) + '% ' + off[a].secs.toFixed(2) + ' s');
  }
  else if (csv) { console.log('tipo,' + TYPES.join(',')); for (const a of TYPES) console.log(a + ',' + TYPES.map(b => M[a][b].win.toFixed(3)).join(',')); }
  else {
    const w = Math.max(...TYPES.map(t => t.length));
    console.log(`Vitórias de quem está na linha, em % (${n} duelos por par, confronto neutro de mesma força)`);
    console.log(' '.repeat(w + 2) + TYPES.map(t => t.slice(0, 3).padStart(4)).join(''));
    for (const a of TYPES) console.log(a.padEnd(w) + '  ' + TYPES.map(b => (M[a][b].win * 100).toFixed(0).padStart(4)).join(''));
    const out = [];
    for (const a of TYPES) for (const b of TYPES) if (a !== b && (M[a][b].win < 0.35 || M[a][b].win > 0.65)) out.push(`${a} × ${b}: ${(M[a][b].win * 100).toFixed(0)}%`);
    console.log(`\nFora da faixa de 35% a 65%: ${out.length} de ${TYPES.length * (TYPES.length - 1)} confrontos`);
    for (const x of out) console.log('  ' + x);
    const off = pair('Fogo', 'Planta', n, 11, { fx: false }), leg = pair('Fogo', 'Planta', n, 11, { fx: false, legacy: true });
    console.log(`\nSem efeitos, Fogo × Planta: duração média ${off.secs.toFixed(2)} s pela conta nova e ${leg.secs.toFixed(2)} s pela conta antiga`);
  }
}
