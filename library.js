// Biblioteca de personagens do Feralis: SOMENTE DADOS. Nada aqui desenha ou carrega modelos.
// Carregado pelo navegador (antes de shared.js) e pelo servidor (require). Para adicionar um
// personagem, acrescente um registro neste arquivo e coloque o modelo em assets/ — veja BIBLIOTECA.md.
//
// Registro:
//   id          identificador único (também é a chave usada nos saves)
//   dex         número no Bestiário (único)
//   num / form  número e forma do modelo na coleção de origem (opcionais; vêm do nome do arquivo importado). Vários registros
//               podem ter o mesmo num (formas e cores do mesmo modelo); o Bestiário mostra num quando existe, senão dex
//   name        nome exibido
//   types       um ou dois tipos de MOVES (shared.js); o primeiro é o tipo dos ataques, os dois contam na defesa e no ambiente
//   stats       { hp, atk, def } no nível 1
//   base / size ficha completa vinda da planilha (opcionais): base { hp, atk, def, spa, spd, spe, xp } na escala 1–255 e size { m, kg }.
//               Quando existem, o jogo calcula stats e altura a partir deles (shared.js, specOf)
//   rarity      'legendary' ou 'mythical' (opcional): fora das arenas e das iniciais; só aparece no seu covil remoto (shared.js, lairOf)
//   zone        tipo de lugar em que vive: plain, forest, mountain, cave, sea, shore, rough, urban, rare (opcional)
//   height      altura em metros dentro do jogo; o modelo é normalizado para esta altura
//   evolves / evolveAt   próxima forma e nível em que evolui (opcional)
//   habitat     onde vive: land, water (anfíbio), aquatic (peixe: nunca sai da água), burrow (escavador), fly, sky (voa muito alto).
//               Opcional: sem ele vale o tipo (Água = water, Terra = burrow, Voador = fly; os demais = land)
//   starter     true se pode ser escolhido na tela inicial (opcional)
//   arenas      índices das arenas (0-4) em que aparece como selvagem (opcional; o elenco base usa os pools de shared.js)
//   description texto do Bestiário (opcional)
//   model       { file, rotY?, fly?, textures?, animations? }
//                 file        caminho .glb/.gltf relativo à raiz do projeto
//                 rotY        giro em radianos, para modelos que não olham para +Z
//                 fly         true = flutua acima do chão (padrão: deduzido das animações)
//                 textures    arquivos externos de textura, quando o modelo não os embute
//                 animations  { idle, walk, run, jump, attack, hit, death } -> nome do clipe no arquivo,
//                             quando os nomes não seguem os padrões reconhecidos pelo carregador
//   source      { author, url, license, licenseUrl } — origem e condições de uso do asset (obrigatório)
//   integrated  true somente quando o arquivo do modelo existe e foi validado (node tools/validate-library.js).
//               Registros com integrated:false ficam no catálogo como "modelo pendente" e não entram no jogo.
(function (root) {
  const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
  const quaternius = id => ({ author: 'Quaternius', url: 'https://poly.pizza/m/' + id, license: 'CC0 1.0', licenseUrl: CC0 });
  const glb = id => ({ file: 'assets/' + id + '.glb' });

  const LIBRARY = [
    // linhas de evolução (cada forma é o mesmo monstro, mais crescido)
    { id: 'mushnub',    dex: 1,  name: 'Fungito',    types: ['Planta'],   stats: { hp: 48, atk: 9,  def: 7 },  height: 1.3, evolves: 'mushnub2',   evolveAt: 3, starter: true,
      model: glb('mushnub'),    source: quaternius('LWKmS30Xxl'), integrated: true },
    { id: 'mushnub2',   dex: 2,  name: 'Fungardo',   types: ['Planta'],   stats: { hp: 66, atk: 13, def: 9 },  height: 1.9, evolves: 'mushking',   evolveAt: 6,
      model: glb('mushnub2'),   source: quaternius('0SZyA6MV51'), integrated: true },
    { id: 'mushking',   dex: 3,  name: 'Rei Fungal', types: ['Planta'],   stats: { hp: 88, atk: 17, def: 12 }, height: 2.6,
      model: glb('mushking'),   source: quaternius('grnFTziU8u'), integrated: true },
    { id: 'glub',       dex: 4,  name: 'Glubito',    types: ['Água'],     stats: { hp: 46, atk: 10, def: 6 },  height: 1.3, evolves: 'glub2',      evolveAt: 3, starter: true,
      model: glb('glub'),       source: quaternius('x59pqJscry'), integrated: true },
    { id: 'glub2',      dex: 5,  name: 'Glubarão',   types: ['Água'],     stats: { hp: 68, atk: 14, def: 8 },  height: 2.0,
      model: glb('glub2'),      source: quaternius('Z9lddNpM1M'), integrated: true },
    { id: 'goleling',   dex: 6,  name: 'Golito',     types: ['Terra'],    stats: { hp: 52, atk: 9,  def: 8 },  height: 1.3, evolves: 'goleling2',  evolveAt: 3, starter: true,
      model: glb('goleling'),   source: quaternius('71gomWolax'), integrated: true },
    { id: 'goleling2',  dex: 7,  name: 'Golemor',    types: ['Terra'],    stats: { hp: 76, atk: 13, def: 11 }, height: 2.1,
      model: glb('goleling2'),  source: quaternius('iHEuXiH6Aj'), integrated: true },
    { id: 'armabee',    dex: 8,  name: 'Zumbito',    types: ['Voador'],   stats: { hp: 42, atk: 11, def: 5 },  height: 1.2, evolves: 'armabee2',   evolveAt: 3, starter: true,
      model: glb('armabee'),    source: quaternius('42djT5zJnx'), integrated: true },
    { id: 'armabee2',   dex: 9,  name: 'Zumbarda',   types: ['Voador'],   stats: { hp: 62, atk: 15, def: 7 },  height: 1.9,
      model: glb('armabee2'),   source: quaternius('GcttdvsqsQ'), integrated: true },
    { id: 'alpaking',   dex: 10, name: 'Alpaquim',   types: ['Psíquico'], stats: { hp: 46, atk: 10, def: 6 },  height: 1.3, evolves: 'alpaking2',  evolveAt: 3, starter: true,
      model: glb('alpaking'),   source: quaternius('AQ8zbFoDln'), integrated: true },
    { id: 'alpaking2',  dex: 11, name: 'Alpaquei',   types: ['Psíquico'], stats: { hp: 68, atk: 14, def: 8 },  height: 2.0,
      model: glb('alpaking2'),  source: quaternius('UdJudob66v'), integrated: true },
    { id: 'dragon0',    dex: 12, name: 'Draquito',   types: ['Fogo'],     stats: { hp: 46, atk: 11, def: 5 },  height: 1.3, evolves: 'dragon',     evolveAt: 3, starter: true,
      model: glb('dragon0'),    source: quaternius('3rUm1cN3yp'), integrated: true },
    { id: 'dragon',     dex: 13, name: 'Dracomor',   types: ['Fogo'],     stats: { hp: 68, atk: 15, def: 7 },  height: 2.1, habitat: 'sky',
      model: glb('dragon'),     source: quaternius('LlwD0QNUPj'), integrated: true },
    { id: 'blob',       dex: 14, name: 'Gelequi',    types: ['Veneno'],   stats: { hp: 45, atk: 9,  def: 6 },  height: 1.1, evolves: 'spikyblob',  evolveAt: 3, starter: true,
      model: glb('blob'),       source: quaternius('y4kJh8EeYS'), integrated: true },
    { id: 'spikyblob',  dex: 15, name: 'Espigel',    types: ['Veneno'],   stats: { hp: 64, atk: 13, def: 9 },  height: 1.7,
      model: glb('spikyblob'),  source: quaternius('IoWG5F9WUc'), integrated: true },
    { id: 'ghost',      dex: 16, name: 'Assombrito', types: ['Fantasma'], stats: { hp: 40, atk: 11, def: 5 },  height: 1.3, evolves: 'ghostskull', evolveAt: 3, starter: true,
      model: glb('ghost'),      source: quaternius('Iip30bDHmu'), integrated: true },
    { id: 'ghostskull', dex: 17, name: 'Caveirão',   types: ['Fantasma'], stats: { hp: 60, atk: 15, def: 7 },  height: 2.0,
      model: glb('ghostskull'), source: quaternius('TX8r9WBXpe'), integrated: true },
    // só aparecem como selvagens, sem evolução por enquanto
    { id: 'frog',       dex: 18, name: 'Sapulho',    types: ['Água'],     stats: { hp: 50, atk: 10, def: 6 },  height: 1.6,
      model: glb('frog'),       source: quaternius('37wofOCOzG'), integrated: true },
    { id: 'dino',       dex: 19, name: 'Rexito',     types: ['Terra'],    stats: { hp: 70, atk: 13, def: 9 },  height: 1.9,
      model: glb('dino'),       source: quaternius('wuerCFCWNR'), integrated: true },
    { id: 'squidle',    dex: 20, name: 'Lulavento',  types: ['Voador'],   stats: { hp: 44, atk: 10, def: 5 },  height: 1.5,
      model: glb('squidle'),    source: quaternius('54QyRcsogk'), integrated: true },
    { id: 'yeti',       dex: 21, name: 'Nevasco',    types: ['Gelo'],     stats: { hp: 75, atk: 12, def: 10 }, height: 2.0,
      model: glb('yeti'),       source: quaternius('S1E7idPFhe'), integrated: true },
    { id: 'demon',      dex: 22, name: 'Diabrete',   types: ['Sombra'],   stats: { hp: 66, atk: 14, def: 7 },  height: 1.8,
      model: glb('demon'),      source: quaternius('S7jYW6Amye'), integrated: true },
    { id: 'alien',      dex: 23, name: 'Zorbito',    types: ['Psíquico'], stats: { hp: 46, atk: 11, def: 6 },  height: 1.5,
      model: glb('alien'),      source: quaternius('sUTLXji0aL'), integrated: true },
  ];

  // Personagens importados (library.imported.js, gerado por tools/import-models.js) entram depois do elenco base.
  let imported = root.FERALIS_IMPORTED;
  if (!imported && typeof require !== 'undefined') { try { imported = require('./library.imported.js'); } catch { /* nenhum importado */ } }
  LIBRARY.push(...(imported || []));

  root.FERALIS_LIBRARY = LIBRARY;
  if (typeof module !== 'undefined' && module.exports) module.exports = LIBRARY;
})(typeof globalThis !== 'undefined' ? globalThis : this);
