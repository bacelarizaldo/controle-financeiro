// Lançar gastos pelo app Atalhos do iPhone: uma automação lê o SMS do
// banco e manda o texto para cá, e o gasto entra no mês certo, na conta de
// quem configurou. Não usa IA (a leitura é por regras, em api/_sms.js),
// então funciona para qualquer conta, inclusive as criadas por convite.
//
// Com a chave pessoal (o Atalho manda no cabeçalho):
//   POST /api/atalho   Authorization: Bearer fin_...   { "texto": "..." }
//        → { ok, lancado, mensagem }   (ok:false + ignorado:true quando a
//          mensagem não é um gasto, ex.: Pix recebido ou código)
// Logado no app (cookie de sessão), para gerenciar a chave:
//   GET    /api/atalho                     → { temChave, criadaEm, usadaEm, ultimo }
//   POST   /api/atalho { acao: 'gerar' }   → { chave }  (só aparece esta vez)
//   POST   /api/atalho { acao: 'testar', texto } → o que seria lançado, sem gravar
//   DELETE /api/atalho                     → desliga a chave
const crypto = require('crypto');
const { sql } = require('@vercel/postgres');
const { exigirSessao } = require('./_auth');
const contas = require('./_contas');
const { lerMensagem } = require('./_sms');
const Calc = require('../calculos.js');

const KEY_CFG = 'fin:config';
const keyMes = function (id) { return 'fin:mes:' + id; };

let tabelaPronta = false;
async function garantirTabela() {
  if (tabelaPronta) return;
  await sql`CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    version BIGINT NOT NULL DEFAULT 1
  )`;
  await sql`CREATE TABLE IF NOT EXISTS atalho_chaves (
    hash TEXT PRIMARY KEY,
    usuario TEXT NOT NULL DEFAULT '',
    casa TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    usado_em TIMESTAMPTZ,
    ultimo TEXT
  )`;
  tabelaPronta = true;
}

const hashDe = function (chave) { return crypto.createHash('sha256').update(String(chave)).digest('hex'); };
const uid = function () { return crypto.randomBytes(6).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'x' + Date.now().toString(36); };

function hojeSP() {
  // data de hoje no horário de Brasília (o servidor roda nos EUA)
  return new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function dinheiro(v) {
  return 'R$ ' + (+v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function semAcento(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

// Qual cartão do app recebe a compra. Cada cartão pode ter, no app, as
// palavras e finais que o identificam no SMS (campo "sms" do cartão, ex.:
// "1234, itau, azul"). Sem isso, tenta pelo nome do cartão ("Cartão Azul"
// casa com "...cartao AZUL VISA..."). Por fim, o único cartão, ou o primeiro.
function escolherConta(cfg, lido, texto) {
  const lista = (cfg && cfg.contas) || [];
  if (lido.tipo === 'pix') {
    const pix = lista.filter(function (c) { return c.tipo === 'pix'; })[0];
    return pix || { id: 'pix', nome: 'Pix', tipo: 'pix' };
  }
  const cartoes = lista.filter(function (c) { return c.tipo === 'cartao'; });
  if (!cartoes.length) return null;
  const t = semAcento(texto);
  const temTermo = function (termo) {
    termo = semAcento(termo).trim();
    if (!termo) return false;
    if (/^\d{4}$/.test(termo)) return lido.final === termo;
    return new RegExp('(^|[^a-z0-9])' + termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(t);
  };
  for (let i = 0; i < cartoes.length; i++) {
    const termos = String(cartoes[i].sms || '').split(/[,;]+/);
    if (termos.some(temTermo)) return cartoes[i];
  }
  const genericas = ['cartao', 'meu', 'minha', 'credito', 'debito', 'visa', 'master', 'mastercard', 'elo'];
  for (let i = 0; i < cartoes.length; i++) {
    const palavras = semAcento(cartoes[i].nome).split(/[^a-z0-9]+/).filter(function (p) { return p.length >= 3 && genericas.indexOf(p) < 0; });
    if (palavras.some(temTermo)) return cartoes[i];
  }
  return cartoes[0];
}

function montarLancamentos(lido, conta, cfg, smsId) {
  const desc = lido.loja || (lido.tipo === 'pix' ? 'Pix' : 'Compra no cartão');
  const cat = lido.tipo === 'pix' && !lido.loja ? 'Outros' : Calc.categoriaAuto(desc);
  const base = { data: lido.data, descricao: lido.parcelas > 1 ? desc + ' (1/' + lido.parcelas + ')' : desc, categoria: cat, valor: lido.valor, conta: conta.id };
  const mesBase = lido.data.slice(0, 7);
  const itens = [{ mes: mesBase, l: Object.assign({ id: uid() }, base, conta.tipo === 'cartao' ? { parcelado: lido.parcelas > 1 } : {}, { origem: 'sms', sms: smsId }) }];
  if (lido.parcelas > 1) {
    Calc.parcelasFuturas(base, { atual: 1, total: lido.parcelas }, mesBase).forEach(function (f) {
      itens.push({ mes: f.mes, l: { id: uid(), data: f.data, descricao: f.descricao, categoria: cat, valor: lido.valor, conta: conta.id, parcelado: true, origem: 'sms', sms: smsId } });
    });
  }
  return itens;
}

function mesNovo(cfg) {
  return {
    entradas: (cfg.entradasFixas || []).map(function (e) { return { id: uid(), refId: e.id, nome: e.nome, valor: e.valor }; }),
    fixas: (cfg.contasFixas || []).map(function (f) { return { id: uid(), refId: f.id, nome: f.nome, dia: f.dia, valor: f.valor, categoria: f.categoria, pago: false }; }),
    lancamentos: [],
    repasse: 0,
    destino: { investir: 0, guardar: 0, repassar: 0 }
  };
}

// Põe um lançamento no mês, com a mesma gravação condicional do app (se
// alguém salvou no meio do caminho, lê de novo e tenta outra vez).
// Devolve 'ok' ou 'repetido'.
async function gravarNoMes(casa, cfg, mes, l) {
  const chave = contas.chaveReal(casa, keyMes(mes));
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    const { rows } = await sql`SELECT value, version FROM kv WHERE key = ${chave}`;
    let m = null, versao = 0;
    if (rows.length) { try { m = JSON.parse(rows[0].value); } catch (e) { m = null; } versao = Number(rows[0].version); }
    if (!m || typeof m !== 'object') m = mesNovo(cfg);
    if (!Array.isArray(m.lancamentos)) m.lancamentos = [];
    if (m.lancamentos.some(function (x) { return x.sms && x.sms === l.sms && Calc.chaveDesc(x.descricao) === Calc.chaveDesc(l.descricao); })) return 'repetido';
    // já lançado à mão no app (mesma conta, valor, descrição e dia)
    if (Calc.gastoRepetido(m.lancamentos.filter(function (x) { return x.origem !== 'sms'; }), l)) return 'repetido';
    m.lancamentos.push(l);
    const valor = JSON.stringify(m);
    const { rows: gravou } = versao === 0
      ? await sql`INSERT INTO kv (key, value, updated_at, version) VALUES (${chave}, ${valor}, now(), 1) ON CONFLICT (key) DO NOTHING RETURNING version`
      : await sql`UPDATE kv SET value = ${valor}, updated_at = now(), version = version + 1 WHERE key = ${chave} AND version = ${versao} RETURNING version`;
    if (gravou.length) return 'ok';
  }
  throw new Error('Não consegui gravar agora, tente de novo.');
}

async function lerCfg(casa) {
  const { rows } = await sql`SELECT value FROM kv WHERE key = ${contas.chaveReal(casa, KEY_CFG)}`;
  if (!rows.length) return null;
  try { return JSON.parse(rows[0].value); } catch (e) { return null; }
}

// O que o texto vira, em palavras, para a notificação do iPhone.
function frase(lido, conta) {
  const onde = lido.loja ? ' em ' + lido.loja : '';
  const parc = lido.parcelas > 1 ? ' (' + lido.parcelas + 'x de ' + dinheiro(lido.valor) + ')' : '';
  return dinheiro(lido.valorTotal) + onde + parc + ' no ' + conta.nome;
}

function lerTexto(body) {
  if (!body) return '';
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { return body; } }
  return String(body.texto || body.text || body.mensagem || '');
}

async function lancarComChave(req, res, chave) {
  const { rows } = await sql`SELECT usuario, casa FROM atalho_chaves WHERE hash = ${hashDe(chave)}`;
  if (!rows.length) {
    res.status(401).json({ ok: false, mensagem: 'Chave do Atalho inválida ou desligada. Gere outra no app (menu > Lançar pelo SMS).' });
    return;
  }
  const casa = rows[0].casa;
  const texto = lerTexto(req.body);
  const lido = lerMensagem(texto, hojeSP());
  if (lido.ignorar) {
    res.status(200).json({ ok: false, ignorado: true, mensagem: 'Nada lançado: ' + lido.ignorar });
    return;
  }
  const cfg = await lerCfg(casa);
  if (!cfg) {
    res.status(200).json({ ok: false, mensagem: 'Abra o app uma vez antes de usar o Atalho.' });
    return;
  }
  const conta = escolherConta(cfg, lido, texto);
  if (!conta) {
    res.status(200).json({ ok: false, mensagem: 'Cadastre um cartão no app antes.' });
    return;
  }
  const smsId = hashDe(texto.replace(/\s+/g, ' ').trim()).slice(0, 16);
  const itens = montarLancamentos(lido, conta, cfg, smsId);
  const primeiro = await gravarNoMes(casa, cfg, itens[0].mes, itens[0].l);
  if (primeiro === 'repetido') {
    res.status(200).json({ ok: true, lancado: false, mensagem: 'Já estava lançado: ' + frase(lido, conta) });
    return;
  }
  for (let i = 1; i < itens.length; i++) await gravarNoMes(casa, cfg, itens[i].mes, itens[i].l);
  const resumo = frase(lido, conta);
  await sql`UPDATE atalho_chaves SET usado_em = now(), ultimo = ${resumo} WHERE hash = ${hashDe(chave)}`;
  res.status(200).json({ ok: true, lancado: true, mensagem: 'Lançado: ' + resumo, mes: itens[0].mes, conta: conta.nome, valor: lido.valorTotal });
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await garantirTabela();
    const auth = String((req.headers && req.headers.authorization) || '');
    const m = auth.match(/^Bearer\s+(fin_[A-Za-z0-9_-]{20,80})\s*$/);
    if (auth) {
      if (req.method !== 'POST') { res.status(405).json({ ok: false, mensagem: 'Use o método POST.' }); return; }
      if (!m) { res.status(401).json({ ok: false, mensagem: 'Chave do Atalho em formato errado.' }); return; }
      await lancarComChave(req, res, m[1]);
      return;
    }

    const s = exigirSessao(req, res);
    if (!s) return;
    const usuario = String(s.usuario || '');
    if (req.method === 'GET') {
      const { rows } = await sql`SELECT criado_em, usado_em, ultimo FROM atalho_chaves WHERE casa = ${s.casa} AND usuario = ${usuario} ORDER BY criado_em DESC LIMIT 1`;
      res.status(200).json(rows.length
        ? { temChave: true, criadaEm: new Date(rows[0].criado_em).toISOString(), usadaEm: rows[0].usado_em ? new Date(rows[0].usado_em).toISOString() : null, ultimo: rows[0].ultimo || null }
        : { temChave: false });
      return;
    }
    if (req.method === 'POST') {
      const acao = req.body && req.body.acao;
      if (acao === 'gerar') {
        // uma chave por pessoa: gerar de novo desliga a anterior
        const chave = 'fin_' + crypto.randomBytes(24).toString('base64url');
        await sql`DELETE FROM atalho_chaves WHERE casa = ${s.casa} AND usuario = ${usuario}`;
        await sql`INSERT INTO atalho_chaves (hash, usuario, casa) VALUES (${hashDe(chave)}, ${usuario}, ${s.casa})`;
        res.status(200).json({ chave });
        return;
      }
      if (acao === 'testar') {
        const texto = lerTexto(req.body);
        const lido = lerMensagem(texto, hojeSP());
        if (lido.ignorar) { res.status(200).json({ ok: false, mensagem: 'Nada seria lançado: ' + lido.ignorar }); return; }
        const cfg = (await lerCfg(s.casa)) || { contas: [] };
        const conta = escolherConta(cfg, lido, texto);
        if (!conta) { res.status(200).json({ ok: false, mensagem: 'Cadastre um cartão no app antes.' }); return; }
        const l = montarLancamentos(lido, conta, cfg, 'teste')[0].l;
        res.status(200).json({ ok: true, mensagem: 'Seria lançado: ' + frase(lido, conta) + ', categoria ' + l.categoria + ', dia ' + lido.data.split('-').reverse().join('/') + '.', lido, conta: conta.nome });
        return;
      }
      res.status(400).json({ error: 'acao inválida' });
      return;
    }
    if (req.method === 'DELETE') {
      await sql`DELETE FROM atalho_chaves WHERE casa = ${s.casa} AND usuario = ${usuario}`;
      res.status(200).json({ ok: true });
      return;
    }
    res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    console.error('Atalho:', err && err.message);
    res.status(500).json({ ok: false, mensagem: 'Erro no servidor, tente de novo.' });
  }
};

module.exports.escolherConta = escolherConta;
