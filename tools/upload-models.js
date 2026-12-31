// Envia assets/imported/** para o bucket público "models" do Supabase Storage (caminho imported/...).
// Uso: node tools/upload-models.js [pasta]   — pasta padrão: assets/imported (para os enxutos: a saída de tools/slim-models.js).
// Lê SUPABASE_URL e SUPABASE_SECRET_KEY do .env.local. Substitui o arquivo que já existir no bucket.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), env = {};
try { for (const l of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && m[2]) env[m[1]] = m[2]; } } catch { /* sem .env.local: valem só as variáveis do ambiente */ }
const URL_ = (process.env.SUPABASE_URL || env.SUPABASE_URL || '').replace(/\/+$/, ''), KEY = process.env.SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY || '';
if (!URL_ || !KEY) { console.error('Faltam SUPABASE_URL e SUPABASE_SECRET_KEY no .env.local'); process.exit(1); }
const MIME = { '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.js': 'text/javascript', '.json': 'application/json' };
const SRC = path.resolve(ROOT, process.argv[2] || path.join('assets', 'imported')), files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } })(SRC);
let done = 0, skipped = 0, failed = 0, bytes = 0, i = 0;
async function one(f) {
  const rel = 'imported/' + path.relative(SRC, f).split(path.sep).map(encodeURIComponent).join('/'), buf = fs.readFileSync(f);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(`${URL_}/storage/v1/object/models/${rel}`, { method: 'POST', body: buf, signal: AbortSignal.timeout(180000),
        headers: { 'x-upsert': 'true', apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' } });
      if (r.ok) { done++; bytes += buf.length; return; }
      const t = await r.text();
      if (r.status === 409 || /already exists|Duplicate/i.test(t)) { skipped++; return; }
      if (attempt === 3) { failed++; console.log('FALHOU', rel, r.status, t.slice(0, 120)); }
    } catch (e) { if (attempt === 3) { failed++; console.log('FALHOU', rel, e.message); } }
    await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
  }
}
(async () => {
  console.log(files.length, 'arquivos');
  const tick = setInterval(() => console.log(`${done + skipped + failed}/${files.length} · enviados ${done} (${(bytes / 1e6).toFixed(0)} MB) · já existiam ${skipped} · falhas ${failed}`), 20000);
  await Promise.all(Array.from({ length: 5 }, async () => { while (i < files.length) await one(files[i++]); }));
  clearInterval(tick);
  console.log(`FIM: enviados ${done} (${(bytes / 1e6).toFixed(0)} MB), já existiam ${skipped}, falhas ${failed}`);
  process.exit(failed ? 1 : 0);
})();
