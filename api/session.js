const { sessao, loginObrigatorio } = require('./_auth');
const { googleConfigurado } = require('./_google');
const { CASA_PRINCIPAL, ehAdmin } = require('./_contas');

// principal: é a casa de vocês (dados atuais, IB Filmes etc.).
// admin: pode convidar e usar a leitura de fatura por IA. Contas novas recebem principal=false e a tela
// começa vazia para elas.
module.exports = async function handler(req, res) {
  let s = null;
  try { s = sessao(req); } catch (e) { s = null; }
  if (!loginObrigatorio()) { res.status(200).json({ ok: true, usuario: s ? s.usuario : null, livre: true, principal: !s || s.casa === CASA_PRINCIPAL, admin: !s || s.casa === CASA_PRINCIPAL }); return; }
  if (s) res.status(200).json({ ok: true, usuario: s.usuario, principal: s.casa === CASA_PRINCIPAL, admin: ehAdmin(s), google: googleConfigurado() });
  // google: a tela de entrada só mostra o botão do Google quando ele está configurado
  else res.status(401).json({ ok: false, google: googleConfigurado() });
};
