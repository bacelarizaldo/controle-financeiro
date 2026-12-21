// Começa o "Continuar com o Google": guarda um código de conferência
// (state) num cookie e manda a pessoa para a tela de escolha de conta.
const { googleConfigurado, novoEstado, cookieEstado, urlGoogle, cookieConvite, cookieConviteApagar, cookieLigar, cookieLigarApagar } = require('./_google');
const { normalizarCodigo, CASA_PRINCIPAL } = require('./_contas');
const { sessao } = require('./_auth');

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
  // ?ligar=1: quem já está logado numa conta de convite quer ligar o Google a ela
  let s = null;
  try { s = sessao(req); } catch (e) { s = null; }
  const ligar = req.query && req.query.ligar === '1' && s && s.casa !== CASA_PRINCIPAL;
  res.setHeader('Set-Cookie', [cookieEstado(estado), convite ? cookieConvite(convite) : cookieConviteApagar(), ligar ? cookieLigar() : cookieLigarApagar()]);
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 302;
  res.setHeader('Location', urlGoogle(req, estado));
  res.end();
};
