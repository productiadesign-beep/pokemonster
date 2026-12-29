// Gera evolutions.js: as linhas de evolução e o custo de XP de todos os personagens importados.
// Uso: node tools/build-evolutions.js        (precisa de pokeapi_cache.json, o cache criado por atualizar_pokemon_api.py)
//
// De onde vem cada coisa:
//   quem evolui para quem   cadeias de evolução da PokeAPI, casadas com a biblioteca pelo número da espécie (num) e pela forma
//                           (Normal com Normal, Shiny com Shiny, Alola com Alola…). Forma regional sem par evolui para a Normal.
//                           Mega, Gigantamax, Primal e afins não evoluem. Linha que se divide (Eevee) segue o primeiro ramo que existe.
//   em que nível            o nível original da evolução convertido para a escala do jogo (× 0,45). Evolução que no original
//                           não é por nível (pedra, troca, amizade) recebe um nível estimado: bebê 12, primeira 22, segunda 38.
//                           Por isso não há padrão: inseto evolui cedo, dragão demora, cada linha no seu ritmo.
//   custo de XP (rate)      pela força da última forma da linha (soma dos atributos base): linha fraca paga menos XP por nível,
//                           linha forte paga mais. Vale para todas as formas da linha e para quem não evolui (lendários pagam o teto).
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '..');
const CACHE = path.join(ROOT, 'pokeapi_cache.json'), OUT = path.join(ROOT, 'evolutions.js');
if (!fs.existsSync(CACHE)) { console.error('Falta pokeapi_cache.json (rode atualizar_pokemon_api.py).'); process.exit(1); }
const cache = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
const IMPORTED = require(path.join(ROOT, 'library.imported.js'));

const SCALE = 0.45, GUESS = { baby: 12, first: 22, second: 38 };
const NO_EVO = /mega|gmax|primal|origem|sombra|único|^x$|^y$|^za|^x shiny|^y shiny/i;       // formas que são um fim em si
const numOf = url => Number(url.match(/\/(\d+)\/?$/)[1]);

// espécie (num) -> lista de [num seguinte, nível original ou null, estágio, a origem é bebê]
const nextOf = new Map();
for (const [url, data] of Object.entries(cache)) {
  if (!/\/evolution-chain\/\d+\/?$/.test(url) || !data || !data.chain) continue;
  const walk = (node, stage) => {
    const from = numOf(node.species.url);
    for (const child of node.evolves_to || []) {
      const det = (child.evolution_details || []).find(d => d.min_level) || (child.evolution_details || [])[0] || {};
      if (!nextOf.has(from)) nextOf.set(from, []);
      nextOf.get(from).push({ to: numOf(child.species.url), level: det.min_level || null, stage, baby: !!node.is_baby });
      walk(child, stage + 1);
    }
  };
  walk(data.chain, 0);
}

const byKey = new Map();                                       // "num|forma" -> registro (o primeiro, se houver repetidos)
for (const r of IMPORTED) if (r.num && r.form && !byKey.has(r.num + '|' + r.form)) byKey.set(r.num + '|' + r.form, r);
const bst = r => r.base ? r.base.hp + r.base.atk + r.base.def + r.base.spa + r.base.spd + r.base.spe : 0;

const next = {};                                               // id -> [id seguinte, nível no jogo]
for (const r of IMPORTED) {
  if (!r.num || !r.form || NO_EVO.test(r.form)) continue;
  for (const e of nextOf.get(r.num) || []) {
    const target = byKey.get(e.to + '|' + r.form) || (/alola|galar|hisui|^f$|^m$/i.test(r.form) ? byKey.get(e.to + '|Normal') : null);
    if (!target || target.id === r.id) continue;
    next[r.id] = [target.id, e.level || (e.baby ? GUESS.baby : e.stage === 0 ? GUESS.first : GUESS.second)];
    break;
  }
}
// escala do jogo; a segunda evolução nunca vem colada na primeira
const prevOf = {}; for (const [id, [to]] of Object.entries(next)) prevOf[to] ??= id;
const gameLevel = id => {
  const own = Math.max(2, Math.round(next[id][1] * SCALE)), prev = prevOf[id];
  return prev && next[prev] ? Math.max(own, gameLevel(prev) + 3) : own;
};
const levels = {}; for (const id of Object.keys(next)) levels[id] = gameLevel(id);
for (const id of Object.keys(next)) next[id][1] = levels[id];

// custo de XP: pela força da última forma da linha
const byId = new Map(IMPORTED.map(r => [r.id, r]));
const lastOf = id => { let cur = id; for (let i = 0; i < 6 && next[cur]; i++) cur = next[cur][0]; return cur; };
const rate = {};
for (const r of IMPORTED) {
  const top = bst(byId.get(lastOf(r.id)) || r); if (!top) continue;
  const v = Math.min(1.7, Math.max(0.8, 0.8 + (top - 400) / 200)), k = Math.round(v * 20) / 20;
  if (k !== 1) rate[r.id] = k;
}

fs.writeFileSync(OUT, `// Linhas de evolução e custo de XP dos personagens importados. Gerado por tools/build-evolutions.js — não edite à mão:
// ajuste as regras no gerador e rode de novo.   next: id -> [forma seguinte, nível em que evolui]   rate: id -> multiplicador do XP por nível (1 quando ausente)
(function (root) {
  const EVOLUTIONS = ${JSON.stringify({ next, rate })};
  root.FERALIS_EVOLUTIONS = EVOLUTIONS;
  if (typeof module !== 'undefined' && module.exports) module.exports = EVOLUTIONS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
`);
const n = Object.keys(next).length, lv = Object.values(next).map(v => v[1]);
console.log(`${n} evoluções ligadas (níveis de ${Math.min(...lv)} a ${Math.max(...lv)}); custo de XP definido para ${Object.keys(rate).length} personagens. Arquivo: evolutions.js`);
