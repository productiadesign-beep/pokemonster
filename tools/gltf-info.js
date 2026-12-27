// Leitura do cabeçalho JSON de um modelo glTF (.glb ou .gltf), sem dependências. Usado pelo validador e pelo importador.
const SUPPORTED = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp', 'KHR_texture_transform', 'KHR_materials_unlit', 'KHR_materials_emissive_strength'];

function parseGltf(buf, isJson) {            // devolve o JSON do glTF ou lança erro
  if (isJson) return JSON.parse(buf.toString('utf8'));
  if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'glTF') throw new Error('não é um GLB (cabeçalho inválido)');
  if (buf.readUInt32LE(4) !== 2) throw new Error('versão de glTF não suportada: ' + buf.readUInt32LE(4));
  if (buf.readUInt32LE(8) !== buf.length) throw new Error('arquivo truncado ou corrompido (tamanho não confere)');
  const len = buf.readUInt32LE(12);
  if (buf.toString('latin1', 16, 20) !== 'JSON') throw new Error('bloco JSON ausente');
  return JSON.parse(buf.toString('utf8', 20, 20 + len));
}
function describe(g) {                        // resumo do conteúdo; lança erro se o modelo não puder ser usado
  if (!g.meshes?.length) throw new Error('sem geometria (nenhuma malha)');
  const unsupported = (g.extensionsRequired || []).filter(e => !SUPPORTED.includes(e));
  if (unsupported.length) throw new Error('exige extensão que o carregador não trata: ' + unsupported.join(', '));
  return { meshes: g.meshes.length, images: (g.images || []).length, clips: (g.animations || []).map(a => (a.name || '').split('|').pop()),
    extensions: g.extensionsRequired || [], external: [...(g.images || []), ...(g.buffers || [])].map(o => o.uri).filter(u => u && !u.startsWith('data:')) };
}
function mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; }
function local(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
// Dimensões do modelo como ele chega (unidades do arquivo; em glTF, metros): { x, y, z }. null se não der para medir.
function nativeSize(g) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const visit = (i, parent, depth) => {
    const n = g.nodes?.[i]; if (!n || depth > 64) return;
    const m = mul(parent, local(n));
    for (const p of g.meshes?.[n.mesh]?.primitives || []) {
      const a = g.accessors?.[p.attributes?.POSITION]; if (!a?.min || !a?.max) continue;
      for (let k = 0; k < 8; k++) { const v = [k & 1 ? a.max[0] : a.min[0], k & 2 ? a.max[1] : a.min[1], k & 4 ? a.max[2] : a.min[2]];
        for (let r = 0; r < 3; r++) { const w = m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]; if (w < lo[r]) lo[r] = w; if (w > hi[r]) hi[r] = w; } }
    }
    for (const c of n.children || []) visit(c, m, depth + 1);
  };
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const r of g.scenes?.[g.scene || 0]?.nodes || (g.nodes || []).map((_, i) => i)) visit(r, I, 0);
  const s = { x: hi[0] - lo[0], y: hi[1] - lo[1], z: hi[2] - lo[2] };
  return isFinite(s.y) && s.y > 0 ? s : null;
}
module.exports = { SUPPORTED, parseGltf, describe, nativeSize };
