// Teste ponta a ponta das formas raras, contra o servidor de verdade (sem navegador): node tools/e2e-formas-raras.js
// Levanta o servidor numa cópia temporária do projeto (nunca no repositório, nunca em data/), com chances forçadas para o teste
// acabar logo (metade dos selvagens nasce rara, três espécies no mundo inteiro para a repetida aparecer, rara sempre no nível 1,
// captura quase certa, carta de 3 s), e dirige o protocolo por WebSocket como o navegador faria: entra, teleporta para o lado de um
// selvagem, lança o cristal, captura.
// Confere o que a issue #3 pede: a mensagem só muda quando é rara, a marca no Bestiário, o anúncio, a carta da repetida nas três
// saídas (trocar, ficar com a minha, tempo esgotado), o mercado (anunciar, comprar, cancelar) e o campo sobrevivendo a sair e voltar
// e ao servidor cair com um anúncio aberto. Sai com código 1 se qualquer conferência falhar.
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const WebSocket = require('ws');
const ROOT = path.join(__dirname, '..'), PORT = 3177, NAME = 'Zora' + (Date.now() % 1000);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let server = null;
const check = (ok, what) => { checks.push([!!ok, what]); log(ok ? '  ok  ' : ' FALHA', what); };
const step = async (what, fn) => { try { return await fn(); } catch (e) { throw new Error(`${what}: ${e.message}`, { cause: e }); } };   // diz qual espera estourou

// ---------- cópia temporária com as chances forçadas ----------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feralis-e2e-'));
fs.mkdirSync(path.join(TMP, 'data'));
for (const f of fs.readdirSync(ROOT)) if (/\.(js|html)$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(TMP, f));
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(TMP, 'node_modules'));
const patch = (file, pairs) => { let s = fs.readFileSync(path.join(TMP, file), 'utf8'); for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(`${file}: não achei "${a.slice(0, 60)}"`); s = s.split(a).join(b); } fs.writeFileSync(path.join(TMP, file), s); };
patch('shared.js', [
  ['const SHINY = { wild: 1 / 512, legend: 1 / 64, coins: 250, wait: 15000 };', 'const SHINY = { wild: 0.5, legend: 1 / 64, coins: 250, wait: 3000 };'],
  ['const CATCH = { base: 0.15,', 'const CATCH = { base: 0.9,'],
  ['CAP_START = 10;', 'CAP_START = 500;'],                      // cristais de captura à vontade: no jogo eles caem de selvagens derrotados, e aqui ninguém derrota nada
]);
const SIX = 'for (let i = 0; i < 6; i++) { s = (s * 16807) % 2147483647; sub.push(pool[s % pool.length]); }';
patch('server.js', [[SIX, SIX.replace('i < 6', 'i < 2')],
  // o Mundo Aberto inteiro com 3 espécies (e as evoluções delas): a repetida aparece logo, em qualquer lugar do mapa
  ['pool = S.ARENAS[S.biomeAt(w.x, w.z)].pool;', 'pool = S.ARENAS[0].pool.slice(0, 3);'],
  // rara sempre no nível 1 e comum nunca abaixo do 2: "sem resposta fica a de nível maior" não depende do nível que o mapa sorteou
  ['w.shiny = S.shinyRoll(false);', 'w.shiny = S.shinyRoll(false); if (w.shiny) w.level = 1; else if (w.level < 2) w.level = 2;'],
  // toda conta entra com 1.000 moedas: conta nova começa sem nada, e o comprador precisa pagar o anúncio
  ['p.coins = Math.max(0, (old && old.coins) | 0);', 'p.coins = Math.max(0, (old && old.coins) | 0) + 1000;']]);

async function startServer() {
  server = spawn(process.execPath, ['server.js'], { cwd: TMP, env: { ...process.env, PORT: String(PORT), MARKET_COOLDOWN_MS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });   // sem a espera de uma hora entre anúncios (MARKET_COOLDOWN_MS): o teste anuncia três vezes
  let out = ''; server.stdout.on('data', d => { out += d; }); server.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 90 && !/rodando em/.test(out); i++) { if (server.exitCode !== null) break; await sleep(1000); }
  if (!/rodando em/.test(out)) throw new Error('o servidor não subiu:\n' + out);
}
const stopServer = signal => new Promise(res => { if (!server || server.exitCode !== null) return res(); server.once('exit', res); server.kill(signal); });

// ---------- um jogador: a conexão WebSocket e o que o navegador faria por ele ----------
async function player(name) {
  const ws = new WebSocket('ws://localhost:' + PORT), seen = [], waiters = [];
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  ws.on('message', raw => { let m; try { m = JSON.parse(raw); } catch { return; } seen.push(m); for (let i = 0; i < waiters.length; i++) if (waiters[i].pred(m)) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); m.__used = true; return w.res(m); } });
  const send = m => ws.send(JSON.stringify(m));
  const wait = (pred, ms = 20000) => new Promise((res, rej) => { const hit = seen.find(m => pred(m) && !m.__used); if (hit) { hit.__used = true; return res(hit); } const w = { pred, res, timer: setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error('tempo esgotado esperando o servidor')); }, ms) }; waiters.push(w); });
  const join = async () => { send({ t: 'login', name }); const prof = await wait(m => m.t === 'profile'); send({ t: 'join', mode: 'explore' }); const w = await wait(m => m.t === 'welcome'); return { prof, w }; };
  return { ws, seen, send, wait, join, close: () => ws.close() };
}

// ---------- o que o teste viu e capturou ----------
// `mons` e `dexSh` são os últimos que o servidor mandou; `st` é o estado vivo dos selvagens; `caught` são as capturas do teste,
// fora de campo por definição (a criatura em uso nunca é alvo).
const newCtx = welcome => ({ base: welcome.base, mons: welcome.mons, dexSh: welcome.dexSh, st: {}, cards: [], caught: new Set(), skip: new Set(), captures: 0, misses: 0 });
const commonsHeld = c => [...c.caught].filter(k => c.mons[k] && !c.mons[k].sh), raresHeld = c => [...c.caught].filter(k => c.mons[k] && !!c.mons[k].sh);
const mark = (c, id, v) => { c.st[id] = { ...(c.st[id] || {}), ...v }; };        // recado parcial (vida, morto)
const put = (c, w) => { c.st[w.id] = { ...w }; };                                // publicação inteira substitui: o servidor reutiliza o id ao nascer de novo, com outro sorteio
const sync = (me, c) => {
  for (const m of me.seen) {
    if (m.t === 'wspawn') put(c, m.w); else if (m.t === 'gone') for (const id of m.ids) mark(c, id, { dead: true });
    else if (m.t === 'capend') mark(c, m.tgt, { dead: m.ok, hp: 0 }); else if (m.t === 'hp' && c.st[m.id]) mark(c, m.id, { hp: m.hp });
    else if (m.t === 'mons' && m.got) c.mons = m.mons; else if (m.t === 'mstate') c.dexSh = m.dexSh; else if (m.t === 'dex' && m.sh) c.dexSh = { ...c.dexSh, [m.sp]: 1 };
  }
};

// A ordem dos alvos não pode depender de sorte: a forma rara nunca sai do acervo por uma captura comum, então, se as raras de
// todas as espécies entrarem antes de qualquer comum, nenhuma comum entra mais e a carta (que exige ter a comum) nunca aparece.
// Primeiro as comuns de espécie nova, depois a rara de uma espécie que já tem na forma comum (a carta), o resto por último.
// Rara de espécie que se tem na forma comum só é alvo quando é uma das três cartas: a quarta nunca aparece.
function pickTarget(c, alive, round) {
  const mons = c.mons, own = sp => !!mons[sp] && !mons[sp].sh,                                 // tem a forma comum dessa espécie
    card = f => alive.find(x => x.sh === 1 && x.sp !== c.base && own(x.sp) && f(x)),            // capturar uma dessas abre a carta
    fresh = f => alive.filter(x => x.sp !== c.base && !mons[x.sp] && f(x)),                     // espécie que ainda não tem: entra em qualquer forma
    rest = alive.filter(x => x.sp !== c.base && !(x.sh === 1 && own(x.sp)));                    // qualquer outra que não abre carta
  return (c.cards.length === 2 && card(x => x.level < mons[x.sp].level))     // terceira carta: sem resposta fica a de nível maior, então a rara tem de ser a mais fraca
    || (c.cards.length < 2 && card(() => true))
    || (commonsHeld(c).length < 2 && fresh(x => !('sh' in x)).sort((a, b) => b.level - a.level)[0])
    || (raresHeld(c).length < 3 && fresh(x => x.sh === 1)[0])
    || rest[round % rest.length];
}

// Uma tentativa: teleporta para o lado do alvo, lança o cristal e captura. Devolve onde a captura terminou, ou null se ela não valeu.
async function tryCapture(me, c, target) {
  me.send({ t: 'pos', x: target.x + 2, y: target.y, z: target.z, f: 0 }); await sleep(40);
  me.send({ t: 'capthrow' }); const used = await me.wait(m => m.t === 'capused', 3000).catch(() => null);
  if (used && used.ok === false) throw new Error('os cristais de captura acabaram (CAP_START na cópia temporária)');
  if (!used) { c.misses++; me.send({ t: 'return', here: true }); await sleep(1200); return null; }   // sem cristal lançado: caí (selvagem agressivo) · volta e segue
  const before = me.seen.length; me.send({ t: 'capture', id: target.id });
  const end = await me.wait(m => m.t === 'capend' && m.tgt === target.id, 5000).catch(() => null);
  if (!end) { c.misses++; c.skip.add(target.id); if (c.misses % 3 === 0) { me.send({ t: 'return', here: true }); await sleep(1500); } return null; }   // captura ignorada (caí num selvagem agressivo): volta, larga esse alvo e segue
  return end.ok ? { before } : null;
}

// A carta da repetida: a primeira o teste troca, a segunda fica com a comum, a terceira fica sem resposta.
async function answerCard(me, c, dup, before) {
  const answer = c.cards.length === 0 ? { t: 'dup', swap: true } : c.cards.length === 1 ? { t: 'dup', swap: false } : null;
  if (answer) me.send(answer);
  const fin = await me.wait(m => m.t === 'dupend', 9000);
  await sleep(150); const after = me.seen.slice(before).filter(m => m.t === 'mons' && m.got === dup.sp).pop(); if (after) { c.mons = after.mons; c.caught.add(after.got); }
  c.cards.push({ dup, fin, rec: c.mons[dup.sp] });
  log(`carta ${c.cards.length} (${answer ? answer.swap ? 'trocar' : 'ficar' : 'sem resposta'}): já tinha nível ${dup.have}, rara nível ${dup.got} → ${JSON.stringify(fin)} · acervo: ${JSON.stringify(c.mons[dup.sp])}`);
}

// A caçada: segue capturando até ter as três saídas da carta e material para o mercado e para a queda (três raras e uma comum fora de campo).
async function hunt(me, c) {
  const enough = () => c.cards.length >= 3 && c.captures >= 10 && raresHeld(c).length >= 3 && commonsHeld(c).length >= 1;
  const t0 = Date.now(); let round = 0;
  for (; round < 120 && Date.now() - t0 < 150000 && !enough(); round++) {
    sync(me, c);
    const alive = Object.values(c.st).filter(x => !x.dead && x.hp > 0 && !x.legend && x.sp && !c.skip.has(x.id));
    if (!alive.length) { await sleep(1500); continue; }
    const target = pickTarget(c, alive, round);
    if (!target) { await sleep(1200); continue; }
    const hit = await tryCapture(me, c, target); if (!hit) continue;
    await sleep(350); c.captures++;
    const got = me.seen.slice(hit.before).filter(m => m.t === 'mons' && m.got).pop(); if (got) { c.mons = got.mons; c.caught.add(got.got); }
    const dup = me.seen.slice(hit.before).find(m => m.t === 'dup'); if (dup) await answerCard(me, c, dup, hit.before);
  }
  log(`laço: ${round} rodadas em ${((Date.now() - t0) / 1000).toFixed(0)} s, ${c.captures} capturas, ${c.misses} ignoradas, ${raresHeld(c).length} raras e ${commonsHeld(c).length} comuns fora de campo`);
}

// O que a caçada provou.
function checkHunt(me, c) {
  sync(me, c);
  const mons = c.mons, rare = Object.keys(mons).filter(k => mons[k].sh).length, marked = Object.keys(c.dexSh).length;
  const notes = new Set(me.seen.filter(m => m.t === 'dex' && m.sh).map(m => m.sp)).size, shouts = me.seen.filter(m => m.t === 'note' && /capturou uma forma rara de/.test(m.text)).length;
  check(c.captures >= 10, `${c.captures} capturas feitas (${c.misses} tentativas ignoradas)`);
  check(rare >= 3, `${rare} formas raras no acervo, com sh: true no registro`);
  check(marked > 0 && notes === marked && marked >= rare, `${marked} espécies marcadas no Bestiário (uma nota com a estrela por espécie: ${notes})`);
  check(shouts >= rare, `${shouts} anúncios "capturou uma forma rara de…"`);
  check(c.cards.length >= 3, `a carta da repetida apareceu ${c.cards.length} vezes (só quando já tinha a comum)`);
  const [c1, c2, c3] = c.cards;
  check(!!c1 && c1.fin.swap === true && c1.rec && c1.rec.sh && c1.rec.level === c1.dup.got, `trocar: a rara entrou no nível ${c1 && c1.dup.got} → ${JSON.stringify(c1 && c1.rec)}`);
  check(!!c2 && c2.fin.swap === false && c2.fin.coins === 250 && c2.rec && !c2.rec.sh && c2.rec.level === c2.dup.have, `ficar com a minha: a comum nível ${c2 && c2.dup.have} ficou, ${c2 && c2.fin.coins} moedas de consolação, carteira ${c2 && c2.fin.total}`);
  check(!!c3 && c3.fin.swap === false && c3.fin.coins === 250 && c3.rec && !c3.rec.sh && c3.rec.level === c3.dup.have, `sem resposta em 3 s: ficou a de nível maior (a sua, nível ${c3 && c3.dup.have}) e veio o consolo`);
}

// ---------- mercado: anunciar, cancelar, comprar; a marca do Bestiário nunca sai ----------
async function market(me, c) {
  const rareId = raresHeld(c)[0], coinId = commonsHeld(c)[0];
  check(!!rareId && !!coinId, 'há uma rara e uma comum fora de campo para os anúncios');
  me.send({ t: 'mpost', kind: 'mon', id: rareId, price: 500 }); const s1 = await step('anunciar (mstate)', () => me.wait(m => m.t === 'mstate' && m.mine, 4000));
  const line = await step('anunciar (linha do chat)', () => me.wait(m => m.t === 'chat' && m.line && m.line.sale, 4000).catch(() => null)), headline = line ? line.line.text.replace(new RegExp('^' + NAME + ' vende '), '') : '';
  check(/^★ /.test(headline), `o anúncio sai com a estrela no nome: "${line && line.line.text}"`);
  check(!s1.mons[rareId] && s1.dexSh[rareId] === 1, 'anunciada, a criatura sai do acervo; a marca do Bestiário fica');
  me.send({ t: 'mcancel' }); const s2 = await step('cancelar (mstate)', () => me.wait(m => m.t === 'mstate' && !m.mine && m.mons[rareId], 4000));
  check(s2.mons[rareId].sh === true, `cancelado: a rara volta com sh (${JSON.stringify(s2.mons[rareId])})`);
  // comprar: outro jogador leva a rara com o campo e ganha a marca
  const buyer = await player(NAME + '2'); const b0 = await buyer.join();
  me.send({ t: 'mpost', kind: 'mon', id: rareId, price: 100 }); const s3 = await step('anunciar de novo (mstate)', () => me.wait(m => m.t === 'mstate' && m.mine, 4000));
  buyer.send({ t: 'mbuy', id: s3.mine }); const done = await step('comprar (mdone)', () => buyer.wait(m => m.t === 'mdone', 6000).catch(e => { throw new Error(e.message + ' · último aviso ao comprador: ' + JSON.stringify((buyer.seen.filter(m => m.t === 'note').pop() || {}).text)); })); const bs = await step('comprar (mstate do comprador)', () => buyer.wait(m => m.t === 'mstate' && m.mons[rareId], 6000));
  check(/^Compra feita: ★ /.test(done.text) && bs.mons[rareId].sh === true && bs.dexSh[rareId] === 1 && !b0.w.dexSh[rareId], `compra: "${done.text}" · o comprador recebe a rara com sh e ganha a marca`);
  const s4 = await step('venda concluída (mstate do vendedor)', () => me.wait(m => m.t === 'mstate' && !m.mons[rareId] && !m.mine, 4000));
  check(s4.dexSh[rareId] === 1, 'vendida: sai do acervo do vendedor; a marca do Bestiário é permanente');
  buyer.close();
  return { rareId, marks: Object.keys(s4.dexSh).sort().join() };
}

// ---------- sair e voltar, e o servidor cair com um anúncio aberto ----------
async function rejoinAndCrash(me, c, mkt) {
  const rareNow = raresHeld(c).filter(k => k !== mkt.rareId), nMarks = mkt.marks.split(',').length;
  me.close(); await sleep(1200);
  const back = await player(NAME); const b1 = await back.join();
  check(rareNow.length > 0 && rareNow.every(k => b1.w.mons[k] && b1.w.mons[k].sh) && Object.keys(b1.w.dexSh).sort().join() === mkt.marks && !b1.w.mons[mkt.rareId] && b1.w.dexSh[mkt.rareId] === 1,
    `saiu e voltou: ${Object.keys(b1.w.dexSh).length} marcas no Bestiário, as ${rareNow.length} raras do acervo com sh, e a vendida (${mkt.rareId}) fora do acervo com a marca permanente`);
  check(b1.prof.p.dexRare === nMarks, `perfil: ${b1.prof.p.dexRare} forma(s) rara(s) no resumo da conta`);
  back.send({ t: 'mpost', kind: 'mon', id: rareNow[0], price: 10 }); await step('anúncio antes da queda', () => back.wait(m => m.t === 'mstate' && m.mine, 4000));
  await sleep(1300);                                                  // a gravação em arquivo espera 1 s (save): deixa o anúncio aberto chegar ao arquivo
  back.close(); await sleep(300);
  await stopServer('SIGKILL'); log('servidor derrubado com um anúncio aberto');
  await startServer();
  const again = await player(NAME); const b2 = await again.join();
  check(b2.w.mons[rareNow[0]] && b2.w.mons[rareNow[0]].sh === true, `depois da queda: a rara que estava anunciada (${rareNow[0]}) voltou ao acervo com sh (${JSON.stringify(b2.w.mons[rareNow[0]])})`);
  check(Object.keys(b2.w.dexSh).sort().join() === mkt.marks && rareNow.every(k => b2.w.mons[k] && b2.w.mons[k].sh), 'depois da queda: as marcas do Bestiário e as outras raras estão como antes');
  await sleep(1300);                                                  // a entrada gravou a conta: espera a gravação
  const saved = JSON.parse(fs.readFileSync(path.join(TMP, 'data', 'players.json'), 'utf8'))[NAME];
  check(!!saved && Object.keys(saved.dexSh).length === nMarks && Object.keys(saved.mons).filter(k => saved.mons[k].sh).length >= rareNow.length, 'no arquivo: dexSh gravado junto da conta e sh nos registros');
  again.close();
}

(async () => {
  await startServer();
  const me = await player(NAME);
  const { prof, w: welcome } = await step('entrar', () => me.join());
  const shinies = welcome.wilds.filter(x => x.sh === 1).length, commons = welcome.wilds.filter(x => !('sh' in x)).length;
  check(shinies > 10 && commons > 10, `na entrada, ${shinies} selvagens chegam com sh: 1 e ${commons} sem o campo (metade sorteada)`);
  check(JSON.stringify(welcome.dexSh) === '{}' && !('sh' in welcome.mons[welcome.base]) && !('sh' in welcome.you) && prof.p.dexRare === 0, 'conta nova: sem marca no Bestiário, sem sh na criatura inicial nem no próprio jogador, 0 formas raras no perfil');
  const c = newCtx(welcome); for (const x of welcome.wilds) put(c, x);
  await hunt(me, c); checkHunt(me, c);
  const mkt = await market(me, c);
  await rejoinAndCrash(me, c, mkt);
  await stopServer('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
  const failed = checks.filter(x => !x[0]).length;
  log(`\n${checks.length - failed} de ${checks.length} conferências passaram`);
  process.exit(failed ? 1 : 0);
})().catch(async e => {
  console.error('\nE2E FALHOU:', e.message);
  for (const x of checks) if (!x[0]) console.error('  FALHA', x[1]);
  await stopServer('SIGKILL'); fs.rmSync(TMP, { recursive: true, force: true }); process.exit(1);
});
