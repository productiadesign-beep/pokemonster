// Eventos do jogo: o catálogo (EVENTS) e as regras. Para criar um evento, acrescente uma entrada na lista e reinicie o servidor.
// Cada evento vale entre `from` e `until` (datas com fuso; -03:00 é o horário de Brasília) e pode trazer, juntos ou não:
//   gifts: [[item, quantidade], ...]  presente que entra no Baú de quem entrar no jogo durante o evento (uma vez por conta)
//   xp:    0.10                       bônus em todo XP ganho enquanto o evento durar (0.10 = +10%)
//   coins: 0.25                       bônus nas moedas que os selvagens deixam cair
// `art` é a imagem da tela que o jogador vê ao entrar (fica em assets/eventos/); `text` é a frase que vai abaixo dela.
// O `id` nunca deve ser reaproveitado: é por ele que a conta lembra que já recebeu o presente.
const EVENTS = [
  { id: 'ano-novo-2027', name: 'Evento de Ano Novo', from: '2026-12-31T00:00:00-03:00', until: '2027-01-08T23:59:59-03:00',
    art: 'assets/eventos/ano-novo.webp', text: 'Feliz Ano Novo! Entre no jogo até 8 de janeiro e ganhe as três poções grandes, com +10% de XP em tudo.',
    gifts: [['pocao-ventos-grande', 1], ['pocao-trovao-grande', 1], ['pocao-escudo-grande', 1]], xp: 0.10 },
];

module.exports = (S, list = EVENTS) => {
  const seen = new Set();
  const evs = list.map(e => {
    const ev = { coins: 0, xp: 0, text: '', art: '', ...e, gifts: e.gifts || [], from: Date.parse(e.from), until: Date.parse(e.until) };
    if (!ev.id || seen.has(ev.id)) throw new Error(`evento sem id ou com id repetido: ${ev.id}`);
    if (!(ev.from < ev.until)) throw new Error(`evento ${ev.id}: datas inválidas`);
    if (!(ev.xp >= 0 && ev.coins >= 0)) throw new Error(`evento ${ev.id}: bônus inválido`);
    for (const [id, n] of ev.gifts) if (!S.isItem(id) || !(Number.isInteger(n) && n > 0)) throw new Error(`evento ${ev.id}: presente inválido (${id})`);
    seen.add(ev.id);
    return ev;
  });
  const active = (t = Date.now()) => evs.filter(e => t >= e.from && t <= e.until);
  const mult = k => (t = Date.now()) => 1 + active(t).reduce((a, e) => a + e[k], 0);      // bônus de eventos simultâneos se somam
  return {
    list: evs, active, xpMult: mult('xp'), coinMult: mult('coins'),
    // O que veio gravado na conta: { idDoEvento: quando recebeu o presente }.
    load(src) { const o = {}; if (src && typeof src === 'object') for (const [id, t] of Object.entries(src)) if (seen.has(id) && Number.isFinite(t)) o[id] = t; return o; },
    // Presentes ainda não recebidos dos eventos ativos; marca em `done` que a conta recebeu.
    claim(done, t = Date.now()) { const out = []; for (const e of active(t)) if (e.gifts.length && !done[e.id]) { done[e.id] = t; out.push({ id: e.id, gifts: e.gifts }); } return out; },
    // O que o navegador precisa para mostrar a tela dos eventos ativos.
    pub(t = Date.now()) { return active(t).map(e => ({ id: e.id, name: e.name, text: e.text, art: e.art, until: e.until, xp: e.xp, coins: e.coins, gifts: e.gifts })); },
  };
};
