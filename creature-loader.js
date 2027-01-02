// Carregador de modelos da biblioteca de personagens (renderização; os dados ficam em library.js).
// Um molde por personagem, carregado sob demanda e clonado para cada criatura em cena.
// Uso: const lib = createCreatureLoader({ THREE, GLTFLoader, SkeletonUtils, records });
//      const inst = await lib.makeInstance('mushnub');   // { root, mixer, set, fly, fit, placeholder }

// Nomes de clipe reconhecidos para cada ação do jogo, em ordem de preferência.
// Um registro pode fixar os nomes com model.animations = { idle: 'NomeDoClipe', ... }.
const CLIP_GUESS = {
  idle:   [/^idle$/i, /^flying_idle$/i, /defaultwait\d*_loop$/i, /idle|stand|breath/i],
  walk:   [/^walk$/i, /^fast_flying$/i, /walk|move|fly/i],
  run:    [/^run$/i, /^walk$/i, /^fast_flying$/i, /run|sprint/i],
  jump:   [/^jump$/i],
  attack: [/^bite_front$/i, /^punch$/i, /^headbutt$/i, /attack|bite|slash|strike/i],
  hit:    [/^hitrec(ie|ei)ve$/i, /^hitreact$/i, /hit|hurt|damage/i],
  death:  [/^death$/i, /death|die|faint/i, /down\d*_start$/i],
};
const ONCE = ['jump', 'attack', 'hit', 'death'];

// dracoLoader / meshoptDecoder são opcionais: habilitam GLBs com geometria comprimida (KHR_draco_mesh_compression,
// EXT_meshopt_compression). Texturas WebP (EXT_texture_webp) já são lidas pelo GLTFLoader.
export function createCreatureLoader({ THREE, GLTFLoader, SkeletonUtils, records, onState, dracoLoader, meshoptDecoder, flies = () => false, maxTexture = 1024, maxParallel = 4, shadowTris = 40000, maxTris = 0, fluo = null,
  simplifierUrl = 'https://unpkg.com/meshoptimizer@0.22.0/meshopt_simplifier.module.js' }) {
  // Orçamento de triângulos por modelo (maxTris; 0 = sem limite). A biblioteca tem modelos de 100 a 400 mil triângulos (malhas
  // escaneadas, sem esqueleto) no meio de uma maioria de 5 mil: três deles na tela eram três quartos de tudo o que a placa desenhava.
  // Quem passa do orçamento é simplificado uma vez, ao carregar o molde: só a lista de triângulos é trocada (os vértices, as texturas,
  // os pesos do esqueleto e as animações continuam os mesmos), então vale também para malha com ossos. O simplificador (meshoptimizer,
  // em WebAssembly) só é baixado quando aparece o primeiro modelo acima do orçamento; se não der para baixar, o modelo segue como veio.
  const depthSkin = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  let simplifier = null;
  const getSimplifier = () => simplifier ??= import(/* webpackIgnore: true */ simplifierUrl).then(async m => { await m.MeshoptSimplifier.ready; return m.MeshoptSimplifier.supported ? m.MeshoptSimplifier : null; }).catch(() => null);
  async function slimMeshes(scene, tris) {
    if (!(maxTris > 0) || tris <= maxTris) return 0;
    const lib = await getSimplifier(); if (!lib) return 0;
    const ratio = maxTris / tris, done = new Set(), meshes = []; let cut = 0;
    scene.traverse(o => { if (o.isMesh) meshes.push(o); });
    for (const o of meshes) {
      const g = o.geometry, P = g.attributes.position;
      if (!P || !g.index || g.groups.length || done.has(g)) continue;      // sem índice não há vértice compartilhado para juntar
      done.add(g);
      const n = g.index.count; if (n < 1800) continue;                     // peça pequena (olho, dente): fica inteira
      const pos = new Float32Array(P.count * 3);
      for (let i = 0; i < P.count; i++) { pos[i * 3] = P.getX(i); pos[i * 3 + 1] = P.getY(i); pos[i * 3 + 2] = P.getZ(i); }
      const idx = g.index.array instanceof Uint32Array ? g.index.array : Uint32Array.from(g.index.array);
      try {
        const [out] = lib.simplify(idx, pos, 3, Math.max(600, Math.floor(n * ratio / 3) * 3), 1);
        if (out.length && out.length < n) { g.setIndex(new THREE.BufferAttribute(out, 1)); cut += (n - out.length) / 3; }
      } catch { /* esta peça não simplificou: segue como veio */ }
      await new Promise(r => setTimeout(r, 0));                            // devolve o quadro entre uma peça e outra
    }
    return Math.round(cut);
  }
  // fila de carregamento: poucos arquivos por vez, para a chegada de muitas criaturas novas não travar o jogo
  let active = 0; const waiting = [];
  const slot = () => new Promise(res => { if (active < maxParallel) { active++; res(); } else waiting.push(res); });
  const free = () => { const next = waiting.shift(); if (next) next(); else active--; };
  // texturas maiores que maxTexture são reduzidas ao carregar (memória de vídeo e tempo de envio à placa)
  function shrinkTextures(scene) {
    const seen = new Set(); let n = 0;
    scene.traverse(o => { for (const m of [].concat(o.material || [])) for (const t of Object.values(m)) {
      if (!t?.isTexture || seen.has(t) || !t.image) continue; seen.add(t);
      const w = t.image.width, h = t.image.height, k = maxTexture / Math.max(w, h);
      if (!(k < 1) || typeof document === 'undefined') continue;
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      try { c.getContext('2d').drawImage(t.image, 0, 0, c.width, c.height); t.image.close?.(); t.image = c; t.needsUpdate = true; n++; } catch { /* não deu para reduzir esta textura: ela segue como veio */ }
    } });
    return n;
  }
  const gltfLoader = new GLTFLoader();
  if (dracoLoader) gltfLoader.setDRACOLoader(dracoLoader);
  if (meshoptDecoder) gltfLoader.setMeshoptDecoder(meshoptDecoder);
  const templates = new Map();          // id -> Promise<molde>
  const states = new Map();             // id -> { state: 'idle'|'loading'|'ready'|'error', error?, clips? }
  const setState = (id, s) => { states.set(id, s); onState?.(id, s); };
  const stateOf = id => states.get(id) || { state: 'idle' };

  function pickClips(clips, overrides = {}) {
    const byName = new Map(clips.map(c => [c.name.split('|').pop(), c]));
    const out = {};
    for (const action of Object.keys(CLIP_GUESS)) {
      if (overrides[action]) { out[action] = byName.get(overrides[action]) || clips.find(c => c.name === overrides[action]); continue; }
      for (const re of CLIP_GUESS[action]) {
        const hit = [...byName.keys()].find(n => re.test(n));
        if (hit) { out[action] = byName.get(hit); break; }
      }
    }
    return out;
  }

  // Conserta materiais que o jogo não consegue mostrar direito. O jogo não usa mapa de ambiente, e um material
  // metálico sem ambiente para refletir sai cinza-escuro mesmo tendo textura; por isso o metal é desligado.
  // Também lê a cor/textura de KHR_materials_pbrSpecularGlossiness (o GLTFLoader atual ignora essa extensão)
  // e aplica texturas externas listadas em model.textures a materiais que ficaram sem nenhuma.
  // Fluorescência noturna. De noite (fluo.value > 0, quem manda é o jogo), as cores vivas de detalhe de cada criatura acendem com luz própria:
  // penas, cristas, enfeites, marcas, chamas. "Detalhe" é o ponto de cor saturada que destoa da cor dominante do corpo, então o corpo em
  // si não acende (a criatura não vira uma lâmpada) e não é preciso marcar nada modelo por modelo. A exceção são as peças que o próprio
  // modelo chama de fogo ou raio: essas acendem inteiras, mesmo tendo a cor do corpo (a chama laranja de um monstro laranja). A cor dominante é medida uma vez, ao
  // carregar o modelo (média das texturas, pesada pelo tamanho de cada peça). A conta é feita no sombreador: não custa nada por criatura.
  const fluoCv = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const FLUO_HOT = /fire|flame|hono|lightning|thunder|spark/i;
  function fluoMaterials(mats) {
    const proto = THREE.Material.prototype, sum = [0, 0, 0]; let tot = 0;
    if (fluoCv) { fluoCv.width = fluoCv.height = 16; }
    const cx = fluoCv && fluoCv.getContext('2d', { willReadFrequently: true }), col = new THREE.Color();
    for (const [m, o] of mats) {
      const w = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) || 1; let r = 1, g = 1, b = 1;
      const img = m.map && m.map.image;
      if (cx && img && img.width) try {
        cx.clearRect(0, 0, 16, 16); cx.drawImage(img, 0, 0, 16, 16);
        const d = cx.getImageData(0, 0, 16, 16).data; let n = 0, R = 0, G = 0, B = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 100) { R += d[i]; G += d[i + 1]; B += d[i + 2]; n++; }
        if (n) { col.setRGB(R / n / 255, G / n / 255, B / n / 255, THREE.SRGBColorSpace); r = col.r; g = col.g; b = col.b; }
      } catch { /* textura que o navegador não deixa ler: fica a cor do material */ }
      if (m.color) { r *= m.color.r; g *= m.color.g; b *= m.color.b; }
      sum[0] += r * w; sum[1] += g * w; sum[2] += b * w; tot += w;
    }
    const dom = new THREE.Color(sum[0] / tot, sum[1] / tot, sum[2] / tot);
    for (const [m, o] of mats) {
      if (!m.isMeshStandardMaterial && !m.isMeshPhongMaterial && !m.isMeshLambertMaterial) continue;
      const hot = FLUO_HOT.test((m.name || '') + ' ' + (o.name || '')) ? 1 : 0, prev = m.onBeforeCompile, base = m.customProgramCacheKey === proto.customProgramCacheKey ? '' : m.customProgramCacheKey();
      m.customProgramCacheKey = () => 'fluo+' + base;
      m.onBeforeCompile = (sh, r) => {
        prev.call(m, sh, r); sh.uniforms.uFluo = fluo; sh.uniforms.uFluoDom = { value: dom }; sh.uniforms.uFluoHot = { value: hot };
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFluo, uFluoHot; uniform vec3 uFluoDom;').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          { vec3 fc = diffuseColor.rgb; float fmx = max(fc.r, max(fc.g, fc.b)), fmn = min(fc.r, min(fc.g, fc.b)), fdm = max(uFluoDom.r, max(uFluoDom.g, uFluoDom.b));
            float fsat = (fmx - fmn) / max(fmx, 0.001), fdif = length(fc / max(fmx, 0.001) - uFluoDom / max(fdm, 0.001));      // saturação, e quanto a cor destoa da dominante do corpo
            totalEmissiveRadiance += fc * (mix(smoothstep(0.45, 0.8, fsat) * smoothstep(0.3, 0.6, fdif), 1.0, uFluoHot) * smoothstep(0.1, 0.35, fmx) * uFluo); }`);
      };
    }
  }
  async function repairMaterials(gltf, rec) {
    const json = gltf.parser.json, seen = new Set(), fixes = new Set();
    const mats = [];
    gltf.scene.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) if (m && !seen.has(m)) { seen.add(m); mats.push([m, o]); } });
    for (const [m] of mats) {
      const def = json.materials?.[gltf.parser.associations.get(m)?.materials];
      const sg = def?.extensions?.KHR_materials_pbrSpecularGlossiness;
      if (sg && !m.map) {
        if (sg.diffuseFactor) { m.color?.setRGB(sg.diffuseFactor[0], sg.diffuseFactor[1], sg.diffuseFactor[2], THREE.LinearSRGBColorSpace); if (sg.diffuseFactor[3] < 1) m.opacity = sg.diffuseFactor[3]; }
        if (sg.diffuseTexture) { const t = await gltf.parser.getDependency('texture', sg.diffuseTexture.index); t.colorSpace = THREE.SRGBColorSpace; m.map = t; }
        if ('roughness' in m) m.roughness = 1 - (sg.glossinessFactor ?? 1) * 0.6;
        fixes.add('specular-glossiness');
      }
      if (m.metalness > 0 || m.metalnessMap) { m.metalness = 0; m.metalnessMap = null; fixes.add('metal desligado'); }
      // Transparente e de dupla face: o Three desenha a malha duas vezes (costas, depois frente) e, a cada quadro, marca o material
      // para refazer o programa nas duas. Num passe só o custo some; a diferença é a ordem das faces dentro da própria peça.
      if (m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true;
      m.needsUpdate = true;
    }
    const extra = rec.model.textures;
    if (extra && (Array.isArray(extra) ? extra.length : Object.keys(extra).length)) {
      const tl = new THREE.TextureLoader();
      for (const [m, o] of mats) {
        if (m.map) continue;
        const file = Array.isArray(extra) ? extra[0] : (extra[m.name] || extra[o.name] || extra['*']);
        if (!file) continue;
        const t = await tl.loadAsync(file); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping;
        m.map = t; m.color?.set(0xffffff); m.needsUpdate = true; fixes.add('textura externa');
      }
    }
    if (fluo) fluoMaterials(mats);
    // "colored": materiais com textura, cor por vértice ou cor própria; os demais saem brancos/cinza na tela
    let textured = 0, vcolor = 0, colored = 0;
    for (const [m, o] of mats) {
      if (m.map) { textured++; colored++; } else if (m.vertexColors && o.geometry.attributes.color) { vcolor++; colored++; }
      else if (m.color && Math.max(m.color.r, m.color.g, m.color.b) - Math.min(m.color.r, m.color.g, m.color.b) > 0.04 || m.color && Math.max(m.color.r, m.color.g, m.color.b) < 0.5) colored++;
    }
    return { mats: mats.length, textured, vcolor, colored, images: (json.images || []).length, fixes: [...fixes] };
  }

  // Esqueleto sem clipes: classifica os ossos pelo nome (perna, braço, cauda, asa, cabeça) e guarda, para cada um,
  // os eixos do personagem (lateral, frente, cima) no espaço do osso pai. Assim o movimento não depende de como
  // o esqueleto foi orientado por quem fez o modelo. Braços em pose T/A ganham um ângulo de descanso para baixo.
  const KIND = [['tail', /tail|shippo|cauda/], ['wing', /wing|hane|asa(?![a-z])/], ['leg', /thigh|leg|femur|foot|feet|knee|calf|shin|ashi|perna/],
    ['arm', /shoulder|clavicle|arm|hand|elbow|ude|kata|braco/], ['head', /head|neck|kubi|atama/], ['feeler', /feeler|fin(?![a-z])|ear(?![a-z])/]];
  const kindOf = o => { if (!o?.isBone) return null; const n = o.name.toLowerCase().replace(/armature/g, ''); for (const [k, re] of KIND) if (re.test(n)) return k; return null; };
  function buildAuto(scene, c, size, flier, slender) {
    const nodes = []; scene.traverse(o => nodes.push(o));
    const list = [], wp = new THREE.Vector3(), cp = new THREE.Vector3(), pq = new THREE.Quaternion();
    // Meia-largura do tronco numa faixa de altura: o ponto mais afastado do centro entre os vértices presos a ossos do corpo
    // (fora braços, asas, apêndices, cauda e cabeça). Serve para o braço em descanso nunca entrar no corpo.
    const limbOf = b => { for (let p = b; p; p = p.parent) { const k = kindOf(p); if (k && k !== 'leg') return true; } return false; };
    const tv = new THREE.Vector3();
    const torsoHalf = (y0, y1) => {
      let half = 0;
      for (const m of nodes) {
        const g = m.isSkinnedMesh && m.geometry, P = g && g.attributes.position, SI = g && g.attributes.skinIndex, SW = g && g.attributes.skinWeight;
        if (!P || !SI || !SW) continue;
        const limb = m.skeleton.bones.map(limbOf), step = Math.max(1, Math.floor(P.count / 6000));
        for (let i = 0; i < P.count; i += step) {
          let bi = SI.getX(i), bw = SW.getX(i);
          if (SW.getY(i) > bw) { bw = SW.getY(i); bi = SI.getY(i); } if (SW.getZ(i) > bw) { bw = SW.getZ(i); bi = SI.getZ(i); } if (SW.getW(i) > bw) bi = SI.getW(i);
          if (limb[bi]) continue;
          m.getVertexPosition(i, tv).applyMatrix4(m.matrixWorld);      // posição já com o esqueleto aplicado: em alguns modelos a malha crua está em outra escala e o tronco saía largo demais (braço preso em T)
          if (tv.y >= y0 && tv.y <= y1) half = Math.max(half, Math.abs(tv.x - c.x));
        }
      }
      return half;
    };
    // Corpo radial (estrela): as "pernas" saem abertas para os lados em vez de descer. Nesse corpo os "braços" são pontas
    // iguais às outras e ficam como o modelo foi feito — não descem para a posição de descanso de quem tem ombros.
    let legsN = 0, splayed = 0;
    for (const o of nodes) {
      if (kindOf(o) !== 'leg' || kindOf(o.parent) === 'leg') continue;
      const k = o.children.find(q => q.isBone); if (!k) continue;
      o.getWorldPosition(wp); k.getWorldPosition(cp).sub(wp).normalize();
      legsN++; if (Math.abs(cp.x) > 0.45) splayed++;
    }
    const radial = legsN >= 2 && splayed === legsN;
    nodes.forEach((o, index) => {
      const kind = kindOf(o); if (!kind) return;
      const chainRoot = kindOf(o.parent) !== kind;
      if (!chainRoot && kind !== 'tail') return;                 // membros: só a raiz da cadeia; cauda: todos os ossos
      if (kind === 'arm' && /shoulder|clavicle|kata/i.test(o.name)) {      // a raiz é a clavícula: o braço gira no ombro de verdade (o osso seguinte), não lá dentro do tronco
        const up = o.children.find(k => k.isBone && kindOf(k) === 'arm' && k.children.some(q => q.isBone));
        if (up) { o = up; index = nodes.indexOf(up); }
      }
      let depth = 0; for (let p = o.parent; kindOf(p) === kind; p = p.parent) depth++;
      o.getWorldPosition(wp); o.parent.getWorldQuaternion(pq).invert();
      const named = /^(L[A-Z_]|left)/i.test(o.name) && !/^l[a-z]/.test(o.name) ? 1 : /^(R[A-Z_]|right)/i.test(o.name) && !/^r[a-z]/.test(o.name) ? -1 : 0;   // LFeeler1, RArm, Left_wing…
      const side = Math.abs(wp.x - c.x) < size.x * 0.03 ? (kind === 'feeler' || kind === 'wing' ? named : 0) : Math.sign(wp.x - c.x), front = wp.z > c.z + size.z * 0.12;
      const e = { index, kind, depth, side, ear: /ear/i.test(o.name), rest: o.quaternion.clone(), relax: 0,
        L: new THREE.Vector3(1, 0, 0).applyQuaternion(pq), F: new THREE.Vector3(0, 0, 1).applyQuaternion(pq), U: new THREE.Vector3(0, 1, 0).applyQuaternion(pq) };
      const child = o.children.find(k => k.isBone);
      if (kind === 'arm' && child && !radial) {
        child.getWorldPosition(cp).sub(wp).normalize();
        if (Math.abs(cp.y) < 0.5 && Math.abs(cp.x) > 0.55) {
          // desce até ~65° abaixo da horizontal, mas só até onde a mão ainda fica do lado de fora do tronco (corpos largos ou barrigudos)
          let len = 0, tip = o, a = new THREE.Vector3(), b = new THREE.Vector3();
          for (let k = child; k; k = k.children.find(q => q.isBone)) { tip.getWorldPosition(a); k.getWorldPosition(b); len += a.distanceTo(b); tip = k; }
          const px = Math.abs(wp.x - c.x), need = torsoHalf(wp.y - len, wp.y + len * 0.1) + len * 0.18;
          const maxDown = len > 0 ? Math.acos(Math.max(-1, Math.min(1, (need - px) / len))) : 1.15, down = Math.min(1.15, maxDown);
          e.relax = -Math.sign(cp.x) * Math.max(0, down - Math.asin(Math.max(-1, Math.min(1, -cp.y))));
        }
      }
      e.phase = kind === 'leg' ? ((side > 0) !== front ? 0 : 1) : side > 0 ? 1 : 0;
      list.push(e);
    });
    // "Feeler" é o nome genérico de apêndice nesses esqueletos (asa, nadadeira, orelha, antena). Num voador sem osso
    // chamado de asa, os apêndices laterais (fora as orelhas) são as asas.
    if (flier && !list.some(e => e.kind === 'wing')) for (const e of list) if (e.kind === 'feeler' && e.side && !e.ear) e.kind = 'wing';
    // Aves: a asa é o próprio braço. Vale para voador de envergadura larga (asas abertas) que ainda ficou sem asa.
    if (flier && size.x > size.y * 1.2 && !list.some(e => e.kind === 'wing')) for (const e of list) if (e.kind === 'arm' && e.relax) e.kind = 'wing';
    // Corpo de cobra: criatura esguia, sem pernas, com uma cadeia de ossos ao longo do corpo (espinha, cauda, pescoço ou
    // ossos numerados). Cada osso da cadeia recebe uma onda que corre da cabeça para a cauda: o corpo serpenteia em vez de ficar rígido.
    let snake = false;
    if (slender && !list.some(e => e.kind === 'leg')) {
      const segRe = /spine|tail|neck|bone[_ .]?\d+|body|seg|hips|waist/, clean = o => o.name.toLowerCase().replace(/armature/g, '');
      const segs = nodes.map((o, index) => ({ o, index })).filter(n => n.o.isBone && segRe.test(clean(n.o)) && !/^end/.test(clean(n.o)));
      if (segs.length >= 8) {
        snake = true;
        const a = new THREE.Vector3(), b = new THREE.Vector3(), pq2 = new THREE.Quaternion();
        for (const { o, index } of segs) {
          let e = list.find(x => x.index === index);
          if (!e) {
            o.parent.getWorldQuaternion(pq2).invert();
            e = { index, depth: 0, side: 0, ear: false, rest: o.quaternion.clone(), relax: 0, phase: 0,
              L: new THREE.Vector3(1, 0, 0).applyQuaternion(pq2), F: new THREE.Vector3(0, 0, 1).applyQuaternion(pq2), U: new THREE.Vector3(0, 1, 0).applyQuaternion(pq2) };
            list.push(e);
          }
          const n = clean(o), num = Number((n.match(/(\d+)\D*$/) || [0, 0])[1]) % 100;
          e.kind = 'snake'; e.ord = /tail/.test(n) ? -num : /neck/.test(n) ? num + 30 : /hips|waist/.test(n) ? 0 : num;      // posição ao longo do corpo: cauda < quadril < espinha < pescoço
          const child = o.children.find(k => k.isBone);
          o.getWorldPosition(a); (child || o.parent).getWorldPosition(b); b.sub(a).normalize();
          e.ax = Math.abs(b.y) > 0.75 ? e.F : e.U;                // trecho em pé (naja erguida) balança de lado; trecho deitado serpenteia no chão
        }
      }
    }
    if (!list.length) return null;
    return { list, snake, legs: list.some(e => e.kind === 'leg' || (e.kind === 'arm' && !e.relax)), wings: list.some(e => e.kind === 'wing') };
  }

  function loadTemplate(id) {
    if (templates.has(id)) return templates.get(id);
    const rec = records[id];
    const p = (async () => {
      if (!rec) throw new Error(`personagem "${id}" não está na biblioteca`);
      if (!rec.integrated || !rec.model?.file) throw new Error(`personagem "${id}" ainda não tem modelo integrado`);
      setState(id, { state: 'loading' });
      await slot();
      let gltf; try { gltf = await gltfLoader.loadAsync(globalThis.FERALIS_ASSETS && rec.model.file.startsWith('assets/imported/') ? globalThis.FERALIS_ASSETS + rec.model.file.slice(7) : rec.model.file); } finally { free(); }
      const scene = gltf.scene;
      let meshes = 0, tris = 0;
      const count = () => { meshes = 0; tris = 0; scene.traverse(o => { if (o.isMesh) { meshes++; o.frustumCulled = false; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } }); };
      count();
      const full = Math.round(tris), slimmed = await slimMeshes(scene, tris);
      if (slimmed) count();
      const heavy = tris > shadowTris;                           // modelo pesado não projeta sombra (a sombra redesenha a malha inteira)
      scene.traverse(o => { if (o.isMesh) o.castShadow = !heavy; });
      if (!meshes) throw new Error(`"${rec.model.file}" não contém geometria`);
      if (rec.model.rotY) scene.rotation.y = rec.model.rotY;
      scene.updateMatrixWorld(true);
      // normalização: altura do registro, pés no chão, centrado no eixo vertical
      const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
      if (!(size.y > 0) || !isFinite(size.y)) throw new Error(`"${rec.model.file}" tem dimensões inválidas`);
      const sc = rec.height / size.y;
      const matInfo = await repairMaterials(gltf, rec);
      matInfo.tris = Math.round(tris); matInfo.trisFull = full; matInfo.shrunk = shrinkTextures(scene);
      const clips = pickClips(gltf.animations, rec.model.animations);
      // Clipe de andar/correr que desloca o corpo para a frente ("root motion"): ao reiniciar o laço o corpo salta de volta,
      // como um gif mal cortado. Quem desloca o personagem é o jogo; então o avanço acumulado é retirado do clipe.
      matInfo.rootFix = 0;
      for (const k of ['walk', 'run', 'idle', 'swim', 'flyIdle', 'flyMove']) {
        const clip = clips[k]; if (!clip || clip.userData?.rooted) continue;
        (clip.userData ??= {}).rooted = true;
        for (const tr of clip.tracks) {
          if (!tr.name.endsWith('.position')) continue;
          const v = tr.values, t = tr.times, n = t.length, e = (n - 1) * 3; if (n < 2) continue;
          const d = [v[e] - v[0], v[e + 1] - v[1], v[e + 2] - v[2]], gap = Math.hypot(...d);
          let rng = 0; for (let i = 0; i < n; i++) rng = Math.max(rng, Math.hypot(v[i * 3] - v[0], v[i * 3 + 1] - v[1], v[i * 3 + 2] - v[2]));
          if (gap < 1e-4 || gap < rng * 0.3) continue;       // laço que já fecha: não mexe
          const T = t[n - 1] - t[0] || 1;
          for (let i = 0; i < n; i++) { const u = (t[i] - t[0]) / T; v[i * 3] -= d[0] * u; v[i * 3 + 1] -= d[1] * u; v[i * 3 + 2] -= d[2] * u; }
          matInfo.rootFix++;
        }
      }
      // Sem clipe de andar (arquivo sem animação, ou só com um clipe avulso — pose T, "ArmatureAction", uma dança): o esqueleto
      // é animado por código, se der para reconhecer pernas ou asas pelos nomes dos ossos. Assim o personagem anda de verdade
      // em vez de deslizar aos pulinhos com os braços abertos.
      const flier = !!flies(id);
      const sz = rec.size, slender = !!sz && sz.kg > 0 && sz.m >= 1.2 && sz.m ** 3 / sz.kg >= 0.3;      // comprido e leve para o tamanho: corpo de cobra, enguia, dragão-serpente
      let auto = rec.model.procedural || !(clips.walk || clips.run) ? buildAuto(scene, c, size, flier, slender) : null;
      if (auto && !rec.model.procedural && !auto.legs && !auto.wings && !auto.snake && Object.values(clips).some(Boolean)) auto = null;   // nada útil reconhecido: fica com os clipes
      if (auto || rec.model.procedural) for (const k in clips) delete clips[k];
      // há clipes, mas nenhum com nome reconhecível: o primeiro vira o "parado" para o modelo não ficar em pose de bind
      else if (gltf.animations.length && !clips.idle && !clips.walk) clips.idle = gltf.animations[0];
      const names = gltf.animations.map(a => a.name.split('|').pop());
      const fly = rec.model.fly ?? (!names.includes('Idle') && names.includes('Flying_Idle'));
      const tpl = { scene, clips, sc, off: new THREE.Vector3(-c.x * sc, -box.min.y * sc, -c.z * sc), fly, fit: Math.max(size.x, size.z) * sc, h: rec.height };
      tpl.auto = auto;
      // Voador de asas abertas sem osso de asa (modelo rígido, ou esqueleto que não as separa): as asas batem dobrando a malha
      // no sombreador — quanto mais longe do corpo, mais o ponto sobe e desce.
      const ownFlight = clips.walk && /fly|flap|wing/i.test(clips.walk.name);
      if (flier && !auto?.wings && !ownFlight && size.x > size.y * 1.2) {
        tpl.flap = { c: c.x, half: size.x / 2, mats: [] };
        scene.traverse(o => tpl.flap.mats.push(o.isMesh ? o.matrixWorld.clone() : null));
      }
      // Cobra sem esqueleto (malha rígida): a ondulação é feita nos vértices, ao longo do eixo mais comprido do corpo.
      let skinned = false; scene.traverse(o => { if (o.isSkinnedMesh) skinned = true; });
      if (slender && !auto?.snake && !skinned && !tpl.flap && !(clips.walk || clips.run) && Math.max(size.y, size.z) >= size.x * 1.8) {      // só malhas realmente compridas e finas
        const up = size.y > size.z * 1.15;
        tpl.wave = { up, min: up ? box.min.y : box.min.z, len: up ? size.y : size.z, mats: [] };
        scene.traverse(o => tpl.wave.mats.push(o.isMesh ? o.matrixWorld.clone() : null));
      }
      tpl.snake = !!(auto?.snake || tpl.wave);
      matInfo.snake = auto?.snake ? 'ossos' : tpl.wave ? 'malha' : null;
      matInfo.wings = auto?.wings ? 'ossos' : tpl.flap ? 'malha' : flier ? 'sem asas abertas' : null;
      matInfo.bones = tpl.auto ? tpl.auto.list.reduce((m, e) => (m[e.kind] = (m[e.kind] || 0) + 1, m), {}) : null;
      setState(id, { state: 'ready', clips: names, mapped: Object.keys(clips).filter(k => clips[k]), ...matInfo });
      return tpl;
    })();
    p.catch(e => { setState(id, { state: 'error', error: e.message }); templates.delete(id); });   // permite tentar de novo
    templates.set(id, p);
    return p;
  }

  // Material próprio de uma instância: um clone (textura e geometria continuam sendo as do molde) com o sombreador alterado por hook,
  // depois do que o material de origem já fizesse. A chave do programa guarda as duas coisas: o Three escolhe o programa pela chave, e
  // dois materiais com a mesma chave dividem o que compilou primeiro (uma instância rara com asas receberia o programa de uma comum).
  const reshade = (own, key, hook) => m => {
    const k = m.clone(), prev = m.onBeforeCompile, proto = THREE.Material.prototype;
    const base = prev === proto.onBeforeCompile && m.customProgramCacheKey === proto.customProgramCacheKey ? '' : m.customProgramCacheKey();
    k.customProgramCacheKey = () => base ? key + '+' + base : key;
    k.onBeforeCompile = (sh, r) => { prev?.call(k, sh, r); hook(sh, k); };
    own.push(k);
    return k;
  };

  // ---------- forma rara ----------
  // Não há uma paleta desenhada para cada personagem: a cor da forma rara sai do próprio modelo, girando o tom de cada ponto em volta do
  // eixo do cinza (a luminância fica onde estava; só a cor muda). O giro é aplicado no fragmento, depois da textura, da cor do material
  // e da cor por vértice, então serve aos três tipos de modelo. O ângulo é da espécie, tirado do nome: todo indivíduo raro de uma espécie
  // tem a mesma cor, e fica sempre entre 120° e 240° do original, longe o bastante para se reconhecer à distância de jogo.
  // O que já é quase cinza não muda de cor com giro nenhum: recebe um véu dourado, para a forma rara de uma criatura cinza não sair igual
  // à comum. Por cima, um brilho discreto na própria cor da forma rara (acende nas arenas escuras) e uma faixa de luz que sobe pelo corpo
  // a cada 2,6 s. Quem nasce acende mais forte e assenta (uRareA). Um programa só por variante de material, dividido por todas as raras.
  const RARE_MATS = ['isMeshStandardMaterial', 'isMeshBasicMaterial', 'isMeshLambertMaterial', 'isMeshPhongMaterial', 'isMeshToonMaterial'];
  const RARE_GLSL = `uniform float uRareHue, uRareT, uRareA, uRareTint;
varying float vRareH;
vec3 feralisRare(vec3 c) {
  const vec3 ax = vec3(0.57735);
  float ca = cos(uRareHue), sa = sin(uRareHue);
  vec3 r = max(c * ca + cross(ax, c) * sa + ax * dot(ax, c) * (1.0 - ca), vec3(0.0));
  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  return mix(r, r * vec3(1.06, 0.94, 0.62) + vec3(0.06, 0.04, 0.0), (1.0 - smoothstep(0.0, 0.22, chroma)) * uRareTint);
}`;
  const RARE_GLOW = 'outgoingLight += diffuseColor.rgb * uRareA * (0.14 + 0.8 * pow(max(0.0, sin(vRareH * 6.2832 - uRareT * 2.4)), 24.0));';
  function rareHue(id) { let h = 0; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0; return (120 + h / 4294967296 * 120) * Math.PI / 180; }
  // uRareY0 e uRareK (por malha) levam a altura do ponto a 0..1 na caixa da geometria: a faixa percorre o corpo inteiro, do pé à cabeça,
  // seja qual for o tamanho em que o modelo foi feito. Só materiais com os trechos de sombreador que o jogo usa; os outros ficam como estão.
  function rareShader(sh, ru, u) {
    Object.assign(sh.uniforms, ru, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vRareH; uniform float uRareY0, uRareK;')
      .replace('#include <skinning_vertex>', '#include <skinning_vertex>\nvRareH = (transformed.y - uRareY0) * uRareK;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + RARE_GLSL)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = feralisRare(diffuseColor.rgb);')
      .replace('#include <opaque_fragment>', RARE_GLOW + '\n#include <opaque_fragment>');
  }

  // shiny: a instância é a forma rara (cor própria); sem a opção, é a comum, com os materiais do molde.
  async function makeInstance(id, { shiny = false } = {}) {
    const tpl = await loadTemplate(id);
    const model = SkeletonUtils.clone(tpl.scene);
    model.scale.setScalar(tpl.sc); model.position.add(tpl.off);
    // Sombra das malhas com esqueleto: um material de profundidade só delas. O Three usa um único para todas as malhas do passe de
    // sombra e, a cada troca entre malha com e sem esqueleto, refaz a configuração do programa. Recortes (textura com alphaTest)
    // continuam pelo caminho padrão, que sabe recortar a sombra.
    model.traverse(o => { if (o.isSkinnedMesh && o.castShadow && ![].concat(o.material).some(m => m && m.alphaTest > 0 && (m.map || m.alphaMap))) o.customDepthMaterial = depthSkin; });
    const rig = new THREE.Group(); rig.add(model);            // recebe o movimento procedural, sem mexer na escala/posição do modelo
    const root = new THREE.Group(); root.add(rig);
    const mixer = new THREE.AnimationMixer(model), set = {};
    for (const [action, clip] of Object.entries(tpl.clips)) if (clip) set[action] = mixer.clipAction(clip);
    if (set.run === undefined) set.run = set.walk;
    for (const k of ONCE) if (set[k] && set[k] !== set.walk) { set[k].setLoop(THREE.LoopOnce, 1); set[k].clampWhenFinished = true; }
    if (set.attack) set.attack.timeScale = 1.5;
    let auto = null;
    if (tpl.auto) { const nodes = []; model.traverse(o => nodes.push(o)); auto = { legs: tpl.auto.legs, snake: tpl.auto.snake, list: tpl.auto.list.map(e => ({ ...e, bone: nodes[e.index] })) }; }
    const inst = { id, shiny: !!shiny, root, mixer, set, fly: tpl.fly, fit: tpl.fit, cur: null, lock: 0, snake: !!tpl.snake };
    const own = [];                                           // materiais próprios desta instância: liberados em disposeInstance
    if (tpl.flap) {
      const fu = inst.flapU = { uFlapT: { value: Math.random() * 6 }, uFlapA: { value: 0 } }, cv = new THREE.Vector2(tpl.flap.c, tpl.flap.half);
      let i = 0;
      model.traverse(o => {
        const toRig = tpl.flap.mats[i++]; if (!o.isMesh || !toRig) return;
        const one = reshade(own, 'feralis-flap', sh => {
          const fromRig = toRig.clone().invert();
          Object.assign(sh.uniforms, fu, { uToRig: { value: toRig }, uFromRig: { value: fromRig }, uFlapC: { value: cv } });
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uFlapT, uFlapA; uniform mat4 uToRig, uFromRig; uniform vec2 uFlapC;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec4 fr = uToRig * vec4(transformed, 1.0);
            float fl = abs(fr.x - uFlapC.x);
            fr.y += sin(uFlapT) * uFlapA * fl * smoothstep(0.2, 0.9, fl / uFlapC.y);
            transformed = (uFromRig * fr).xyz;`);
        });
        o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
      });
    }
    if (tpl.wave) {
      const W = tpl.wave, wu = inst.waveU = { uWaveT: { value: Math.random() * 6 }, uWaveA: { value: 0.25 } }, cv = new THREE.Vector4(W.min, W.len, W.len * (W.up ? 0.035 : 0.055), W.up ? 1 : 0);
      let i = 0;
      model.traverse(o => {
        const toRig = W.mats[i++]; if (!o.isMesh || !toRig) return;
        const one = reshade(own, 'feralis-wave', sh => {
          const fromRig = toRig.clone().invert();
          Object.assign(sh.uniforms, wu, { uToRig: { value: toRig }, uFromRig: { value: fromRig }, uWaveC: { value: cv } });
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWaveT, uWaveA; uniform mat4 uToRig, uFromRig; uniform vec4 uWaveC;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            vec4 wr = uToRig * vec4(transformed, 1.0);
            float wu = ((uWaveC.w > 0.5 ? wr.y : wr.z) - uWaveC.x) / uWaveC.y;
            wr.x += sin(wu * 9.0 - uWaveT) * uWaveA * uWaveC.z * (uWaveC.w > 0.5 ? smoothstep(0.05, 0.6, wu) : 1.0);
            transformed = (uFromRig * wr).xyz;`);
        });
        o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
      });
    }
    if (shiny) {
      const ru = inst.rareU = { uRareHue: { value: rareHue(id) }, uRareT: { value: Math.random() * 6 }, uRareA: { value: 2.2 }, uRareTint: { value: 1 } }, seen = new Map();
      model.traverse(o => {
        if (!o.isMesh) return;
        const one = m => {                                   // um clone por material e geometria (malhas que os dividem recebem o mesmo)
          if (!RARE_MATS.some(k => m[k])) return m;
          const k0 = m.uuid + '|' + o.geometry.uuid; if (seen.has(k0)) return seen.get(k0);
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          const b = o.geometry.boundingBox;
          return seen.set(k0, reshade(own, 'feralis-rare', sh => rareShader(sh, ru, { uRareY0: { value: b.min.y }, uRareK: { value: 1 / Math.max(1e-3, b.max.y - b.min.y) } }))(m)).get(k0);
        };
        o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
      });
    }
    if (own.length) root.userData.dispose = () => { for (const m of own) m.dispose(); };
    return withMotion(inst, rig, tpl.h, auto);
  }

  // Movimento procedural: cobre toda ação para a qual o arquivo não traz clipe (modelo estático = todas).
  // O jogo informa a ação em inst.proc.loco / inst.proc.once e chama inst.update(dt) a cada quadro.
  function withMotion(inst, rig, h, auto) {
    const qa = new THREE.Quaternion(); let gait = 0, atk = 0, flap = 0, pose = 0, wingT = Math.random() * 6, stepT = 0, slT = Math.random() * 6, slA = 0;
    const nWings = auto ? auto.list.filter(e => e.kind === 'wing').length : 0, fu = inst.flapU, wu = inst.waveU, ru = inst.rareU;
    const qi = new THREE.Quaternion(), qd = new THREE.Quaternion(), qp = new THREE.Quaternion(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vt = new THREE.Vector3();
    const turn = (b, axis, ang) => { if (ang) b.bone.quaternion.premultiply(qa.setFromAxisAngle(axis, ang)); };
    function bones(dt, t, loco, th, once, q) {                // th = fase da passada; q = progresso 0..1 da ação única
      const target = p.fly ? 0 : loco === 'run' ? 0.85 : loco === 'walk' ? 0.5 : 0;   // voando: pernas e braços parados
      gait += (target - gait) * (1 - Math.exp(-dt * 10));
      atk += ((once === 'attack' ? Math.sin(q * Math.PI) : 0) - atk) * (1 - Math.exp(-dt * 30));
      const breathe = Math.sin(t * 2.2), fly = inst.fly || p.float ? 1 : 0;
      // postura de voo: o corpo se estica — pernas juntas e para trás, braços recolhidos, cabeça erguida olhando à frente e cauda
      // estendida. Quanto maior e mais pesado o voador (p.big) e quanto mais rápido (p.stretch), mais esticado.
      // Devagar, cabeça e cauda só acompanham em parte a inclinação do corpo; em velocidade a cabeça aponta para a frente, na linha
      // do voo, e a cauda fica esticada para trás, tensa: alinhada, mais reta e quase sem balançar.
      pose += ((p.fly ? 1 : 0) - pose) * (1 - Math.exp(-dt * 5));
      const big = p.big || 0, pb = pose * (0.3 + 0.7 * big), st = p.stretch || 0, lean = pose * (p.lean || 0), taut = pose * st;
      for (const b of auto.list) {
        b.bone.quaternion.copy(b.rest);
        const sw = Math.sin(th + b.phase * Math.PI) * gait;
        if (b.kind === 'leg') { turn(b, b.L, sw + pb * (0.25 + 0.4 * st)); if (pb && b.side) turn(b, b.F, -b.side * 0.1 * pb); }
        else if (b.kind === 'arm') {
          if (b.relax) { turn(b, b.F, b.relax + b.side * breathe * 0.03); turn(b, b.L, sw * 0.7 - atk * 1.2 + pb * (0.3 + 0.25 * st)); }
          else turn(b, b.L, sw);                                 // "braço" apontando para baixo = perna dianteira
        } else if (b.kind === 'tail') {
          if (taut && b.depth) b.bone.quaternion.slerp(qi, 0.45 * taut);      // tensa: os ossos se alinham ao anterior
          turn(b, b.U, Math.sin(t * (2.5 + gait * 6) - b.depth * 0.7) * (0.12 + gait * 0.12) * (1 - 0.85 * taut));
          if (lean && b.depth < 5) turn(b, b.L, -lean * 0.11);
        }
        else if (b.kind === 'wing') {                            // no ar bate forte; no chão a asa-braço fecha e as demais só respiram
          flap += ((fly ? 1 : 0) - flap) * (1 - Math.exp(-dt * 6)) / Math.max(1, nWings);
          // no chão as asas ficam paradas e recolhidas: caem junto ao corpo e varrem para trás (a asa-braço das aves usa o próprio descanso)
          const sd = b.side || 1, shut = 1 - flap;
          turn(b, b.F, sd * Math.sin(wingT) * (0.55 + 0.25 * big) * flap + shut * (b.relax || -sd * 0.5));
          if (!b.relax && b.side) turn(b, b.U, sd * 0.55 * shut);
        }
        else if (b.kind === 'feeler') turn(b, b.F, (b.side || 1) * Math.sin(t * (p.float ? 5 : 1.7) + b.phase) * (p.float ? 0.22 : 0.05));   // nadadeiras, orelhas, antenas
        else if (b.kind === 'snake') turn(b, b.ax, Math.sin(slT + b.ord * 0.62) * (0.035 + 0.12 * slA));      // onda que corre da cabeça para a cauda
        else if (b.kind === 'head') turn(b, b.L, breathe * 0.04 * (1 - taut) + atk * 0.3 - lean * (0.55 + 0.45 * st));
      }
    }
    // Postura de voo em velocidade, para qualquer esqueleto (com ou sem clipes próprios), feita no espaço do mundo depois da animação:
    // a cauda gira na base até a reta que vai dela à ponta apontar para trás, na linha do voo (um pouco acima do horizonte); e, nos
    // modelos animados por clipe (nos outros quem cuida é bones()), o pescoço desfaz a inclinação do corpo para o focinho apontar à frente.
    // Tudo proporcional à velocidade (p.stretch): devagar ou parado no ar, nada muda.
    let fp = 0, aim = null; const ax = new THREE.Vector3();
    function flightAim(dt) {
      fp += ((p.fly ? 1 : 0) - fp) * (1 - Math.exp(-dt * 5));
      const st = fp * (p.stretch || 0), par = inst.root.parent;
      if (st < 0.02 || !par) return;
      if (!aim) {
        aim = { tails: [], neck: [] };
        inst.root.traverse(o => {
          if (!o.isBone) return; const k = kindOf(o);
          if (k === 'tail' && kindOf(o.parent) !== 'tail') { let t = o; for (let c; (c = t.children.find(q => q.isBone && kindOf(q) === 'tail')); ) t = c; if (t !== o) aim.tails.push([o, t]); }
          else if (k === 'head' && !auto && aim.neck.length < 5 && !/sub/i.test(o.name) && (aim.neck.length ? aim.neck[aim.neck.length - 1] === o.parent : kindOf(o.parent) !== 'head')) aim.neck.push(o);
        });
      }
      const lean = p.lean || 0;
      if (aim.neck.length && lean) {
        ax.set(1, 0, 0).applyQuaternion(par.getWorldQuaternion(qp));
        for (const b of aim.neck) { qd.setFromAxisAngle(ax, -lean * st * 0.95 / aim.neck.length); b.parent.getWorldQuaternion(qp); b.quaternion.premultiply(qp).premultiply(qd).premultiply(qp.invert()); }
      }
      for (const [root, tip] of aim.tails) {
        root.updateWorldMatrix(true, true);
        va.setFromMatrixPosition(root.matrixWorld); vb.setFromMatrixPosition(tip.matrixWorld).sub(va);
        if (vb.lengthSq() < 1e-10) continue;
        vt.set(0, 0.1, -1).normalize().applyQuaternion(par.getWorldQuaternion(qp));
        qd.copy(qi).slerp(qa.setFromUnitVectors(vb.normalize(), vt), st);
        root.parent.getWorldQuaternion(qp);
        root.quaternion.premultiply(qp).premultiply(qd).premultiply(qp.invert());
      }
    }
    const p = inst.proc = { loco: 'idle', once: null, t: 0, ph: Math.random() * 6.28, clock: 0, float: false, fly: false, big: 0, stretch: 0, lean: 0 };   // float: nadando ou voando; fly: voando (o jogo informa)
    const cur = { y: 0, z: 0, x: 0, rx: 0, rz: 0, sy: 1, sxz: 1 };
    inst.update = dt => {
      inst.mixer.update(dt);
      p.clock += dt; p.t += dt;
      const t = p.clock + p.ph, g = { y: 0, z: 0, x: 0, rx: 0, rz: 0, sy: 1, sxz: 1 };
      let k = 1 - Math.exp(-dt * 14);
      const loco = p.once ? null : p.loco;
      // as fases da passada e do bater de asas são acumuladas: mudar de ritmo (andar ↔ correr) não dá salto na animação
      { const mv = loco === 'walk' || loco === 'run' ? (loco === 'run' ? 1 : 0.7) : 0; slA += (mv - slA) * (1 - Math.exp(-dt * 5)); slT += dt * (1.6 + 7 * slA); if (wu) { wu.uWaveT.value = slT; wu.uWaveA.value = 0.25 + 0.75 * slA; } }
      stepT += dt * (loco === 'run' ? 12 : 7.5); wingT += dt * (9 - 4 * (p.big || 0));       // voador grande e pesado bate as asas mais devagar e mais fundo
      if (p.float && loco) {                                    // no ar ou na água: plana com um balanço leve, sem passada
        const moving = loco !== 'idle', wingless = !auto?.wings;                  // a inclinação de voo é dada pelo jogo (direção e velocidade)
        g.y = p.fly ? -Math.cos(wingT) * 0.035 * h * (0.4 + (p.big || 0)) : Math.sin(t * 2.6) * 0.05 * h; g.rz = p.fly ? 0 : Math.sin(t * 1.5) * (moving ? 0.09 : 0.05); g.rx = moving && !p.fly ? 0.14 : 0;
        if (wingless) { const b = Math.sin(t * (moving ? 9 : 6)); g.sy = 1 + b * 0.035; g.sxz = 1 - b * 0.03; }       // sem ossos de asa: o corpo pulsa no ritmo do bater de asas
      }
      else if (loco === 'idle') { const b = Math.sin(t * 2.2); g.sy = 1 + b * 0.03; g.sxz = 1 - b * 0.015; g.rz = Math.sin(t * 1.1) * 0.025; }
      else if (loco === 'walk' || loco === 'run') {
        // com pernas animadas, o corpo só acompanha a passada; sem esqueleto, gingado de um lado para o outro em vez de pulos
        const run = loco === 'run', s = Math.sin(stepT), step = Math.abs(s);
        if (inst.snake) { g.x = Math.sin(slT) * 0.03 * h; }      // cobra não quica nem ginga: desliza rente ao chão
        else if (auto?.legs) { g.y = step * (run ? 0.035 : 0.018) * h; g.rz = Math.sin(stepT * 0.5) * 0.03; g.rx = run ? 0.12 : 0.04; }
        else { g.y = step * (run ? 0.045 : 0.022) * h; g.rz = Math.sin(stepT * 0.5) * (run ? 0.16 : 0.12); g.rx = (run ? 0.14 : 0.05) + s * 0.02; g.sy = 0.98 + step * 0.03; g.sxz = 1.01 - step * 0.015; }
        k = 1 - Math.exp(-dt * 30);
      } else if (loco === 'jump') { g.sy = 1.12; g.sxz = 0.94; g.rx = -0.12; }
      if (p.once === 'attack') { const q = Math.min(1, p.t / 0.42), s = Math.sin(q * Math.PI); g.z = s * 0.45 * h; g.rx = s * 0.4; g.y = s * 0.12 * h; g.sy = 1 + s * 0.08; k = 1 - Math.exp(-dt * 40); if (q >= 1) p.once = null; }
      else if (p.once === 'hit') { const q = Math.min(1, p.t / 0.4), d = 1 - q; g.x = Math.sin(p.t * 45) * 0.07 * h * d; g.rx = -0.28 * d; g.sy = 1 - 0.1 * d; g.sxz = 1 + 0.06 * d; k = 1; if (q >= 1) p.once = null; }
      else if (p.once === 'death') { const q = Math.min(1, p.t / 0.7), e = q * q * (3 - 2 * q); g.rz = e * 1.45; g.y = e * 0.12 * h; g.sy = 1 - e * 0.1; k = 1; }
      else if (p.once === 'jump') { g.sy = 1.12; g.sxz = 0.94; if (p.t > 0.5) p.once = null; }
      if (fu) { fu.uFlapT.value += dt * (9 - 4 * (p.big || 0)); fu.uFlapA.value += ((p.float ? 0.5 : 0) - fu.uFlapA.value) * (1 - Math.exp(-dt * 6)); }
      if (ru) { ru.uRareT.value += dt; ru.uRareA.value += (1 - ru.uRareA.value) * (1 - Math.exp(-dt * 1.5)); }      // forma rara: a faixa corre e o brilho do nascimento assenta
      if (auto) bones(dt, t, loco, stepT, p.once, Math.min(1, p.t / 0.42));
      flightAim(dt);
      for (const key in cur) cur[key] += (g[key] - cur[key]) * k;
      rig.position.set(cur.x, cur.y, cur.z); rig.rotation.set(cur.rx, 0, cur.rz); rig.scale.set(cur.sxz, cur.sy, cur.sxz);
    };
    return inst;
  }

  // Marcador exibido quando o modelo não carrega. É propositalmente abstrato (um prisma em arame com "!")
  // para nunca se passar pelo personagem; quem chama também deve avisar o jogador.
  function makePlaceholder(id, { shiny = false } = {}) {
    const h = records[id]?.height || 1.5;
    const mat = new THREE.MeshBasicMaterial({ color: 0xff4fa3, wireframe: true });
    const body = new THREE.Mesh(new THREE.OctahedronGeometry(h * 0.35, 0), mat);
    body.position.y = h * 0.5; body.scale.y = 1.4;
    const root = new THREE.Group(); root.add(body);
    root.userData.dispose = () => { body.geometry.dispose(); mat.dispose(); };
    const inst = { id, shiny: !!shiny, root, mixer: new THREE.AnimationMixer(root), set: {}, fly: false, fit: h * 0.7, cur: null, lock: 0, placeholder: true };
    inst.proc = { loco: null, once: null, t: 0 }; inst.update = dt => inst.mixer.update(dt);
    return inst;
  }

  function disposeObject(obj) {
    obj.traverse(o => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) {
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
        m.dispose();
      }
      o.skeleton?.dispose();
    });
  }
  // Libera da memória os moldes que não estão em uso (ex.: ao trocar de arena).
  async function releaseExcept(keepIds) {
    const keep = new Set(keepIds); let n = 0;
    for (const [id, p] of [...templates]) {
      if (keep.has(id) || stateOf(id).state !== 'ready') continue;
      templates.delete(id); setState(id, { state: 'idle' });
      disposeObject((await p).scene); n++;
    }
    return n;
  }
  function disposeInstance(inst) {
    if (!inst) return;
    inst.mixer.stopAllAction(); inst.mixer.uncacheRoot(inst.mixer.getRoot());
    inst.root.userData.dispose?.();      // os clones compartilham geometria e textura com o molde; quem tem material próprio (asas, serpente, forma rara) e o marcador liberam aqui
    inst.root.removeFromParent();
  }

  return { makeInstance, makePlaceholder, loadTemplate, releaseExcept, disposeInstance, stateOf, loaded: () => [...templates.keys()], pending: () => active + waiting.length };
}

// Enquadra a câmera de uma miniatura para caber o personagem inteiro, seja alto ou largo.
export function frameCreature(cam, height, fit = 0) {
  const span = Math.max(height, fit);
  cam.position.set(0, height * 0.75, span * 2.4 + 1.2);
  cam.lookAt(0, height * 0.5, 0);
}
