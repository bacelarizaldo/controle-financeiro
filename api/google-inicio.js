// Começa o "Continuar com o Google": guarda um código de conferência
// (state) num cookie e manda a pessoa para a tela de escolha de conta.
const { googleConfigurado, novoEstado, cookieEstado, urlGoogle, cookieConvite, cookieConviteApagar } = require('./_google');
const { normalizarCodigo } = require('./_contas');

module.exports = async function handler(req, res) {
  if (!googleConfigurado()) {
    res.statusCode = 302;
    res.setHeader('Location', '/?login=google-off');
    res.end();
    return;
  }
  const lembrar = req.query && req.query.lembrar === '1';
  const estado = novoEstado(lembrar);
  // ?convite=CODIGO: está criando conta nova pelo Google
  const convite = normalizarCodigo(req.query && req.query.convite);
  res.setHeader('Set-Cookie', [cookieEstado(estado), convite ? cookieConvite(convite) : cookieConviteApagar()]);
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 302;
  res.setHeader('Location', urlGoogle(req, estado));
  res.end();
};
