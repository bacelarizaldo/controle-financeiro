// Convites para criar conta. Só quem está na casa principal (você e o
// Izaldo) pode gerar, ver e cancelar convites.
// GET    /api/convites            → { convites: [...] }
// POST   /api/convites            → { codigo, expiraEm, link }
// DELETE /api/convites?codigo=X   → cancela um convite ainda não usado
const { exigirSessao, loginObrigatorio } = require('./_auth');
const contas = require('./_contas');

function linkDoConvite(req, codigo) {
  const host = (req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '';
  return 'https://' + String(host).split(',')[0].trim() + '/?convite=' + codigo;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!loginObrigatorio()) {
    res.status(403).json({ error: 'Ligue o login (EXIGIR_LOGIN=1) antes de convidar alguém.' });
    return;
  }
  const s = exigirSessao(req, res);
  if (!s) return;
  if (s.casa !== contas.CASA_PRINCIPAL) {
    res.status(403).json({ error: 'Só a conta principal pode convidar.' });
    return;
  }
  try {
    if (req.method === 'GET') {
      const lista = await contas.listarConvites();
      res.status(200).json({ convites: lista.map(function (c) { return Object.assign(c, { link: linkDoConvite(req, c.codigo) }); }) });
      return;
    }
    if (req.method === 'POST') {
      const c = await contas.criarConvite(s.usuario);
      res.status(200).json({ codigo: c.codigo, expiraEm: c.expiraEm, link: linkDoConvite(req, c.codigo) });
      return;
    }
    if (req.method === 'DELETE') {
      await contas.cancelarConvite(req.query && req.query.codigo);
      res.status(200).json({ ok: true });
      return;
    }
    res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    console.error('Convites:', err && err.message);
    res.status(500).json({ error: 'Não consegui mexer nos convites agora.' });
  }
};
