// Servidor da prova técnica do Feralis: arquivos estáticos + multiplayer em tempo real.
// O servidor é a autoridade sobre arenas, vidas, selvagens, dano, XP, evolução, captura e Bestiário.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const S = require('./shared.js');
const importApi = require('./import-api.js')(S);

// Credenciais e ajustes ficam em .env.local (fora do Git). Variáveis já definidas no ambiente (hospedagem) têm prioridade.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env.local'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (!m || !m[2]) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* sem .env.local: segue com os padrões */ }
const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, ''), SUPA_ANON = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '';      // chave pública: nome antigo (anon) ou novo (publishable)
const AUTH = !!(SUPA_URL && SUPA_ANON) && process.env.AUTH_REQUIRED !== '0';      // com as chaves do Supabase, entrar exige conta
// Confere no Supabase o token que o navegador recebeu ao entrar; devolve o usuário ou null.
async function authUser(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 4000) return null;
  try {
    const r = await fetch(SUPA_URL + '/auth/v1/user', { headers: { apikey: SUPA_ANON, Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const u = await r.json(); return u && u.id ? u : null;
  } catch { return null; }
}
// Banco de dados: com a chave secreta do Supabase, contas e túneis ficam no Postgres (tabelas players e tunnels) em vez de arquivos.
const SUPA_SECRET = [process.env.SUPABASE_SECRET_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY].find(k => k && /^(sb_secret_|eyJ)/.test(k)) || '';
const DB = AUTH && !!SUPA_SECRET;
async function db(q, opts = {}) {
  const r = await fetch(SUPA_URL + '/rest/v1/' + q, { ...opts, signal: AbortSignal.timeout(12000),
    headers: { apikey: SUPA_SECRET, Authorization: 'Bearer ' + SUPA_SECRET, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error('banco: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
// Modelos 3D importados: servidos do disco quando a pasta existe (desenvolvimento); senão, do bucket público "models" do Storage.
const ASSETS_BASE = process.env.ASSETS_BASE || (SUPA_URL && !fs.existsSync(path.join(__dirname, 'assets', 'imported')) ? SUPA_URL + '/storage/v1/object/public/models/' : '');
const PORT = Number(process.env.PORT) || 3000;
const TEST_MODE = process.env.FERALIS_TEST === '1';      // TEMPORÁRIO: entrega a Poção de Teste (nunca é gravada na conta)
const ROOT = __dirname;
const SAVE = path.join(ROOT, 'data', 'players.json');
const MIME = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2', '.txt': 'text/plain; charset=utf-8' };
const N_ZONES = S.ARENAS.length, N_ARENAS = S.BATTLE, OPEN = S.OPEN;   // zonas = 5 arenas de batalha + Mundo Aberto
const battleOf = p => p.arena < N_ARENAS ? p.arena : (p.battleArena || 0);

// ---------- arquivos estáticos ----------
const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  if (p === '/config.json') {                                  // o que o navegador precisa saber para o cadastro (a chave "anon" é pública)
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(JSON.stringify({ auth: AUTH, supabaseUrl: AUTH ? SUPA_URL : '', supabaseAnonKey: AUTH ? SUPA_ANON : '', assetsBase: ASSETS_BASE }));
  }
  if (p === '/cadastro') p = '/cadastro.html';
  if (p.startsWith('/api/import/')) return importApi(req, res, p, new URL(req.url, 'http://x').searchParams);
  const ok = ['/index.html', '/cadastro.html', '/importar.html', '/shared.js', '/library.js', '/library.imported.js', '/evolutions.js', '/creature-loader.js'].includes(p) || (/^\/assets\/[\w./-]+$/.test(p) && !p.includes('..'));
  const file = path.join(ROOT, p);
  if (!ok || !file.startsWith(ROOT)) { res.writeHead(404); return res.end('não encontrado'); }
  // O navegador sempre pergunta se o arquivo mudou (no-cache), mas a resposta é "304, use o que você já tem" enquanto o arquivo
  // for o mesmo (ETag = data e tamanho no disco). Texto (página e scripts) vai comprimido, e a versão comprimida fica na memória
  // até o arquivo mudar: editar um arquivo continua valendo na hora, sem reiniciar o servidor.
  fs.stat(file, (e0, st) => {
    if (e0 || !st.isFile()) { res.writeHead(404); return res.end('não encontrado'); }
    const ext = path.extname(file), text = ZIP_EXT.has(ext), inject = p === '/index.html' && !!ASSETS_BASE;
    const ae = String(req.headers['accept-encoding'] || ''), enc = !text ? '' : /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : '';
    const etag = `"${Math.round(st.mtimeMs).toString(36)}-${st.size.toString(36)}${inject ? '-a' : ''}${enc && '-' + enc}"`;
    const head = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
    if (text) head.Vary = 'Accept-Encoding'; else head['Accept-Ranges'] = 'bytes';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); return res.end(); }
    const rg = !text && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');      // pedaço do arquivo: é como o navegador toca música sem baixar tudo antes
    if (rg && (rg[1] || rg[2])) {
      let a = rg[1] ? +rg[1] : Math.max(0, st.size - +rg[2]), b = rg[1] && rg[2] ? Math.min(+rg[2], st.size - 1) : st.size - 1;
      if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      head['Content-Range'] = `bytes ${a}-${b}/${st.size}`; head['Content-Length'] = b - a + 1;
      res.writeHead(206, head);
      return req.method === 'HEAD' ? res.end() : fs.createReadStream(file, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
    }
    const done = (err, buf) => {
      if (err) { res.writeHead(404); return res.end('não encontrado'); }
      if (enc) head['Content-Encoding'] = enc;
      head['Content-Length'] = buf.length;
      res.writeHead(200, head); res.end(req.method === 'HEAD' ? undefined : buf);
    };
    const key = p + '|' + enc, hit = zipCache.get(key);
    if (enc && hit && hit.etag === etag) return hit.wait ? hit.wait.push(done) : done(null, hit.buf);
    const slot = enc ? { etag, wait: [done] } : null; if (slot) zipCache.set(key, slot);      // pedidos simultâneos esperam a mesma compressão
    const out = (err, buf) => { if (!slot) return done(err, buf); if (err) zipCache.delete(key); else slot.buf = buf; const w = slot.wait; slot.wait = null; for (const f of w) f(err, buf); };
    fs.readFile(file, (err, buf) => {
      if (err) return out(err);
      if (inject) buf = Buffer.from(buf.toString('utf8').replace('</head>', `<script>window.FERALIS_ASSETS=${JSON.stringify(ASSETS_BASE)}</script></head>`));   // de onde baixar os modelos importados
      if (enc === 'br') zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, out);
      else if (enc === 'gzip') zlib.gzip(buf, { level: 9 }, out);
      else out(null, buf);
    });
  });
});
const ZIP_EXT = new Set(['.html', '.js', '.json', '.txt', '.gltf', '.svg', '.css']), zipCache = new Map();

// ---------- persistência simples (JSON; vira banco de dados depois) ----------
// Com banco: "saved" guarda só as contas carregadas nesta execução (cada uma entra no login) e um laço grava no Postgres o que mudou.
let saved = {};
if (!DB) try { saved = JSON.parse(fs.readFileSync(SAVE, 'utf8')); } catch { /* primeiro uso */ }
const loaded = new Map();                                      // nome -> último JSON gravado no banco
const tunQueue = [];                                           // nós de túnel ainda não gravados no banco
let flushing = false;
async function flushDb() {
  if (!DB || flushing) return; flushing = true;
  try {
    for (const [name, last] of loaded) {
      const s = saved[name]; if (!s || !s.uid) continue;
      const js = JSON.stringify(s); if (js === last) continue;
      loaded.set(name, js);
      const { coins, ...data } = s;                            // as moedas têm coluna própria (players.coins); o resto do progresso vai em "data"
      try { await db('players?on_conflict=uid', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ uid: s.uid, nick: name, coins: Math.max(0, coins | 0), data, updated_at: new Date().toISOString() }]) }); }
      catch (e) { if (/23503/.test(e.message)) { loaded.delete(name); delete saved[name]; } else loaded.set(name, last); console.error('não gravei', name, '-', e.message); }      // 23503: a conta foi apagada no Supabase
    }
    if (tunQueue.length) {
      const batch = tunQueue.splice(0, 500);
      try { await db('tunnels', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(batch.map(n => ({ x: n[0], y: n[1], z: n[2] }))) }); }
      catch (e) { tunQueue.unshift(...batch); console.error('não gravei túneis -', e.message); }
    }
  } finally { flushing = false; }
}
if (DB) {
  setInterval(flushDb, 3000);
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { for (const p of players.values()) persist(p); flushDb().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 8000); });   // novo deploy: grava tudo antes de sair
}
// Carrega do banco a conta de quem está entrando. Devolve false se o nome já for de outra conta.
async function loadAccount(u, nick) {
  if (loaded.has(nick) && saved[nick] && saved[nick].uid === u.id) return true;      // já está na memória (acabou de recarregar a página)
  const pat = encodeURIComponent(nick.replace(/[\\_%]/g, '\\$&'));
  const [mine, same] = await Promise.all([db(`players?select=uid,nick,data,coins&uid=eq.${u.id}`), db(`players?select=uid&nick=ilike.${pat}`)]);
  if (same.some(r => r.uid !== u.id) || (saved[nick] && saved[nick].uid && saved[nick].uid !== u.id)) return false;
  const row = mine[0];
  if (row) { if (row.nick !== nick) { delete saved[row.nick]; loaded.delete(row.nick); } saved[nick] = { ...row.data, coins: row.coins | 0, uid: u.id }; loaded.set(nick, row.nick === nick ? JSON.stringify(saved[nick]) : ''); }
  else { delete saved[nick]; loaded.set(nick, ''); }
  return true;
}
let saveTimer = null;
function save() {
  if (DB || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.mkdirSync(path.dirname(SAVE), { recursive: true });
    fs.writeFile(SAVE, JSON.stringify(saved, null, 1), () => {});
  }, 1000);
}

// ---------- túneis ----------
// Os túneis cavados no Mundo Aberto ficam para sempre: cada um é uma fila de nós [x, y, z] (o centro do furo), gravada em disco.
const TUN_SAVE = path.join(ROOT, 'data', 'tunnels.json'), TUN_MAX = 20000;
let tunnels = [];
try { const t = JSON.parse(fs.readFileSync(TUN_SAVE, 'utf8')); if (Array.isArray(t)) tunnels = t.filter(n => Array.isArray(n) && n.length === 3 && n.every(Number.isFinite) && !S.villageSolid(n[0], n[2])); } catch { /* ainda não há túneis */ }
const tunHash = new Set(tunnels.map(n => Math.round(n[0]) + ',' + Math.round(n[1]) + ',' + Math.round(n[2])));
if (DB) (async () => {                                          // túneis vêm do banco, em páginas; na primeira vez, os do arquivo local sobem para lá
  try {
    const local = tunnels.slice(); tunnels.length = 0; tunHash.clear(); let skipped = 0;      // skipped: nós antigos sob a vila, que é maciça (ficam no banco, mas não entram no jogo)
    for (let off = 0; ; off += 1000) {
      const rows = await db(`tunnels?select=x,y,z&order=id&limit=1000&offset=${off}`);
      for (const r of rows) { if (S.villageSolid(r.x, r.z)) { skipped++; continue; } tunnels.push([r.x, r.y, r.z]); tunHash.add(Math.round(r.x) + ',' + Math.round(r.y) + ',' + Math.round(r.z)); }
      if (rows.length < 1000) break;
    }
    if (!tunnels.length && local.length) { for (const n of local) { tunnels.push(n); tunHash.add(Math.round(n[0]) + ',' + Math.round(n[1]) + ',' + Math.round(n[2])); tunQueue.push(n); } console.log(`Túneis: ${local.length} nós do arquivo local enviados ao banco`); }
    console.log(`Túneis carregados do banco: ${tunnels.length} nós` + (skipped ? ` (${skipped} sob a vila ignorados)` : ''));
  } catch (e) { console.error('Túneis: não consegui ler o banco -', e.message); }
})();
let tunTimer = null;
function saveTunnels() {
  if (DB || tunTimer) return;
  tunTimer = setTimeout(() => { tunTimer = null; fs.mkdirSync(path.dirname(TUN_SAVE), { recursive: true }); fs.writeFile(TUN_SAVE, JSON.stringify(tunnels), () => {}); }, 3000);
}

// ---------- estado do mundo ----------
const players = new Map();                                     // id -> jogador (cada um está em uma arena)
const wilds = S.ARENAS.map(() => new Map());                   // por arena: id -> selvagem
let nextId = 1;
const rnd = (a, b) => a + Math.random() * (b - a);
const now = () => Date.now();
const r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcastA(arena, msg, except) {                      // só para quem está naquela arena
  const s = JSON.stringify(msg);
  for (const p of players.values()) if (p.arena === arena && p !== except && p.ws.readyState === 1) p.ws.send(s);
}
const inArena = a => [...players.values()].filter(p => p.arena === a);

// cx = condições de combate que a criatura tem agora (S.FX, bits): quem está por perto vê os ícones e as partículas. Só vai quando há alguma.
const cxOf = (e, key = 'cx') => { const m = S.fxMask(e.cond, now()); return m ? { [key]: m } : null; };
const inUseRare = p => !!(p.mons && p.mons[p.base] && p.mons[p.base].sh);      // a criatura em campo é a forma rara: os outros veem o modelo na cor dela
const pubPlayer = p => ({ id: p.id, name: p.name, sp: p.sp, x: p.x, z: p.z, y: p.y, f: p.f, hp: p.hp, maxHp: p.maxHp, level: p.level, dead: p.dead, bf: p.buffs ? buffsLeft(p) : undefined, ...cxOf(p), ...(inUseRare(p) ? { sh: 1 } : {}) });      // bf: efeitos temporários ligados (os outros veem os círculos de runas)
// Selvagens agressivos: uma parte deles (FIERCE.share, sorteada a cada vez que o selvagem aparece) ataca sem ser provocada quem chega a menos de FIERCE.range.
// Depois de desistir (o alvo fugiu, morreu ou o tempo acabou) fica FIERCE.calm ms sem atacar de novo. Em volta do acampamento do Mundo Aberto (FIERCE.camp) ninguém é atacado.
// Insistência na perseguição, sorteada cada vez que o selvagem aparece (w.grit, pelo peso w de cada faixa). ms = por quanto tempo persegue depois da última provocação;
// far = distância do alvo em que desiste; home = quanto se afasta de casa. keep = guarda o rancor mesmo se o jogador sair do jogo ou da arena e retoma quando ele voltar;
// trot = passo com que segue um alvo distante (perto, todos correm). Só a derrota do jogador encerra a caçada do implacável.
const GRIT = [
  { w: 35, ms: 6000, far: 14, home: 16 },                                       // desiste fácil
  { w: 35, ms: 12000, far: 22, home: 24 },                                      // comum
  { w: 18, ms: 45000, far: 45, home: 70 },                                      // insiste um pouco mais
  { w: 9, ms: 300e3, far: Infinity, home: Infinity, keep: true, trot: 2.4 },    // caçador: até 5 minutos
  { w: 3, ms: Infinity, far: Infinity, home: Infinity, keep: true, trot: 1.5 }, // implacável: nunca para; de longe vem sem pressa
];
const gritRoll = () => { let k = Math.random() * GRIT.reduce((a, g) => a + g.w, 0); for (let i = 0; i < GRIT.length; i++) if ((k -= GRIT[i].w) < 0) return i; return 1; };
const provoke = (w, by, t = now()) => { w.aggro = by; w.aggroUntil = t + GRIT[w.grit ?? 1].ms; };
const FIERCE = { share: 0.2, range: 11, calm: 8000, camp: 30 };
// sh: 1 só quando é a forma rara (as mensagens das criaturas comuns ficam byte a byte as de sempre)
const pubWild = w => ({ lg: w.legend ? 1 : 0, fz: w.fierce ? 1 : 0, id: w.id, sp: w.sp, x: w.x, z: w.z, y: r2(w.y), f: w.f, hp: w.hp, maxHp: w.maxHp, level: w.level, dead: w.dead, r: w.kind === 'rival' ? 1 : 0, name: w.name, ...cxOf(w), ...(w.shiny ? { sh: 1 } : {}) });
const statsMsg = (p, extra) => ({ t: 'stats', id: p.id, sp: p.sp, level: p.level, xp: p.xp, need: S.xpNeed(p.level, p.sp), hp: p.hp, maxHp: p.maxHp, ...extra });

// ---------- selvagens ----------
const WILD_PER_ARENA = 22, WILD_OPEN = 70;
// Mundo Aberto sem borda: selvagens e comida existem ao redor de quem está explorando. Sem ninguém, ficam perto do acampamento.
const openPlayers = () => [...players.values()].filter(p => p.arena === OPEN);
const nearestOpen = (x, z) => { let d = Infinity; for (const p of openPlayers()) d = Math.min(d, Math.hypot(p.x - x, p.z - z)); return d; };
function openSpot(minR, maxR, minH) {            // ponto em terra firme em volta de um jogador, fora da vista imediata dos demais
  const ps = openPlayers();
  let anchor = S.SPAWN;
  if (ps.length) {                               // prefere o jogador com menos selvagens por perto
    let best = Infinity;
    for (const p of ps) {
      let n = Math.random();
      for (const w of wilds[OPEN].values()) if (!w.dead && Math.hypot(w.x - p.x, w.z - p.z) < 130) n++;
      if (n < best) { best = n; anchor = p; }
    }
  }
  let x = anchor.x, z = anchor.z;
  for (let k = 0; k < 80; k++) {
    const a = rnd(0, Math.PI * 2), r = minR + Math.sqrt(Math.random()) * (maxR - minR);
    x = anchor.x + Math.cos(a) * r; z = anchor.z + Math.sin(a) * r;
    if (S.heightA(OPEN, x, z) < S.ARENAS[OPEN].waterY + minH || S.villageZone(x, z) === 'hall') continue;      // na vila, selvagens nascem no piso em volta do prédio, nunca em cima dele
    if (ps.length && nearestOpen(x, z) < minR) continue;
    break;
  }
  return [x, z];
}
// Oferta de formas evoluídas: a graça é evoluir a própria criatura, então a oferta cai a cada estágio da evolução.
// Três freios, do mais brando ao mais duro, para um selvagem cujo nível já daria a forma evoluída:
//   EVO.up     sorteio: 30% passam da forma básica para a 1ª evolução e, desses, 30% chegam à 2ª (em 100: 70, 21 e 9);
//   EVO.max    teto por raio de EVO.radius metros: no máximo 5 da 1ª evolução e 2 da 2ª vivos ao mesmo tempo;
//   EVO.apart  distância: evoluído não nasce a menos de 40 m de outro evoluído, nem um da 2ª a menos de 100 m de outro da 2ª.
// Quem é barrado nasce um estágio abaixo, com o nível limitado ao último antes da evolução. Espécies sem evolução não mudam.
// Nas arenas, que são pequenas, raio e distâncias valem a metade.
const EVO = { up: [0.3, 0.3], max: [Infinity, 5, 2], radius: 120, apart: [40, 100] };
const evoChain = (id, level) => { const root = S.rootOf(id), top = S.resolve(root, level), out = [root]; for (let sp = root; sp !== top;) { sp = S.SPECIES[sp].evolves; out.push(sp); } return out; };
function evoSet(w, chain, st) { w.evo = st; w.sp = chain[st]; if (st < chain.length - 1) w.level = Math.min(w.level, S.SPECIES[chain[st]].evolveAt - 1); }
function evoPick(w, id) {                        // sorteia até que forma da linha este selvagem chega
  const chain = evoChain(id, w.level); let st = 0;
  while (st < chain.length - 1 && st < 2 && Math.random() < EVO.up[st]) st++;
  w.chain = chain; evoSet(w, chain, st);
}
function evoSpace(w) {                           // já no lugar definitivo: teto do raio cheio, ou outro evoluído perto demais, desce um estágio
  const k = w.arena === OPEN ? 1 : 0.5;
  const barred = () => {
    let n = 0;
    for (const o of wilds[w.arena].values()) {
      if (o === w || o.dead || o.kind !== 'wild' || !(o.evo > 0)) continue;
      const d = Math.hypot(o.x - w.x, o.z - w.z);
      if (d < EVO.apart[0] * k || (w.evo > 1 && o.evo > 1 && d < EVO.apart[1] * k)) return true;
      if (o.evo === w.evo && d < EVO.radius * k) n++;
    }
    return n >= EVO.max[w.evo];
  };
  while (w.evo > 0 && barred()) evoSet(w, w.chain, w.evo - 1);
}
// Selvagens das cavernas: nascem no subterrâneo, perto de quem está lá embaixo, com espécies do bioma da caverna.
const CAVE_POOL = {};
for (const k of Object.keys(S.CAVE_BIOMES)) CAVE_POOL[k] = Object.keys(S.SPECIES).filter(id => { const sp = S.SPECIES[id];
  return !sp.legend && S.rootOf(id) === id && !S.swims(sp.hab) && (sp.types.some(t => S.CAVE_BIOMES[k].favored.includes(t)) || (k === 'rock' && (sp.zone === 'cave' || sp.hab === 'burrow'))); });
const isUnder = p => p.y < S.heightA(OPEN, p.x, p.z) - 10;
function placeCaveWild(w, p) {
  for (let k = 0; k < 70; k++) {
    const an = rnd(0, 6.283), r = 18 + Math.sqrt(Math.random()) * 95, x = p.x + Math.cos(an) * r, z = p.z + Math.sin(an) * r;
    if (S.caveHead(x, z) < 3.2) continue;
    const cb = S.caveBiome(x, z); let pool = CAVE_POOL[cb];
    if (!pool.length) continue;
    let s = (((Math.floor(x / 160) * 73856093) ^ (Math.floor(z / 160) * 19349663) ^ (cb.length * 83492791 + 17)) >>> 0) % 2147483646 + 1;
    const sub = []; for (let i = 0; i < 6; i++) { s = (s * 16807) % 2147483647; sub.push(pool[s % pool.length]); }
    w.level = Math.min(40, 6 + Math.floor(Math.hypot(x, z) / 80)) + Math.floor(rnd(0, 4));       // lá embaixo todos são mais fortes
    evoPick(w, sub[Math.floor(rnd(0, 6))]);
    if (S.caveHead(x, z) < S.SPECIES[w.sp].h + 0.6) continue;
    w.x = w.hx = x; w.z = w.hz = z; w.cave = true; w.hb = -1; evoSpace(w);
    w.y = S.caveFloor(x, z); w.alt = 0; w.dv = Math.random(); w.under = false;
    w.maxHp = S.maxHp(w.sp, w.level); w.hp = w.maxHp;
    w.f = rnd(0, 6.28); w.dead = false; w.def = false; w.held = false;
    w.tx = w.x; w.tz = w.z; w.wait = rnd(0, 3); w.cd = 0; w.cd2 = rnd(1, 4); w.cd3 = rnd(2, 5); w.aggro = null; w.fierce = Math.random() < FIERCE.share; w.calmUntil = 0; w.grit = gritRoll(); w.shiny = S.shinyRoll(false);
    return true;
  }
  return false;
}
// Quem está nadando (no mar ou num lago fundo) recebe selvagens dentro d'água em volta: sem isso quase tudo nasceria em terra firme, fora do alcance de
// uma criatura que não sai da água. WET.share = parte das recolocações que vai para a água por nadador · WET.max = teto de selvagens na água em volta dele.
const WET = { share: 0.8, max: 40 };
const swims = id => { const h = S.habitatOf(id); return h === 'aquatic' || h === 'water'; };
function waterSpot(w) {
  const wy = S.ARENAS[OPEN].waterY, all = openPlayers(), sw = all.filter(p => !p.dead && !isUnder(p) && S.heightA(OPEN, p.x, p.z) < wy - 2);
  if (!sw.length || Math.random() >= WET.share * sw.length / all.length) return null;
  const q = sw[Math.floor(rnd(0, sw.length))];
  let n = 0; for (const o of wilds[OPEN].values()) if (o !== w && o.wet && !o.dead && Math.hypot(o.x - q.x, o.z - q.z) < 130) n++;
  if (n >= WET.max) return null;
  for (let k = 0; k < 60; k++) {
    const an = rnd(0, 6.283), r = 28 + Math.sqrt(Math.random()) * 92, x = q.x + Math.cos(an) * r, z = q.z + Math.sin(an) * r;
    if (S.heightA(OPEN, x, z) < wy - 2.5 && nearestOpen(x, z) >= 24) return [x, z];
  }
  return null;
}
function placeWild(w, caveFor) {
  const A = S.ARENAS[w.arena];
  w.cave = false; w.wet = false; S.fxClear(w);               // nasce de novo: sem condição nenhuma
  if (w.arena === OPEN && w.kind === 'wild') {                 // quem está no subterrâneo recebe selvagens de caverna
    const unders = caveFor ? [caveFor] : openPlayers().filter(isUnder);
    const crowded = q => { let n = 0; for (const o of wilds[OPEN].values()) if (o.cave && !o.dead && o !== w && Math.hypot(o.x - q.x, o.z - q.z) < 130) n++; return n >= 16; };
    if (unders.length && (caveFor || (Math.random() < unders.length / openPlayers().length && !unders.every(crowded))) && placeCaveWild(w, unders[Math.floor(rnd(0, unders.length))])) return;
  }
  const ws = A.endless && w.kind === 'wild' && !A.lava ? waterSpot(w) : null;
  if (ws) { w.x = w.hx = ws[0]; w.z = w.hz = ws[1]; w.wet = true; }
  else if (A.endless) { const [x, z] = openSpot(openPlayers().length ? 45 : 12, 125, 0.4); w.x = w.hx = x; w.z = w.hz = z; }
  else for (let k = 0; k < 80; k++) {
    const a = rnd(0, Math.PI * 2), r = 12 + Math.sqrt(Math.random()) * (S.limitOf(w.arena) - 17);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (S.heightA(w.arena, x, z) < A.waterY + 0.4) continue;
    w.x = w.hx = x; w.z = w.hz = z;
    break;
  }
  const M = w.arena === OPEN ? S.mapAt(w.x, w.z) : S.MAPS[0], H = M.id ? S.mapHome(M) : null;      // em cada mapa a distância conta a partir do ponto de chegada dele
  const dist = H ? Math.hypot(w.x - H.x, w.z - H.z) : Math.hypot(w.x, w.z);
  let pool = A.pool;
  if (w.arena === OPEN) {                                      // Mundo Aberto: espécies do bioma; quanto mais longe do centro, mais fortes
    pool = S.ARENAS[S.biomeAt(w.x, w.z)].pool;
    w.level = S.regionLevel(w.x, w.z) + (Math.random() < 0.35 ? 1 : 0);
    if (w.wet) {                                               // dentro d'água: só espécies que nadam; no mar o nível cresce da margem (1) para o centro (4)
      const f = pool.filter(swims); if (f.length) pool = f; else w.wet = false;
      if (w.wet && S.inSea(w.x, w.z)) w.level = Math.max(1, 1 + Math.floor((S.SEA[2] - 10 - S.seaDist(w.x, w.z)) / 30)) + (Math.random() < 0.35 ? 1 : 0);
    }
  } else w.level = w.arena + 1 + (dist > S.limitOf(w.arena) * 0.55 ? 1 : 0) + (Math.random() < 0.3 ? 1 : 0);     // arenas mais altas, selvagens mais fortes
  // indivíduos da mesma espécie não são iguais: a maioria fica perto do nível da região, alguns são filhotes e alguns, veteranos
  const roll = Math.random();
  if (roll < 0.2) w.level = Math.max(1, w.level - 1 - Math.floor(Math.random() * 2));
  else if (roll > 0.9) w.level += 3 + Math.floor(Math.random() * 4);
  else if (roll > 0.7) w.level += 1 + Math.floor(Math.random() * 2);
  if (pool.length > 8) {                                       // biblioteca grande: cada região (ou arena, por 10 min) usa só 6 espécies,
    const key = w.arena === OPEN ? [Math.floor(w.x / 160), Math.floor(w.z / 160), S.biomeAt(w.x, w.z)] : [w.arena, Math.floor(Date.now() / 600000), 7];   // senão cada selvagem seria um modelo diferente
    let s = (((key[0] * 73856093) ^ (key[1] * 19349663) ^ (key[2] * 83492791)) >>> 0) % 2147483646 + 1;
    const sub = []; for (let i = 0; i < 6; i++) { s = (s * 16807) % 2147483647; sub.push(pool[s % pool.length]); }
    pool = sub;
  }
  for (let k = 0; k < 6; k++) {                                // o habitat decide onde nasce: peixe na água, anfíbio quase sempre também
    const lv0 = w.level0 ?? (w.level0 = w.level); w.level = lv0;
    if (w.kind === 'wild') evoPick(w, pool[Math.floor(rnd(0, pool.length))]); else w.sp = S.resolve(pool[Math.floor(rnd(0, pool.length))], w.level);        // selvagem evoluído é raro (EVO); rival segue o nível
    const hab = S.habitatOf(w.sp);
    if (w.wet) { if (swims(w.sp) || k === 5) break; continue; }      // já está dentro d'água, em volta de quem nada
    if (hab !== 'aquatic' && !(hab === 'water' && Math.random() < 0.6)) { settleInZone(w); break; }
    const spot = A.lava ? null : S.findWater(w.arena, w.x, w.z, 90, true);
    if (spot) { w.x = w.hx = spot[0]; w.z = w.hz = spot[1]; break; }
    if (hab === 'water') break;                                // anfíbio sem água por perto fica em terra; peixe não: sorteia outra espécie
    if (k === 5) { w.level = lv0; evoPick(w, A.pool.find(id => S.habitatOf(id) !== 'aquatic') || 'mushnub'); }
  }
  w.level0 = undefined; if (w.kind === 'wild' && w.chain) evoSpace(w);
  w.y = undefined; w.alt = 0; w.dv = Math.random(); w.under = S.habitatOf(w.sp) === 'burrow';
  w.hb = w.arena === OPEN ? S.biomeAt(w.hx, w.hz) : w.arena;   // bioma de casa: o selvagem não passeia para fora dele
  w.maxHp = S.maxHp(w.sp, w.level); w.hp = w.maxHp;
  w.f = rnd(0, 6.28); w.dead = false; w.def = false; w.held = false;
  w.tx = w.x; w.tz = w.z; w.wait = rnd(0, 3); w.cd = 0; w.cd2 = rnd(1, 4); w.cd3 = rnd(2, 5); w.aggro = null; w.fierce = Math.random() < FIERCE.share; w.calmUntil = 0; w.grit = gritRoll(); w.shiny = S.shinyRoll(false);      // a forma rara nasce com o indivíduo: toda recolocação é um nascimento que ninguém viu
  wildVertical(w, w.arena, null);
}
// Cada espécie nasce no tipo de lugar em que vive, sem sair do bioma sorteado: as de montanha nas alturas, as de beira d'água
// na margem, as de pradaria no terreno baixo. Sem um ponto assim por perto, fica onde estava.
function settleInZone(w) {
  const zone = S.SPECIES[w.sp].zone, a = w.arena, open = a === OPEN;
  if (!zone || zone === 'rare' || zone === 'sea' || S.zoneFit(zone, a, w.x, w.z)) return;
  const b = open ? S.biomeAt(w.x, w.z) : 0, L = S.limitOf(a) - 5;
  for (let k = 0; k < 40; k++) {
    const an = rnd(0, 6.283), r = Math.sqrt(Math.random()) * (open ? 110 : L);
    const x = open ? w.x + Math.cos(an) * r : Math.cos(an) * r, z = open ? w.z + Math.sin(an) * r : Math.sin(an) * r;
    if (!S.zoneFit(zone, a, x, z) || (open && S.biomeAt(x, z) !== b) || Math.hypot(x - S.SPAWN.x, z - S.SPAWN.z) < 10 || S.villageZone(x, z) === 'hall') continue;
    w.x = w.hx = x; w.z = w.hz = z; return;
  }
}
// Altura de um selvagem conforme o habitat: nada dentro d'água, voa, anda por baixo da terra ou segue o chão.
// Quem persegue um alvo vai até a altura dele, dentro do que o próprio habitat permite.
function wildVertical(w, a, target) {
  const A = S.ARENAS[a], hab = w.kind === 'rival' ? 'land' : S.habitatOf(w.sp), h = S.SPECIES[w.sp].h;
  if (w.cave) {                                                // na caverna: no piso; quem voa fica entre o piso e o teto
    const f = S.caveFloor(w.x, w.z), top = Math.max(f, f + S.caveHead(w.x, w.z) - h - 0.3);
    const ty = S.flies(hab) ? Math.min(top, target ? Math.max(f, target.y) : f + w.alt * 0.4) : f, d = ty - (w.y ?? ty);
    w.y = (w.y ?? ty) + (Math.abs(d) <= 0.5 ? d : Math.sign(d) * 0.5); return;
  }
  const g = a === OPEN && S.underBridge(w.x, w.z, w.y ?? 1e9) ? S.VILLAGE.bottom : S.heightA(a, w.x, w.z), wy = A.waterY, surf = Math.max(g, wy - 0.45);      // nadando sob uma ponte da vila: o chão é o fundo do espelho
  let ty = surf, rate = 0;
  if (S.swims(hab) && !A.lava && g < wy - 0.6 * h - 0.1) {
    const top = wy - 0.6 * h, bot = g + 0.1;
    ty = target ? Math.max(bot, Math.min(top, target.y)) : top + (bot - top) * w.dv; rate = 3;
  } else if (S.flies(hab)) {
    const ceil = surf + S.ceilOf(a, hab);
    ty = target ? Math.max(surf, Math.min(ceil, target.y)) : Math.min(ceil, surf + Math.max(w.alt, g < wy ? 1.5 : 0)); rate = hab === 'sky' ? 7 : 5;
  } else if (hab === 'burrow' && w.under && !target && g > wy + 0.25) { ty = g - h - 0.5; rate = 5; }
  else if (w.y < surf - 0.3) rate = 5;                         // saindo da terra ou da água: sobe aos poucos
  if (w.y === undefined || !rate) { w.y = ty; return; }
  const d = ty - w.y; w.y += Math.abs(d) <= rate * 0.1 ? d : Math.sign(d) * rate * 0.1;
  if (S.flies(hab)) w.y = Math.max(w.y, surf);
}
for (let a = 0; a < N_ZONES; a++) for (let i = 0; i < (a === OPEN ? WILD_OPEN : WILD_PER_ARENA); i++) {
  const w = { id: 'w' + nextId++, kind: 'wild', arena: a, x: 14, z: 14, hx: 14, hz: 14 };
  placeWild(w);
  wilds[a].set(w.id, w);
}

// ---------- lendários ----------
// Cada lendário existe uma vez só, no seu covil (S.lairOf): surge quando alguém chega perto e some quando todos se afastam.
// Derrotado ou capturado, só volta depois de um bom tempo. Nunca entra no rodízio dos selvagens comuns.
const LEGEND_NEAR = 150, LEGEND_FAR = 240, LEGEND_BACK = 30 * 60000;
const legendIds = S.LEGENDS(), legendCd = {}, legendLive = {};
const lairs = legendIds.map(id => ({ id, ...S.lairOf(id) }));
function tickLegends(t) {
  const ps = openPlayers();
  for (const L of lairs) {
    const w = legendLive[L.id];
    let near = Infinity; for (const p of ps) near = Math.min(near, Math.hypot(p.x - L.x, p.z - L.z));
    if (w) {
      if (w.dead) { if (t >= w.respawnAt - 3000) { wilds[OPEN].delete(w.id); delete legendLive[L.id]; legendCd[L.id] = t + LEGEND_BACK; broadcastA(OPEN, { t: 'gone', ids: [w.id] }); } }
      else if (near > LEGEND_FAR && !w.aggro && !w.held) { wilds[OPEN].delete(w.id); delete legendLive[L.id]; broadcastA(OPEN, { t: 'gone', ids: [w.id] }); }
      continue;
    }
    if (near > LEGEND_NEAR || t < (legendCd[L.id] || 0)) continue;
    const n = { id: 'w' + nextId++, kind: 'wild', legend: true, arena: OPEN, sp: L.id, x: L.x, z: L.z, hx: L.x, hz: L.z };
    let h = 0; for (let i = 0; i < L.id.length; i++) h = (h * 31 + L.id.charCodeAt(i)) >>> 0;
    n.level = 32 + h % 9;
    n.y = undefined; n.alt = 0; n.dv = 0.85; n.under = false; n.hb = S.biomeAt(L.x, L.z);
    n.maxHp = Math.round(S.maxHp(n.sp, n.level) * 1.6); n.hp = n.maxHp;
    n.f = rnd(0, 6.28); n.dead = false; n.def = false; n.held = false;
    n.tx = n.x; n.tz = n.z; n.wait = rnd(0, 3); n.cd = 0; n.cd2 = rnd(1, 4); n.cd3 = rnd(2, 5); n.aggro = null; n.shiny = S.shinyRoll(true);      // lendário: a forma rara rola a cada aparição
    wildVertical(n, OPEN, null);
    wilds[OPEN].set(n.id, n); legendLive[L.id] = n;
    broadcastA(OPEN, { t: 'wspawn', w: pubWild(n) });
    for (const p of ps) if (Math.hypot(p.x - L.x, p.z - L.z) < LEGEND_FAR) send(p.ws, { t: 'note', text: 'Uma presença rara e poderosa está por perto…' });
  }
}

// O que só existe no Mundo Aberto e o cliente precisa conhecer: os covis (para desenhar rastros e contar rumores) e os túneis já cavados.
const TOTEM_LIST = S.TOTEMS();      // calculada uma vez, ao subir (os lugares são sempre os mesmos)
const openExtras = a => a === OPEN ? { totems: TOTEM_LIST, lairs: lairs.map(L => [L.id, Math.round(L.x), Math.round(L.z)]), tun: tunnels, npcs: Q.NPCS } : {};

// ---------- comida (energia) ----------
const FRUITS_PER_ARENA = 10, MUSHROOMS_PER_ARENA = 14;
const foods = S.ARENAS.map(() => new Map());                   // por arena: id -> comida
const pubFood = f => ({ id: f.id, k: f.k, x: r2(f.x), z: r2(f.z), h: r2(f.h) });
// Comida não nasce na parte pavimentada da vila: o ponto sorteado lá dentro é levado, na mesma direção, para logo depois da borda do pátio.
function offPlaza(s) {
  const V = S.VILLAGE, dx = s[0] - V.x, dz = s[1] - V.z, d = Math.hypot(dx, dz);
  if (d > V.R) return s;
  const an = d > 0.01 ? Math.atan2(dx, dz) : rnd(0, 6.283);
  for (let k = 0; k < 12; k++) { const r = V.R + 3 + rnd(0, V.blend), x = V.x + Math.sin(an + k * 0.5) * r, z = V.z + Math.cos(an + k * 0.5) * r; if (S.heightA(OPEN, x, z) > S.ARENAS[OPEN].waterY + 0.3) return [x, z]; }
  return [V.x + Math.sin(an) * (V.R + 3), V.z + Math.cos(an) * (V.R + 3)];
}
function placeFood(a, f) {
  const A = S.ARENAS[a];
  let trees = [], spot = null;
  if (A.endless) {                                             // perto de quem explora: árvores dos blocos em volta do ponto sorteado
    spot = offPlaza(openSpot(openPlayers().length ? 20 : 4, 115, 0.3));
    if (f.wantFruit) {
      const cx = Math.floor(spot[0] / S.CHUNK), cz = Math.floor(spot[1] / S.CHUNK);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const t of S.floraChunk(cx + i, cz + j)) if (S.FRUIT_TREES.includes(t.kind)) trees.push(t);
    }
  } else if (f.wantFruit) trees = S.flora(a).filter(t => S.FRUIT_TREES.includes(t.kind) && Math.hypot(t.x, t.z) < S.limitOf(a) - 3);
  if (trees.length) {                                          // frutinha pendurada na beira da copa de uma árvore
    const t = trees[Math.floor(rnd(0, trees.length))], ang = rnd(0, 6.28), off = (t.kind === 'cactus' ? 0.75 : 1.05) * t.sc;
    f.k = 'f'; f.x = t.x + Math.cos(ang) * off; f.z = t.z + Math.sin(ang) * off; f.h = (t.kind === 'cactus' ? 1.5 : 1.15) * t.sc;
  } else {                                                     // cogumelo no chão (também onde não há árvore que dê fruta)
    f.k = 'm'; f.h = 0;
    const wet = !A.lava && Math.random() < 0.22 ? S.findWater(a, spot ? spot[0] : 0, spot ? spot[1] : 0, 80, true) : null;   // boiando num lago
    if (wet && !(a === OPEN && S.villageMask(wet[0], wet[1]) >= 1)) { f.x = wet[0]; f.z = wet[1]; }      // nos espelhos d'água da vila também não
    else if (spot) { f.x = spot[0]; f.z = spot[1]; }
    else for (let k = 0; k < 60; k++) {
      const ang = rnd(0, 6.28), r = 4 + Math.sqrt(Math.random()) * (S.limitOf(a) - 8);
      f.x = Math.cos(ang) * r; f.z = Math.sin(ang) * r;
      if (S.heightA(a, f.x, f.z) > A.waterY + 0.3) break;
    }
  }
  f.gone = false;
}
for (let a = 0; a < N_ZONES; a++) for (let i = 0, k = a === OPEN ? 3 : 1; i < (FRUITS_PER_ARENA + MUSHROOMS_PER_ARENA) * k; i++) {
  const f = { id: 'f' + nextId++, wantFruit: i < FRUITS_PER_ARENA * k };
  placeFood(a, f);
  foods[a].set(f.id, f);
}
const foodList = a => [...foods[a].values()].filter(f => !f.gone).map(pubFood);

// ---------- acervo, Bestiário e salvamento ----------
function loadMons(name) {
  const old = saved[name], mons = {};
  // Cada criatura fica guardada pela forma em que foi obtida (a chave) e evolui dali para a frente conforme o nível.
  // Assim, duas capturas da mesma linha em formas diferentes (um Psyduck e um Golduck) são duas criaturas do acervo.
  const mon = S.carried;                                       // o que a criatura carrega (nível, experiência, treino, forma rara, joias)
  if (old && old.mons) { for (const id of Object.keys(old.mons)) if (S.SPECIES[id]) mons[id] = mon(old.mons[id]); }
  else if (old && S.SPECIES[old.base]) mons[old.base] = mon(old);   // formato antigo
  // Registrada no Bestiário como capturada mas ausente do acervo (uma versão anterior descartava formas evoluídas ao carregar): volta.
  if (old && old.mons && old.dex) {
    const has = new Set();
    for (const id of Object.keys(mons)) { const top = S.resolve(id, mons[id].level); for (let sp = id; sp; sp = sp === top ? null : S.SPECIES[sp].evolves) has.add(sp); }
    for (const id of Object.keys(old.dex)) if (old.dex[id] === 2 && S.SPECIES[id] && !has.has(id)) mons[id] = { level: 1, xp: 0, bx: 0 };
  }
  return mons;
}
function loadDex(name, mons) {
  const old = saved[name] && saved[name].dex, dex = {};
  if (old) for (const id of Object.keys(old)) if (S.SPECIES[id]) dex[id] = old[id] === 2 ? 2 : 1;
  for (const id of Object.keys(mons)) {                        // tudo o que já está no acervo conta como registrado
    const top = S.resolve(id, mons[id].level);
    for (let sp = id; sp; sp = sp === top ? null : S.SPECIES[sp].evolves) dex[sp] = 2;
  }
  return dex;
}
// Formas raras capturadas: a marca permanente do Bestiário (espécie -> 1). Diferente do registro comum, não volta a "avistada" quando a
// criatura é vendida, e nunca faz o acervo recriar uma rara ao entrar no jogo. Conta antiga não tem o campo: começa vazia.
function loadDexSh(name) {
  const old = saved[name] && saved[name].dexSh, out = {};
  if (old) for (const id of Object.keys(old)) if (old[id] && S.SPECIES[id]) out[id] = 1;
  return out;
}
function persist(p) {
  p.mons[p.base] = { ...p.mons[p.base], level: p.level, xp: p.xp, bx: p.bx | 0 };      // o que mais houver na criatura (as joias, a forma rara) fica
  // lugar onde o jogador está no Mundo Aberto: ao voltar ao jogo ele reaparece ali (derrotado, volta ao acampamento)
  if (p.arena === OPEN && !p.dead && num(p.x) && num(p.z)) p.openPos = { x: r1(p.x), z: r1(p.z), y: r1(p.y || 0), f: r2(p.f || 0) };
  else if (p.arena === OPEN && p.dead) p.openPos = null;
  saved[p.name] = { base: p.base, mons: p.mons, dex: p.dex, dexSh: p.dexSh, arena: battleOf(p), lives: p.lives, titles: p.titles || 0, coins: p.coins | 0, items: TEST_MODE ? { ...(p.items || {}), [S.TEST_POT]: undefined } : p.items || {}, cap0: 1, pot0: 1, sale: p.sale ? { ...p.sale, sid: undefined } : undefined, saleAt: p.saleAt || undefined, bar: p.bar && p.bar.some(Boolean) ? p.bar : undefined, buffs: (b => Object.keys(b).length ? b : undefined)(buffsLeft(p)), buffsOff: p.buffsOff && Object.keys(p.buffsOff).length ? p.buffsOff : undefined, buffId: p.buffId && Object.keys(p.buffId).length ? p.buffId : undefined, heat: p.heat && Object.keys(p.heat).length ? p.heat : undefined, st: p.st, avatar: p.avatar, created: p.created, pos: p.openPos || null, uid: p.uid || undefined, q: Q.save(p), stall: stalls.get(p.name) || undefined, kit: p.kit || undefined, ev: p.ev && Object.keys(p.ev).length ? p.ev : undefined }; save();
}
// Bestiário: 1 = avistada, 2 = registrada. Ao jogador vai só a espécie que mudou (o Bestiário inteiro ele recebe ao entrar).
// O registro completo (captura, evolução) é gravado na hora; o avistamento só entra na conta na próxima gravação periódica
// (SAVE_EVERY) ou quando o jogador sai: perder um avistamento numa queda do servidor não custa nada, ele é visto de novo.
const SAVE_EVERY = 600;                                      // segundos entre as gravações periódicas de quem está jogando
function markDex(p, sp, st) {
  if ((p.dex[sp] || 0) >= st) return;
  p.dex[sp] = st;
  send(p.ws, { t: 'dex', sp, st });
  if (st > 1) persist(p);
}
// Forma rara capturada: a marca permanente. Gravada na hora (perdê-la numa queda custaria outra sorteada) e, como quem já tem a
// espécie não recebe aviso do Bestiário, vai um aviso próprio com a estrela.
function markShiny(p, sp) {
  if (p.dexSh[sp]) return;
  p.dexSh[sp] = 1;
  send(p.ws, { t: 'dex', sp, st: p.dex[sp] || 1, sh: 1 });
  persist(p);
}
// Forma rara que ficou com o jogador (captura, troca na carta da repetida): a marca permanente em todas as formas que a criatura já tem
// (a que está em campo pode já ter evoluído) e o aviso a todos, no padrão do lendário.
function rareGot(p, sp, level) {
  for (const s of formsOf(sp, level)) markShiny(p, s);
  broadcastA(p.arena, { t: 'note', text: `${p.name} capturou uma forma rara de ${S.SPECIES[sp].name}!` });
}
// Carta da repetida: capturou a forma rara de uma espécie que já tem na forma comum. Ele escolhe entre trocar (a rara entra no nível em
// que foi capturada, a comum sai do acervo e o Bestiário segue marcando a comum como capturada) e ficar com a sua (a rara conta só como
// avistada e rende SHINY.coins de consolação). Sem resposta em SHINY.wait fica a de nível maior. A criatura em campo não é trocada nunca:
// nela, "trocar" só muda a forma, e o nível, a experiência e as joias ficam. O registro é montado na hora da resposta, com o que o
// acervo tem naquele momento (a comum pode ter sido vendida ou ter mudado de joias enquanto a carta estava aberta).
function openDup(p, w) {
  if (p.dup) answerDup(p, null);
  const use = w.sp === p.base, ms = S.SHINY.wait;
  p.dup = { sp: w.sp, level: w.level, use, timer: setTimeout(() => answerDup(p, null), ms) };
  send(p.ws, { t: 'dup', sp: w.sp, have: p.mons[w.sp].level, got: w.level, use, ms, coins: S.SHINY.coins });
}
function answerDup(p, m) {
  const d = p.dup; if (!d) return;
  p.dup = null; clearTimeout(d.timer);
  if (!players.has(p.id)) return;
  const have = p.mons[d.sp], use = d.use || p.base === d.sp, rec = S.carried({ level: d.level, xp: 0, sh: true, gems: have && have.gems });
  // Sem resposta fica a de nível maior (empate: a rara, que é a mesma criatura com mais). Não é S.stays: ali a rara vence sempre, e aqui
  // é justamente o jogador quem diz se a forma rara vale um nível a menos.
  const swap = m ? !!m.swap : !use && (!have || rec.level >= have.level);
  if (swap) {
    if (use && have) { have.sh = true; broadcastA(p.arena, statsMsg(p, { swap: true, sh: 1 }), p); }      // em campo: só muda a forma, e os outros trocam o modelo (o próprio já trocou pelo mons abaixo)
    else p.mons[d.sp] = rec;
    rareGot(p, d.sp, use ? p.level : d.level); persist(p);
    send(p.ws, { t: 'mons', mons: p.mons, got: d.sp, isNew: false, better: false });      // sem rare: aqui é a capturada que entrou (rare é quando a rara do acervo é que fica)
  } else { p.coins = (p.coins | 0) + S.SHINY.coins; persist(p); }
  send(p.ws, { t: 'dupend', swap, coins: swap ? 0 : S.SHINY.coins, total: p.coins | 0 });
}
// Quem percebe uma espécie nova por perto é o navegador (ele já tem a lista do que está em volta); o servidor só confere, quando o
// aviso chega, se há mesmo uma criatura dessa espécie perto do jogador. Antes ele varria todos os selvagens a cada segundo, por jogador.
function seenSpecies(p, m) {
  const sp = String(m.sp), t = now();
  if (!S.SPECIES[sp] || p.dex[sp] || t - (p.lastSeen || 0) < 150) return;
  p.lastSeen = t;
  const near = o => o.sp === sp && !o.dead && Math.hypot(o.x - p.x, o.z - p.z) < 45;
  for (const w of wilds[p.arena].values()) if (near(w)) return markDex(p, sp, 1);
  for (const q of players.values()) if (q !== p && q.arena === p.arena && near(q)) return markDex(p, sp, 1);
}

// ---------- conta: estatísticas e perfil mostrado na tela inicial ----------
const clean = n => String(n || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16) || 'Treinador';
const newStats = () => ({ kills: 0, captures: 0, wins: 0, deaths: 0, playS: 0, use: {} });
function profileOf(name, p) {
  const s = saved[name], isNew = !p && (!s || !s.mons || !Object.keys(s.mons).length);
  const mons = p ? p.mons : (s && s.mons) || {}, st = p ? p.st : (s && s.st) || newStats(), dex = p ? p.dex : (s && s.dex) || {}, dexSh = p ? p.dexSh : (s && s.dexSh) || {};
  let most = null;
  if (!isNew) {                                                // criatura mais usada = a que passou mais tempo em campo
    let id = p ? p.base : s.base, best = -1;
    for (const k of Object.keys(mons)) { const u = (st.use && st.use[k]) || 0; if (u > best) { best = u; id = k; } }
    if (!mons[id] || !S.SPECIES[id]) id = Object.keys(mons)[0];
    most = { base: id, sp: S.resolve(id, mons[id].level), level: mons[id].level, secs: Math.max(0, best) };
  }
  const dv = Object.values(dex);
  return { name, isNew, avatar: (p ? p.avatar : s && s.avatar) | 0, created: (p ? p.created : s && s.created) || now(), playS: st.playS | 0,
           arena: p ? battleOf(p) : Math.min(N_ARENAS - 1, (s && s.arena) | 0), lives: (p ? p.lives : s && s.lives) || S.MAX_LIVES, titles: (p ? p.titles : s && s.titles) | 0,
           kills: st.kills | 0, captures: st.captures | 0, wins: st.wins | 0, deaths: st.deaths | 0,
           nMons: Object.keys(mons).length, dexSeen: dv.length, dexGot: dv.filter(v => v === 2).length, dexTotal: Object.keys(S.SPECIES).length, dexRare: Object.keys(dexSh).length,
           zone: p ? p.arena : null, most, last: isNew ? null : (() => { const id = p ? p.base : s.base; return mons[id] && S.SPECIES[id] ? S.resolve(id, mons[id].level) : most && most.sp; })() };      // last = a criatura em uso (a última escolhida)
}

// ---------- arenas e vidas ----------
// Ponto de chegada: o acampamento; criaturas que não saem da água chegam no lago mais próximo dele.
// Recoloca o jogador no último lugar em que esteve no Mundo Aberto. Quem estava voando ou sob a terra volta ao chão daquele ponto;
// criatura que não sai da água só volta ali se o ponto ainda for água funda o bastante.
function restorePos(p) {
  const o = p.openPos; if (!o) return false;
  const g = S.heightA(OPEN, o.x, o.z), wy = S.ARENAS[OPEN].waterY, aq = S.habitatOf(p.sp) === 'aquatic';
  if (aq && (g > wy - S.AQ_DEPTH || !S.inSea(o.x, o.z))) return false;      // quem não sai da água só volta se o ponto for no mar (num lago ficaria preso)
  p.x = o.x; p.z = o.z; p.f = num(o.f) ? o.f : Math.PI;
  p.y = aq ? Math.max(g, Math.min(wy - 0.6 * S.SPECIES[p.sp].h, num(o.y) ? o.y : wy)) : S.groundYA(OPEN, o.x, o.z);
  return true;
}
// Ponto de chegada no Mundo Aberto conforme o habitat natural da criatura. Quem não sai da água nasce no mar (num lago ficaria preso),
// na faixa do lado do acampamento, onde os selvagens são fracos. Os demais nascem no ponto mais próximo do acampamento que combine com
// a zona da espécie (montanha, beira d'água, terreno acidentado, floresta, pradaria); sem um ponto assim, no acampamento.
function seaStart() {
  for (let k = 0; k < 200; k++) { const x = S.SEA[0] + rnd(-45, 45), z = S.SEA[1] - rnd(62, 90); if (S.heightA(OPEN, x, z) < S.ARENAS[OPEN].waterY - 5) return [x, z]; }
  return null;
}
function homeSpot(sp) {
  const zone = S.SPECIES[sp].zone; if (!zone || zone === 'rare' || zone === 'sea' || zone === 'cave') return null;
  for (let k = 0; k < 260; k++) {
    const an = rnd(0, 6.283), r = 8 + k * 0.55 + rnd(0, 6), x = S.SPAWN.x + Math.cos(an) * r, z = S.SPAWN.z + Math.sin(an) * r;
    if (S.zoneFit(zone, OPEN, x, z) && S.heightA(OPEN, x, z) > S.ARENAS[OPEN].waterY + 0.4 && !S.ARENAS[S.biomeAt(x, z)].lava && (S.villageZone(x, z) || 'plaza') === 'plaza') return [x, z];      // na vila, só no piso: nunca em cima do prédio nem numa ponte
  }
  return null;
}
function spawnAt(p, a) {
  if (S.habitatOf(p.sp) === 'aquatic') {
    const s = (a === OPEN && seaStart()) || S.findWater(a, S.SPAWN.x, S.SPAWN.z, 60);
    p.x = s[0]; p.z = s[1]; p.y = Math.max(S.heightA(a, p.x, p.z), S.ARENAS[a].waterY - 0.6 * S.SPECIES[p.sp].h);
  } else {
    const s = a === OPEN ? homeSpot(p.sp) : null;
    p.x = s ? s[0] : S.SPAWN.x + rnd(-2, 2); p.z = s ? s[1] : S.SPAWN.z + rnd(-2, 2); p.y = S.groundYA(a, p.x, p.z);
  }
}
// Trocou para uma criatura que não sai da água estando em terra: ela é levada ao lago mais próximo.
function toWaterIfNeeded(p) {
  const A = S.ARENAS[p.arena];
  if (S.habitatOf(p.sp) !== 'aquatic' || S.heightA(p.arena, p.x, p.z) < A.waterY - S.AQ_DEPTH) return;
  const sea = p.arena === OPEN && !S.inSea(p.x, p.z) ? seaStart() : null, s = sea || S.findWater(p.arena, p.x, p.z, 150);
  p.x = s[0]; p.z = s[1]; p.y = Math.max(S.heightA(p.arena, p.x, p.z), A.waterY - 0.6 * S.SPECIES[p.sp].h);
  broadcastA(p.arena, { t: 'prespawn', id: p.id, x: p.x, z: p.z, hp: p.hp, keep: 1 });
  send(p.ws, { t: 'note', text: S.SPECIES[p.sp].name + (sea ? ' não sai da água: foi levado ao mar.' : ' não sai da água: foi levado ao lago mais próximo.') });
}
// Coloca o jogador numa arena (a mesma ou outra), no ponto de chegada, com alguns segundos de proteção.
function moveToArena(p, to, reason, at) {
  const from = p.arena, M = from === OPEN && to === OPEN && !at && num(p.x) && num(p.z) ? S.mapAt(p.x, p.z) : null;
  if (p.duel && to !== from) endDuel(p.duel, foeOf(p), 'left');     // saiu do Mundo Aberto no meio do duelo: perde
  if (from < N_ARENAS && to === OPEN) p.battleArena = from;     // lembra em que arena de batalha o jogador estava
  if (to < N_ARENAS) p.battleArena = to;
  if (from === OPEN && to !== OPEN && !p.dead && num(p.x) && num(p.z)) p.openPos = { x: r1(p.x), z: r1(p.z), y: r1(p.y || 0), f: r2(p.f || 0) };
  if (to !== from) broadcastA(from, { t: 'pleave', id: p.id }, p);
  const wasDead = p.dead;
  p.arena = to; p.dead = false; p.hp = p.maxHp; p.def = false; p.wantDef = false; p.inRound = false; S.fxClear(p);
  spawnAt(p, to); p.f = Math.PI; p.air = S.AIR.max;
  if (M && M.id && S.habitatOf(p.sp) !== 'aquatic') { const H = S.mapHome(M), a = rnd(0, 6.283), d = rnd(7, 10); p.x = H.x + Math.cos(a) * d; p.z = H.z + Math.sin(a) * d; p.y = S.groundYA(OPEN, p.x, p.z); }      // em volta do totem do centro      // caiu noutro mapa: volta ao ponto de chegada de lá
  if (at) { p.x = at.x; p.z = at.z; p.y = at.y; }               // volta ao lugar em que caiu (ver finishFall)
  if (to === OPEN && from !== OPEN && !wasDead) restorePos(p);
  p.safeUntil = now() + 4000;
  persist(p);
  send(p.ws, { t: 'arena', arena: to, from, lives: p.lives, reason, battle: to < N_ARENAS ? to : (p.battleArena || 0), you: pubPlayer(p),
               players: inArena(to).filter(q => q !== p).map(pubPlayer), wilds: [...wilds[to].values()].map(pubWild), foods: foodList(to), ...openExtras(to) });
  if (to !== from) broadcastA(to, { t: 'pjoin', p: pubPlayer(p) }, p);
  else broadcastA(to, { t: 'prespawn', id: p.id, x: p.x, z: p.z, hp: p.hp }, p);
  sendRound(p);
  if (to !== from) checkRound(from);
}
// Derrotado no Mundo Aberto: o jogador escolhe entre retornar ali mesmo, pagando XP (FALL.pct sorteado, em % do XP do nível atual; nunca perde nível),
// ou retornar à base (o ponto de nascimento da criatura), sem custo. Sem escolha em FALL.secs segundos, vai para a base.
const FALL = { pct: [1, 8], secs: 8 };
function offerReturn(p) {
  if (!players.has(p.id)) return;
  const pct = FALL.pct[0] + Math.floor(Math.random() * (FALL.pct[1] - FALL.pct[0] + 1)), cost = Math.min(p.xp | 0, Math.max(1, Math.round(S.xpNeed(p.level, p.base) * pct / 100)));
  clearTimeout(p.fallT); p.fall = { pct, cost };
  send(p.ws, { t: 'fallen', pct, cost, secs: FALL.secs });
  p.fallT = setTimeout(() => finishFall(p, false), FALL.secs * 1000 + 600);
}
function finishFall(p, here) {
  const f = p.fall; if (!f) return; p.fall = null; clearTimeout(p.fallT);
  if (!players.has(p.id) || !p.dead) return;
  if (p.arena !== OPEN) return afterDeath(p);
  p.st.deaths++;
  if (here) p.xp = Math.max(0, (p.xp | 0) - f.cost);
  moveToArena(p, OPEN, here ? 'back' : 'faint', here ? { x: p.x, z: p.z, y: p.y } : null);
  if (here) { send(p.ws, { t: 'note', text: f.cost ? `Você retornou no mesmo lugar: -${f.cost} XP (${f.pct}%).` : 'Você retornou no mesmo lugar. Não havia XP para cobrar.' }); broadcastA(OPEN, statsMsg(p)); }
}
// Morreu: perde uma vida e cai para a arena anterior. Sem vidas: volta para a Arena 1 com as vidas renovadas.
function afterDeath(p) {
  if (!players.has(p.id)) return;
  p.st.deaths++;
  if (p.arena === OPEN) return moveToArena(p, OPEN, 'faint');   // no Mundo Aberto não se perde vida: volta ao acampamento
  p.lives--;
  if (p.lives <= 0) { p.lives = S.MAX_LIVES; moveToArena(p, 0, 'out'); }
  else moveToArena(p, Math.max(0, p.arena - 1), 'fall');
}

// ---------- rodadas de arena ----------
// Cada arena roda rodadas de sobrevivência. Lutam os jogadores presentes e, para completar, rivais controlados pelo jogo.
// Quem ainda estiver de pé quando restarem só os últimos (1/3 dos lutadores) sobe para a próxima arena.
const ROUND_MS = Number(process.env.ROUND_MS) || 150000, WAIT_MS = Number(process.env.WAIT_MS) || 20000, MIN_FIGHTERS = 6;
const RIVAL_NAMES = ['Kael', 'Mira', 'Tavo', 'Iara', 'Bento', 'Lia', 'Ravi', 'Nuno', 'Zeca', 'Dara', 'Caio', 'Yuna'];
const rounds = S.ARENAS.map(() => ({ phase: 'wait', endsAt: 0, quota: 1, total: 0 }));
const rivalsOf = a => [...wilds[a].values()].filter(w => w.kind === 'rival');
const alivePlayers = a => inArena(a).filter(p => p.inRound && !p.dead);
const aliveFighters = a => alivePlayers(a).length + rivalsOf(a).filter(r => !r.dead).length;
function sendRound(p) {
  if (p.arena >= N_ARENAS) return send(p.ws, { t: 'round', phase: 'none' });   // não há rodadas no Mundo Aberto
  const R = rounds[p.arena];
  send(p.ws, { t: 'round', phase: R.phase, ms: Math.max(0, R.endsAt - now()), quota: R.quota, total: R.total,
               alive: R.phase === 'fight' ? aliveFighters(p.arena) : 0, in: !!p.inRound });
}
function sendRoundAll(a) { for (const p of inArena(a)) sendRound(p); }
function clearRivals(a) {
  const ids = [];
  for (const r of rivalsOf(a)) { ids.push(r.id); wilds[a].delete(r.id); }
  if (ids.length) broadcastA(a, { t: 'gone', ids });
}
function resetRound(a) {                                      // arena ficou vazia
  clearRivals(a);
  rounds[a] = { phase: 'wait', endsAt: 0, quota: 1, total: 0 };
}
function startRound(a) {
  const R = rounds[a], ps = inArena(a).filter(p => !p.dead);
  if (!ps.length) { R.endsAt = now() + 3000; return; }
  for (const p of ps) {                                       // todos começam inteiros
    p.inRound = true; p.ko = 0; p.hp = p.maxHp;
    broadcastA(a, { t: 'hp', id: p.id, hp: p.hp });
  }
  const nR = Math.max(0, MIN_FIGHTERS - ps.length);
  for (let i = 0; i < nR; i++) {
    const r = { id: 'r' + nextId++, kind: 'rival', arena: a, name: 'Rival ' + RIVAL_NAMES[(nextId + i) % RIVAL_NAMES.length], ko: 0 };
    placeWild(r);
    r.level = a + 1 + (Math.random() < 0.4 ? 1 : 0);
    for (let k = 0; k < 8; k++) { r.sp = S.resolve(S.STARTERS[Math.floor(rnd(0, S.STARTERS.length))], r.level); if (S.habitatOf(r.sp) !== 'aquatic') break; }
    r.x = r.hx; r.z = r.hz; r.y = undefined; wildVertical(r, a, null);
    r.maxHp = S.maxHp(r.sp, r.level); r.hp = r.maxHp;
    wilds[a].set(r.id, r);
    broadcastA(a, { t: 'wspawn', w: pubWild(r) });
  }
  R.phase = 'fight'; R.total = ps.length + nR; R.quota = Math.max(1, Math.ceil(R.total / 3)); R.endsAt = now() + ROUND_MS;
  sendRoundAll(a);
}
function checkRound(a) {                                      // chamado quando alguém cai ou sai
  const R = rounds[a];
  if (R.phase !== 'fight') return;
  if (!alivePlayers(a).length || aliveFighters(a) <= R.quota) endRound(a, false);
  else sendRoundAll(a);
}
function endRound(a, timeout) {
  const R = rounds[a];
  let winners = alivePlayers(a);
  if (timeout && aliveFighters(a) > R.quota) {                // tempo esgotado: ficam os mais bem colocados
    const all = [...winners, ...rivalsOf(a).filter(r => !r.dead)]
      .sort((x, y) => (y.ko || 0) - (x.ko || 0) || y.hp / y.maxHp - x.hp / x.maxHp);
    const top = new Set(all.slice(0, R.quota));
    winners = winners.filter(p => top.has(p));
  }
  R.phase = 'wait'; R.endsAt = now() + WAIT_MS;
  for (const p of inArena(a)) p.inRound = false;
  clearRivals(a);
  broadcastA(a, { t: 'roundend', winners: winners.map(p => p.name), timeout });
  for (const p of winners) {
    p.st.wins++;
    if (a < N_ARENAS - 1) { p.lives = S.MAX_LIVES; moveToArena(p, a + 1, 'up'); }      // arena nova, 3 vidas novas
    else { p.titles = (p.titles || 0) + 1; persist(p); send(p.ws, { t: 'champ', titles: p.titles }); }
  }
  sendRoundAll(a);
}
function tickRound(a, t) {
  const R = rounds[a];
  if (R.phase === 'wait') {
    if (!R.endsAt) { R.endsAt = t + WAIT_MS; sendRoundAll(a); }
    else if (t >= R.endsAt) startRound(a);
  } else if (t >= R.endsAt) endRound(a, true);
}

// ---------- joias: bônus de ataque, defesa e vida das joias encaixadas na criatura em uso ----------
const gemsOf = p => p.kind === 'player' ? S.gemBonus(p.mons[p.base] && p.mons[p.base].gems, p.sp) : { atk: 0, def: 0, hp: 0 };
const hpMax = p => Math.round(S.maxHp(p.sp, p.level) * (1 + gemsOf(p).hp));

// ---------- combate ----------
// Um golpe de src acertou tgt. fx = os efeitos do golpe (S.moveFxOf; null se não tem): só valem quando o dano é maior que zero, isto é,
// nunca num golpe esquivado, absorvido pela defesa ou barrado pela proteção de chegada. Status ainda por cima não entra em golpe bloqueado,
// nem quando a defesa quebra e sobra dano: só o dreno e o empurrão acompanham o dano que passou. Toda a regra está em shared.js (fxHit).
function damage(src, tgt, power, fx) {
  if (tgt.held || tgt.dead) return;                            // preso num cristal de captura
  if (tgt.kind === 'player' && (now() < tgt.safeUntil || !players.has(tgt.id))) return;   // proteção ao chegar na arena
  if (src.kind === 'rival') power *= 0.75;                     // rivais batem um pouco mais fraco que jogadores
  const t = now(), a = S.SPECIES[src.sp], d = S.SPECIES[tgt.sp];
  const sk = src.kind === 'player' ? S.battlePerks(src.bx) : null, tk = tgt.kind === 'player' ? S.battlePerks(tgt.bx) : null;      // experiência de batalha
  const sm = S.fxMask(src.cond, t), tm = S.fxMask(tgt.cond, t);      // condições de combate de cada um (queimadura, escudo, paralisia)
  const atk = S.attackOf(a.atk, src.level, (1 + (sk ? sk.atk : 0)) * (1 + gemsOf(src).atk) * (sk && buffOn(src, 'atk') ? 1.5 : 1) * S.fxAtkMul(sm));      // Poção do Trovão: +50% de força · queimado causa menos dano (FX_BURN_ATK)
  const def = S.defenseOf(d.def, tgt.level, (1 + gemsOf(tgt).def) * (tk && buffOn(tgt, 'def') ? 1.5 : 1));      // Poção Escudo Forte: +50% de defesa
  // ambiente: quem está fora do seu clima, região ou meio bate mais fraco e apanha mais; em casa é o contrário
  const eff = S.typeMultSp(a.type, tgt.sp), am = S.envOf(src.sp, src.arena, src.x, src.y || 0, src.z).m, dm = S.envOf(tgt.sp, tgt.arena, tgt.x, tgt.y || 0, tgt.z).m;
  const blk = !!tgt.def;
  const cr = !!sk && Math.random() < sk.crit, dg = !!tk && !blk && Math.random() < tk.dodge;
  let dmg = S.damageOf(atk, def, power, { eff, env: am / dm, roll: rnd(0.85, 1.15), crit: cr });      // clima e região: quem bate favorecido em relação a quem apanha
  const shield = S.fxDefMul(tm);
  if (shield !== 1) dmg = Math.max(1, Math.round(dmg * shield));           // com o escudo do golpe levantado, quem o tem leva menos dano (FX_SHIELD_DEF)
  if (dg) dmg = 0;                                             // esquivou
  else if (blk) {                                                   // defesa ligada: o golpe gasta energia, não vida
    const cost = dmg * 0.8;
    if (tgt.energy >= cost) { tgt.energy -= cost; dmg = 0; }
    else {                                                     // energia não cobre tudo: a defesa quebra e o resto vai na vida
      dmg = Math.max(1, Math.round((cost - tgt.energy) / 0.8));
      tgt.energy = 0; tgt.def = false; tgt.defLock = true;
    }
    tgt.lastSpend = t;
  }
  tgt.hp = Math.max(0, tgt.hp - dmg);
  tgt.lastHurt = t;
  if (tgt.kind === 'wild') provoke(tgt, src);      // selvagem só revida quem o provocou
  const duel = tgt.duel, won = tgt.hp <= 0 && duel && foeOf(tgt) === src;      // em duelo ninguém cai: quem zera a vida apenas perde
  if (won) tgt.hp = 1;
  // Golpes com efeito (shared.js fxHit): acertou com dano, o golpe aplica o que tem — status, dreno, escudo já aceso em useMove — e o
  // empurrão depende do terreno. A mensagem hit leva tudo para quem assiste: fx (o que o alvo recebeu), woke, thaw, heal, res e push,
  // e as condições de cada um (cx do alvo, sx de quem bateu) para os ícones e as partículas.
  const live = blk && fx ? fx.filter(([k]) => k === 'drain' || k === 'push') : fx;      // bloqueado: ficam só o dreno e o empurrão
  const out = dmg > 0 && live && live.length ? S.fxHit(tgt, src, live, dmg, t, Math.random) : null;
  if (out && out.push && tgt.hp > 0) pushAway(src, tgt, out.push, t);
  broadcastA(tgt.arena, { t: 'hit', src: src.id, tgt: tgt.id, dmg, hp: tgt.hp, eff, am, dm, blk, cr: cr && !dg ? 1 : 0, dg: dg ? 1 : 0,
                          ...(out ? { fx: out.got, ...(out.woke ? { woke: 1 } : null), ...(out.thaw ? { thaw: 1 } : null), ...(out.heal ? { heal: out.heal } : null), ...(out.res ? { res: out.res } : null), ...(out.push ? { push: out.push } : null) } : null),
                          ...(cxOf(tgt) || null), ...(cxOf(src, 'sx') || null) });      // cx: condições do alvo · sx: de quem bateu (dreno, escudo)
  if (out && out.heal && src.kind === 'player' && players.has(src.id)) broadcastA(src.arena, { t: 'hp', id: src.id, hp: src.hp });      // dreno: a barra de quem bateu acompanha
  if (won) endDuel(duel, src, 'ko');
  else if (tgt.hp <= 0) kill(tgt, src);
}

function kill(tgt, by) {
  tgt.dead = true; S.fxClear(tgt);
  broadcastA(tgt.arena, { t: 'die', tgt: tgt.id, by: by.id });
  if (tgt.kind === 'wild') {
    tgt.respawnAt = now() + 8000;
    if (by.kind === 'player') { by.st.kills++; shareXp(by, Math.round((10 + 6 * tgt.level) * S.SPECIES[tgt.sp].xpk)); giveCoins(by, Math.round(coinDrop(tgt) * EV.coinMult()), tgt); giveLoot(by, [...S.lootRoll(tgt.sp, tgt.level, tgt.legend, S.SPECIES[by.sp].types), ...S.buffRoll(tgt.sp, tgt.legend), ...S.potionRoll(by.level), ...S.crystalRoll(by.level)], tgt); Q.onKill(by, tgt); }
  } else if (tgt.kind === 'rival') {
    by.ko = (by.ko || 0) + 1;
    if (by.kind === 'player') { by.st.kills++; shareXp(by, 12 + 5 * tgt.level); }
    checkRound(tgt.arena);
  } else {
    if (by.kind === 'player') giveXp(by, 20);
    if (tgt.duel) endDuel(tgt.duel, foeOf(tgt), 'ko');          // derrubado por um selvagem no meio do duelo: perde
    if (tgt.inRound) { tgt.inRound = false; by.ko = (by.ko || 0) + 1; checkRound(tgt.arena); }
    if (tgt.arena === OPEN) offerReturn(tgt); else setTimeout(() => afterDeath(tgt), 3000);
  }
}

// ---------- moedas (teste): selvagem derrotado deixa cair algumas ----------
// Poucas por vez: 1 a 3, mais 1 a cada 5 níveis do selvagem; lendário solta bem mais. Ficam na conta, não na criatura.
const coinDrop = w => w.legend ? 20 + w.level : 1 + Math.floor(rnd(0, 3)) + Math.floor(w.level / 5);
function giveCoins(p, n, from) {
  if (!players.has(p.id) || !(n > 0)) return;
  p.coins = (p.coins | 0) + n;
  persist(p);
  send(p.ws, { t: 'coins', n, total: p.coins, from: from ? from.id : null });
}

// ---------- itens: pedras, cristais e gemas que o selvagem derrotado deixa cair; vão para o Baú da conta ----------
// Só entram joias do catálogo (pela chave: o id, ou "id+nível"), em quantidade inteira de 1 a ITEM_MAX (o que veio gravado é conferido ao entrar).
function cleanItems(src) {
  const out = {};
  if (src && typeof src === 'object') for (const [id, n] of Object.entries(src)) if (S.isItem(id) && Number.isFinite(n) && n >= 1) out[id] = Math.min(S.ITEM_MAX, Math.floor(n));
  return out;
}
function giveLoot(p, list, from) {
  if (!players.has(p.id) || !list.length) return;
  for (const [id, n] of list) p.items[id] = Math.min(S.ITEM_MAX, (p.items[id] | 0) + n);
  if (list.some(g => g[0] === STALL.item)) p.kit = true;      // já recebeu a Bancada de Vendas
  persist(p);
  send(p.ws, { t: 'loot', got: list, items: p.items, from: from ? from.id : null });
}

// ---------- missões: uma por nível, passadas pelos NPCs do Mundo Aberto (ver quests.js) ----------
const Q = require('./quests.js')(S, { send, players, giveXp, giveLoot, persist });
// ---------- eventos: presentes de entrada e bônus por período (o catálogo e as regras ficam em events.js) ----------
const EV = require('./events.js')(S);
// Empurrão: o alvo desliza para longe de quem bateu, na direção do golpe. Selvagem se move no servidor, meio metro de cada vez e
// só enquanto o lugar servir a ele (peixe não sai da água, na caverna precisa de teto) e, nas arenas, até a borda. A posição de um
// jogador vem do navegador, então chega como recado e o próprio cliente se desloca.
function pushAway(src, tgt, dist, t) {
  const dx0 = tgt.x - src.x, dz0 = tgt.z - src.z, d0 = Math.hypot(dx0, dz0);
  const dx = d0 > 0.01 ? dx0 / d0 : Math.sin(src.f), dz = d0 > 0.01 ? dz0 / d0 : Math.cos(src.f);
  if (tgt.kind !== 'player') {
    const a = tgt.arena, A = S.ARENAS[a], fish = S.habitatOf(tgt.sp) === 'aquatic', top = Math.min(S.SPECIES[tgt.sp].h, 3) * 0.75 + 0.4, L = a === OPEN ? Infinity : S.limitOf(a) - 2;
    for (let left = dist; left > 0; left -= 0.5) {
      const nx = tgt.x + dx * 0.5, nz = tgt.z + dz * 0.5;
      if (Math.hypot(nx, nz) > L || (tgt.cave ? S.caveHead(nx, nz) < top : fish && S.heightA(a, nx, nz) >= A.waterY - S.AQ_DEPTH)) break;
      tgt.x = nx; tgt.z = nz;
    }
    return;
  }
  if (tgt.safeUntil > t) return;                                // protegido não é arrastado (o golpe não lhe fez nada)
  tgt.pushUntil = t + 600;                                      // durante o empurrão o cliente manda a posição, mesmo dormindo ou congelado
  send(tgt.ws, { t: 'push', dx: r2(dx), dz: r2(dz), d: dist });
}
// Dano contínuo (queimadura, envenenamento), uma vez por segundo. O abate é de quem aplicou o status, jogador ou selvagem da mesma arena;
// só quando esse alguém já saiu do jogo é que fica com o ambiente.
const DOT_ENV = { burn: { id: 'burn', kind: 'env' }, poison: { id: 'poison', kind: 'env' } };
function dotBite(tgt, t) {
  return (k, dmg, byId) => {
    const by = players.get(byId) || wilds[tgt.arena].get(byId) || DOT_ENV[k];
    tgt.hp = Math.max(0, tgt.hp - dmg); tgt.lastHurt = t;
    const duel = tgt.duel, won = tgt.hp <= 0 && duel;         // em duelo ninguém cai: perde quem zera a vida (vence quem aplicou, se for o oponente)
    if (won) tgt.hp = 1;
    broadcastA(tgt.arena, { t: 'hit', src: k, tgt: tgt.id, dmg, hp: tgt.hp, eff: 1, am: 1, blk: false });
    if (won) return endDuel(duel, foeOf(tgt) === by ? by : foeOf(tgt), 'ko'), false;
    if (tgt.hp <= 0) return kill(tgt, by), false;
  };
}

// ---------- poções: loja dos totens, slots da barra e uso ----------
// p.bar = as poções postas nos slots 5 a 8 da barra (da conta, como o Baú). Usar gasta 1 clique do Baú e recupera a fração da poção.
const cleanBar = b => Array.from({ length: S.BAR_SLOTS }, (_, i) => Array.isArray(b) && S.isPotion(b[i]) ? b[i] : null);
const totemFor = (p, type) => { const T = S.TOTEMS().find(o => o.type === type); return T && p.arena === OPEN && !p.dead && Math.hypot(p.x - T.x, p.z - T.z) <= S.TOTEM_RANGE + 2 && Math.abs((p.y || 0) - T.y) <= 9 ? T : null; };
// Poção de vida ou de energia que chega ao Baú vai sozinha para um slot livre da barra. As temporárias não: usam-se direto do Baú.
function toBar(p, id) { if (S.isPotion(id) && !S.ITEMS[id].pot.buff && !p.bar.includes(id)) { const free = p.bar.indexOf(null); if (free >= 0) p.bar[free] = id; } }
function buyPotion(p, m) {                                 // compra de um pote num totem (qualquer totem vende todos)
  const offer = S.SHOP[m.i], t = now(); if (!offer || t - (p.lastBuy || 0) < 400) return;
  const note = text => send(p.ws, { t: 'note', text }), [id, n] = offer, cost = S.shopCost(offer, m.totem, p.sp);
  if (!totemFor(p, m.totem)) return note('Chegue mais perto do totem para comprar.');
  if ((p.coins | 0) < cost) return note(`Faltam moedas: ${S.ITEMS[id].cap ? 'este pacote' : 'este pote'} custa ${cost} e você tem ${p.coins | 0}.`);
  if ((p.items[id] | 0) + n > S.ITEM_MAX) return note('Seu Baú não comporta mais desse item.');
  p.lastBuy = t; p.coins -= cost; p.items[id] = (p.items[id] | 0) + n;
  toBar(p, id);
  persist(p);
  send(p.ws, { t: 'bought', id, n, cost, items: p.items, coins: p.coins, bar: p.bar });
}
function setBar(p, m) {                                    // põe uma poção num slot da barra, ou esvazia o slot
  const i = m.slot, id = m.id == null ? null : String(m.id);
  if (!Number.isInteger(i) || i < 0 || i >= S.BAR_SLOTS || (id && !S.isPotion(id))) return;
  if (id) for (let k = 0; k < S.BAR_SLOTS; k++) if (p.bar[k] === id) p.bar[k] = null;      // cada poção em um slot só
  p.bar[i] = id;
  persist(p);
  send(p.ws, { t: 'bar', bar: p.bar });
}
// p.buffs = { atk, speed, def }: até quando (now()) vale cada efeito temporário. Na conta fica o tempo que resta, então só o tempo de jogo conta.
const loadBuffs = b => { const o = {}, t = now(); for (const k of S.BUFF_KEYS) { const ms = b && +b[k]; if (ms > 1000) o[k] = t + Math.min(S.BUFF_MAX, ms); } return o; };
const buffsLeft = p => { const o = {}, t = now(); for (const k in p.buffs || {}) if (p.buffs[k] > t) o[k] = p.buffs[k] - t; return o; };
const buffOn = (p, k) => !!p.buffs && p.buffs[k] > now();
// p.buffsOff = { atk, speed, def }: tempo (ms) guardado de um efeito em pausa. Pausa-se com um clique na poção (no Baú, na barra ou no ícone do efeito).
const loadBuffsOff = (b, on) => { const o = {}; for (const k of S.BUFF_KEYS) { const ms = b && +b[k]; if (ms > 1000 && !(on && on[k])) o[k] = Math.min(S.BUFF_MAX, ms); } return o; };
// Quem está por perto vê a poção sendo usada: a aura da poção de vida ou de energia, e os círculos de runas das temporárias.
function potFx(p, it, tog) { broadcastA(p.arena, it.pot.buff ? { t: 'bf', id: p.id, bf: buffsLeft(p), fx: tog === 'off' ? undefined : it.pot.buff } : { t: 'pfx', id: p.id, stat: it.pot.stat }, p); }
// p.buffId = { atk, speed, def }: de que poção veio o tempo de cada efeito. O clique já foi gasto, então ela pode nem estar mais no Baú:
// é por aqui que o navegador sabe qual poção mostrar enquanto o efeito durar (ligado ou em pausa).
const loadBuffId = b => { const o = {}; for (const k of S.BUFF_KEYS) if (b && S.isPotion(b[k]) && S.ITEMS[b[k]].pot.buff === k) o[k] = b[k]; return o; };
function usePotion(p, m) {                                 // um clique de poção
  const id = String(m.id), it = S.isPotion(id) ? S.ITEMS[id] : null, t = now();
  if (!it || p.dead || t - (p.lastPot || 0) < S.POT_COOLDOWN) return;
  let tog;
  if (it.pot.buff) {                                        // temporária: o clique liga, pausa e religa; só gasta 1 quando não há tempo nenhum
    const k = it.pot.buff, c = S.buffClick(Math.max(0, (p.buffs[k] || 0) - t), p.buffsOff[k] || 0, it.pot.mins * 60e3);
    if (c.spend && !(p.items[id] > 0)) return;
    tog = c.tog;
    if (c.left > 0) p.buffs[k] = t + c.left; else delete p.buffs[k];
    if (c.off > 0) p.buffsOff[k] = c.off; else delete p.buffsOff[k];
    if (!c.spend) { p.lastPot = t; persist(p); potFx(p, it, tog); return send(p.ws, { t: 'used', id, stat: it.pot.stat, buff: k, tog, items: p.items, buffs: buffsLeft(p), buffsOff: p.buffsOff, buffId: p.buffId }); }
  } else if (!(p.items[id] > 0)) { return;
  } else if (it.pot.stat === 'hp') {
    if (p.hp >= p.maxHp) return send(p.ws, { t: 'note', text: 'A vida já está cheia.' });
    p.hp = Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * it.pot.pct));
  } else {
    if (p.energy >= 100) return send(p.ws, { t: 'note', text: 'A energia já está cheia.' });
    p.energy = Math.min(100, p.energy + 100 * it.pot.pct); if (p.energy >= 25) p.defLock = false;
  }
  p.lastPot = t; if (it.pot.buff) p.buffId[it.pot.buff] = id;
  if (--p.items[id] <= 0) delete p.items[id];
  persist(p);
  potFx(p, it, tog);
  send(p.ws, { t: 'used', id, stat: it.pot.stat, buff: it.pot.buff, tog, items: p.items, buffs: buffsLeft(p), buffsOff: p.buffsOff, buffId: p.buffId });
  if (it.pot.stat === 'hp') broadcastA(p.arena, statsMsg(p));
}

// ---------- refino: num totem, a joia sobe um nível ou se desfaz ----------
// Cada tentativa custa moedas (S.refineCost, pelo nível atual da joia), pagas mesmo quando a joia se desfaz.
// O risco não é mostrado ao jogador (por isso fica aqui e não em shared.js). Ele cresce com as tentativas seguidas na mesma
// joia: cada refino "esquenta" aquela joia por REFINE.rest; refinar de novo antes disso soma uma tentativa à sequência, e a
// quinta seguida destrói a joia com certeza. Passado o descanso sem refinar, a sequência zera. O calor é de cada joia
// (por item, em p.heat = { id: [tentativas seguidas, hora da última] }), não do jogador: outra joia começa fria.
// Joias de nível alto são um pouco mais frágeis: REFINE.perLevel a mais de risco por nível atual.
const REFINE = { rest: 2 * 3600e3, risk: [0.05, 0.25, 0.5, 0.75], perLevel: 0.02 };
const refineRisk = (streak, lv) => streak >= REFINE.risk.length ? 1 : Math.min(1, REFINE.risk[streak] + REFINE.perLevel * lv);
function cleanHeat(src) {
  const out = {}, t = Date.now();
  if (src && typeof src === 'object') for (const [id, h] of Object.entries(src)) if (Object.hasOwn(S.ITEMS, id) && Array.isArray(h) && h[0] >= 1 && t - h[1] < REFINE.rest && h[1] <= t) out[id] = [Math.floor(h[0]), h[1]];
  return out;
}
function refine(p, m) {
  const key = String(m.key), k = S.parseKey(key), T = S.TOTEMS().find(o => o.type === m.totem), t = now();
  if (!k || !T || p.arena !== OPEN || p.dead || !(p.items[key] > 0) || t - (p.lastRefine || 0) < 1200) return;
  const note = text => send(p.ws, { t: 'note', text });
  if (Math.hypot(p.x - T.x, p.z - T.z) > S.TOTEM_RANGE + 2 || Math.abs((p.y || 0) - T.y) > 9) return note('Chegue mais perto do totem.');
  if (k.it.pot || k.it.cap || k.it.tool) return note(k.it.tool ? 'A bancada não pode ser refinada.' : k.it.cap ? 'Cristais de captura não podem ser refinados.' : 'Poções não podem ser refinadas.');
  if (!S.totemTakes(T, key)) return note(`O Totem de ${T.type} não refina joias do tipo ${k.it.type}.`);
  if (k.lv >= S.GEM_MAX_LV) return note('Esta joia já está no nível máximo.');
  const cost = S.refineCost(k.lv);                     // o totem cobra a tentativa, dê certo ou não
  if ((p.coins | 0) < cost) return note(`Faltam moedas: este refino custa ${cost} e você tem ${p.coins | 0}.`);
  p.coins -= cost;
  p.lastRefine = t;
  p.heat = cleanHeat(p.heat);
  const streak = p.heat[k.id] ? p.heat[k.id][0] : 0, broke = Math.random() < refineRisk(streak, k.lv), to = broke ? null : S.keyOf(k.id, k.lv + 1);
  p.heat[k.id] = [streak + 1, Date.now()];
  if (--p.items[key] <= 0) delete p.items[key];
  if (to) p.items[to] = Math.min(S.ITEM_MAX, (p.items[to] | 0) + 1);
  persist(p);
  send(p.ws, { t: 'refined', ok: !broke, key, to, items: p.items, totem: T.type, cost, coins: p.coins });
  broadcastA(OPEN, { t: 'totemfx', totem: T.type, ok: !broke }, p);      // quem está por perto vê o totem reagir
}

// ---------- grupo: quem está junto divide o XP das batalhas ----------
let nextGroup = 1;
const GROUP_MAX = 4, GROUP_RANGE = 150;
function groupMsg(g) { const members = [...g.members].map(q => ({ id: q.id, name: q.name })); for (const q of g.members) send(q.ws, { t: 'group', members }); }
function leaveGroup(p) {
  const g = p.group; if (!g) return;
  g.members.delete(p); p.group = null; send(p.ws, { t: 'group', members: [] });
  if (g.members.size < 2) for (const q of g.members) { q.group = null; send(q.ws, { t: 'group', members: [] }); send(q.ws, { t: 'note', text: 'O grupo foi desfeito.' }); }
  else groupMsg(g);
}
// XP de uma vitória: sozinho fica tudo com quem venceu; em grupo, é dividido igualmente entre os membros por perto,
// com 20% a mais no total por companheiro presente (lutar junto compensa).
function shareXp(by, n) {
  const g = by.group, ms = g ? [...g.members].filter(q => players.has(q.id) && q.arena === by.arena && !q.dead && Math.hypot(q.x - by.x, q.z - by.z) < GROUP_RANGE) : [];
  if (ms.length < 2) return giveXp(by, n);
  const each = Math.max(1, Math.round(n * (1 + 0.2 * (ms.length - 1)) / ms.length));
  for (const q of ms) giveXp(q, each);
}

// ---------- duelo entre dois jogadores no Mundo Aberto ----------
// Contagem de 5 s, depois até 4 minutos de luta. Termina quando a vida de um zera (ele só perde, não cai) ou no tempo
// (vence quem tiver mais vida). Ao acabar, os dois voltam à vida que tinham antes. Quem vence ganha 1 ponto de experiência de batalha.
const DUEL_MS = Number(process.env.DUEL_MS) || 240000, DUEL_COUNT = 5000, duels = new Set();
const foeOf = p => p.duel ? (p.duel.a === p ? p.duel.b : p.duel.a) : null;
function startDuel(a, b) {
  const t = now(), d = { a, b, startAt: t + DUEL_COUNT, endsAt: t + DUEL_COUNT + DUEL_MS, hp: [a.hp, b.hp] };
  duels.add(d); a.duel = b.duel = d;
  for (const [p, q] of [[a, b], [b, a]]) {
    p.hp = p.maxHp; p.energy = 100; p.def = false; p.wantDef = false; S.fxClear(p);      // o duelo começa limpo: nenhuma condição de antes vale
    send(p.ws, { t: 'duel', st: 'start', foe: q.id, name: q.name, in: DUEL_COUNT, dur: DUEL_MS });
    broadcastA(p.arena, statsMsg(p));
  }
}
function endDuel(d, winner, why) {
  if (!duels.delete(d)) return;
  const ps = [d.a, d.b];
  ps.forEach(p => { p.duel = null; S.fxClear(p); });           // acabou o duelo: as condições que apareceram nele vão embora junto
  if (winner && players.has(winner.id)) { winner.bx = (winner.bx | 0) + 1; winner.st.duels = (winner.st.duels | 0) + 1; }
  ps.forEach((p, i) => {
    if (!players.has(p.id)) return;
    if (!p.dead) p.hp = Math.max(1, Math.min(p.maxHp, d.hp[i]));      // volta ao normal: a vida de antes do duelo
    p.def = false; p.safeUntil = now() + 3000;
    persist(p);
    send(p.ws, { t: 'duel', st: 'end', win: winner ? winner.id : null, why, bx: p.bx | 0 });
    send(p.ws, { t: 'mons', mons: p.mons });
    broadcastA(p.arena, statsMsg(p));
  });
}
function tickDuels(t) {
  for (const d of duels) if (t >= d.endsAt) {
    const fa = d.a.hp / d.a.maxHp, fb = d.b.hp / d.b.maxHp;
    endDuel(d, Math.abs(fa - fb) < 0.005 ? null : fa > fb ? d.a : d.b, 'time');
  }
}
// ---------- negociação: dois jogadores trocam joias por moedas, numa janela em que os dois precisam aceitar ----------
// Cada lado põe na mesa: as joias que entrega (items), o preço que pede por elas (ask) e as moedas que paga (pay).
// Quem compra vê o preço pedido e precisa digitar exatamente esse valor no seu campo de pagamento; só então pode aceitar.
// Sem preço pedido, o pagamento é livre: serve de transferência de moedas entre jogadores. Qualquer mudança desfaz os aceites.
// Quando os dois aceitam, tudo é conferido de novo e a troca acontece de uma vez. Sobre as moedas transferidas o jogo cobra
// TRADE.fee, descontada de quem recebe (essas moedas saem de circulação).
const TRADE = { fee: 0.05, slots: 8, range: 40 };
const tradeFee = n => n > 0 ? Math.max(1, Math.ceil(n * TRADE.fee)) : 0;
const tradeFoe = (tr, p) => tr.a === p ? tr.b : tr.a;
const tradeLive = tr => { const { a, b } = tr; return players.has(a.id) && players.has(b.id) && a.arena === b.arena && !a.dead && !b.dead && !a.duel && !b.duel && Math.hypot(a.x - b.x, a.z - b.z) <= TRADE.range * 1.5; };
function tradeMsg(tr) {
  for (const p of [tr.a, tr.b]) { const q = tradeFoe(tr, p); send(p.ws, { t: 'trade', with: { id: q.id, name: q.name }, me: tr.s.get(p), them: tr.s.get(q), fee: TRADE.fee, slots: TRADE.slots, coins: p.coins | 0 }); }
}
function openTrade(a, b) {
  const tr = { a, b, s: new Map([[a, { items: {}, ask: 0, pay: 0, ok: false }], [b, { items: {}, ask: 0, pay: 0, ok: false }]]) };
  a.trade = b.trade = tr; tradeMsg(tr);
}
function endTrade(tr, text, done) {
  for (const p of [tr.a, tr.b]) { if (p.trade === tr) p.trade = null; if (players.has(p.id)) send(p.ws, { t: 'tradeend', done: !!done, text, items: p.items, coins: p.coins | 0 }); }
}
function tradeSet(p, m) {                                  // o jogador mudou o seu lado da mesa
  const tr = p.trade; if (!tr) return;
  if (!tradeLive(tr)) return endTrade(tr, 'Negociação cancelada: vocês se afastaram.');
  const s = tr.s.get(p), items = {}, coin = v => Number.isFinite(v) ? Math.max(0, Math.min(1e9, Math.floor(v))) : 0;
  let n = 0;
  if (m.items && typeof m.items === 'object') for (const [k, c] of Object.entries(m.items)) {
    if (n >= TRADE.slots) break;
    const have = S.isItem(k) ? p.items[k] | 0 : 0, give = Math.min(Math.floor(c), have);      // só o que está no Baú, e no máximo o que há
    if (give >= 1) { items[k] = give; n++; }
  }
  s.items = items; s.ask = coin(m.ask); s.pay = Math.min(coin(m.pay), p.coins | 0);
  for (const x of tr.s.values()) x.ok = false;
  tradeMsg(tr);
}
// O que impede este lado de fechar negócio (texto), ou '' se está tudo certo.
function tradeBlock(tr, p) {
  const q = tradeFoe(tr, p), s = tr.s.get(p), o = tr.s.get(q);
  if (o.ask > 0 && s.pay !== o.ask) return `${p.name} precisa pagar exatamente ${o.ask}, o preço pedido por ${q.name}.`;
  if (s.pay > (p.coins | 0)) return `${p.name} não tem ${s.pay} moedas.`;
  for (const [k, c] of Object.entries(s.items)) {
    if ((p.items[k] | 0) < c) return `${p.name} não tem mais ${S.itemName(k)} no Baú.`;
    if ((q.items[k] | 0) + c > S.ITEM_MAX) return `O Baú de ${q.name} não comporta mais ${S.itemName(k)}.`;
  }
  return '';
}
function tradeOk(p, m) {                                   // aceitar (ou desfazer o aceite)
  const tr = p.trade; if (!tr) return;
  if (!tradeLive(tr)) return endTrade(tr, 'Negociação cancelada: vocês se afastaram.');
  const q = tradeFoe(tr, p), s = tr.s.get(p), o = tr.s.get(q);
  if (!m.ok) { s.ok = false; return tradeMsg(tr); }
  if (!Object.keys(s.items).length && !Object.keys(o.items).length && !s.pay && !o.pay) return send(p.ws, { t: 'note', text: 'Não há nada na mesa para negociar.' });
  const why = tradeBlock(tr, p) || tradeBlock(tr, q);
  if (why) { s.ok = o.ok = false; tradeMsg(tr); return send(p.ws, { t: 'note', text: why }); }
  s.ok = true;
  if (!o.ok) return tradeMsg(tr);
  const moves = [];                                        // os dois aceitaram: tudo já foi conferido acima; agora a troca, de uma vez
  for (const [x, y] of [[p, q], [q, p]]) for (const [k, c] of Object.entries(tr.s.get(x).items)) moves.push([x, y, k, c]);
  for (const [x, , k, c] of moves) { x.items[k] -= c; if (x.items[k] <= 0) delete x.items[k]; }
  for (const [, y, k, c] of moves) y.items[k] = Math.min(S.ITEM_MAX, (y.items[k] | 0) + c);
  const paid = [];
  for (const [x, y] of [[p, q], [q, p]]) { const pay = tr.s.get(x).pay; if (pay > 0) { const fee = tradeFee(pay); x.coins = (x.coins | 0) - pay; y.coins = (y.coins | 0) + pay - fee; paid.push(`${x.name} pagou ${pay} (${y.name} recebeu ${pay - fee}, taxa de ${fee})`); } }
  persist(p); persist(q);
  console.log(`  negócio ${p.name} <-> ${q.name}: ${moves.map(([x, , k, c]) => `${x.name} entregou ${c}× ${k}`).concat(paid).join('; ')}`);
  endTrade(tr, 'Negócio fechado.' + (paid.length ? ' ' + paid.join('. ') + '.' : ''), true);
}

// ---------- mercado: anúncios de venda no chat global ----------
// O chat não aceita texto digitado: só o jogo escreve nele. Um jogador anuncia um item do Baú ou uma criatura do acervo por um
// preço; todos veem a linha "X vende Y por N moedas" e quem clicar nela vê o cartão do anúncio e pode comprar, de onde estiver.
// O que foi anunciado sai do Baú (ou do acervo) e fica guardado no anúncio (p.sale): assim não dá para vender a mesma coisa
// duas vezes nem negociá-la em pessoa sem antes cancelar o anúncio. Cada jogador tem um anúncio por vez e só abre outro depois
// de MARKET.cooldown. Quem sai do jogo tem o anúncio retirado e o bem devolvido. A taxa é a mesma da negociação em pessoa.
const MARKET = { cooldown: Number(process.env.MARKET_COOLDOWN_MS) || 3600e3, keep: 40 };
const market = new Map(), marketLog = [];                   // id -> anúncio ativo · últimas linhas do chat
let saleSeq = 1;
const pubSale = s => ({ id: s.id, seller: s.seller, kind: s.kind, key: s.key, n: s.n, mon: s.mon, price: s.price, at: s.at });
const saleName = s => s.kind === 'mon' ? `${s.mon.sh ? '★ ' : ''}${S.SPECIES[S.resolve(s.mon.id, s.mon.level)].name} nível ${s.mon.level}` : (s.n > 1 ? s.n + '× ' : '') + S.itemName(s.key);      // forma rara: a estrela vai no nome do anúncio
const marketWait = p => Math.max(0, (p.saleAt || 0) + MARKET.cooldown - Date.now());
const marketState = p => send(p.ws, { t: 'mstate', wait: marketWait(p), mine: p.sale ? p.sale.id : null, items: p.items, coins: p.coins | 0, mons: p.mons, dex: p.dex, dexSh: p.dexSh });
function chatLine(text, sale, stall) {
  const line = { at: Date.now(), text, sale: sale || null, stall: stall || undefined };      // stall: dono da lojinha que a linha anuncia
  marketLog.push(line); if (marketLog.length > MARKET.keep) marketLog.shift();
  const msg = JSON.stringify({ t: 'chat', line, sales: [...market.values()].map(pubSale) });
  for (const q of players.values()) if (q.ws.readyState === 1) q.ws.send(msg);
}
// Formas da linha de uma criatura do acervo, da que foi obtida até a atual.
const formsOf = (id, level) => { const out = [], top = S.resolve(id, level); for (let sp = id; sp; sp = sp === top ? null : S.SPECIES[sp].evolves) out.push(sp); return out; };
// A criatura saiu do acervo: no Bestiário as formas dela voltam a "avistada" (o registro completo faria a criatura reaparecer ao entrar no jogo).
function dexDrop(p, id, level) {
  const has = new Set(); for (const k of Object.keys(p.mons)) for (const sp of formsOf(k, p.mons[k].level)) has.add(sp);
  for (const sp of formsOf(id, level)) if (!has.has(sp) && p.dex[sp] === 2) p.dex[sp] = 1;
}
// Devolve ao dono o que estava guardado no anúncio: entre a que ele tem e a que volta, fica a de nível maior (S.stays); a forma rara nunca perde.
function saleBack(p, s) {
  if (s.kind === 'mon') {
    const id = s.mon.id, have = p.mons[id], m = S.carried(s.mon);      // o registro (S.carried) não traz o id: ele fica no anúncio
    if (S.stays(have, m) === m) p.mons[id] = m;
    for (const sp of formsOf(id, p.mons[id].level)) p.dex[sp] = 2;
  } else p.items[s.key] = Math.min(S.ITEM_MAX, (p.items[s.key] | 0) + s.n);
}
// Anúncio gravado (o servidor caiu com ele aberto): confere e devolve na entrada do jogador.
function saleRestore(p, s) {
  if (!s || typeof s !== 'object') return;
  if (s.kind === 'mon' && s.mon && S.SPECIES[s.mon.id] && s.mon.level >= 1) saleBack(p, { kind: 'mon', mon: s.mon });
  else if (s.kind === 'item' && S.isItem(s.key) && s.n >= 1) saleBack(p, { kind: 'item', key: s.key, n: Math.floor(s.n) });
}
function marketPost(p, m) {
  const note = text => send(p.ws, { t: 'note', text });
  if (p.sale) return note('Você já tem um anúncio no mercado. Cancele-o para anunciar outra coisa.');
  const wait = marketWait(p);
  if (wait > 0) return note(`Você só pode abrir uma negociação por hora. Faltam ${Math.ceil(wait / 60e3)} min.`);
  const price = Math.floor(Number(m.price));
  if (!(price >= 1 && price <= 1e9)) return note('Informe o valor da venda, em moedas.');
  let sale;
  if (m.kind === 'mon') {
    const id = String(m.id), mon = p.mons[id];
    if (!mon) return;
    if (id === p.base) return note('Não dá para vender a criatura que você está usando. Troque de criatura antes.');
    sale = { kind: 'mon', mon: { id, ...S.carried(mon) } };
    delete p.mons[id]; dexDrop(p, id, mon.level);
  } else {
    const key = String(m.key), have = S.isItem(key) ? p.items[key] | 0 : 0, n = Math.min(have, Math.max(1, Math.floor(Number(m.n)) || 1));
    if (have < 1) return note('Esse item não está no seu Baú.');
    sale = { kind: 'item', key, n };
    p.items[key] -= n; if (p.items[key] <= 0) delete p.items[key];
  }
  Object.assign(sale, { id: 's' + saleSeq++, sid: p.id, seller: p.name, price, at: Date.now() });
  p.sale = sale; p.saleAt = sale.at; market.set(sale.id, sale);
  if (p.trade) { for (const x of p.trade.s.values()) x.ok = false; tradeMsg(p.trade); }      // o que foi anunciado pode estar na mesa de uma negociação: os aceites caem
  persist(p); marketState(p);
  console.log(`  mercado: ${p.name} anunciou ${saleName(sale)} por ${price}`);
  chatLine(`${p.name} vende ${saleName(sale)} por ${price} moedas`, sale.id);
}
function marketCancel(p, why) {
  const s = p.sale; if (!s) return;
  p.sale = null; market.delete(s.id); saleBack(p, s); persist(p);
  if (players.has(p.id)) marketState(p);
  chatLine(why || `${p.name} retirou do mercado: ${saleName(s)}`, null);
}
function marketBuy(p, m) {
  const note = text => send(p.ws, { t: 'note', text });
  const s = market.get(String(m.id)), q = s && players.get(s.sid);
  if (!s || !q || q.sale !== s) return note('Esse anúncio não está mais disponível.');
  if (q === p) return note('Esse anúncio é seu.');
  if ((p.coins | 0) < s.price) return note(`Saldo insuficiente: o anúncio pede ${s.price} moedas e você tem ${p.coins | 0}.`);
  if (s.kind === 'mon') { if (p.mons[s.mon.id]) return note(`Você já tem ${S.SPECIES[s.mon.id].name} no acervo.`); }
  else if ((p.items[s.key] | 0) + s.n > S.ITEM_MAX) return note(`O seu Baú não comporta mais ${S.itemName(s.key)}.`);
  const fee = tradeFee(s.price);
  p.coins = (p.coins | 0) - s.price; q.coins = (q.coins | 0) + s.price - fee;
  q.sale = null; market.delete(s.id);
  if (s.kind === 'mon') { const mo = s.mon; p.mons[mo.id] = S.carried(mo); for (const sp of formsOf(mo.id, mo.level)) { p.dex[sp] = 2; if (mo.sh) markShiny(p, sp); } }     // a rara comprada conta no Bestiário em todas as formas que já tem
  else p.items[s.key] = (p.items[s.key] | 0) + s.n;
  persist(p); persist(q); marketState(p); marketState(q);
  send(p.ws, { t: 'mdone', text: `Compra feita: ${saleName(s)} por ${s.price} moedas.`, kind: s.kind, key: s.key });
  send(q.ws, { t: 'mdone', text: `${p.name} comprou ${saleName(s)}. Você recebeu ${s.price - fee} moedas (taxa do jogo: ${fee}).`, sold: true });
  console.log(`  mercado: ${p.name} comprou de ${q.name} ${saleName(s)} por ${s.price} (taxa ${fee})`);
  chatLine(`${q.name} vendeu ${saleName(s)} para ${p.name} por ${s.price} moedas`, null);
}

// ---------- lojinhas: bancadas de venda montadas no Mundo Aberto ----------
// Quem tem uma Bancada de Vendas no Baú pode montá-la onde estiver. A bancada fica fixa naquele lugar, aparece no chat
// ("X abriu uma loja") e qualquer jogador compra dela: clicando na bancada ou na linha do chat, de onde estiver.
// Cada item posto à venda sai do Baú e fica guardado na loja, com o seu preço por unidade (mínimo STALL.minPrice, para a
// taxa do jogo poder ser cobrada). A loja continua aberta com o dono fora do jogo: o que for vendido nesse tempo fica no
// caixa da loja (till) e entra na carteira dele quando voltar. A loja mora na conta do dono (saved[nome].stall).
const STALL = { item: 'bancada-vendas', slots: 20, minPrice: 20 };
const stalls = new Map();                                      // nome do dono -> { owner, x, y, z, f, items: [{ key, n, price }], till, at }
const byName = name => { for (const q of players.values()) if (q.name === name) return q; return null; };
const sendAll = msg => { const js = JSON.stringify(msg); for (const q of players.values()) if (q.ws.readyState === 1) q.ws.send(js); };
function cleanStall(s, owner) {
  if (!s || typeof s !== 'object' || !num(s.x) || !num(s.z)) return null;
  const items = [];
  for (const it of Array.isArray(s.items) ? s.items : []) if (it && S.isItem(it.key) && it.n >= 1 && it.price >= 1 && items.length < STALL.slots) items.push({ key: it.key, n: Math.min(S.ITEM_MAX, Math.floor(it.n)), price: Math.floor(it.price) });
  return { owner, x: +s.x, y: num(s.y) ? +s.y : 0, z: +s.z, f: num(s.f) ? +s.f : 0, items, till: Math.max(0, Math.floor(s.till) || 0), at: s.at || Date.now() };
}
const pubStall = s => ({ owner: s.owner, x: s.x, y: s.y, z: s.z, f: s.f, n: s.items.length });
const stallSend = (p, s, open) => send(p.ws, { t: 'stallv', open: !!open, s: { ...pubStall(s), items: s.items, mine: s.owner === p.name, fee: TRADE.fee, min: STALL.minPrice, slots: STALL.slots } });
// Lojas gravadas: com arquivo, todas as contas já estão na memória; com banco, busca só as contas que têm loja.
if (!DB) { for (const name of Object.keys(saved)) { const s = cleanStall(saved[name].stall, name); if (s) stalls.set(name, s); } }
else db('players?select=nick,stall:data->stall&data->stall=not.is.null').then(rows => { for (const r of rows) { const s = cleanStall(r.stall, r.nick); if (s && !stalls.has(r.nick)) stalls.set(r.nick, s); } console.log(`  lojinhas abertas: ${stalls.size}`); })
  .catch(e => console.error('Lojinhas: não consegui ler o banco -', e.message));
// Grava a loja na conta do dono. Com ele fora do jogo (e com banco), a conta é carregada para a memória e o laço de gravação cuida do resto.
async function stallSave(owner) {
  const q = byName(owner); if (q) return persist(q);
  try {
    if (!saved[owner] && DB) {
      const rows = await db(`players?select=uid,nick,data,coins&nick=eq.${encodeURIComponent(owner)}`), row = rows[0];
      if (row && !saved[owner] && !byName(owner)) { saved[owner] = { ...row.data, coins: row.coins | 0, uid: row.uid }; loaded.set(owner, JSON.stringify(saved[owner])); }
    }
    const q2 = byName(owner); if (q2) return persist(q2);
    if (saved[owner]) { saved[owner].stall = stalls.get(owner) || undefined; save(); }
    else console.error('lojinha: conta não encontrada para gravar -', owner);
  } catch (e) { console.error('lojinha: não gravei', owner, '-', e.message); }
}
const stallChanged = s => { sendAll({ t: 'stall', s: pubStall(s) }); stallSave(s.owner); };
function stallPlace(p) {
  const note = text => send(p.ws, { t: 'note', text });
  if (stalls.has(p.name)) return note('Você já tem uma lojinha montada. Recolha-a para montar em outro lugar.');
  if (!(p.items[STALL.item] >= 1)) return note('Você não tem uma Bancada de Vendas no Baú.');
  if (p.arena !== OPEN || p.dead) return note('A lojinha só pode ser montada no Mundo Aberto.');
  const gy = S.heightA(OPEN, p.x, p.z), far = (x, z, d) => Math.hypot(x - p.x, z - p.z) >= d;
  if (S.inSea(p.x, p.z) || Math.abs(p.y - gy) > 1.2) return note('Monte a lojinha em terra firme, com a criatura no chão.');
  if (!S.TOTEMS().every(T => far(T.x, T.z, 14)) || !Q.NPCS.every(N => far(N.x, N.z, 16))) return note('Aqui não: afaste-se um pouco do totem ou do santuário.');
  for (const s of stalls.values()) if (!far(s.x, s.z, 5)) return note(`Aqui não: a loja de ${s.owner} está muito perto.`);
  if (--p.items[STALL.item] <= 0) delete p.items[STALL.item];
  const s = { owner: p.name, x: r1(p.x), y: r1(gy), z: r1(p.z), f: r2(p.f || 0), items: [], till: 0, at: Date.now() };
  stalls.set(p.name, s); stallChanged(s); marketState(p); stallSend(p, s, true);
  console.log(`  lojinha: ${p.name} abriu em ${s.x}, ${s.z}`);
  chatLine(`${p.name} abriu uma loja`, null, p.name);
}
function stallAdd(p, m) {
  const note = text => send(p.ws, { t: 'note', text }), s = stalls.get(p.name);
  if (!s) return note('Monte a sua lojinha primeiro.');
  const key = String(m.key), it = S.itemOf(key), have = it ? p.items[key] | 0 : 0, n = Math.floor(Number(m.n)), price = Math.floor(Number(m.price));
  if (!it || have < 1) return note('Esse item não está no seu Baú.');
  if (it.tool) return note('A bancada não pode ser posta à venda na própria loja.');
  if (!(n >= 1 && n <= have)) return note(`Informe a quantidade (de 1 a ${have}).`);
  if (!(price >= STALL.minPrice && price <= 1e9)) return note(`O preço mínimo de um item na lojinha é ${STALL.minPrice} moedas.`);
  const same = s.items.find(x => x.key === key && x.price === price);
  if (!same && s.items.length >= STALL.slots) return note(`A lojinha está cheia (${STALL.slots} lugares).`);
  if (same) same.n += n; else s.items.push({ key, n, price });
  p.items[key] -= n; if (p.items[key] <= 0) delete p.items[key];
  if (p.trade) { for (const x of p.trade.s.values()) x.ok = false; tradeMsg(p.trade); }      // o item podia estar na mesa de uma negociação
  stallChanged(s); marketState(p); stallSend(p, s);
}
function stallDel(p, m) {
  const note = text => send(p.ws, { t: 'note', text }), s = stalls.get(p.name), it = s && s.items[m.i | 0];
  if (!it || it.key !== String(m.key)) return;
  if ((p.items[it.key] | 0) + it.n > S.ITEM_MAX) return note(`O seu Baú não comporta mais ${S.itemName(it.key)}.`);
  p.items[it.key] = (p.items[it.key] | 0) + it.n; s.items.splice(m.i | 0, 1);
  stallChanged(s); marketState(p); stallSend(p, s);
}
function stallClose(p) {
  const s = stalls.get(p.name); if (!s) return;
  for (const it of s.items) p.items[it.key] = Math.min(S.ITEM_MAX, (p.items[it.key] | 0) + it.n);
  p.items[STALL.item] = (p.items[STALL.item] | 0) + 1; p.coins = (p.coins | 0) + s.till;
  stalls.delete(p.name); persist(p); marketState(p); sendAll({ t: 'stall', del: p.name });
  chatLine(`${p.name} fechou a loja`, null, null);
}
function stallBuy(p, m) {
  const note = text => send(p.ws, { t: 'note', text }), owner = String(m.owner), s = stalls.get(owner);
  if (!s) return note('Essa loja não está mais aberta.');
  if (owner === p.name) return note('Essa loja é sua.');
  const key = String(m.key), price = Math.floor(Number(m.price)), i = s.items.findIndex(x => x.key === key && x.price === price), it = s.items[i];
  if (!it) { stallSend(p, s); return note('Esse item não está mais à venda por esse preço.'); }
  const n = Math.min(it.n, Math.max(1, Math.floor(Number(m.n)) || 1)), total = price * n;
  if ((p.coins | 0) < total) return note(`Saldo insuficiente: a compra custa ${total} moedas e você tem ${p.coins | 0}.`);
  if ((p.items[key] | 0) + n > S.ITEM_MAX) return note(`O seu Baú não comporta mais ${S.itemName(key)}.`);
  const fee = tradeFee(total), q = byName(owner), label = (n > 1 ? n + '× ' : '') + S.itemName(key);
  p.coins = (p.coins | 0) - total; p.items[key] = (p.items[key] | 0) + n;
  it.n -= n; if (it.n <= 0) s.items.splice(i, 1);
  if (q) { q.coins = (q.coins | 0) + total - fee; marketState(q); stallSend(q, s); send(q.ws, { t: 'mdone', text: `${p.name} comprou ${label} na sua lojinha. Você recebeu ${total - fee} moedas (taxa do jogo: ${fee}).`, sold: true }); }
  else s.till += total - fee;                                 // dono fora do jogo: o dinheiro espera no caixa da loja
  persist(p); stallChanged(s); marketState(p); stallSend(p, s);
  send(p.ws, { t: 'mdone', text: `Compra feita na loja de ${owner}: ${label} por ${total} moedas.`, kind: 'item', key });
  console.log(`  lojinha: ${p.name} comprou de ${owner}${q ? '' : ' (fora do jogo)'} ${label} por ${total} (taxa ${fee})`);
}

function invite(p, m) {
  const t = now(), q = players.get(m.id), kind = m.kind === 'duel' ? 'duel' : m.kind === 'trade' ? 'trade' : 'group', note = text => send(p.ws, { t: 'note', text });
  if (!q || q === p || q.arena !== p.arena || p.dead || t - (p.lastInv || 0) < 3000) return;
  if (kind === 'duel') {
    if (p.arena !== OPEN) return note('Duelos só acontecem no Mundo Aberto.');
    if (p.duel || q.duel) return note(q.duel ? `${q.name} já está em um duelo.` : 'Você já está em um duelo.');
    if (q.dead || Math.hypot(q.x - p.x, q.z - p.z) > 80) return note('Chegue mais perto para desafiar.');
  } else if (kind === 'trade') {
    if (p.trade || q.trade) return note(q.trade ? `${q.name} já está em uma negociação.` : 'Você já está em uma negociação.');
    if (p.duel || q.duel) return note('Não dá para negociar durante um duelo.');
    if (q.dead || Math.hypot(q.x - p.x, q.z - p.z) > TRADE.range) return note('Chegue mais perto para negociar.');
  } else {
    if (p.group && p.group === q.group) return note(`${q.name} já está no seu grupo.`);
    if (q.group) return note(`${q.name} já está em outro grupo.`);
    if (p.group && p.group.members.size >= GROUP_MAX) return note(`O grupo já está cheio (${GROUP_MAX}).`);
  }
  p.lastInv = t;
  q.inv = { from: p.id, kind, until: t + 20000 };
  send(q.ws, { t: 'invite', kind, from: p.id, name: p.name });
  note(`Convite enviado a ${q.name}.`);
}
function answer(p, m) {
  const inv = p.inv; if (!inv || inv.from !== m.from || now() > inv.until) return;
  p.inv = null;
  const q = players.get(inv.from); if (!q) return;
  if (!m.ok) return send(q.ws, { t: 'note', text: `${p.name} recusou o convite.` });
  if (inv.kind === 'trade') {
    if (p.trade || q.trade || p.duel || q.duel || p.dead || q.dead || p.arena !== q.arena || Math.hypot(q.x - p.x, q.z - p.z) > TRADE.range * 1.5) return send(p.ws, { t: 'note', text: 'A negociação não pôde começar.' });
    return openTrade(q, p);
  }
  if (inv.kind === 'group') {
    if (p.group) leaveGroup(p);
    const g = q.group || (q.group = { id: nextGroup++, members: new Set([q]) });
    if (g.members.size >= GROUP_MAX) return send(p.ws, { t: 'note', text: 'O grupo já está cheio.' });
    g.members.add(p); p.group = g; groupMsg(g);
  } else {
    if (p.duel || q.duel || p.dead || q.dead || p.arena !== OPEN || q.arena !== OPEN) return send(p.ws, { t: 'note', text: 'O duelo não pôde começar.' });
    startDuel(q, p);
  }
}

function giveXp(p, n) {
  if (!players.has(p.id)) return;
  n = Math.round(n * EV.xpMult());                             // bônus de XP dos eventos ativos
  p.xp += n;
  let up = false;
  while (p.xp >= S.xpNeed(p.level, p.base)) { p.xp -= S.xpNeed(p.level, p.base); p.level++; up = true; }      // o custo é o da linha da criatura
  let evo = null;
  if (up) p.qNo.clear();                                       // nível novo: a carta recusada não vale mais
  if (up) {
    const sp = S.resolve(p.base, p.level);
    if (sp !== p.sp) { evo = p.sp; p.sp = sp; markDex(p, sp, 2); if (p.mons[p.base].sh) markShiny(p, sp); }      // a forma rara acompanha a evolução
    p.maxHp = hpMax(p); p.hp = p.maxHp;
  }
  persist(p);
  broadcastA(p.arena, statsMsg(p, { up, evo, gain: n }));
  send(p.ws, { t: 'mons', mons: p.mons });
  if (up) Q.sync(p);                                           // nível novo, missão nova
}

function candidates(src) {                                     // quem pode ser atingido por src (sempre na mesma arena)
  const out = [], t = now(), a = src.arena, fight = rounds[a].phase === 'fight';
  if (src.kind === 'wild') {                                   // selvagem só atinge quem o provocou
    const g = src.aggro;
    if (g && !g.dead && g.arena === a && (g.kind !== 'player' || players.has(g.id))) out.push(g);
    return out;
  }
  const srcIn = src.kind === 'rival' || src.inRound;
  for (const w of wilds[a].values()) {
    if (w.dead) continue;
    if (w.kind === 'rival') { if (fight && srcIn && w !== src) out.push(w); }
    else if (src.kind === 'player') out.push(w);               // selvagens: o jogador pode atacar a qualquer momento
  }
  if (src.kind === 'player' && src.duel && t >= src.duel.startAt) { const q = foeOf(src); if (!q.dead && q.arena === a) out.push(q); }      // duelo valendo
  if (fight && srcIn)                                          // lutadores da rodada só se enfrentam durante a rodada
    for (const q of players.values()) if (q !== src && q.arena === a && !q.dead && q.inRound && t >= q.safeUntil) out.push(q);
  return out;
}
// Alcance vertical dos golpes: quem voa alto, mergulha fundo ou está sob a terra só é atingido por quem chega perto.
const VREACH = { melee: 3.5, area: 4.5, proj: 11 };
const MELEE_AREA = 3.2, PROJ_AREA = 2.5;                       // raio do golpe em área: corpo a corpo (em volta da criatura) e projétil (em volta do impacto)
const vnear = (a, b, r) => Math.abs((a.y || 0) - (b.y || 0)) <= r;
function aim(src, range, minDot, vr) {                         // alvo mais próximo à frente
  const dx = Math.sin(src.f), dz = Math.cos(src.f);
  let best = null, bestD = range;
  for (const e of candidates(src)) {
    const ex = e.x - src.x, ez = e.z - src.z, d = Math.hypot(ex, ez);
    if (d >= bestD || !vnear(src, e, vr)) continue;
    if (d > 1 && (ex * dx + ez * dz) / d < minDot) continue;
    best = e; bestD = d;
  }
  return best;
}
function useMove(src, idx, prefId) {
  const slot = idx === S.BASIC.id ? S.BASIC : S.SLOTS[idx], arena = src.arena, fx = S.moveFxOf(src.sp, idx);      // fx: efeitos do golpe (o básico não tem)
  if (fx && S.fxUse(src, fx, now())) broadcastA(arena, { t: 'fx', id: src.id, fx: ['shield'], ...(cxOf(src) || null) });      // escudo: vale ao usar, acerte ou não
  let pref = null, locked = false;                             // alvo travado pelo jogador: vale se estiver ao alcance, sem exigir estar de frente
  if (prefId) {
    const e = candidates(src).find(c => c.id === prefId);
    locked = !!e;
    const reach = slot.kind === 'melee' ? 2.9 : slot.kind === 'proj' ? slot.range : 0;
    if (e) {
      src.f = Math.atan2(e.x - src.x, e.z - src.z);            // a criatura se alinha com o alvo ao disparar
      if (Math.hypot(e.x - src.x, e.z - src.z) < reach && vnear(src, e, VREACH[slot.kind] || 0)) pref = e;
    }
  }
  // Jogador sem alvo travado: o golpe pega em área — todos os que estiverem ali levam o dano (e os selvagens atingidos revidam).
  const wide = src.kind === 'player' && !locked;
  if (slot.kind === 'melee') {
    broadcastA(arena, wide ? { t: 'atk', src: src.id, m: idx, ar: MELEE_AREA } : { t: 'atk', src: src.id, m: idx });
    if (wide) { for (const e of candidates(src)) if (Math.hypot(e.x - src.x, e.z - src.z) <= MELEE_AREA && vnear(src, e, VREACH.melee)) damage(src, e, slot.power, fx); }
    else {
      const tg = locked ? pref : aim(src, 2.9, 0.3, VREACH.melee);      // com alvo travado, só ele (e só se estiver ao alcance)
      if (tg) damage(src, tg, slot.power, fx);
    }
  } else if (slot.kind === 'area') {
    broadcastA(arena, { t: 'atk', src: src.id, m: idx });
    for (const e of candidates(src)) if (Math.hypot(e.x - src.x, e.z - src.z) <= slot.radius && vnear(src, e, VREACH.area)) damage(src, e, slot.power, fx);
  } else {                                                     // projétil: o dano chega junto com o efeito
    const tg = locked ? pref : aim(src, slot.range, 0.75, VREACH.proj);
    const ar = wide ? Math.max(slot.splash || 0, PROJ_AREA) : 0;
    const d = tg ? Math.hypot(tg.x - src.x, tg.z - src.z) : slot.range;
    const dl = Math.round(Math.max(120, d / slot.speed * 1000));
    const ex = tg ? tg.x : src.x + Math.sin(src.f) * d, ez = tg ? tg.z : src.z + Math.cos(src.f) * d, ey = src.y || 0;
    broadcastA(arena, { t: 'atk', src: src.id, m: idx, tid: tg ? tg.id : null, dl, tx: r2(ex), tz: r2(ez), ...(ar ? { ar } : null) });
    if (ar) setTimeout(() => {                                   // sem alvo travado: explode onde chega e atinge todos em volta
      if (src.arena !== arena || src.dead) return;
      const hit = tg && tg.arena === arena && !tg.dead, ix = hit ? tg.x : ex, iz = hit ? tg.z : ez, at = hit ? tg : { y: ey };
      for (const e of candidates(src)) if (e === tg ? hit : Math.hypot(e.x - ix, e.z - iz) <= ar && vnear(at, e, VREACH.area)) damage(src, e, slot.power, fx);
    }, dl);
    else if (tg) setTimeout(() => {
      if (src.arena !== arena || tg.arena !== arena || tg.dead) return;      // alguém trocou de arena no meio do caminho
      const ix = tg.x, iz = tg.z;
      damage(src, tg, slot.power, fx);
      if (slot.splash) for (const e of candidates(src))
        if (e !== tg && Math.hypot(e.x - ix, e.z - iz) <= slot.splash && vnear(tg, e, VREACH.area)) damage(src, e, slot.power * 0.5, fx);      // a explosão leva o efeito do golpe também
    }, dl);
  }
}
function playerAttack(p, idx, tid) {
  const slot = idx === S.BASIC.id ? S.BASIC : S.SLOTS[idx], t = now(), cm = S.fxMask(p.cond, t);
  if (!slot || p.dead || p.def || p.level < slot.unlock || !S.fxCanAct(cm)) return;      // dormindo, congelado ou atordoado: não age e não gasta
  p.cds ||= [0, 0, 0, 0];
  if (slot === S.BASIC) idx = 4;                               // o básico tem o seu próprio intervalo (posição 4 de p.cds)
  const send9 = slot === S.BASIC ? S.BASIC.id : idx;
  if (t < (p.cds[idx] || 0) || t - p.lastAtk < 300) return;
  if (p.energy < slot.cost) return;
  p.energy -= slot.cost; if (slot.cost) p.lastSpend = t;
  p.cds[idx] = t + slot.cd * 1000 * S.fxCdMul(cm) - 60; p.lastAtk = t;      // paralisado: a recarga é mais longa (FX_PARA_CD)
  p.safeUntil = 0;                                             // atacar encerra a proteção de chegada
  useMove(p, send9, tid);
}

// ---------- laço do servidor (10 Hz) ----------
const DT = 0.1;
const LAVA = { id: 'lava', kind: 'env' }, NOAIR = { id: 'air', kind: 'env' };
let tickN = 0;
setInterval(() => {
  const t = now(), second = ++tickN % 10 === 0;
  tickDuels(t);
  for (let a = 0; a < N_ZONES; a++) {
    const here = inArena(a);
    if (!here.length) { if (rounds[a].phase === 'fight' || rounds[a].endsAt) resetRound(a); continue; }   // arena vazia fica congelada
    const A = S.ARENAS[a];
    if (a < N_ARENAS) tickRound(a, t);
    for (const f of foods[a].values()) if (f.gone && t >= f.respawnAt) { placeFood(a, f); broadcastA(a, { t: 'food', f: pubFood(f) }); }
    if (A.endless && second) {                                 // o que ficou para trás reaparece perto de quem está explorando
      tickLegends(t);
      if (tickN % 200 === 0) for (const p of here) if (!p.dead) persist(p);      // a cada 20 s grava onde cada um está (se o servidor cair, ninguém volta ao início)
      // quem desce para as cavernas leva parte dos selvagens consigo: os mais distantes da superfície viram selvagens de caverna (e o contrário)
      const unders = here.filter(isUnder);
      for (const w of wilds[a].values()) if (w.cave && !w.legend && !w.dead && !w.held && !w.aggro && !unders.some(p => Math.hypot(p.x - w.x, p.z - w.z) < 170)) { placeWild(w); broadcastA(a, { t: 'wspawn', w: pubWild(w) }); }
      for (const p of unders) {
        let n = 0; for (const w of wilds[a].values()) if (w.cave && !w.dead && Math.hypot(p.x - w.x, p.z - w.z) < 130) n++;
        if (n >= 12) continue;
        let far = null, fd = -1;
        for (const w of wilds[a].values()) if (w.kind === 'wild' && !w.cave && !w.legend && !w.held && !w.aggro) { const d = w.dead ? 1e9 : Math.hypot(p.x - w.x, p.z - w.z); if (d > fd) { fd = d; far = w; } }
        if (far) { placeWild(far, p); broadcastA(a, { t: 'wspawn', w: pubWild(far) }); }
      }
      for (const f of foods[a].values()) if (!f.gone && nearestOpen(f.x, f.z) > 170) { placeFood(a, f); broadcastA(a, { t: 'food', f: pubFood(f) }); }
      for (const w of wilds[a].values()) if (w.kind === 'wild' && !w.legend && !w.dead && !w.held && !w.aggro && nearestOpen(w.x, w.z) > 160) { placeWild(w); broadcastA(a, { t: 'wspawn', w: pubWild(w) }); }
    }
    for (const w of wilds[a].values()) {
      if (w.dead) {
        if (w.kind === 'wild' && !w.legend && t >= w.respawnAt) { placeWild(w); broadcastA(a, { t: 'wspawn', w: pubWild(w) }); }
        continue;
      }
      if (w.held) continue;
      const cm = S.fxMask(w.cond, t), ck = S.fxCdMul(cm);
      w.cd -= DT / ck; w.cd2 -= DT / ck; w.cd3 -= DT / ck;      // paralisado: as recargas correm mais devagar (FX_PARA_CD)
      if (second && w.cond && (S.fxTick(w, t, dotBite(w, t)), w.dead)) continue;      // queimadura e envenenamento tiram vida a cada segundo
      if (!S.fxCanAct(cm)) {                                     // dormindo, congelado ou atordoado: não ataca, não persegue, não passeia e não se irrita
        if (w.aggro) w.aggroUntil += DT * 1000;                  // o tempo da perseguição não corre enquanto isso
        wildVertical(w, a, w.aggro && w.aggro.arena === a ? w.aggro : null);
        continue;
      }
      const rival = w.kind === 'rival', hab = rival ? 'land' : S.habitatOf(w.sp);
      let target = null, td = 1e9, slow = 0;
      if (rival) {                                             // rival: caça o lutador mais próximo
        for (const e of candidates(w)) { const d = Math.hypot(e.x - w.x, e.z - w.z); if (d < td) { td = d; target = e; } }
      } else {
        if (!w.aggro && w.fierce && t >= (w.calmUntil || 0)) {                // agressivo: parte para cima do jogador que chegar perto, sem ser provocado
          let bd = FIERCE.range;
          for (const q of players.values()) {
            if (q.arena !== a || q.dead || t < q.safeUntil || Math.abs((q.y || 0) - w.y) > 6 || (a === OPEN && (Math.hypot(q.x - S.SPAWN.x, q.z - S.SPAWN.z) < FIERCE.camp || S.villageMask(q.x, q.z) >= 1))) continue;      // no acampamento, no pátio pavimentado da vila e nos lagos dele, selvagem nenhum ataca; nos Grandes Canais, sim
            const d = Math.hypot(q.x - w.x, q.z - w.z); if (d < bd) { bd = d; provoke(w, q, t); }
          }
        }
        if (w.aggro) {                                         // os outros são pacíficos: só reagem a quem os atacou ou tentou capturar
          const G = GRIT[w.grit ?? 1]; let g = w.aggro;
          if (G.keep && g.kind === 'player' && !players.has(g.id)) for (const q of players.values()) if (q.name === g.name) { g = w.aggro = q; break; }      // o jogador voltou ao jogo: a caçada continua
          const here = g.arena === a && (g.kind !== 'player' || players.has(g.id));
          const d = here ? Math.hypot(g.x - w.x, g.z - w.z) : 1e9;
          if (t < w.aggroUntil && !g.dead && here && d < G.far && Math.hypot(w.x - w.hx, w.z - w.hz) < G.home) { target = g; td = d; if (d > 30 && G.trot) slow = G.trot; }
          else if (!(G.keep && t < w.aggroUntil && !here && (g.kind !== 'player' || !players.has(g.id) || !g.dead))) { w.aggro = null; w.calmUntil = t + FIERCE.calm; }      // desistiu (quem guarda rancor espera o alvo voltar)
        }
      }
      const spe = S.SPECIES[w.sp].spe || 1;                    // espécies velozes andam e perseguem mais rápido
      let gx = w.tx, gz = w.tz, speed = 1.3 * spe;
      if (target) {
        gx = target.x; gz = target.z; speed = td > 1.5 ? (slow || (rival ? 3.9 : 3.4)) * spe : 0;
        w.f = Math.atan2(gx - w.x, gz - w.z);
        const vd = Math.abs((target.y || 0) - w.y);
        if (td < 1.9 && vd > VREACH.melee) { /* alvo fora do alcance vertical: espera ou usa o projétil abaixo */ }
        else if (td < 1.9 && w.cd <= 0) { w.cd = rival ? 1.1 : 1.4; useMove(w, 0); }
        else if (rival && td < 4 && w.level >= S.SLOTS[2].unlock && w.cd3 <= 0) { w.cd3 = 7; useMove(w, 2); }
        if ((td > 3 || vd > VREACH.melee) && td < 14 && w.level >= S.SLOTS[1].unlock && w.cd2 <= 0) { w.cd2 = 4; useMove(w, 1); }
      } else {
        const d = Math.hypot(gx - w.x, gz - w.z);
        if (d < 0.3) {
          speed = 0; w.wait -= DT;
          if (w.wait <= 0) {
            const flier = S.flies(hab), span = flier ? 16 : hab === 'aquatic' ? 9 : 6;
            for (let k = 0; k < 10; k++) {
              const nx = w.hx + rnd(-span, span), nz = w.hz + rnd(-span, span), nh = S.heightA(a, nx, nz);
              if (w.cave) { if (S.caveHead(nx, nz) >= S.SPECIES[w.sp].h + 0.6) { w.tx = nx; w.tz = nz; break; } continue; }
              const ok = hab === 'aquatic' ? nh < A.waterY - S.AQ_DEPTH : hab === 'water' || flier ? true : nh > A.waterY + 0.3 || (a === OPEN && S.lastSheet() === 'ice' && S.SPECIES[w.sp].types.includes('Gelo'));   // criaturas de Gelo passeiam nas pistas
              if (ok && a === OPEN && S.biomeAt(nx, nz) !== w.hb) continue;   // não cruza a divisa do seu bioma
              if (ok) { w.tx = nx; w.tz = nz; break; }
            }
            w.wait = rnd(1.5, 5);
            w.dv = Math.random();                              // nadadores: nova profundidade
            if (flier) { const c = S.ceilOf(a, hab); w.alt = Math.random() < 0.28 ? 0 : hab === 'sky' ? rnd(5, c * 0.45) : rnd(2, c * 0.6); }   // de vez em quando pousa
            if (hab === 'burrow') w.under = Math.random() < 0.65;            // escavadores passam a maior parte do tempo sob a terra
          }
        } else w.f = Math.atan2(gx - w.x, gz - w.z);
      }
      speed *= S.fxSpeedMul(cm);                                 // paralisado: mais lento (FX_PARA_SPEED)
      if (speed > 0) {
        const d = Math.hypot(gx - w.x, gz - w.z) || 1, step = Math.min(d, speed * DT);
        const nx = w.x + (gx - w.x) / d * step, nz = w.z + (gz - w.z) / d * step;
        const wall = a === OPEN && !w.cave && !S.flies(hab) && S.poolWall(w.x, w.z, nx, nz, w.y ?? 0);      // margem de espelho d'água da vila: só se sai pelas prainhas
        if (wall) { if (!target) { w.tx = w.x; w.tz = w.z; } }  // passeando, desiste desse rumo e sorteia outro
        else if (w.cave ? S.caveHead(nx, nz) >= Math.min(S.SPECIES[w.sp].h, 3) * 0.75 + 0.4 : hab !== 'aquatic' || (a === OPEN && S.underBridge(nx, nz, w.y ?? 1e9)) || S.heightA(a, nx, nz) < A.waterY - S.AQ_DEPTH) { w.x = nx; w.z = nz; }      // peixe não sai da água nem para perseguir
      }
      wildVertical(w, a, target);
    }
    for (const p of here) {
      // energia: a defesa ligada consome aos poucos; ela só volta comendo
      if (p.wantDef && !p.defLock && !p.dead && p.energy > 0) {
        p.def = true; p.energy -= 6 * DT;
        if (p.energy <= 0) { p.energy = 0; p.def = false; p.defLock = true; }
      } else p.def = false;
      if (!p.dead && (p.energy < 100 || Q.wantsFood(p))) for (const f of foods[a].values()) {      // come o que estiver ao alcance (em missão de comida, colhe mesmo de energia cheia)
        if (f.gone || Math.hypot(f.x - p.x, f.z - p.z) > 1.7) continue;
        const gain = S.FOOD[f.k].energy;
        p.energy = Math.min(100, p.energy + gain);
        f.gone = true; f.respawnAt = t + 20000;
        broadcastA(a, { t: 'eat', id: f.id, by: p.id, k: f.k, gain });
        Q.onFood(p);
        if (p.energy >= 100 && !Q.wantsFood(p)) break;
      }
      if (p.defLock && p.energy >= 25) p.defLock = false;
      // ar: mergulhar ou ir para baixo da terra gasta o fôlego de quem não é adaptado àquele meio; na superfície ele volta
      const phab = S.habitatOf(p.sp), use = p.dead ? 0 : S.airUse(phab, S.mediumAt(a, p.x, p.y, p.z, S.SPECIES[p.sp].h), p.x, p.z), short = use > 0;
      p.air = short ? Math.max(0, p.air - S.AIR.drain * use * DT) : Math.min(S.AIR.max, p.air + S.AIR.regen * DT);
      if (second && short && p.air <= 0 && t >= p.safeUntil) {
        const dmg = Math.ceil(p.maxHp * S.AIR.hurt);
        p.hp = Math.max(0, p.hp - dmg); p.lastHurt = t;
        broadcastA(a, { t: 'hit', src: 'air', tgt: p.id, dmg, hp: p.hp, eff: 1, am: 1, blk: false });
        if (p.hp <= 0) { kill(p, NOAIR); continue; }
      }
      if (second) {                                            // 1x por segundo
        p.st.playS++; p.st.use[p.base] = (p.st.use[p.base] || 0) + 1;       // tempo de jogo e tempo em campo de cada criatura
        Q.tick(p);
        if (tickN % (SAVE_EVERY * 10) === 0) persist(p);
        // lava queima quem pisa nela (criaturas de Fogo são imunes)
        const pg = S.heightA(a, p.x, p.z), crust = a === OPEN && S.lastSheet() === 'lava' && p.y < pg + 0.5 && p.y > pg - 0.6;   // crosta de lava do Mundo Aberto
        if ((A.lava || crust) && !p.dead && t >= p.safeUntil && !S.SPECIES[p.sp].types.includes('Fogo') && phab !== 'aquatic'
            && (crust || (pg < A.waterY - 0.05 && p.y < A.waterY + 0.4))) {
          const dmg = Math.ceil(p.maxHp * 0.08);
          p.hp = Math.max(0, p.hp - dmg); p.lastHurt = t;
          broadcastA(a, { t: 'hit', src: 'lava', tgt: p.id, dmg, hp: p.hp, eff: 1, am: 1, blk: false });
          if (p.hp <= 0) kill(p, LAVA);
        }
        if (p.cond && !p.dead) { S.fxTick(p, t, dotBite(p, t)); if (p.dead) continue; }      // queimadura e envenenamento: o abate é de quem aplicou
      }
      if (!p.dead && p.hp < p.maxHp && t - (p.lastHurt || 0) > 5000 && t - (p.lastRegen || 0) > 1000) {   // regeneração fora de combate
        p.lastRegen = t; p.hp = Math.min(p.maxHp, p.hp + Math.ceil(p.maxHp * 0.04));
        broadcastA(a, { t: 'hp', id: p.id, hp: p.hp });
      }
    }
    sendState(a, here, t);
  }
}, DT * 1000);

// Estado da arena (posições), 10 vezes por segundo. Cada jogador recebe só o que mudou desde a última vez que recebeu: criatura
// parada não é reenviada. O ritmo de cada selvagem depende da distância até o jogador: a menos de STATE.near metros, ou em
// combate (perseguindo alguém, rival de arena), todo tick; até STATE.mid metros, a cada STATE.midN ticks; além disso (mais longe
// do que as criaturas aparecem na tela), a cada STATE.farN ticks. A cada STATE.key ticks o jogador recebe tudo de novo, o que
// conserta qualquer mensagem perdida. O navegador só aproxima cada criatura do último ponto recebido, então o protocolo não mudou
// para ele; se não há nada novo, nenhuma mensagem é enviada.
const STATE = { near: 60, mid: 140, midN: 3, farN: 10, key: 100 };
let stateSeq = 0;
function sendState(a, here, t) {
  const ws = [];
  for (const w of wilds[a].values()) {
    if (w.dead) continue;
    let s = JSON.stringify([w.id, r2(w.x), r2(w.z), r2(w.f), r2(w.y)]);
    const cx = w.cond && S.fxMask(w.cond, t);
    if (cx) s = s.slice(0, -1) + ',' + cx + ']';               // com alguma condição de combate, ela vai como último campo (sem nenhuma, nada muda)
    if (s !== w.pubS) { w.pubS = s; w.pubN = ++stateSeq; }
    ws.push(w);
  }
  for (const p of here) {
    let s = JSON.stringify([p.id, r2(p.x), r2(p.z), r2(p.y), p.f, p.def ? 1 : 0, t < p.safeUntil ? 1 : 0, Math.round(p.energy), Math.round(p.air)]);
    const cx = p.cond && S.fxMask(p.cond, t);
    if (cx) s = s.slice(0, -1) + ',' + cx + ']';
    if (s !== p.pubS) { p.pubS = s; p.pubN = ++stateSeq; }
  }
  for (const p of here) {
    if (p.ws.readyState !== 1) continue;
    const n = p.stN = (p.stN || 0) + 1;
    if (p.stA !== a || n % STATE.key === 0 || !p.stSeen) { p.stA = a; p.stSeen = new Map(); }
    const seen = p.stSeen, ps = [], out = [];
    for (const q of here) if (seen.get(q.id) !== q.pubN) { seen.set(q.id, q.pubN); ps.push(q.pubS); }
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      if (seen.get(w.id) === w.pubN) continue;
      if (!w.aggro && w.kind !== 'rival') {                    // os selvagens de cada faixa se revezam entre os ticks (i), para as mensagens terem tamanho parecido
        const d = Math.hypot(w.x - p.x, w.z - p.z), every = d < STATE.near ? 1 : d < STATE.mid ? STATE.midN : STATE.farN;
        if (every > 1 && (n + i) % every) continue;
      }
      seen.set(w.id, w.pubN); out.push(w.pubS);
    }
    if (ps.length || out.length) p.ws.send(`{"t":"state","p":[${ps.join(',')}],"w":[${out.join(',')}]}`);
  }
}

// ---------- conexões ----------
const wss = new WebSocketServer({ server, maxPayload: 4096 });
const num = v => typeof v === 'number' && Number.isFinite(v);
wss.on('connection', ws => {
  let p = null, acc = null, uid = null, pendingAvatar = 0;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'login' && !p) {                               // identifica a conta e devolve o perfil para a tela inicial
      if (AUTH) {                                              // conta de verdade: o nome vem do cadastro, não do que o navegador disser
        if (ws.authBusy) return; ws.authBusy = true;
        authUser(m.token).then(async u => {
          ws.authBusy = false;
          if (!u) return send(ws, { t: 'authfail', text: 'Sessão expirada. Entre de novo.' });
          // A conta é do usuário logado (id do Supabase), não do nome: trocar o nome de treinador leva o progresso junto.
          const nick = clean((u.user_metadata && u.user_metadata.nick) || String(u.email || '').split('@')[0]), old = saved[nick];
          const taken = () => send(ws, { t: 'authfail', nick: 1, text: `O nome "${nick}" já pertence a outro treinador. Escolha outro nome.` });
          if (DB) {
            let ok; try { ok = await loadAccount(u, nick); } catch (e) { console.error(e.message); return send(ws, { t: 'authfail', text: 'Não consegui ler seus dados agora. Tente de novo em instantes.' }); }
            if (!ok) return taken();
          } else {
            const cur = Object.keys(saved).find(k => saved[k].uid === u.id);
            if (old && old.uid !== u.id) return taken();
            if (cur && cur !== nick) { saved[nick] = saved[cur]; delete saved[cur]; save(); }
          }
          for (const q of players.values()) if (q.name === nick) { send(q.ws, { t: 'note', text: 'Sua conta entrou em outro lugar.' }); q.ws.close(); }      // a entrada nova vale; a antiga cai (cobre também recarregar a página)
          acc = nick; uid = u.id;
          send(ws, { t: 'profile', p: profileOf(acc, null) });
        });
        return;
      }
      acc = clean(m.name);
      return send(ws, { t: 'profile', p: profileOf(acc, null) });
    }
    if (m.t === 'avatar' && acc) {
      const i = (m.i | 0) & 7;
      if (p) { p.avatar = i; persist(p); } else if (saved[acc]) { saved[acc].avatar = i; save(); } else pendingAvatar = i;
      return;
    }
    if (m.t === 'join' && !p) {
      if (AUTH && !acc) return send(ws, { t: 'authfail', text: 'Entre na sua conta para jogar.' });
      const name = acc || clean(m.name);
      const old = saved[name], mons = loadMons(name), owned = Object.keys(mons);
      let base = S.FIRST.includes(m.base) ? m.base : S.FIRST[0];      // conta nova só começa com uma das cinco do carrossel
      if (owned.length) base = mons[old.base] ? old.base : mons[m.base] ? m.base : owned[0];   // quem já tem acervo volta com a criatura que estava usando (e não ganha outra inicial)
      const mon = mons[base] ??= { level: 1, xp: 0 };
      const level = mon.level, sp = S.resolve(base, level);
      const battleArena = old && Number.isInteger(old.arena) ? Math.min(N_ARENAS - 1, Math.max(0, old.arena)) : 0;
      const arena = m.mode === 'battle' ? battleArena : OPEN;  // o modo escolhido no menu decide onde o jogador entra
      const lives = old && old.lives >= 1 && old.lives <= S.MAX_LIVES ? old.lives : S.MAX_LIVES;
      p = { id: 'p' + nextId++, kind: 'player', ws, name, base, sp, level, xp: mon.xp, mons, dex: loadDex(name, mons), dexSh: loadDexSh(name), arena, battleArena, lives,
            x: S.SPAWN.x + rnd(-2, 2), z: S.SPAWN.z + rnd(-2, 2), y: 0, f: Math.PI, def: false, dead: false, lastAtk: 0, safeUntil: now() + 4000, energy: 100, inRound: false, wantDef: false, air: S.AIR.max, titles: (old && old.titles) | 0,
            st: Object.assign(newStats(), old && old.st), avatar: old ? old.avatar | 0 : pendingAvatar, created: (old && old.created) || now() };
      p.bx = mon.bx | 0; p.uid = uid || (old && old.uid) || null; p.coins = Math.max(0, (old && old.coins) | 0); p.items = cleanItems(old && old.items); if (TEST_MODE) p.items[S.TEST_POT] = 9; else delete p.items[S.TEST_POT];      // poção de teste: só na máquina de desenvolvimento
      if (!old || !old.cap0) p.items[S.CAP_ITEM] = Math.min(S.ITEM_MAX, (p.items[S.CAP_ITEM] | 0) + S.CAP_START);      // os primeiros cristais de captura, uma vez por conta
      p.heat = cleanHeat(old && old.heat); p.bar = cleanBar(old && old.bar); p.buffs = loadBuffs(old && old.buffs); p.buffsOff = loadBuffsOff(old && old.buffsOff, p.buffs); p.buffId = loadBuffId(old && old.buffId); p.q = Q.load(old && old.q); p.qNo = new Set();
      // Bancada de Vendas: quem já passou do nível da missão que a entrega (3) antes de ela existir ganha a sua uma vez, ao entrar.
      p.kit = !!(old && old.kit); if (!p.kit && level > 3) { p.kit = true; if (!stalls.has(name)) p.items[STALL.item] = (p.items[STALL.item] | 0) + 1; }
      // Potes de começo: um pote pequeno de Poção de Vida e outro de Poção de Energia, uma vez por conta (também para as contas de antes disto).
      if (!old || !old.pot0) for (const id of ['pocao-vida', 'pocao-energia']) { p.items[id] = Math.min(S.ITEM_MAX, (p.items[id] | 0) + S.POT_START); toBar(p, id); }
      // Eventos: o presente de cada evento ativo entra no Baú uma vez por conta.
      p.ev = EV.load(old && old.ev); const evGot = EV.claim(p.ev);
      for (const [id, n] of evGot.flatMap(e => e.gifts)) { p.items[id] = Math.min(S.ITEM_MAX, (p.items[id] | 0) + n); toBar(p, id); }
      { const st = stalls.get(name); if (st && st.till > 0) { const got = st.till; st.till = 0; p.coins += got; setTimeout(() => send(ws, { t: 'note', text: `Sua lojinha vendeu enquanto você estava fora: +${got} moedas na carteira.` }), 3000); } }      // o caixa da loja entra na carteira
      p.sale = null; p.saleAt = old && Number.isFinite(old.saleAt) ? old.saleAt : 0; if (old && old.sale) saleRestore(p, old.sale);      // anúncio que ficou aberto numa queda do servidor: o bem volta ao dono
      spawnAt(p, arena);
      p.openPos = old && old.pos && num(old.pos.x) && num(old.pos.z) ? old.pos : null;
      if (arena === OPEN) restorePos(p);                       // volta ao mesmo lugar em que saiu
      p.maxHp = hpMax(p); p.hp = p.maxHp;
      persist(p);
      players.set(p.id, p);
      send(ws, { t: 'welcome', id: p.id, you: pubPlayer(p), events: EV.pub().map(e => ({ ...e, got: evGot.some(g => g.id === e.id) })), xp: p.xp, need: S.xpNeed(level, p.base), mons: p.mons, base: p.base, dex: p.dex, dexSh: p.dexSh, arena, lives, coins: p.coins, items: p.items, bar: p.bar, buffs: buffsLeft(p), buffsOff: p.buffsOff, buffId: p.buffId, stalls: [...stalls.values()].map(pubStall), battle: battleArena, market: { sales: [...market.values()].map(pubSale), log: marketLog, wait: marketWait(p), fee: TRADE.fee },
                 players: inArena(arena).map(pubPlayer), wilds: [...wilds[arena].values()].map(pubWild), foods: foodList(arena), ...openExtras(arena) });
      broadcastA(arena, { t: 'pjoin', p: pubPlayer(p) }, p);
      sendRound(p);
      Q.sync(p);                                               // a carta da missão do nível (ou a missão em andamento)
      console.log(`+ ${name} entrou (${players.size} online)`);
      return;
    }
    if (!p) return;
    if (m.t === 'profile') return send(ws, { t: 'profile', p: profileOf(p.name, p) });
    if (m.t === 'pos') {
      if (p.dead || !num(m.x) || !num(m.z) || !num(m.y) || !num(m.f)) return;
      const L = S.ARENAS[p.arena].endless ? 1e7 : S.limitOf(p.arena), d = Math.hypot(m.x, m.z), k = d > L ? L / d : 1;
      // dormindo, congelado ou atordoado não anda: o cliente manda a posição, mas o servidor só a aceita enquanto vale o empurrão de um golpe
      if (now() < (p.pushUntil || 0) || S.fxCanAct(S.fxMask(p.cond, now()))) { p.x = m.x * k; p.z = m.z * k; }
      p.y = Math.max(-90, Math.min(160, m.y)); p.f = m.f; p.wantDef = !!m.d;
    } else if (m.t === 'dig') {                               // um escavador abriu mais um trecho de túnel: fica para sempre
      const t = now();
      if (p.arena !== OPEN || p.dead || S.habitatOf(p.sp) !== 'burrow' || !num(m.x) || !num(m.y) || !num(m.z)) return;
      if (Math.hypot(m.x - p.x, m.z - p.z) > 8 || Math.abs(m.y - p.y) > 8 || m.y > S.heightA(OPEN, m.x, m.z) - 1.5 || m.y < -90 || S.villageSolid(m.x, m.z)) return;      // sob o pátio pavimentado da vila não se cava
      if (t - (p.lastDig || 0) < 60) return; p.lastDig = t;
      const n = [r1(m.x), r1(m.y), r1(m.z)], key = Math.round(n[0]) + ',' + Math.round(n[1]) + ',' + Math.round(n[2]);
      if (tunHash.has(key)) return;
      tunHash.add(key); tunnels.push(n); if (DB) tunQueue.push(n);
      if (tunnels.length > TUN_MAX) for (const o of tunnels.splice(0, 1000)) tunHash.delete(Math.round(o[0]) + ',' + Math.round(o[1]) + ',' + Math.round(o[2]));
      saveTunnels();
      broadcastA(OPEN, { t: 'tun', n: [n] }, p);
    } else if (m.t === 'attack') {
      playerAttack(p, m.m | 0, typeof m.tid === 'string' ? m.tid : null);
    } else if (m.t === 'mpost') { marketPost(p, m);
    } else if (m.t === 'mcancel') { marketCancel(p);
    } else if (m.t === 'mbuy') { marketBuy(p, m);
    } else if (m.t === 'stplace') { stallPlace(p);
    } else if (m.t === 'stadd') { stallAdd(p, m);
    } else if (m.t === 'stdel') { stallDel(p, m);
    } else if (m.t === 'stclose') { stallClose(p);
    } else if (m.t === 'stbuy') { stallBuy(p, m);
    } else if (m.t === 'stview') { const s = stalls.get(String(m.owner)); if (s) stallSend(p, s, true); else send(ws, { t: 'note', text: 'Essa loja não está mais aberta.' });
    } else if (m.t === 'tset') { tradeSet(p, m);
    } else if (m.t === 'tok') { tradeOk(p, m);
    } else if (m.t === 'tcancel') { if (p.trade) endTrade(p.trade, `${p.name} cancelou a negociação.`);
    } else if (m.t === 'invite') { invite(p, m);
    } else if (m.t === 'answer') { answer(p, m);
    } else if (m.t === 'gleave') { leaveGroup(p);
    } else if (m.t === 'dquit') { if (p.duel) endDuel(p.duel, foeOf(p), 'quit');
    } else if (m.t === 'mode') {                               // alterna entre Explorar (Mundo Aberto) e Batalhar (arena)
      const t = now();
      if (p.dead || t - (p.lastMode || 0) < 2500) return;
      if (p.inRound && m.to !== 'battle') return send(ws, { t: 'note', text: 'Termine a rodada antes de sair da arena.' });
      p.lastMode = t;
      const to = m.to === 'battle' ? battleOf(p) : OPEN;
      if (to !== p.arena) moveToArena(p, to, to === OPEN ? 'explore' : 'battle');
    } else if (m.t === 'portal') {                            // aceitou pagar a viagem: o portal acende e, um instante depois, leva o jogador ao outro mapa
      const t = now(), P = S.PORTALS().find(o => o.id === m.id), note = text => send(ws, { t: 'note', text });
      if (!P || p.arena !== OPEN || p.dead || p.portal || t - (p.lastPortal || 0) < 3000 || !num(p.x) || !num(p.z)) return;
      if (Math.hypot(p.x - P.x, p.z - P.z) > S.PORTAL_NEAR + 4 || Math.abs((p.y || 0) - P.y) > 12) return note('Chegue mais perto do portal.');
      if (p.duel || p.trade) return note('Termine o duelo ou a negociação antes de atravessar o portal.');
      if (S.habitatOf(p.sp) === 'aquatic') return note(S.SPECIES[p.sp].name + ' não sai da água: troque de criatura para atravessar o portal.');
      if ((p.coins | 0) < S.PORTAL_COST) return note(`Faltam moedas: a viagem custa ${S.PORTAL_COST} e você tem ${p.coins | 0}.`);
      p.lastPortal = t; p.coins -= S.PORTAL_COST; p.portal = P.id; persist(p);
      send(ws, { t: 'portalopen', id: P.id, coins: p.coins }); broadcastA(OPEN, { t: 'portalopen', id: P.id }, p);
      setTimeout(() => {
        p.portal = null;
        if (players.get(p.id) !== p) return;                  // saiu do jogo enquanto o portal abria: a viagem fica paga e não acontece
        if (p.arena !== OPEN || p.dead || p.duel || p.trade || S.habitatOf(p.sp) === 'aquatic') { p.coins += S.PORTAL_COST; persist(p); send(ws, { t: 'portalopen', id: '', coins: p.coins }); return note('A viagem não aconteceu: as moedas voltaram.'); }
        const hp = p.hp, x = P.ax + rnd(-1, 1), z = P.az + rnd(-1, 1);
        moveToArena(p, OPEN, 'portal', { x, z, y: S.groundYA(OPEN, x, z) });
        p.hp = Math.min(p.maxHp, hp); p.openPos = { x: r1(p.x), z: r1(p.z), y: r1(p.y || 0), f: r2(p.f || 0) }; persist(p);
        broadcastA(OPEN, { t: 'prespawn', id: p.id, x: p.x, z: p.z, hp: p.hp, keep: 1 }, p);
        note('Você chegou a ' + P.name + '.');
      }, 1500);
    } else if (m.t === 'capthrow') {                          // lançou um cristal de captura: gasta 1 do Baú, acerte ou não
      const t = now(); if (p.dead || t - (p.lastCap || 0) < 1000) return;
      if (!(p.items[S.CAP_ITEM] >= 1)) return send(ws, { t: 'capused', ok: false, items: p.items });
      p.lastCap = t; p.capUntil = t + 6000;
      if (--p.items[S.CAP_ITEM] <= 0) delete p.items[S.CAP_ITEM];
      persist(p); send(ws, { t: 'capused', ok: true, items: p.items });
    } else if (m.t === 'seen') { seenSpecies(p, m);
    } else if (m.t === 'capture') {                           // o cristal lançado (e já pago em capthrow) acertou um selvagem
      const arena = p.arena, w = wilds[arena].get(m.id), t = now();
      if (!w || w.kind !== 'wild' || w.dead || w.held || p.dead || !(p.capUntil > t)) return;
      if (Math.hypot(w.x - p.x, w.z - p.z) > 28) return;
      p.capUntil = 0; w.held = true;
      const chance = S.catchChance(w.hp, w.maxHp, w.level, w.legend, p.level, S.fxCatchMul(S.fxMask(w.cond, t)));      // dormindo ou congelado vale o dobro, paralisado 30% a mais
      broadcastA(arena, { t: 'capstart', tgt: w.id, by: p.id });
      setTimeout(() => {
        w.held = false;
        if (w.dead) return;
        const ok = Math.random() < chance;
        broadcastA(arena, { t: 'capend', tgt: w.id, by: p.id, ok, sp: w.sp, level: w.level });
        if (!ok) { provoke(w, p); return; }     // escapou: revida contra quem tentou
        w.dead = true; w.respawnAt = now() + 8000;
        if (w.legend) broadcastA(arena, { t: 'note', text: `${p.name} capturou um lendário!` });
        if (!players.has(p.id)) return;
        p.st.captures++;
        markDex(p, w.sp, 2);
        // A criatura entra no acervo pela forma capturada, no nível em que estava. Repetida, fica a de nível maior (S.stays); a que está
        // em campo nunca é trocada; a forma rara nunca sai por uma comum. As joias da que sai ficam com a que entra.
        const have = p.mons[w.sp], isNew = !have, next = S.carried({ level: w.level, xp: 0, sh: w.shiny, gems: have && have.gems });
        const swap = S.stays(have, next) === next && w.sp !== p.base;
        const xp = Math.round((8 + 4 * w.level) * S.SPECIES[w.sp].xpk);
        if (w.shiny && have && !have.sh) { openDup(p, w); giveXp(p, xp); Q.onCapture(p, w); return; }      // rara de espécie que ele já tem na forma comum: ele escolhe (carta da repetida)
        if (swap) p.mons[w.sp] = next;
        if (w.shiny) rareGot(p, w.sp, w.level);
        persist(p);
        send(p.ws, { t: 'mons', mons: p.mons, got: w.sp, isNew, better: !isNew && swap, rare: !!(have && have.sh && !swap) });
        giveXp(p, xp);
        Q.onCapture(p, w);
      }, 1600);
    } else if (m.t === 'dup') { answerDup(p, m);                      // resposta da carta da repetida: swap true ou false (o bloco fecha na linha seguinte, como os outros)
    } else if (m.t === 'return') { if (p.fall && p.dead) finishFall(p, !!m.here);      // escolha depois de ser derrotado no Mundo Aberto
    } else if (m.t === 'qaccept') { Q.accept(p, m);
    } else if (m.t === 'qdecline') { Q.decline(p);
    } else if (m.t === 'qabandon') { Q.abandon(p);
    } else if (m.t === 'qreopen') { Q.reopen(p);
    } else if (m.t === 'refine') { refine(p, m);
    } else if (m.t === 'buy') { buyPotion(p, m);
    } else if (m.t === 'bar') { setBar(p, m);
    } else if (m.t === 'use') { usePotion(p, m);
    } else if (m.t === 'gem') {                               // encaixa a joia m.id (do Baú) no slot m.slot da criatura em uso; sem id, devolve ao Baú a que estava lá
      const slot = m.slot | 0, id = m.id == null ? null : String(m.id), mon = p.mons[p.base];
      if (!Number.isInteger(m.slot) || slot < 0 || slot >= S.GEM_SLOTS || p.dead || !mon) return;
      if (p.duel) return send(ws, { t: 'note', text: 'Não dá para trocar de joia no meio do duelo.' });
      const gems = S.cleanGems(mon.gems), old = gems[slot];
      if (id === old) return;
      if (id) {
        if (old && !(p.items[id] > 0)) return;
        if (!S.isItem(id) || !(p.items[id] > 0) || !S.gemFits(slot, id)) return;      // cada joia só entra no lugar dela no octógono
        if (!S.canUse(id, p.sp)) return send(ws, { t: 'note', text: `Só criaturas do tipo ${S.itemOf(id).type} usam ${S.itemOf(id).name}.` });
        if (--p.items[id] <= 0) delete p.items[id];
      }
      if (old) p.items[old] = Math.min(S.ITEM_MAX, (p.items[old] | 0) + 1);
      gems[slot] = id;
      if (gems.some(Boolean)) mon.gems = gems; else delete mon.gems;
      const ratio = p.hp / p.maxHp;                            // a vida máxima muda com a joia; a proporção de vida fica
      p.maxHp = hpMax(p); p.hp = Math.max(1, Math.min(p.maxHp, Math.round(p.maxHp * ratio)));
      persist(p);
      broadcastA(p.arena, statsMsg(p));
      send(ws, { t: 'gems', mons: p.mons, items: p.items, slot, id });
    } else if (m.t === 'species') {
      if (!p.mons[m.id] || p.dead || m.id === p.base) return;  // só criaturas do acervo
      if (p.duel) return send(ws, { t: 'note', text: 'Não dá para trocar de criatura no meio do duelo.' });
      const ratio = p.hp / p.maxHp;
      persist(p);                                              // guarda o progresso da criatura que sai
      const mon = p.mons[m.id];                                // e carrega o da que entra
      p.base = m.id; p.level = mon.level; p.xp = mon.xp; p.bx = mon.bx | 0; p.cds = [0, 0, 0, 0]; S.fxClear(p);      // as condições são da criatura: trocar de criatura as deixa para trás
      p.sp = S.resolve(p.base, p.level);
      p.maxHp = hpMax(p); p.hp = Math.max(1, Math.round(p.maxHp * ratio));
      persist(p);
      broadcastA(p.arena, statsMsg(p, { swap: true, sh: inUseRare(p) ? 1 : 0 }));
      toWaterIfNeeded(p);
      send(ws, { t: 'mons', mons: p.mons });
      Q.sync(p);                                               // outra criatura, outro nível: a carta pode mudar
    }
  });
  ws.on('close', () => {
    if (!p) return;
    if (p.duel) endDuel(p.duel, foeOf(p), 'left');
    leaveGroup(p);
    players.delete(p.id);
    if (p.sale) marketCancel(p, `${p.name} saiu do jogo: o anúncio de ${saleName(p.sale)} foi retirado`);      // o bem anunciado volta ao dono
    persist(p);                                               // grava onde e com quem o jogador saiu
    if (p.trade) endTrade(p.trade, `${p.name} saiu: negociação cancelada.`);
    broadcastA(p.arena, { t: 'pleave', id: p.id });
    checkRound(p.arena);
    console.log(`- ${p.name} saiu (${players.size} online)`);
  });
  ws.on('error', () => {});
});

server.listen(PORT, () => {
  console.log(`Feralis rodando em http://localhost:${PORT}` + ` · contas: ${AUTH ? 'Supabase' : 'só nome'} · dados: ${DB ? 'Postgres' : 'arquivo'} · modelos: ${ASSETS_BASE ? 'Storage' : 'disco'}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`Na rede local:      http://${i.address}:${PORT}`);
});
