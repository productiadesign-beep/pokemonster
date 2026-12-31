# pokemonster

Jogo multiplayer 3D de criaturas: explorar um mundo aberto, capturar, evoluir e batalhar.
Servidor Node (HTTP + WebSocket) com autoridade sobre o jogo; cliente em Three.js.

## Rodar localmente

```
npm install
npm start
```

Abra http://localhost:3000.

## Verificações

O GitHub Actions roda a cada push na `main` e a cada pull request (`.github/workflows/ci.yml`), nas versões 22 e 24 do Node,
e toda segunda-feira para pegar vulnerabilidade nova em dependência sem o código ter mudado. O mesmo roda localmente:

```
npm run check      # sintaxe, ESLint, segredos e testes
npm run coverage   # os testes com o percentual de linhas cobertas e um piso
```

- Sintaxe (`tools/check-syntax.js`): todo `.js` e os scripts inline dos HTML, inclusive os arquivos gerados, que o ESLint não lê.
- Qualidade (ESLint, `eslint.config.mjs`): regra de defeito falha; a dívida que já existe (complexidade, variáveis sem uso) não pode
  crescer além do orçamento em `package.json` (`--max-warnings`). Consertou um aviso, diminua o número.
- Segredos (`tools/check-secrets.js`): o repositório é público; nenhum `.env` além do `.env.example` e nenhum token no código.
- Dependências: `npm audit` falha com vulnerabilidade high ou critical. CodeQL: alertas em Security > Code scanning.

## Configuração

Copie `.env.example` para `.env.local` e preencha (na hospedagem, use as variáveis de ambiente).

- `SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY` (ou `SUPABASE_ANON_KEY`): o jogo passa a exigir conta (`/cadastro.html`). Sem elas, a entrada é só por nome.
- `SUPABASE_SECRET_KEY`: contas e túneis ficam no Postgres (tabelas `players` e `tunnels`). Sem ela, ficam em `data/*.json`.
- Modelos importados: vêm de `assets/imported/` se a pasta existir; senão, do bucket público `models` do Storage.

## Banco e Storage

As tabelas estão em `supabase/migrations/`. Para aplicar num projeto: `npx supabase link --project-ref <ref>` e `npx supabase db push --remote`.
Modelos: `node tools/slim-models.js ../modelos-enxutos` gera cópias enxutas (só as animações que o jogo usa; malha e texturas intactas)
e `node tools/upload-models.js ../modelos-enxutos` envia ao bucket. Alternativa ao Storage: Cloudflare R2, com `tools/upload-models-r2.js` e `ASSETS_BASE`.

## Publicar (Railway)

Serviço Node a partir deste repositório, comando `npm start`. Variáveis: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.
A porta vem de `PORT`, que a Railway define sozinha. No Supabase, coloque o endereço publicado em Authentication → URL Configuration.

## O que não está no repositório

- `assets/imported/` — modelos 3D importados (ficam no Storage).
- `data/` — saves locais.
- `.env.local` — credenciais.
