'use strict';
// Monta o Guardião do Bosque jogável a partir da malha texturizada (assets/guardiao-bosque/fonte/malha-base.glb, gerada da
// arte do personagem no TRELLIS e limpa por tools/guardiao-prep.js): encaixa o esqueleto, calcula os pesos de cada vértice
// e gera os clipes de animação por código.
// Saída: assets/guardiao-bosque/guardiao-bosque.glb (glTF 2.0 binário, pronto para o GLTFLoader do jogo).
// Uso: node tools/build-guardiao.js
// Convenções: Y para cima, a criatura olha para +Z, o lado esquerdo dela é +X (sufixo _L). Todos os ossos têm
// rotação de descanso nula (eixos iguais aos do mundo), então animar é só girar em torno de X (inclinar), Y (virar) e Z (rolar).
const THREE = require('three'), fs = require('fs'), path = require('path');

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const sm = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const pad = i => String(i).padStart(2, '0');
const SIDES = [['L', 1], ['R', -1]];
const TAU = Math.PI * 2;
// interpolação suave entre chaves [[tempo, valor], ...]
const key = (t, pts) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], sm((t - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0])));
  return pts[pts.length - 1][1];
};

// ---------- malha ----------
// A malha vem numa caixa de -0,5 a 0,5; SC e Y0 a levam para a escala do jogo (10 m de comprimento, pés no chão).
const SC = 10, Y0 = 0.234;
function readGlb(file) {
  const b = fs.readFileSync(file), jl = b.readUInt32LE(12), json = JSON.parse(b.slice(20, 20 + jl)), bin = b.slice(20 + jl + 8);
  const acc = i => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type], T = a.componentType === 5126 ? Float32Array : Uint32Array, o = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
    return new T(bin.buffer.slice(o, o + a.count * n * 4)); };
  const p = json.meshes[0].primitives[0], iv = json.bufferViews[json.images[0].bufferView];
  return { RAW: acc(p.attributes.POSITION), UV: acc(p.attributes.TEXCOORD_0), I: acc(p.indices), image: Buffer.from(bin.slice(iv.byteOffset || 0, (iv.byteOffset || 0) + iv.byteLength)), mime: json.images[0].mimeType };
}
const M = readGlb(path.join(__dirname, '..', 'assets', 'guardiao-bosque', 'fonte', 'malha-base.glb')), NV = M.RAW.length / 3;
M.P = new Float32Array(NV * 3);
for (let v = 0; v < NV; v++) { M.P[v * 3] = M.RAW[v * 3] * SC; M.P[v * 3 + 1] = (M.RAW[v * 3 + 1] + Y0) * SC; M.P[v * 3 + 2] = M.RAW[v * 3 + 2] * SC; }
// A textura corta a malha em ilhas, que repetem vértices na mesma posição. "Soldar" junta essas repetições para as
// normais, a vizinhança e os pesos ficarem contínuos por cima das emendas.
const weld = new Int32Array(NV); let NW = 0;
{ const seen = new Map(); for (let v = 0; v < NV; v++) { const k = `${Math.round(M.RAW[v * 3] * 1e5)},${Math.round(M.RAW[v * 3 + 1] * 1e5)},${Math.round(M.RAW[v * 3 + 2] * 1e5)}`; if (!seen.has(k)) seen.set(k, NW++); weld[v] = seen.get(k); } }
const WP = new Float32Array(NW * 3); for (let v = 0; v < NV; v++) WP.set(M.P.subarray(v * 3, v * 3 + 3), weld[v] * 3);
{ const acc = new Float32Array(NW * 3);
  for (let t = 0; t < M.I.length; t += 3) { const a = M.I[t] * 3, b = M.I[t + 1] * 3, c = M.I[t + 2] * 3, P = M.P;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const k of [M.I[t], M.I[t + 1], M.I[t + 2]]) { const w = weld[k] * 3; acc[w] += n[0]; acc[w + 1] += n[1]; acc[w + 2] += n[2]; } }
  M.N = new Float32Array(NV * 3);
  for (let v = 0; v < NV; v++) { const w = weld[v] * 3, l = Math.hypot(acc[w], acc[w + 1], acc[w + 2]) || 1; M.N[v * 3] = acc[w] / l; M.N[v * 3 + 1] = acc[w + 1] / l; M.N[v * 3 + 2] = acc[w + 2] / l; } }
// centro da malha perto de um ponto da vista lateral (y, z em unidades da malha): devolve o x médio dos vértices ali.
// side 0 = corpo inteiro; +1 / -1 = só o lado esquerdo / direito (para achar o meio de uma perna ou asa).
function cx(y, z, side = 0, rad = 0.03, fallback = 0) {
  let s = 0, n = 0;
  for (let v = 0; v < NV; v++) { const x = M.RAW[v * 3]; if (side && x * side < 0.02) continue; if (Math.hypot(M.RAW[v * 3 + 1] - y, M.RAW[v * 3 + 2] - z) < rad) { s += x; n++; } }
  return n ? s / n : fallback * (side || 1);
}

// ---------- esqueleto ----------
// As posições foram medidas na vista lateral da malha (y, z); o x sai da própria malha por cx().
const r = (x, y, z) => V(x * SC, (y + Y0) * SC, z * SC);
const mid = (y, z, rad) => r(cx(y, z, 0, rad), y, z);                  // ponto no eixo do corpo
const bones = [], B = {}, SEG = [];                                   // SEG: trechos de osso usados para distribuir os pesos
function bone(name, parent, p) { const b = { name, i: bones.length, parent: parent ? B[parent].i : -1, pos: p.clone() }; bones.push(b); B[name] = b; return b; }
const seg = (name, a, e) => SEG.push({ b: B[name].i, a, e });

bone('Root', null, V(0, 0, 0));
bone('Hips', 'Root', r(0, -0.06, 0.04));
bone('Spine_01', 'Hips', r(0, -0.057, 0.125));
bone('Spine_02', 'Spine_01', r(0, -0.057, 0.215));
bone('Chest', 'Spine_02', r(0, -0.051, 0.305));
for (let i = 0; i < 8; i++) { const t = i / 7; bone(`Neck_${pad(i + 1)}`, i ? `Neck_${pad(i)}` : 'Chest', r(0, lerp(-0.012, 0.07, t), lerp(0.325, 0.38, t))); }
bone('Head', 'Neck_08', r(0, 0.082, 0.392));
bone('Jaw', 'Head', r(0, 0.058, 0.43));
bone('MouthEffects', 'Head', r(0, 0.05, 0.5));
const TAIL = [[-0.074, -0.021], [-0.096, -0.078], [-0.119, -0.134], [-0.141, -0.185], [-0.161, -0.23], [-0.169, -0.275], [-0.167, -0.32], [-0.15, -0.359], [-0.13, -0.393], [-0.124, -0.427], [-0.127, -0.455], [-0.133, -0.477]];
TAIL.forEach(([y, z], i) => bone(`Tail_${pad(i + 1)}`, i ? `Tail_${pad(i)}` : 'Hips', mid(y, z, 0.035)));
bone('Tail_Tip', 'Tail_12', mid(-0.136, -0.495, 0.03));
seg('Hips', B.Hips.pos, B.Spine_01.pos); seg('Hips', B.Hips.pos, B.Tail_01.pos);
seg('Spine_01', B.Spine_01.pos, B.Spine_02.pos); seg('Spine_02', B.Spine_02.pos, B.Chest.pos);
seg('Chest', B.Chest.pos, B.Neck_01.pos); seg('Chest', B.Chest.pos, r(0, -0.09, 0.36));
for (let i = 1; i <= 8; i++) seg(`Neck_${pad(i)}`, B[`Neck_${pad(i)}`].pos, i < 8 ? B[`Neck_${pad(i + 1)}`].pos : B.Head.pos);
seg('Head', B.Head.pos, r(0, 0.08, 0.49)); seg('Head', B.Head.pos, r(0, 0.15, 0.3));
seg('Jaw', B.Jaw.pos, r(0, 0.022, 0.48));
for (let i = 1; i <= 12; i++) seg(`Tail_${pad(i)}`, B[`Tail_${pad(i)}`].pos, i < 12 ? B[`Tail_${pad(i + 1)}`].pos : B.Tail_Tip.pos);
// quatro asas: o par dianteiro (o grande) e o traseiro (o menor, embaixo). Medidas do lado esquerdo; o direito é espelhado.
const WINGS = [
  { tag: 'Front', parent: 'Spine_02', root: [0.05, 0.0, 0.225], elbow: [0.08, 0.09, 0.232], wrist: [0.11, 0.185, 0.255],
    tips: [[[0.295, 0.164, -0.061]], [[0.34, 0.035, -0.069], [0.28, 0.112, 0.024]], [[0.15, 0.078, 0.015]], [[0.15, 0.03, 0.097]]] },
  { tag: 'Rear', parent: 'Spine_02', root: [0.075, -0.023, 0.226], elbow: [0.1, -0.04, 0.19], wrist: [0.125, -0.06, 0.155],
    tips: [[[0.166, -0.089, 0.099]], [[0.16, -0.085, 0.11]], [[0.15, -0.08, 0.12]], [[0.14, -0.07, 0.13]]] },
];
for (const W of WINGS) for (const [sn, s] of SIDES) {
  const n = `Wing_${W.tag}`, m = a => r(a[0] * s, a[1], a[2]), root = m(W.root), el = m(W.elbow), wr = m(W.wrist);
  bone(`${n}_${sn}`, W.parent, root); bone(`${n}_Forearm_${sn}`, `${n}_${sn}`, el); bone(`${n}_Hand_${sn}`, `${n}_Forearm_${sn}`, wr);
  seg(`${n}_${sn}`, root.clone().lerp(el, 0.3), el); seg(`${n}_Forearm_${sn}`, el, wr);
  W.tips.forEach(([tip, md0], k) => {
    const t = m(tip), md = md0 ? m(md0) : wr.clone().lerp(t, 0.5), a = `${n}_Finger_${pad(k + 1)}_${sn}`, b = `${n}_Finger_${pad(k + 1)}_B_${sn}`;
    bone(a, `${n}_Hand_${sn}`, wr); bone(b, a, md); seg(a, wr.clone().lerp(md, 0.25), md); seg(b, md, t);
  });
}
// seis pernas, três pares: [quadril, joelho, tornozelo, pé, dedos] em (y, z) na vista lateral.
const LEGDEF = [
  { tag: 'Front', k: 'F', parent: 'Chest', pts: [[-0.06, 0.344], [-0.121, 0.379], [-0.186, 0.455], [-0.21, 0.469], [-0.223, 0.489]], x: 0.07 },
  { tag: 'Middle', k: 'M', parent: 'Spine_02', pts: [[-0.06, 0.259], [-0.142, 0.244], [-0.193, 0.295], [-0.216, 0.315], [-0.229, 0.349]], x: 0.13 },
  { tag: 'Rear', k: 'R', parent: 'Hips', pts: [[-0.054, 0.06], [-0.125, 0.119], [-0.151, 0.034], [-0.219, 0.111], [-0.23, 0.15]], x: 0.085 },
];
const LEGS = [];
for (const D of LEGDEF) for (const [sn, s] of SIDES) {
  const n = `Leg_${D.tag}`, [hip, knee, ankle, foot, toe] = D.pts.map(([y, z], k) => r(cx(y, z, s, k ? 0.025 : 0.04, D.x), y, z));
  toe.x = foot.x;
  bone(`${n}_${sn}`, D.parent, hip); bone(`${n}_Tibia_${sn}`, `${n}_${sn}`, knee); bone(`${n}_Ankle_${sn}`, `${n}_Tibia_${sn}`, ankle);
  bone(`${n}_Foot_${sn}`, `${n}_Ankle_${sn}`, foot); bone(`${n}_Toe_${sn}`, `${n}_Foot_${sn}`, toe);
  seg(`${n}_${sn}`, hip.clone().lerp(knee, 0.3), knee); seg(`${n}_Tibia_${sn}`, knee, ankle); seg(`${n}_Ankle_${sn}`, ankle, foot); seg(`${n}_Foot_${sn}`, foot, toe);
  seg(`${n}_Toe_${sn}`, toe, toe.clone().add(V(0, -0.05, 0.25)));
  LEGS.push({ key: D.k + sn, k: D.k, s, hip, knee, ankle, foot, femur: `${n}_${sn}`, tibia: `${n}_Tibia_${sn}`, ankleB: `${n}_Ankle_${sn}`, footB: `${n}_Foot_${sn}`, toe: `${n}_Toe_${sn}` });
}

// ---------- pesos ----------
const nbr = Array.from({ length: NW }, () => new Set());
for (let t = 0; t < M.I.length; t += 3) { const a = weld[M.I[t]], b = weld[M.I[t + 1]], c = weld[M.I[t + 2]]; nbr[a].add(b).add(c); nbr[b].add(a).add(c); nbr[c].add(a).add(b); }
const NB = nbr.map(s => [...s]);
const vdist = (a, b) => Math.hypot(WP[a * 3] - WP[b * 3], WP[a * 3 + 1] - WP[b * 3 + 1], WP[a * 3 + 2] - WP[b * 3 + 2]);
// 1) Sementes: os vértices que cercam cada trecho de osso. 2) A partir delas, cada osso "cresce" pela superfície da malha
// (distância medida andando pela pele, não em linha reta): assim a membrana de uma asa não gruda na asa vizinha nem a coxa no tronco.
const cost = new Float32Array(NW).fill(Infinity), label = new Int32Array(NW).fill(-1);
{
  const heap = []; const push = (c, v, l) => { heap.push([c, v, l]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, rr = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (rr < heap.length && heap[rr][0] < heap[m][0]) m = rr; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const d = new Float32Array(NW), p = V(0, 0, 0);
  for (const s of SEG) for (let k = 0; k <= 5; k++) {
    p.copy(s.a).lerp(s.e, 0.1 + 0.16 * k); let dmin = Infinity;
    for (let v = 0; v < NW; v++) { d[v] = Math.hypot(WP[v * 3] - p.x, WP[v * 3 + 1] - p.y, WP[v * 3 + 2] - p.z); if (d[v] < dmin) dmin = d[v]; }
    const lim = dmin * 1.25 + 0.05;
    for (let v = 0; v < NW; v++) if (d[v] <= lim) push(d[v], v, s.b);
  }
  while (heap.length) { const [c, v, l] = pop(); if (c >= cost[v]) continue; cost[v] = c; label[v] = l; for (const u of NB[v]) { const nc = c + vdist(u, v); if (nc < cost[u]) push(nc, u, l); } }
}
// 3) Suaviza: cada vértice mistura os pesos dos vizinhos, o que cria a transição nas articulações.
let Wt = Array.from({ length: NW }, (_, v) => new Map([[label[v], 1]]));
for (let it = 0; it < 10; it++) {
  Wt = Wt.map((w, v) => {
    const m = new Map(); for (const [b, x] of w) m.set(b, x * 0.5); const k = 0.5 / NB[v].length;
    for (const u of NB[v]) for (const [b, x] of Wt[u]) m.set(b, (m.get(b) || 0) + x * k);
    if (m.size > 4) { const top = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, e) => s + e[1], 0); return new Map(top.map(([b, x]) => [b, x / sum])); }
    return m;
  });
}
const JI = new Uint16Array(NV * 4), JW = new Float32Array(NV * 4);
for (let v = 0; v < NV; v++) { const top = [...Wt[weld[v]]].sort((a, b) => b[1] - a[1]).slice(0, 4).filter(e => e[1] > 0.01), sum = top.reduce((s, e) => s + e[1], 0); top.forEach(([b, x], k) => { JI[v * 4 + k] = b; JW[v * 4 + k] = x / sum; }); }

// ---------- animação ----------
const rig = bones.map(b => { const o = new THREE.Bone(); o.name = b.name; return o; }), R = {};
const restLocal = bones.map(b => b.parent < 0 ? b.pos.clone() : b.pos.clone().sub(bones[b.parent].pos));
bones.forEach((b, i) => { R[b.name] = rig[i]; if (b.parent >= 0) rig[b.parent].add(rig[i]); });
const ROOT = rig[0];
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
function reset() { rig.forEach((o, i) => { o.quaternion.identity(); o.position.copy(restLocal[i]); }); }
function rot(name, rx = 0, ry = 0, rz = 0) { if (rx || ry || rz) R[name].quaternion.multiply(_q.setFromEuler(_e.set(rx || 0, ry || 0, rz || 0, 'YXZ'))); }
for (const L of LEGS) {
  L.l1 = L.hip.distanceTo(L.knee); L.l2 = L.knee.distanceTo(L.ankle); L.d1 = L.knee.clone().sub(L.hip).normalize(); L.d2 = L.ankle.clone().sub(L.knee).normalize();
  L.af = L.foot.clone().sub(L.ankle); L.restFoot = L.foot;
  const dir = L.ankle.clone().sub(L.hip).normalize(), k = L.knee.clone().sub(L.hip);                 // o joelho dobra para o lado em que já está dobrado na malha
  L.pole = k.addScaledVector(dir, -k.dot(dir)).normalize();
}
// Perna por cinemática inversa de dois ossos: o pé vai para o alvo no mundo e o joelho dobra para o lado do "pole".
function legIK(L, target, f) {
  const fem = R[L.femur], pq = fem.parent.getWorldQuaternion(new THREE.Quaternion()), Hp = fem.parent.localToWorld(fem.position.clone());
  const qa = new THREE.Quaternion().setFromEuler(new THREE.Euler(f.pitch || 0, 0, 0));
  const An = target.clone().sub(L.af.clone().applyQuaternion(qa));
  const to = An.clone().sub(Hp); let d = to.length(); const dir = to.clone().normalize();
  d = Math.min(L.l1 + L.l2 - 0.02, Math.max(Math.abs(L.l1 - L.l2) + 0.05, d));
  const a = (L.l1 * L.l1 - L.l2 * L.l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L.l1 * L.l1 - a * a));
  const pole = L.pole.clone().add(V(L.s * (f.splay || 0), 0, 0));
  const perp = pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  const knee = Hp.clone().addScaledVector(dir, a).addScaledVector(perp, h), ank = Hp.clone().addScaledVector(dir, d);
  const qF = new THREE.Quaternion().setFromUnitVectors(L.d1, knee.clone().sub(Hp).normalize());
  const qT = new THREE.Quaternion().setFromUnitVectors(L.d2, ank.clone().sub(knee).normalize());
  fem.quaternion.copy(pq.clone().invert().multiply(qF));
  R[L.tibia].quaternion.copy(qF.clone().invert().multiply(qT));
  R[L.ankleB].quaternion.copy(qT.clone().invert().multiply(qa));
  R[L.footB].quaternion.identity();
  R[L.toe].quaternion.setFromEuler(new THREE.Euler(f.toe || 0, 0, 0));
}
const FK = [-0.5, -0.15, 0.25, 0.6], FOLD = 0.35, JAW0 = 0;         // FOLD: quanto a asa fecha; JAW0: ajuste da boca no descanso
// Aplica uma pose descrita por parâmetros (tudo opcional; ausente = descanso).
function applyPose(P) {
  reset();
  const yaw = P.hipYaw || 0, pz = P.pivotZ ?? 1.8;                  // o giro do corpo acontece em torno do meio do tronco, não do quadril
  R.Hips.position.x += (P.hipX || 0) - pz * Math.sin(yaw); R.Hips.position.y += P.hipY || 0; R.Hips.position.z += (P.hipZ || 0) + pz * (1 - Math.cos(yaw));
  const hipsDelta = R.Hips.position.clone().sub(restLocal[B.Hips.i]);
  rot('Hips', P.hipPitch, yaw, P.hipRoll);
  rot('Spine_01', (P.spinePitch || 0) / 2, (P.spineYaw || 0) / 2, (P.spineRoll || 0) / 2); rot('Spine_02', (P.spinePitch || 0) / 2, (P.spineYaw || 0) / 2, (P.spineRoll || 0) / 2);
  rot('Chest', P.chestPitch, P.chestYaw, P.chestRoll);
  for (let i = 1; i <= 8; i++) { const e = P.neck ? P.neck(i) : null; if (e) rot(`Neck_${pad(i)}`, e[0], e[1], e[2]); }
  rot('Head', P.headPitch, P.headYaw, P.headRoll);
  rot('Jaw', (P.jaw || 0) + JAW0);
  for (let i = 1; i <= 12; i++) { const e = P.tail ? P.tail(i) : null; if (e) rot(`Tail_${pad(i)}`, e[0], e[1], 0); }
  for (const W of WINGS) for (const [sn, s] of SIDES) {
    const base = (P.wing && P.wing[W.tag]) || {}, w = { ...base, ...(base[sn] || {}) }, n = `Wing_${W.tag}`, fold = (w.fold || 0) * FOLD;
    rot(`${n}_${sn}`, w.twist, s * ((w.sweep || 0) + 0.4 * fold), s * ((w.raise || 0) + 0.25 * fold));
    rot(`${n}_Forearm_${sn}`, 0, 0, s * ((w.fore || 0) - 1.3 * fold));
    for (let k = 1; k <= 4; k++) { rot(`${n}_Finger_${pad(k)}_${sn}`, 0, 0, s * (FK[k - 1] * fold + (w.tip || 0) * 0.4)); rot(`${n}_Finger_${pad(k)}_B_${sn}`, 0, 0, s * (w.tip || 0)); }
  }
  ROOT.updateMatrixWorld(true);
  for (const L of LEGS) {
    const f = { ...(P.feet && P.feet.all), ...(P.feet && P.feet[L.k]), ...(P.feet && P.feet[L.key]) };
    const t = L.restFoot.clone(); if (P.feetFollow) t.add(hipsDelta);
    t.x += (f.x || 0) * L.s; t.y += f.y || 0; t.z += f.z || 0;
    legIK(L, t, f);
  }
  ROOT.updateMatrixWorld(true);
  return capture();
}
const capture = () => ({ q: rig.map(o => o.quaternion.clone()), hip: R.Hips.position.clone() });
const blend = (a, b, t) => t <= 0 ? a : t >= 1 ? b : { q: a.q.map((q, i) => q.clone().slerp(b.q[i], t)), hip: a.hip.clone().lerp(b.hip, t) };

// --- poses de cada clipe ---
const idleP = t => { const w = TAU * t / 4, b = Math.sin(w), b2 = Math.sin(w - 0.8); return {
  hipY: 0.03 * b, chestPitch: -0.015 * b, neck: i => [0.012 * Math.sin(w - i * 0.35), 0.015 * Math.sin(w - i * 0.3 + 1), 0], headYaw: 0.05 * Math.sin(w + 1), headPitch: 0.03 * b2, jaw: 0.06 + 0.03 * b,
  tail: i => [0.015 * Math.sin(w - i * 0.4), 0.07 * Math.sin(w - i * 0.45) * (0.4 + i / 12)],
  wing: { Front: { raise: 0.04 * b2, fold: 0.22, tip: 0.05 * b2 }, Rear: { raise: 0.03 * b, fold: 0.3, tip: 0.04 * b } }, arm: { pitch: -0.1 + 0.03 * b, elbow: -0.3, grip: 0.3 } }; };
const alertP = t => { const w = TAU * t / 3, s = Math.sin(w); return {
  hipY: 0.08, chestPitch: -0.06, neck: i => [i <= 4 ? -0.03 : -0.01, 0.045 * s, 0], headYaw: 0.2 * s, headPitch: 0.1, jaw: 0.1 + 0.02 * Math.sin(2 * w), spines: -0.08,
  tail: i => [0, 0.1 * Math.sin(2 * w - i * 0.5) * (i / 12)],
  wing: { Front: { raise: 0.2 + 0.03 * Math.sin(2 * w), fold: 0.08 }, Rear: { raise: 0.15 + 0.03 * Math.sin(2 * w - 0.7), fold: 0.12 } }, arm: { pitch: -0.3, elbow: -0.5, out: 0.15, grip: 0.1 } }; };
const PH = { FL: 0, MR: 0.06, RL: 0.12, FR: 0.5, ML: 0.56, RR: 0.62 };          // dois tripés alternados, com pequeno atraso da frente para trás
function gaitFeet(t, T, o) {
  const feet = {};
  for (const L of LEGS) {
    const u = (((t / T + PH[L.key]) % 1) + 1) % 1; let z, y = 0, pitch = 0, toe = 0;
    if (u < o.duty) z = o.stride * (0.5 - u / o.duty);
    else { const v = (u - o.duty) / (1 - o.duty); z = o.stride * (-0.5 + sm(v)); y = o.lift * Math.sin(Math.PI * v); pitch = 0.55 * Math.sin(Math.PI * v) * (1 - v); toe = 0.4 * Math.sin(Math.PI * v); }
    feet[L.key] = { z, y, pitch, toe };
  }
  return feet;
}
const walkP = t => { const T = 1.6, w = TAU * t / T, s = Math.sin(w); return {
  hipY: -0.05 + 0.035 * Math.cos(2 * w), hipX: 0.05 * s, hipYaw: 0.035 * s, hipRoll: 0.02 * s, spineYaw: -0.06 * s, chestYaw: -0.02 * s,
  neck: i => [0.012 * Math.sin(2 * w - i * 0.4), 0.012 * Math.sin(w - i * 0.3 + 1), 0], headPitch: 0.03 * Math.sin(2 * w - 2.5), jaw: 0.05,
  tail: i => [0.01 * Math.sin(2 * w - i * 0.5), 0.11 * Math.sin(w - i * 0.5 + 2) * (0.5 + i / 14)],
  wing: { Front: { fold: 0.28, raise: 0.03 * Math.sin(2 * w), tip: 0.04 * Math.sin(2 * w - 1) }, Rear: { fold: 0.34, raise: 0.03 * Math.sin(2 * w - 0.5) } },
  arm: { elbow: -0.35, grip: 0.3, L: { pitch: -0.1 + 0.12 * s }, R: { pitch: -0.1 - 0.12 * s } }, feet: gaitFeet(t, T, { duty: 0.62, stride: 0.75, lift: 0.28 }) }; };
const runP = t => { const T = 0.9, w = TAU * t / T, s = Math.sin(w); return {
  hipY: -0.12 + 0.07 * Math.cos(2 * w + 0.5), hipPitch: 0.05 + 0.03 * Math.sin(2 * w), hipYaw: 0.05 * s, spineYaw: -0.08 * s, chestPitch: 0.04,
  neck: i => [(i <= 4 ? 0.09 : -0.07) + 0.015 * Math.sin(2 * w - i * 0.4), 0.01 * Math.sin(w - i * 0.3), 0], headPitch: -0.05, jaw: 0.16,
  tail: i => [(i >= 7 ? -0.07 : 0) + 0.02 * Math.sin(2 * w - i * 0.5), 0.09 * Math.sin(w - i * 0.55 + 2)],
  wing: { Front: { fold: 0.2, raise: 0.1 + 0.08 * Math.sin(2 * w), sweep: 0.2 }, Rear: { fold: 0.28, sweep: 0.2, raise: 0.06 * Math.sin(2 * w - 0.6) } },
  arm: { pitch: 0.2, elbow: -0.9, grip: 0.6 }, feet: gaitFeet(t, T, { duty: 0.45, stride: 1.15, lift: 0.4 }) }; };
const flyP = t => { const T = 1.2, f = TAU * t / T, f2 = f + 0.3 * Math.sin(f); return {
  hipY: 1.9 + 0.14 * Math.cos(f - 2.4), hipPitch: -0.06 + 0.02 * Math.sin(f), chestPitch: -0.03,
  neck: i => [(i <= 4 ? 0.1 : -0.07) + 0.015 * Math.sin(f - i * 0.4), 0, 0], headPitch: -0.02, jaw: 0.08,
  tail: i => [(i >= 7 ? -0.12 : -0.01) + 0.05 * Math.sin(f - 1 - i * 0.45), 0.03 * Math.sin(f - i * 0.3)],
  wing: { Front: { raise: 0.1 + 0.62 * Math.sin(f2), fore: 0.3 * Math.sin(f2 - 0.7), tip: 0.28 * Math.sin(f2 - 1.3), twist: 0.18 * Math.cos(f2), sweep: 0.05 },
    Rear: { raise: 0.05 + 0.45 * Math.sin(f2 - 0.6), fore: 0.22 * Math.sin(f2 - 1.3), tip: 0.2 * Math.sin(f2 - 1.9), twist: 0.12 * Math.cos(f2 - 0.6), sweep: 0.1 } },
  arm: { pitch: 0.3, elbow: -1.0, grip: 0.7 }, feetFollow: true, feet: { all: { y: 0.5, z: -0.45, x: -0.1, pitch: 0.6, toe: 0.4 }, R: { z: -0.6 } } }; };
const takeoffP = t => ({
  hipY: key(t, [[0, 0], [0.5, -0.5], [0.75, 0.35], [1.1, 0.2]]), hipPitch: key(t, [[0, 0], [0.5, 0.06], [0.8, -0.15]]),
  neck: i => [i <= 4 ? key(t, [[0, 0], [0.5, 0.08], [0.8, -0.03]]) : key(t, [[0, 0], [0.5, -0.08], [0.8, 0]]), 0, 0], jaw: 0.15,
  tail: i => [key(t, [[0, 0], [0.5, 0.03], [0.8, -0.06]]), 0],
  wing: { Front: { raise: key(t, [[0, 0], [0.5, 0.75], [0.8, -0.45], [1.1, 0.3]]), fold: key(t, [[0, 0.22], [0.4, 0]]), tip: key(t, [[0, 0], [0.5, -0.2], [0.75, 0.3]]) },
    Rear: { raise: key(t, [[0, 0], [0.55, 0.6], [0.85, -0.35], [1.15, 0.2]]), fold: key(t, [[0, 0.3], [0.4, 0]]) } },
  arm: { pitch: 0.1, elbow: -0.7, grip: 0.5 }, feet: { all: { toe: key(t, [[0.5, 0], [0.75, 0.5]]) } } });
const landP = t => ({
  hipY: key(t, [[0, 0.3], [0.7, 0], [0.95, -0.4], [1.6, 0]]), hipPitch: key(t, [[0, -0.25], [0.7, -0.2], [1.0, 0.05], [1.6, 0]]),
  neck: i => [i <= 4 ? key(t, [[0, 0.06], [0.95, 0.1], [1.6, 0]]) : 0, 0, 0], jaw: 0.12,
  tail: i => [key(t, [[0, -0.05], [0.95, 0.03], [1.6, 0]]), 0],
  wing: { Front: { raise: key(t, [[0, 0.7], [0.7, 0.8], [1.0, 0.1], [1.6, 0]]), fold: key(t, [[1.0, 0], [1.6, 0.22]]), tip: key(t, [[0, -0.25], [1.0, 0.1], [1.6, 0]]) },
    Rear: { raise: key(t, [[0, 0.5], [0.75, 0.6], [1.05, 0.1], [1.6, 0]]), fold: key(t, [[1.0, 0], [1.6, 0.3]]) } },
  arm: { pitch: -0.2, elbow: -0.4, grip: 0.2 } });
const roarP = t => { const coil = key(t, [[0, 0], [0.45, 1], [0.7, 0]]), out = key(t, [[0.45, 0], [0.75, 1], [2.0, 1], [2.5, 0]]), sh = Math.sin(t * 38) * out; return {
  hipY: -0.18 * coil + 0.1 * out, hipZ: -0.15 * coil + 0.2 * out, chestPitch: 0.05 * coil - 0.14 * out, spinePitch: -0.06 * out,
  neck: i => [i <= 4 ? -0.1 * coil + 0.09 * out : 0.14 * coil - 0.05 * out, 0.012 * sh, 0], headPitch: 0.15 * coil - 0.3 * out + 0.01 * sh, headRoll: 0.03 * sh, jaw: 0.08 + 0.8 * out + 0.04 * sh, spines: -0.15 * out,
  tail: i => [0.04 * out, 0.22 * out * Math.sin(t * 7 - i * 0.5) * (i / 12)],
  wing: { Front: { raise: 0.45 * out - 0.1 * coil, fold: 0.22 * (1 - out), tip: 0.1 * out + 0.03 * sh }, Rear: { raise: 0.35 * out, fold: 0.3 * (1 - out), tip: 0.03 * sh } },
  arm: { pitch: -0.1 - 0.5 * out, out: 0.5 * out, elbow: -0.3, grip: 0.3 - 0.5 * out } }; };
const biteP = t => { const back = key(t, [[0, 0], [0.3, 1], [0.42, 0]]), lunge = key(t, [[0.3, 0], [0.45, 1], [0.6, 1], [1.0, 0]]); return {
  hipZ: -0.2 * back + 0.45 * lunge, hipY: -0.1 * lunge, chestPitch: -0.05 * back + 0.1 * lunge,
  neck: i => [i <= 4 ? -0.09 * back + 0.2 * lunge : 0.1 * back - 0.08 * lunge, 0, 0], headPitch: -0.1 * back + 0.1 * lunge,
  jaw: key(t, [[0, 0.08], [0.28, 0.75], [0.44, 0.8], [0.5, 0.02], [0.7, 0.05], [1.1, 0.08]]),
  tail: i => [0.03 * lunge, 0.04 * lunge * Math.sin(i * 0.6)],
  wing: { Front: { raise: 0.25 * back + 0.1 * lunge, fold: 0.22 - 0.1 * lunge, sweep: 0.25 * lunge }, Rear: { raise: 0.15 * back, fold: 0.3, sweep: 0.2 * lunge } },
  arm: { pitch: -0.1 - 0.5 * lunge, elbow: -0.3 - 0.2 * lunge, grip: 0.3 + 0.4 * lunge } }; };
const whipP = t => { const ant = tt => key(tt, [[0, 0], [0.35, 1], [0.55, 0]]), pulse = tt => key(tt, [[0.35, 0], [0.62, 1], [0.85, -0.35], [1.15, 0.1], [1.45, 0]]), body = key(t, [[0.35, 0], [0.7, 1], [1.0, 0.6], [1.5, 0]]); return {
  hipYaw: -0.18 * ant(t) + 0.32 * body, hipY: -0.1 * body, spineYaw: -0.1 * ant(t) + 0.12 * body,
  neck: i => [0, 0.03 * ant(t) - 0.045 * body, 0], headYaw: -0.15 * body, jaw: 0.1 + 0.2 * body,
  tail: i => { const d = t - i * 0.028; return [-0.05 * pulse(d) * (i >= 7 ? 1 : 0.2), (-0.1 * ant(d) + 0.2 * pulse(d)) * (0.6 + i / 12)]; },
  wing: { Front: { raise: 0.15 * body, fold: 0.22, L: { raise: 0.3 * body }, R: { raise: 0.05 * body } }, Rear: { raise: 0.2 * body, fold: 0.25 } }, arm: { pitch: -0.2, elbow: -0.4, grip: 0.4 } }; };
const torrentP = t => { const prep = key(t, [[0, 0], [0.5, 1], [0.75, 0]]), fire = key(t, [[0.6, 0], [0.85, 1], [2.0, 1], [2.5, 0]]), vib = Math.sin(t * 45) * fire; return {
  hipY: 0.08 * prep - 0.15 * fire, hipZ: 0.1 * prep - 0.14 * fire, chestPitch: -0.1 * prep + 0.03 * fire,
  neck: i => [i <= 4 ? -0.08 * prep + 0.16 * fire : 0.1 * prep - 0.02 * fire, 0.004 * vib, 0], headPitch: 0.1 * prep + 0.12 * fire + 0.008 * vib, jaw: 0.04 + 0.55 * fire + 0.03 * vib, spines: -0.12 * fire,
  tail: i => [(i >= 7 ? -0.1 : 0.01) * fire + 0.02 * prep, 0.03 * fire * Math.sin(t * 6 - i * 0.6)],
  wing: { Front: { raise: 0.35 * prep + 0.25 * fire, fold: 0.22 * (1 - Math.max(prep, fire)), sweep: 0.3 * fire, tip: 0.02 * vib }, Rear: { raise: 0.2 * prep + 0.15 * fire, fold: 0.3 * (1 - fire), sweep: 0.25 * fire } },
  arm: { pitch: -0.3 * fire, out: 0.25 * fire, elbow: -0.5, grip: 0.5 } }; };
const whirlP = t => { const ch = key(t, [[0, 0], [0.6, 1], [2.4, 1], [3.0, 0]]), a = TAU * t * 0.9; return {
  hipY: -0.3 * ch, chestPitch: 0.05 * ch,
  neck: i => [(i <= 4 ? 0.07 : 0.02) * ch + 0.03 * ch * Math.sin(a), 0.035 * ch * Math.cos(a), 0], headPitch: 0.25 * ch, jaw: 0.08 + 0.25 * ch,
  tail: i => [0.03 * ch * Math.sin(a - i * 0.5), 0.12 * ch * Math.cos(a - i * 0.5)],
  wing: { Front: { raise: -0.35 * ch, fold: 0.22 * (1 - ch), sweep: -0.1 * ch, tip: 0.15 * ch * Math.sin(a - 1), L: { tip: 0.15 * ch * Math.sin(a + 2) } }, Rear: { raise: -0.25 * ch, fold: 0.3 * (1 - ch), tip: 0.12 * ch * Math.sin(a - 2) } },
  arm: { pitch: -0.1 - 0.8 * ch, out: 0.7 * ch, elbow: -0.3, grip: 0.3 - 0.5 * ch } }; };
const wallP = t => { const rear = key(t, [[0, 0], [0.6, 1], [1.2, 1], [1.5, 0]]), slam = key(t, [[1.2, 0], [1.5, 1], [1.9, 0.6], [2.4, 0]]); return {
  hipPitch: -0.28 * rear, spinePitch: -0.12 * rear, hipY: -0.25 * slam, chestPitch: 0.08 * slam,
  neck: i => [i <= 4 ? 0.07 * rear + 0.04 * slam : 0.02 * rear, 0, 0], headPitch: 0.2 * rear, jaw: 0.08 + 0.45 * rear,
  tail: i => [i <= 4 ? 0.075 * rear : 0, 0],            // a cauda compensa a inclinação do quadril e fica apoiada no chão
  wing: { Front: { raise: 0.65 * rear - 0.5 * slam, fold: 0.22 * (1 - Math.max(rear, slam)), tip: -0.2 * rear + 0.3 * slam }, Rear: { raise: 0.5 * rear - 0.4 * slam, fold: 0.3 * (1 - Math.max(rear, slam)) } },
  arm: { pitch: -0.1 - 1.1 * rear - 0.3 * slam, out: 0.4 * rear, elbow: -0.3, grip: 0.3 - 0.5 * rear },
  feet: { F: { y: 1.0 * rear, z: 0.35 * rear, pitch: 0.35 * rear, toe: 0.3 * rear } } }; };
const recoverP = t => { const w = key(t, [[0, 0], [0.25, 1], [0.6, 0.9], [1.4, 0]]), pant = Math.sin(t * 9); return {
  hipY: -0.4 * w, hipPitch: 0.08 * w, hipRoll: 0.04 * w * pant, chestPitch: 0.1 * w + 0.02 * w * pant,
  neck: i => [(i <= 4 ? 0.12 : 0.03) * w, 0.02 * w * Math.sin(t * 4), 0], headPitch: 0.1 * w, jaw: 0.08 + 0.25 * w + 0.05 * w * pant,
  tail: i => [0.02 * w, 0.03 * w * Math.sin(t * 4 - i * 0.5)],
  wing: { Front: { raise: -0.35 * w, fold: 0.22 - 0.1 * w, tip: -0.1 * w }, Rear: { raise: -0.28 * w, fold: 0.3 - 0.1 * w } }, arm: { pitch: -0.1 + 0.2 * w, elbow: -0.3, grip: 0.3 }, feet: { all: { x: 0.1 * w } } }; };
const staggerP = t => { const k = key(t, [[0, 0], [0.1, 1], [0.3, 0.5], [0.6, 0]]); return {
  hipZ: -0.3 * k, hipX: 0.12 * k, hipRoll: 0.1 * k, chestPitch: -0.1 * k,
  neck: i => [-0.07 * k, 0.05 * k, 0], headPitch: -0.2 * k, headRoll: 0.2 * k, jaw: 0.08 + 0.4 * k,
  tail: i => [0.05 * k, -0.1 * k * (i / 12)], wing: { Front: { raise: 0.3 * k, tip: 0.2 * k, fold: 0.22 }, Rear: { raise: 0.2 * k, fold: 0.3 } }, arm: { pitch: -0.1 - 0.4 * k, out: 0.3 * k, elbow: -0.3, grip: 0.3 - 0.4 * k } }; };
const defeatP = t => { const rise = key(t, [[0, 0], [0.5, 1], [1.0, 0]]), fl = key(t, [[0.7, 0], [1.7, 1]]), fall = fl * fl * (2 - fl), nk = key(t, [[1.0, 0], [2.2, 1]]), bounce = 0.08 * Math.sin(Math.PI * key(t, [[1.6, 0], [2.1, 1]])); return {
  hipY: 0.1 * rise - 1.5 * fall + bounce, hipRoll: 0.2 * fall, hipX: 0.3 * fall, chestPitch: 0.1 * fall, spineRoll: 0.08 * fall,
  neck: i => [i <= 4 ? -0.06 * rise + 0.4 * nk * nk : -0.04 * rise - 0.1 * nk, 0.05 * nk, 0], headPitch: -0.25 * rise - 1.0 * nk, headRoll: 0.45 * nk, jaw: 0.08 + 0.7 * rise + 0.2 * nk,
  tail: i => [-0.02 * fall * (i >= 7 ? 3 : 0.5), 0.05 * fall],
  wing: { Front: { raise: 0.3 * rise - 0.95 * fall, fold: 0.22 * (1 - fall) + 0.1 * fall, tip: -0.25 * fall }, Rear: { raise: 0.2 * rise - 0.8 * fall, fold: 0.3 * (1 - fall) + 0.12 * fall, tip: -0.2 * fall } },
  arm: { pitch: -0.1 + 0.5 * fall, out: 0.4 * fall, elbow: -0.3 + 0.2 * fall, grip: 0.3 }, feet: { all: { x: 0.35 * fall, splay: 0.8 * fall } } }; };

const IDLE0 = applyPose(idleP(0)), FLY0 = applyPose(flyP(0));
const shot = (fn, T, tin = 0.15, tout = 0.3) => t => blend(IDLE0, applyPose(fn(t)), Math.min(sm(t / tin), tout ? sm((T - t) / tout) : 1));   // ação única: sai do parado e volta a ele
const CLIPS = [
  ['Idle_Breathing', 4, t => applyPose(idleP(t))],
  ['Idle_Alert', 3, t => applyPose(alertP(t))],
  ['Walk', 1.6, t => applyPose(walkP(t))],
  ['Run', 0.9, t => applyPose(runP(t))],
  ['Takeoff', 1.5, t => blend(blend(IDLE0, applyPose(takeoffP(t)), sm(t / 0.15)), applyPose(flyP(((t - 1.5) % 1.2 + 1.2) % 1.2)), sm((t - 0.7) / 0.6))],
  ['Fly', 1.2, t => applyPose(flyP(t))],
  ['Land', 1.6, t => blend(blend(applyPose(flyP(t % 1.2)), applyPose(landP(t)), sm((t - 0.15) / 0.55)), IDLE0, sm((t - 1.3) / 0.3))],
  ['Roar', 2.6, shot(roarP, 2.6)],
  ['Bite_Attack', 1.1, shot(biteP, 1.1, 0.1, 0.2)],
  ['Tail_Whip', 1.5, shot(whipP, 1.5)],
  ['Water_Torrent', 2.6, shot(torrentP, 2.6)],
  ['Whirlpool', 3.0, shot(whirlP, 3.0)],
  ['Water_Wall', 2.4, shot(wallP, 2.4)],
  ['Heavy_Attack_Recover', 1.4, shot(recoverP, 1.4)],
  ['Stagger', 0.6, shot(staggerP, 0.6, 0.05, 0.2)],
  ['Defeat', 3.0, shot(defeatP, 3.0, 0.15, 0)],
];


// ---------- escrita do GLB ----------
const chunks = []; let off = 0; const views = [], accessors = [];
function view(buf, target) { const p = (4 - off % 4) % 4; if (p) { chunks.push(Buffer.alloc(p)); off += p; } views.push({ buffer: 0, byteOffset: off, byteLength: buf.length, ...(target ? { target } : {}) }); chunks.push(Buffer.from(buf)); off += buf.length; return views.length - 1; }
function acc(typed, type, o = {}) {
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type], ct = typed instanceof Float32Array ? 5126 : typed instanceof Uint16Array ? 5123 : 5125;
  const a = { bufferView: view(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength), o.target), componentType: ct, count: typed.length / n, type };
  if (o.minmax) { a.min = Array(n).fill(Infinity); a.max = Array(n).fill(-Infinity); for (let i = 0; i < typed.length; i++) { a.min[i % n] = Math.min(a.min[i % n], typed[i]); a.max[i % n] = Math.max(a.max[i % n], typed[i]); } }
  accessors.push(a); return accessors.length - 1;
}
const primitives = [{ attributes: { POSITION: acc(M.P, 'VEC3', { target: 34962, minmax: true }), NORMAL: acc(M.N, 'VEC3', { target: 34962 }), TEXCOORD_0: acc(M.UV, 'VEC2', { target: 34962 }),
  JOINTS_0: acc(JI, 'VEC4', { target: 34962 }), WEIGHTS_0: acc(JW, 'VEC4', { target: 34962 }) }, indices: acc(M.I, 'SCALAR', { target: 34963 }), material: 0 }];
const imageView = view(M.image);
const ibm = new Float32Array(bones.length * 16);
bones.forEach((b, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.pos.x, -b.pos.y, -b.pos.z, 1], i * 16));
const ibmAcc = acc(ibm, 'MAT4');
const nodes = bones.map((b, i) => { const n = { name: b.name, translation: restLocal[i].toArray() }, ch = bones.filter(c => c.parent === i).map(c => c.i); if (ch.length) n.children = ch; return n; });
nodes.push({ name: 'GuardiaoDoBosque', mesh: 0, skin: 0 });

const FPS = 30, animations = [], round = v => Math.round(v * 1e5) / 1e5;
for (const [name, T, fn] of CLIPS) {
  const n = Math.round(T * FPS), times = new Float32Array(n + 1), frames = [];
  for (let k = 0; k <= n; k++) { times[k] = round(k * T / n); frames.push(fn(k * T / n)); }
  const tAcc = acc(times, 'SCALAR', { minmax: true }), t0 = acc(new Float32Array([0]), 'SCALAR', { minmax: true }), samplers = [], channels = [];
  const add = (node, pathName, values, type, single) => { samplers.push({ input: single ? t0 : tAcc, output: acc(values, type), interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node, path: pathName } }); };
  const hv = new Float32Array((n + 1) * 3); frames.forEach((f, k) => hv.set(f.hip.toArray(), k * 3)); add(B.Hips.i, 'translation', hv, 'VEC3');
  for (let i = 0; i < bones.length; i++) {
    const qs = frames.map(f => f.q[i]); let moving = false, ident = true;
    for (let k = 0; k < qs.length; k++) { if (k && qs[k].dot(qs[k - 1]) < 0) qs[k].set(-qs[k].x, -qs[k].y, -qs[k].z, -qs[k].w); if (Math.abs(qs[k].dot(qs[0])) < 0.999999) moving = true; if (Math.abs(qs[k].w) < 0.999999) ident = false; }
    if (ident) continue;                                             // osso em descanso neste clipe: sem trilha
    const src = moving ? qs : [qs[0]], out = new Float32Array(src.length * 4);
    src.forEach((q, k) => out.set([q.x, q.y, q.z, q.w], k * 4)); add(i, 'rotation', out, 'VEC4', !moving);
  }
  animations.push({ name, samplers, channels });
}
const json = {
  asset: { version: '2.0', generator: 'Feralis tools/build-guardiao.js' },
  extras: { personagem: 'Guardião do Bosque', autoria: 'Original do projeto Feralis: malha e textura geradas a partir da arte do personagem; esqueleto, pesos e animações por código', anatomia: '6 pernas, 4 asas, cauda de 12 segmentos' },
  scene: 0, scenes: [{ name: 'Guardiao', nodes: [0, bones.length] }], nodes,
  meshes: [{ name: 'GuardiaoDoBosque', primitives }],
  skins: [{ name: 'Esqueleto', joints: bones.map(b => b.i), inverseBindMatrices: ibmAcc, skeleton: 0 }],
  materials: [{ name: 'Pele', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.55 } }],
  textures: [{ source: 0, sampler: 0 }], images: [{ bufferView: imageView, mimeType: M.mime }], samplers: [{ magFilter: 9729, minFilter: 9987 }],
  animations, accessors, bufferViews: views, buffers: [{ byteLength: 0 }],
};
let bin = Buffer.concat(chunks); if (bin.length % 4) bin = Buffer.concat([bin, Buffer.alloc(4 - bin.length % 4)]);
json.buffers[0].byteLength = bin.length;
let js = Buffer.from(JSON.stringify(json)); if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - js.length % 4, 0x20)]);
const head = Buffer.alloc(12); head.writeUInt32LE(0x46546C67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
const h1 = Buffer.alloc(8); h1.writeUInt32LE(js.length, 0); h1.writeUInt32LE(0x4E4F534A, 4);
const h2 = Buffer.alloc(8); h2.writeUInt32LE(bin.length, 0); h2.writeUInt32LE(0x004E4942, 4);
const outFile = path.join(__dirname, '..', 'assets', 'guardiao-bosque', 'guardiao-bosque.glb');
fs.writeFileSync(outFile, Buffer.concat([head, h1, js, h2, bin]));
console.log(`${path.relative(process.cwd(), outFile)}: ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB, ${bones.length} ossos, ${NV} vértices, ${M.I.length / 3} triângulos, ${CLIPS.length} clipes`);
