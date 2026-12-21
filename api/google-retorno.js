// Volta do Google: confere o state e troca o código pelo e-mail da conta.
// - E-mail em GOOGLE_EMAILS (você e o Izaldo): entra na casa principal.
// - E-mail de uma conta criada por convite: entra na casa dela.
// - E-mail novo + convite válido (veio de /?convite=...): cria a conta numa
//   casa nova e vazia.
// Qualquer problema volta para a tela de entrada com um código curto em
// ?login=, que a tela transforma em mensagem.
const { cookieLogin, usuariosPrincipais, sessao } = require('./_auth');
const contas = require('./_contas');
const {
  googleConfigurado, emailsLiberados, cookieEstadoApagar, estadoConfere, emailDoCodigo,
  cookieConviteApagar, conviteDoCookie, usuarioDoEmail, cookieLigarApagar, querLigar
} = require('./_google');

function voltar(res, cookies, destino) {
  res.setHeader('Set-Cookie', cookies);
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 302;
  res.setHeader('Location', destino);
  res.end();
}

// Cria a conta pelo convite, tentando "fulano", "fulano2", "fulano3"...
// se o nome já estiver em uso.
async function criarPeloGoogle(convite, email) {
  const base = usuarioDoEmail(email);
  const reservados = usuariosPrincipais();
  for (let i = 0; i < 20; i++) {
    const usuario = i === 0 ? base : base + (i + 1);
    if (reservados[usuario]) continue;
    try {
      return await contas.criarContaComConvite(convite, { usuario, googleEmail: email });
    } catch (e) {
      if (e.motivo === 'usuario-existe') {
        // pode ser o próprio e-mail (conta criada em paralelo)
        const ja = await contas.contaPorGoogle(email);
        if (ja) return ja;
        continue;
      }
      throw e;
    }
  }
  throw new Error('Não achei um nome de usuário livre.');
}

module.exports = async function handler(req, res) {
  const q = req.query || {};
  const apagar = [cookieEstadoApagar(), cookieConviteApagar(), cookieLigarApagar()];
  if (!googleConfigurado()) return voltar(res, apagar, '/?login=google-off');
  if (q.error) return voltar(res, apagar, '/?login=google-cancelado');
  if (!q.code || !estadoConfere(req, q.state)) return voltar(res, apagar, '/?login=google-expirou');

  let email;
  try {
    email = await emailDoCodigo(req, String(q.code));
  } catch (e) {
    console.error('Login Google:', e.message);
    return voltar(res, apagar, '/?login=google-erro');
  }
  if (!email) return voltar(res, apagar, '/?login=google-negado');

  // Ligando o Google a uma conta de convite já logada: grava o e-mail nela.
  if (querLigar(req)) {
    let s = null;
    try { s = sessao(req); } catch (e) { s = null; }
    if (!s || s.casa === contas.CASA_PRINCIPAL) return voltar(res, apagar, '/?login=google-expirou');
    try {
      let dePrincipal = false;
      try { dePrincipal = !!emailsLiberados()[email]; } catch (e) {}
      if (dePrincipal) return voltar(res, apagar, '/?login=google-em-uso');
      const r = await contas.ligarGoogle(s.usuario, email);
      return voltar(res, apagar, r === 'ok' ? '/?login=google-ligado' : '/?login=google-em-uso');
    } catch (e) {
      console.error('Ligar Google:', e.message);
      return voltar(res, apagar, '/?login=google-erro');
    }
  }

  let conta = null;
  try {
    const principal = emailsLiberados()[email];
    if (principal) conta = { usuario: principal, casa: contas.CASA_PRINCIPAL };
  } catch (e) {
    // GOOGLE_EMAILS ausente ou mal escrita: segue só com as contas do banco
    console.error('Login Google:', e.message);
  }

  try {
    if (!conta) conta = await contas.contaPorGoogle(email);
    if (!conta) {
      const convite = conviteDoCookie(req);
      if (!convite) {
        console.warn('Login Google recusado: e-mail sem conta e sem convite.');
        return voltar(res, apagar, '/?login=google-negado');
      }
      try {
        conta = await criarPeloGoogle(convite, email);
      } catch (e) {
        if (e.motivo === 'convite') return voltar(res, apagar, '/?login=convite-invalido');
        throw e;
      }
    }
  } catch (e) {
    console.error('Login Google:', e.message);
    return voltar(res, apagar, '/?login=google-erro');
  }

  const lembrar = String(q.state).slice(-2) === '.1';
  return voltar(res, apagar.concat([cookieLogin(conta.usuario, lembrar, conta.casa)]), '/');
};
