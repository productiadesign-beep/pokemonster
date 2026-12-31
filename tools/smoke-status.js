// Verificação ponta a ponta das condições de combate, sem navegador: sobe o servidor desta pasta (numa porta livre, contas só por nome), faz
// um jogador entrar pelo WebSocket, leva-o até um selvagem e provoca o selvagem com o ataque básico. Confere, nas mensagens que o navegador
// receberia, o que a issue #2 (golpes com efeito) pede: o golpe que aplicou traz o status e a máscara do alvo, no estado a máscara é
// sempre o último campo e só existe quando há alguma condição, ela segue nos golpes de quem a tem, o dano contínuo chega com a fonte e
// derruba a vítima com o abate em nome de quem aplicou, e o empurrão afasta o selvagem.
// O status vem do golpe do kit da linha do selvagem (segunda fase): é o servidor aplicando o mesmo shared.js que o navegador carrega.
// Para o resultado ser sempre o mesmo, todo sorteio vale 0,5 (sem crítico, sem esquiva) menos o do golpe: dentro de fxHit vale 0, então
// todo status de que o golpe tem chance pega sempre. O jogador novo só tem o espaço 1, e nenhum inicial começa com status nele; por isso o
// teste entra pelo lado do selvagem: procura um cujo espaço 1 traga status do qual o inicial não é imune e deixa-o bater no jogador.
// A turma de 6 espécies de cada arena é sorteada a cada 10 min pelo relógio (Date.now); com o sorteio fixo, todo selvagem é a 4ª da turma.
// Para a Arena 1 ter sempre a mesma turma, o relógio do servidor começa numa janela escolhida (WINDOW), em que essa 4ª espécie traz veneno
// no primeiro golpe. Rode com: node tools/smoke-status.js
const path = require('path'), net = require('net');
const WebSocket = require('ws');
const S = require(path.join(__dirname, '..', 'shared.js'));

Math.random = () => (new Error().stack.includes('fxHit') ? 0 : 0.5);   // o sorteio do efeito dá certo; os outros ficam no meio
const WINDOW = 3077, boot = Date.now(), clock = Date.now;                // o tempo corre normalmente, a partir de uma janela de 10 min fixa
Date.now = () => WINDOW * 600000 + (clock() - boot);
process.env.AUTH_REQUIRED = '0';                                          // sem chaves do Supabase: só o nome
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const statusOf = sp => (S.moveFxOf(sp, 0) || []).find(e => S.FX_KINDS[e[0]]?.icon);       // o status do primeiro golpe do kit da linha, se tem

(async () => {
  process.env.PORT = await freePort();
  require(path.join(__dirname, '..', 'server.js'));                       // sobe sozinho (não exporta nada) e fica até o fim
  const ws = new WebSocket('ws://127.0.0.1:' + process.env.PORT), got = [];
  ws.on('message', raw => got.push(JSON.parse(raw)));
  await new Promise(r => ws.on('open', r));
  const me = new Promise(r => { const h = setInterval(() => { const w = got.find(m => m.t === 'welcome'); if (w) { clearInterval(h); r(w); } }, 20); });
  const mine = S.FIRST[0], myType = S.SPECIES[mine].type;
  ws.send(JSON.stringify({ t: 'join', name: 'Fumaca' + (boot % 1000), base: mine, mode: 'battle' }));      // conta nova a cada vez: direto para a Arena 1, com o inicial pedido
  const w = await me;
  // um selvagem vivo, de nível baixo, cujo primeiro golpe traga status do qual o inicial não é imune; de preferência fogo ou veneno (aí o dano contínuo aparece no jogador)
  const able = w.wilds.filter(x => !x.dead && !x.r && statusOf(x.sp) && !S.FX_KINDS[statusOf(x.sp)[0]].immune.includes(myType)).sort((a, b) => a.level - b.level);
  const wild = able.find(x => S.FX_DOTS.includes(statusOf(x.sp)[0])) || able[0];
  if (!wild) throw new Error('nenhum selvagem com status no espaço 1 nesta arena');
  const st = statusOf(wild.sp)[0], BIT = S.FX[st];
  ws.send(JSON.stringify({ t: 'pos', x: wild.x + 1.5, z: wild.z, y: wild.y, f: Math.PI, d: false }));
  await sleep(300);                                                       // o jogador sem condição nenhuma manda o estado sem o campo da máscara
  const before = got.filter(m => m.t === 'state').some(m => m.p.some(e => e[0] === w.id && e.length === 9));
  const x0 = wild.x, z0 = wild.z, t0 = Date.now(), hitT0 = got.length, died = () => got.find(m => m.t === 'die' && m.tgt === w.id);
  ws.send(JSON.stringify({ t: 'attack', m: S.BASIC.id, tid: wild.id }));  // provoca: selvagem só revida quem o atacou, e atacar encerra a proteção de chegada
  const since = () => got.slice(hitT0);
  // espera o status pegar no jogador; com fogo ou veneno, espera também a primeira picada
  const until = (ok, ms) => new Promise(r => { const h = setInterval(() => { if (ok() || Date.now() - t0 > ms) { clearInterval(h); r(); } }, 40); });
  await until(() => since().some(m => m.t === 'hit' && m.tgt === w.id && m.cx), 4000);
  const poisoned = since().find(m => m.t === 'hit' && m.tgt === w.id && m.cx);
  if (S.FX_DOTS.includes(st)) await until(() => since().some(m => m.t === 'hit' && m.src === st && m.tgt === w.id), 2500);
  // agora o jogador revida com o seu primeiro golpe: o golpe dele leva a máscara (sx) e, se empurra, afasta o selvagem
  const mark = got.length; ws.send(JSON.stringify({ t: 'attack', m: 0, tid: wild.id }));
  await sleep(700);
  const back = got.slice(mark).find(m => m.t === 'hit' && m.src === w.id && m.tgt === wild.id);
  // o abate pelo dano contínuo: com a picada em metade da vida (forçado aqui), o veneno derruba em duas; o jogador se afasta defendendo
  S.FX_KINDS[st].dot = 0.5;
  const away = got.filter(m => m.t === 'state').pop(), far = away && away.w.find(e => e[0] === wild.id);
  ws.send(JSON.stringify({ t: 'pos', x: (far ? far[1] : wild.x) + 11, z: far ? far[2] : wild.z, y: wild.y, f: Math.PI, d: true }));
  const t1 = Date.now();
  while (Date.now() - t1 < 5000 && !died()) await sleep(100);
  await sleep(300);
  const dots = since().filter(h => h.t === 'hit' && h.src === st && h.tgt === w.id);
  const masked = since().filter(m => m.t === 'state' && m.p.some(e => e[0] === w.id && e.length === 10 && e[9] === BIT));
  const states = got.filter(m => m.t === 'state');
  // o invariante do estado: a máscara é sempre o último campo, e só existe quando há alguma condição (de jogadores e de selvagens)
  const shaped = states.every(m => [...m.p, ...m.w].every(e => (e[0][0] === 'p' ? e.length === 9 : e.length === 5) || (e[e.length - 1] > 0 && e[e.length - 1] < 128)));
  const pushed = since().some(m => m.t === 'state' && m.w.some(e => e[0] === wild.id && Math.hypot(e[1] - x0, e[2] - z0) >= 1));
  const final = got.filter(h => h.t === 'hit' && h.tgt === w.id).pop(), die = died();      // o último golpe recebido tem de ser a picada
  const check = (name, ok) => { console.log((ok ? 'ok  ' : 'FALHOU  ') + name); if (!ok) process.exitCode = 1; };
  check(`o golpe do selvagem traz o status do kit da linha (${S.moveOf(wild.sp, 0)}: fx=${JSON.stringify(poisoned && poisoned.fx)}, cx=${poisoned && poisoned.cx})`, !!(poisoned && poisoned.fx.includes(st) && poisoned.cx === BIT));
  check(`o estado do jogador leva a máscara como último campo (${w.id} com ${BIT})`, masked.length >= 1);
  check('no estado, a máscara é sempre o último campo e só existe quando há condição', before && shaped);
  check(S.FX_DOTS.includes(st) ? `o dano contínuo chega com a fonte (${st} em ${S.SPECIES[mine].name}: ${dots.length} picada${dots.length === 1 ? '' : 's'})` : `sem fogo nem veneno neste confronto (${st}): dano contínuo não exercitado`, !S.FX_DOTS.includes(st) || dots.length >= 1);
  check(`quem tem status leva a máscara nos próprios golpes (sx=${back && back.sx})`, !!(back && back.sx === BIT));
  check(back && back.push ? `o empurrão do golpe afasta o selvagem (${S.moveOf(mine, 0)}: ${back.push} m)` : 'o primeiro golpe do inicial não empurra: empurrão não exercitado', !back || !back.push || pushed);
  check(`o dano contínuo derruba o jogador e o abate é de quem aplicou (último golpe: ${final && final.src}, die.by=${die && die.by}, selvagem ${wild.id})`,
    !!(die && die.by === wild.id && final && final.src === st && final.hp === 0));
  console.log(process.exitCode ? '\nFALHOU' : '\ntudo certo');
  ws.close(); setTimeout(() => process.exit(process.exitCode || 0), 300);
})().catch(e => { console.error(e); process.exit(1); });
