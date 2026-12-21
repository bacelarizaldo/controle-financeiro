// Começa o "Continuar com o Google": guarda um código de conferência
// (state) num cookie e manda a pessoa para a tela de escolha de conta.
const { googleConfigurado, novoEstado, cookieEstado, urlGoogle } = require('./_google');

module.exports = async function handler(req, res) {
  if (!googleConfigurado()) {
    res.statusCode = 302;
    res.setHeader('Location', '/?login=google-off');
    res.end();
    return;
  }
  const lembrar = req.query && req.query.lembrar === '1';
  const estado = novoEstado(lembrar);
  res.setHeader('Set-Cookie', cookieEstado(estado));
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 302;
  res.setHeader('Location', urlGoogle(req, estado));
  res.end();
};
