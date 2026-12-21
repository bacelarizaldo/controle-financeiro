// Criar conta com código de convite (usuário e senha).
// GET  /api/cadastro?convite=CODIGO  → { ok } diz se o convite ainda vale
// POST /api/cadastro { convite, usuario, senha, lembrar } → cria a conta
//      numa casa nova (dados vazios, só dela) e já deixa a pessoa logada.
const bcrypt = require('bcryptjs');
const { cookieLogin, loginObrigatorio, usuariosPrincipais } = require('./_auth');
const contas = require('./_contas');
const { verificarBloqueio, registrarFalha } = require('./_ratelimit');

// O limite de tentativas conta códigos errados por IP, para ninguém
// conseguir adivinhar convites no chute.
const CHAVE_LIMITE = '#convite';

async function bloqueado(req, res) {
  const ate = await verificarBloqueio(req, CHAVE_LIMITE);
  if (!ate) return false;
  const minutos = Math.max(1, Math.ceil((ate.getTime() - Date.now()) / 60000));
  res.status(429).json({ error: 'Muitas tentativas com convite errado. Tente de novo em ' + minutos + ' minuto(s).' });
  return true;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!loginObrigatorio()) {
    res.status(403).json({ error: 'O login está desligado, então não dá para criar contas separadas.' });
    return;
  }
  try {
    if (req.method === 'GET') {
      if (await bloqueado(req, res)) return;
      const ok = await contas.conviteDisponivel(req.query && req.query.convite);
      if (!ok) { try { await registrarFalha(req, CHAVE_LIMITE); } catch (e) {} }
      res.status(200).json({ ok });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Método não permitido' });
      return;
    }
    const corpo = req.body || {};
    const usuario = contas.normalizarUsuario(corpo.usuario);
    const senha = String(corpo.senha || '');
    if (!contas.usuarioAceito(usuario)) {
      res.status(400).json({ error: 'O usuário precisa ter de 3 a 30 letras ou números, sem espaços nem acentos (pode usar ponto, hífen e _).' });
      return;
    }
    if (senha.length < 8 || senha.length > 200) {
      res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
      return;
    }
    if (usuariosPrincipais()[usuario]) {
      res.status(409).json({ error: 'Esse usuário já existe. Escolha outro.' });
      return;
    }
    if (await bloqueado(req, res)) return;
    const senhaHash = await bcrypt.hash(senha, 10);
    let conta;
    try {
      conta = await contas.criarContaComConvite(corpo.convite, { usuario, senhaHash });
    } catch (e) {
      if (e.motivo === 'usuario-existe') { res.status(409).json({ error: 'Esse usuário já existe. Escolha outro.' }); return; }
      if (e.motivo === 'convite') {
        try { await registrarFalha(req, CHAVE_LIMITE); } catch (x) {}
        res.status(400).json({ error: 'Esse convite não vale mais (já foi usado ou venceu). Peça um novo.' });
        return;
      }
      throw e;
    }
    res.setHeader('Set-Cookie', cookieLogin(conta.usuario, !!corpo.lembrar, conta.casa));
    res.status(200).json({ ok: true, usuario: conta.usuario });
  } catch (err) {
    console.error('Cadastro:', err && err.message);
    res.status(500).json({ error: 'Não consegui criar a conta agora. Tente de novo.' });
  }
};
