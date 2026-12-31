// Confere a sintaxe de todo JavaScript do projeto: os arquivos .js e os scripts dentro dos HTML.
// O cliente inteiro mora num <script> inline no index.html, e nenhum teste o carrega; os arquivos gerados
// (library.imported.js, evolutions.js, assets/*.glb.js) ficam de fora do ESLint. Sem este passo, um deles só
// quebra quando alguém abre o jogo no navegador. Rode com: npm run check:syntax
const vm = require('vm');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// Rastreados e também os novos ainda sem commit (os ignorados, como node_modules, ficam de fora).
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT }).toString().split('\0').filter(Boolean);

// Como script (CommonJS, ou <script> clássico): compila aqui mesmo, com o invólucro que o Node usa no require.
// `line` é a linha do arquivo onde o código começa, para o erro apontar o lugar certo dentro de um HTML.
function scriptError(code, label, line) {
  try { new vm.Script(`(function (exports, require, module, __filename, __dirname) {${code}\n})`, { filename: label, lineOffset: line - 1 }); return null; }
  catch (e) { return e; }
}
// Como módulo ES: só o Node parseia, em outro processo e sem executar. Devolve o texto do erro, com a linha do arquivo.
function moduleError(code, label, line) {
  const r = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: code, encoding: 'utf8' });
  if (r.status === 0) return null;
  const lines = r.stderr.trim().split('\n');      // fica só o trecho do erro: a pilha de chamadas do próprio Node não ajuda
  return curto(lines.slice(0, lines.findIndex(l => /^\w*Error:/.test(l)) + 1).join('\n').replace(/^\[stdin\]:(\d+)/m, (_, l) => `${label}:${Number(l) + line - 1}`));
}
// Nos .glb.js uma linha é um modelo 3D inteiro em base64: corta a linha (e o marcador de coluna, que já não aponta para nada) para o erro caber na tela.
const curto = s => s.split('\n').map(l => l.length <= 200 ? l : /^\s*\^+\s*$/.test(l) ? '' : l.slice(0, 200) + '…').filter(Boolean).join('\n');
const texto = e => curto(e.stack.split('\n').slice(0, 3).join('\n') + `\nSyntaxError: ${e.message}`);
const semShebang = code => code.replace(/^#![^\n]*/, '');      // o Node aceita #! no arquivo; o vm, não

// Arquivo .js: é CommonJS pelo package.json. Se não compila assim, ou é módulo do navegador (o index.html importa
// creature-loader.js) ou tem um erro. Quando a falha como script é sintaxe de módulo, vale o erro da leitura como módulo.
function fileError(rel, full) {
  const code = semShebang(fs.readFileSync(full, 'utf8'));
  const script = scriptError(code, rel, 1);
  if (!script) return null;
  return /\b(import|export)\b|import\.meta|top.level/i.test(script.message) ? moduleError(code, rel, 1) : texto(script);
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const errors = [];
let nJs = 0, nHtml = 0;

for (const rel of files) {
  const full = path.join(ROOT, rel);
  if (/\.[cm]?js$/.test(rel)) {
    nJs++;
    const err = fileError(rel, full);
    if (err) errors.push(err);
    continue;
  }
  if (!rel.endsWith('.html')) continue;
  const text = fs.readFileSync(full, 'utf8');
  // Como no navegador: o bloco começa na tag de abertura e acaba no primeiro </script> (com ou sem espaço antes do >);
  // sem tag de fechamento, vai até o fim do arquivo.
  const closeTag = /<\/script\s*>/gi;
  for (const open of text.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = open[1], type = (attrs.match(/\btype\s*=\s*["']?([\w/-]+)/i) || [])[1] || '';
    if (/\bsrc\s*=/i.test(attrs) || (type && !/^(module|(text|application)\/javascript)$/.test(type))) continue;   // arquivo externo, importmap, JSON...
    nHtml++;
    const start = open.index + open[0].length;
    closeTag.lastIndex = start;
    const close = closeTag.exec(text), line = lineAt(text, open.index), code = semShebang(text.slice(start, close ? close.index : undefined));
    if (type === 'module') { const err = moduleError(code, rel, line); if (err) errors.push(err); }
    else { const e = scriptError(code, rel, line); if (e) errors.push(texto(e)); }
  }
}

if (errors.length) {
  console.error(`sintaxe: ${errors.length} erro(s) em ${nJs} arquivos JS e ${nHtml} scripts inline\n\n` + errors.join('\n\n'));
  process.exit(1);
}
console.log(`sintaxe OK: ${nJs} arquivos JS e ${nHtml} scripts inline`);
