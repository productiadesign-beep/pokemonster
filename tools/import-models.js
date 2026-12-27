// Importador de modelos 3D para a biblioteca do Feralis. Aceita um .zip, uma pasta ou um arquivo .glb/.gltf.
// Copia cada modelo para assets/imported/<id>/ e cria o registro em library.imported.js.
// Também é usado pela tela de importação (importar.html), por meio de import-api.js.
//
//   node tools/import-models.js <origem> --license "<licença>" --source-url <url> [opções]
//
//   --list              só lista os modelos encontrados na origem, sem importar
//   --dry-run           mostra o que seria importado, sem gravar nada
//   --filter <texto>    importa só os caminhos que contêm o texto (pode repetir; vale qualquer um)
//   --only <json>       importa só os caminhos exatos da lista JSON
//   --only-file <arq>  igual a --only, lendo a lista de um arquivo (listas grandes não cabem na linha de comando)
//   --limit <n>         máximo de modelos por execução (padrão 25)
//   --author <nome>     autor do asset (padrão: "não informado")
//   --type <Tipo>       tipo de combate dos importados (padrão: Planta) — um dos tipos de MOVES em shared.js
//   --height <m>        altura no jogo (padrão 1.5)
//   --arena <0,2>       arenas em que aparecem como selvagens (padrão: nenhuma)
//   --starter           disponíveis como criatura inicial
//   --remove <id>       remove um importado (registro e arquivos)
//   --update <id> --data <json>   altera name, type, hp, atk, def, height, arenas, starter, rotY de um importado
//   --auto-size         recalcula a altura de todos os importados pela geometria real de cada modelo, mantendo a proporção
//                       entre eles (por origem). --scale <k> fixa metros de jogo por unidade do arquivo; sem ele, a mediana
//                       de cada origem vira 1.5 m. Atributos ainda no padrão passam a acompanhar o porte (--force-stats: todos)
//   --export-sheet <csv>  grava uma planilha com os dados de todos os importados, para editar no Excel
//   --apply-sheet <csv>   aplica a planilha editada. Colunas aceitas: id, nome, tipo, tipo_secundario, zona, habitat, altura, peso_kg,
//                         vida, ataque, defesa, ataque_especial, defesa_especial, velocidade, experiencia_base, arenas, inicial.
//                         Com ataque_especial presente, a planilha é tratada como ficha completa (escala 1–255, altura real em metros)
//   --keep-names          com --apply-sheet: não mexe nos nomes (ignora a coluna nome)
//   --json              saída em JSON (uma linha), para uso por outros programas
//
// --license e --source-url são obrigatórios: registre a licença real do arquivo e de onde ele veio.
// Você é responsável por ter o direito de usar o que importa.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openZip } = require('./zip-reader.js');
const { parseGltf, describe, nativeSize } = require('./gltf-info.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'library.imported.js');
const DEST = path.join(ROOT, 'assets', 'imported');
const SAFE = /^[\w.\/-]+$/;                                   // o servidor só serve caminhos com estes caracteres

const args = process.argv.slice(2), opt = { filter: [] }, pos = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (!a.startsWith('--')) { pos.push(a); continue; }
  const k = a.slice(2);
  if (['list', 'dry-run', 'starter', 'json', 'auto-size', 'force-stats', 'keep-names'].includes(k)) opt[k] = true;
  else if (k === 'filter') opt.filter.push(String(args[++i]).toLowerCase());
  else opt[k] = args[++i];
}
const say = (...a) => { if (!opt.json) console.log(...a); };
const finish = result => { if (opt.json) console.log(JSON.stringify(result)); process.exit(0); };
const fail = msg => { if (opt.json) console.log(JSON.stringify({ error: msg })); else console.error('✗ ' + msg); process.exit(1); };

const imported = fs.existsSync(OUT) ? require(OUT) : [];
function save(list) {
  fs.writeFileSync(OUT, `// Personagens importados por tools/import-models.js. O importador regrava este arquivo; edite à vontade os valores
// dos registros (name, types, stats, base, size, height, habitat, zone, rarity, arenas, starter, model.rotY, model.animations) — eles são preservados.
(function (root) {
  const IMPORTED = ${JSON.stringify(list, null, 2).replace(/\n/g, '\n  ')};
  root.FERALIS_IMPORTED = IMPORTED;
  if (typeof module !== 'undefined' && module.exports) module.exports = IMPORTED;
})(typeof globalThis !== 'undefined' ? globalThis : this);
`);
}
const S = require('../shared.js');
const checkArenas = (a, fail_ = fail) => { if (!Array.isArray(a) || a.some(x => !Number.isInteger(x) || x < 0 || x >= S.BATTLE)) fail_(`arenas aceitam índices de 0 a ${S.BATTLE - 1}`); return [...new Set(a)]; };

if (opt.remove) {
  const i = imported.findIndex(r => r.id === opt.remove);
  if (i < 0) fail(`"${opt.remove}" não está entre os importados`);
  imported.splice(i, 1); save(imported);
  fs.rmSync(path.join(DEST, opt.remove), { recursive: true, force: true });
  say(`Removido: ${opt.remove}. Reinicie o servidor.`);
  finish({ removed: opt.remove });
}
function applyData(r, d, fail) {
  if (d.name !== undefined) { const n = String(d.name).trim().slice(0, 24); if (!n) fail('nome vazio'); r.name = n; }
  if (d.type !== undefined) { if (!S.MOVES[d.type]) fail(`tipo "${d.type}" não existe`); r.types = [d.type, ...r.types.slice(1).filter(t => t !== d.type)]; }
  if (d.type2 !== undefined) { if (d.type2 && !S.MOVES[d.type2]) fail(`tipo secundário "${d.type2}" não existe`); r.types = d.type2 && d.type2 !== r.types[0] ? [r.types[0], d.type2] : [r.types[0]]; }
  if (d.rarity !== undefined) { if (!d.rarity) delete r.rarity; else if (!S.RARITY[d.rarity]) fail(`raridade "${d.rarity}" não existe (use Lendário, Mítico ou deixe vazio)`); else r.rarity = d.rarity; }
  if (d.zone !== undefined) { if (!d.zone) delete r.zone; else if (!S.ZONES[d.zone]) fail(`zona "${d.zone}" não existe (use ${Object.values(S.ZONES).join(', ')})`); else r.zone = d.zone; }
  if (d.base !== undefined) {                                   // ficha completa: o jogo converte para a escala das mecânicas (shared.js, specOf)
    const b = {}; for (const k of ['hp', 'atk', 'def', 'spa', 'spd', 'spe', 'xp']) if (d.base[k] !== undefined) { const v = Math.round(Number(d.base[k])); if (!(v >= 1 && v <= 999)) fail(`${k} deve ficar entre 1 e 999`); b[k] = v; }
    if (!(b.hp && b.atk && b.def)) fail('a ficha completa precisa de vida, ataque e defesa'); r.base = b; delete r.autoStats;
  }
  if (d.size !== undefined) { const m = Number(d.size.m), kg = Number(d.size.kg); if (!(m > 0 && m <= 100)) fail('altura real deve ficar entre 0 e 100 m'); r.size = kg > 0 ? { m, kg } : { m }; }
  for (const k of ['hp', 'atk', 'def']) if (d[k] !== undefined) { const v = Math.round(Number(d[k])); if (!(v >= 1 && v <= 999)) fail(`${k} deve ficar entre 1 e 999`); r.stats[k] = v; }
  if (d.height !== undefined) { const v = Number(d.height); if (!(v >= 0.2 && v <= 12)) fail('altura deve ficar entre 0.2 e 12'); r.height = v; }
  if (d.rotY !== undefined) { const v = Number(d.rotY); if (!isFinite(v)) fail('rotY inválido'); if (v) r.model.rotY = v; else delete r.model.rotY; }
  if (d.arenas !== undefined) { const a = checkArenas(d.arenas, fail); if (a.length) r.arenas = a; else delete r.arenas; }
  if (d.starter !== undefined) { if (d.starter) r.starter = true; else delete r.starter; }
  if (d.habitat !== undefined) { if (!d.habitat) delete r.habitat; else if (!S.HABITATS[d.habitat]) fail(`habitat "${d.habitat}" não existe (use ${Object.keys(S.HABITATS).join(', ')})`); else r.habitat = d.habitat; }
}
if (opt.update) {
  const r = imported.find(r => r.id === opt.update);
  if (!r) fail(`"${opt.update}" não está entre os importados`);
  let d; try { d = JSON.parse(opt.data || ''); } catch { fail('--data precisa ser um JSON'); }
  applyData(r, d, fail);
  if (['hp', 'atk', 'def'].some(k => d[k] !== undefined)) delete r.autoStats;
  save(imported);
  say(`Atualizado: ${r.id}. Reinicie o servidor.`);
  finish({ updated: r });
}

if (opt['auto-size']) {
  const sized = [], failed = [];
  for (const r of imported) {
    try { const f = path.join(ROOT, r.model.file), s = nativeSize(parseGltf(fs.readFileSync(f), /\.gltf$/i.test(f))); if (!s) throw new Error('sem medidas'); r.nativeHeight = +s.y.toPrecision(5); sized.push(r); }
    catch (e) { failed.push([r.id, e.message]); }
  }
  const groups = new Map(); for (const r of sized) { const k = r.source?.url || ''; groups.set(k, [...(groups.get(k) || []), r]); }
  const DEF = r => r.stats.hp === 50 && r.stats.atk === 10 && r.stats.def === 6;
  let clamped = 0, stats = 0; const scales = [];
  for (const [url, list] of groups) {
    const hs = list.map(r => r.nativeHeight).sort((a, b) => a - b), median = hs[Math.floor(hs.length / 2)], k = opt.scale ? Number(opt.scale) : 1.5 / median;
    if (!(k > 0) || !isFinite(k)) fail('--scale inválido');
    scales.push({ origem: url, modelos: list.length, menor: hs[0], mediana: median, maior: hs[hs.length - 1], fator: +k.toPrecision(4) });
    for (const r of list) {
      // sem --scale, as diferenças são suavizadas (expoente 0.8) para o maior não virar um prédio e o menor não sumir
      const raw = opt.scale ? r.nativeHeight * k : 1.5 * (r.nativeHeight / median) ** 0.8, h = Math.min(7, Math.max(0.35, raw)); if (h !== raw) clamped++;
      const wasAuto = DEF(r) || r.autoStats;
      r.height = Math.round(h * 100) / 100;
      if (wasAuto || opt['force-stats']) {                    // porte maior = mais vida e força; quem já foi editado à mão fica como está
        const q = r.height / 1.5; r.stats = { hp: Math.round(Math.min(220, Math.max(22, 50 * q ** 0.65))), atk: Math.round(Math.min(40, Math.max(5, 10 * q ** 0.5))), def: Math.round(Math.min(26, Math.max(3, 6 * q ** 0.5))) };
        r.autoStats = true; stats++;
      }
    }
  }
  save(imported);
  if (!opt.json) console.table(scales);
  say(`${sized.length} tamanho(s) recalculado(s) · ${stats} com atributos ajustados ao porte · ${clamped} limitado(s) à faixa 0.35–7 m · ${failed.length} sem medida.`);
  finish({ resized: sized.length, stats, clamped, failed, scales, records: sized });
}
// numero, forma e arquivo_de_origem identificam o modelo e são só para leitura; as demais colunas são aplicadas de volta.
// Quem tem ficha completa (r.base / r.size) sai na escala da ficha; os demais, na escala do jogo, com as colunas extras vazias.
const COLS = ['id', 'numero', 'forma', 'nome', 'tipo', 'tipo_secundario', 'raridade', 'zona', 'habitat', 'altura', 'peso_kg', 'vida', 'ataque', 'defesa', 'ataque_especial', 'defesa_especial', 'velocidade', 'experiencia_base', 'arenas', 'inicial', 'arquivo_de_origem'];
// A planilha pode usar os nomes de tipo e de zona de outras tabelas; aqui eles viram os do jogo.
const TYPE_ALIAS = { normal: 'Neutro', terrestre: 'Terra', pedra: 'Terra', sombrio: 'Sombra', lutador: 'Luta', 'aço': 'Metal', aco: 'Metal' };
const ZONE_ALIAS = { pradaria: 'plain', floresta: 'forest', montanha: 'mountain', caverna: 'cave', mar: 'sea', 'waters-edge': 'shore', 'beira d’água': 'shore', "beira d'água": 'shore', 'terreno acidentado': 'rough', urban: 'urban', urbano: 'urban', povoado: 'urban', raro: 'rare' };
const typeOf = v => { const k = v.trim().toLowerCase(); return TYPE_ALIAS[k] || Object.keys(S.MOVES).find(t => t.toLowerCase() === k) || v; };
const zoneOf = v => { const k = v.trim().toLowerCase(); return S.ZONES[k] ? k : ZONE_ALIAS[k] || v; };
if (opt['export-sheet']) {
  const q = v => /[;"\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  const lines = [COLS.join(';'), ...imported.map(r => { const b = r.base || {}, full = !!r.base; return [r.id, r.num ?? '', r.form || '', r.name, r.types[0], r.types[1] || '', r.rarity ? S.RARITY[r.rarity] : '', r.zone ? S.ZONES[r.zone] : '', r.habitat || '',
    r.size ? r.size.m : r.height, r.size?.kg ?? '', full ? b.hp : r.stats.hp, full ? b.atk : r.stats.atk, full ? b.def : r.stats.def, b.spa ?? '', b.spd ?? '', b.spe ?? '', b.xp ?? '',
    (r.arenas || []).join(' '), r.starter ? 'sim' : '', r.importedFrom || ''].map(q).join(';'); })];
  fs.writeFileSync(opt['export-sheet'], '\ufeff' + lines.join('\r\n') + '\r\n');
  say(`Planilha com ${imported.length} personagem(ns) gravada em ${opt['export-sheet']}. Arenas: ${S.ARENAS.slice(0, S.BATTLE).map((a, i) => i + '=' + a.name).join(', ')}. Tipos: ${Object.keys(S.MOVES).join(', ')}. Zonas: ${Object.values(S.ZONES).join(', ')}. Habitats: ${Object.keys(S.HABITATS).join(', ')}.`);
  finish({ exported: imported.length });
}
if (opt['apply-sheet']) {
  let text; try { text = fs.readFileSync(opt['apply-sheet'], 'utf8').replace(/^\ufeff/, ''); } catch { fail('não foi possível ler a planilha'); }
  const first = text.split(/\r?\n/)[0], sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', inq = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (inq) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inq = false; } else cell += c; }
    else if (c === '"') inq = true; else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase()), col = n => head.indexOf(n);
  if (col('id') < 0) fail('a planilha precisa da coluna "id"');
  const byId = new Map(imported.map(r => [r.id, r])), changed = [], errors = [];
  const numv = v => Number(String(v).replace(',', '.'));
  rows.forEach((cells, n) => {
    const get = name => { const i = col(name); return i < 0 ? undefined : (cells[i] ?? '').trim(); }, id = get('id');
    if (!id) return;
    const r = byId.get(id); if (!r) return errors.push([n + 2, id, 'id não está entre os importados']);
    const d = {}, set = (key, name, conv) => { const v = get(name); if (v !== undefined && v !== '') d[key] = conv(v); };
    if (!opt['keep-names']) set('name', 'nome', String);
    set('type', 'tipo', typeOf); if (col('tipo_secundario') >= 0) d.type2 = typeOf(get('tipo_secundario') || '');
    // ficha completa (tem ataque_especial): vida/ataque/defesa estão na escala 1–255 e a altura é a real, em metros
    const full = col('ataque_especial') >= 0 && get('ataque_especial') !== '';
    if (full) {
      d.base = {}; for (const [k, name] of [['hp', 'vida'], ['atk', 'ataque'], ['def', 'defesa'], ['spa', 'ataque_especial'], ['spd', 'defesa_especial'], ['spe', 'velocidade'], ['xp', 'experiencia_base']]) { const v = get(name); if (v && (numv(v) > 0 || k !== 'xp')) d.base[k] = numv(v); }   // experiência 0 = não informada
      if (get('altura')) d.size = { m: numv(get('altura')), kg: numv(get('peso_kg') || '0') };
    } else { set('height', 'altura', numv); set('hp', 'vida', numv); set('atk', 'ataque', numv); set('def', 'defesa', numv); }
    // "habitat" pode trazer o modo de locomoção (land, water, aquatic, burrow, fly, sky) ou, em planilhas de fora, a zona (Pradaria, Montanha…)
    const hv = (get('habitat') || '').toLowerCase(), mv = col('habitat_movimento_original') >= 0 ? (get('habitat_movimento_original') || 'land').toLowerCase() : col('movimento') >= 0 ? (get('movimento') || '').toLowerCase() : undefined;
    if (col('raridade') >= 0) { const v = (get('raridade') || '').toLowerCase(); d.rarity = /^(lend|legend)/.test(v) ? 'legendary' : /^(m[ií]t|myth)/.test(v) ? 'mythical' : v; }
    if (col('zona') >= 0) d.zone = zoneOf(get('zona') || '');
    if (col('habitat') >= 0) { if (!hv || S.HABITATS[hv]) { if (mv === undefined) d.habitat = hv; } else if (col('zona') < 0) d.zone = zoneOf(hv); else d.habitat = hv; }
    if (col('habitat') >= 0 && col('zona') < 0 && !hv && mv !== undefined) d.zone = '';
    if (mv !== undefined) d.habitat = mv;
    if (col('arenas') >= 0) d.arenas = (get('arenas') || '').split(/[\s,]+/).filter(Boolean).map(Number);
    if (col('inicial') >= 0) d.starter = /^(sim|s|x|1|true|yes)$/i.test(get('inicial') || '');
    const before = JSON.stringify(r), copy = JSON.parse(before);
    try { applyData(copy, d, m => { throw new Error(m); }); } catch (e) { return errors.push([n + 2, id, e.message]); }
    if (JSON.stringify(copy) !== before) { if (['hp', 'atk', 'def'].some(k => copy.stats[k] !== r.stats[k])) delete copy.autoStats; if (copy.size) copy.height = S.heightOfSize(copy.size.m); Object.keys(r).forEach(k => delete r[k]); Object.assign(r, copy); changed.push(r); }
  });
  if (changed.length) save(imported);
  say(`${changed.length} personagem(ns) atualizado(s) pela planilha · ${errors.length} linha(s) com erro.`);
  for (const [line, id, why] of errors.slice(0, 40)) say(`  linha ${line} (${id}): ${why}`);
  finish({ changed: changed.length, errors, records: changed });
}

const src = pos[0];
if (!src || !fs.existsSync(src)) fail('informe a origem: um .zip, uma pasta ou um arquivo .glb/.gltf (veja o cabeçalho deste arquivo)');

// ---------- origem: lista de arquivos { name, size, read() } ----------
let files, close = () => {};
const st = fs.statSync(src);
try {
  if (st.isDirectory()) {
    files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else files.push({ name: path.relative(src, p).replace(/\\/g, '/'), size: fs.statSync(p).size, read: () => fs.readFileSync(p) });
      }
    })(src);
  } else if (/\.zip$/i.test(src)) {
    const z = openZip(src); files = z.entries; close = z.close;
  } else files = [{ name: path.basename(src), size: st.size, read: () => fs.readFileSync(src) }];
} catch (e) { fail('não foi possível ler a origem: ' + e.message); }

// Material desorganizado: procura modelos em qualquer profundidade, ignora lixo de sistema e, quando o mesmo modelo
// existe em .glb e .gltf na mesma pasta, fica com o .glb (arquivo único, sem dependências).
const byName = new Map(files.map(f => [f.name, f]));
const junk = n => /(^|\/)(__MACOSX|\.git|node_modules)\//.test(n) || /(^|\/)\._/.test(n);
let models = files.filter(f => /\.(glb|gltf)$/i.test(f.name) && !junk(f.name)).sort((a, b) => a.name.localeCompare(b.name));
models = models.filter(f => !(/\.gltf$/i.test(f.name) && byName.has(f.name.replace(/\.gltf$/i, '.glb'))));
const found = models.length;
if (opt.filter.length) models = models.filter(f => opt.filter.some(t => f.name.toLowerCase().includes(t)));
if (opt['only-file']) { try { opt.only = fs.readFileSync(opt['only-file'], 'utf8'); } catch { fail('não foi possível ler --only-file'); } }
if (opt.only) { let only; try { only = new Set(JSON.parse(opt.only)); } catch { fail('--only precisa ser uma lista JSON'); } models = models.filter(f => only.has(f.name)); }
// Nomes genéricos ("model.glb", "scene.gltf", "0001.glb"...) não dizem nada: usa o nome da pasta que contém o arquivo.
const GENERIC = /^(model|scene|mesh|untitled|export|output|default|source|file|object|main|final|new|copy|\d+)([ _-]?\d+)?$/i;
function baseName(name) {
  const parts = name.replace(/\.(glb|gltf)$/i, '').split('/');
  let b = parts.pop();
  while (GENERIC.test(b) && parts.length) b = parts.pop();
  return b;
}
say(`${files.length} arquivo(s) na origem · ${found} modelo(s) 3D` + (models.length !== found ? ` · ${models.length} selecionado(s)` : ''));
if (opt.list) {
  for (const f of models) say('  ' + f.name);
  close(); finish({ files: files.length, models: models.map(f => ({ name: f.name, size: f.size })) });
}
if (!models.length) { close(); finish({ files: files.length, done: [], skipped: [], retextured: [] }); }

if (!opt.license || !opt['source-url']) fail('--license e --source-url são obrigatórios (licença real do arquivo e de onde ele veio)');
const type = opt.type || 'Planta';
if (!S.MOVES[type]) fail(`tipo "${type}" não existe. Tipos: ${Object.keys(S.MOVES).join(', ')}`);
const height = Number(opt.height || 1.5);
if (!(height >= 0.2 && height <= 12)) fail('--height deve ficar entre 0.2 e 12');
const arenas = opt.arena ? checkArenas(String(opt.arena).split(',').map(Number)) : [];
const limit = Number(opt.limit || 25);

const taken = new Set(S.LIBRARY.map(r => r.id));
const nextDex = () => Math.max(0, ...S.LIBRARY.map(r => r.dex), ...imported.map(r => r.dex)) + 1;
const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'modelo';
const title = s => s.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase()).slice(0, 24);

// Texturas soltas: quando o modelo não traz imagem de cor embutida, procura imagens na mesma pasta (e subpastas)
// e associa cada material à imagem de nome mais parecido. Mapas que não são de cor (normal, rugosidade, máscara...) ficam de fora.
const IMG = /\.(png|jpe?g|webp)$/i;
const NONCOLOR = /(^|[^a-z0-9])(n|nrm|nor|norm|normal|normals|ao|occ|occlusion|rgh|rough|roughness|mtl|metal|metallic|metalness|spec|specular|gloss|height|disp|bump|emi|emission|emissive|mask|msk|lym|ilm|orm|amb|alpha|opacity|id)\d*$/i;
const COLOR = /(col|color|colour|alb|albedo|dif|diff|diffuse|base|basecolor)\d*$/i;
const norm = t => t.toLowerCase().replace(/[^a-z0-9]+/g, ''), toks = t => t.toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 1);
const dirOf = n => path.posix.dirname(n), stem = n => path.posix.basename(n).replace(/\.[^.]+$/, '');
const modelsIn = new Map(); for (const m of files) if (/\.(glb|gltf)$/i.test(m.name) && !junk(m.name)) modelsIn.set(dirOf(m.name), (modelsIn.get(dirOf(m.name)) || 0) + 1);
function looseTextures(f, g, id, used) {
  const mats = g.materials || [], sg = m => m.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture;
  const bare = mats.filter(m => !m.pbrMetallicRoughness?.baseColorTexture && !sg(m));
  if (mats.length && !bare.length) return null;
  const dir = dirOf(f.name), prefix = dir === '.' ? '' : dir + '/', base = norm(stem(f.name)), shared = modelsIn.get(dir) > 1;
  let cand = files.filter(x => IMG.test(x.name) && !junk(x.name) && x.name.startsWith(prefix) && !used.has(x.name) && !NONCOLOR.test(stem(x.name)));
  if (shared) {                                                  // pasta com vários modelos: só imagens que citam este modelo, e nada de subpastas de outros
    cand = cand.filter(x => { const n = norm(x.name.slice(prefix.length)); return base.length > 2 && n.includes(base) || toks(stem(f.name)).filter(t => t.length > 2 && toks(x.name.slice(prefix.length)).includes(t)).length > 0; });
  }
  if (!cand.length) return null;
  const score = (name, x) => { const a = norm(name), b = norm(stem(x.name)); if (!a) return 0;
    return (a.length > 2 && (b.includes(a) || a.includes(b)) ? 4 : 0) + toks(name).filter(t => toks(stem(x.name)).includes(t)).length + (COLOR.test(stem(x.name)) ? 0.5 : 0); };
  const map = {}, picked = new Map();
  const rel = x => { if (!picked.has(x)) { let n = path.posix.basename(x.name).replace(/[^\w.-]/g, '_'); while ([...picked.values()].includes('tex/' + n)) n = '_' + n; picked.set(x, 'tex/' + n); } return `assets/imported/${id}/${picked.get(x)}`; };
  for (const m of bare) { if (!m.name) continue; const best = cand.map(x => [score(m.name, x), x]).sort((a, b) => b[0] - a[0])[0]; if (best[0] >= 1) map[m.name] = rel(best[1]); }
  const fallback = cand.slice().sort((a, b) => (COLOR.test(stem(b.name)) - COLOR.test(stem(a.name))) || (score(stem(f.name), b) - score(stem(f.name), a)) || b.size - a.size)[0];
  if (cand.length === 1 || COLOR.test(stem(fallback.name)) || !Object.keys(map).length) map['*'] = rel(fallback);
  return { map, out: [...picked].map(([x, p]) => [p, x]) };
}
const done = [], skipped = [], records = [], retextured = [];
for (const f of models) {
  if (done.length >= limit) { skipped.push([f.name, `limite de ${limit} por execução`]); continue; }
  const base = baseName(f.name), isJson = /\.gltf$/i.test(f.name);
  try {
    const buf = f.read(), hash = crypto.createHash('sha1').update(buf).digest('hex');
    const already = imported.find(r => r.hash === hash);              // mesmo conteúdo, ainda que com outro nome ou em outra pasta
    const g = parseGltf(buf, isJson);
    if (already) {                                                // já importado: aproveita para associar texturas soltas que faltavam
      const tex = already.model.textures ? null : looseTextures(f, g, already.id, new Set((g.images || []).map(i => i.uri && path.posix.join(dirOf(f.name), decodeURIComponent(i.uri)))));
      if (!tex) { skipped.push([f.name, `conteúdo idêntico ao de "${already.id}"`]); continue; }
      if (!opt['dry-run']) { for (const [rel, x] of tex.out) { const p = path.join(DEST, already.id, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, x.read()); } already.model.textures = tex.map; records.push(already); }
      retextured.push({ id: already.id, origem: f.name, texturas: tex.out.length }); continue;
    }
    const info = describe(g);
    let id = slug(base); for (let n = 2; taken.has(id); n++) id = slug(base) + '-' + n;
    const out = [[id + (isJson ? '.gltf' : '.glb'), buf]];
    for (const uri of info.external) {                         // .gltf com .bin/texturas ao lado
      const rel = decodeURIComponent(uri);
      if (rel.includes('..') || path.isAbsolute(rel) || !SAFE.test(rel)) throw new Error(`arquivo externo com caminho não suportado: "${uri}" (converta o modelo para .glb)`);
      const dep = byName.get(path.posix.join(path.posix.dirname(f.name), rel));
      if (!dep) throw new Error(`arquivo externo ausente na origem: ${uri}`);
      out.push([rel, dep.read()]);
    }
    const rec = { id, dex: nextDex(), name: title(base), types: [type], stats: { hp: 50, atk: 10, def: 6 }, height,
      model: { file: `assets/imported/${id}/${out[0][0]}` },
      source: { author: opt.author || 'não informado', url: opt['source-url'], license: opt.license },
      importedFrom: f.name, hash, integrated: true };
    const ns = nativeSize(g); if (ns) rec.nativeHeight = +ns.y.toPrecision(5);
    const tex = looseTextures(f, g, id, new Set(info.external.map(u => path.posix.join(dirOf(f.name), decodeURIComponent(u)))));
    if (tex) { rec.model.textures = tex.map; for (const [rel, x] of tex.out) out.push([rel, x.read()]); }
    if (arenas.length) rec.arenas = arenas;
    if (opt.starter) rec.starter = true;
    if (!opt['dry-run']) for (const [rel, data] of out) {
      const p = path.join(DEST, id, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data);
    }
    taken.add(id); imported.push(rec); records.push(rec);
    done.push({ id, dex: rec.dex, origem: f.name, KB: Math.round(buf.length / 1024), malhas: info.meshes, texturas: info.images + (tex ? tex.out.length : 0), 'animações': info.clips.length, 'extensões': info.extensions.map(e => e.replace(/^(KHR|EXT)_/, '')).join(',') || '-' });
  } catch (e) { skipped.push([f.name, e.message]); }
}
close();
if (done.length && !opt.json) console.table(done);
for (const [n, why] of skipped) say(`  pulado  ${n}: ${why}`);
if (opt['dry-run']) say(`\nSimulação: ${done.length} seriam importados. Nada foi gravado.`);
else if (done.length || retextured.length) {
  save(imported);
  if (retextured.length) say(`${retextured.length} modelo(s) já importado(s) receberam texturas soltas encontradas na origem.`);
  say(`\n${done.length} importado(s) em assets/imported/ e registrados em library.imported.js.`);
  say('Próximos passos: ajuste nome, tipo e atributos em library.imported.js, rode "node tools/validate-library.js" e reinicie o servidor.');
}
finish({ files: files.length, done, skipped, retextured, records: opt['dry-run'] ? [] : records });
