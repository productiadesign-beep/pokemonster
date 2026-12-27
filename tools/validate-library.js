// Valida a biblioteca de personagens: esquema dos registros, existência e integridade dos modelos,
// origem/licença e coerência entre "integrated" e o arquivo real.  Uso: node tools/validate-library.js
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const LIBRARY = require(process.argv[2] ? path.resolve(process.argv[2]) : '../library.js');
const S = require('../shared.js');

const { SUPPORTED, parseGltf } = require('./gltf-info.js');
const readGltf = file => parseGltf(fs.readFileSync(file), file.toLowerCase().endsWith('.gltf'));
const errors = [], rows = [], ids = new Set(), dexes = new Set();
const err = (id, msg) => errors.push(`${id}: ${msg}`);
for (const r of LIBRARY) {
  const id = r.id || '(sem id)';
  if (!/^[a-z0-9_-]+$/.test(r.id || '')) err(id, 'id ausente ou com caracteres inválidos');
  if (ids.has(r.id)) err(id, 'id duplicado'); ids.add(r.id);
  if (!Number.isInteger(r.dex) || r.dex < 1) err(id, 'dex deve ser inteiro positivo');
  if (dexes.has(r.dex)) err(id, 'número de dex duplicado: ' + r.dex); dexes.add(r.dex);
  if (!r.name) err(id, 'name ausente');
  if (!Array.isArray(r.types) || !r.types.length) err(id, 'types ausente');
  else if (!S.MOVES[r.types[0]]) err(id, `tipo de combate "${r.types[0]}" não existe em MOVES (shared.js)`);
  for (const k of ['hp', 'atk', 'def']) if (!(r.stats?.[k] > 0)) err(id, `stats.${k} inválido`);
  if (!(r.height > 0)) err(id, 'height inválido');
  if (r.evolves && !LIBRARY.some(o => o.id === r.evolves)) err(id, `evolves aponta para "${r.evolves}", que não existe`);
  if (r.evolves && !(r.evolveAt > 1)) err(id, 'evolveAt inválido');
  if (!r.source?.author || !r.source?.url || !r.source?.license) err(id, 'source (author, url, license) é obrigatório');

  const row = { id, dex: r.dex, nome: r.name, integrado: !!r.integrated, arquivo: r.model?.file || '-', KB: '-', malhas: '-', texturas: '-', 'animações': '-', 'extensões': '-', 'licença': r.source?.license || '?' };
  rows.push(row);
  const file = r.model?.file && path.join(ROOT, r.model.file);
  const exists = !!file && fs.existsSync(file);
  if (r.integrated && !exists) { err(id, `integrated:true mas o modelo não existe: ${r.model?.file}`); continue; }
  if (!exists) continue;
  try {
    const g = readGltf(file);
    if (!g.meshes?.length) throw new Error('sem geometria (nenhuma malha)');
    const clips = (g.animations || []).map(a => (a.name || '').split('|').pop());
    Object.assign(row, { KB: Math.round(fs.statSync(file).size / 1024), malhas: g.meshes.length, texturas: (g.images || []).length, 'animações': clips.length, 'extensões': (g.extensionsRequired || []).map(e => e.replace(/^(KHR|EXT)_/, '')).join(',') || '-' });
    for (const e of g.extensionsRequired || []) if (!SUPPORTED.includes(e)) err(id, `o arquivo exige a extensão ${e}, que o carregador não trata`);
    for (const [action, clip] of Object.entries(r.model.animations || {}))
      if (!clips.includes(clip) && !(g.animations || []).some(a => a.name === clip)) err(id, `model.animations.${action} = "${clip}" não existe no arquivo (tem: ${clips.join(', ') || 'nenhuma'})`);
    for (const uri of [...(g.images || []), ...(g.buffers || [])].map(o => o.uri).filter(u => u && !u.startsWith('data:')))
      if (!fs.existsSync(path.join(path.dirname(file), decodeURIComponent(uri)))) err(id, `arquivo externo ausente: ${uri}`);
    for (const t of Object.values(r.model.textures || {})) if (!fs.existsSync(path.join(ROOT, t))) err(id, `textura ausente: ${t}`);
    if (!r.integrated) console.warn(`aviso  ${id}: o modelo existe e é válido, mas o registro está com integrated:false`);
  } catch (e) { err(id, `modelo inválido (${r.model.file}): ${e.message}`); }
}
for (const A of S.ARENAS) for (const id of A.pool) if (!S.SPECIES[id]) errors.push(`arena "${A.name}": pool usa "${id}", que não está integrado`);

console.table(rows);
console.log(`${LIBRARY.length} registros · ${rows.filter(r => r.integrado).length} integrados · ${rows.filter(r => !r.integrado).length} pendentes`);
if (errors.length) { console.error('\nERROS:\n' + errors.map(e => '  ✗ ' + e).join('\n')); process.exit(1); }
console.log('Biblioteca válida.');
