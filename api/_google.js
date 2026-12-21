// Entrar com o Google (OAuth 2.0, fluxo de redirecionamento).
//
// Por que redirecionamento e não o botão em JavaScript do Google: o app
// não carrega scripts de fora (Content-Security-Policy em vercel.json) e
// o fluxo por redirecionamento funciona melhor no app instalado no iPhone.
//
// Variáveis de ambiente na Vercel:
//   GOOGLE_CLIENT_ID      ID do cliente OAuth (Google Cloud → Credenciais)
//   GOOGLE_CLIENT_SECRET  chave secreta desse cliente
//   GOOGLE_EMAILS         JSON com os e-mails liberados e o usuário de cada
//                         um, ex.: {"heloisa@gmail.com":"heloisa","izaldo@gmail.com":"izaldo"}
//                         (esses entram na casa principal; qualquer outro
//                         e-mail só entra se já tiver conta criada por convite)
// Sem GOOGLE_CLIENT_ID o botão nem aparece na tela de entrada.
const crypto = require('crypto');

const COOKIE_ESTADO = 'fin_google';
const MINUTOS_ESTADO = 10;

function googleConfigurado() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function emailsLiberados() {
  const raw = process.env.GOOGLE_EMAILS;
  if (!raw) throw new Error('GOOGLE_EMAILS não configurada nas variáveis de ambiente da Vercel.');
  let mapa;
  try { mapa = JSON.parse(raw); } catch (e) {
    throw new Error('GOOGLE_EMAILS precisa ser um JSON válido, tipo {"voce@gmail.com":"heloisa"}.');
  }
  const out = {};
  Object.keys(mapa).forEach(function (email) { out[email.trim().toLowerCase()] = mapa[email]; });
  return out;
}

// Endereço de volta: o mesmo domínio em que o app foi aberto. Precisa
// estar cadastrado em "URIs de redirecionamento autorizados" no Google.
function enderecoRetorno(req) {
  const host = (req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '';
  return 'https://' + String(host).split(',')[0].trim() + '/api/google-retorno';
}

function lerCookie(req, nome) {
  if (req.cookies && req.cookies[nome] != null) return req.cookies[nome];
  const header = (req.headers && req.headers.cookie) || '';
  const partes = header.split(';');
  for (let i = 0; i < partes.length; i++) {
    const idx = partes[i].indexOf('=');
    if (idx < 0) continue;
    if (partes[i].slice(0, idx).trim() === nome) return decodeURIComponent(partes[i].slice(idx + 1).trim());
  }
  return null;
}

function novoEstado(lembrar) {
  return crypto.randomBytes(24).toString('hex') + (lembrar ? '.1' : '.0');
}

function cookieEstado(estado) {
  return COOKIE_ESTADO + '=' + estado + '; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=' + (MINUTOS_ESTADO * 60);
}

// Código de convite de quem está criando conta pelo Google: vai junto
// num cookie curto, porque a ida e volta ao Google perde a página.
const COOKIE_CONVITE = 'fin_convite';
function cookieConvite(codigo) {
  return COOKIE_CONVITE + '=' + encodeURIComponent(codigo) + '; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=' + (MINUTOS_ESTADO * 60);
}
function cookieConviteApagar() {
  return COOKIE_CONVITE + '=; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=0';
}
function conviteDoCookie(req) {
  return lerCookie(req, COOKIE_CONVITE);
}

// "Entrar também com o Google": quem já está logado (conta criada por
// convite) liga o Google à própria conta. Cookie curto, como o do convite.
const COOKIE_LIGAR = 'fin_ligar';
function cookieLigar() {
  return COOKIE_LIGAR + '=1; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=' + (MINUTOS_ESTADO * 60);
}
function cookieLigarApagar() {
  return COOKIE_LIGAR + '=; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=0';
}
function querLigar(req) {
  return lerCookie(req, COOKIE_LIGAR) === '1';
}

// Usuário para uma conta nova criada pelo Google: a parte do e-mail antes
// do @, só com letras/números/ponto/hífen.
function usuarioDoEmail(email) {
  let u = String(email || '').split('@')[0].toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+/, '').slice(0, 24);
  if (u.length < 3) u = ('conta' + u).slice(0, 24);
  return u;
}

function cookieEstadoApagar() {
  return COOKIE_ESTADO + '=; HttpOnly; Secure; SameSite=Lax; Path=/api; Max-Age=0';
}

function estadoConfere(req, recebido) {
  const guardado = lerCookie(req, COOKIE_ESTADO);
  if (!guardado || !recebido) return false;
  const a = Buffer.from(String(guardado));
  const b = Buffer.from(String(recebido));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function urlGoogle(req, estado) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: enderecoRetorno(req),
    response_type: 'code',
    scope: 'openid email',
    state: estado,
    prompt: 'select_account'
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + p.toString();
}

// Troca o código pelo id_token direto com o Google (servidor a servidor,
// com a chave secreta). Como o token vem do próprio Google por HTTPS, a
// documentação do Google dispensa checar a assinatura; checamos o resto.
async function emailDoCodigo(req, codigo) {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: codigo,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: enderecoRetorno(req),
      grant_type: 'authorization_code'
    }).toString()
  });
  const dados = await resp.json().catch(function () { return {}; });
  if (!resp.ok || !dados.id_token) throw new Error('Google recusou o código: ' + (dados.error || resp.status));
  const partes = String(dados.id_token).split('.');
  if (partes.length !== 3) throw new Error('id_token em formato inesperado.');
  const info = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
  if (info.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error('id_token de outro cliente.');
  if (info.iss !== 'https://accounts.google.com' && info.iss !== 'accounts.google.com') throw new Error('id_token de outro emissor.');
  if (!info.exp || info.exp * 1000 < Date.now()) throw new Error('id_token vencido.');
  if (info.email_verified !== true) return null;
  return String(info.email || '').toLowerCase();
}

module.exports = {
  googleConfigurado, emailsLiberados, novoEstado, cookieEstado, cookieEstadoApagar,
  estadoConfere, urlGoogle, emailDoCodigo, cookieConvite, cookieConviteApagar, conviteDoCookie, usuarioDoEmail,
  cookieLigar, cookieLigarApagar, querLigar
};
