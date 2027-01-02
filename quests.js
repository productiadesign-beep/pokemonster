// ---------- missões ----------
// Cada nível tem uma missão. Quem a passa é uma das Árvores Supremas do Mundo Aberto: a sabedoria deste universo materializada
// em natureza, cada uma num santuário de pedra distante dos outros. A árvore não sai do lugar, então o pedido chega numa
// folha dourada trazida pela brisa (a carta); o jogador aceita ou recusa. A missão é uma fila de
// objetivos (steps) cumpridos em ordem; cumprido o último, o prêmio é entregue na hora: XP e itens do catálogo.
//
// O XP é uma fração da barra do nível em que a criatura está ao terminar (ver pct): 50% a 30% até o nível 8,
// 20% até o 12, 16% até o 20, 12% até o 35 e daí desce aos poucos até o piso de 8%.
//
// O progresso é da conta, não da criatura: p.q = { done: [níveis já feitos], cur: missão em andamento ou null }.
// A missão oferecida é a do nível da criatura em uso, se a conta ainda não a fez. Recusar vale até o jogador entrar de
// novo ou mudar de nível. Tudo é sorteado a partir do nível (com semente fixa), então a missão do nível 14 é a mesma para todos.
//
// Tipos de objetivo:
//   kill  derrotar n selvagens (type: só desse tipo · minLv: nível mínimo do selvagem · fierce: só os agressivos)
//   cap   capturar n selvagens (type, minLv)
//   food  colher n frutas ou cogumelos (com missão de comida, o jogador colhe mesmo de energia cheia)
//   herb  colher n plantas que só existem para quem está na missão, espalhadas em volta de um NPC
//   drop  recolher n amostras, que caem dos selvagens derrotados com chance "chance"
//   go    chegar ao santuário de uma árvore (levar um recado, entregar o que foi colhido, contar o resultado)
module.exports = (S, api) => {
  const { send, players } = api;
  const OPEN = S.OPEN, WY = S.ARENAS[OPEN].waterY;
  const rng = seed => { let s = (seed >>> 0) % 2147483646 + 1; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; };
  const DIRS = ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'];
  const dirName = (dx, dz) => DIRS[Math.round(((Math.atan2(dx, -dz) + 6.2832) % 6.2832) / 0.7854) % 8];
  const distText = d => d < 950 ? Math.max(1, Math.round(d / 10)) * 10 + ' m' : (d / 1000).toFixed(1).replace('.', ',') + ' km';

  // ---------- as Árvores Supremas ----------
  // r = distância do acampamento; lv = nível da região (os selvagens ficam mais fortes com a distância: 1 nível a cada 80 m).
  // Uma árvore só entra nas missões de quem já tem nível para chegar perto dela. Cada uma guarda um saber (job): a força
  // (trainer), a cura (doctor), o vínculo entre criaturas (tamer) e a memória do mundo (scientist). Os lugares são sorteados
  // uma vez, com semente fixa: terra firme e plana (o santuário é largo), fora do mar, da lava e de perto dos totens.
  // Cada mapa tem as suas árvores, que não se repetem: as de "map" vivem naquele mapa, a "mr" metros do centro dele (onde fica o
  // totem), longe do totem, do portal e uma da outra. Quem recebe uma missão delas precisa atravessar o portal.
  const DEFS = [
    { id: 'lia',     name: 'Áurea',         role: 'Árvore Suprema do Despertar', job: 'trainer',   col: 0xe2574c, r: 42,   lv: 1 },
    { id: 'otto',    name: 'Seivalma',      role: 'Árvore Suprema da Cura',      job: 'doctor',    col: 0x3fb4a0, r: 170,  lv: 3 },
    { id: 'nina',    name: 'Laço-Verde',    role: 'Árvore Suprema do Vínculo',   job: 'tamer',     col: 0xc98a3a, r: 300,  lv: 5,  map: 1, mr: 320 },
    { id: 'icaro',   name: 'Mil-Anéis',     role: 'Árvore Suprema da Memória',   job: 'scientist', col: 0x5a7fd6, r: 450,  lv: 7,  map: 2, mr: 320 },
    { id: 'bento',   name: 'Cerne-Firme',   role: 'Árvore Suprema da Força',     job: 'trainer',   col: 0x8a4fc9, r: 650,  lv: 9,  map: 4, mr: 330 },
    { id: 'selene',  name: 'Orvalina',      role: 'Árvore Suprema do Alívio',    job: 'doctor',    col: 0x4fc98f, r: 850,  lv: 12, map: 3, mr: 320 },
    { id: 'zara',    name: 'Espinho-Rubro', role: 'Árvore Suprema das Feras',    job: 'tamer',     col: 0xd6534f, r: 1100, lv: 15, map: 4, mr: 800 },
    { id: 'aurelio', name: 'Raiz-do-Mundo', role: 'Árvore Suprema das Lendas',   job: 'scientist', col: 0xd6b84f, r: 1400, lv: 18, map: 3, mr: 650 },
  ];
  const land = (x, z) => {
    const h = S.heightA(OPEN, x, z);
    return !S.lastSheet() && S.villageMask(x, z) < 1 && h > WY + 0.9 && !S.inSea(x, z) && !S.ARENAS[S.biomeAt(x, z)].lava ? h : null;
  };
  // Lugar de uma árvore noutro mapa: em volta do centro, à distância pedida, o ponto firme mais plano que fique a 180 m ou mais do
  // portal, fora do vulcão e longe das outras árvores.
  function placeInMap(d, out) {
    const M = S.MAPS[d.map], H = S.mapHome(M), r = rng(9931 + d.mr + d.map * 77), totems = S.TOTEMS(), ports = S.PORTALS().filter(P => P.map === d.map), firm = (x, z) => { const h = S.heightA(OPEN, x, z); return !S.lastSheet() && h > WY + 0.9 ? h : null; };
    let best = null, bs = -1e9;
    for (let k = 0; k < 700; k++) {
      const a = r() * 6.2832, q = d.mr + (r() - 0.5) * 60, x = H.x + Math.cos(a) * q, z = H.z + Math.sin(a) * q, h = firm(x, z), v = S.volcanoNear(x, z);
      if (h == null || S.inSea(x, z) || S.mapAt(x, z) !== M || (M.theme === 4 && Math.hypot(x - v[0], z - v[1]) < S.VOLCANO.r + 30) || totems.some(t => Math.hypot(t.x - x, t.z - z) < 150) || ports.some(P => Math.hypot(P.x - x, P.z - z) < 180) || out.some(o => Math.hypot(o.x - x, o.z - z) < 250)) continue;
      let slope = 0, ok = true;
      for (const [ox, oz] of [[9, 0], [-9, 0], [0, 9], [0, -9], [6, 6], [-6, 6], [6, -6], [-6, -6]]) { const h2 = firm(x + ox, z + oz); if (h2 == null) { ok = false; break; } slope += Math.abs(h2 - h); }
      if (ok && -slope > bs) { bs = -slope; best = { x, z, y: h }; }
    }
    return best || { x: H.x + d.mr, z: H.z, y: Math.max(S.heightA(OPEN, H.x + d.mr, H.z), WY + 0.5) };
  }
  function placeNpcs() {
    const r = rng(771177), totems = S.TOTEMS(), out = [], ghost = [];
    DEFS.forEach((d, i) => {
      let best = null, bs = -1e9;
      for (let turn = 0; turn < 14 && !best; turn++) {
        const an = 0.9 + i * 2.39996 + turn * 0.45, cx = S.SPAWN.x + Math.cos(an) * d.r, cz = S.SPAWN.z + Math.sin(an) * d.r, R = Math.min(70, d.r * 0.3);
        for (let k = 0; k < 260; k++) {
          const a = r() * 6.2832, q = Math.sqrt(r()) * R, x = cx + Math.cos(a) * q, z = cz + Math.sin(a) * q, h = land(x, z);
          if (h == null || totems.some(t => Math.hypot(t.x - x, t.z - z) < 70) || out.some(o => Math.hypot(o.x - x, o.z - z) < 110) || ghost.some(o => Math.hypot(o.x - x, o.z - z) < 110)) continue;
          let slope = 0, ok = true;
          for (const [ox, oz] of [[9, 0], [-9, 0], [0, 9], [0, -9], [6, 6], [-6, 6], [6, -6], [-6, -6]]) { const h2 = land(x + ox, z + oz); if (h2 == null) { ok = false; break; } slope += Math.abs(h2 - h); }
          if (ok && -slope > bs) { bs = -slope; best = { x, z, y: h }; }
        }
      }
      if (!best) { const an = 0.9 + i * 2.39996, x = S.SPAWN.x + Math.cos(an) * d.r, z = S.SPAWN.z + Math.sin(an) * d.r; best = { x, z, y: Math.max(S.heightA(OPEN, x, z), WY + 0.5) }; }
      const rd = v => Math.round(v * 10) / 10;
      if (d.map) { ghost.push(best); best = placeInMap(d, out); }      // a conta acima segue igual (e gasta os mesmos sorteios), para as árvores da Campina não saírem do lugar
      out.push({ ...d, x: rd(best.x), y: rd(best.y), z: rd(best.z), biome: S.biomeAt(best.x, best.z) });
    });
    return out;
  }
  const NPCS = placeNpcs(), NPC = Object.fromEntries(NPCS.map(n => [n.id, n]));
  const whereOf = n => { if (n.map) { const M = S.MAPS[n.map], H = S.mapHome(M), dx = n.x - H.x, dz = n.z - H.z; return `em ${M.name}, aonde se chega pelos portais, a cerca de ${distText(Math.hypot(dx, dz))} a ${dirName(dx, dz)} do totem do centro`; } const dx = n.x - S.SPAWN.x, dz = n.z - S.SPAWN.z, d = Math.hypot(dx, dz); return d < 70 ? 'ao lado do acampamento' : `a cerca de ${distText(d)} a ${dirName(dx, dz)} do acampamento, nas terras de ${S.ARENAS[n.biome].name}`; };
  // tipo de selvagem mais comum no bioma de uma árvore (para as caçadas e capturas por tipo)
  const biomeType = (b, k) => {
    const cnt = {};
    for (const id of S.ARENAS[b].pool || []) for (const t of (S.SPECIES[id] && (S.SPECIES[id].types || [S.SPECIES[id].type])) || []) cnt[t] = (cnt[t] || 0) + 1;
    const top = Object.keys(cnt).sort((a, c) => cnt[c] - cnt[a] || (a < c ? -1 : 1)).slice(0, 2);
    return top.length ? top[k % top.length] : null;
  };

  // ---------- prêmio ----------
  const FIRST = [50, 45, 45, 40, 40, 35, 35, 30];      // níveis 1 a 8
  const pct = lv => lv <= 8 ? FIRST[Math.max(1, lv) - 1] : lv <= 12 ? 20 : lv <= 20 ? 16 : lv <= 35 ? 12 : lv <= 45 ? 11 : lv <= 55 ? 10 : lv <= 70 ? 9 : 8;
  const xpOf = (p, lv) => Math.max(5, Math.round(S.xpNeed(p.level, p.base) * pct(lv) / 100));
  const TYPES = Object.keys(S.TYPE_ITEMS);
  function rewardItems(lv) {
    const r = rng(lv * 9176 + 13), [raw, gem, cut] = S.TYPE_ITEMS[TYPES[Math.floor(r() * TYPES.length)]], out = [];
    if (lv <= 8) {
      out.push(['pocao-vida', 12 + 2 * lv], [S.CAP_ITEM, 3 + lv % 3]);
      if (lv === 3) out.push(['bancada-vendas', 1]);       // a Bancada de Vendas (lojinha do jogador) vem na missão do nível 3
      if (lv % 2 === 0) out.push(['pocao-energia', 10 + lv]);
      if (lv % 4 === 0) out.push(['pedra-bruta', 1]);
    } else if (lv <= 12) {
      out.push(['pocao-vida', 30], ['pocao-energia', 20], [S.CAP_ITEM, 5], lv % 2 ? ['fragmento-cristal', 1] : [raw, 1]);
    } else if (lv <= 20) {
      out.push(['pocao-vida-maior', 20], [S.CAP_ITEM, 6], [raw, 1 + lv % 2]);
      if (lv % 4 === 0) out.push([cut, 1]);
      if (lv % 5 === 0) out.push(['pepita-ouro', 1]);
    } else if (lv <= 35) {
      out.push(['pocao-vida-maior', 30], ['pocao-energia-maior', 20], [S.CAP_ITEM, 8], [cut, 1]);
      if (lv % 5 === 0) out.push([gem, 1]); else if (lv % 3 === 0) out.push(['pepita-ouro', 1]);
    } else {
      out.push(['pocao-vida-suprema', 20], ['pocao-energia-suprema', 15], [S.CAP_ITEM, 10], [gem, 1]);
      if (lv % 10 === 0) out.push(['gema-prismatica', 1]);
    }
    return out;
  }

  // ---------- as missões ----------
  const HERBS = ['folhas de erva-prata', 'flores de sino-azul', 'raízes de brasa-mansa', 'brotos de hortelã-da-lua', 'cascas de salgueiro-anão', 'bagas de espinho-doce'];
  const DROPS = ['amostras de pelo', 'escamas soltas', 'lascas de garra', 'tufos de penugem', 'lascas de casco', 'fios de crina'];
  const SICK = ['um filhote com febre alta', 'uma criatura envenenada por um espinho', 'um velho selvagem com a pata ferida', 'uma ninhada inteira com tosse', 'um monstro que não come há três dias', 'uma criatura queimada na beira da lava'];
  const pick = (list, k) => list[((k % list.length) + list.length) % list.length];
  // os oito primeiros níveis são escritos à mão: apresentam o jogo e as primeiras árvores
  const EARLY = {
    1: { npc: 'lia', title: 'Primeiros passos',
         text: 'Uma folha dourada pousa diante de você, e nela há uma voz.\n\n“Bem-vindo, {nome}. Eu sou Áurea, a árvore que vê todos os que despertam neste mundo. Senti os seus passos e os da sua criatura nas minhas raízes, e quero saber do que vocês são capazes. Os selvagens em volta do acampamento são mansos e fracos, bons para um primeiro treino. Derrote dois deles.”',
         thanks: 'A copa de Áurea farfalhou sem vento nenhum, e uma chuva de folhas douradas caiu sobre vocês: “Essa dupla tem futuro.”',
         steps: [{ k: 'kill', n: 2 }] },
    2: { npc: 'lia', title: 'Oferenda da terra',
         text: '“Tudo o que cresce neste mundo volta para a terra, {nome}, e é disso que as minhas raízes vivem.\n\nAs frutas ficam penduradas na beira das árvores e os cogumelos nascem no chão: é só passar por cima para colher. Colha três e traga ao meu santuário, ao lado do acampamento. As criaturas pequenas que dormem entre as minhas raízes também agradecem.”',
         thanks: 'As raízes de Áurea se abriram e receberam a oferenda. Os filhotes que moram ali fizeram festa.',
         steps: [{ k: 'food', n: 3 }, { k: 'go', npc: 'lia', say: 'Leve a oferenda ao santuário de' }] },
    3: { npc: 'lia', to: 'otto', title: 'Um recado pelas raízes',
         text: '“As minhas raízes sentiram um bando de selvagens doentes passar por aqui, {nome}. Seivalma, a árvore da cura, precisa saber disso antes que a doença se espalhe, mas a minha voz não alcança tão longe.\n\nEla vive {onde}. Leve esta folha até o santuário dela. No minimapa, a seta dourada aponta o caminho.”',
         thanks: 'A folha de Áurea se desfez em luz ao tocar o tronco de Seivalma. “Você chegou a tempo”, sussurrou a copa.',
         steps: [{ k: 'go', npc: 'otto', say: 'Leve a folha ao santuário de' }] },
    4: { npc: 'otto', title: 'Remédio de folha',
         text: '“O aviso de Áurea estava certo, {nome}: um filhote ardendo em febre veio se deitar entre as minhas raízes.\n\nA minha seiva cura, mas só misturada à erva-prata, uma planta de brilho claro que cresce em volta do meu santuário. Colha quatro folhas dela e traga para mim o quanto antes.”',
         thanks: 'A seiva de Seivalma desceu pelo tronco e se misturou à erva-prata. A febre baixou, e de manhã o filhote já corria entre as raízes.',
         steps: [{ k: 'herb', n: 4, npc: 'otto', name: HERBS[0], spread: 38 }, { k: 'go', npc: 'otto', say: 'Entregue as folhas a' }] },
    5: { npc: 'lia', title: 'Um novo companheiro',
         text: '“Nenhuma árvore é floresta sozinha, {nome}, e nenhum treinador vai longe com uma criatura só.\n\nEnfraqueça um selvagem, aponte o Cristal de Captura e lance. Quanto menos vida ele tiver, mais fácil ele se entrega. Capture um selvagem, qualquer um, e o seu acervo começa a crescer.”',
         thanks: 'Mais uma criatura no acervo. A voz de Áurea veio na brisa: “Cuide bem dela, e ela cuida de você.”',
         steps: [{ k: 'cap', n: 1 }] },
    6: { npc: 'nina', title: 'A manada arisca',
         text: '“Eu sou Laço-Verde, {nome}, a árvore que ensina criaturas diferentes a viverem juntas. Seivalma me falou de você pelas raízes.\n\nUma manada recém-chegada se abrigou à minha sombra, assustada e com fome, e bicho com fome não confia em ninguém. Colha quatro frutas ou cogumelos pelo caminho e traga ao meu santuário, {onde}.”',
         thanks: 'A manada comeu à sombra de Laço-Verde e, pela primeira vez, dormiu sem medo. “De barriga cheia, todo coração amansa”, disse a copa.',
         steps: [{ k: 'food', n: 4 }, { k: 'go', npc: 'nina', say: 'Leve a comida ao santuário de' }] },
    7: { npc: 'nina', title: 'Os valentões do pasto',
         text: '“Alguns selvagens daqui perderam a calma, {nome}: partem para cima de quem chega perto, sem serem provocados, e espantam a manada que eu abrigo.\n\nNão é maldade, é medo, mas alguém precisa mostrar a eles o limite. Derrote dois desses valentões e depois venha me contar.”',
         thanks: 'O pasto ficou em paz. Laço-Verde deixou cair uma folha vermelha na sua mão: “Você não foge de briga, e não briga à toa.”',
         steps: [{ k: 'kill', n: 2, fierce: true }, { k: 'go', npc: 'nina', say: 'Conte o resultado a' }] },
    8: { npc: 'icaro', title: 'O que os anéis guardam',
         text: '“Saudações, {nome}. Eu sou Mil-Anéis, e cada anel do meu tronco guarda um ano da memória deste mundo.\n\nQuero entender o que deixa os selvagens desta região mais fortes que os do acampamento, e para isso preciso tocá-los. Traga três amostras de pelo: elas ficam para trás quando um selvagem é derrotado, mas nem sempre. O meu santuário fica {onde}.”',
         thanks: 'Mil-Anéis enrolou as amostras numa raiz fina e ficou em silêncio por um bom tempo. Quando falou, foi para agradecer.',
         steps: [{ k: 'drop', n: 3, chance: 0.7, name: DROPS[0] }, { k: 'go', npc: 'icaro', say: 'Entregue as amostras a' }] },
  };
  const eligible = lv => NPCS.filter(n => n.lv <= lv + 1);
  // a árvore daquele saber mais distante que o jogador já alcança (às vezes a penúltima, para variar)
  function giver(lv, job, k) {
    const all = eligible(lv), list = all.filter(n => n.job === job);
    const from = list.length ? list : all;
    return from[from.length - 1 - (from.length > 1 && k % 3 === 0 ? 1 : 0)];      // quase sempre a mais distante
  }
  function build(lv) {
    const E = EARLY[lv];
    if (E) return { lv, ...E, text: E.text.replace('{onde}', whereOf(NPC[E.to || E.npc])) };
    const r = rng(lv * 7919 + 101), k = Math.floor(r() * 1000), kind = (lv - 9) % 8;
    const hard = lv >= 30 ? 1.3 : 1, cnt = (base, per, max) => Math.min(max, Math.round((base + Math.floor(lv / per)) * hard));
    const minLv = d => Math.min(38, Math.max(1, lv - d));
    let q;
    if (kind === 0) {
      const g = giver(lv, 'trainer', k), n = cnt(4, 3, 16);
      q = { npc: g.id, title: 'Raízes fundas',
            text: `“Uma árvore não cresce num dia de sol, {nome}: cresce em mil dias iguais. A força de um treinador é a mesma coisa.\n\nDerrote ${n} selvagens de nível ${minLv(2)} ou mais, sem escolher os fracos, e depois venha me contar. O meu santuário fica ${whereOf(g)}.”`,
            thanks: `${g.name} ouviu o relato sem mover uma folha e, no fim, a copa inteira se inclinou: “É assim que se cresce.”`,
            steps: [{ k: 'kill', n, minLv: minLv(2) }, { k: 'go', npc: g.id, say: 'Conte o resultado a' }] };
    } else if (kind === 1) {
      const g = giver(lv, 'doctor', k), n = cnt(4, 5, 10), herb = pick(HERBS, k), sick = pick(SICK, k >> 3);
      q = { npc: g.id, title: 'Seiva e erva',
            text: `“Veio se abrigar entre as minhas raízes ${sick}, {nome}, e a minha seiva sozinha não basta.\n\nPreciso de ${n} ${herb}. Elas crescem em volta do meu santuário, que fica ${whereOf(g)}, mas estão espalhadas, e os selvagens dali não gostam de visita. Colha e traga para mim.”`,
            thanks: `A seiva de ${g.name} recebeu o que você colheu, e o remédio ficou pronto a tempo. O paciente já está de pé, e as raízes não esquecem quem ajuda.`,
            steps: [{ k: 'herb', n, npc: g.id, name: herb, spread: Math.min(150, 44 + lv * 3) }, { k: 'go', npc: g.id, say: 'Entregue o que colheu a' }] };
    } else if (kind === 2) {
      const a = giver(lv, pick(['trainer', 'doctor', 'tamer', 'scientist'], k), k), others = eligible(lv).filter(n => n !== a);
      const b = others.sort((x, y) => Math.hypot(y.x - a.x, y.z - a.z) - Math.hypot(x.x - a.x, x.z - a.z))[others.length > 2 ? k % 2 : 0];
      q = { npc: a.id, title: 'A folha-mensageira',
            text: `“{nome}, as raízes das Árvores Supremas já se tocaram um dia, mas o mundo cresceu entre nós. Tenho um recado que não pode esperar para ${b.name}, que vive ${whereOf(b)}.\n\nVenha ao meu santuário (${whereOf(a)}), receba uma folha minha e leve até lá. O caminho é longo, e os selvagens no meio dele não são gentis.”`,
            thanks: `A folha se desfez em luz ao tocar o tronco de ${b.name}. O recado chegou antes do problema, e duas árvores voltaram a se ouvir.`,
            steps: [{ k: 'go', npc: a.id, say: 'Receba a folha no santuário de' }, { k: 'go', npc: b.id, say: 'Leve a folha ao santuário de' }] };
    } else if (kind === 3) {
      const g = giver(lv, 'tamer', k), n = cnt(1, 8, 5), type = lv >= 14 ? biomeType(g.biome, k) : null;
      q = { npc: g.id, title: type ? `O chamado do tipo ${type}` : 'Novos laços',
            text: `“Quem só derrota nunca aprende a ouvir, {nome}. Um laço se faz com paciência.\n\nCapture ${n} ${n > 1 ? 'selvagens' : 'selvagem'}${type ? ' do tipo ' + type : ''} de nível ${minLv(4)} ou mais${type ? ` (há muitos deles nas terras de ${S.ARENAS[g.biome].name})` : ''} e traga à minha sombra, para que eu os conheça. O meu santuário fica ${whereOf(g)}.”`,
            thanks: `${g.name} baixou um galho sobre cada criatura capturada, uma por uma: “Mão firme e coração calmo. Elas escolheram bem.”`,
            steps: [{ k: 'cap', n, minLv: minLv(4), type }, { k: 'go', npc: g.id, say: 'Mostre as capturas a' }] };
    } else if (kind === 4) {
      const g = giver(lv, 'scientist', k), n = cnt(3, 4, 12), drop = pick(DROPS, k);
      q = { npc: g.id, title: 'Memória do mundo',
            text: `“Há um trecho da história deste mundo que os meus anéis não guardaram, {nome}, e os selvagens o carregam no corpo.\n\nTraga ${n} ${drop} de selvagens de nível ${minLv(3)} ou mais. Elas ficam para trás quando o selvagem é derrotado, mas nem sempre. O meu santuário fica ${whereOf(g)}.”`,
            thanks: `${g.name} guardou cada amostra num anel novo do tronco. O seu nome ficou gravado ali, junto com o que o mundo acabou de lembrar.`,
            steps: [{ k: 'drop', n, chance: 0.6, minLv: minLv(3), name: drop }, { k: 'go', npc: g.id, say: 'Entregue as amostras a' }] };
    } else if (kind === 5) {
      const g = giver(lv, 'trainer', k + 1), n = cnt(2, 4, 12);
      q = { npc: g.id, title: 'Feras à solta',
            text: `“A terra anda inquieta, {nome}. Os selvagens agressivos, os que partem para cima sem serem provocados, estão atacando quem cruza a região.\n\nDerrote ${n} deles, de nível ${minLv(3)} ou mais, e venha me contar. O meu santuário fica ${whereOf(g)}.”`,
            thanks: `Os caminhos voltaram a ser seguros. ${g.name} fez chover folhas douradas em sua homenagem.`,
            steps: [{ k: 'kill', n, minLv: minLv(3), fierce: true }, { k: 'go', npc: g.id, say: 'Conte o resultado a' }] };
    } else if (kind === 6) {
      const g = giver(lv, pick(['doctor', 'tamer'], k), k), n = cnt(4, 4, 14);
      q = { npc: g.id, title: 'À sombra, em repouso',
            text: `“Há criaturas feridas descansando à minha sombra, {nome}, e nenhuma tem força para procurar comida sozinha.\n\nColha ${n} frutas ou cogumelos e traga ao meu santuário, ${whereOf(g)}.”`,
            thanks: `Todas comeram até cair no sono entre as raízes. ${g.name} diz que não há remédio melhor.`,
            steps: [{ k: 'food', n }, { k: 'go', npc: g.id, say: 'Leve a comida ao santuário de' }] };
    } else {
      const g = giver(lv, pick(['scientist', 'tamer', 'trainer'], k), k), n = cnt(3, 4, 14), type = biomeType(g.biome, k);
      q = { npc: g.id, title: type ? `Equilíbrio: tipo ${type}` : 'Equilíbrio',
            text: `“Quando uma só espécie toma a floresta, a floresta adoece, {nome}. Os selvagens${type ? ' do tipo ' + type : ''} se multiplicaram demais por aqui e estão expulsando os outros.\n\nDerrote ${n} deles, de nível ${minLv(4)} ou mais${type ? `. Há muitos nas terras de ${S.ARENAS[g.biome].name}` : ''}. Depois venha me contar: o meu santuário fica ${whereOf(g)}.”`,
            thanks: `O equilíbrio da região agradece. ${g.name} já sente as outras espécies voltando para perto das raízes.`,
            steps: [{ k: 'kill', n, minLv: minLv(4), type }, { k: 'go', npc: g.id, say: 'Conte o resultado a' }] };
    }
    if (lv >= 22) {                                            // daqui em diante há um trecho a mais: levar uma semente a outra árvore, longe dali
      const last = NPC[q.steps[q.steps.length - 1].npc || q.npc], others = eligible(lv).filter(n => n !== last);
      const far = others.sort((x, y) => Math.hypot(y.x - last.x, y.z - last.z) - Math.hypot(x.x - last.x, x.z - last.z))[k % 3];
      if (far) {
        q.steps.push({ k: 'go', npc: far.id, say: 'Leve a semente ao santuário de' });
        q.text = q.text.replace(/”$/, '') + `\n\nE mais uma coisa: quando terminar comigo, leve uma semente minha a ${far.name}, ${whereOf(far)}.”`;
      }
    }
    return { lv, ...q };
  }
  const cache = {};
  const questOf = lv => cache[lv] || (cache[lv] = build(lv));
  const labelOf = s => {
    const lvl = s.minLv > 1 ? ` de nível ${s.minLv} ou mais` : '', type = s.type ? ` do tipo ${s.type}` : '';
    if (s.k === 'kill') return `Derrote ${s.n} ${s.n > 1 ? 'selvagens' : 'selvagem'}${s.fierce ? (s.n > 1 ? ' agressivos' : ' agressivo') : ''}${type}${lvl}`;
    if (s.k === 'cap') return `Capture ${s.n} ${s.n > 1 ? 'selvagens' : 'selvagem'}${type}${lvl}`;
    if (s.k === 'food') return `Colha ${s.n} frutas ou cogumelos`;
    if (s.k === 'herb') return `Colha ${s.n} ${s.name} em volta do santuário de ${NPC[s.npc].name}`;
    if (s.k === 'drop') return `Recolha ${s.n} ${s.name} de selvagens derrotados${lvl}`;
    return `${s.say} ${NPC[s.npc].name}`;
  };
  // onde nascem as plantas de um objetivo "herb": sempre nos mesmos lugares, em volta do santuário (fora da laje de pedra)
  function herbsOf(lv, i) {
    const q = questOf(lv), s = q.steps[i]; if (!s || s.k !== 'herb') return [];
    if (s.spots) return s.spots;
    const n = NPC[s.npc], r = rng(lv * 3571 + i * 97 + 5), out = [];
    for (let k = 0; k < 900 && out.length < s.n; k++) {
      const a = r() * 6.2832, d = 17 + Math.sqrt(r()) * (s.spread - 17), x = n.x + Math.cos(a) * d, z = n.z + Math.sin(a) * d, h = land(x, z);
      if (h == null || out.some(o => Math.hypot(o[0] - x, o[1] - z) < 7)) continue;
      out.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10, Math.round(h * 10) / 10]);
    }
    while (out.length < s.n) { const a = out.length * 2.4, x = n.x + Math.cos(a) * 15, z = n.z + Math.sin(a) * 15; out.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10, Math.round(Math.max(S.heightA(OPEN, x, z), WY) * 10) / 10]); }
    return s.spots = out;
  }

  // ---------- estado de cada jogador ----------
  function load(old) {
    const q = { done: [], cur: null };
    if (old && Array.isArray(old.done)) q.done = [...new Set(old.done.filter(n => Number.isInteger(n) && n >= 1 && n <= 999))];
    const c = old && old.cur;
    if (c && Number.isInteger(c.lv) && c.lv >= 1 && c.lv <= 999 && !q.done.includes(c.lv)) {
      const steps = questOf(c.lv).steps, step = Number.isInteger(c.step) ? c.step : 0;
      if (step >= 0 && step < steps.length) q.cur = { lv: c.lv, step, n: Math.max(0, Math.min(steps[step].n || 1, c.n | 0)), got: c.got | 0 };
    }
    return q;
  }
  const offerLv = p => !p.q.cur && !p.q.done.includes(p.level) && !p.qNo.has(p.level) ? p.level : 0;
  function pub(p, lv, at) {
    const q = questOf(lv), fill = t => t.replaceAll('{nome}', p.name);
    const g = NPC[q.npc];
    return { lv, npc: q.npc, from: { name: g.name, role: g.role, job: g.job, col: g.col }, title: q.title, text: fill(q.text), thanks: fill(q.thanks), pct: pct(lv), xp: xpOf(p, lv), items: rewardItems(lv),
             steps: q.steps.map((s, i) => ({ k: s.k, n: s.n || 1, label: labelOf(s), npc: s.npc || null, herbs: s.k === 'herb' && i === at ? herbsOf(lv, i) : undefined })) };
  }
  function state(p) {
    const c = p.q.cur, lv = c ? 0 : offerLv(p);
    if (c) return { t: 'quest', st: 'active', q: pub(p, c.lv, c.step), step: c.step, n: c.n, got: c.got };
    if (lv) return { t: 'quest', st: 'offer', q: pub(p, lv, -1) };
    return { t: 'quest', st: 'none' };
  }
  function sync(p, ev) {
    if (!players.has(p.id)) return;
    const m = state(p), js = JSON.stringify(m);
    if (js === p.qLast && !ev) return;
    p.qLast = js;
    send(p.ws, ev ? { ...m, ev } : m);
  }
  function finish(p) {
    const lv = p.q.cur.lv, q = pub(p, lv, -1);
    p.q.cur = null; p.q.done.push(lv);
    send(p.ws, { t: 'qdone', q });
    api.giveXp(p, q.xp);                                       // também grava a conta
    api.giveLoot(p, q.items, null);
    sync(p);
  }
  function advance(p) {
    const c = p.q.cur;
    c.step++; c.n = 0; c.got = 0;
    if (c.step >= questOf(c.lv).steps.length) return finish(p);
    api.persist(p); sync(p, 'step');
  }
  function count(p, s) {
    const c = p.q.cur;
    if (++c.n >= s.n) return advance(p);
    api.persist(p); sync(p, 'prog');
  }
  const stepOf = p => { const c = p.q && p.q.cur; return c ? questOf(c.lv).steps[c.step] : null; };
  const wildFits = (s, w) => w.level >= (s.minLv || 1) && (!s.fierce || w.fierce) && (!s.type || (S.SPECIES[w.sp].types || [S.SPECIES[w.sp].type]).includes(s.type));

  return {
    NPCS: NPCS.map(n => ({ id: n.id, name: n.name, role: n.role, job: n.job, col: n.col, x: n.x, y: n.y, z: n.z })),
    pct, load, sync, questOf,
    save: p => ({ done: p.q.done, cur: p.q.cur || undefined }),
    accept(p, m) {
      const lv = offerLv(p); if (!lv || (m.lv | 0) !== lv) return sync(p);
      p.q.cur = { lv, step: 0, n: 0, got: 0 };
      api.persist(p); sync(p, 'start');
    },
    decline(p) { const lv = offerLv(p); if (lv) { p.qNo.add(lv); sync(p); } },
    abandon(p) { if (!p.q.cur) return; p.qNo.add(p.q.cur.lv); p.q.cur = null; api.persist(p); sync(p, 'drop'); },
    reopen(p) { if (!p.q.cur && p.qNo.delete(p.level)) sync(p); },      // o jogador pediu de volta a carta que tinha recusado
    onKill(p, w) {
      const s = stepOf(p); if (!s || !players.has(p.id)) return;
      if (s.k === 'kill' && wildFits(s, w)) count(p, s);
      else if (s.k === 'drop' && wildFits(s, w) && Math.random() < s.chance) count(p, s);
    },
    onCapture(p, w) { const s = stepOf(p); if (s && s.k === 'cap' && players.has(p.id) && wildFits(s, w)) count(p, s); },
    wantsFood(p) { const s = stepOf(p); return !!s && s.k === 'food'; },
    onFood(p) { const s = stepOf(p); if (s && s.k === 'food') count(p, s); },
    tick(p) {                                                  // 1x por segundo: chegou ao santuário? passou por cima de uma planta?
      const s = stepOf(p); if (!s || p.dead || p.arena !== OPEN) return;
      if (s.k === 'go') { const n = NPC[s.npc]; if (Math.hypot(n.x - p.x, n.z - p.z) <= 12 && Math.abs((p.y || 0) - n.y) <= 14) advance(p); }      // basta pisar na laje (ou pousar na copa)
      else if (s.k === 'herb') {
        const c = p.q.cur, spots = herbsOf(c.lv, c.step);
        for (let i = 0; i < spots.length; i++) if (!(c.got >> i & 1) && Math.hypot(spots[i][0] - p.x, spots[i][1] - p.z) <= 2.6 && Math.abs((p.y || 0) - spots[i][2]) <= 6) { c.got |= 1 << i; return count(p, s); }
      }
    },
  };
};
