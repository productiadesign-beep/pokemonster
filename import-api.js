// API da tela de importação (importar.html). Só atende a própria máquina: o servidor do jogo fica visível na
// rede local, e gravar arquivos no projeto não pode ficar aberto para outros computadores nem para outros sites.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const CLI = path.join(__dirname, 'tools', 'import-models.js');
const OUT = path.join(__dirname, 'library.imported.js');
const MAX_UPLOAD = 8 * 1024 ** 3;
const uploads = new Map();                                   // token -> { dir, file }

const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
function sameOrigin(req) {                                   // bloqueia chamadas disparadas por outros sites abertos no navegador
  const host = (req.headers.host || '').split(':')[0];
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return false;
  if (req.method === 'GET') return true;
  const o = req.headers.origin;
  return req.headers['x-feralis-import'] === '1' && (!o || o === 'http://' + req.headers.host);
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const cli = args => new Promise(resolve => execFile(process.execPath, [CLI, ...args, '--json'], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
  try { resolve(JSON.parse(stdout.trim().split('\n').pop())); } catch { resolve({ error: err ? err.message : 'resposta inválida do importador' }); }
}));
const readJson = req => new Promise((resolve, reject) => {
  let s = ''; req.on('data', c => { s += c; if (s.length > 2e7) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (e) { reject(e); } }); req.on('error', reject);
});
let cache = { m: -1, list: [] };                               // a biblioteca pode ter milhares de registros: só relê quando o arquivo muda
function loadImported() {
  let m; try { m = fs.statSync(OUT).mtimeMs; } catch { return []; }      // sem o arquivo importado, não há lista
  if (m !== cache.m) { delete require.cache[require.resolve(OUT)]; try { cache = { m, list: require(OUT) }; } catch { cache = { m, list: [] }; } }
  return cache.list;
}
function drop(token) { const u = uploads.get(token); if (u) { fs.rmSync(u.dir, { recursive: true, force: true }); uploads.delete(token); } }

module.exports = function createImportApi(S) {
  return async function handle(req, res, p, query) {
    if (!isLocal(req) || !sameOrigin(req)) return send(res, 403, { error: 'A importação só pode ser usada na própria máquina do servidor, em http://localhost.' });
    try {
      if (p === '/api/import/list' && req.method === 'GET') {        // paginada: ?page=&size=&q=busca&id=(abre a página que contém o id)
        const all = loadImported(), meta = { types: Object.keys(S.MOVES), arenas: S.ARENAS.slice(0, S.BATTLE).map(a => a.name) };
        if (!query.has('page')) return send(res, 200, { imported: all, ...meta });
        const q = (query.get('q') || '').trim().toLowerCase();
        const hit = q ? all.filter(r => `${r.id} ${r.name} ${r.types[0]} ${r.importedFrom || ''}`.toLowerCase().includes(q)) : all;
        const size = Math.min(100, Math.max(1, Number(query.get('size')) || 8)), pages = Math.max(1, Math.ceil(hit.length / size));
        let page = Number(query.get('page')) || 1; const id = query.get('id');
        if (id) { const i = hit.findIndex(r => r.id === id); if (i >= 0) page = Math.floor(i / size) + 1; }
        page = Math.min(pages, Math.max(1, Math.floor(page)));
        return send(res, 200, { total: all.length, matched: hit.length, page, pages, size, imported: hit.slice((page - 1) * size, page * size), ...meta });
      }

      if (p === '/api/import/scan' && req.method === 'POST') {         // corpo = o arquivo enviado (zip, glb ou gltf)
        const name = path.basename(String(query.get('name') || 'envio.zip')).replace(/[^\w. ()-]/g, '_');
        if (!/\.(zip|glb|gltf)$/i.test(name)) return send(res, 400, { error: 'Envie um arquivo .zip, .glb ou .gltf.' });
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feralis-import-')), file = path.join(dir, name);
        const ok = await new Promise(resolve => {
          let n = 0; const w = fs.createWriteStream(file);
          req.on('data', c => { n += c.length; if (n > MAX_UPLOAD) { req.destroy(); w.destroy(); resolve(false); } });
          req.pipe(w); w.on('finish', () => resolve(true)); w.on('error', () => resolve(false)); req.on('error', () => resolve(false));
        });
        if (!ok) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: 'Falha ao receber o arquivo.' }); }
        const r = await cli([file, '--list']);
        if (r.error) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, r); }
        const token = crypto.randomBytes(12).toString('hex');
        uploads.set(token, { dir, file });
        setTimeout(() => drop(token), 60 * 60 * 1000).unref();
        return send(res, 200, { token, name, ...r });
      }

      if (p === '/api/import/sheet' && req.method === 'GET') {       // planilha com os dados de todos os importados
        const tmp = path.join(os.tmpdir(), 'feralis-planilha-' + crypto.randomBytes(6).toString('hex') + '.csv');
        const r = await cli(['--export-sheet', tmp]);
        if (r.error) return send(res, 400, r);
        const csv = fs.readFileSync(tmp); fs.rmSync(tmp, { force: true });
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="feralis-personagens.csv"', 'Cache-Control': 'no-store' });
        return res.end(csv);
      }
      if (req.method !== 'POST') return send(res, 404, { error: 'não encontrado' });
      const body = await readJson(req);

      if (p === '/api/import/run') {
        const u = uploads.get(body.token);
        if (!u) return send(res, 400, { error: 'Envio expirado. Envie o arquivo de novo.' });
        const args = [u.file, '--license', String(body.license || ''), '--source-url', String(body.sourceUrl || ''), '--author', String(body.author || 'não informado'),
          '--type', String(body.type || 'Planta'), '--height', String(body.height || 1.5), '--limit', String(body.limit || 25), '--only-file', path.join(u.dir, 'selecao.json')];
        fs.writeFileSync(path.join(u.dir, 'selecao.json'), JSON.stringify(body.only || []));   // por arquivo: a linha de comando do Windows tem limite de tamanho
        if (!String(body.license || '').trim() || !String(body.sourceUrl || '').trim()) return send(res, 400, { error: 'Informe a licença e a origem do material.' });
        if (body.arenas?.length) args.push('--arena', body.arenas.join(','));
        if (body.starter) args.push('--starter');
        const r = await cli(args);
        if (r.error) return send(res, 400, r);
        for (const rec of r.records || []) S.register(rec);       // entra no jogo sem reiniciar o servidor
        drop(body.token);
        return send(res, 200, r);
      }
      if (p === '/api/import/autosize') {                          // altura pela geometria real, atributos pelo porte
        const args = ['--auto-size']; if (Number(body.scale) > 0) args.push('--scale', String(Number(body.scale))); if (body.forceStats) args.push('--force-stats');
        const r = await cli(args);
        if (r.error) return send(res, 400, r);
        for (const rec of r.records || []) S.register(rec);
        delete r.records; return send(res, 200, r);
      }
      if (p === '/api/import/sheet') {
        const tmp = path.join(os.tmpdir(), 'feralis-planilha-' + crypto.randomBytes(6).toString('hex') + '.csv');
        fs.writeFileSync(tmp, String(body.csv || ''));
        const r = await cli(['--apply-sheet', tmp]); fs.rmSync(tmp, { force: true });
        if (r.error) return send(res, 400, r);
        for (const rec of r.records || []) S.register(rec);
        delete r.records; return send(res, 200, r);
      }
      if (p === '/api/import/update') {
        const r = await cli(['--update', String(body.id), '--data', JSON.stringify(body.data || {})]);
        if (r.error) return send(res, 400, r);
        S.register(r.updated);
        return send(res, 200, r);
      }
      if (p === '/api/import/remove') {                            // o jogo em andamento só esquece a espécie ao reiniciar
        const r = await cli(['--remove', String(body.id)]);
        return send(res, r.error ? 400 : 200, { ...r, restart: true });
      }
      if (p === '/api/import/cancel') { drop(body.token); return send(res, 200, {}); }
      return send(res, 404, { error: 'não encontrado' });
    } catch (e) { return send(res, 500, { error: e.message }); }
  };
};
