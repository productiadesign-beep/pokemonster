// Gera as miniaturas dos cartões do Bestiário (assets/thumbs/<id>.webp) desenhando cada modelo 3D num navegador sem janela.
// Uso: node tools/build-thumbs.js [--all] [id ...]      (sem --all, só faz as que faltam; com ids, refaz só esses)
// Precisa dos modelos em disco (assets/ e assets/imported/) e do Edge ou Chrome; o caminho pode vir em BROWSER.
const { spawn } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'assets', 'thumbs'), PORT = 3177, DBG = 9377;
const WebSocket = require(path.join(ROOT, 'node_modules', 'ws'));
global.window = global; for (const f of ['library.imported.js', 'library.js', 'evolutions.js']) require(path.join(ROOT, f));
const S = require(path.join(ROOT, 'shared.js'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = process.env.BROWSER || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
(async () => {
  if (!browser) throw new Error('navegador não encontrado: informe o caminho em BROWSER');
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2).filter(a => !a.startsWith('--'));      // ids passados na linha de comando: refaz só esses
  const todo = only.length ? only.filter(id => S.SPECIES[id]) : Object.keys(S.SPECIES).filter(id => process.argv.includes('--all') || !fs.existsSync(path.join(OUT, id + '.webp')));
  console.log(`${todo.length} miniaturas a gerar de ${Object.keys(S.SPECIES).length}`);
  if (!todo.length) return;
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'feralis-thumbs-'));
  const srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), AUTH_REQUIRED: '0', SUPABASE_SECRET_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '' }, stdio: 'ignore' });
  const br = spawn(browser, ['--headless=new', '--user-data-dir=' + prof, '--enable-unsafe-swiftshader', '--window-size=800,600', '--remote-debugging-port=' + DBG, 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { srv.kill(); } catch { /* já tinha saído */ } try { br.kill(); } catch { /* já tinha saído */ } };
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://localhost:${PORT}/`)).ok) break; } catch { /* o servidor ainda não responde: tenta de novo */ } await sleep(500); }
    let tabs; for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json(); if (tabs.some(t => t.type === 'page')) break; } catch { /* o navegador ainda não abriu a porta de depuração */ } await sleep(500); }
    const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.on('open', r));
    let n = 0; const pend = new Map();
    ws.on('message', d => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result || m.error); pend.delete(m.id); } });
    const send = (method, params = {}) => new Promise(r => { pend.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
    await send('Page.enable'); await send('Page.navigate', { url: `http://localhost:${PORT}/?debug&tier=low` });
    for (let i = 0; i < 60 && !(await ev('!!window.feralisDebug')); i++) await sleep(500);
    await sleep(4000);
    let done = 0, bad = [];
    for (const id of todo) {
      const url = await ev(`window.feralisDebug.thumb(${JSON.stringify(id)}, 192)`);
      if (typeof url === 'string' && url.startsWith('data:image/webp;base64,')) fs.writeFileSync(path.join(OUT, id + '.webp'), Buffer.from(url.slice(23), 'base64')); else bad.push(id);
      if (++done % 25 === 0) { await ev('window.feralisDebug.release()'); console.log(`${done} / ${todo.length}`); }
    }
    console.log(`pronto: ${done - bad.length} geradas${bad.length ? `, ${bad.length} falharam: ${bad.join(', ')}` : ''}`);
    await send('Browser.close').catch(() => {});
  } finally { stop(); await sleep(500); try { fs.rmSync(prof, { recursive: true, force: true }); } catch { /* perfil temporário: fica para o sistema apagar */ } }
})().catch(e => { console.error(e.message); process.exit(1); });
