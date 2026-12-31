# Biblioteca de personagens 3D do Feralis

## Peças

- `library.js` — **dados**: um registro por personagem (id, dex, nome, tipos, atributos, altura, evolução, modelo, origem/licença, `integrated`). O esquema completo está comentado no topo do arquivo.
- `shared.js` — **adaptador**: converte os registros para o formato `SPECIES` que as mecânicas (dano, XP, evolução, captura, arenas) sempre usaram. Só registros com `integrated: true` entram no jogo; os demais ficam em `PENDING`.
- `creature-loader.js` — **renderização**: carrega o GLB/glTF sob demanda, normaliza (altura do registro, pés no chão, centrado), mapeia animações, clona por instância, descarta moldes sem uso e gera o marcador de falha.
- `tools/validate-library.js` — **validação**: confere esquema, existência e integridade de cada modelo, texturas externas, nomes de animação, origem/licença e coerência de `integrated`.

## Adicionar um personagem

1. Coloque o arquivo em `assets/` (subpastas são aceitas, ex.: `assets/meu-bicho/modelo.gltf` com `.bin` e texturas ao lado).
2. Acrescente um registro em `library.js`:

```js
{ id: 'meubicho', dex: 24, name: 'Meu Bicho', types: ['Fogo'], stats: { hp: 50, atk: 11, def: 6 }, height: 1.4,
  model: { file: 'assets/meubicho.glb', rotY: Math.PI, animations: { idle: 'Stand', walk: 'Move', attack: 'Slash' } },
  source: { author: 'Autor', url: 'https://origem-do-arquivo', license: 'CC BY 4.0', licenseUrl: 'https://…' },
  integrated: false },
```

3. Rode `node tools/validate-library.js`. Ele lista malhas, texturas e animações do arquivo e aponta o que estiver errado.
4. Quando passar, mude para `integrated: true`. Para o personagem aparecer como selvagem, inclua o id no `pool` de uma arena em `shared.js`; para ser inicial, use `starter: true`.

Nenhum outro arquivo precisa mudar. `rotY`, `fly` e `animations` são opcionais: sem `animations`, o carregador reconhece nomes comuns (Idle, Walk, Run, Jump, Attack/Bite/Punch, Hit, Death); modelos sem animação funcionam parados.

## Importar em lote (zip, pasta ou arquivo)

```
node tools/import-models.js <origem> --list
node tools/import-models.js <origem> --license "<licença>" --source-url <url> --author "<autor>" --dry-run
node tools/import-models.js <origem> --license "<licença>" --source-url <url> --author "<autor>" --arena 0,2
```

- A origem pode estar desorganizada: o importador procura `.glb`/`.gltf` em qualquer profundidade, ignora o que não é modelo, pula arquivos corrompidos e duplicados (mesmo conteúdo com outro nome), prefere `.glb` quando há `.glb` e `.gltf` do mesmo modelo, e usa o nome da pasta quando o arquivo se chama algo genérico como `scene.glb`.
- Cada modelo vai para `assets/imported/<id>/` e ganha um registro em `library.imported.js` com atributos padrão. Ajuste ali nome, tipo, atributos, altura, `arenas` e `starter`.
- `--filter <texto>` escolhe parte do material, `--limit <n>` muda o máximo por execução (padrão 25), `--remove <id>` desfaz uma importação.
- `--license` e `--source-url` são obrigatórios e ficam gravados em cada registro.
- Depois de importar: `node tools/validate-library.js` e reinicie o servidor.

## Modelos comprimidos

O carregador aceita geometria comprimida com Draco (`KHR_draco_mesh_compression`) e Meshopt (`EXT_meshopt_compression`) e texturas WebP. O validador mostra na coluna "extensões" o que cada arquivo exige e acusa extensões que o carregador não trata. O decodificador Draco é baixado do unpkg na primeira vez que um modelo Draco é carregado.

## Regras de disponibilidade

- `integrated: false` → aparece no Bestiário como "modelo pendente" e não participa do jogo.
- `integrated: true` com arquivo ausente ou inválido → o validador falha. Se ainda assim o carregamento falhar em tempo de execução, o jogo avisa no registro de eventos e mostra um marcador abstrato em arame (nunca outra criatura no lugar).
- `source` é obrigatório. Só registre arquivos que você tem o direito de usar, e anote a licença real do arquivo — a licença de um repositório que hospeda o arquivo não cobre, por si só, os direitos sobre o personagem representado.

## Modelos sem animação ou sem cor

O carregador (`creature-loader.js`) trata os casos mais comuns sozinho e informa o que fez no Bestiário e na prévia de `importar.html`:

- **Sem clipes de animação** (ou sem clipe para alguma ação): a ação é animada por movimento procedural — respiração parado, pulinho ao andar/correr, investida no ataque, tremor ao levar golpe, tombo na derrota. É movimento do corpo inteiro; membros só se mexem se o arquivo trouxer clipes de esqueleto.
- **Clipes com nomes não reconhecidos:** o primeiro clipe vira o "parado". Para mapear os demais, preencha `model.animations` no registro.
- **Material metálico:** o jogo não tem mapa de ambiente, então o metal é desligado (senão a textura sai escura).
- **`KHR_materials_pbrSpecularGlossiness`:** cor e textura difusa são lidas da extensão.
- **Textura fora do arquivo:** liste em `model.textures` — `["assets/x/cor.png"]` aplica a todos os materiais sem textura; `{ "NomeDoMaterial": "assets/x/a.png", "*": "assets/x/b.png" }` escolhe por material.

A linha "N/M materiais com textura" mostra quantos materiais têm imagem depois desses ajustes. Se continuar 0 e o arquivo tiver 0 imagens, a textura não veio no arquivo e precisa ser reexportada junto ou indicada em `model.textures`.

### Esqueleto sem clipes

Se o modelo tem ossos mas nenhum clipe, o carregador reconhece os ossos pelo nome (`leg/thigh/foot`, `arm/shoulder/hand`, `tail`, `wing`, `head/neck`) e os anima: braços em pose T descem para o lado do corpo, pernas alternam ao andar, cauda e asas balançam. Ossos com outros nomes não são reconhecidos e o modelo volta ao movimento de corpo inteiro. `model.procedural: true` força esse modo mesmo quando o arquivo tem clipes.

### Texturas soltas na importação

Quando um modelo não traz imagem de cor embutida, o importador procura imagens (`.png/.jpg/.webp`) na mesma pasta e subpastas, descarta mapas que não são de cor (normal, rugosidade, máscara…) e associa cada material à imagem de nome mais parecido, gravando o resultado em `model.textures`. Em pastas com vários modelos, só entram imagens cujo nome cita o modelo. Reimportar a mesma origem completa os modelos já importados que estavam sem textura, sem duplicá-los.

## Corrigir dados em massa (tamanho, força, tipo, arenas)

Na tela `importar.html`, seção "Biblioteca importada":

- **Ajustar tamanhos pela geometria** — mede cada modelo como ele veio no arquivo (`nativeHeight`) e recalcula `height` mantendo a proporção entre os modelos da mesma origem: o do meio fica com 1,5 m, as diferenças são suavizadas (expoente 0,8) e o resultado fica entre 0,35 e 7 m. Vida, ataque e defesa que ainda estão no padrão passam a acompanhar o porte. Linha de comando: `node tools/import-models.js --auto-size [--scale <metros por unidade>] [--force-stats]`.
- **Baixar planilha / Enviar planilha preenchida** — CSV (abre no Excel) com `id;numero;forma;nome;tipo;tipo_secundario;raridade;zona;habitat;altura;peso_kg;vida;ataque;defesa;ataque_especial;defesa_especial;velocidade;experiencia_base;arenas;inicial;arquivo_de_origem`. As colunas `numero`, `forma` e `arquivo_de_origem` só identificam o modelo; as demais são aplicadas de volta. Com `ataque_especial` preenchido a linha é uma **ficha completa**: vida, ataque e defesa na escala 1–255 e altura real em metros (o jogo converte para a escala das mecânicas em `specOf`, `shared.js`). Planilhas de fora também são aceitas: tipos com outros nomes são convertidos (Normal → Neutro, Terrestre/Pedra → Terra, Sombrio → Sombra, Lutador → Luta, Aço → Metal), a coluna `habitat` pode trazer a zona (Pradaria, Floresta, Montanha, Caverna, Mar, waters-edge, Terreno acidentado, urban, Raro) e `habitat_movimento_original` o modo de locomoção. Na linha de comando, `--keep-names` aplica tudo menos os nomes.

O ajuste automático não sabe o tipo nem o ambiente de cada personagem: isso vem da planilha.

## Habitat (água, terra e ar)

Cada personagem tem um habitat, lido de `habitat` no registro ou, na falta, do tipo (Água = `water`, Terra = `burrow`, Voador = `fly`; os demais = `land`):

| habitat | comportamento |
| --- | --- |
| `land` | terrestre; boia na água |
| `water` | anfíbio: nada, mergulha sem gastar ar e anda em terra |
| `aquatic` | peixe: vive dentro d'água, sobe só até a superfície e nunca sai do lago |
| `burrow` | escavador: vive sob a terra sem gastar ar e sobe à superfície |
| `fly` | voa baixo (até 18 m no Mundo Aberto, 7 m nas arenas) |
| `sky` | voa muito alto (até 80 m no Mundo Aberto, 9 m nas arenas) |

Qualquer criatura pode mergulhar (Q na água), mas fora do seu habitat o ar acaba em cerca de 25 s e depois ela perde vida. Cavar (Q em terra) é só para escavadores (`AIR` em `shared.js`). Selvagens nascem e circulam conforme o habitat; golpes só acertam quem está perto também na vertical (`VREACH` em `server.js`). Os corpos d'água ficam em `pond` (arenas) e `LAKES` (Mundo Aberto) em `shared.js`: posição, raio e profundidade.

## Mundo, zonas e ambiente

O Mundo Aberto usa ruído determinístico (`shared.js`: `fbm`, `biomeW`, `heightA`): as divisas dos biomas são irregulares, as margens dos lagos também, e um mapa de relevo separa **serras** (até ~50 m, com neve no topo), **morros**, **planícies** e **vales com rio**. As arenas de batalha têm raio 92, borda irregular e o seu próprio relevo.

Cada espécie tem **regiões de origem** (`homesOf`): os biomas que favorecem algum dos seus tipos, mais os da sua `zone`, menos os que a enfraquecem. Os selvagens só nascem em regiões de origem, no tipo de lugar da zona (montanha nas alturas, beira d'água na margem…) e não cruzam a divisa do seu bioma.

O **ambiente** (`envOf`) multiplica a capacidade de luta — o dano causado e, invertido, o recebido:

- clima: tipo favorecido na região +20%, enfraquecido −20%;
- origem: dentro de uma região de origem +10%, fora −10%;
- meio: dentro d'água, nadadores +25% e os demais −20%; fora d'água, peixe −40% e anfíbio −10%; sob a terra, escavadores +15% e os demais −15%; voadores em voo +10%;
- relevo: espécies de montanha/caverna +10% nas alturas; as de planície, floresta e água −10% lá em cima.

O valor aparece no topo da tela ("Ambiente: −28% de força (clima hostil, fora da região de origem)"). A velocidade da ficha muda o passo da criatura (0,8× a 1,3×) e a experiência base muda o XP que ela rende.

## Captura

A chance de um cristal segurar um selvagem comum sai de `catchChance` (`shared.js`, constantes em `CATCH`) e fica sempre entre 5% e 95%:

`15% + 75% × (vida que falta) − 0,5% × (nível do selvagem − 1) − 2% × (níveis do selvagem acima da criatura de quem lança)`

- A vida é o que mais pesa: enfraquecer antes de lançar vale em qualquer nível.
- Selvagem do mesmo nível do jogador, ou mais fraco, não sofre o desconto relativo. Dez níveis acima, perde 20 pontos.
- O servidor sorteia com o nível da criatura em campo (`capture`, `server.js`) e a mira mostra a mesma conta, com o motivo quando há desconto ("mais forte que você").
- Lendários e míticos usam a curva própria descrita abaixo, que não olha o nível.

As tabelas de referência estão em `test/catch.test.js` (`npm test`).

**Cristais nos totens.** Todo totem vende pacotes de 100, 200 e 400 cristais (`SHOP`, `shared.js`). O preço é por unidade (`CAP_PRICE`, cobrado por `shopCost`): 1 moeda no totem de um dos tipos da criatura em campo, 6 moedas nos demais.

## Lendários e míticos

Registros com `rarity: 'legendary'` ou `'mythical'` (coluna `raridade` da planilha: Lendário, Mítico ou vazio) ficam fora do jogo comum: não entram nos pools das arenas, não são criaturas iniciais e não nascem como selvagens comuns.

Cada um existe uma vez só, num **covil** fixo (`lairOf`, `shared.js`): entre 900 e 4200 m do acampamento, no alto de uma serra acima da linha de neve ou, para quem vive na água, no fundo de um mar; de preferência numa região de origem e a pelo menos 260 m de qualquer outro covil. O servidor (`tickLegends`) só o faz surgir quando alguém chega a 150 m, com nível 32–40 e 60% a mais de vida, e o retira quando todos se afastam. Derrotado ou capturado, volta depois de 30 minutos. A chance de captura vai de 2% (vida cheia) a 30% no máximo.

## Líquidos por bioma, subterrâneo e pistas dos lendários

**Líquidos (Mundo Aberto).** O que enche lagos e rios depende do bioma dominante (`heightA` / `sheetAt`, `shared.js`): água na Campina e no Pântano; no Pico Gelado ela congela e vira pista de gelo (a criatura desliza; tipo Gelo +15% e não escorrega, os demais −10%); na Cratera de Magma vira lava (queima 8% da vida por segundo quem não é de Fogo; Fogo +15%); no Deserto seca e sobra o leito. Nesses três casos não se mergulha. As arenas de batalha continuam como eram.

**Subterrâneo.** Sob o Mundo Aberto, a ~50 m, há uma camada de cavernas (`caveFloor`, `caveHead`): salões com biomas escondidos — Bosque Fungal, Gruta de Cristal e Forja Subterrânea — ligados por galerias de pedra. Chega-se lá por **túneis**:

- bocas de caverna naturais (`caveMouth`): uma rampa por célula de 320 m, marcada por um portal de pedra e por um ponto escuro no minimapa. `Q` em cima da boca desce; `Espaço` na boca sai;
- túneis cavados por escavadores (`Q`, depois `Q`/`Espaço` descem e sobem e as teclas de direção avançam). Cada trecho vira um nó em `data/tunnels.json` e fica para sempre; qualquer criatura pode usar um túnel já aberto, mas só escavadores cavam.

Sob a terra a câmera passa para dentro do túnel ou do salão. O ar dura ~1 min nos túneis e ~2 min nas galerias de pedra; nos biomas escondidos respira-se normalmente; escavadores não gastam ar. Quem desce encontra selvagens próprios de cada bioma subterrâneo, mais fortes que os da superfície (`placeCaveWild`, `server.js`).

**Pistas dos lendários.** Ao entrar numa região nova (células de 400 m) o jogador recebe um rumor com o tipo, o lugar (serra ou mar), a direção e a distância do covil mais próximo. De cada covil sai um rastro de oito pares de pegadas douradas, de 85 em 85 m na direção do acampamento; os dedos apontam para o covil.

## Rios, bacias e vulcão

**Água retida na bacia.** O nível da água é fixo (não sobe nem desce) e as ondas são baixas (~10 cm). O terreno nunca passa rente ao nível d'água: toda margem tem um barranco de 30 cm para cima ou para baixo (`heightA`, última linha), então lago, rio e mar ficam sempre cheios e dentro da própria bacia. Vale para o Mundo Aberto e para as arenas.

**Rio principal e braços.** `RIVER` em `shared.js`. O rio principal segue uma curva de nível de um ruído largo (fundo ~5 m, vale largo ou desfiladeiro nas serras) e os braços seguem outra, mais estreita e rasa. Os dois cruzam todos os biomas e mudam com eles:

| Bioma | Rio principal | Braços | Lagos |
|---|---|---|---|
| Campina, Pântano | água | água | água |
| Deserto | água | leito seco | secos |
| Pico Gelado | congelado | congelados | congelados, exceto os marcados como líquidos em `LAKES` (5º valor = 1) |
| Cratera de Magma | lava | lava | lava |

**Vulcão.** `VOLCANO` (raio, altura, cratera). No centro de cada Cratera de Magma há um cone com um lago de lava na cratera e línguas de lava nas encostas; pisar na lava queima quem não é de Fogo. O cliente mostra a erupção (jorro, fumaça e explosões) a até ~420 m.

**Criaturas.** Na Cratera de Magma (bioma e arena) só vivem espécies com o tipo Fogo; nenhuma aquática. No Pico Gelado os aquáticos ficam nos lagos líquidos e no mar.

**Terra vulcânica.** Na divisa da Cratera de Magma com os outros biomas (`ashBand`) o chão escurece e ganha veios de minério, e todo leito de rio ou lago é aterrado por um dique desse solo: rio de lava e rio de água nunca se tocam nem correm no mesmo canal. Sobre o dique, criaturas de Terra e Metal ganham +10% (solo rico em minerais).
