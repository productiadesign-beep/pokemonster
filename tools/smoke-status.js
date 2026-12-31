// Verificação ponta a ponta das condições de combate, sem navegador: sobe o servidor desta pasta (numa porta livre, contas só por nome), faz
// um jogador entrar pelo WebSocket, leva-o até um selvagem e bate com o primeiro golpe até o status pegar. Confere, nas mensagens que o
// navegador receberia, o que a issue #2 (golpes com efeito) pede: o golpe que aplicou traz o status e a máscara do alvo, a máscara segue
// no estado (último campo, só quando há alguma) e nos golpes de quem a tem, o dano contínuo chega com a fonte e derruba o selvagem com o
// abate em nome de quem aplicou, e o empurrão de um golpe chega ao jogador empurrado como recado (a posição dele vem do navegador).
// Para o resultado ser sempre o mesmo, todo sorteio vale 0,5 (sem crítico, sem esquiva) menos o do golpe: dentro de fxHit vale 0, então o
// primeiro golpe de Fogo (2% de queimadura) queima sempre. Rode com: node tools/smoke-status.js
const path = require('path'), net = require('net');
const WebSocket = require('ws');
const S = require(path.join(__dirname, '..', 'shared.js'));

Math.random = () => (new Error().stack.includes('fxHit') ? 0 : 0.5);   // o sorteio do efeito dá certo; os outros ficam no meio
process.env.AUTH_REQUIRED = '0';                                          // sem chaves do Supabase: só o nome
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

(async () => {
  process.env.PORT = await freePort();
  require(path.join(__dirname, '..', 'server.js'));                       // sobe sozinho (não exporta nada) e fica até o fim
  const ws = new WebSocket('ws://127.0.0.1:' + process.env.PORT), got = [];
  ws.on('message', raw => got.push(JSON.parse(raw)));
  await new Promise(r => ws.on('open', r));
  const me = new Promise(r => { const h = setInterval(() => { const w = got.find(m => m.t === 'welcome'); if (w) { clearInterval(h); r(w); } }, 20); });
  ws.send(JSON.stringify({ t: 'join', name: 'Fumaca', mode: 'battle' }));      // direto para a Arena 1, onde há selvagens à espera
  const w = await me;
  // um selvagem vivo, de nível baixo e que não seja de Fogo (quem é de Fogo não pega queimadura)
  const wild = w.wilds.filter(x => !x.dead && !x.r && S.SPECIES[x.sp].type !== 'Fogo').sort((a, b) => a.level - b.level)[0];
  if (!wild) throw new Error('nenhum selvagem para testar');
  ws.send(JSON.stringify({ t: 'pos', x: wild.x + 1.5, z: wild.z, y: wild.y, f: Math.PI, d: false }));
  await sleep(150);
  const t0 = Date.now(), hitT0 = got.length, died = () => got.find(m => m.t === 'die' && m.tgt === wild.id);
  while (Date.now() - t0 < 4000 && !got.some(m => m.t === 'hit' && m.tgt === wild.id && m.fx)) { ws.send(JSON.stringify({ t: 'attack', m: 0, tid: wild.id })); await sleep(560); }
  await sleep(1300);                                        // tempo para o selvagem revidar e para a primeira picada da queimadura
  // o abate pelo dano contínuo: com a picada em metade da vida (forçado aqui), a queimadura derruba em duas; o jogador se afasta defendendo
  S.FX_KINDS.burn.dot = 0.5;
  const away = got.filter(m => m.t === 'state').pop();
  const far = away && away.w.find(e => e[0] === wild.id);
  ws.send(JSON.stringify({ t: 'pos', x: (far ? far[1] : wild.x) + 11, z: far ? far[2] : wild.z, y: wild.y, f: Math.PI, d: true }));
  const t1 = Date.now();
  while (Date.now() - t1 < 5000 && !died()) await sleep(100);
  await sleep(300);
  const hits = got.slice(hitT0).filter(m => m.t === 'hit' && m.tgt === wild.id), first = hits[0], dots = hits.filter(h => h.src === 'burn');
  const masked = got.slice(hitT0).some(m => m.t === 'state' && m.w.some(e => e[0] === wild.id && e.length === 6 && e[5] === S.FX.burn));
  const states = got.slice(hitT0).filter(m => m.t === 'state');
  // o invariante do estado: a máscara é sempre o último campo, e só existe quando há alguma condição (de jogadores e de selvagens)
  const shaped = states.every(m => [...m.p, ...m.w].every(e => (e[0][0] === 'p' ? e.length === 9 : e.length === 5) || (e[e.length - 1] > 0 && e[e.length - 1] < 128)));
  const somePlain = got.filter(m => m.t === 'state').some(m => [...m.p, ...m.w].some(e => e[0][0] === 'p' ? e.length === 9 : e.length === 5));   // antes do primeiro status, ninguém tem campo extra
  // se o selvagem aplicou status no jogador (depende da espécie que nasceu), a máscara dele chega pelo estado do próprio jogador
  const onMe = got.slice(hitT0).find(m => m.t === 'hit' && m.tgt === w.id && m.cx);
  const mine = states.some(m => m.p.some(e => e[0] === w.id && e.length === 10 && e[9] === onMe.cx));
  const back = got.slice(hitT0).filter(m => m.t === 'hit' && m.src === wild.id);
  const check = (name, ok) => { console.log((ok ? 'ok  ' : 'FALHOU  ') + name); if (!ok) process.exitCode = 1; };
  check(`o golpe que aplicou traz o status e a máscara do alvo (fx=${JSON.stringify(first && first.fx)}, cx=${first && first.cx})`, !!(first && first.fx && first.fx.includes('burn') && first.cx === S.FX.burn));
  check(`o estado leva a máscara do selvagem como último campo (${wild.id} com ${S.FX.burn})`, masked);
  check('no estado, a máscara é sempre o último campo e só existe quando há condição', shaped && somePlain);
  check(`o dano contínuo chega como golpe da queimadura (${dots.length} picada${dots.length === 1 ? '' : 's'})`, dots.length >= 1);
  check(`quem está queimado leva a máscara nos próprios golpes (sx=${back[0] && back[0].sx}; ${back.length} golpe${back.length === 1 ? '' : 's'} do selvagem)`, !!(back[0] && back[0].sx === S.FX.burn));
  const pushed = back.some(h => h.push);
  check(pushed ? 'o empurrão de um golpe chega ao jogador como recado (push)' : 'sem empurrão neste confronto (o selvagem não empurra)', !pushed || got.some(m => m.t === 'push'));
  check(onMe ? `o estado do jogador traz a máscara do status que recebeu (cx=${onMe.cx})` : 'o selvagem não aplicou status no jogador (depende da espécie)', !onMe || mine);
  const last = hits.filter(h => h !== dots[0]).pop(), die = died();
  check(`a queimadura derruba o selvagem e o abate é de quem aplicou (último golpe de ${last && last.src}, die.by=${die && die.by}, jogador ${w.id})`,
    !!(die && die.by === w.id && last && last.src === 'burn' && last.hp === 0));
  console.log(process.exitCode ? '\nFALHOU' : '\ntudo certo');
  ws.close(); setTimeout(() => process.exit(process.exitCode || 0), 300);
})().catch(e => { console.error(e); process.exit(1); });
