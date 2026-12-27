# pokemonster

Jogo multiplayer 3D de criaturas: explorar um mundo aberto, capturar, evoluir e batalhar.
Servidor Node (HTTP + WebSocket) com autoridade sobre o jogo; cliente em Three.js.

## Rodar localmente

```
npm install
npm start
```

Abra http://localhost:3000.

## Configuração

Copie `.env.example` para `.env.local` e preencha. Com `SUPABASE_URL` e `SUPABASE_ANON_KEY`
o jogo passa a exigir conta (página `/cadastro.html`); sem elas, a entrada é só por nome.

## O que não está no repositório

- `assets/imported/` — modelos 3D importados (ficam em armazenamento externo).
- `data/` — saves dos jogadores e túneis.
- `.env.local` — credenciais.
