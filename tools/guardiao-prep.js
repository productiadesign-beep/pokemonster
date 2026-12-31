// Prepara a malha do Guardião: tira as peças soltas da malha gerada (o TRELLIS devolveu um quarto par de pernas solto do corpo)
// e regrava a textura em JPG. Entrada: assets/guardiao-bosque/fonte/malha-trellis.glb (gerada no TRELLIS a partir das vistas de
// frente, lado e trás da arte). Saída: fonte/malha-base.glb, que o tools/build-guardiao.js usa.
// Precisa do sharp (não é dependência do jogo): NODE_PATH=<pasta com ele>/node_modules node tools/guardiao-prep.js
const fs = require('fs'), path = require('path'), sharp = require('sharp');
const F = path.join(__dirname, '..', 'assets', 'guardiao-bosque', 'fonte');
const [src = path.join(F, 'malha-trellis.glb'), out = path.join(F, 'malha-base.glb')] = process.argv.slice(2);
(async () => {
const b = fs.readFileSync(src), jl = b.readUInt32LE(12), json = JSON.parse(b.slice(20, 20 + jl)), bin = b.slice(20 + jl + 8);
const acc = (i, T, c) => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], o = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0); return new T(bin.buffer.slice(o, o + a.count * c * 4)); };
const pr = json.meshes[0].primitives[0], P = acc(pr.attributes.POSITION, Float32Array, 3), U = acc(pr.attributes.TEXCOORD_0, Float32Array, 2), I = acc(pr.indices, Uint32Array, 1), n = P.length / 3;
const key = new Map(), w = new Int32Array(n); let m = 0;
for (let v = 0; v < n; v++) { const k = `${Math.round(P[v * 3] * 1e5)},${Math.round(P[v * 3 + 1] * 1e5)},${Math.round(P[v * 3 + 2] * 1e5)}`; if (!key.has(k)) key.set(k, m++); w[v] = key.get(k); }
const par = Int32Array.from({ length: m }, (_, i) => i), find = a => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
for (let t = 0; t < I.length; t += 3) { const a = find(w[I[t]]); par[find(w[I[t + 1]])] = a; par[find(w[I[t + 2]])] = a; }
const size = new Map(); for (let v = 0; v < n; v++) { const f = find(w[v]); size.set(f, (size.get(f) || 0) + 1); } const big = Math.max(...size.values());
const map = new Int32Array(n).fill(-1), p2 = [], u2 = [], i2 = []; let k = 0;
for (let t = 0; t < I.length; t += 3) { if (size.get(find(w[I[t]])) < big) continue; for (let j = 0; j < 3; j++) { const v = I[t + j]; if (map[v] < 0) { map[v] = k++; p2.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); u2.push(U[v * 2], U[v * 2 + 1]); } i2.push(map[v]); } }
console.log('peças removidas', size.size - 1, 'vértices', n, '->', k, 'triângulos', I.length / 3, '->', i2.length / 3);
const iv = json.bufferViews[json.images[0].bufferView], img = await sharp(bin.slice(iv.byteOffset || 0, (iv.byteOffset || 0) + iv.byteLength)).jpeg({ quality: 90 }).toBuffer();
const bufs = [Buffer.from(Float32Array.from(p2).buffer), Buffer.from(Float32Array.from(u2).buffer), Buffer.from(Uint32Array.from(i2).buffer), img]; let off = 0;
const views = bufs.map(x => { const p = (4 - off % 4) % 4; off += p; const v = { buffer: 0, byteOffset: off, byteLength: x.length, pad: p }; off += x.length; return v; });
const parts = []; views.forEach((v, i) => { if (v.pad) parts.push(Buffer.alloc(v.pad)); delete v.pad; parts.push(bufs[i]); });
const mn = [9, 9, 9], mx = [-9, -9, -9]; p2.forEach((v, i) => { mn[i % 3] = Math.min(mn[i % 3], v); mx[i % 3] = Math.max(mx[i % 3], v); });
const j2 = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
  materials: json.materials, textures: [{ source: 0 }], images: [{ bufferView: 3, mimeType: 'image/jpeg' }],
  accessors: [{ bufferView: 0, componentType: 5126, count: k, type: 'VEC3', min: mn, max: mx }, { bufferView: 1, componentType: 5126, count: k, type: 'VEC2' }, { bufferView: 2, componentType: 5125, count: i2.length, type: 'SCALAR' }], bufferViews: views, buffers: [{ byteLength: 0 }] };
let nb = Buffer.concat(parts); if (nb.length % 4) nb = Buffer.concat([nb, Buffer.alloc(4 - nb.length % 4)]); j2.buffers[0].byteLength = nb.length;
let js = Buffer.from(JSON.stringify(j2)); if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 0x20)]);
const h = Buffer.alloc(12); h.writeUInt32LE(0x46546C67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + js.length + nb.length, 8);
const h1 = Buffer.alloc(8); h1.writeUInt32LE(js.length, 0); h1.writeUInt32LE(0x4E4F534A, 4); const h2 = Buffer.alloc(8); h2.writeUInt32LE(nb.length, 0); h2.writeUInt32LE(0x004E4942, 4);
fs.writeFileSync(out, Buffer.concat([h, h1, js, h2, nb]));
console.log('gravado', out, (fs.statSync(out).size / 1e6).toFixed(1), 'MB');
})();
