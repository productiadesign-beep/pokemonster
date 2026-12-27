// Enxuga os modelos importados sem mexer na malha: remove as animações que o jogo não usa (e todos os dados que só elas
// referenciavam) e regrava o JSON interno sem espaços. A geometria (já comprimida com Draco) e as texturas ficam byte a byte iguais.
// Uso: node tools/slim-models.js <pasta-de-saida> [passo]   — passo N converte 1 a cada N (amostra)
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..'), S = require(path.join(ROOT, 'shared.js'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '..', 'modelos-enxutos')), STEP = Number(process.argv[3]) || 1;
// mesma escolha de clipes do creature-loader.js (CLIP_GUESS): fica exatamente o que o jogo pode tocar
const CG = { idle: [/^idle$/i, /^flying_idle$/i, /defaultwait\d*_loop$/i, /idle|stand|breath/i], walk: [/^walk$/i, /^fast_flying$/i, /walk|move|fly/i], run: [/^run$/i, /^walk$/i, /^fast_flying$/i, /run|sprint/i], jump: [/^jump$/i],
  attack: [/^bite_front$/i, /^punch$/i, /^headbutt$/i, /attack|bite|slash|strike/i], hit: [/^hitrec(ie|ei)ve$/i, /^hitreact$/i, /hit|hurt|damage/i], death: [/^death$/i, /death|die|faint/i, /down\d*_start$/i] };
function slim(buf, rec) {
  if (buf.readUInt32LE(0) !== 0x46546C67) throw new Error('não é GLB');
  const jl = buf.readUInt32LE(12), j = JSON.parse(buf.slice(20, 20 + jl)), bin = buf.length > 20 + jl ? buf.slice(28 + jl, 28 + jl + buf.readUInt32LE(20 + jl)) : Buffer.alloc(0);
  if ((j.buffers || []).length !== 1 || (j.bufferViews || []).some(v => (v.buffer || 0) !== 0)) throw new Error('mais de um buffer');
  if ((j.extensionsUsed || []).some(e => /meshopt|gpu_instancing/.test(e))) throw new Error('extensão não tratada');
  const anims = j.animations || [], names = anims.map(a => (a.name || '').split('|').pop()), keep = new Set(), ov = (rec.model && rec.model.animations) || {};
  for (const k in CG) {
    if (ov[k]) { const h = anims.findIndex((a, i) => names[i] === ov[k] || a.name === ov[k]); if (h >= 0) keep.add(h); continue; }
    for (const re of CG[k]) { const h = names.findIndex(x => re.test(x)); if (h >= 0) { keep.add(h); break; } }
  }
  if (!keep.size && anims.length) keep.add(0);
  for (const nm of ['Idle', 'Flying_Idle']) if (names.includes(nm)) keep.add(names.indexOf(nm));      // o jogo olha esses nomes para saber se o modelo já voa sozinho
  const dropped = anims.length - keep.size;
  if (anims.length) { j.animations = anims.filter((_, i) => keep.has(i)); if (!j.animations.length) delete j.animations; }
  // Animações que ficam: os modelos trazem um quadro-chave por osso a cada quadro (dados "assados"). Saem os quadros que são
  // só a interpolação dos vizinhos (erro abaixo de 0,0001) e as rotações passam de 4 números de 32 bits para 4 de 16 bits.
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, extra = [];
  const readF = ai => {
    const a = j.accessors[ai]; if (!a || a.componentType !== 5126 || a.sparse || a.bufferView == null || !NC[a.type]) return null;
    const v = j.bufferViews[a.bufferView], k = NC[a.type]; if (v.byteStride && v.byteStride !== k * 4) return null;
    const o = (v.byteOffset || 0) + (a.byteOffset || 0), out = new Float32Array(a.count * k);
    Buffer.from(out.buffer).set(bin.subarray(o, o + out.length * 4)); return out;
  };
  const addAcc = (buf, def) => { j.bufferViews.push({ buffer: 0, byteLength: buf.length, _data: buf }); j.accessors.push({ bufferView: j.bufferViews.length - 1, ...def }); return j.accessors.length - 1; };
  const done = new Map();
  for (const an of j.animations || []) an.samplers.forEach((sm, si) => {
    if (sm.interpolation && sm.interpolation !== 'LINEAR') return;
    const ch = an.channels.find(c => c.sampler === si), rot = !!ch && ch.target.path === 'rotation', key = sm.input + ',' + sm.output + ',' + rot;
    if (done.has(key)) { const d = done.get(key); if (d) { sm.input = d[0]; sm.output = d[1]; } return; }
    done.set(key, null);
    const t = readF(sm.input), v = readF(sm.output); if (!t || !v || t.length < 2 || v.length % t.length) return;
    const N = t.length, k = v.length / N; let mx = 1; if (!rot) for (let i = 0; i < v.length; i++) mx = Math.max(mx, Math.abs(v[i]));
    const eps = 1e-4 * mx, keepK = [0]; let last = 0;
    for (let i = 1; i < N - 1; i++) {
      const u = (t[i] - t[last]) / ((t[i + 1] - t[last]) || 1); let same = true;
      for (let c = 0; c < k; c++) { const a = v[last * k + c]; if (Math.abs(a + (v[(i + 1) * k + c] - a) * u - v[i * k + c]) > eps) { same = false; break; } }
      if (!same) { keepK.push(i); last = i; }
    }
    keepK.push(N - 1);
    const M = keepK.length, tb = Buffer.alloc(M * 4); let tmin = Infinity, tmax = -Infinity;
    keepK.forEach((i, n) => { tb.writeFloatLE(t[i], n * 4); tmin = Math.min(tmin, t[i]); tmax = Math.max(tmax, t[i]); });
    const type = j.accessors[sm.output].type; let vb, def;
    if (rot && k === 4) { vb = Buffer.alloc(M * 8); keepK.forEach((i, n) => { for (let c = 0; c < 4; c++) vb.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v[i * 4 + c])) * 32767), n * 8 + c * 2); }); def = { componentType: 5122, normalized: true, count: M, type: 'VEC4' }; }
    else { vb = Buffer.alloc(M * k * 4); keepK.forEach((i, n) => { for (let c = 0; c < k; c++) vb.writeFloatLE(v[i * k + c], (n * k + c) * 4); }); def = { componentType: 5126, count: M * k / NC[type], type }; }      // pesos de morph: vários valores por quadro
    const d = [addAcc(tb, { componentType: 5126, count: M, type: 'SCALAR', min: [tmin], max: [tmax] }), addAcc(vb, def)];
    done.set(key, d); sm.input = d[0]; sm.output = d[1];
  });
  // accessors ainda usados
  const ua = new Set(), A = x => { if (x != null) ua.add(x); };
  for (const m of j.meshes || []) for (const p of m.primitives) { Object.values(p.attributes).forEach(A); A(p.indices); for (const t of p.targets || []) Object.values(t).forEach(A); }
  for (const s of j.skins || []) A(s.inverseBindMatrices);
  for (const a of j.animations || []) for (const s of a.samplers) { A(s.input); A(s.output); }
  const am = new Map(); [...ua].sort((a, b) => a - b).forEach((o, n) => am.set(o, n));
  const R = x => x == null ? x : am.get(x);
  for (const m of j.meshes || []) for (const p of m.primitives) { for (const k in p.attributes) p.attributes[k] = R(p.attributes[k]); if (p.indices != null) p.indices = R(p.indices); for (const t of p.targets || []) for (const k in t) t[k] = R(t[k]); }
  for (const s of j.skins || []) if (s.inverseBindMatrices != null) s.inverseBindMatrices = R(s.inverseBindMatrices);
  for (const a of j.animations || []) for (const s of a.samplers) { s.input = R(s.input); s.output = R(s.output); }
  j.accessors = (j.accessors || []).filter((_, i) => am.has(i));
  // Vários accessors costumam dividir um mesmo bloco (bufferView): enquanto um deles for usado, o bloco inteiro fica.
  // Cada accessor que sobrou ganha então um bloco só com os seus bytes.
  { const NCA = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }, CS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, cut = new Map();
    for (const a of j.accessors) {
      if (a.bufferView == null || a.sparse) continue;
      const v = j.bufferViews[a.bufferView], el = NCA[a.type] * CS[a.componentType]; if (v._data || !el || (v.byteStride && v.byteStride !== el)) continue;
      const o = (v.byteOffset || 0) + (a.byteOffset || 0), len = a.count * el, key = o + ':' + len + ':' + (v.target || 0);
      if (!cut.has(key)) { const nv = { buffer: 0, byteLength: len, _data: bin.slice(o, o + len) }; if (v.target) nv.target = v.target; j.bufferViews.push(nv); cut.set(key, j.bufferViews.length - 1); }
      a.bufferView = cut.get(key); delete a.byteOffset;
    } }
  // bufferViews ainda usados, regravados em sequência (alinhados em 4 bytes)
  const uv = new Set(), V = x => { if (x != null) uv.add(x); };
  for (const a of j.accessors) { V(a.bufferView); if (a.sparse) { V(a.sparse.indices.bufferView); V(a.sparse.values.bufferView); } }
  for (const i of j.images || []) V(i.bufferView);
  for (const m of j.meshes || []) for (const p of m.primitives) V(p.extensions && p.extensions.KHR_draco_mesh_compression && p.extensions.KHR_draco_mesh_compression.bufferView);
  const vm = new Map(), parts = []; let off = 0;
  [...uv].sort((a, b) => a - b).forEach((o, n) => {
    vm.set(o, n); const v = j.bufferViews[o], pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
    parts.push(v._data || bin.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)); delete v._data; v.byteOffset = off; off += v.byteLength;
  });
  const RV = x => x == null ? x : vm.get(x);
  for (const a of j.accessors) { if (a.bufferView != null) a.bufferView = RV(a.bufferView); if (a.sparse) { a.sparse.indices.bufferView = RV(a.sparse.indices.bufferView); a.sparse.values.bufferView = RV(a.sparse.values.bufferView); } }
  for (const i of j.images || []) if (i.bufferView != null) i.bufferView = RV(i.bufferView);
  for (const m of j.meshes || []) for (const p of m.primitives) { const d = p.extensions && p.extensions.KHR_draco_mesh_compression; if (d) d.bufferView = RV(d.bufferView); }
  j.bufferViews = j.bufferViews.filter((_, i) => vm.has(i));
  const pad = (4 - off % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; }
  j.buffers[0].byteLength = off;
  let js = Buffer.from(JSON.stringify(j), 'utf8'); if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 0x20)]);
  const head = Buffer.alloc(20); head.writeUInt32LE(0x46546C67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + off, 8); head.writeUInt32LE(js.length, 12); head.writeUInt32LE(0x4E4F534A, 16);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(off, 0); bh.writeUInt32LE(0x004E4942, 4);
  return { out: Buffer.concat([head, js, bh, ...parts]), dropped };
}
const recs = S.LIBRARY.filter(r => r.model && r.model.file && r.model.file.startsWith('assets/imported/')).filter((_, i) => i % STEP === 0);
let inB = 0, outB = 0, n = 0, fail = 0, drop = 0;
for (const r of recs) {
  const src = path.join(ROOT, r.model.file), dst = path.join(OUT, path.relative(path.join(ROOT, 'assets', 'imported'), src)), buf = fs.readFileSync(src);
  let out = buf;
  try { const s = slim(buf, r); out = s.out; drop += s.dropped; n++; } catch (e) { fail++; console.log('copiado sem mudar:', r.id, '-', e.message); }
  fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, out); inB += buf.length; outB += out.length;
}
console.log(`FIM: ${n} enxugados, ${fail} copiados sem mudar, ${drop} animações removidas · ${(inB / 1e6).toFixed(0)} MB → ${(outB / 1e6).toFixed(0)} MB em ${OUT}`);
