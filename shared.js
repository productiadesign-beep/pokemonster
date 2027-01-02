// Regras e dados compartilhados entre o cliente (navegador) e o servidor (Node).
(function (root) {
  const WORLD = 110, LIMIT = 92;
  const SPAWN = { x: 0, z: 6 };
  const MAX_LIVES = 3;

  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  // Ruído determinístico (igual no cliente e no servidor): dá as divisas irregulares dos biomas, as margens e o relevo.
  const hash2 = (ix, iz) => { let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  function vnoise(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, z) => (vnoise(x, z) + 0.5 * vnoise(x * 2.03 + 17.1, z * 2.03 - 9.4) + 0.25 * vnoise(x * 4.07 - 5.3, z * 4.07 + 23.8)) / 1.75;

  // Arenas: cada uma é um mapa inteiro, com relevo, clima, selvagens e tipos favorecidos próprios.
  const ARENAS = [
    { name: 'Campina Verde', favored: ['Planta', 'Voador', 'Inseto', 'Fada', 'Neutro'], weak: ['Fantasma', 'Sombra', 'Gelo'],
      pool: ['mushnub', 'armabee', 'blob', 'alpaking', 'frog'],
      amp: 1, f1: 0.09, f2: 0.08, ph: 0, pond: { x: -16, z: 10, r: 14, d: 9 }, waterY: -0.7,
      sky: 0x9fd3f0, fog: [45, 120], light: [0xdff3ff, 0x6b8f4e], sun: 0xfff1d6, sunI: 2.2,
      ground: [0x6fbf4f, 0x8fd45e], shore: 0xe6d59a, rock: 0x8c8f86, water: 0x3aa7d8,
      flora: [['oak', 70], ['pine', 130]], leaf: [0x3f9b4b, 0x2f8a45, 0x58b35a], flowers: [0xffffff, 0xffe066, 0xff8fb1, 0xc79bff], cloud: 0xffffff },
    { name: 'Deserto Âmbar', favored: ['Terra', 'Fogo', 'Luta'], weak: ['Água', 'Gelo', 'Planta'],
      pool: ['goleling', 'dino', 'dragon0', 'squidle'],
      amp: 1.5, f1: 0.06, f2: 0.11, ph: 1.7, pond: { x: 14, z: -12, r: 12, d: 8 }, waterY: -2.1,
      sky: 0xf2d9a0, fog: [40, 110], light: [0xfff0cc, 0xc9a25a], sun: 0xffe2a8, sunI: 2.6,
      ground: [0xe0b866, 0xeccb80], shore: 0xcfa052, rock: 0xb5793f, water: 0x3fb7c9,
      flora: [['cactus', 100], ['spire', 32]], leaf: [0x5a9a4a, 0x4a8a44, 0x6aaa55], flowers: null, cloud: null },
    { name: 'Pântano Sombrio', favored: ['Veneno', 'Fantasma', 'Água', 'Sombra'], weak: ['Fogo', 'Psíquico', 'Fada'],
      pool: ['blob', 'ghost', 'frog', 'glub'],
      amp: 0.8, f1: 0.12, f2: 0.1, ph: 3.1, pond: { x: 8, z: 18, r: 16, d: 7 }, waterY: -0.42,
      sky: 0x56706a, fog: [22, 75], light: [0x9fc7b8, 0x3a4a36], sun: 0xbfe0c8, sunI: 1.3,
      ground: [0x4a6b3a, 0x5d7a44], shore: 0x5a5238, rock: 0x5c6158, water: 0x3f5a3a,
      flora: [['dead', 100], ['oak', 60]], leaf: [0x3b5a34, 0x4f6b3a, 0x6a5a8a], flowers: [0x9b4fd8, 0x9be35a], cloud: 0x7d8f8a },
    { name: 'Pico Gelado', favored: ['Gelo', 'Psíquico', 'Elétrico', 'Metal'], weak: ['Planta', 'Fogo', 'Inseto'],
      pool: ['yeti', 'alpaking', 'alien', 'glub'],
      amp: 1.9, f1: 0.07, f2: 0.09, ph: 5, pond: { x: -10, z: -18, r: 14, d: 10 }, waterY: -1.0,
      sky: 0xcfe6f5, fog: [40, 110], light: [0xffffff, 0x9db8d0], sun: 0xeaf4ff, sunI: 2.0,
      ground: [0xf2f7fb, 0xdfeaf2], shore: 0xbcd6e6, rock: 0x8fa3b3, water: 0x8fd3f0,
      flora: [['pine', 120], ['crystal', 50]], leaf: [0x2f6a55, 0x3d7d66, 0xe8f2f6], flowers: null, cloud: 0xffffff },
    { name: 'Cratera de Magma', favored: ['Fogo', 'Dragão', 'Metal'], weak: ['Planta', 'Gelo', 'Água', 'Inseto'], lava: true,
      pool: ['dragon0', 'demon', 'goleling', 'ghost'],
      amp: 1.6, f1: 0.1, f2: 0.07, ph: 7.3, pond: { x: 0, z: -20, r: 13, d: 5 }, waterY: -1.0,
      sky: 0x2a1512, fog: [30, 90], light: [0xffb38a, 0x3a1a12], sun: 0xff9a66, sunI: 1.8,
      ground: [0x3a2e2b, 0x4a3a35], shore: 0x7a2a12, rock: 0x2a2422, water: 0xff5a14,
      flora: [['spire', 90], ['dead', 55]], leaf: [0x2a2422, 0x3a2e2b, 0x4a3a35], flowers: null, cloud: 0x3a2a28 },
    // Modo Explorar: um mundo sem borda que mistura os biomas das cinco arenas. Sem rodadas e sem perda de vidas.
    { name: 'Mundo Aberto', open: true, endless: true, favored: [], weak: [], pool: [],
      waterY: -0.7, sky: 0x9fd3f0, fog: [70, 210], light: [0xdff3ff, 0x6b8f4e], sun: 0xfff1d6, sunI: 2.2,
      ground: [0x6fbf4f, 0x8fd45e], shore: 0xe6d59a, rock: 0x8c8f86, water: 0x3aa7d8,
      flora: [], leaf: [0x3f9b4b, 0x2f8a45, 0x58b35a], flowers: [0xffffff, 0xffe066, 0xff8fb1, 0xc79bff], cloud: 0xffffff },
  ];
  const BATTLE = 5, OPEN = 5;                         // 5 arenas de batalha; a zona 5 é o Mundo Aberto
  const limitOf = a => ARENAS[a].limit || LIMIT;
  // Biomas do Mundo Aberto: Campina no centro e os outros quatro ao redor. As divisas não são retas nem redondas:
  // as coordenadas são distorcidas por ruído antes de medir a distância, então cada região tem contorno irregular.
  // TILE é a distância entre o centro da Campina e o de cada bioma vizinho. GROW é quanto o desenho cresceu em relação ao tamanho
  // original (260): biomas, lagos e mar crescem juntos; o relevo e a distorção das divisas seguem na escala de sempre.
  const TILE = 520, GROW = TILE / 260;
  const BIOME_C = [[0, 0], [TILE, -TILE], [TILE, TILE], [-TILE, TILE], [-TILE, -TILE]];
  const BIOME_OFF = [0, 1.4, -0.28, 0.3, 1.0];        // desnível de cada bioma em relação à água
  // Lagos e mar do Mundo Aberto: [x, z, raio, profundidade]. O último é o mar, na divisa norte do ladrilho (o espelhamento fecha o círculo).
  const LAKES = [[-16, 10, 14, 9], [150, 90, 26, 12], [-210, 180, 24, 13], [-140, -160, 22, 11], [95, -200, 24, 12], [220, -70, 20, 10], [-235, -35, 20, 11],
                 [60, 170, 16, 9], [-70, 110, 18, 10], [170, -150, 15, 8], [-40, -90, 13, 8], [-170, 225, 19, 11, 1], [-245, 240, 14, 8]].map((k, i) => i ? [k[0] * GROW, k[1] * GROW, k[2] * GROW, k[3], k[4]] : k).concat([[0, TILE, 110 * GROW, 30]]);      // 5º valor = 1: lago que segue líquido mesmo no gelo · o primeiro é o lago do acampamento, que não muda de lugar nem de tamanho
  // Bacia de um corpo d'água: fundo plano no miolo e margem em rampa; fora do raio o relevo não muda.
  const basin = (dist, r, d) => d * smooth(r, r * 0.35, dist);
  const shoreK = (x, z) => 0.8 + 0.4 * vnoise(x / 13 + 3.1, z / 13 - 7.7);      // margens irregulares: o raio efetivo varia ao longo da borda
  // O Mundo Aberto não tem fim: o desenho dos biomas é um ladrilho que se repete espelhado para todos os lados,
  // então as bordas sempre casam. A distorção e o relevo usam as coordenadas reais: nenhum trecho é igual a outro.
  const fold = v => { const m = ((v + TILE) % (4 * TILE) + 4 * TILE) % (4 * TILE); return m < 2 * TILE ? m - TILE : 3 * TILE - m; };
  // Mapas: cada mapa é um mundo aberto próprio, de um tema só (um bioma), e fica tão longe dos outros que não se chega a pé nem se vê
  // de um para o outro: viaja-se por portais. Todos usam o mesmo relevo, os mesmos blocos e as mesmas contas (servidor e navegador); o
  // que muda é o lugar e o tema. O espaço é dividido em quadras de MAP_SPAN metros; a quadra (gx, gz) de um mapa é toda do bioma
  // "theme". A quadra do meio é a Campina Verde, com a vila e o acampamento; o que sobra além dos mapas também é Campina.
  //   theme: bioma que cobre o mapa inteiro · lv: nível dos selvagens no centro (cresce com a distância dele)
  //   totem: tipo do totem que fica no centro do mapa · col: cores do véu dos portais que levam a ele
  const MAP_SPAN = 48 * TILE;                         // cada mapa tem uns 25 km de lado: cabe uma jornada de 40 minutos entre os seus portais
  const MAPS = [
    { id: 0, name: 'Campina Verde',   theme: 0, gx: 0,  gz: 0,  lv: 1,  col: [0x7dffa0, 0x1f8f5a] },
    { id: 1, name: 'Deserto Âmbar',   theme: 1, gx: -1, gz: 0,  lv: 3,  col: [0xffe27a, 0xc98a1e], totem: 'Luta' },
    { id: 2, name: 'Pântano Sombrio', theme: 2, gx: 0,  gz: 1,  lv: 6,  col: [0xc58bff, 0x4a2a86], totem: 'Veneno' },
    { id: 3, name: 'Pico Gelado',     theme: 3, gx: 0,  gz: -1, lv: 10, col: [0x9fe8ff, 0x2a78c9], totem: 'Gelo' },
    { id: 4, name: 'Terras de Fogo',  theme: 4, gx: 1,  gz: 0,  lv: 5,  col: [0xffb13a, 0xd8300c], totem: 'Fogo' },
  ];
  const mapAt = (x, z) => { const gx = Math.round(x / MAP_SPAN), gz = Math.round(z / MAP_SPAN); if (gx || gz) for (let i = 1; i < MAPS.length; i++) if (MAPS[i].gx === gx && MAPS[i].gz === gz) return MAPS[i]; return MAPS[0]; };
  function biomeW(x, z) {
    const w = [1e-9, 1e-9, 1e-9, 1e-9, 1e-9]; w[mapAt(x, z).theme] = 1; return w;      // cada mapa é de um bioma só
  }
  function biomeAt(x, z) { const w = biomeW(x, z); let b = 0; for (let i = 1; i < BATTLE; i++) if (w[i] > w[b]) b = i; return b; }
  // Relevo do Mundo Aberto: um mapa de baixa frequência separa serras (montanhas), morros, planícies e vales (com rio no fundo).
  //   m alto = montanha · médio-alto = morros · médio = planície · baixo = vale
  const reliefM = (x, z) => fbm(x / 210 + 5.14, z / 210 - 57.98);
  const RELIEFS = { mountain: 'montanhas', hills: 'morros', plain: 'planície', valley: 'vale' };
  function reliefAt(x, z) { const m = reliefM(x, z); return m > 0.61 ? 'mountain' : m > 0.5 ? 'hills' : m < 0.4 ? 'valley' : 'plain'; }
  let cur = 0;                                        // arena atual (usada pelo cliente)
  const setArena = a => { cur = a; };
  const waterY = () => ARENAS[cur].waterY;
  // Líquido de cada bioma do Mundo Aberto: na Campina e no Pântano é água; no Pico Gelado ela congela e vira pista de gelo;
  // na Cratera de Magma vira lava; no Deserto seca. Nos três casos o lago ou rio fica coberto por uma lâmina plana
  // ("sheet": 'ice', 'lava' ou 'dry') logo acima do nível da água, e ali não se mergulha.
  let lastSheet = null;
  const RIVER = { ox: 91.7, oz: -27.3, main: 0.021, arm: 0.017 }, VOLCANO = { r: 105, h: 58, crater: 13 };
  // Vulcão mais próximo de um ponto (há um em cada Cratera de Magma do ladrilho que se repete).
  const volcanoNear = (x, z) => { const P = 4 * TILE; return [Math.round((x - BIOME_C[4][0]) / P) * P + BIOME_C[4][0], Math.round((z - BIOME_C[4][1]) / P) * P + BIOME_C[4][1]]; };
  const ashBand = w4 => smooth(0.3, 0.44, w4) * smooth(0.7, 0.56, w4);      // 1 no meio da divisa do magma, 0 fora dela
  // ---------- Vila principal: o centro do mundo ----------
  // Um grande pátio plano e pavimentado, ao norte do ponto de chegada (quem entra no jogo já nasce nele, de frente para o prédio).
  // No meio fica o Centro de Combate: um prédio de três cascas sobrepostas, cada uma uma estrela de cinco pontas arredondadas, como
  // arraias empilhadas. Em volta dele há um anel de espelhos d'água, cortado por cinco travessias que saem das pontas da estrela:
  // três estradas pavimentadas e duas pontes em arco. Tudo aqui é chão para o jogo (dá para subir no telhado), e é o mesmo no
  // navegador e no servidor. Os ângulos são medidos a partir do sul (+z, onde fica o ponto de chegada).
  //   R: raio do pátio · blend: faixa em que o relevo natural se acomoda ao pátio · y: nível do piso · bottom: fundo dos espelhos d'água
  const VILLAGE = { name: 'Vila Feralis', hall: 'Centro de Combate', x: 0, z: -96, R: 128, blend: 40, y: ARENAS[OPEN].waterY + 0.45, bottom: ARENAS[OPEN].waterY - 9, rise: 1.8, hallR: 49,
    // cascas do prédio, de baixo para cima: raio médio, recorte da estrela, giro, altura da base, da parede de vidro e da cúpula;
    // droop é quanto a beirada desce nas pontas (a de baixo encosta no chão: é por ali que se sobe)
    layers: [{ R: 35, e: 0.30, ph: 0, base: 0, wall: 3.4, droop: 0.9, rise: 5.5 }, { R: 22, e: 0.30, ph: 0.314, base: 6.5, wall: 2.8, droop: 0.6, rise: 6 }, { R: 13, e: 0.26, ph: 0.733, base: 12.5, wall: 2.5, droop: 0.8, rise: 7 }],
    roads: [0, 1, 2, 3, 4].map(i => ({ a: i * Math.PI * 0.4, w: i === 0 ? 12 : i % 3 === 1 ? 6 : 8, bridge: true })) };      // a 0 é a avenida que vem do ponto de chegada. Todas são pontes: a água passa por baixo e o anel é um só
  {
    const V = VILLAGE;
    V.foot = (k, th) => { const L = V.layers[k]; return L.R * (1 + L.e * Math.cos(5 * (th - L.ph)) + 0.05 * Math.cos(2 * th + 1 + k)); };      // contorno da casca k
    V.eave = (k, th) => { const L = V.layers[k]; return L.base + L.wall * (1 - L.droop * smooth(0.5, 1, Math.cos(5 * (th - L.ph)))); };      // altura da beirada
    V.roof = (k, th, s) => V.eave(k, th) + V.layers[k].rise * (1 - Math.pow(s, 2.4));      // telhado da casca k (s: 0 no centro, 1 na beirada), acima do piso
    V.pin = th => 52 + 7 * Math.cos(5 * th);                                                // margem de dentro e de fora dos espelhos d'água
    V.pout = th => 78 + 5 * Math.cos(5 * th) + 2.5 * Math.sin(3 * th + 0.7);
    V.deck = (R, along) => { const t = (along - R.a0) / (R.a1 - R.a0); return t <= 0 || t >= 1 ? 0 : V.rise * Math.sin(Math.PI * t); };      // arco da ponte, acima do piso
    for (const R of V.roads) { R.sx = Math.sin(R.a); R.cz = Math.cos(R.a); R.a0 = V.pin(R.a) - 1.5; R.a1 = V.pout(R.a) + 1.5; }
    // Prainhas dos espelhos d'água: o único jeito de sair da água para o piso sem voar (as margens são paredes de 9 m: ver poolWall).
    // Não são uma construção dentro da água: cada uma é uma enseada escavada no próprio piso, a partir da margem, em forma de ponta
    // (como as pontas da estrela do prédio). O chão dela é uma concha: fundo na boca, onde encosta no espelho d'água, e subindo até
    // o nível do piso na ponta e nas bordas. As de dentro avançam para o lado do Centro de Combate, uma entre cada par de travessias;
    // as de fora, para o pátio externo, uma por espelho.
    //   a: direção, a partir do sul · w: largura da boca · len: quanto avança piso adentro · deep: profundidade na boca, abaixo do piso
    V.ramps = [[36, 1], [108, 1], [180, 1], [252, 1], [324, 1], [126, 0], [156, 0], [270, 0]].map(([deg, inner]) => {
      const a = deg * Math.PI / 180; return { a, inner: !!inner, w: 12, len: inner ? 14 : 16, deep: 3.45, rm: inner ? V.pin(a) : V.pout(a) }; });
    const side = (M, th) => Math.cos(th - M.a) < 0.8 ? 1 : Math.abs(M.rm * Math.sin(th - M.a)) / (M.w / 2);      // 0 no eixo da prainha, 1 na beira da boca
    V.coveReach = (M, th) => { const l = side(M, th); return l >= 1 ? 0 : M.len * Math.pow(1 - l, 1 / 2.4); };      // até onde a prainha avança piso adentro na direção th
    V.coveDip = (M, th, u) => {                                 // quanto o chão desce abaixo do piso a u metros da margem
      if (u < 0 || u >= V.coveReach(M, th)) return 0;
      const t = u / M.len, s = Math.min(1, side(M, th) / (1 - Math.pow(t, 2.4)));
      return M.deep * Math.pow(1 - t, 1.2) * (1 - Math.pow(s, 2.4));
    };
    V.pinE = th => { let r = V.pin(th); for (const M of V.ramps) if (M.inner) r -= V.coveReach(M, th); return r; };      // margens com as prainhas: o contorno que se vê
    V.poutE = th => { let r = V.pout(th); for (const M of V.ramps) if (!M.inner) r += V.coveReach(M, th); return r; };
  }
  // ---------- Grandes Canais: a estrada de água entre a vila e os mares ----------
  // De cada espelho d'água da vila sai um canal largo e fundo (cabe uma baleia) que serpenteia até um mar: sul, leste, norte e oeste.
  // É por eles que as criaturas aquáticas, que nunca saem da água, chegam ao Centro de Combate. Cada canal tem uma calçada de cada
  // lado, no nível do piso da vila, então serve de estrada para todos. São a céu aberto: o terreno do jogo tem uma altura só por
  // ponto, e um túnel coberto fecharia a passagem de quem nada ou de quem anda. Fora do pátio vale tudo o que vale no resto do
  // mundo: selvagens, duelos e capturas. Onde o canal corta um morro, as encostas descem em rampa até a calçada.
  //   hw: meia largura da água · path: largura de cada calçada · bed: fundo · slope: inclinação do corte nas encostas
  const CANAL = { hw: 12, path: 5, bed: ARENAS[OPEN].waterY - 9, slope: 0.8, reach: 64, cell: 64, grid: new Map(),
    gates: [{ name: 'Canal do Sul', a: 25, sea: [0, TILE] }, { name: 'Canal do Leste', a: 50, sea: [2 * TILE, TILE] },
            { name: 'Canal do Norte', a: 180, sea: [0, -3 * TILE] }, { name: 'Canal do Oeste', a: 310, sea: [-2 * TILE, TILE] }] };
  {
    const V = VILLAGE, C = CANAL, key = (cx, cz) => (cx + 2048) * 4096 + (cz + 2048);
    C.gates.forEach((G, gi) => {
      G.a *= Math.PI / 180; G.sx = Math.sin(G.a); G.cz = Math.cos(G.a);
      const at = r => [V.x + G.sx * r, V.z + G.cz * r], P1 = at(V.R + 80);
      const sdx = V.x - G.sea[0], sdz = V.z - G.sea[1], sd = Math.hypot(sdx, sdz), T = [G.sea[0] + sdx / sd * 110, G.sea[1] + sdz / sd * 110];      // bem dentro do mar (o raio dele é 220)
      const dx = T[0] - P1[0], dz = T[1] - P1[1], len = Math.hypot(dx, dz), amp = Math.min(70, len * 0.09), waves = Math.max(1, Math.round(len / 420));
      const ctl = [at(V.R - 30), at(V.R - 8), at(V.R + 30), P1];      // sai reto do pátio e só depois começa a serpentear
      for (let i = 1, n = Math.max(4, Math.round(len / 110)); i < n; i++) { const t = i / n, o = amp * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * waves * t + gi * 1.7); ctl.push([P1[0] + dx * t - dz / len * o, P1[1] + dz * t + dx / len * o]); }
      ctl.push(T, [T[0] + dx / len * 40, T[1] + dz / len * 40]);
      const pts = G.pts = [];                                           // curva suave pelos pontos de controle, em passos de ~10 m
      for (let i = 1; i < ctl.length - 2; i++) {
        const a = ctl[i - 1], b = ctl[i], c = ctl[i + 1], d = ctl[i + 2], n = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 10));
        for (let j = 0; j < n; j++) { const t = j / n, t2 = t * t, t3 = t2 * t; pts.push([0, 1].map(k => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3))); }
      }
      pts.push(ctl[ctl.length - 2]);
      for (let i = 0; i < pts.length - 1; i++) {                       // cada trecho entra na grade dos blocos que alcança
        const a = pts[i], b = pts[i + 1], seg = [a[0], a[1], b[0] - a[0], b[1] - a[1]];
        for (let cx = Math.floor((Math.min(a[0], b[0]) - C.reach) / C.cell); cx <= Math.floor((Math.max(a[0], b[0]) + C.reach) / C.cell); cx++)
          for (let cz = Math.floor((Math.min(a[1], b[1]) - C.reach) / C.cell); cz <= Math.floor((Math.max(a[1], b[1]) + C.reach) / C.cell); cz++) { const k = key(cx, cz); if (!C.grid.has(k)) C.grid.set(k, []); C.grid.get(k).push(seg); }
      }
    });
    C.key = key;
  }
  // Distância de um ponto ao eixo do canal mais próximo (Infinity longe de todos).
  function canalDist(x, z) {
    const C = CANAL, segs = C.grid.get(C.key(Math.floor(x / C.cell), Math.floor(z / C.cell))); if (!segs) return Infinity;
    let best = Infinity;
    for (let i = 0; i < segs.length; i++) { const s = segs[i], L = s[2] * s[2] + s[3] * s[3], t = Math.min(1, Math.max(0, ((x - s[0]) * s[2] + (z - s[1]) * s[3]) / L)), ex = x - s[0] - s[2] * t, ez = z - s[1] - s[3] * t, d = ex * ex + ez * ez; if (d < best) best = d; }
    return Math.sqrt(best);
  }
  // Teto que o canal impõe ao terreno a uma distância d do eixo: fundo, barranco, calçada e a rampa do corte.
  const canalCap = d => { const C = CANAL; return d < C.hw - 2 ? C.bed : d < C.hw ? lerp(C.bed, VILLAGE.y, (d - C.hw + 2) / 2) : d < C.hw + C.path ? VILLAGE.y : VILLAGE.y + (d - C.hw - C.path) * C.slope; };
  // 'water' na água do canal, 'path' na calçada, null fora (dentro do pátio quem responde é villageZone).
  function canalZone(x, z) { const d = canalDist(x, z), C = CANAL; return d < C.hw ? 'water' : d < C.hw + C.path && Math.abs(heightA(OPEN, x, z) - VILLAGE.y) < 0.05 ? 'path' : null; }
  // 1 dentro do pátio, 0 longe dele; entre os dois o relevo natural vai se acomodando ao nível do piso.
  function villageMask(x, z) { const V = VILLAGE, r = Math.hypot(x - V.x, z - V.z); return r <= V.R ? 1 : r >= V.R + V.blend ? 0 : smooth(V.R + V.blend, V.R, r); }
  function hallTop(r, th) { const V = VILLAGE; let h = 0; for (let k = 0; k < V.layers.length; k++) { const F = V.foot(k, th); if (r < F) h = Math.max(h, V.roof(k, th, r / F)); } return h; }
  // Altura do chão dentro do pátio: piso, prédio, ponte ou fundo de espelho d'água.
  function villageH(x, z) {
    const V = VILLAGE, dx = x - V.x, dz = z - V.z, r = Math.hypot(dx, dz);
    if (r >= V.R) return V.y;
    const th = Math.atan2(dx, dz);
    if (r < V.hallR) { const hh = hallTop(r, th); if (hh > 0) return V.y + hh; }
    for (const R of V.roads) {
      const along = dx * R.sx + dz * R.cz;
      if (along > 0 && Math.abs(dx * R.cz - dz * R.sx) < R.w / 2) return R.bridge ? V.y + V.deck(R, along) : V.y;
    }
    for (const G of CANAL.gates) if (dx * G.sx + dz * G.cz > 0 && Math.abs(dx * G.cz - dz * G.sx) < CANAL.hw && r > V.pout(th) - 1) return V.bottom;      // a boca de um canal: corta o piso do espelho d'água até a borda do pátio
    const pin = V.pin(th), pout = V.pout(th);
    if (r > pin && r < pout) return V.bottom;
    for (const M of V.ramps) { const dip = V.coveDip(M, th, M.inner ? pin - r : r - pout); if (dip > 0) return V.y - dip; }      // numa prainha escavada
    return V.y;
  }
  // As duas pontes passam por cima da água: o chão do jogo tem uma altura só por ponto (ali, o tabuleiro), então quem está na água, com
  // os pés em y abaixo do piso, é tratado à parte — para ele o chão debaixo da ponte é o fundo do espelho, e dá para nadar por baixo.
  function underBridge(x, z, y) {
    const V = VILLAGE; if (!(y < V.y - 0.5)) return false;
    const dx = x - V.x, dz = z - V.z, r = Math.hypot(dx, dz); if (r >= V.R || r < 30) return false;
    const th = Math.atan2(dx, dz); if (r <= V.pin(th) || r >= V.pout(th)) return false;
    for (const R of V.roads) if (R.bridge && dx * R.sx + dz * R.cz > 0 && Math.abs(dx * R.cz - dz * R.sx) < R.w / 2) return true;
    return false;
  }
  // Parede de espelho d'água: quem está na água da vila, com os pés em y, não passa de (x0, z0) para (x1, z1) se lá o chão sobe de
  // uma vez acima d'água (a margem). Só se sai andando pelas prainhas, onde o chão sobe aos poucos.
  function poolWall(x0, z0, x1, z1, y) {
    const V = VILLAGE;
    if (Math.hypot(x1 - V.x, z1 - V.z) >= V.R || Math.hypot(x0 - V.x, z0 - V.z) >= V.R) return false;
    const g0 = underBridge(x0, z0, y) ? V.bottom : villageH(x0, z0); if (g0 > V.y - 0.3) return false;
    const g1 = underBridge(x1, z1, y) ? V.bottom : villageH(x1, z1);
    return g1 > y + 0.4 && g1 > g0 + 1 && g1 > V.y - 0.95;      // chão que fica bem debaixo d'água (a boca de uma prainha) nunca é parede
  }
  // O que há num ponto da vila: 'hall' (prédio), 'water', 'bridge', 'plaza' (piso) ou null (fora do pátio).
  function villageZone(x, z) {
    const V = VILLAGE; if (Math.hypot(x - V.x, z - V.z) > V.R) return null;
    const h = villageH(x, z);
    return h < V.y ? 'water' : h === V.y ? 'plaza' : Math.hypot(x - V.x, z - V.z) < V.hallR ? 'hall' : h > V.y + 0.02 ? 'bridge' : 'plaza';
  }
  // Contorno da água da vila, como o navegador desenha: [[x, z], ...]. Todas as travessias são pontes, então a água é um anel só,
  // com duas margens fechadas: a de fora (com o recorte das bocas dos canais) e a de dentro, que cerca a ilha do Centro de Combate
  // (vem marcada com island = true). As duas trazem o recorte das prainhas (pinE e poutE).
  function villagePools() {
    const V = VILLAGE, hw = CANAL.hw, TAU = 2 * Math.PI, outer = [], inner = [];
    const arc = (pts, f, t0, t1) => { const n = Math.max(2, Math.ceil(Math.abs(t1 - t0) / 0.01)); for (let j = 0; j <= n; j++) { const th = t0 + (t1 - t0) * j / n, r = f(th); pts.push([V.x + Math.sin(th) * r, V.z + Math.cos(th) * r]); } };
    // margem de fora, dando a volta; em cada boca de canal o contorno sai pela beira do canal até a borda do pátio e volta pela outra
    let from = TAU;
    for (const G of CANAL.gates.slice().sort((p, q) => q.a - p.a)) {
      const side = s => { let th = G.a; for (let i = 0; i < 6; i++) th = G.a + s * Math.asin(hw / V.pout(th)); return th; };
      const out = (s, r) => { const al = Math.sqrt(r * r - hw * hw); return [V.x + G.sx * al + s * hw * G.cz, V.z + G.cz * al - s * hw * G.sx]; };
      arc(outer, V.poutE, from, side(1)); outer.push(out(1, V.R - 0.9), out(1, V.R - 0.4), out(-1, V.R - 0.4), out(-1, V.R - 0.9)); from = side(-1);
    }
    arc(outer, V.poutE, from, 0); outer.pop();                   // o último ponto repetiria o primeiro
    arc(inner, V.pinE, 0, TAU); inner.pop(); inner.island = true;
    return [outer, inner];
  }
  // Cachoeiras do Mundo Aberto. Cada uma fica numa encosta de serra colada a um rio: [x, z do poço, direção (dx, dz) do paredão, altura da queda].
  // O terreno é moldado em volta: um poço fundo no rio (o lago da base), um paredão a pique e, lá em cima, o leito de um riacho que vem da
  // nascente (uma bacia rasa) até a borda. A água de cima (nascente, riacho e queda) é desenhada pelo cliente; a do poço é a do próprio rio.
  //   pool: raio do poço · deep: fundura · lip: do centro do poço à borda da queda · run: comprimento do riacho · half: meia largura do leito · spring: raio da nascente
  const FALL = { pool: 11, deep: 3.4, lip: 14, run: 26, half: 2.6, spring: 5.5 };
  const FALLS = [[140, 140, 0.71, 0.71, 26], [-190, 140, 0, 1, 22], [950, 110, 1, 0, 22], [40, -840, 0.92, -0.38, 20], [610, 610, 0.92, 0.38, 26], [1070, -250, -0.71, -0.71, 30],
                 [-30, 1270, 0, -1, 28], [450, -1180, -0.71, -0.71, 28], [-1480, 430, -0.92, -0.38, 30], [-1110, 1320, 0, 1, 26], [-1380, 840, -0.92, -0.38, 20]]
    .map(f => { const l = Math.hypot(f[2], f[3]); return { x: f[0], z: f[1], dx: f[2] / l, dz: f[3] / l, h: f[4] }; });
  // Coordenadas de um ponto em relação a uma cachoeira: u ao longo do eixo (do poço para a nascente), v para o lado.
  const fallUV = (f, x, z) => { const ax = x - f.x, az = z - f.z; return [ax * f.dx + az * f.dz, az * f.dx - ax * f.dz]; };
  // O ponto está no corredor de uma cachoeira (poço, paredão, riacho ou nascente)? Ali não nasce árvore.
  function fallZone(x, z, pad = 0) {
    for (const f of FALLS) { if (Math.abs(x - f.x) > 70 || Math.abs(z - f.z) > 70) continue; const [u, v] = fallUV(f, x, z); if (u > -FALL.pool - 3 - pad && u < FALL.lip + FALL.run + FALL.spring + 2 + pad && Math.abs(v) < (u < FALL.lip ? FALL.pool + 3 : FALL.spring + 2) + pad) return f; }
    return null;
  }
  function fallShape(h, x, z, wy) {
    for (const f of FALLS) {
      if (Math.abs(x - f.x) > 70 || Math.abs(z - f.z) > 70) continue;
      const [u, v] = fallUV(f, x, z), av = Math.abs(v), d = Math.hypot(u, v), top = wy + f.h;
      const pl = Math.max(smooth(FALL.pool + 3, FALL.pool * 0.45, d), smooth(FALL.pool + 1.5, FALL.pool * 0.6, Math.hypot(u - 4, v))); if (pl > 0) h = Math.min(h, lerp(h, wy - FALL.deep, pl));      // o poço encosta no pé do paredão: a queda cai dentro d'água                       // o poço
      const wall = smooth(FALL.lip - 2.5, FALL.lip, u) * smooth(15, 9, av) * smooth(FALL.lip + FALL.run + 10, FALL.lip + FALL.run, u);      // o paredão e o patamar de cima
      if (wall > 0 && h < top) h = lerp(h, top, wall);
      if (u > FALL.lip - 1 && u < FALL.lip + FALL.run + FALL.spring + 2) {
        const ch = u < FALL.lip + FALL.run ? smooth(FALL.half + 4.5, FALL.half, av) : 0; if (ch > 0) h = Math.min(h, lerp(h, top - 0.6, ch));   // o leito do riacho (corta a serra, se ela subir mais)
        const sp = smooth(FALL.spring + 4.5, FALL.spring * 0.6, Math.hypot(u - FALL.lip - FALL.run, v)); if (sp > 0) h = Math.min(h, lerp(h, top - 1.4, sp));   // a nascente
      }
    }
    return h;
  }
  // Fundo do mar: paisagens diferentes conforme o lugar. Platôs de recife sobem do fundo, uma fossa escura serpenteia entre eles, e o resto
  // se divide em floresta de algas, campo de pedras (com tocas) e planície de areia com capim. seabedAt devolve a zona de um ponto do mar.
  const SEABED = { zones: ['sand', 'kelp', 'rock', 'reef', 'abyss'] };
  const seaReef = (x, z) => smooth(0.52, 0.72, fbm(x / 64 + 11.3, z / 64 - 7.9)), seaTrench = (x, z) => smooth(0.05, 0.012, Math.abs(fbm(x / 150 - 21.7, z / 150 + 3.3) - 0.5));
  function seabedAt(x, z) {
    const tr = seaTrench(x, z); if (tr > 0.45) return 'abyss';
    if (seaReef(x, z) > 0.3) return 'reef';
    const k = fbm(x / 90 - 3.7, z / 90 + 61.2);
    return k > 0.56 ? 'kelp' : k < 0.44 ? 'rock' : 'sand';
  }
  function heightA(a, x, z) {
    const A = ARENAS[a], L = limitOf(a);
    lastSheet = null;
    const sd = Math.hypot(x - SPAWN.x, z - SPAWN.z);
    let h;
    if (A.open) {
      const w = biomeW(x, z); h = 0;
      for (let i = 0; i < BATTLE; i++) {
        const B = ARENAS[i];
        h += w[i] * (B.amp * (0.9 * Math.sin(x * B.f1 + B.ph) * Math.cos(z * B.f2) + 0.4 * Math.sin(x * 0.23 + z * 0.19 + B.ph * 2)) + BIOME_OFF[i]);
      }
      const fx = fold(x), fz = fold(z), sk = shoreK(x, z), wy = A.waterY;
      let lake = 0, dig = 0, li = -1, sdig = 0;
      for (let i = 0; i < LAKES.length; i++) { const k = LAKES[i], d = Math.hypot(fx - k[0], fz - k[1]) * sk, f = smooth(k[2] * 1.7, k[2], d), bs = basin(d, k[2], k[3]); dig += bs; if (i === LAKES.length - 1) sdig = bs; if (f > lake) { lake = f; li = i; } }
      const m = reliefM(x, z), far = smooth(22, 70, sd), dry = (1 - lake) * far;      // o acampamento e as margens dos lagos ficam em terreno baixo
      // rio principal e braços: cada um segue uma curva de nível de um mapa de ruído, por isso é contínuo, serpenteia e cruza todos os biomas
      const rm = Math.abs(fbm(x / 430 + RIVER.ox, z / 430 + RIVER.oz) - 0.5), rb = Math.abs(fbm(x / 240 - 63.1, z / 240 + 12.9) - 0.5);
      const cm = smooth(RIVER.main, RIVER.main * 0.4, rm) * far, cb = smooth(RIVER.arm, RIVER.arm * 0.4, rb) * far;
      const gorge = Math.max(smooth(RIVER.main * 4.5, RIVER.main, rm), 0.85 * smooth(RIVER.arm * 4, RIVER.arm, rb)) * far;      // junto ao rio o relevo abaixa: vale largo, ou desfiladeiro nas serras
      const mt = smooth(0.59, 0.72, m) * dry * (1 - gorge), hl = smooth(0.47, 0.59, m) * dry * (1 - gorge), vl = smooth(0.42, 0.3, m) * dry;
      if (vl > 0) {                                     // vale: o chão desce para perto do nível da água e um riacho serpenteia pelo fundo
        h = lerp(h, Math.min(h, wy + 0.9), vl * 0.85);
        const cv = vl * smooth(0.03, 0.006, Math.abs(fbm(x / 130 + 50.5, z / 130 + 81.2) - 0.5)); h -= cv * 3.4;
      }
      if (hl > 0) h += hl * (1 - mt) * 8 * fbm(x / 36 - 3.3, z / 36 + 6.1);                                  // morros arredondados
      if (mt > 0) { const ridge = 1 - Math.abs(2 * fbm(x / 78 + 7.9, z / 78 - 2.6) - 1); h += mt * (9 + 36 * ridge * ridge + 3 * vnoise(x / 9, z / 9)); }   // serras com cristas
      if (gorge > 0) h = lerp(h, Math.min(h, wy + 1.1), gorge * 0.9);
      if (cb > 0) h = Math.min(h, lerp(h, wy - 2.8, cb));
      if (cm > 0) h = Math.min(h, lerp(h, wy - 5.5, cm));
      h -= dig;
      if (sdig > 9) h += smooth(9, 20, sdig) * (15 * seaReef(x, z) + 2.2 * vnoise(x / 11, z / 11) - 1.1 - 11 * seaTrench(x, z));      // relevo do fundo do mar: só onde já é fundo (praia e rampa não mudam)
      h = fallShape(h, x, z, wy);
      // vulcão: um cone no coração de cada Cratera de Magma, com um lago de lava na cratera e línguas de lava descendo as encostas
      const vd = Math.hypot(fx - BIOME_C[4][0], fz - BIOME_C[4][1]);
      let vlava = false;
      if (vd < VOLCANO.r && w[4] > 0.5) {               // só nas Terras de Fogo
        const t = 1 - vd / VOLCANO.r, rim = VOLCANO.h * (1 - VOLCANO.crater / VOLCANO.r) ** 1.6;
        const an = Math.atan2(fz - BIOME_C[4][1], fx - BIOME_C[4][0]), flow = vnoise(Math.cos(an) * 2.6 + 10.3, Math.sin(an) * 2.6 + 4.1 + vd / 160);
        if (vd < VOLCANO.crater) { h = Math.max(h, 0) + rim - 5; vlava = true; }
        else { h = Math.max(h, wy + 0.5) + VOLCANO.h * t ** 1.6; if (flow > 0.63) { vlava = true; h -= 0.6 * smooth(0.63, 0.7, flow); } }
      }
      // líquido de cada bioma: no magma tudo é lava; no gelo congelam os rios e parte dos lagos (os demais seguem líquidos, para os aquáticos);
      // no deserto os lagos e riachos secam e só o rio principal corre. O mar nunca muda.
      const top = wy + 0.3;
      // terra vulcânica: na divisa da Cratera de Magma com os outros biomas o leito é aterrado por um dique de solo escuro,
      // de modo que rio de lava e rio de água nunca se tocam nem correm no mesmo canal
      const ash = ashBand(w[4]), dam = wy + 0.3 + 1.3 * ash;
      if (vlava) lastSheet = 'lava';
      else if (ash > 0.15 && h < dam) { h = dam; lastSheet = 'ash'; }
      else if (h < top) {
        const sea = li === LAKES.length - 1 && lake > 0.5, inLake = lake > 0.5 && dig > 0.3;
        const kind = w[4] > 0.5 ? 'lava' : sea ? null : w[3] > 0.5 ? (inLake && LAKES[li][4] ? null : 'ice') : w[1] > 0.5 ? (cm > 0.25 && !inLake ? null : 'dry') : null;
        if (kind) { lastSheet = kind; h = top; }
      }
      // vila principal: dentro do pátio o chão é o da vila; na faixa em volta o relevo natural se acomoda ao nível do piso
      const vm = villageMask(x, z);
      if (vm >= 1) { lastSheet = null; return villageH(x, z); }
      if (vm > 0) { h = lerp(h, VILLAGE.y, vm); if (vm > 0.5) lastSheet = null; }
      // Grandes Canais: o terreno nunca passa do perfil do canal (fundo, calçada, rampa do corte); na água não há gelo, lava nem leito seco
      const cd = canalDist(x, z);
      if (cd < CANAL.reach) { const cap = canalCap(cd); if (h > cap) h = cap; if (cd < CANAL.hw + CANAL.path) { if (lastSheet && h > cap) h = cap; if (cd < CANAL.hw) { if (lastSheet) h = cap; lastSheet = null; } } }
    } else {
      h = A.amp * (0.9 * Math.sin(x * A.f1 + A.ph) * Math.cos(z * A.f2) + 0.4 * Math.sin(x * 0.23 + z * 0.19 + A.ph * 2));
      const d0 = Math.hypot(x, z), ph = A.ph * 13.7, pd = Math.hypot(x - A.pond.x, z - A.pond.z), dry = smooth(A.pond.r * 1.1, A.pond.r * 1.9, pd) * smooth(12, 32, sd);
      const m = fbm(x / 70 + ph, z / 70 - ph);          // cada arena tem os seus morros, um vale e uma serra, sempre nos mesmos lugares
      h += dry * A.amp * (5 * smooth(0.48, 0.62, m) * fbm(x / 26 + ph, z / 26) + 9 * smooth(0.6, 0.76, m));
      h = lerp(h, Math.min(h, A.waterY + 0.7), dry * 0.7 * smooth(0.4, 0.28, m));
      h -= basin(pd * shoreK(x + ph, z), A.pond.r, A.pond.d);
      // a borda não é um círculo: a distância em que as encostas começam varia ao redor da arena
      const edge = L * (0.8 + 0.2 * vnoise(x / (d0 + 1) * 2.6 + ph, z / (d0 + 1) * 2.6 - ph));
      h += 9 * smooth(edge, edge + 20, d0) + 6 * smooth(L, L + 14, d0);
    }
    h = lerp(h, Math.max(h, A.waterY + 0.8), 1 - smooth(4, 9, sd));     // o ponto de chegada fica sempre em terra firme
    // a água fica retida na bacia: o chão nunca passa rente ao nível d'água (onde as ondas o cobririam e descobririam); na margem há um barranco
    if (!lastSheet && h > A.waterY - 0.3 && h < A.waterY + 0.3) h = h >= A.waterY ? A.waterY + 0.3 : A.waterY - 0.3;
    return h;
  }
  const sheetAt = (a, x, z) => { heightA(a, x, z); return lastSheet; };
  // Chão firme e mais ou menos plano num raio r em volta de um ponto (sem lava, gelo nem água)?
  function firmSpot(x, z, r) {
    const wy = ARENAS[OPEN].waterY, h = heightA(OPEN, x, z); if (lastSheet || h < wy + 0.9) return false;
    for (let k = 0; k < 16; k++) { const a = k * 0.7854, d = k < 8 ? r * 0.5 : r, hh = heightA(OPEN, x + Math.cos(a) * d, z + Math.sin(a) * d); if (lastSheet || hh < wy + 0.9 || Math.abs(hh - h) > 0.16 * d + 0.4) return false; }
    return true;
  }
  // Centro de um mapa. Na Campina é o acampamento. Nos demais é um lugar firme perto do meio do mapa (nas Terras de Fogo, ao pé do
  // vulcão, de onde se vê o cone): ali fica o totem do mapa, e é para junto dele que volta quem cai. É sempre o mesmo lugar.
  function mapHome(M) {
    if (M.home) return M.home;
    if (!M.id) return M.home = { x: SPAWN.x, z: SPAWN.z };
    const fire = M.theme === 4, [cx, cz] = fire ? volcanoNear(M.gx * MAP_SPAN, M.gz * MAP_SPAN) : [M.gx * MAP_SPAN, M.gz * MAP_SPAN], r0 = fire ? VOLCANO.r + 40 : 30;
    for (let r = r0; r < r0 + 320; r += 6) for (let k = 0; k < 40; k++) { const a = 2.3 + k * 0.157, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; if (firmSpot(x, z, 14) && !inSea(x, z)) return M.home = { x: Math.round(x), z: Math.round(z) }; }
    return M.home = { x: cx + r0 + 20, z: cz };
  }
  // Portais: os mapas se ligam numa teia. A ordem é sorteada uma vez (semente fixa): a Campina liga a dois mapas, cada um deles a
  // mais um, e esses dois entre si, fechando um anel; de qualquer mapa chega-se a todos, por um lado ou pelo outro, e de cada mapa
  // sai-se para dois lugares. Cada ligação tem um portal em cada ponta. O portal é um totem próprio (não refina joias), em chão firme.
  // Os dois portais de um mapa ficam em lados opostos dele, com o centro no meio: de um ao outro é uma jornada de PORTAL_TRIP minutos
  // correndo ou voando em linha reta (PORTAL_PACE m/s), e do centro a qualquer um, metade disso. Quem atravessa sai a poucos passos
  // do portal do outro lado.
  //   { id, x, z, y, map (onde está), to (mapa de destino), name, ax, az (onde o viajante aparece) }
  const PORTAL_TRIP = 40, PORTAL_PACE = 8.5, PORTAL_FAR = PORTAL_TRIP * 60 * PORTAL_PACE / 2;      // FAR: do centro do mapa a cada portal (10,2 km)
  const PORTAL_R = 2.2, PORTAL_COST = 40, PORTAL_NEAR = 8;      // COST: moedas por viagem · NEAR: distância em que dá para abrir o portal
  const portalNear = (x, z, d) => PORTALS().some(P => Math.abs(P.x - x) < d && Math.abs(P.z - z) < d && Math.hypot(P.x - x, P.z - z) < d);      // em volta de um portal não nasce árvore
  let portalCache = null, linkCache = null;
  function MAP_LINKS() {
    if (linkCache) return linkCache;
    let s = 90817; const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const o = MAPS.slice(1).map(M => M.id); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
    const ring = [0, ...o], out = []; for (let i = 0; i < ring.length; i++) out.push([ring[i], ring[(i + 1) % ring.length]]);
    return linkCache = out;
  }
  function PORTALS() {
    if (portalCache) return portalCache;
    const out = [], slot = MAPS.map(() => 0);
    const place = M => {                                   // lugar do próximo portal de um mapa: longe do centro, cada um num rumo
      const H = mapHome(M), fire = M.theme === 4, [vx, vz] = volcanoNear(H.x, H.z), k0 = slot[M.id]++;
      const a0 = (M.id ? 0.4 + M.id * 1.7 : 0.9) + k0 * Math.PI;      // o segundo portal fica do lado oposto do mapa
      for (let r = PORTAL_FAR; r < PORTAL_FAR + 150; r += 6) for (let k = 0; k < 40; k++) {
        const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.002, x = H.x + Math.cos(a) * r, z = H.z + Math.sin(a) * r;
        if (villageMask(x, z) <= 0 && canalDist(x, z) > CANAL.reach && !fallZone(x, z, 8) && !inSea(x, z) && !(fire && Math.hypot(x - vx, z - vz) < VOLCANO.r + 25) && firmSpot(x, z, 8)) return { x: Math.round(x), z: Math.round(z) };
      }
      return { x: Math.round(H.x + Math.cos(a0) * PORTAL_FAR), z: Math.round(H.z + Math.sin(a0) * PORTAL_FAR) };
    };
    for (const [a, b] of MAP_LINKS()) {
      const A = MAPS[a], B = MAPS[b], pa = place(A), pb = place(B);
      const toward = (p, M) => { const H = mapHome(M), dx = H.x - p.x, dz = H.z - p.z, d = Math.hypot(dx, dz) || 1; return [p.x + dx / d * 7, p.z + dz / d * 7]; };      // sai do lado do portal que dá para o centro
      const [ax, az] = toward(pb, B), [bx, bz] = toward(pa, A);
      out.push({ id: 'p' + a + '_' + b, x: pa.x, z: pa.z, y: heightA(OPEN, pa.x, pa.z), map: a, to: b, name: B.name, ax, az });
      out.push({ id: 'p' + b + '_' + a, x: pb.x, z: pb.z, y: heightA(OPEN, pb.x, pb.z), map: b, to: a, name: A.name, ax: bx, az: bz });
    }
    return portalCache = out;
  }
  // Nível dos selvagens de um lugar. Na Campina cresce com a distância do acampamento (1 a cada 80 m, como sempre foi), mas em volta
  // de cada portal a terra se acalma (PORTAL_LV no portal, +1 a cada LEVEL_STEP m): o trecho mais perigoso fica no meio do caminho.
  // Nos outros mapas, o centro e os portais são os lugares mais calmos (nível do mapa) e o nível sobe devagar conforme se afasta
  // deles (1 a cada LEVEL_STEP m).
  const LEVEL_STEP = 400, PORTAL_LV = 5;
  function regionLevel(x, z) {
    const M = mapAt(x, z);
    if (!M.id) { let lv = Math.min(40, 1 + Math.floor(Math.hypot(x, z) / 80)); if (lv > PORTAL_LV) for (const P of PORTALS()) if (!P.map) lv = Math.min(lv, PORTAL_LV + Math.floor(Math.hypot(x - P.x, z - P.z) / LEVEL_STEP)); return lv; }
    const H = mapHome(M); let d = Math.hypot(x - H.x, z - H.z);
    for (const P of PORTALS()) if (P.map === M.id) d = Math.min(d, Math.hypot(x - P.x, z - P.z));
    return Math.min(40, M.lv + Math.floor(d / LEVEL_STEP));
  }
  // Primeiro portal do caminho mais curto de um mapa a outro (null se é o mesmo mapa): é para onde apontam as setas de missão.
  function portalRoute(from, to) {
    if (from === to) return null;
    const P = PORTALS(), first = {}, seen = new Set([from]), q = [from];
    while (q.length) { const m = q.shift(); for (const p of P) if (p.map === m && !seen.has(p.to)) { seen.add(p.to); first[p.to] = m === from ? p : first[m]; if (p.to === to) return first[to]; q.push(p.to); } }
    return null;
  }

  // ---------- subterrâneo do Mundo Aberto ----------
  // Sob o chão há uma camada de cavernas: o espaço entre um piso (caveFloor) e um teto (piso + caveHead). Onde caveHead é 0 é rocha.
  // Grandes salões guardam biomas escondidos (fungal, cristal, magma); corredores estreitos os ligam. Chega-se lá por túneis:
  // as bocas de caverna naturais (caveMouth) e os túneis cavados pelos escavadores, que ficam para sempre (servidor).
  const CAVE = { y: -50, bore: 1.8, foot: 1.0 };
  const caveFloor = (x, z) => CAVE.y + 6 * (fbm(x / 45 + 61.3, z / 45 - 18.9) - 0.5);
  function caveHead(x, z) {
    const cav = smooth(0.55, 0.67, fbm(x / 85 + 101.1, z / 85 - 37.3)), cor = smooth(0.034, 0.012, Math.abs(fbm(x / 120 + 13.7, z / 120 + 71.2) - 0.5));
    if (cav <= 0 && cor <= 0) return 0;
    const head = Math.max(cav * (7 + 12 * vnoise(x / 20 + 5.5, z / 20 - 8.1)), cor * 5.5);
    return Math.max(0, Math.min(head, heightA(OPEN, x, z) - caveFloor(x, z) - 4));      // sempre sobra rocha entre o teto e o que há em cima (chão, lago ou mar)
  }
  const CAVE_BIOMES = {
    rock:    { name: 'Galerias de pedra',  favored: ['Terra', 'Sombra', 'Metal'],                      fog: 0x15110d, floor: 0x5a4d40, roof: 0x3a3028 },
    fungal:  { name: 'Bosque Fungal',      favored: ['Planta', 'Veneno', 'Inseto', 'Fada'],            fog: 0x0c1f1a, floor: 0x2f6a55, roof: 0x1d3a34 },
    crystal: { name: 'Gruta de Cristal',   favored: ['Gelo', 'Psíquico', 'Elétrico', 'Fantasma'],      fog: 0x12142e, floor: 0x5a62a8, roof: 0x2a2f5c },
    magma:   { name: 'Forja Subterrânea',  favored: ['Fogo', 'Dragão', 'Terra'],                       fog: 0x2a0d06, floor: 0x5a2a1c, roof: 0x30140e },
  };
  function caveBiome(x, z) {
    if (fbm(x / 85 + 101.1, z / 85 - 37.3) < 0.58) return 'rock';                         // corredores e beiradas dos salões
    if (fbm(x / 260 - 40.2, z / 260 + 3.9) > 0.57) return 'magma';
    return fbm(x / 300 + 7.4, z / 300 - 9.6) < 0.5 ? 'fungal' : 'crystal';
  }
  // Há espaço de caverna para um corpo de altura h com os pés em y?
  const caveSpace = (x, y, z, h) => { const head = caveHead(x, z); if (head < Math.min(h, 3) * 0.75 + 0.4) return false; const f = caveFloor(x, z); return y >= f - 1.2 && y <= f + head; };
  // Boca de caverna natural de uma célula de 320 m (ou null): um túnel em rampa, da superfície até um salão. Sempre igual para a mesma célula.
  const MOUTH_CELL = 320, mouthCache = new Map();
  function caveMouth(cx, cz) {
    const key = cx + ',' + cz;
    if (mouthCache.has(key)) return mouthCache.get(key);
    let s = (((cx * 92837111) ^ (cz * 689287499) ^ 0x51ed270b) >>> 0) % 2147483646 + 1, out = null;
    const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }, wy = ARENAS[OPEN].waterY;
    for (let k = 0; k < 14 && !out; k++) {
      const tx = (cx + 0.15 + 0.7 * r()) * MOUTH_CELL, tz = (cz + 0.15 + 0.7 * r()) * MOUTH_CELL, an = r() * 6.2832;
      if (caveHead(tx, tz) < 4) continue;
      const fy = caveFloor(tx, tz) + CAVE.foot, len0 = 80;
      let sx = tx + Math.cos(an) * len0, sz = tz + Math.sin(an) * len0, hs = heightA(OPEN, sx, sz);
      const len = (hs - fy) / Math.tan(0.6);                                              // rampa de ~34 graus
      sx = tx + Math.cos(an) * len; sz = tz + Math.sin(an) * len; hs = heightA(OPEN, sx, sz);
      if (hs < wy + 1 || hs > 16 || lastSheet || Math.hypot(sx - SPAWN.x, sz - SPAWN.z) < 30 || villageMask(sx, sz) > 0 || canalDist(sx, sz) < CANAL.reach) continue;
      const n = Math.ceil(Math.hypot(len, hs - fy) / 1.3), nodes = []; let ok = true;
      for (let i = 0; i <= n && ok; i++) {
        const t = i / n, x = lerp(sx, tx, t), z = lerp(sz, tz, t), y = lerp(hs - 1.9, fy, t);
        if (i > 3 && heightA(OPEN, x, z) < y + 2.6) ok = false;                           // a rampa não pode furar um lago ou um vale no caminho
        nodes.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(z * 10) / 10]);
      }
      if (ok) out = { x: sx, z: sz, y: hs, nodes, biome: caveBiome(tx, tz) };
    }
    if (mouthCache.size > 600) mouthCache.clear();
    mouthCache.set(key, out);
    return out;
  }

  const groundYA = (a, x, z) => Math.max(heightA(a, x, z), ARENAS[a].waterY - 0.45);
  const height = (x, z) => heightA(cur, x, z);
  const groundY = (x, z) => groundYA(cur, x, z);
  // Vegetação de cada arena, gerada sempre igual (o servidor precisa saber onde estão as árvores para pendurar as frutas).
  const floraCache = {};
  function flora(a) {
    if (floraCache[a]) return floraCache[a];
    const A = ARENAS[a], out = [];
    let s = 9001 + a * 131;
    const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    let n = 0;
    if (A.endless) return floraCache[a] = out;        // Mundo Aberto: a vegetação vem por bloco (floraChunk)
    for (const [kind, count] of A.flora) for (let i = 0; i < count; i++, n++) {
      for (let k = 0; k < 40; k++) {
        const R = LIMIT + 8, x = -R + r() * 2 * R, z = -R + r() * 2 * R;
        if (heightA(a, x, z) < A.waterY + 0.6 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 7) continue;
        out.push({ kind, x, z, sc: 0.8 + r() * 0.8, rot: r() * 6.28, i: n, b: a });
        break;
      }
    }
    return floraCache[a] = out;
  }
  // Florestas do Mundo Aberto. A mata fechada cobre manchas grandes e contínuas do mapa (um mapa de baixa frequência, como o do relevo),
  // só nos biomas que têm árvore de verdade; fora delas continua o campo de árvores esparsas. Cada floresta tem a sua altura (FOREST.tall):
  // há matas baixas e matas de árvores enormes. forestAt devolve 0 fora da mata e sobe até 1 para dentro dela (a orla é rala).
  //   cell: lado da célula onde nasce no máximo uma árvore · gap: fração de células vazias mesmo no miolo (clareiras, por onde o sol entra)
  //   trunk: altura do tronco até a copa · crown: raio da copa · thick: espessura da copa (todos × a altura da floresta × o porte da árvore)
  const FOREST = { scale: 300, off: [39.93, -79.83], edge: [0.47, 0.52], cell: 6.86, gap: 0.24, tall: [0.8, 1.55], trunk: 4.6, crown: 4.3, thick: 3.4, r: 0.42,
                   kinds: [ 'wood', null, 'wood', 'fir', null ] };      // por bioma: folhosa, conífera ou nada (deserto e vulcão não têm mata)
  const forestAt = (x, z) => smooth(FOREST.edge[0], FOREST.edge[1], fbm(x / FOREST.scale + FOREST.off[0], z / FOREST.scale + FOREST.off[1]));
  const forestTall = (x, z) => FOREST.tall[0] + (FOREST.tall[1] - FOREST.tall[0]) * smooth(0.3, 0.7, fbm(x / 420 + 77.7, z / 420 - 33.1));
  // Medidas de uma árvore da mata (item de floraChunk com big): tronco, copa e o raio que barra a passagem. Cliente e servidor usam as mesmas.
  const forestTree = t => { const k = t.sc, fir = t.kind === 'fir'; return { trunk: FOREST.trunk * k * (fir ? 0.8 : 1), crown: FOREST.crown * Math.pow(k, 0.75) * (fir ? 0.7 : 1), thick: FOREST.thick * k * (fir ? 2.1 : 1), r: FOREST.r * k }; };
  // Mundo Aberto: vegetação de um bloco do terreno, sempre igual para o mesmo bloco (cliente e servidor concordam).
  const CHUNK = 48, chunkCache = new Map();
  function floraChunk(cx, cz) {
    const key = cx + ',' + cz;
    let out = chunkCache.get(key);
    if (out) return out;
    out = [];
    const A = ARENAS[OPEN];
    let s = (((cx * 73856093) ^ (cz * 19349663) ^ 0x9e3779b9) >>> 0) % 2147483646 + 1;
    const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    for (let i = 0; i < 8; i++) {
      const x = (cx + r()) * CHUNK, z = (cz + r()) * CHUNK, pick = r(), sc = 0.8 + r() * 0.8, rot = r() * 6.28;
      const hh = heightA(OPEN, x, z);
      if (hh < A.waterY + 0.6 || hh > 22 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 7 || villageMask(x, z) > 0.35 || canalDist(x, z) < CANAL.hw + CANAL.path + 1.5 || fallZone(x, z) || portalNear(x, z, 8)) continue;      // nada cresce no pátio da vila nem nos canais · acima da linha das árvores a serra é só pedra e neve
      const b = biomeAt(x, z), fl = ARENAS[b].flora, tot = fl[0][1] + fl[1][1];
      out.push({ kind: pick * tot < fl[0][1] ? fl[0][0] : fl[1][0], x, z, sc, rot, i, b });
    }
    // Mata fechada: uma grade de células com a árvore fora do centro e algumas células vazias, para o espaçamento variar (dá para
    // caminhar entre os troncos) e as copas, maiores que a célula, se tocarem quase sempre. O sorteio é próprio de cada célula.
    const N = Math.round(CHUNK / FOREST.cell), sparse = out.length;
    for (let gx = 0; gx < N; gx++) for (let gz = 0; gz < N; gz++) {
      let q = (((cx * N + gx) * 83492791) ^ ((cz * N + gz) * 50331653) ^ 0x51ed270b) >>> 0; q = q % 2147483646 + 1;
      const h = () => { q = (q * 16807) % 2147483647; return (q - 1) / 2147483646; };
      const x = cx * CHUNK + (gx + 0.2 + 0.6 * h()) * FOREST.cell, z = cz * CHUNK + (gz + 0.2 + 0.6 * h()) * FOREST.cell, keep = h(), size = h(), rot = h() * 6.28;
      const f = forestAt(x, z);
      if (f <= 0 || keep > f * (1 - FOREST.gap)) continue;
      const b = biomeAt(x, z), kind = FOREST.kinds[b];
      if (!kind) continue;
      const hh = heightA(OPEN, x, z);
      if (hh < A.waterY + 0.6 || hh > 20 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 14 || villageMask(x, z) > 0.05 || canalDist(x, z) < CANAL.hw + CANAL.path + 4 || fallZone(x, z, 3) || portalNear(x, z, 10)) continue;
      let clash = false; for (let k = 0; k < sparse; k++) if (Math.hypot(out[k].x - x, out[k].z - z) < 2.2) { clash = true; break; }
      if (clash) continue;
      out.push({ kind, big: 1, x, z, sc: forestTall(x, z) * (0.8 + 0.4 * size), rot, i: out.length, b });
    }
    if (chunkCache.size > 4000) chunkCache.clear();
    chunkCache.set(key, out);
    return out;
  }
  // Vida do fundo d'água de um bloco do terreno (só enfeite e morada: nada barra a passagem). No mar, cada zona (seabedAt) tem a sua
  // paisagem: recife colorido de corais, floresta de algas altas, campo de pedras com tocas, planície de areia com capim e a fossa, rala
  // e escura. Lagos e rios fundos ganham capim e algumas algas. Também saem daqui os cardumes ('school') e as fontes de bolhas ('vent').
  //   { kind, x, z, y (chão), sc, rot, i, zone, deep (água acima do chão) }
  const SEA_LIFE = {
    reef:  [['coral', 24], ['fan', 14], ['brain', 12], ['tube', 12], ['anemone', 14], ['grass', 8], ['boulder', 4]],
    kelp:  [['kelp', 46], ['grass', 22], ['boulder', 5], ['anemone', 4]],
    rock:  [['boulder', 30], ['tube', 9], ['anemone', 9], ['grass', 10], ['coral', 5]],
    sand:  [['grass', 34], ['brain', 4], ['tube', 4], ['boulder', 3]],
    abyss: [['tube', 10], ['anemone', 8], ['boulder', 10]],
    lake:  [['grass', 30], ['kelp', 9], ['boulder', 5]],
  };
  const seaCache = new Map();
  function seaChunk(cx, cz) {
    const key = cx + ',' + cz; let out = seaCache.get(key); if (out) return out;
    out = [];
    const A = ARENAS[OPEN], wy = A.waterY, N = 10, cell = CHUNK / N, x0 = cx * CHUNK, z0 = cz * CHUNK;
    // bloco sem água funda por perto não tem o que procurar (a maioria): cinco sondagens bastam
    let wet = false; for (const [ax, az] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9], [0.5, 0.1], [0.5, 0.9], [0.1, 0.5], [0.9, 0.5]]) if (heightA(OPEN, x0 + ax * CHUNK, z0 + az * CHUNK) < wy - 2.5) { wet = true; break; }
    if (wet) {
      let den = false;
      for (let gx = 0; gx < N; gx++) for (let gz = 0; gz < N; gz++) {
        let q = (((cx * N + gx) * 40503) ^ ((cz * N + gz) * 2654435761) ^ 0x7f4a7c15) >>> 0; q = q % 2147483646 + 1;
        const r = () => { q = (q * 16807) % 2147483647; return (q - 1) / 2147483646; };
        const x = x0 + (gx + 0.1 + 0.8 * r()) * cell, z = z0 + (gz + 0.1 + 0.8 * r()) * cell, pick = r(), sc = 0.7 + 0.8 * r(), rot = r() * 6.28, extra = r();
        const y = heightA(OPEN, x, z), deep = wy - y;
        if (deep < 3 || lastSheet || villageMask(x, z) > 0) continue;
        const sea = inSea(x, z), zone = sea ? seabedAt(x, z) : 'lake', list = SEA_LIFE[zone];
        let acc = 0, kind = null; for (const [k, w] of list) { acc += w; if (pick * 100 < acc) { kind = k; break; } }
        const it = { x, z, y, sc, rot, i: out.length, zone, deep };
        if (zone === 'rock' && !den && deep > 7 && extra > 0.94) { den = true; out.push({ ...it, kind: 'den', sc: 0.9 + 0.5 * r() }); continue; }   // toca: no máximo uma por bloco
        if (kind) out.push({ ...it, kind });
        if (sea && deep > 6 && extra < (zone === 'reef' ? 0.09 : zone === 'abyss' ? 0.012 : 0.035)) out.push({ ...it, kind: 'school', i: out.length, n: 6 + Math.floor(r() * 12), r: 2.5 + r() * 5, up: 1.2 + r() * Math.min(9, deep - 3) });
        else if (deep > 5 && extra > 0.5 && extra < (zone === 'abyss' ? 0.56 : 0.515)) out.push({ ...it, kind: 'vent', i: out.length });
      }
    }
    if (seaCache.size > 4000) seaCache.clear();
    seaCache.set(key, out);
    return out;
  }
  // Comida: a energia só volta comendo frutinhas (nas árvores) e cogumelos (no chão).
  const FOOD = { f: { name: 'frutinha', energy: 20 }, m: { name: 'cogumelo', energy: 12 } };
  const FRUIT_TREES = ['oak', 'pine', 'cactus'];

  // Clima de uma região para um tipo: favorecido, enfraquecido ou neutro. O efeito completo do ambiente está em envOf.
  const arenaMult = (a, type) => ARENAS[a].favored.includes(type) ? 1.2 : ARENAS[a].weak.includes(type) ? 0.8 : 1;

  // Elenco: vem da biblioteca de personagens (library.js). Esta é a camada de adaptação: converte cada
  // registro para o formato que as mecânicas do jogo sempre usaram ({ name, type, hp, atk, def, h, evolves, evolveAt }).
  // Só entram no jogo os registros com modelo integrado; os demais ficam em PENDING (catálogo).
  const LIBRARY = root.FERALIS_LIBRARY || (typeof require !== 'undefined' ? require('./library.js') : []);
  const SPECIES = {}, RECORDS = {}, PENDING = [];
  // Habitat: onde a criatura vive e por onde consegue andar. Vem de record.habitat ou, na falta, do tipo.
  //   land     terrestre                    water   anfíbio: nada, mergulha e anda em terra
  //   aquatic  peixe: nunca sai da água     burrow  escavador: vive sob a terra e sobe à superfície
  //   fly      voa baixo                    sky     voa muito alto
  // Qualquer criatura pode mergulhar, mas só as adaptadas respiram lá embaixo (as outras gastam o ar). Só escavadores cavam.
  const HABITATS = { land: 'Terrestre', water: 'Anfíbio', aquatic: 'Aquático', burrow: 'Escavador', fly: 'Voador', sky: 'Voador de altitude' };
  const HAB_BY_TYPE = { 'Água': 'water', 'Terra': 'burrow', 'Voador': 'fly' };
  const habOfRecord = r => HABITATS[r.habitat] ? r.habitat : HAB_BY_TYPE[r.types[0]] || 'land';
  const habitatOf = sp => (SPECIES[sp] && SPECIES[sp].hab) || 'land';
  const swims = hab => hab === 'water' || hab === 'aquatic', flies = hab => hab === 'fly' || hab === 'sky';
  // Teto de voo acima do chão: alto só no Mundo Aberto; nas arenas o voo é baixo para a luta continuar ao alcance.
  const ceilOf = (a, hab) => hab === 'sky' ? (ARENAS[a].open ? 80 : 9) : hab === 'fly' ? (ARENAS[a].open ? 18 : 7) : 0;
  // Em que meio está um corpo de altura h com os pés em y: 'water' (cabeça submersa), 'earth' (enterrado) ou 'air'.
  function mediumAt(a, x, y, z, h) {
    const A = ARENAS[a], g = a === OPEN && underBridge(x, z, y) ? VILLAGE.bottom : heightA(a, x, z);      // debaixo de uma ponte da vila: água
    if (!A.lava && g < A.waterY - 0.3 && y + h * 0.7 < A.waterY) return 'water';
    if (y >= g - 0.6) return 'air';
    return A.open && caveSpace(x, y, z, h) ? 'cave' : 'earth';                          // 'earth' = dentro da rocha ou num túnel
  }
  const needsAir = (hab, medium) => medium === 'water' ? !swims(hab) : medium === 'earth' ? hab !== 'burrow' : false;
  // Quanto do fôlego se gasta num meio (0 = respira normalmente): debaixo d'água o ar acaba em ~25 s; nos túneis dura ~1 min;
  // nas galerias de pedra, ~2 min; nos biomas escondidos (fungal, cristal, magma) há ar à vontade.
  const airUse = (hab, medium, x, z) => medium === 'cave' ? (hab === 'burrow' || caveBiome(x, z) !== 'rock' ? 0 : 0.2) : needsAir(hab, medium) ? (medium === 'earth' ? 0.4 : 1) : 0;
  const AIR = { max: 100, drain: 4, regen: 30, hurt: 0.08 };   // ~25 s de fôlego; sem ar, perde 8% da vida por segundo
  const SEA = LAKES[LAKES.length - 1];                 // o mar: [x, z, raio, profundidade]
  const seaDist = (x, z) => Math.hypot(fold(x) - SEA[0], fold(z) - SEA[1]), inSea = (x, z) => seaDist(x, z) < SEA[2];      // distância ao centro do mar · está no mar?
  // Mar agitado: manchas do mar onde as ondas crescem, empurram quem nada na superfície e atrasam o nado (mergulhar escapa delas).
  // As manchas mudam de lugar bem devagar com o relógio, iguais para todos os jogadores, e nunca chegam à praia: a orla é sempre calma.
  // Só o mar tem: lagos, rios, canais e os espelhos da vila ficam sempre calmos. O cliente desenha a mesma conta no sombreador da água.
  const SEA_WAVE = { dir: [0.8, 0.6], push: 2.4, slow: 0.45, k1: 0.14, w1: 1.5, a1: 0.34, d2: [-0.35, 0.94], k2: 0.23, w2: 2.0, a2: 0.18, shore: 12, calm: 60, lo: 0.5, hi: 0.8 };
  const seaPhase = T => [(T * 0.011) % 6.2832, (T * 0.013) % 6.2832];      // T em segundos (relógio do mundo)
  function seaRough(x, z, p1, p2) {                    // 0 = calmo … 1 = muito agitado
    const W = SEA_WAVE, d = seaDist(x, z); if (d >= SEA[2] - W.shore) return 0;
    const fx = fold(x), fz = fold(z);
    const n = 0.5 + 0.5 * Math.sin(fx * 0.021 + 1.3 * Math.sin(fz * 0.017 + p1)) * Math.sin(fz * 0.019 - p2 + 1.1 * Math.sin(fx * 0.015));
    return smooth(W.lo, W.hi, n) * (1 - smooth(SEA[2] - W.calm, SEA[2] - W.shore, d));
  }
  const seaWaveH = (x, z, t, r) => { const W = SEA_WAVE; return r * (W.a1 * Math.sin((x * W.dir[0] + z * W.dir[1]) * W.k1 - t * W.w1) + W.a2 * Math.sin((x * W.d2[0] + z * W.d2[1]) * W.k2 - t * W.w2)); };      // altura da onda (m) num ponto, com a agitação r dele
  // Dia e noite: o relógio do mundo, igual para todos os jogadores. Um dia do jogo dura 2 horas reais (1 hora real = 12 horas do jogo): o sol
  // nasce às 6h, fica a pino ao meio-dia e se põe às 18h. A lua leva 8 dias do jogo (16 horas reais) para dar a volta de fases: na lua nova
  // ela anda junto do sol (some de noite); na cheia fica do lado oposto e atravessa a noite inteira.
  const DAY = { len: 7200, moonDays: 8, tilt: 0.4 };
  function dayAt(sec) {                                // sec: segundos do relógio (Date.now() / 1000)
    const t = ((sec % DAY.len) + DAY.len) % DAY.len / DAY.len, ph = (sec / (DAY.len * DAY.moonDays)) % 1, TAU = 2 * Math.PI;
    const dir = a => [Math.cos(a), Math.sin(a) * Math.cos(DAY.tilt), Math.sin(a) * Math.sin(DAY.tilt)], a = (t - 0.25) * TAU, sun = dir(a);      // nasce no leste (+x), passa inclinado para o sul
    return { t, hour: t * 24, phase: ph, lit: (1 - Math.cos(ph * TAU)) / 2, sun, moon: dir(a - ph * TAU), light: smooth(-0.12, 0.2, sun[1]) };      // lit: quanto da lua está iluminado · light: 0 noite … 1 dia
  }
  // Flutuação: na água, o corpo tende a afundar conforme a densidade (peso pelo volume, aqui kg / altura³). Os leves boiam; os densos descem,
  // mais depressa quanto mais pesados. Devolve a velocidade de descida parado, em m/s. Aquáticos não afundam (vivem ali) e os anfíbios quase nada.
  // Quem nada (anda dentro d'água) ou segura o comando de subir vence a descida: ver buoyancy().
  const SINK = { light: 2.5, heavy: 40, min: 0.1, max: 1.6, float: 0.15, amph: 0.25, effort: 0.8, kick: 0.5 };
  function sinkOf(id) {
    const sp = SPECIES[id]; if (!sp) return 0;
    const hab = sp.hab || 'land'; if (hab === 'aquatic') return 0;
    const h = Math.max(0.2, sp.h || 1), rho = (sp.kg || 30) / (h * h * h);
    const t = Math.min(1, Math.max(0, Math.log(rho / SINK.light) / Math.log(SINK.heavy / SINK.light))), v = SINK.min + (SINK.max - SINK.min) * Math.pow(t, 1.3);
    return v < SINK.float ? 0 : v * (hab === 'water' ? SINK.amph : 1);
  }
  // Velocidade vertical (m/s, negativa = descendo) de quem afunda a sink m/s e faz um esforço de nado de 0 a 1 (1 = correndo dentro d'água).
  const buoyancy = (sink, effort) => -sink + Math.min(1, Math.max(0, effort)) * (SINK.effort * sink + SINK.kick);
  const AQ_DEPTH = 1.1;                                // um peixe só entra onde a água tem pelo menos esta profundidade
  // Ponto dentro d'água perto de (x, z). Com strict, devolve null se não houver água no raio; sem, cai no lago principal.
  function findWater(a, x, z, R = 140, strict = false) {
    const A = ARENAS[a], P = A.open ? { x: LAKES[0][0], z: LAKES[0][1], r: LAKES[0][2] } : A.pond;
    if (!A.open) for (let k = 0; k < 60; k++) {
      const an = Math.random() * 6.283, r = Math.sqrt(Math.random()) * P.r * 0.6, px = P.x + Math.cos(an) * r, pz = P.z + Math.sin(an) * r;
      if (heightA(a, px, pz) < A.waterY - 2) return [px, pz];
    } else for (let k = 0; k < 400; k++) {
      const an = Math.random() * 6.283, r = Math.sqrt(Math.random()) * R * (k < 200 ? 0.45 : 1), px = x + Math.cos(an) * r, pz = z + Math.sin(an) * r;
      if (heightA(a, px, pz) < A.waterY - 2) return [px, pz];
    }
    return strict ? null : [P.x, P.z];
  }
  // Ataques de cada tipo: oito por tipo, dois por espaço (os 4 espaços estão em SLOTS). Em cada espaço o primeiro é o golpe de sempre,
  // a identidade do tipo; o segundo é a alternativa, outro jeito de jogar. Cada linha evolutiva fica com um dos dois em cada espaço (kitOf,
  // mais abaixo): é o que faz dois Pokémon de Fogo jogarem diferente, sem que o tipo perca a cara.
  const MOVES = {
    'Planta':   [['Chicote de Cipó', 'Abraço de Cipó'], ['Folha Navalha', 'Disparo de Sementes'], ['Espinhos de Raiz', 'Seiva Vital'], ['Semente Explosiva', 'Flor Predatória']],
    'Água':     [['Golpe d’Água', 'Onda Calmante'], ['Jato d’Água', 'Rajada d’Água'], ['Onda Circular', 'Vaga'], ['Tromba d’Água', 'Maré Alta']],
    'Terra':    [['Pancada', 'Pisão'], ['Pedrada', 'Pedra Rolada'], ['Tremor', 'Terremoto'], ['Rochedo', 'Fenda']],
    'Fogo':     [['Garra em Brasa', 'Fagulhas'], ['Bola de Fogo', 'Bola de Fumaça'], ['Erupção de Lava', 'Erupção Repentina'], ['Meteoro de Magma', 'Explosão Ígnea']],
    'Gelo':     [['Soco Gelado', 'Sopro Gélido'], ['Estilhaço de Gelo', 'Avalanche'], ['Nevasca', 'Nevoeiro Gélido'], ['Lança Glacial', 'Blocos de Gelo']],
    'Voador':   [['Rasante', 'Rajada de Vento'], ['Lâmina de Vento', 'Ventania'], ['Tufão', 'Redemoinho'], ['Ciclone', 'Furacão']],
    'Veneno':   [['Mordida Tóxica', 'Ferrão'], ['Cuspe Ácido', 'Gás Tóxico'], ['Nuvem Tóxica', 'Chuva Ácida'], ['Bomba de Lodo', 'Névoa de Lodo']],
    'Fantasma': [['Toque Frio', 'Abraço Espectral'], ['Fogo-Fátuo', 'Hipnose'], ['Lamento', 'Mão Gélida'], ['Espectro', 'Devorar Sonhos']],
    'Sombra':   [['Garra Sombria', 'Toque Sombrio'], ['Dardo Sombrio', 'Olhar Paralisante'], ['Pulso Sombrio', 'Névoa Noturna'], ['Eclipse', 'Fome Sombria']],
    'Psíquico': [['Tapa Mental', 'Pulso Mental'], ['Raio Mental', 'Olhar Hipnótico'], ['Onda Psíquica', 'Tormenta Mental'], ['Supernova Mental', 'Colapso Psíquico']],
    'Neutro':   [['Investida', 'Golpe Firme'], ['Disparo Rápido', 'Disparo Certeiro'], ['Giro Bruto', 'Giro Protetor'], ['Impacto Total', 'Golpe Revigorante']],
    'Elétrico': [['Choque', 'Faísca Vital'], ['Faísca', 'Seta Elétrica'], ['Campo Elétrico', 'Tempestade de Raios'], ['Relâmpago', 'Trovoada']],
    'Inseto':   [['Ferroada', 'Picada de Vida'], ['Dardo de Seda', 'Névoa de Escamas'], ['Enxame', 'Fio de Seda'], ['Casulo Explosivo', 'Zumbido Hipnótico']],
    'Luta':     [['Soco Direto', 'Soco Rápido'], ['Onda de Impacto', 'Chute Giratório'], ['Giro de Combate', 'Postura de Guarda'], ['Punho Meteoro', 'Golpe Devastador']],
    'Metal':    [['Garra de Aço', 'Cabeçada de Aço'], ['Estilhaço Metálico', 'Placa de Aço'], ['Giro de Lâminas', 'Lâminas Giratórias'], ['Bigorna', 'Martelo de Aço']],
    'Dragão':   [['Mordida Dracônica', 'Garra Dracônica'], ['Sopro Dracônico', 'Baforada'], ['Rugido Ancestral', 'Chama Dracônica'], ['Cometa Dracônico', 'Investida Dracônica']],
    'Fada':     [['Toque Cintilante', 'Toque de Fada'], ['Raio Lunar', 'Brilho Lunar'], ['Poeira Encantada', 'Pó Mágico'], ['Estrela Cadente', 'Encanto']],
  };
  // Zona: o tipo de lugar em que a espécie vive (vem da planilha). Junto com os tipos, define as regiões de origem.
  const ZONES = { plain: 'Pradaria', forest: 'Floresta', mountain: 'Montanha', cave: 'Caverna', sea: 'Mar', shore: 'Beira d’água', rough: 'Terreno acidentado', urban: 'Povoado', rare: 'Raro' };
  const ZONE_BIOMES = { plain: [0], forest: [0, 2], mountain: [3, 1], cave: [3, 4], sea: [0, 2], shore: [0, 2], rough: [1, 4], urban: [0], rare: [0, 1, 2, 3, 4] };
  // Regiões de origem (biomas 0-4): onde algum tipo é favorecido, mais as da zona, menos as que enfraquecem algum tipo.
  function homesOf(types, zone) {
    const fav = [], weak = [];
    for (let b = 0; b < BATTLE; b++) { if (types.some(t => ARENAS[b].favored.includes(t))) fav.push(b); if (types.some(t => ARENAS[b].weak.includes(t))) weak.push(b); }
    const zb = ZONE_BIOMES[zone] || [];
    let out = [...new Set([...fav, ...zb])].filter(b => !weak.includes(b) || fav.includes(b));
    if (!types.includes('Fogo')) out = out.filter(b => b !== 4);      // na Cratera de Magma só vivem criaturas de Fogo
    if (!out.length) out = zb.filter(b => b !== 4).length ? zb.filter(b => b !== 4) : [0];
    return out.sort();
  }
  // Atributos: os registros da planilha trazem a ficha completa em r.base (escala 1–255); o jogo a converte para a
  // escala das mecânicas (vida ~50, ataque ~10, defesa ~6). Registros sem r.base usam r.stats direto.
  // Raridade: lendários e míticos não entram nas arenas, não são iniciais e não nascem como selvagens comuns.
  // Cada um tem um único covil, fixo, num lugar remoto do Mundo Aberto (lairOf), e só aparece para quem chega lá.
  const RARITY = { legendary: 'Lendário', mythical: 'Mítico' };
  // Altura no jogo a partir da altura real: comprimida, para o menor não sumir e o maior não virar um prédio.
  const heightOfSize = m => Math.round(Math.min(4.5, 0.75 + 0.75 * Math.sqrt(m)) * 100) / 100;
  function specOf(r) {
    const b = r.base, types = r.types.filter(t => MOVES[t]);
    const st = b ? { hp: Math.round(30 + b.hp * 0.3), atk: Math.round(5 + Math.max(b.atk, b.spa || 0) * 0.07), def: Math.round(2 + (b.def + (b.spd || b.def)) / 2 * 0.06) } : r.stats;
    const h = r.size ? heightOfSize(r.size.m) : r.height;
    return { name: r.name, type: types[0], types, hp: st.hp, atk: st.atk, def: st.def, h, dex: r.dex, hab: habOfRecord(r), zone: ZONES[r.zone] ? r.zone : null,
             homes: homesOf(types, r.zone), legend: RARITY[r.rarity] ? r.rarity : null, spe: b && b.spe ? Math.min(1.3, Math.max(0.8, 0.78 + b.spe / 230)) : 1, xpk: b && b.xp ? Math.min(2.2, Math.max(0.6, b.xp / 130)) : 1, kg: r.size ? r.size.kg : null };
  }
  // Arenas em que um importado aparece como selvagem: as regiões de origem. Uma lista parcial em r.arenas tem prioridade.
  const arenasOf = r => RARITY[r.rarity] ? [] : !r.importedFrom ? (r.arenas || []) : r.arenas && r.arenas.length && r.arenas.length < BATTLE ? r.arenas : homesOf(r.types.filter(t => MOVES[t]), r.zone);
  for (const r of LIBRARY) {
    RECORDS[r.id] = r;
    if (!r.integrated) { PENDING.push(r.id); continue; }
    const sp = SPECIES[r.id] = specOf(r);
    if (r.evolves) { sp.evolves = r.evolves; sp.evolveAt = r.evolveAt; }
  }
  // Linhas de evolução e custo de XP dos importados: vêm de evolutions.js (gerado por tools/build-evolutions.js). Não há um
  // padrão único: cada linha evolui nos seus níveis, e o XP por nível custa mais para as linhas fortes e menos para as fracas.
  const EVO = root.FERALIS_EVOLUTIONS || (typeof require !== 'undefined' ? (() => { try { return require('./evolutions.js'); } catch { return null; } })() : null) || { next: {}, rate: {} };
  for (const [id, [to, at]] of Object.entries(EVO.next)) { const sp = SPECIES[id]; if (sp && !sp.evolves && SPECIES[to]) { sp.evolves = to; sp.evolveAt = at; } }
  const XP_RATE = EVO.rate;                          // forma -> custo de XP da linha
  for (const sp of Object.values(SPECIES)) if (sp.evolves && !SPECIES[sp.evolves]) { delete sp.evolves; delete sp.evolveAt; }  // evolução ainda sem modelo
  for (const r of LIBRARY) if (SPECIES[r.id]) for (const a of arenasOf(r)) if (ARENAS[a] && !ARENAS[a].open && !ARENAS[a].pool.includes(r.id)) ARENAS[a].pool.push(r.id);
  ARENAS[4].pool = ARENAS[4].pool.filter(id => SPECIES[id].types.includes('Fogo'));      // idem para o elenco base
  const STARTERS = LIBRARY.filter(r => r.starter && SPECIES[r.id] && !RARITY[r.rarity]).map(r => r.id);
  // As criaturas entre as quais o jogador novo escolhe (carrossel da tela inicial). As quatro primeiras cobrem os tipos
  // Fogo, Água, Terra e Voador: Charmander, Squirtle, Sandshrew e Pidgey. Depois vêm Staryu, Togepi e Doduo.
  const FIRST = ['regular-355', 'regular-686', 'regular-211', 'regular-89', 'regular-46', 'regular-106', 'regular-842'].filter(id => SPECIES[id]);
  if (!FIRST.length) FIRST.push(...STARTERS.slice(0, 5));

  // Acrescenta ou atualiza um personagem com o jogo rodando (usado pela tela de importação).
  function register(r) {
    const i = LIBRARY.findIndex(o => o.id === r.id);
    if (i < 0) LIBRARY.push(r); else LIBRARY[i] = r;
    RECORDS[r.id] = r;
    if (!r.integrated) return;
    SPECIES[r.id] = Object.assign(SPECIES[r.id] || {}, specOf(r));
    for (let a = 0; a < BATTLE; a++) {
      const pool = ARENAS[a].pool, k = pool.indexOf(r.id), want = arenasOf(r).includes(a);
      if (want && k < 0) pool.push(r.id);
      if (!want && k >= 0 && r.importedFrom) pool.splice(k, 1);
    }
    const s = STARTERS.indexOf(r.id);
    const st = r.starter && !RARITY[r.rarity];
    if (st && s < 0) STARTERS.push(r.id);
    if (!st && s >= 0 && r.importedFrom) STARTERS.splice(s, 1);
  }

  // Vantagens de tipo: atacante -> tipos contra os quais é forte.
  const STRONG = {
    'Água': ['Fogo', 'Terra'], 'Fogo': ['Planta', 'Gelo', 'Inseto', 'Metal'], 'Planta': ['Água', 'Terra'],
    'Terra': ['Fogo', 'Veneno', 'Elétrico', 'Metal'], 'Gelo': ['Voador', 'Terra', 'Dragão'], 'Voador': ['Planta', 'Veneno', 'Inseto', 'Luta'],
    'Veneno': ['Planta', 'Fada'], 'Psíquico': ['Veneno', 'Luta'], 'Sombra': ['Psíquico', 'Fantasma'], 'Fantasma': ['Psíquico'],
    'Neutro': [], 'Elétrico': ['Água', 'Voador'], 'Inseto': ['Planta', 'Psíquico', 'Sombra'], 'Luta': ['Neutro', 'Gelo', 'Metal', 'Sombra'],
    'Metal': ['Gelo', 'Fada'], 'Dragão': ['Dragão'], 'Fada': ['Dragão', 'Luta', 'Sombra'],
  };
  function typeMult(atkType, defType) {
    if ((STRONG[atkType] || []).includes(defType)) return 1.5;
    if ((STRONG[defType] || []).includes(atkType)) return 0.7;
    return 1;
  }
  // Defensor com dois tipos: os efeitos se combinam, dentro de 0.5–2.
  const typeMultSp = (atkType, sp) => { let m = 1; for (const t of SPECIES[sp].types || [SPECIES[sp].type]) m *= typeMult(atkType, t); return Math.min(2, Math.max(0.5, m)); };

  // Ambiente: quanto da capacidade de luta a criatura tem onde está (1 = normal). Vale para o dano que causa e para o que recebe.
  //   clima    algum tipo favorecido na região +20% · algum enfraquecido −20% (um Fogo na neve, uma Planta no magma)
  //   origem   dentro de uma região de origem +10% · fora de todas −10%
  //   meio     dentro d'água: nadadores +25%, os demais −20% · fora d'água: peixe −40%, anfíbio −10%
  //            sob a terra: escavadores +15%, os demais −15% · voando: voadores +10%
  //   relevo   espécies de montanha/caverna +10% nas alturas · espécies de planície/floresta/mar −10% lá em cima
  function envOf(spId, a, x, y, z) {
    const sp = SPECIES[spId], A = ARENAS[a], b = A.open ? biomeAt(x, z) : Math.min(a, BATTLE - 1), B = ARENAS[b], why = [];
    const types = sp.types || [sp.type], fav = types.some(t => B.favored.includes(t)), weak = types.some(t => B.weak.includes(t));
    let m = 1;
    const g = heightA(a, x, z), sheet = lastSheet, hab = sp.hab || 'land';
    let med = mediumAt(a, x, y, z, sp.h);
    if (med === 'cave') {                               // no subterrâneo o clima da superfície não chega: vale o bioma da caverna
      const cb = caveBiome(x, z), C = CAVE_BIOMES[cb];
      if (types.some(t => C.favored.includes(t))) { m *= 1.2; why.push('bioma subterrâneo favorável'); }
      if (hab === 'burrow' || sp.zone === 'cave') { m *= 1.15; why.push('criatura das cavernas'); } else { m *= 0.9; why.push('escuridão'); }
      return { m: Math.round(Math.min(1.6, Math.max(0.5, m)) * 100) / 100, why, biome: b, cave: cb };
    }
    if (fav && !weak) { m *= 1.2; why.push('clima favorável'); } else if (weak && !fav) { m *= 0.8; why.push('clima hostil'); }
    if (sheet === 'ash' && y < g + 0.6 && types.some(t => t === 'Terra' || t === 'Metal')) { m *= 1.1; why.push('solo rico em minerais'); }
    if ((sheet === 'ice' || sheet === 'lava') && y < g + 0.6) {      // pisando numa pista de gelo ou numa crosta de lava
      const own = sheet === 'ice' ? 'Gelo' : 'Fogo';
      if (types.includes(own)) { m *= 1.15; why.push(sheet === 'ice' ? 'sobre o gelo' : 'sobre a lava'); } else { m *= sheet === 'ice' ? 0.9 : 0.85; why.push(sheet === 'ice' ? 'piso escorregadio' : 'sobre a lava'); }
    }
    if (swims(hab) && !A.lava && g < A.waterY - 0.3 && y < A.waterY - 0.2) med = 'water';     // nadador em água rasa: o corpo está n'água mesmo com a cabeça de fora
    if ((sp.homes || []).includes(b) || (med === 'water' && swims(hab))) { m *= 1.1; why.push('região de origem'); } else { m *= 0.9; why.push('fora da região de origem'); }   // para quem nada, toda água é casa
    if (med === 'water') { if (swims(hab)) { m *= 1.25; why.push('dentro d’água'); } else { m *= 0.8; why.push('submerso'); } }
    else if (med === 'earth') { if (hab === 'burrow') { m *= 1.15; why.push('sob a terra'); } else { m *= 0.85; why.push('num túnel'); } }
    else {
      if (hab === 'aquatic') { m *= 0.6; why.push('fora d’água'); } else if (hab === 'water' && g > A.waterY + 0.2) { m *= 0.9; why.push('fora d’água'); }
      if (flies(hab) && y > Math.max(g, A.waterY) + 1.5) { m *= 1.1; why.push('em voo'); }
    }
    if (g > 12 && med === 'air') {
      if (sp.zone === 'mountain' || sp.zone === 'cave') { m *= 1.1; why.push('nas alturas'); }
      else if (sp.zone === 'plain' || sp.zone === 'forest' || sp.zone === 'sea' || sp.zone === 'shore') { m *= 0.9; why.push('ar rarefeito'); }
    }
    return { m: Math.round(Math.min(1.6, Math.max(0.5, m)) * 100) / 100, why, biome: b };
  }
  // Covil de um lendário: sempre o mesmo ponto para a mesma espécie, longe do acampamento (900 a 4200 m) e em lugar de
  // difícil acesso: o alto de uma serra (acima da neve) ou, para quem vive na água, o fundo de um mar. De preferência numa região de origem.
  const LAIR = { min: 900, max: 4200, peak: 30, deep: 14, apart: 260 }, lairCache = {};
  // Os covis são calculados todos de uma vez, na ordem da biblioteca, para que cada um fique isolado dos demais.
  function lairOf(id) { if (!lairCache[id]) for (const k of LEGENDS()) if (!lairCache[k]) lairCache[k] = lairFor(k); return lairCache[id]; }
  function lairFor(id) {
    const sp = SPECIES[id], wet = swims(sp.hab), A = ARENAS[OPEN];
    let s = 7; for (let i = 0; i < id.length; i++) s = (s * 31 + id.charCodeAt(i)) % 2147483646; s += 1;
    const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    let best = null, bestScore = -1e9;
    for (let k = 0; k < 900; k++) {
      const an = r() * 6.2832, d = LAIR.min + r() * (LAIR.max - LAIR.min), x = Math.cos(an) * d, z = Math.sin(an) * d, g = heightA(OPEN, x, z);
      const fit = wet ? A.waterY - g : g, need = wet ? LAIR.deep : LAIR.peak, home = sp.homes.includes(biomeAt(x, z));
      let alone = true; for (const o of Object.values(lairCache)) if (Math.hypot(o.x - x, o.z - z) < LAIR.apart) { alone = false; break; }
      const score = Math.min(fit, need + 6) + (home ? 3 : 0) - (alone ? 0 : 50);
      if (score > bestScore) { bestScore = score; best = { x, z, g }; }
      if (fit >= need && alone && (home || k > 500)) break;
    }
    return best;
  }
  const LEGENDS = () => Object.keys(SPECIES).filter(id => SPECIES[id].legend);

  // Um ponto serve para a zona da espécie? Usado para posicionar os selvagens dentro da região.
  function zoneFit(zone, a, x, z) {
    const A = ARENAS[a], g = heightA(a, x, z), dry = g - A.waterY;
    if (zone === 'mountain') return g > (A.open ? 12 : 6);
    if (zone === 'cave') return g > (A.open ? 8 : 4);
    if (zone === 'shore') return dry > 0.3 && dry < 2.2 && [[6, 0], [-6, 0], [0, 6], [0, -6]].some(o => heightA(a, x + o[0], z + o[1]) < A.waterY);
    if (zone === 'plain' || zone === 'urban') return dry > 0.4 && g < 6;
    if (zone === 'forest') return dry > 0.4 && g < 14;
    if (zone === 'rough') return dry > 1.5;
    return dry > 0.4;
  }

  // Ataques: 4 espaços, liberados conforme o nível. O elemento do ataque é o tipo da criatura.
  // Ataque básico: golpe corpo a corpo fraco e barato, sem recarga de habilidade (só o intervalo entre golpes). Vai na mensagem de ataque como m = 9.
  const BASIC = { kind: 'melee', power: 0.7, cd: 0.4, unlock: 1, cost: 1, id: 9 };
  // Experiência de batalha (duelos vencidos por aquela criatura): ganho pequeno e gradual, que nunca passa de 15%.
  // Dela saem força (+metade), chance de crítico, esquiva e velocidade.
  const battleBonus = bx => 0.15 * (1 - Math.exp(-(bx || 0) / 25));
  const battlePerks = bx => { const b = battleBonus(bx); return { atk: b * 0.5, crit: 0.03 + b * 0.6, dodge: b * 0.4, speed: b * 0.3 }; };
  // Dano de um golpe: ataque × potência × vantagem de tipo × ambiente do atacante ÷ ambiente do defensor, amaciado pela defesa.
  // As três funções são a conta inteira: o servidor e o simulador (tools/balance.js) fazem a mesma chamada.
  //   mul reúne o que multiplica o atributo (experiência de batalha, joias, poções, queimadura). damageOf recebe os modificadores pelo nome:
  //   eff = vantagem de tipo · env = quanto o clima e a região favorecem quem bate em relação a quem apanha · roll = 0,85 a 1,15 · crit =
  //   crítico. Sem mods, é o golpe neutro sem variação.
  const attackOf = (stat, level, mul) => stat * (1 + 0.12 * (level - 1)) * mul;
  const defenseOf = (stat, level, mul) => stat * (1 + 0.10 * (level - 1)) * mul;
  const damageOf = (atk, def, power, { eff = 1, env = 1, roll = 1, crit = false } = {}) => Math.max(1, Math.round(atk * power * eff * env * 12 / (12 + def) * roll * (crit ? 1.5 : 1)));
  const SLOTS = [
    { kind: 'melee', power: 1.6, cd: 0.55, unlock: 1, cost: 0 },
    { kind: 'proj',  power: 1.9, cd: 2.5,  unlock: 2, cost: 10, range: 14, speed: 16 },
    { kind: 'area',  power: 1.5, cd: 5,    unlock: 3, cost: 20, radius: 4.5 },
    { kind: 'proj',  power: 3.2, cd: 9,    unlock: 5, cost: 30, range: 16, speed: 13, splash: 3, big: true },
  ];


  // ---------- golpes com efeito: status e efeitos imediatos ----------
  // Cada um dos 68 golpes (17 tipos × 4 espaços) leva, além do dano, um efeito de MOVE_FX. De status (com duração e ícone): queimadura,
  // envenenamento, paralisia, sono e congelamento. Imediato (sem ícone): empurrão, escudo, dreno e atordoamento. Um golpe pode ter dois.
  // Toda a regra mora aqui e vale igual no servidor (quem aplica), no navegador (quem mostra) e no simulador (tools/balance.js).
  // Em cada criatura, cond guarda até quando (ms) vale cada efeito que ela tem, e condBy quem aplicou o dano contínuo (o abate é dele).
  //   FX_IMM   terminado um status, o alvo fica este tempo imune a ele. Sem isso, um grupo mantém qualquer criatura num sono sem fim.
  //            Um status nunca se renova: quem já o tem não o recebe de novo, então todo status chega ao fim e abre a janela.
  //   FX_WAKE  chance de cada golpe recebido acordar quem dorme. Dano de Fogo derrete o congelamento na hora.
  //   chefe    lendário (legend) ou chefe (boss) recebe cada status por metade do tempo.
  const FX = { burn: 1, poison: 2, para: 4, sleep: 8, freeze: 16, stun: 32, shield: 64 };
  const FX_NOACT = FX.sleep | FX.freeze | FX.stun;           // quem está assim não age nem se move
  const FX_DOTS = ['burn', 'poison'];                        // status que tiram vida a cada segundo
  const FX_IMM = 6000, FX_WAKE = 0.5;
  // dot = fração da vida máxima perdida por segundo · immune = tipos que nunca o recebem · icon = aparece na barra de vida (os 5 status)
  // col = cor no jogo · cry = texto que flutua quando começa · dur = segundos (o atordoamento traz a duração no próprio golpe)
  const FX_KINDS = {
    burn:   { bit: FX.burn,   name: 'Queimadura',   cry: 'Queimado!',   dur: 6,  dot: 0.02,  immune: ['Fogo'],           icon: 1, col: 0xff6b35 },
    poison: { bit: FX.poison, name: 'Envenenamento', cry: 'Envenenado!', dur: 10, dot: 0.015, immune: ['Veneno', 'Metal'], icon: 1, col: 0xa3e635 },
    para:   { bit: FX.para,   name: 'Paralisia',     cry: 'Paralisado!', dur: 5,  immune: ['Elétrico'],         icon: 1, col: 0xfacc15 },
    sleep:  { bit: FX.sleep,  name: 'Sono',          cry: 'Dormindo…',  dur: 2,  immune: [],                   icon: 1, col: 0x94a3ff },
    freeze: { bit: FX.freeze, name: 'Congelamento',  cry: 'Congelado!', dur: 1,  immune: ['Gelo'],             icon: 1, col: 0x8be9fd },
    stun:   { bit: FX.stun,   name: 'Atordoamento',  cry: 'Atordoado!', dur: 0.5, immune: [],                  icon: 0, col: 0xffd166 },
    shield: { bit: FX.shield, name: 'Escudo',        cry: 'Escudo!',    dur: 1.5, immune: [],                  icon: 0, col: 0x9fd8ff },
  };
  // O que cada condição faz com quem a tem (mask = fxMask): mais lento, recarga maior, dano causado ou recebido menor.
  const FX_PARA_CD = 1.35, FX_PARA_SPEED = 0.8, FX_BURN_ATK = 0.8, FX_SHIELD_DEF = 0.85;
  // [efeito, chance, magnitude] de cada golpe, por tipo e espaço: em cada espaço o par [golpe de sempre, alternativa], na ordem dos nomes
  // de MOVES. A alternativa troca o jeito de jogar (o Fogo que empurra e ateia fogo aos poucos em vez de só queimar; a Água que atrasa e
  // drena em vez de só empurrar) e nunca a identidade do tipo. Status (chance; a magnitude, se houver, é a duração em segundos) ·
  // push (metros) · drain (fração do dano, que volta como vida para quem bateu) · shield (segundos) · stun (chance e segundos).
  // null = só dano. Regra de bolso: o espaço 1, que se repete a cada 0,55 s, só empurra ou traz chance baixa de status; o 2 aplica o
  // status do tipo; o 3 é o golpe de grupo, com utilidade; o 4 é o golpe caro, com a chance mais alta do kit.
  // Identidade de cada tipo: Fogo e Veneno castigam com o tempo; Elétrico e Gelo atrasam; Fantasma e Fada tiram o alvo da luta; Terra,
  // Voador e Água empurram; Luta e Psíquico atordoam; Metal e Neutro protegem.
  // As chances e magnitudes vêm do simulador (tools/balance.js): num duelo de mesma força, que hoje dura cerca de 3 s, todo status
  // dura "o resto da luta", então uma chance alta decide o duelo sozinha. Os números abaixo são os que deixam cada tipo entre 35% e
  // 65% de vitória contra qualquer outro, e cada um dos 16 kits de linha com a força do kit de sempre (node tools/balance.js --kits),
  // sem alterar o dano dos golpes.
  const MOVE_FX = {
    'Planta':  [[[['push', 1, 2]], [['drain', 1, 0.05]]], [[['drain', 1, 0.03]], [['push', 1, 1.5]]], [[['para', 0.2]], [['drain', 1, 0.1]]], [[['drain', 1, 0.05]], [['push', 1, 1.5]]]],
    'Água':    [[[['push', 1, 1]], [['drain', 1, 0.03]]], [[['push', 1, 1.5]], [['para', 0.16]]], [[['push', 1, 2]], [['push', 1, 1.5], ['drain', 1, 0.02]]], [[['push', 1, 3], ['para', 0.2]], [['push', 1, 3], ['drain', 1, 0.08]]]],
    'Terra':   [[[['push', 1, 2]], [['stun', 0.08, 0.3]]], [[['stun', 0.05, 0.3]], [['push', 1, 1.5]]], [[['para', 0.2]], [['push', 1, 2], ['para', 0.04]]], [[['stun', 0.15, 0.4]], [['para', 0.2], ['stun', 0.08, 0.4]]]],
    'Fogo':    [[[['burn', 0.02]], [['push', 1, 1.5]]], [[['burn', 0.05]], [['burn', 0.05], ['push', 1, 2]]], [[['burn', 0.08]], [['stun', 0.07, 0.4], ['burn', 0.04]]], [[['burn', 0.15]], [['stun', 0.32, 0.5], ['burn', 0.05]]]],
    'Gelo':    [[[['para', 0.04]], [['drain', 1, 0.02]]], [[['para', 0.1]], [['push', 1, 1.5], ['para', 0.05]]], [[['para', 0.2]], [['para', 0.15]]], [[['freeze', 0.2]], [['freeze', 0.12]]]],
    'Voador':  [[[['push', 1, 1]], [['push', 1, 1]]], [[['para', 0.15]], [['push', 1, 2.5], ['stun', 0.1, 0.3]]], [[['push', 1, 2]], [['stun', 0.08, 0.4]]], [[['push', 1, 3], ['para', 0.2]], [['stun', 0.14, 0.5], ['para', 0.09]]]],
    'Veneno':  [[[['poison', 0.2]], [['poison', 0.1], ['drain', 1, 0.03]]], [[['poison', 0.5]], [['poison', 0.2]]], [[['poison', 0.85]], [['poison', 0.38], ['drain', 1, 0.03]]], [[['poison', 1]], [['poison', 0.19], ['stun', 0.04, 0.4]]]],
    'Fantasma':[[[['para', 0.06]], [['drain', 1, 0.02]]], [[['burn', 0.06]], [['sleep', 0.14]]], [[['sleep', 0.15]], [['para', 0.18], ['sleep', 0.07]]], [[['sleep', 0.25]], [['sleep', 0.17], ['drain', 1, 0.03]]]],
    'Sombra':  [[[['drain', 1, 0.04]], [['drain', 1, 0.03]]], [[['para', 0.2]], [['para', 0.06]]], [[['drain', 1, 0.06]], [['sleep', 0.07], ['drain', 1, 0.02]]], [[['sleep', 0.2]], [['drain', 1, 0.08], ['sleep', 0.11]]]],
    'Psíquico':[[[['stun', 0.04, 0.4]], [['drain', 1, 0.02]]], [[['stun', 0.12, 0.4]], [['sleep', 0.02]]], [[['stun', 0.25, 0.5]], [['para', 0.04], ['stun', 0.03, 0.4]]], [[['stun', 0.4, 0.6]], [['sleep', 0.15], ['stun', 0.2, 0.5]]]],
    'Neutro':  [[[['push', 1, 2]], [['drain', 1, 0.04]]], [[['push', 1, 2]], [['push', 1, 1.5]]], [[['shield', 1, 0.8]], [['shield', 1, 1.2]]], [[['push', 1, 3], ['stun', 0.2, 0.3]], [['drain', 1, 0.05]]]],
    'Elétrico':[[[['para', 0.04]], [['drain', 1, 0.02]]], [[['para', 0.12]], [['para', 0.07], ['push', 1, 0.5]]], [[['para', 0.2]], [['stun', 0.08, 0.4], ['para', 0.07]]], [[['para', 0.45]], [['para', 0.26], ['stun', 0.18, 0.5]]]],
    'Inseto':  [[[['poison', 0.1]], [['drain', 1, 0.02]]], [[['para', 0.2]], [['poison', 0.27]]], [[['poison', 0.3]], [['sleep', 0.04], ['poison', 0.06]]], [[['sleep', 0.2]], [['para', 0.17], ['drain', 1, 0.03]]]],
    'Luta':    [[[['push', 1, 2]], [['stun', 0.11, 0.3]]], [[['push', 1, 3]], [['stun', 0.21, 0.4]]], [[['shield', 1, 0.4]], [['shield', 1, 1.6]]], [[['stun', 0.08, 0.25]], [['push', 1, 3], ['stun', 0.45, 0.5]]]],
    'Metal':   [[null, [['push', 1, 1]]], [[['push', 1, 2]], [['push', 1, 1], ['stun', 0.03, 0.4]]], [[['shield', 1, 1.8]], [['push', 1, 3]]], [[['push', 1, 3], ['stun', 0.45, 0.55]], [['push', 1, 2], ['stun', 0.2, 0.6]]]],
    'Dragão':  [[[['push', 1, 2]], [['drain', 1, 0.04]]], [[['burn', 0.02]], [['para', 0.08]]], [[['para', 0.15]], [['burn', 0.05], ['para', 0.07]]], [[['push', 1, 2], ['burn', 0.03]], [['push', 1, 3], ['drain', 1, 0.1]]]],
    'Fada':    [[[['para', 0.05]], [['push', 1, 0.5]]], [[['sleep', 0.08]], [['para', 0.17]]], [[['sleep', 0.12]], [['drain', 1, 0.04], ['sleep', 0.05]]], [[['sleep', 0.2], ['drain', 1, 0.03]], [['sleep', 0.11], ['para', 0.11]]]],
  };
  // Efeitos do golpe de um tipo num espaço (o básico não tem): v = 0, o golpe de sempre; v = 1, a alternativa. moveFxText é a legenda:
  // "35% de queimadura · empurrão de 2 m".
  const moveFx = (type, idx, v = 0) => idx === BASIC.id ? null : ((MOVE_FX[type] || [])[idx] || [])[v] || null;
  const fxText = ([k, p, mag]) => k === 'push' ? `empurrão de ${mag} m` : k === 'drain' ? `dreno de ${Math.round(mag * 100)}%` : k === 'shield' ? `escudo por ${mag} s`
    : k === 'stun' ? `${Math.round(p * 100)}% de atordoamento por ${mag} s` : `${Math.round(p * 100)}% de ${FX_KINDS[k].name.toLowerCase()}`;
  const moveFxText = (type, idx, v) => { const fx = moveFx(type, idx, v); return fx ? fx.map(fxText).join(' · ') : ''; };
  // Linha do kit: algumas formas regionais evoluem para a mesma forma (Rattata de Alola e Rattata chegam os dois ao Raticate). Como o kit é
  // da linha inteira, linhas que se encontram partilham o kit da raiz que vem primeiro na biblioteca: a criatura evoluída nunca troca de golpes.
  const KIT_LINE = {}, EVOLVES_TO = new Set(Object.values(SPECIES).map(sp => sp.evolves).filter(Boolean));
  for (const id of Object.keys(SPECIES)) {
    if (EVOLVES_TO.has(id) || !SPECIES[id].evolves) continue;   // só as formas básicas puxam a linha
    const chain = []; for (let sp = id; sp && !chain.includes(sp); sp = SPECIES[sp].evolves) chain.push(sp);
    const line = KIT_LINE[chain[chain.length - 1]] || id;
    for (const sp of chain) KIT_LINE[sp] = line;
  }
  const kitLineOf = sp => KIT_LINE[sp] || sp;
  // Kit de uma linha evolutiva: qual dos dois golpes de cada espaço a linha usa ([0, 1, 0, 0] = a alternativa só no espaço 2). Sai de uma
  // contagem determinística sobre a linha, no espírito de lairFor: a mesma linha tem sempre o mesmo kit, em qualquer sessão, e a criatura
  // evoluída não troca de golpes (o kit é da linha). Um bit de v escolhe o golpe de cada espaço.
  const KIT = {};
  function kitOf(sp) {
    const r = kitLineOf(sp);
    if (KIT[r]) return KIT[r];
    let h = 7; for (let i = 0; i < r.length; i++) h = (h * 31 + r.charCodeAt(i)) % 2147483646;
    return KIT[r] = [0, 1, 2, 3].map(i => h >> i & 1);
  }
  // O golpe que a criatura de fato usa: nome e efeitos do espaço, do kit da linha dela (o servidor aplica, o navegador mostra).
  const moveOf = (sp, idx) => ((MOVES[SPECIES[sp]?.type] || [])[idx] || [])[kitOf(sp)[idx]] || '';
  const moveFxOf = (sp, idx) => moveFx(SPECIES[sp]?.type, idx, kitOf(sp)[idx]);
  const moveFxTextOf = (sp, idx) => { const fx = moveFxOf(sp, idx); return fx ? fx.map(fxText).join(' · ') : ''; };
  // Quem está com o quê agora: um inteiro de bits (FX), que é o que vai para o navegador. Sem condição nenhuma, não aloca nada.
  function fxMask(cond, t) {
    if (!cond) return 0;
    let m = 0;
    for (const k in cond) if (cond[k] > t) m |= FX[k];
    return m;
  }
  const fxCanAct = mask => !(mask & FX_NOACT);
  // Velocidade, recarga, dano causado e dano recebido de quem tem estas condições.
  const fxSpeedMul = mask => fxCanAct(mask) ? (mask & FX.para ? FX_PARA_SPEED : 1) : 0;
  const fxCdMul = mask => mask & FX.para ? FX_PARA_CD : 1;
  const fxAtkMul = mask => mask & FX.burn ? FX_BURN_ATK : 1;
  const fxDefMul = mask => mask & FX.shield ? FX_SHIELD_DEF : 1;
  // Dormindo ou congelado conta para a captura (issue #1): o dobro da chance; paralisado, 30% a mais.
  const fxCatchMul = mask => mask & (FX.sleep | FX.freeze) ? 2 : mask & FX.para ? 1.3 : 1;
  // Quem usou um golpe com escudo fica protegido por um tempo (vale mesmo que o golpe não acerte ninguém: é o próprio movimento).
  function fxUse(src, list, t) {
    for (const [k, , mag] of list || []) if (k === 'shield') { (src.cond || (src.cond = {})).shield = t + mag * 1000; return true; }
    return false;
  }
  // Um golpe com efeito acertou tgt com dano maior que zero (esquiva, defesa fechada e proteção de chegada já ficaram para trás).
  // Devolve o que aconteceu, para o servidor avisar quem assiste e aplicar o que depende dele (o empurrão depende do terreno):
  //   got   efeitos que o alvo recebeu agora        woke  o golpe acordou quem dormia      thaw  fogo derreteu o gelo
  //   heal  vida que o dreno devolveu ao atacante  push  metros do empurrão               res   status ao qual o alvo é imune
  function fxHit(tgt, src, list, dmg, t, rng) {
    const out = { got: [], woke: false, thaw: false, heal: 0, push: 0, res: null };
    const c = tgt.cond, m = fxMask(c, t), sp = SPECIES[tgt.sp], types = sp.types || [sp.type], fs = SPECIES[src.sp];   // sem condição nenhuma, nada é criado
    if (m & FX.sleep && rng() < FX_WAKE) { c.sleep = t; out.woke = true; }                             // acabou agora: a janela começa agora
    if (m & FX.freeze && (fs.types || [fs.type]).includes('Fogo')) { c.freeze = t; out.thaw = true; }
    const half = tgt.legend || tgt.boss ? 0.5 : 1;
    for (const [k, p, mag] of list || []) {
      if (k === 'drain') { out.heal += Math.round(dmg * mag); continue; }
      if (k === 'push') { out.push = Math.max(out.push, mag); continue; }
      const K = FX_KINDS[k];
      if (K.immune.some(x => types.includes(x))) { out.res = out.res || k; continue; }          // imune pelo tipo
      if (c && c[k] > t || c && c[k] + FX_IMM > t || (p < 1 && rng() >= p)) continue;              // já tem, está na janela ou não sorteou
      ((tgt.cond || (tgt.cond = {})))[k] = t + (mag || K.dur) * 1000 * half;
      if (K.dot) (tgt.condBy || (tgt.condBy = {}))[k] = src.id;
      out.got.push(k);
    }
    if (out.heal && !src.dead) src.hp = Math.min(src.maxHp, src.hp + out.heal);
    return out;
  }
  // Uma vez por segundo: o dano contínuo de quem queima ou está envenenado (bite recebe a fonte, o dano e quem aplicou; devolve
  // false quando a criatura caiu) e a limpeza do que já passou, inclusive a janela. Nada fica guardado depois de valer.
  function fxTick(e, t, bite) {
    const c = e.cond; if (!c) return;
    for (const k of FX_DOTS) if (c[k] > t && bite(k, Math.ceil(e.maxHp * FX_KINDS[k].dot), e.condBy && e.condBy[k]) === false) return;
    let live = false;
    for (const k in c) if (c[k] + FX_IMM <= t) { delete c[k]; if (e.condBy) delete e.condBy[k]; } else live = true;
    if (!live) { e.cond = null; e.condBy = null; }
  }
  const fxClear = e => { e.cond = null; e.condBy = null; };     // caiu, trocou de arena, de criatura ou acabou o duelo

  const maxHp = (sp, level) => Math.round(SPECIES[sp].hp * (1 + 0.15 * (level - 1)));
  // XP para passar do nível L ao L+1. Até o nível 5 sobe devagar (20, 30, 40, 50). Daí em diante o jogo anda em faixas de
  // cinco níveis e cada faixa custa o dobro da anterior: 5→10 soma 390, 10→15 soma 780, 15→20 soma 1560, 20→25 soma 3120…
  // Dentro da faixa, cada nível ainda pede um pouco mais que o anterior. O custo da linha da criatura (XP_RATE) multiplica tudo.
  const xpBase = level => level < 5 ? 20 + 10 * (level - 1) : 60 * 2 ** (Math.floor(level / 5) - 1) * (1 + 0.15 * (level % 5));
  const xpNeed = (level, id) => 5 * Math.round(xpBase(level) * (XP_RATE[id] || 1) / 5);
  function resolve(base, level) {           // forma atual de uma criatura, dado o nível
    let sp = base;
    while (SPECIES[sp].evolves && level >= SPECIES[sp].evolveAt) sp = SPECIES[sp].evolves;
    return sp;
  }

  // Captura: quanto menos vida o selvagem tem, maior a chance. O nível pesa de dois jeitos (CATCH): um desconto pequeno por
  // nível do selvagem e outro, maior, só pelos níveis que ele tem acima da criatura de quem lança (vs). Sem vs, vale o próprio
  // nível do selvagem (nenhum desconto relativo). Lendários têm curva própria, que não olha o nível.
  // status é o multiplicador das condições do selvagem (fxCatchMul): dormindo ou congelado vale o dobro, paralisado 30% a mais,
  // sempre dentro do teto. A mira e o servidor fazem a mesma chamada.
  const CATCH = { base: 0.15, hp: 0.75, perLevel: 0.005, perLevelAbove: 0.02, min: 0.05, max: 0.95 };
  const catchChance = (hp, maxHp, level, legend, vs = level, status = 1) => legend
    ? Math.min(0.3, Math.max(0.02, 0.32 * (1 - hp / maxHp) - 0.02) * status)
    : Math.min(CATCH.max, Math.max(CATCH.min, CATCH.base + CATCH.hp * (1 - hp / maxHp) - CATCH.perLevel * (level - 1) - CATCH.perLevelAbove * Math.max(0, level - vs)) * status);
  const ROOT = {};                                   // forma evoluída -> forma básica da mesma linha
  for (const id of Object.keys(SPECIES)) { let sp = id; while (SPECIES[sp].evolves) { sp = SPECIES[sp].evolves; ROOT[sp] = ROOT[id] || id; } }
  const rootOf = sp => ROOT[sp] || sp;
  // Nível mínimo em que uma forma existe (o nível da evolução que leva a ela; 1 para a forma básica).
  const MIN_LV = {}; for (const sp of Object.values(SPECIES)) if (sp.evolves) MIN_LV[sp.evolves] = Math.max(MIN_LV[sp.evolves] || 1, sp.evolveAt);
  const minLevel = sp => MIN_LV[sp] || 1;
  // Elenco base: as arenas em que a linha aparece como selvagem também contam como região de origem (para todas as formas).
  for (const id of Object.keys(SPECIES)) for (let b = 0; b < BATTLE; b++) if (ARENAS[b].pool.includes(rootOf(id)) && !SPECIES[id].homes.includes(b)) SPECIES[id].homes.push(b);

  // ---------- formas raras (shiny) ----------
  // Uma chance pequena no nascimento, um visual próprio e uma marca permanente no Bestiário: é o "só mais um encontro" de um jogo de
  // coleção. Lendário rola a cada aparição, com oito vezes mais chance. Quem sorteia é o servidor (shinyRoll); ao navegador só chega o
  // resultado: sh: 1 na mensagem do selvagem e sh: true no registro da criatura. Conta antiga não tem o campo: ausente é a forma comum.
  //   coins  prêmio de consolação de quem fica com a sua criatura em vez de trocar por uma rara repetida de nível menor (ver stays)
  //   wait   quanto o servidor espera a resposta da carta da repetida, em ms
  const SHINY = { wild: 1 / 512, legend: 1 / 64, coins: 250, wait: 15000 };
  const shinyRoll = (legend, r = Math.random) => r() < (legend ? SHINY.legend : SHINY.wild);
  // O que uma criatura carrega ao trocar de dono (captura, mercado, negociação, gravação): nível, experiência, treino de batalha, a
  // forma rara e as joias. Todo lugar que move uma criatura do acervo monta o registro por aqui, para nenhum campo ficar para trás.
  const carried = m => { const o = { level: m.level | 0 || 1, xp: m.xp | 0, bx: m.bx | 0 }, g = cleanGems(m.gems); if (g.some(Boolean)) o.gems = g; if (m.sh) o.sh = true; return o; };
  // Repetida no acervo, que guarda uma criatura por forma: entre duas comuns ou duas raras fica a de nível maior (empate: a que já estava);
  // a forma rara nunca sai por uma comum, nem por uma de nível maior. Devolve o registro que fica.
  function stays(have, next) {
    if (!have) return next;
    if (!!have.sh !== !!next.sh) return have.sh ? have : next;
    return next.level > have.level ? next : have;
  }

  // ---------- itens: o que um selvagem derrotado deixa cair, além das moedas ----------
  // Há itens universais (caem de qualquer selvagem) e, para cada tipo, um material bruto (comum) e uma gema (rara).
  // Tudo vai para o Baú da conta. shape é o desenho do ícone; os universais trazem a própria cor, os de tipo usam a cor do tipo.
  const RARITIES = { common: 'Comum', uncommon: 'Incomum', rare: 'Raro', epic: 'Épico' };
  const ITEMS = {
    'pedra-bruta':       { name: 'Pedra Bruta',          shape: 'stone',   rar: 'common',   val: 4,    col: 0x8c8f86, bonus: { def: 0.02 } },
    'fragmento-cristal': { name: 'Fragmento de Cristal', shape: 'crystal', rar: 'uncommon', val: 12,   col: 0xa9c7d8, bonus: { atk: 0.03 } },
    'pepita-ouro':       { name: 'Pepita de Ouro',       shape: 'nugget',  rar: 'rare',     val: 45,   col: 0xe8b93a, bonus: { hp: 0.06 } },
    'gema-prismatica':   { name: 'Gema Prismática',      shape: 'gem',     rar: 'epic',     val: 400,  col: 0xd77bff, bonus: { atk: 0.06, def: 0.06, hp: 0.06 } },
    'nucleo-lendario':   { name: 'Núcleo Lendário',      shape: 'core',    rar: 'epic',     val: 2000, col: 0xffc94d, bonus: { atk: 0.1, def: 0.1, hp: 0.1 } },
  };
  // val é o valor do item em moedas: quanto mais vale, mais raro de cair (ver lootRoll).
  // tipo -> [material bruto, gema, pedra lapidada], cada um como [id, nome, desenho]
  const TYPE_DROPS = {
    'Fogo':     [['pedra-fogo', 'Pedra do Fogo', 'stone'],              ['gema-lava', 'Gema de Lava'], ['rubi-ardente', 'Rubi Ardente']],
    'Gelo':     [['cristal-gelo', 'Cristal de Gelo', 'crystal'],        ['gema-glacial', 'Gema Glacial'], ['safira-geada', 'Safira de Geada']],
    'Elétrico': [['cristal-eletrico', 'Cristal Elétrico', 'crystal'],   ['gema-trovao', 'Gema do Trovão'], ['topazio-faiscante', 'Topázio Faiscante']],
    'Água':     [['pedra-mare', 'Pedra da Maré', 'stone'],              ['gema-abissal', 'Gema Abissal'], ['perola-profundezas', 'Pérola das Profundezas']],
    'Planta':   [['ambar-bruto', 'Âmbar Bruto', 'nugget'],              ['gema-seiva', 'Gema de Seiva'], ['esmeralda-viva', 'Esmeralda Viva']],
    'Terra':    [['geodo-terroso', 'Geodo Terroso', 'stone'],           ['gema-terra', 'Gema da Terra'], ['jaspe-ancestral', 'Jaspe Ancestral']],
    'Voador':   [['cristal-vento', 'Cristal do Vento', 'crystal'],      ['gema-ceu', 'Gema do Céu'], ['opala-celeste', 'Opala Celeste']],
    'Veneno':   [['cristal-toxico', 'Cristal Tóxico', 'crystal'],       ['gema-peconha', 'Gema Peçonhenta'], ['ametista-corrosiva', 'Ametista Corrosiva']],
    'Fantasma': [['fragmento-espectral', 'Fragmento Espectral', 'crystal'], ['gema-alma', 'Gema da Alma'], ['pedra-da-lua', 'Pedra-da-Lua Pálida']],
    'Sombra':   [['pedra-sombria', 'Pedra Sombria', 'stone'],           ['gema-eclipse', 'Gema do Eclipse'], ['onix-noturno', 'Ônix Noturno']],
    'Psíquico': [['cristal-mental', 'Cristal Mental', 'crystal'],       ['gema-mente', 'Gema da Mente'], ['alexandrita-vidente', 'Alexandrita Vidente']],
    'Neutro':   [['quartzo-bruto', 'Quartzo Bruto', 'stone'],           ['gema-pura', 'Gema Pura'], ['cristal-de-rocha', 'Cristal de Rocha']],
    'Inseto':   [['casulo-petrificado', 'Casulo Petrificado', 'nugget'], ['gema-enxame', 'Gema do Enxame'], ['jade-crisalida', 'Jade de Crisálida']],
    'Luta':     [['pedra-vigor', 'Pedra do Vigor', 'stone'],            ['gema-bravura', 'Gema da Bravura'], ['granada-rubra', 'Granada Rubra']],
    'Metal':    [['minerio-ferro', 'Minério de Ferro', 'stone'],        ['gema-aco', 'Gema de Aço'], ['hematita-polida', 'Hematita Polida']],
    'Dragão':   [['escama-fossil', 'Escama Fossilizada', 'nugget'],     ['gema-draconica', 'Gema Dracônica'], ['olho-de-dragao', 'Olho de Dragão']],
    'Fada':     [['cristal-encantado', 'Cristal Encantado', 'crystal'], ['gema-lunar', 'Gema Lunar'], ['turmalina-encantada', 'Turmalina Encantada']],
  };
  // Joias: todo item do Baú pode ser encaixado numa criatura e, enquanto estiver nela, aumenta um atributo (bonus, em fração).
  // As de tipo só servem a criaturas daquele tipo e rendem mais: o material bruto dá +5% no atributo do tipo; a pedra lapidada,
  // +8% num segundo atributo; a gema, +12% no atributo do tipo e +4% nos outros dois. As universais servem a qualquer criatura e rendem menos pelo mesmo valor.
  const STATS = { atk: 'ataque', def: 'defesa', hp: 'vida' };
  const TYPE_STAT = { 'Fogo': 'atk', 'Gelo': 'def', 'Elétrico': 'atk', 'Água': 'hp', 'Planta': 'hp', 'Terra': 'def', 'Voador': 'atk', 'Veneno': 'atk', 'Fantasma': 'atk',
                      'Sombra': 'atk', 'Psíquico': 'atk', 'Neutro': 'hp', 'Inseto': 'hp', 'Luta': 'atk', 'Metal': 'def', 'Dragão': 'atk', 'Fada': 'def' };
  const TYPE_ITEMS = {};                             // tipo -> [id do material bruto, id da gema, id da pedra lapidada]
  const STAT_2 = { atk: 'hp', def: 'atk', hp: 'def' };   // a pedra lapidada reforça um segundo atributo, diferente do atributo do tipo
  for (const [type, [raw, gem, cut]] of Object.entries(TYPE_DROPS)) {
    ITEMS[raw[0]] = { name: raw[1], shape: raw[2], rar: 'common', val: 8, type, bonus: { [TYPE_STAT[type]]: 0.05 } };
    ITEMS[gem[0]] = { name: gem[1], shape: 'gem', rar: 'rare', val: 150, type, bonus: { atk: 0.04, def: 0.04, hp: 0.04, [TYPE_STAT[type]]: 0.12 } };
    ITEMS[cut[0]] = { name: cut[1], shape: 'cut', rar: 'uncommon', val: 40, type, bonus: { [STAT_2[TYPE_STAT[type]]]: 0.08 } };
    TYPE_ITEMS[type] = [raw[0], gem[0], cut[0]];
  }
  // As joias em uso são de cada criatura (ficam em mons[id].gems), não da conta: trocar de criatura troca as joias.
  // Elas se encaixam num octógono de 8 lugares, e cada joia tem o seu: os cinco universais têm lugar próprio, e as três joias
  // do tipo da criatura (material bruto, pedra lapidada e gema) têm os delas. Criatura de dois tipos escolhe de qual tipo põe cada uma.
  // Com os 8 lugares acesos o octógono fica completo e dá mais GEM_SET em todos os atributos.
  // Se a criatura evoluir e perder o tipo de uma joia, a joia fica no lugar sem efeito.
  const GEM_PLACES = ['pedra-bruta', 'fragmento-cristal', 'pepita-ouro', 'gema-prismatica', 'nucleo-lendario', 'raw', 'gem', 'cut'];
  const GEM_PLACE_NAMES = { raw: 'Material bruto do tipo da criatura', gem: 'Gema do tipo da criatura', cut: 'Pedra lapidada do tipo da criatura' };
  const GEM_SLOTS = GEM_PLACES.length, GEM_SET = 0.05;
  // ---------- poções: recuperam vida (vermelha) ou energia (azul) ----------
  // Uma poção é contada em cliques: cada clique gasta 1 e recupera POTIONS[id].pct da barra. Ficam no Baú como qualquer item
  // (a quantidade é o número de cliques) e são usadas pelos slots 5 a 8 da barra (BAR_SLOTS), para onde são arrastadas.
  // Os totens vendem potes grandes (SHOP); os selvagens deixam cair potes pequenos da poção simples (POT_DROP).
  // `shape` é o frasco do ícone, e a largura cresce com a força: 'vial' (tubo de ensaio), 'bottle' (garrafa de azeite) e 'jar' (jarro grande).
  const POTIONS = {
    'pocao-vida':            { name: 'Poção de Vida', shape: 'vial', stat: 'hp', pct: 0.25, rar: 'common', val: 1, col: 0xe0483e },
    'pocao-vida-maior':      { name: 'Poção de Vida Maior', shape: 'bottle', stat: 'hp', pct: 0.5, rar: 'uncommon', val: 2, col: 0xe0483e },
    'pocao-vida-suprema':    { name: 'Poção de Vida Suprema', shape: 'jar', stat: 'hp', pct: 1, rar: 'rare', val: 4, col: 0xe0483e },
    'pocao-energia':         { name: 'Poção de Energia', shape: 'vial', stat: 'energy', pct: 0.25, rar: 'common', val: 1, col: 0x3f8fe8 },
    'pocao-energia-maior':   { name: 'Poção de Energia Maior', shape: 'bottle', stat: 'energy', pct: 0.5, rar: 'uncommon', val: 2, col: 0x3f8fe8 },
    'pocao-energia-suprema': { name: 'Poção de Energia Suprema', shape: 'jar', stat: 'energy', pct: 1, rar: 'rare', val: 4, col: 0x3f8fe8 },
    // Poções temporárias: não enchem barra nenhuma. O primeiro clique gasta 1 e liga o efeito por `mins` minutos de jogo; daí em diante o clique
    // só desliga e religa (buffClick): desligada, o tempo para de correr e fica guardado. Não precisam estar num slot da barra:
    // ligam-se com um clique no próprio Baú, e a tela mostra um ícone de cada efeito ligado.
    // Cada uma vem em três tamanhos (BUFF_SIZES), que só mudam o tempo ligado: pequena 30 min, média 1 h e grande 2 h. O frasco acompanha o tamanho.
    // `from` é o tipo dos selvagens que deixam cair a pequena (BUFF_DROP); os totens vendem os três tamanhos, bem mais caro que as outras.
  };
  // [sufixo do id, palavra do nome, frasco, minutos, multiplicador do valor]. A pequena fica com o id sem sufixo (é a que já existia).
  const BUFF_SIZES = [['', 'Pequena', 'vial', 30, 1], ['-media', 'Média', 'bottle', 60, 2], ['-grande', 'Grande', 'jar', 120, 4]];
  // [id, nome, efeito, tipo de quem deixa cair, cor]. Trovão: +50% de força · Ventos: +50% de velocidade · Escudo Forte: +50% de defesa.
  const BUFF_POTS = [['pocao-trovao', 'Poção do Trovão', 'atk', 'Elétrico', 0xf5c518], ['pocao-ventos', 'Poção dos Ventos', 'speed', 'Voador', 0x9be8d8], ['pocao-escudo', 'Poção Escudo Forte', 'def', 'Metal', 0xc3cede]];
  for (const [id, name, buff, from, col] of BUFF_POTS) BUFF_SIZES.forEach(([suf, word, shape, mins, k], i) => {
    POTIONS[id + suf] = { name: name + ' ' + word, shape, stat: 'buff', buff, pct: 0.5, mins, from, drop: !i, rar: 'epic', val: 300 * k, col };
  });
  // TEMPORÁRIO — Poção de Teste: +100% de velocidade por 2 h, para percorrer os mapas. Não cai de selvagem nem é vendida em totem:
  // o servidor só a entrega quando sobe com FERALIS_TEST=1 (máquina de desenvolvimento). Remover antes de publicar.
  const TEST_POT = 'pocao-teste';
  const BUFF_KEYS = BUFF_POTS.map(b => b[2]);          // os efeitos temporários que existem: atk, speed, def
  for (const [id, p] of Object.entries(POTIONS)) ITEMS[id] = { name: p.name, shape: p.shape, rar: p.rar, val: p.val, col: p.col, bonus: {}, pot: { stat: p.stat, pct: p.pct, buff: p.buff, mins: p.mins, from: p.from, drop: p.drop } };
  ITEMS[TEST_POT] = { name: 'Poção de Teste', shape: 'jar', rar: 'epic', val: 0, col: 0xffd76a, bonus: {}, pot: { stat: 'buff', pct: 1, buff: 'speed', mins: 120, from: 'Voador', drop: false } };      // fora de POTIONS: não entra em loja nem em queda
  // ---------- cristal de captura: o item que se lança para capturar um selvagem ----------
  // Cada arremesso gasta 1 (acerte ou não). Fica no Baú como qualquer item: os totens vendem em pacotes (SHOP), os selvagens deixam cair
  // alguns (CAP_DROP) e pode ser negociado com outro jogador ou anunciado no mercado. Conta nova (e conta de antes de o item existir) ganha CAP_START.
  const CAP_ITEM = 'cristal-captura', CAP_START = 10;
  ITEMS[CAP_ITEM] = { name: 'Cristal de Captura', shape: 'capture', rar: 'common', val: 10, col: 0x2ad4c0, bonus: {}, cap: true };
  // Bancada de Vendas: com ela o jogador monta a sua lojinha no Mundo Aberto (o servidor cuida da loja). Não é joia nem se refina.
  ITEMS['bancada-vendas'] = { name: 'Bancada de Vendas', shape: 'stall', rar: 'rare', val: 500, col: 0xc8823c, bonus: {}, tool: true };
  const CAP_DROP = { chance: lv => lv <= 15 ? 0.30 : lv <= 20 ? 0.20 : 0.12, sizes: [[1, 60], [2, 30], [3, 10]] };
  function crystalRoll(level, r = Math.random) {
    if (r() >= CAP_DROP.chance(level)) return [];
    let k = r() * CAP_DROP.sizes.reduce((a, s) => a + s[1], 0);
    for (const [n, w] of CAP_DROP.sizes) if ((k -= w) < 0) return [[CAP_ITEM, n]];
    return [[CAP_ITEM, 1]];
  }
  // O que os totens vendem: [item, quantidade (cliques do pote ou cristais do pacote), preço em moedas]. O pote maior traz a poção mais forte.
  // O cristal de captura tem preço por unidade (CAP_PRICE): barato no totem de um dos tipos da criatura em campo, mais caro nos outros.
  // O preço na tabela é o dos outros totens; quem cobra é sempre shopCost.
  const SHOP = [['pocao-vida', 100, 150], ['pocao-vida-maior', 200, 500], ['pocao-vida-suprema', 600, 2500],
                ['pocao-energia', 100, 150], ['pocao-energia-maior', 200, 500], ['pocao-energia-suprema', 600, 2500],
                ...BUFF_POTS.flatMap(([id]) => [[id, 1, 1500], [id + '-media', 1, 2800], [id + '-grande', 1, 5000]]),
                [CAP_ITEM, 100, 600], [CAP_ITEM, 200, 1200], [CAP_ITEM, 400, 2400]];
  const CAP_PRICE = { own: 1, other: 6 };
  const ownTotem = (totemType, spId) => { const sp = SPECIES[spId]; return !!sp && (sp.types || [sp.type]).includes(totemType); };
  // Preço de uma oferta da loja no totem de um tipo, para quem está com a criatura spId em campo.
  const shopCost = (offer, totemType, spId) => ITEMS[offer[0]].cap ? offer[1] * (ownTotem(totemType, spId) ? CAP_PRICE.own : CAP_PRICE.other) : offer[2];
  // Potes pequenos que os selvagens deixam cair (da poção simples, vida ou energia): a chance depende do nível de quem derrotou.
  // É generosa até o nível 15 (no começo todos precisam de ajuda), cai um pouco até o 20 e depois fica menor, e assim se mantém.
  const POT_DROP = { chance: lv => lv <= 15 ? 0.35 : lv <= 20 ? 0.22 : 0.12, sizes: [[6, 60], [10, 30], [18, 10]] };
  const POT_START = POT_DROP.sizes[0][0];              // toda conta começa com um pote pequeno de Poção de Vida e outro de Poção de Energia (cliques de cada)
  const BAR_SLOTS = 4, POT_COOLDOWN = 800;             // slots de uso na barra (teclas 5 a 8) · intervalo mínimo entre dois cliques de poção (ms)
  // Poções temporárias: a pequena cai de selvagens do tipo certo (Trovão: Elétrico · Ventos: Voador · Escudo Forte: Metal). É raro; lendários sempre deixam 2.
  // Um clique numa poção temporária, dado o tempo ligado que resta (left) e o tempo guardado em pausa (off), em ms:
  // ligada -> pausa (guarda o que resta); em pausa -> religa; sem tempo nenhum -> gasta 1 e liga por addMs.
  const buffClick = (left, off, addMs) => left > 0 ? { left: 0, off: left, spend: false, tog: 'off' } : off > 0 ? { left: off, off: 0, spend: false, tog: 'on' } : { left: addMs, off: 0, spend: true, tog: 'new' };
  const BUFF_MAX = 120 * 60e3, BUFF_DROP = 0.06;      // tempo máximo acumulado de um efeito (ms) · chance por abate
  function buffRoll(spId, legend, r = Math.random) {
    const sp = SPECIES[spId], types = sp ? sp.types || [sp.type] : [], out = [];
    for (const [id, p] of Object.entries(POTIONS)) if (p.buff && p.drop && types.includes(p.from) && (legend || r() < BUFF_DROP)) out.push([id, legend ? 2 : 1]);
    return out;
  }
  function potionRoll(level, r = Math.random) {
    if (r() >= POT_DROP.chance(level)) return [];
    const id = r() < 0.5 ? 'pocao-vida' : 'pocao-energia';
    let k = r() * POT_DROP.sizes.reduce((a, s) => a + s[1], 0);
    for (const [n, w] of POT_DROP.sizes) if ((k -= w) < 0) return [[id, n]];
    return [[id, POT_DROP.sizes[0][0]]];
  }

  // Nível da joia: cai do selvagem no nível 0 a 3 e pode ser refinada num totem até o 9. Cada nível soma LV_BONUS ao efeito dela.
  // No Baú e nos lugares do octógono a joia é guardada por uma chave: o id do item (nível 0) ou "id+nível" (pedra-fogo+3).
  const GEM_MAX_LV = 9, LV_BONUS = 0.10;
  const refineCost = lv => 200 + 100 * lv;      // moedas que o totem cobra para tentar levar a joia do nível lv ao seguinte: 200, 300, 400… 1000
  const keyOf = (id, lv) => lv > 0 ? id + '+' + lv : id;
  function parseKey(key) {
    if (typeof key !== 'string') return null;
    const i = key.indexOf('+'), id = i < 0 ? key : key.slice(0, i), lv = i < 0 ? 0 : Number(key.slice(i + 1));
    return Object.hasOwn(ITEMS, id) && Number.isInteger(lv) && lv >= 0 && lv <= GEM_MAX_LV && (!lv || !(ITEMS[id].pot || ITEMS[id].cap || ITEMS[id].tool)) && key === keyOf(id, lv) ? { id, lv, it: ITEMS[id] } : null;
  }
  const isItem = key => !!parseKey(key);
  const isPotion = key => { const k = parseKey(key); return !!k && !!k.it.pot; };      // poção: não é joia (não encaixa no octógono nem se refina)
  const itemOf = key => { const k = parseKey(key); return k ? k.it : null; };
  const itemName = key => { const k = parseKey(key); return k ? k.it.name + (k.lv ? ' +' + k.lv : '') : '?'; };
  const itemBonus = key => { const k = parseKey(key), b = {}; if (k) for (const s of Object.keys(k.it.bonus)) b[s] = Math.round(k.it.bonus[s] * (1 + LV_BONUS * k.lv) * 10000) / 10000; return b; };
  const itemVal = key => { const k = parseKey(key); return k ? Math.round(k.it.val * (1 + 0.5 * k.lv)) : 0; };
  const gemKind = key => { const k = parseKey(key); return !k || k.it.pot || k.it.cap || k.it.tool ? null : !k.it.type ? k.id : k.it.shape === 'gem' ? 'gem' : k.it.shape === 'cut' ? 'cut' : 'raw'; };      // universal: o próprio item; de tipo: bruto, gema ou lapidada
  const gemFits = (slot, id) => { const k = gemKind(id), p = GEM_PLACES[slot]; return !!k && p === k; };
  const gemPlace = id => GEM_PLACES.indexOf(gemKind(id));      // o lugar de uma joia no octógono (-1 se não for joia)
  const canUse = (key, spId) => { const it = itemOf(key), sp = SPECIES[spId]; if (it && (it.pot || it.cap || it.tool)) return false; return !!it && !!sp && (!it.type || (sp.types || [sp.type]).includes(it.type)); };
  function cleanGems(g) {
    const out = Array(GEM_SLOTS).fill(null);
    if (!Array.isArray(g)) return out;
    if (g.length === GEM_SLOTS) { for (let i = 0; i < GEM_SLOTS; i++) if (gemFits(i, g[i])) out[i] = g[i]; return out; }
    for (const id of g) { const s = gemPlace(id); if (s >= 0 && !out[s]) out[s] = id; }      // formato antigo (3 slots livres): cada joia vai para o seu lugar
    return out;
  }
  function gemBonus(gems, spId) {
    const b = { atk: 0, def: 0, hp: 0 }, g = cleanGems(gems);
    let lit = 0;
    for (const id of g) if (id && canUse(id, spId)) { lit++; const ib = itemBonus(id); for (const k of Object.keys(b)) b[k] += ib[k] || 0; }
    if (lit === GEM_SLOTS) for (const k of Object.keys(b)) b[k] += GEM_SET;
    for (const k of Object.keys(b)) b[k] = Math.round(b[k] * 1000) / 1000;
    return b;
  }
  const ITEM_MAX = 9999;                             // quanto de cada item cabe no Baú
  // Sorteia o que um selvagem derrotado deixa cair: lista de [chave da joia, quantidade], quase sempre vazia.
  // Ao contrário das moedas, item não cai de todo abate: a chance é de 18% (mais 0,2% por nível do selvagem, até 26%),
  // e cai um só. Qual deles sai por peso, e o peso é menor quanto mais o item vale:
  //   Pedra Bruta 40 · material bruto do tipo 34 · Fragmento de Cristal 16 · pedra lapidada do tipo 8 · Pepita de Ouro 6 ·
  //   gema do tipo 3 (mais 0,1 por nível, até 6) · Gema Prismática 1
  // A joia de tipo vem do tipo do selvagem, e a que serve à criatura do jogador (userTypes) é mais difícil de achar: o peso
  // dela cai a 40%, de modo que o mais comum é achar joias para outras criaturas (ou para vender). Com dois tipos, o selvagem
  // sorteia um deles, com a mesma preferência. Lendário é a exceção: sempre solta o Núcleo Lendário, uma Gema Prismática,
  // a gema de cada tipo seu, uma pedra lapidada e de 2 a 4 materiais brutos.
  const LOOT = { chance: 0.18, perLevel: 0.002, max: 0.26 };
  const LOOT_OWN = 0.4;
  const lootLv = r => { const x = r(); return x < 0.70 ? 0 : x < 0.90 ? 1 : x < 0.98 ? 2 : 3; };      // nível em que a joia cai: 70% 0 · 20% 1 · 8% 2 · 2% 3
  function lootRoll(spId, level, legend, userTypes, r = Math.random) {
    const sp = SPECIES[spId], types = (sp && (sp.types || [sp.type]) || []).filter(t => TYPE_ITEMS[t]);
    const own = t => (userTypes || []).includes(t) ? LOOT_OWN : 1;
    let type = null, k0 = r() * types.reduce((a, t) => a + own(t), 0);
    for (const t of types) { type = t; if ((k0 -= own(t)) < 0) break; }
    const mine = type ? TYPE_ITEMS[type] : null;
    if (legend) {
      const out = { 'nucleo-lendario': 1, 'gema-prismatica': 1 };
      for (const t of types) out[TYPE_ITEMS[t][1]] = 1;
      if (mine) { out[mine[0]] = 2 + Math.floor(r() * 3); out[mine[2]] = 1; }
      return Object.entries(out).map(([id, n]) => [n === 1 ? keyOf(id, lootLv(r)) : id, n]);
    }
    if (r() >= Math.min(LOOT.max, LOOT.chance + LOOT.perLevel * level)) return [];
    const table = [['pedra-bruta', 40], ['fragmento-cristal', 16], ['pepita-ouro', 6], ['gema-prismatica', 1]];
    if (mine) table.push([mine[0], 34 * own(type)], [mine[2], 8 * own(type)], [mine[1], Math.min(6, 3 + 0.1 * level) * own(type)]);
    let k = r() * table.reduce((a, t) => a + t[1], 0);
    for (const [id, w] of table) if ((k -= w) < 0) return [[keyOf(id, lootLv(r)), 1]];
    return [[table[0][0], 1]];
  }

  // ---------- totens: onde as joias são refinadas ----------
  // Só existe um totem de cada tipo no mundo inteiro, e eles ficam longe uns dos outros (TOTEM_APART) e do acampamento: a maioria
  // dos habitats não tem totem, e quem quer refinar precisa viajar. O desenho dos biomas se repete em ladrilhos; cada totem fica
  // num ladrilho diferente, num bioma do seu tipo. Os lugares são sempre os mesmos (cliente e servidor recebem a mesma lista).
  // O totem refina as joias do seu tipo; as universais, qualquer totem refina.
  //   place: 'land' no chão · 'peak' no alto · 'sea' no fundo do mar · 'cave' numa gruta de pedra na superfície · 'sky' numa ilha flutuante
  const TOTEM_RANGE = 9, TOTEM_APART = 450;
  let totemCache = null;
  function TOTEMS() {
    if (totemCache) return totemCache;
    const A = ARENAS[OPEN], wy = A.waterY, out = [], rd = v => Math.round(v * 10) / 10;
    let s = 424243; const r = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const ghost = [];                                   // lugares antigos de totens que mudaram de mapa: seguem afastando os vizinhos, para ninguém sair do lugar
    const far = (x, z) => out.every(t => Math.hypot(t.x - x, t.z - z) >= TOTEM_APART) && ghost.every(t => Math.hypot(t.x - x, t.z - z) >= TOTEM_APART);
    const land = (x, z) => { const h = heightA(OPEN, x, z); return !lastSheet && h > wy + 0.8 ? h : null; };
    const flat = (h, x, z) => -Math.abs(heightA(OPEN, x + 2, z) - h) - Math.abs(heightA(OPEN, x, z + 2) - h), high = h => h;
    // terra firme perto de (cx, cz), no bioma pedido: entre 600 sorteios fica o de maior nota (sem achar, o raio cresce)
    function pickLand(cx, cz, biome, score) {
      for (let R = 190 * GROW; R <= 380 * GROW; R *= 2) {
        let best = null, bs = -1e9;
        for (let k = 0; k < 600; k++) {
          const an = r() * 6.2832, d = Math.sqrt(r()) * R, x = cx + Math.cos(an) * d, z = cz + Math.sin(an) * d, h = land(x, z);
          if (h == null || (biome != null && biomeAt(x, z) !== biome) || !far(x, z)) continue;
          const sc = score(h, x, z); if (sc > bs) { bs = sc; best = { x, z, y: h }; }
        }
        if (best) return best;
      }
      return { x: cx, z: cz, y: Math.max(heightA(OPEN, cx, cz), wy + 0.8) };
    }
    const add = (type, place, where, p) => out.push({ type, place, where, x: rd(p.x), y: rd(p.y), z: rd(p.z) });
    const T = TILE;
    // Cada totem fica num mapa. O totem do tema do mapa fica no centro dele (menos na Campina, cujo centro é a vila); os outros ficam
    // longe, cada um num rumo, a TOTEM_APART ou mais uns dos outros: quem quer refinar precisa viajar, às vezes de mapa.
    const inMap = (M, k, n, score) => { const H = mapHome(M), a = 0.7 + M.id * 1.3 + k * 6.2832 / n, d = 2.4 * T; return pickLand(H.x + Math.cos(a) * d, H.z + Math.sin(a) * d, null, (h, x, z) => mapAt(x, z) === M ? score(h, x, z) : -1e9); };
    const offCone = (h, x, z) => { const v = volcanoNear(x, z); return Math.hypot(x - v[0], z - v[1]) > VOLCANO.r + 12 ? h : -1e9; };
    for (const M of MAPS) if (M.totem) { const H = mapHome(M); add(M.totem, 'land', 'no centro de ' + M.name, { x: H.x, z: H.z, y: heightA(OPEN, H.x, H.z) }); }
    add('Água', 'sea', 'no fundo do mar da Campina Verde, a oeste', { x: -2 * T, z: T, y: heightA(OPEN, -2 * T, T) });
    add('Neutro', 'land', 'numa clareira da Campina Verde, ao norte do acampamento', pickLand(0, -2 * T, 0, flat));
    add('Planta', 'land', 'num bosque da Campina Verde, a oeste', pickLand(-4 * T, 0, 0, flat));
    add('Fada', 'peak', 'no alto de uma colina da Campina Verde, a sudeste', pickLand(4 * T, 2 * T, 0, high));
    add('Inseto', 'cave', 'numa gruta coberta de fungos da Campina Verde, ao sul', pickLand(0, 4 * T, 0, flat));
    add('Elétrico', 'peak', 'no topo de uma serra do Deserto Âmbar, onde caem os raios', inMap(MAPS[1], 0, 3, high));
    { const isle = inMap(MAPS[1], 1, 3, high); add('Voador', 'sky', 'numa ilha flutuante sobre o Deserto Âmbar', { x: isle.x, z: isle.z, y: isle.y + 14 }); }
    add('Terra', 'cave', 'numa gruta de pedra do Deserto Âmbar', inMap(MAPS[1], 2, 3, flat));
    add('Fantasma', 'land', 'entre as árvores mortas do Pântano Sombrio', inMap(MAPS[2], 0, 2, flat));
    add('Sombra', 'cave', 'numa gruta sombria do Pântano Sombrio', inMap(MAPS[2], 1, 2, flat));
    add('Psíquico', 'cave', 'numa gruta de cristal do Pico Gelado', inMap(MAPS[3], 0, 2, flat));
    add('Metal', 'cave', 'numa gruta de forja do Pico Gelado', inMap(MAPS[3], 1, 2, flat));
    add('Dragão', 'peak', 'numa crista de cinzas das Terras de Fogo', inMap(MAPS[4], 0, 1, offCone));
    return totemCache = out;
  }
  // Farol do totem: acende sozinho por BEACON.on e fica apagado de 30 min a 1 h, sem ordem; cada totem tem o seu ritmo.
  // O horário sai só do tipo do totem e do relógio, então todos os jogadores veem o mesmo farol aceso ao mesmo tempo.
  // Como funciona: o tempo de cada totem é cortado em janelas de BEACON.win (com um deslocamento próprio do totem); em cada
  // janela o farol acende num instante sorteado dentro dos primeiros BEACON.jitter. Daí o intervalo apagado varia de 30 a 60 min.
  const BEACON = { on: 10 * 60e3, win: 55 * 60e3, jitter: 15 * 60e3 };
  const hash01 = (str, k) => { let h = 2166136261 ^ k; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return ((h >>> 0) % 100000) / 100000; };
  function beaconOn(type, t) {
    const u = t + hash01(type, 7) * BEACON.win, k = Math.floor(u / BEACON.win);
    for (const w of [k, k - 1]) { const start = w * BEACON.win + hash01(type, w) * BEACON.jitter; if (u >= start && u < start + BEACON.on) return true; }      // a janela anterior ainda pode estar acesa
    return false;
  }
  // O totem ao alcance de quem está em (x, y, z), se houver (a altura conta: o do céu e os das cavernas não servem a quem está no chão).
  const totemNear = (x, y, z) => TOTEMS().find(t => Math.hypot(t.x - x, t.z - z) <= TOTEM_RANGE && Math.abs(t.y - y) <= 8) || null;
  const totemTakes = (t, key) => { const it = itemOf(key); return !!it && !it.pot && !it.tool && (!it.type || it.type === t.type); };

  // A vila é maciça: sob o pátio, os lagos e o Centro de Combate (e numa folga de 4 m em volta) não existe túnel nem se cava.
  const villageSolid = (x, z) => Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.R + 4;
  const F = { villageSolid, poolWall, underBridge, CANAL, canalDist, canalZone, VILLAGE, villageMask, villageH, villageZone, villagePools, SEA, seaDist, inSea, MAP_SPAN, MAPS, mapAt, mapHome, TEST_POT, MAP_LINKS, portalRoute, regionLevel, PORTAL_FAR, PORTAL_TRIP, PORTAL_PACE, PORTALS, PORTAL_R, PORTAL_COST, PORTAL_NEAR, FOREST, forestAt, forestTall, forestTree, FALL, FALLS, fallUV, fallZone, SEABED, seabedAt, seaReef, seaTrench, SEA_LIFE, seaChunk, DAY, dayAt, SINK, sinkOf, buoyancy, SEA_WAVE, seaPhase, seaRough, seaWaveH, TILE, BEACON, beaconOn, POTIONS, CAP_ITEM, CAP_START, CAP_DROP, crystalRoll, SHOP, CAP_PRICE, ownTotem, shopCost, POT_DROP, POT_START, BAR_SLOTS, POT_COOLDOWN, potionRoll, BUFF_MAX, BUFF_DROP, BUFF_KEYS, BUFF_SIZES, buffClick, buffRoll, isPotion, GEM_MAX_LV, LV_BONUS, refineCost, keyOf, parseKey, isItem, itemOf, itemName, itemBonus, itemVal, TOTEMS, TOTEM_RANGE, totemNear, totemTakes, ITEMS, TYPE_ITEMS, RARITIES, ITEM_MAX, LOOT, lootRoll, STATS, GEM_SLOTS, GEM_PLACES, GEM_PLACE_NAMES, GEM_SET, gemKind, gemFits, gemPlace, canUse, cleanGems, gemBonus, WORLD, LIMIT, SPAWN, MAX_LIVES, ARENAS, BATTLE, OPEN, limitOf, biomeW, biomeAt, setArena, waterY, heightA, groundYA, arenaMult, flora, floraChunk, CHUNK, FOOD, FRUIT_TREES, lerp, smooth, height, groundY,
              BASIC, battleBonus, battlePerks, attackOf, defenseOf, damageOf, SPECIES, STARTERS, FIRST, LIBRARY, RECORDS, PENDING, register, HABITATS, RARITY, LAIR, lairOf, LEGENDS, ZONES, RELIEFS, reliefAt, homesOf, heightOfSize, envOf, zoneFit, typeMultSp, fbm, habitatOf, swims, flies, ceilOf, mediumAt, needsAir, airUse, AIR, sheetAt, lastSheet: () => lastSheet, ashBand, VOLCANO, volcanoNear, RIVER, LAKES, CAVE, CAVE_BIOMES, caveFloor, caveHead, caveBiome, caveSpace, caveMouth, MOUTH_CELL, AQ_DEPTH, findWater, SLOTS, MOVES, typeMult, maxHp, xpNeed, resolve, CATCH, catchChance, rootOf, minLevel,
              FX, FX_NOACT, FX_DOTS, FX_IMM, FX_WAKE, FX_KINDS, MOVE_FX, moveFx, moveOf, moveFxOf, moveFxTextOf, kitOf, kitLineOf, fxText, moveFxText, fxMask, fxCanAct, fxSpeedMul, fxCdMul, fxAtkMul, fxDefMul, fxCatchMul, fxUse, fxHit, fxTick, fxClear, SHINY, shinyRoll, carried, stays };
  root.FERALIS = F;
  if (typeof module !== 'undefined' && module.exports) module.exports = F;
})(typeof globalThis !== 'undefined' ? globalThis : this);
