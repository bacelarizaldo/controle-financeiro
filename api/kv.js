// Armazenamento chave-valor no Postgres da Vercel — substitui o
// localStorage do navegador. Cada chamada espelha exatamente o que o
// app já esperava de window.storage (get/set/list/delete por chave ou
// prefixo), então o front-end não precisou mudar a lógica, só o
// transporte.
const { sql } = require('@vercel/postgres');
const { exigirSessao } = require('./_auth');
const contas = require('./_contas');

let tabelaPronta = false;
async function garantirTabela() {
  if (tabelaPronta) return;
  await sql`CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    version BIGINT NOT NULL DEFAULT 1
  )`;
  // Tabelas criadas antes do controle de versão ganham a coluna aqui.
  await sql`ALTER TABLE kv ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1`;
  tabelaPronta = true;
}

module.exports = async function handler(req, res) {
  const sessao = exigirSessao(req, res);
  if (!sessao) return;
  const casa = sessao.casa;
  // Toda chave que a tela manda é traduzida para a chave da casa de quem
  // está logado; a casa principal usa as chaves como sempre foram.
  const real = function (k) { return contas.chaveReal(casa, k); };
  const daTela = function (k) { return contas.chaveDaTela(casa, k); };
  // LIKE do prefixo, já dentro da casa. Na casa principal, as chaves das
  // outras casas (que começam com "c:") ficam de fora de qualquer lista.
  const likeDoPrefixo = function (p) { return real(p).replace(/[\\%_]/g, '\\$&') + '%'; };
  const listar = async function (p) {
    const { rows } = casa === contas.CASA_PRINCIPAL
      ? await sql`SELECT key FROM kv WHERE key LIKE ${likeDoPrefixo(p)} AND key NOT LIKE ${contas.PREFIXO_CASAS + '%'} ORDER BY key`
      : await sql`SELECT key FROM kv WHERE key LIKE ${likeDoPrefixo(p)} ORDER BY key`;
    return rows.map((r) => daTela(r.key)).filter((k) => k != null);
  };
  const chaveRuim = function (k) {
    if (contas.chaveValida(k)) return false;
    res.status(400).json({ error: 'key inválida' });
    return true;
  };
  try {
    await garantirTabela();

    if (req.method === 'GET') {
      // Leitura em lote, usada na abertura do app: várias chaves (e,
      // opcionalmente, a lista de um prefixo) numa só ida ao servidor, em
      // vez de uma chamada por chave uma depois da outra.
      if (typeof req.query.keys === 'string') {
        const chaves = req.query.keys.split(',').filter(contas.chaveValida).slice(0, 50).map(real);
        const { rows } = chaves.length
          ? await sql`SELECT key, value, version FROM kv WHERE key = ANY(${chaves}::text[])`
          : { rows: [] };
        const itens = {};
        rows.forEach((r) => { itens[daTela(r.key)] = { value: r.value, version: Number(r.version) }; });
        const resposta = { items: itens };
        if (typeof req.query.prefix === 'string') {
          resposta.keys = await listar(req.query.prefix);
        }
        res.status(200).json(resposta);
        return;
      }
      if (typeof req.query.prefix === 'string') {
        res.status(200).json({ keys: await listar(req.query.prefix) });
        return;
      }
      const key = req.query.key;
      if (!key) {
        res.status(400).json({ error: 'key ausente' });
        return;
      }
      if (chaveRuim(key)) return;
      const { rows } = await sql`SELECT value, version FROM kv WHERE key = ${real(key)}`;
      if (!rows.length) {
        res.status(404).json({ error: 'not found' });
        return;
      }
      res.status(200).json({ key, value: rows[0].value, version: Number(rows[0].version) });
      return;
    }

    if (req.method === 'PUT') {
      const key = req.query.key;
      if (!key) {
        res.status(400).json({ error: 'key ausente' });
        return;
      }
      if (chaveRuim(key)) return;
      const chave = real(key);
      const valor = req.body && req.body.value;
      if (typeof valor !== 'string') {
        res.status(400).json({ error: 'value precisa ser string' });
        return;
      }
      if (valor.length > 2000000) {
        res.status(413).json({ error: 'Valor grande demais.' });
        return;
      }
      // Gravação condicional (evita que um salvamento apague o do outro):
      // quem manda baseVersion diz "estou alterando a versão N". Se no
      // banco já houver outra versão (alguém salvou no meio do caminho),
      // nada é gravado e a resposta 409 devolve o valor atual, para o app
      // juntar as duas alterações e tentar de novo.
      // baseVersion 0 = "essa chave ainda não existe".
      // Sem baseVersion (importar backup, migração antiga), grava direto.
      const temBase = req.body && Object.prototype.hasOwnProperty.call(req.body, 'baseVersion');
      if (!temBase) {
        const { rows } = await sql`INSERT INTO kv (key, value, updated_at, version) VALUES (${chave}, ${valor}, now(), 1)
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), version = kv.version + 1
                  RETURNING version`;
        res.status(200).json({ ok: true, version: Number(rows[0].version) });
        return;
      }
      const base = Number(req.body.baseVersion);
      if (!Number.isInteger(base) || base < 0) {
        res.status(400).json({ error: 'baseVersion inválida' });
        return;
      }
      const { rows: gravou } = base === 0
        ? await sql`INSERT INTO kv (key, value, updated_at, version) VALUES (${chave}, ${valor}, now(), 1)
                    ON CONFLICT (key) DO NOTHING RETURNING version`
        : await sql`UPDATE kv SET value = ${valor}, updated_at = now(), version = version + 1
                    WHERE key = ${chave} AND version = ${base} RETURNING version`;
      if (gravou.length) {
        res.status(200).json({ ok: true, version: Number(gravou[0].version) });
        return;
      }
      const { rows: atual } = await sql`SELECT value, version FROM kv WHERE key = ${chave}`;
      res.status(409).json({
        error: 'conflito',
        value: atual.length ? atual[0].value : null,
        version: atual.length ? Number(atual[0].version) : 0
      });
      return;
    }

    if (req.method === 'DELETE') {
      const key = req.query.key;
      if (!key) {
        res.status(400).json({ error: 'key ausente' });
        return;
      }
      if (chaveRuim(key)) return;
      await sql`DELETE FROM kv WHERE key = ${real(key)}`;
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    res.status(500).json({ error: String((err && err.message) || err) });
  }
};
