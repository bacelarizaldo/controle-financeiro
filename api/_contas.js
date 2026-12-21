// Contas separadas: cada login pertence a uma "casa", que é o conjunto de
// dados que ele enxerga. Você e o Izaldo (APP_USERS / GOOGLE_EMAILS) ficam
// na casa principal, que usa as chaves da tabela kv exatamente como sempre
// foram: nada dos dados atuais é movido ou renomeado. Cada conta criada por
// convite ganha uma casa nova, e as chaves dela são guardadas com o
// prefixo "c:<casa>:" — quem faz isso é o servidor (api/kv.js), então a
// tela nunca escolhe de qual casa lê.
const crypto = require('crypto');
const { sql } = require('@vercel/postgres');

const CASA_PRINCIPAL = 'principal';
const PREFIXO_CASAS = 'c:';
const DIAS_CONVITE = 7;
// Sem 0/O/1/I/L, para ninguém confundir ao digitar.
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let tabelasProntas = false;
async function garantirTabelas() {
  if (tabelasProntas) return;
  await sql`CREATE TABLE IF NOT EXISTS usuarios (
    usuario TEXT PRIMARY KEY,
    senha_hash TEXT,
    google_email TEXT UNIQUE,
    casa TEXT NOT NULL,
    convite TEXT,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS convites (
    codigo TEXT PRIMARY KEY,
    criado_por TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    expira_em TIMESTAMPTZ NOT NULL,
    usado_por TEXT,
    usado_em TIMESTAMPTZ
  )`;
  tabelasProntas = true;
}

// Chave como fica no banco. A casa principal não ganha prefixo.
function chaveReal(casa, chave) {
  return casa === CASA_PRINCIPAL ? chave : PREFIXO_CASAS + casa + ':' + chave;
}

// Caminho inverso, para devolver à tela a chave como ela conhece.
function chaveDaTela(casa, real) {
  if (casa === CASA_PRINCIPAL) return real;
  const p = PREFIXO_CASAS + casa + ':';
  return real.indexOf(p) === 0 ? real.slice(p.length) : null;
}

// A tela só pode usar chaves "normais": nada que comece com o prefixo
// das casas, senão a casa principal conseguiria apontar para outra.
function chaveValida(chave) {
  return typeof chave === 'string' && chave.length > 0 && chave.length <= 200 && chave.indexOf(PREFIXO_CASAS) !== 0;
}

function novaCasa() {
  return crypto.randomBytes(9).toString('base64url');
}

function novoCodigo() {
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += ALFABETO[bytes[i] % ALFABETO.length];
  return s;
}

function normalizarCodigo(c) {
  return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
}

function normalizarUsuario(u) {
  return String(u || '').trim().toLowerCase();
}

function usuarioAceito(u) {
  return /^[a-z0-9][a-z0-9._-]{2,29}$/.test(u);
}

async function contaPorUsuario(usuario) {
  const u = normalizarUsuario(usuario);
  if (!u) return null;
  await garantirTabelas();
  const { rows } = await sql`SELECT usuario, senha_hash, casa FROM usuarios WHERE usuario = ${u}`;
  return rows[0] || null;
}

async function contaPorGoogle(email) {
  const e = String(email || '').toLowerCase();
  if (!e) return null;
  await garantirTabelas();
  const { rows } = await sql`SELECT usuario, casa FROM usuarios WHERE google_email = ${e}`;
  return rows[0] || null;
}

async function criarConvite(criadoPor) {
  await garantirTabelas();
  const expira = new Date(Date.now() + DIAS_CONVITE * 24 * 60 * 60 * 1000);
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const codigo = novoCodigo();
    const { rows } = await sql`INSERT INTO convites (codigo, criado_por, expira_em)
      VALUES (${codigo}, ${criadoPor || 'principal'}, ${expira.toISOString()})
      ON CONFLICT (codigo) DO NOTHING RETURNING codigo, expira_em`;
    if (rows.length) return { codigo: rows[0].codigo, expiraEm: new Date(rows[0].expira_em).toISOString() };
  }
  throw new Error('Não consegui gerar um código de convite.');
}

async function listarConvites() {
  await garantirTabelas();
  const { rows } = await sql`SELECT codigo, criado_por, criado_em, expira_em, usado_por, usado_em
    FROM convites ORDER BY criado_em DESC LIMIT 30`;
  return rows.map(function (r) {
    return {
      codigo: r.codigo,
      criadoPor: r.criado_por,
      criadoEm: new Date(r.criado_em).toISOString(),
      expiraEm: new Date(r.expira_em).toISOString(),
      usadoPor: r.usado_por || null,
      usadoEm: r.usado_em ? new Date(r.usado_em).toISOString() : null
    };
  });
}

async function cancelarConvite(codigo) {
  await garantirTabelas();
  await sql`DELETE FROM convites WHERE codigo = ${normalizarCodigo(codigo)} AND usado_por IS NULL`;
}

async function conviteDisponivel(codigo) {
  const c = normalizarCodigo(codigo);
  if (!c) return false;
  await garantirTabelas();
  const { rows } = await sql`SELECT 1 FROM convites WHERE codigo = ${c} AND usado_por IS NULL AND expira_em > now()`;
  return rows.length > 0;
}

// Usa o convite e cria a conta numa casa nova, num só comando: se o
// convite já foi usado/venceu, nada é criado; se o usuário já existe, o
// comando inteiro falha e o convite continua livre.
// Devolve { usuario, casa }, ou lança um erro com .motivo
// ('convite' | 'usuario-existe').
async function criarContaComConvite(codigo, dados) {
  await garantirTabelas();
  const c = normalizarCodigo(codigo);
  const casa = novaCasa();
  let rows;
  try {
    ({ rows } = await sql`WITH usado AS (
        UPDATE convites SET usado_por = ${dados.usuario}, usado_em = now()
        WHERE codigo = ${c} AND usado_por IS NULL AND expira_em > now()
        RETURNING codigo
      )
      INSERT INTO usuarios (usuario, senha_hash, google_email, casa, convite)
      SELECT ${dados.usuario}, ${dados.senhaHash || null}, ${dados.googleEmail || null}, ${casa}, codigo FROM usado
      RETURNING usuario, casa`);
  } catch (e) {
    if (e && e.code === '23505') { const err = new Error('Usuário já existe.'); err.motivo = 'usuario-existe'; throw err; }
    throw e;
  }
  if (!rows.length) { const err = new Error('Convite inválido.'); err.motivo = 'convite'; throw err; }
  return { usuario: rows[0].usuario, casa: rows[0].casa };
}

module.exports = {
  CASA_PRINCIPAL, PREFIXO_CASAS, garantirTabelas, chaveReal, chaveDaTela, chaveValida,
  normalizarCodigo, normalizarUsuario, usuarioAceito, contaPorUsuario, contaPorGoogle,
  criarConvite, listarConvites, cancelarConvite, conviteDisponivel, criarContaComConvite
};
