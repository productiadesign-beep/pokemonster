// Envia assets/imported/** para um bucket do Cloudflare R2 (API compatível com S3), no caminho imported/...
// Uso: node tools/upload-models-r2.js [pasta]   — pasta padrão: assets/imported. Lê R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
// R2_SECRET_ACCESS_KEY e R2_BUCKET do .env.local. Pode ser repetido: arquivos iguais são regravados sem problema.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'), env = { ...process.env };
try { for (const l of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && m[2] && env[m[1]] === undefined) env[m[1]] = m[2]; } } catch { /* sem .env.local: valem só as variáveis do ambiente */ }
const ACC = env.R2_ACCOUNT_ID, AK = env.R2_ACCESS_KEY_ID, SK = env.R2_SECRET_ACCESS_KEY, BUCKET = env.R2_BUCKET || 'models';
if (!ACC || !AK || !SK) { console.error('Faltam R2_ACCOUNT_ID, R2_ACCESS_KEY_ID e R2_SECRET_ACCESS_KEY no .env.local'); process.exit(1); }
const HOST = `${ACC}.r2.cloudflarestorage.com`, SRC = path.resolve(ROOT, process.argv[2] || path.join('assets', 'imported'));
const MIME = { '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const sha = d => crypto.createHash('sha256').update(d).digest('hex'), hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
// assinatura AWS SigV4 (região "auto", serviço "s3")
function signedPut(key, body, type) {
  const now = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = now.slice(0, 8), uri = '/' + BUCKET + '/' + key.split('/').map(enc).join('/'), ph = sha(body);
  const headers = { 'cache-control': 'public, max-age=31536000, immutable', 'content-type': type, host: HOST, 'x-amz-content-sha256': ph, 'x-amz-date': now };
  const names = Object.keys(headers).sort(), canon = ['PUT', uri, '', names.map(n => n + ':' + headers[n] + '\n').join(''), names.join(';'), ph].join('\n');
  const scope = `${day}/auto/s3/aws4_request`, toSign = ['AWS4-HMAC-SHA256', now, scope, sha(canon)].join('\n');
  const sig = hmac(hmac(hmac(hmac(hmac('AWS4' + SK, day), 'auto'), 's3'), 'aws4_request'), toSign).toString('hex');
  const send = { ...headers }; delete send.host;      // o host entra na assinatura, mas não vai no cabeçalho enviado
  return { url: 'https://' + HOST + uri, headers: { ...send, Authorization: `AWS4-HMAC-SHA256 Credential=${AK}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` } };
}
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } })(SRC);
let done = 0, failed = 0, bytes = 0, i = 0;
async function one(f) {
  const key = 'imported/' + path.relative(SRC, f).split(path.sep).join('/'), buf = fs.readFileSync(f);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const q = signedPut(key, buf, MIME[path.extname(f).toLowerCase()] || 'application/octet-stream');
      const r = await fetch(q.url, { method: 'PUT', body: buf, headers: q.headers, signal: AbortSignal.timeout(180000) });
      if (r.ok) { done++; bytes += buf.length; return; }
      if (attempt === 3 || r.status === 403) { failed++; console.log('FALHOU', key, r.status, (await r.text()).slice(0, 160)); if (r.status === 403 && failed >= 3) { console.error('Credenciais recusadas. Parando.'); process.exit(1); } return; }
    } catch (e) { if (attempt === 3) { failed++; console.log('FALHOU', key, e.message); } }
    await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
  }
}
(async () => {
  console.log(files.length, 'arquivos de', SRC, '→ bucket', BUCKET);
  const tick = setInterval(() => console.log(`${done + failed}/${files.length} · enviados ${done} (${(bytes / 1e6).toFixed(0)} MB) · falhas ${failed}`), 20000);
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < files.length) await one(files[i++]); }));
  clearInterval(tick);
  console.log(`FIM: enviados ${done} (${(bytes / 1e6).toFixed(0)} MB), falhas ${failed}`);
  process.exit(failed ? 1 : 0);
})();
