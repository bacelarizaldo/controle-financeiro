// Volta do Google: confere o state, troca o código pelo e-mail da conta e,
// se o e-mail estiver em GOOGLE_EMAILS, abre a mesma sessão do login com
// senha (cookie assinado). Qualquer problema volta para a tela de entrada
// com um código curto em ?login=, que a tela transforma em mensagem.
const { cookieLogin } = require('./_auth');
const { googleConfigurado, emailsLiberados, cookieEstadoApagar, estadoConfere, emailDoCodigo } = require('./_google');

function voltar(res, cookies, destino) {
  res.setHeader('Set-Cookie', cookies);
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 302;
  res.setHeader('Location', destino);
  res.end();
}

module.exports = async function handler(req, res) {
  const q = req.query || {};
  const apagar = cookieEstadoApagar();
  if (!googleConfigurado()) return voltar(res, [apagar], '/?login=google-off');
  if (q.error) return voltar(res, [apagar], '/?login=google-cancelado');
  if (!q.code || !estadoConfere(req, q.state)) return voltar(res, [apagar], '/?login=google-expirou');

  let email;
  try {
    email = await emailDoCodigo(req, String(q.code));
  } catch (e) {
    console.error('Login Google:', e.message);
    return voltar(res, [apagar], '/?login=google-erro');
  }

  let usuario;
  try {
    usuario = email ? emailsLiberados()[email] : null;
  } catch (e) {
    console.error('Login Google:', e.message);
    return voltar(res, [apagar], '/?login=google-erro');
  }
  if (!usuario) {
    console.warn('Login Google recusado para um e-mail fora de GOOGLE_EMAILS.');
    return voltar(res, [apagar], '/?login=google-negado');
  }

  const lembrar = String(q.state).slice(-2) === '.1';
  return voltar(res, [apagar, cookieLogin(usuario, lembrar)], '/');
};
