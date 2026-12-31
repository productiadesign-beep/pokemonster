// Regras de qualidade do código. Duas classes:
//   erro  — o projeto está em zero hoje e a regra aponta defeito, não estilo: qualquer ocorrência falha (npm run lint).
//   aviso — dívida que já existe (complexidade, variáveis sem uso...): não falha sozinha, mas o npm run lint limita o
//           total (orçamento em package.json). Para zerar uma, conserte o código e tire o nome da lista DIVIDA.
// Os arquivos gerados (library.imported.js, evolutions.js, assets/) ficam de fora: só o npm run check:syntax passa por eles.
import js from '@eslint/js';
import globals from 'globals';

const DIVIDA = ['complexity', 'no-empty', 'no-unused-vars', 'no-useless-assignment', 'no-useless-escape'];
const nivel = rule => (DIVIDA.includes(rule) ? 'warn' : 'error');

export default [
  { ignores: ['node_modules/', '.claude/', 'library.imported.js', 'evolutions.js', 'assets/'] },
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
    rules: {
      ...Object.fromEntries(Object.keys(js.configs.recommended.rules).map(rule => [rule, nivel(rule)])),
      // Sem código dinâmico e sem comparação frouxa (== null continua valendo: é o jeito curto de "null ou undefined").
      'no-eval': nivel('no-eval'), 'no-implied-eval': nivel('no-implied-eval'), 'no-new-func': nivel('no-new-func'), 'no-script-url': nivel('no-script-url'),
      eqeqeq: [nivel('eqeqeq'), 'always', { null: 'ignore' }],
      'no-throw-literal': nivel('no-throw-literal'),
      // Até 7 parâmetros posicionais: mais que isso esconde a ordem dentro de quem chama (connascência de posição).
      'max-params': [nivel('max-params'), 7],
      // Complexidade ciclomática: quantos caminhos uma função tem. Acima de 30 ela já esconde o que faz de quem lê.
      complexity: [nivel('complexity'), 30],
    },
  },
  { files: ['*.mjs'], languageOptions: { sourceType: 'module' } },
  { files: ['creature-loader.js'], languageOptions: { sourceType: 'module', globals: { ...globals.browser } } },
  // Carregados pelo navegador e pelo servidor (require): as duas linguagens de globais valem.
  { files: ['shared.js', 'library.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
