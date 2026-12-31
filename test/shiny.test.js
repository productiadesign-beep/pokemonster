// Formas raras (shiny): sorteio, o que a criatura carrega, a regra da repetida e o visual no carregador de modelos. Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const S = require('../shared.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
// o corpo de uma função do servidor, até o fecho na coluna 0
const body = (src, fn) => { const i = src.indexOf(fn); assert.ok(i > 0, fn); return src.slice(i, src.indexOf('\n}\n', i)); };

test('os arquivos alterados carregam sem erro de sintaxe (a suíte lê o servidor como texto; isto o parseia de verdade)', () => {
  const { spawnSync } = require('node:child_process'), os = require('node:os');
  const check = (code, ext) => { const f = path.join(os.tmpdir(), `feralis-check-${process.pid}${ext}`); fs.writeFileSync(f, code); const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' }); fs.unlinkSync(f); assert.equal(r.status, 0, r.stderr); };
  check(read('server.js'), '.js');
  check(read('creature-loader.js'), '.mjs');                                              // módulo ES: o pacote é commonjs, por isso o sufixo
  for (const m of read('index.html').matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) check(m[1], '.mjs');
});

test('chance por padrão: 1/512 nos selvagens e 1/64 nos lendários, configurável num lugar só', () => {
  assert.equal(S.SHINY.wild, 1 / 512);
  assert.equal(S.SHINY.legend, 1 / 64);
  assert.equal(S.SHINY.legend / S.SHINY.wild, 8);
  for (const k of ['coins', 'wait']) assert.ok(S.SHINY[k] > 0, k);
});

test('o sorteio é uma função pura: só olha para a sorte que recebe', () => {
  assert.equal(S.shinyRoll(false, () => 0), true);
  assert.equal(S.shinyRoll(true, () => 0), true);
  assert.equal(S.shinyRoll(false, () => S.SHINY.wild), false);            // igual à chance não entra: é "<", como as outras rolagens
  assert.equal(S.shinyRoll(true, () => S.SHINY.legend), false);
  assert.equal(S.shinyRoll(false, () => S.SHINY.wild + 1e-9), false);
  assert.equal(S.shinyRoll(true, () => S.SHINY.wild + 1e-9), true);       // fora da chance dos selvagens, ainda dentro da dos lendários
  assert.equal(S.shinyRoll(false, () => 0.999), false);
  for (let i = 0; i < 50; i++) assert.equal(typeof S.shinyRoll(false), 'boolean');   // sem sorte injetada: continua funcionando
});

test('na prática, a frequência é a da chance (gerador determinístico)', () => {
  let s = 12345; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const N = 400000, count = legend => { let n = 0; for (let i = 0; i < N; i++) if (S.shinyRoll(legend, r)) n++; return n; };
  const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 3 * Math.sqrt(want), `${what}: esperado ~${want.toFixed(1)}, veio ${got}`);
  near(count(false), N / 512, 'selvagens');
  near(count(true), N / 64, 'lendários');
});

test('o que a criatura carrega: nível, experiência, treino, forma rara e joias limpas', () => {
  assert.equal(JSON.stringify(S.carried({ level: 12, xp: 3, bx: 2 })), '{"level":12,"xp":3,"bx":2}');     // conta antiga: nem o campo que não tinha, nem o novo
  assert.equal(JSON.stringify(S.carried({ level: 0, xp: -1, bx: 1.7 })), '{"level":1,"xp":-1,"bx":1}');  // nível 0 vira 1, como antes
  assert.equal(JSON.stringify(S.carried({ level: 7, sh: true })), '{"level":7,"xp":0,"bx":0,"sh":true}');
  assert.equal(JSON.stringify(S.carried({ level: 7, sh: false })), '{"level":7,"xp":0,"bx":0}');         // sh falso ou ausente é a forma comum
  const g = S.carried({ level: 7, sh: true, gems: ['pedra-bruta', 'nao-existe', null, null, null, null, null, null] });
  assert.equal(g.sh, true);
  assert.deepEqual(g.gems, ['pedra-bruta', null, null, null, null, null, null, null]);                    // fora do catálogo não entra
  assert.equal('gems' in S.carried({ level: 7, gems: [null, null, null, null, null, null, null, null] }), false);  // sem joia nenhuma, sem o campo
});

test('regra da repetida: a forma rara nunca sai, e entre iguais fica a de nível maior', () => {
  const com = lv => ({ level: lv }), rare = lv => ({ level: lv, sh: true });
  assert.equal(S.stays(undefined, com(1)).level, 1);      // sem criatura: entra a que chegou
  assert.equal(S.stays(com(40), com(12)).level, 40);      // comum repetida mais fraca: fica a que estava
  assert.equal(S.stays(com(12), com(40)).level, 40);      // comum repetida mais forte: entra a que chegou
  assert.equal(S.stays(com(30), com(30)).level, 30);      // empate: fica a que estava
  assert.equal(S.stays(com(40), rare(12)).level, 12);     // rara de nível menor entra no lugar da comum
  assert.equal(S.stays(com(40), rare(12)).sh, true);
  assert.equal(S.stays(rare(3), com(40)).level, 3);       // comum de nível maior não tira a rara
  assert.equal(S.stays(rare(3), com(40)).sh, true);
  assert.equal(S.stays(rare(20), rare(40)).level, 40);    // duas raras: a de nível maior
  assert.equal(S.stays(rare(40), rare(20)).level, 40);
  assert.equal(S.stays({ level: 5 }, { level: 9, sh: false }).level, 9);   // sh ausente ou falso: comum
});

test('servidor: o sorteio acontece nos quatro nascimentos e a mensagem só muda quando é rara', () => {
  const src = read('server.js');
  for (const fn of ['function placeCaveWild', 'function placeWild', 'function tickLegends']) assert.match(body(src, fn), /S\.shinyRoll\((true|false)\)/, `${fn} sorteia a forma`);
  assert.equal((src.match(/S\.shinyRoll\(false\)/g) || []).length, 2, 'selvagens de caverna e selvagens (rivais incluídos)');
  assert.equal((src.match(/S\.shinyRoll\(true\)/g) || []).length, 1, 'lendário, a cada aparição');
  assert.match(src, /const pubWild = w => \(\{[^\n]*\.\.\.\(w\.shiny \? \{ sh: 1 \} : \{\}\) \}\)/);          // sem sh quando comum: a mensagem fica como era
  assert.match(src, /const pubPlayer = p => \(\{[^\n]*\.\.\.\(inUseRare\(p\) \? \{ sh: 1 \} : \{\}\) \}\)/); // quem vê um jogador com a rara em campo sabe
  assert.match(src, /statsMsg\(p, \{ swap: true, sh: inUseRare\(p\) \? 1 : 0 \}\)/);                        // ao trocar de criatura, os outros veem a forma
});

test('servidor: todo lugar que move uma criatura do acervo monta o registro por S.carried', () => {
  const src = read('server.js');
  for (const fn of ['function loadMons', 'function saleBack', 'function marketPost', 'function marketBuy', 'function answerDup']) assert.match(body(src, fn), /S\.carried[;(]/, `${fn} leva o que a criatura carrega`);
  assert.match(src, /next = S\.carried\(\{ level: w\.level, xp: 0, sh: w\.shiny, gems: have && have\.gems \}\)/);   // a captura grava a forma
  assert.doesNotMatch(src, /xp: [a-z.]+\.xp \| 0, bx: [a-z.]+\.bx \| 0/);     // nenhum registro montado à mão, que deixaria o campo para trás
  assert.match(body(src, 'function saleBack'), /const id = s\.mon\.id, have = p\.mons\[id\], m = S\.carried\(s\.mon\);[\s\S]*p\.mons\[id\] = m;[\s\S]*formsOf\(id, p\.mons\[id\]\.level\)/);   // o id fica fora do registro: o cancelamento do anúncio já caiu por usar m.id
  assert.match(body(src, 'function marketBuy'), /p\.mons\[mo\.id\] = S\.carried\(mo\); for \(const sp of formsOf\(mo\.id, mo\.level\)\) \{ p\.dex\[sp\] = 2; if \(mo\.sh\) markShiny\(p, sp\); \}/);   // comprada no mercado, a rara conta no Bestiário em todas as formas que já tem
  assert.match(body(src, 'function marketPost'), /mon: \{ id, \.\.\.S\.carried\(mon\) \}/);                                    // o anúncio guarda o id junto do registro
  assert.match(body(src, 'function giveXp'), /if \(p\.mons\[p\.base\]\.sh\) markShiny\(p, sp\)/);            // a rara acompanha a evolução
});

test('servidor: a marca do Bestiário é gravada, limpa na entrada e enviada; a carta da repetida tem prazo', () => {
  const src = read('server.js');
  assert.match(body(src, 'function persist'), /dex: p\.dex, dexSh: p\.dexSh/);                              // gravada com a conta
  assert.match(body(src, 'function loadDexSh'), /if \(old\[id\] && S\.SPECIES\[id\]\) out\[id\] = 1/);       // espécie que não existe não entra
  assert.match(src, /dexSh: loadDexSh\(name\), arena/);                                                     // lida na entrada
  assert.match(src, /dex: p\.dex, dexSh: p\.dexSh, arena, lives/);                                          // e vai ao navegador
  assert.match(body(src, 'function markShiny'), /send\(p\.ws, \{ t: 'dex', sp, st: p\.dex\[sp\] \|\| 1, sh: 1 \}\)/);
  const cap = src.slice(src.indexOf("m.t === 'capture'"), src.indexOf("m.t === 'return'"));
  assert.match(cap, /if \(w\.shiny && have && !have\.sh\) \{ openDup\(p, w\); giveXp\(p, xp\); Q\.onCapture\(p, w\); return; \}/);   // a carta sempre que já tem a comum (a rara nunca entra por cima dela sem ele escolher)
  assert.match(cap, /if \(swap\) p\.mons\[w\.sp\] = next;\s*if \(w\.shiny\) rareGot\(p, w\.sp, w\.level\);/);   // sem carta: entra, é marcada e anunciada
  assert.match(body(src, 'function openDup'), /setTimeout\(\(\) => answerDup\(p, null\), ms\)/);               // sem resposta, o servidor decide
  assert.match(body(src, 'function answerDup'), /const swap = m \? !!m\.swap : !use && \(!have \|\| rec\.level >= have\.level\)/); // sem resposta, fica a de nível maior (não S.stays: a rara não entra sozinha)
  assert.match(body(src, 'function answerDup'), /if \(use && have\) \{ have\.sh = true; broadcastA\(p\.arena, statsMsg\(p, \{ swap: true, sh: 1 \}\), p\); \}[^\n]*\n\s*else p\.mons\[d\.sp\] = rec;/);   // em campo: só muda a forma, e os outros trocam o modelo
  assert.match(src, /\} else if \(m\.t === 'dup'\) \{ answerDup\(p, m\);/);
  assert.match(body(src, 'function rareGot'), /for \(const s of formsOf\(sp, level\)\) markShiny\(p, s\);[\s\S]*capturou uma forma rara de \$\{S\.SPECIES\[sp\]\.name\}!/);   // marca todas as formas que a criatura já tem e anuncia, no padrão do lendário
  assert.match(body(src, 'function answerDup'), /rareGot\(p, d\.sp, use \? p\.level : d\.level\)/);      // em campo, a marca cobre a forma evoluída que ele usa
  assert.match(src, /\$\{s\.mon\.sh \? '★ ' : ''\}\$\{S\.SPECIES\[S\.resolve\(s\.mon\.id, s\.mon\.level\)\]\.name\} nível/); // estrela no nome do anúncio
});

test('navegador: a forma rara chega pelo selvagem, pelo jogador e pela troca; a carta responde ao servidor', () => {
  const src = read('index.html');
  assert.match(src, /e\.setSpecies\(m\.w\.sp, false, !!m\.w\.sh\)/);                                       // explícito: a mensagem das comuns não traz o campo (renascer comum volta ao modelo comum)
  assert.match(src, /e\.setSpecies\(m\.sp, true, m\.swap \? !!m\.sh : undefined\)/);
  assert.match(src, /makeInstance\(sp, e\.shiny\)/);                                       // a evolução mantém a forma
  assert.match(src, /if \(this\.species === sp && this\.shiny === shiny\) return;/);         // renascer raro na mesma espécie troca o modelo
  assert.match(src, /const makeInstance = \(id, shiny\) => creatures\.makeInstance\(id, \{ shiny \}\)/);
  assert.match(src, /\$\{this\.shiny \? '★ ' : ''\}\$\{this\.fierce \? '⚠ ' : ''\}\$\{this\.label\}/);   // etiqueta com a estrela
  assert.match(src, /if \(m\.sh\) \(my\.dexSh = my\.dexSh \|\| \{\}\)\[m\.sp\] = 1;/);
  assert.match(src, /if \(tok !== e\.tok \|\| e\.gone\) \{ creatures\.disposeInstance\(inst\); return; \}\s*if \(e\.inst\) creatures\.disposeInstance\(e\.inst\);/);   // a evolução libera o modelo que sai (a rara tem material próprio)
  assert.match(src, /#dup \{ position: fixed;[^}]*pointer-events: none; \}/);                                                        // só a carta recebe o toque; em volta o jogo segue
  assert.match(src, /my\.dex = m\.dex \|\| \{\}; my\.dexSh = m\.dexSh \|\| \{\};/);
  assert.match(src, /sendMsg\(\{ t: 'dup', swap \}\)/);
  assert.match(src, /\$\{got\} de \$\{DEX_IDS\.length\} registradas · ★ \$\{rareN\} de \$\{DEX_IDS\.length\} formas raras`/); // contador no cabeçalho
  assert.match(src, /id="dexrare"/);                                                       // botão para ver o modelo na cor rara
  assert.match(src, /paintThumb\(b\.querySelector\('img'\), e\.sp, ownRare\)/);            // o retrato do cartão sai do modelo na cor da rara
});

// ---------- o visual: o carregador de modelos ----------
// Precisa do three (devDependency), para conferir a injeção no sombreador contra os sombreadores de verdade. Sem ele, pula.
let THREE = null; try { THREE = require('three'); } catch { /* sem o three instalado: os testes do carregador pulam */ }
const opts = { skip: !THREE && 'three não instalado (npm install)' };
const loaderSrc = read('creature-loader.js');
const loadCreate = async () => (await import('data:text/javascript;base64,' + Buffer.from(loaderSrc).toString('base64'))).createCreatureLoader;
// Um molde de mentira, como um arquivo de verdade: duas caixas que dividem material e geometria (a segunda, menor por escala);
// com `split`, a segunda tem material próprio (sem luz) e geometria própria. Com `shader`, ela usa um material sem os trechos do jogo.
function makeLib(create, { flies = false, wide = false, split = false, shader = false } = {}) {
  const scene = new THREE.Scene();
  const geo = new THREE.BoxGeometry(wide ? 3 : 1, 1, 1);
  const a = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x33aa55 }));
  const b = new THREE.Mesh(split ? new THREE.BoxGeometry(0.5, 0.5, 0.5) : geo, shader ? new THREE.ShaderMaterial({}) : split ? new THREE.MeshBasicMaterial({ color: 0xffffff }) : a.material);
  b.scale.setScalar(0.5); b.position.y = 1.2; scene.add(a, b);
  class FakeGLTF { setDRACOLoader() {} setMeshoptDecoder() {} async loadAsync() { return { scene, animations: [], parser: { json: {}, associations: new Map() } }; } }
  const records = { mushnub: { integrated: true, height: 1.5, model: { file: 'mushnub.glb' } } };
  return { lib: create({ THREE, GLTFLoader: FakeGLTF, SkeletonUtils: { clone: s => s.clone(true) }, records, flies: () => flies }), tplMat: a.material, tplShader: shader ? b.material : null };
}
const mats = inst => { const out = []; inst.root.traverse(o => { if (o.isMesh) out.push(...[].concat(o.material)); }); return out; };
const compile = (m, kind) => { const sh = { uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib[kind].uniforms), vertexShader: THREE.ShaderLib[kind].vertexShader, fragmentShader: THREE.ShaderLib[kind].fragmentShader }; m.onBeforeCompile(sh, null); return sh; };
const FRAG_HUE = /#include <color_fragment>\s*\ndiffuseColor\.rgb = feralisRare\(diffuseColor\.rgb\);/;
const FRAG_GLOW = /outgoingLight \+= diffuseColor\.rgb \* uRareA \* \([^\n]*\);\s*\n#include <opaque_fragment>/;
const VERT_DECL = /#include <common>\s*\nvarying float vRareH; uniform float uRareY0, uRareK;/;
const VERT_H = /#include <skinning_vertex>\s*\nvRareH = \(transformed\.y - uRareY0\) \* uRareK;/;

test('as âncoras do sombreador existem nos materiais que o carregador altera', opts, () => {
  for (const k of ['standard', 'basic', 'lambert', 'phong', 'toon']) {
    const { vertexShader: v, fragmentShader: f } = THREE.ShaderLib[k];
    assert.match(v, /#include <common>/, `${k}: common no vértice`); assert.match(v, /#include <skinning_vertex>/, `${k}: skinning`);
    assert.match(f, /#include <common>/, `${k}: common no fragmento`); assert.match(f, /#include <color_fragment>/, `${k}: cor`); assert.match(f, /#include <opaque_fragment>/, `${k}: saída`);
    assert.ok(f.indexOf('vec3 outgoingLight') < f.indexOf('#include <opaque_fragment>'), `${k}: outgoingLight existe antes da saída`);
  }
  assert.ok(new THREE.MeshPhysicalMaterial().isMeshStandardMaterial, 'o material físico entra pelo tipo do standard');
  assert.ok(THREE.Material.prototype.customProgramCacheKey.call(new THREE.MeshStandardMaterial()), 'a chave padrão do Three não é vazia: o carregador precisa reconhecê-la');
});

test('instância comum: nada muda (os materiais são os do molde, sem liberação extra)', opts, async () => {
  const create = await loadCreate(), { lib, tplMat } = makeLib(create);
  const inst = await lib.makeInstance('mushnub');
  assert.equal(inst.shiny, false);
  assert.equal(mats(inst).length, 2); assert.ok(mats(inst).every(m => m === tplMat), 'compartilha o material com o molde, como antes');
  assert.equal(inst.root.userData.dispose, undefined);
  assert.equal(inst.rareU, undefined);
});

test('instância rara: um clone por material e geometria, a mesma cor para a espécie, um programa para todas', opts, async () => {
  const create = await loadCreate(), { lib, tplMat } = makeLib(create);
  const inst = await lib.makeInstance('mushnub', { shiny: true }), again = await lib.makeInstance('mushnub', { shiny: true }), ms = mats(inst);
  assert.equal(inst.shiny, true);
  assert.equal(ms.length, 2); assert.equal(new Set(ms).size, 1, 'as duas malhas dividem material e geometria: um clone só');
  assert.ok(ms.every(m => m !== tplMat && m.isMeshStandardMaterial), 'clones do material do molde, nunca o molde');
  assert.equal(tplMat.onBeforeCompile, THREE.Material.prototype.onBeforeCompile, 'o molde não é tocado');
  assert.equal(tplMat.customProgramCacheKey, THREE.Material.prototype.customProgramCacheKey);
  assert.equal(ms[0].customProgramCacheKey(), 'feralis-rare', 'uma chave de programa para todas as raras do mesmo tipo de material');
  assert.equal(inst.rareU.uRareHue.value, again.rareU.uRareHue.value, 'o tom é da espécie: igual em todo indivíduo raro');
  const h = inst.rareU.uRareHue.value * 180 / Math.PI; assert.ok(h >= 120 && h <= 240, `tom da forma rara longe do original (${h.toFixed(1)}°)`);
  assert.ok(inst.rareU.uRareA.value > 1, 'nasce acendendo mais forte');
  const t0 = inst.rareU.uRareT.value, a0 = inst.rareU.uRareA.value; inst.update(1);
  assert.ok(inst.rareU.uRareT.value > t0 && inst.rareU.uRareA.value < a0 && inst.rareU.uRareA.value > 1, 'a faixa corre e o brilho assenta');
});

test('o sombreador da forma rara gira o tom depois de textura, cor e vértice, e acende antes da saída', opts, async () => {
  const create = await loadCreate(), { lib } = makeLib(create, { split: true });
  const inst = await lib.makeInstance('mushnub', { shiny: true }), [std, bas] = mats(inst);
  assert.ok(std.isMeshStandardMaterial && bas.isMeshBasicMaterial, 'um de cada tipo: com luz e sem luz');
  assert.equal(std.customProgramCacheKey(), 'feralis-rare'); assert.equal(bas.customProgramCacheKey(), 'feralis-rare');   // o Three separa os tipos pelo resto da chave
  for (const [m, kind] of [[std, 'standard'], [bas, 'basic']]) {
    const sh = compile(m, kind), f = sh.fragmentShader;
    assert.ok(f.indexOf('vec3 feralisRare(vec3 c)') < f.indexOf('void main()'), `${kind}: a função vem antes do main`);
    assert.match(f, FRAG_HUE, `${kind}: o giro depois de textura, cor do material e cor por vértice`);
    assert.match(f, FRAG_GLOW, `${kind}: o brilho antes da saída`);
    assert.match(sh.vertexShader, VERT_DECL, `${kind}: declaração no vértice`);
    assert.match(sh.vertexShader, VERT_H, `${kind}: altura do ponto já com o esqueleto`);
    for (const k of ['uRareHue', 'uRareT', 'uRareA', 'uRareTint', 'uRareY0', 'uRareK']) assert.ok(sh.uniforms[k], `${kind}: uniform ${k}`);
    assert.equal(sh.uniforms.uRareHue, inst.rareU.uRareHue, `${kind}: o uniform é o da instância (o update anima sem tocar no material)`);
    assert.equal((f.match(/\{/g) || []).length, (f.match(/\}/g) || []).length, `${kind}: chaves fecham`);
  }
});

test('quem tem asas (sombreador próprio) recebe os dois: a chave do programa guarda as duas coisas', opts, async () => {
  const create = await loadCreate(), { lib } = makeLib(create, { flies: true, wide: true });
  const common = await lib.makeInstance('mushnub'), rare = await lib.makeInstance('mushnub', { shiny: true });
  assert.ok(mats(common).every(m => m.customProgramCacheKey() === 'feralis-flap'), 'a comum continua com a chave de antes');
  assert.ok(mats(rare).every(m => m.customProgramCacheKey() === 'feralis-rare+feralis-flap'), 'a rara não divide o programa com a comum');
  assert.equal(mats(common)[0].customProgramCacheKey() === mats(rare)[0].customProgramCacheKey(), false);
  const sh = compile(mats(rare)[0], 'standard');
  assert.match(sh.vertexShader, /uniform float uFlapT, uFlapA;/); assert.match(sh.vertexShader, VERT_H);
  assert.match(sh.fragmentShader, FRAG_HUE);
  assert.ok(sh.uniforms.uToRig && sh.uniforms.uRareHue, 'os uniforms dos dois efeitos estão no mesmo sombreador');
});

test('material sem os trechos de sombreador do jogo fica como está, e o resto vira forma rara', opts, async () => {
  const create = await loadCreate(), { lib, tplShader } = makeLib(create, { shader: true });
  const inst = await lib.makeInstance('mushnub', { shiny: true }), ms = mats(inst);
  assert.equal(ms.length, 2);
  assert.ok(ms.includes(tplShader), 'o material estranho segue compartilhado com o molde, sem clonar');
  assert.equal(ms.filter(m => m.customProgramCacheKey() === 'feralis-rare').length, 1, 'o material do jogo recebe a forma rara');
});

test('ao descartar a instância rara, os clones são liberados e o molde não', opts, async () => {
  const create = await loadCreate(), { lib, tplMat } = makeLib(create);
  const inst = await lib.makeInstance('mushnub', { shiny: true }), clones = mats(inst);
  let freed = 0, tplFreed = 0;
  for (const m of clones) m.addEventListener('dispose', () => freed++);
  tplMat.addEventListener('dispose', () => tplFreed++);
  assert.equal(typeof inst.root.userData.dispose, 'function');
  lib.disposeInstance(inst);
  assert.equal(freed, clones.length, 'um dispose por clone');
  assert.equal(tplFreed, 0, 'o molde segue compartilhado');
});
