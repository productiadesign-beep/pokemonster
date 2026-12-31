// Nada com cara de segredo pode estar versionado: o repositório é público, e o servidor usa a chave secreta do
// Supabase e as chaves do R2 (ver .env.example). Confere os caminhos que o Git rastreia e o conteúdo de cada arquivo.
// O .gitignore já impede o caminho mais comum (.env.local); este passo pega os demais, como uma chave colada numa
// ferramenta. Nunca imprime o segredo, só onde ele está. Rode com: npm run check:secrets
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// Rastreados e também os novos ainda sem commit (os ignorados, como .env.local e node_modules, ficam de fora).
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT }).toString().split('\0').filter(Boolean);

// Arquivos que só existem para guardar segredo. O único molde rastreado é o .env.example, com os valores vazios.
const ARQUIVO_DE_SEGREDO = /^(?:.*\/)?(?:\.env(?:\..+)?|.+\.pem|.+\.key|.+\.p12|.+\.pfx)$/i;
const MOLDE = '.env.example';
// Formatos de token que dão acesso de verdade a algum serviço deste projeto.
const TOKENS = [
  [/sb_secret_[A-Za-z0-9_-]{16,}/, 'chave secreta do Supabase'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, 'JWT (chave service_role do Supabase)'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'token do GitHub'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'chave de acesso da AWS (o R2 usa o mesmo formato)'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'chave de API do Google'],
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'chave privada'],
];

const found = [];
for (const rel of files) {
  if (rel !== MOLDE && ARQUIVO_DE_SEGREDO.test(rel)) { found.push(`${rel}: arquivo que só existe para guardar segredo (não deve entrar no Git)`); continue; }
  const text = fs.readFileSync(path.join(ROOT, rel), 'latin1');      // latin1 lê binário (imagens, modelos) sem erro
  for (const [re, what] of TOKENS) {
    const m = re.exec(text);
    if (m) found.push(`${rel}:${text.slice(0, m.index).split('\n').length}: parece ${what}`);
  }
}

if (found.length) {
  console.error(`segredos: ${found.length} suspeito(s) em ${files.length} arquivos conferidos — remova do Git e troque a chave\n  ` + found.join('\n  '));
  process.exit(1);
}
console.log(`segredos OK: ${files.length} arquivos conferidos`);
