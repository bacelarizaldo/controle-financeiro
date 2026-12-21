// Lançar pelo SMS (app Atalhos do iPhone). A leitura do texto roda sempre;
// a parte que grava no banco só roda com TEST_DATABASE_URL (ex.:
// postgres://postgres@localhost:5432/teste), como em contas.test.js.
// ATENÇÃO: apaga as tabelas kv, usuarios, convites, login_attempts e
// atalho_chaves desse banco — use um banco só de teste.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { lerMensagem } = require('../api/_sms');

const HOJE = '2026-12-21';

// ---------- leitura do texto ----------
const casos = [
  ['Itau: Compra aprovada no seu cartao final 1234 de R$ 45,90 em 21/12, as 14:32, local: PADARIA REAL LTDA.',
    { tipo: 'cartao', valor: 45.9, loja: 'Padaria Real Ltda', final: '1234', data: '2026-12-21' }],
  ['ITAUCARD: Compra aprovada no cartao AZUL VISA INFINITE final 1234, valor R$ 1.245,90, em 20/12 as 14h32, MAGAZINE LUIZA.',
    { tipo: 'cartao', valor: 1245.9, loja: 'Magazine Luiza', final: '1234', data: '2026-12-20' }],
  ['Itau Personnalite: Cartao final 1234 COMPRA APROVADA 21/12 14:32 R$ 45,90 Local: DROGASIL.',
    { tipo: 'cartao', valor: 45.9, loja: 'Drogasil', final: '1234' }],
  ['NuBank: Compra de R$ 45,90 APROVADA em IFOOD *RESTAURANTE para o cartão com final 9876.',
    { tipo: 'cartao', valor: 45.9, loja: 'Ifood *Restaurante', final: '9876' }],
  ['Compra aprovada no cartao final 9876 de R$ 89,00 em UBER *TRIP. Nubank',
    { tipo: 'cartao', valor: 89, loja: 'Uber *Trip', final: '9876' }],
  ['Nubank: Voce enviou um Pix de R$ 120,00 para MARIA DA SILVA em 21/12.',
    { tipo: 'pix', valor: 120, loja: 'Maria Da Silva' }],
  ['ITAU: Transferencia Pix realizada de R$ 1.500,00 para CONDOMINIO EDIFICIO SOL em 21/12 as 09:10.',
    { tipo: 'pix', valor: 1500, loja: 'Condominio Edificio Sol' }],
  ['Itaú Cartões: compra aprovada R$ 300,00 em 3x no cartão final 5678 em AMAZON BR em 21/12 às 10:01.',
    { tipo: 'cartao', valor: 100, valorTotal: 300, parcelas: 3, loja: 'Amazon BR' }],
  ['Compra aprovada: 4x de R$ 50,00 no cartao final 1234 em RENNER.',
    { tipo: 'cartao', valor: 50, valorTotal: 200, parcelas: 4, loja: 'Renner' }],
  ['Compra aprovada no cartao final 1234 de R$ 80,00 em 28/12 LOJA X',
    { data: '2026-12-28' }]
];
casos.forEach(function (c, i) {
  test('lê o SMS ' + (i + 1), function () {
    const r = lerMensagem(c[0], HOJE);
    Object.keys(c[1]).forEach(function (k) { assert.strictEqual(r[k], c[1][k], k + ' em: ' + c[0] + ' → ' + JSON.stringify(r)); });
  });
});

test('o que não é gasto não é lançado', function () {
  [
    'Itau: Voce recebeu um Pix de R$ 300,00 de FULANO.',
    'Nubank: Compra de R$ 45,90 NAO APROVADA em LOJA X.',
    'Seu codigo de verificacao Nubank: 123456',
    'Estorno de R$ 45,90 da compra em LOJA X no cartao final 1234.',
    'Itau: a fatura do seu cartao final 1234 fechou. Valor R$ 2.300,00, vence em 10/01.',
    'Pix agendado de R$ 100,00 para FULANO em 25/12.',
    'Oi, tudo bem? Chego às 19h.'
  ].forEach(function (t) { assert.ok(lerMensagem(t, HOJE).ignorar, t); });
});

test('compra de 28/12 lida em janeiro é do ano anterior', function () {
  assert.strictEqual(lerMensagem('Compra aprovada no cartao final 1234 de R$ 10,00 em 28/12 LOJA', '2027-01-03').data, '2026-12-28');
});

// ---------- gravando no banco ----------
const URL_BANCO = process.env.TEST_DATABASE_URL;
const pular = URL_BANCO ? false : 'defina TEST_DATABASE_URL para rodar';
let pool;
if (URL_BANCO) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: URL_BANCO });
  const sql = async function (partes) {
    const valores = Array.prototype.slice.call(arguments, 1);
    let texto = partes[0];
    for (let i = 1; i < partes.length; i++) texto += '$' + i + partes[i];
    const r = await pool.query(texto, valores);
    return { rows: r.rows };
  };
  const caminho = require.resolve('@vercel/postgres');
  require.cache[caminho] = { id: caminho, filename: caminho, loaded: true, exports: { sql } };
}
process.env.SESSION_SECRET = 'segredo-de-teste';
process.env.EXIGIR_LOGIN = '1';
process.env.APP_USERS = JSON.stringify({ heloisa: 'senha-da-helo', izaldo: 'senha-do-izaldo' });

const api = function (n) { return require(path.join('..', 'api', n)); };
function resFalso() {
  const r = { statusCode: 200, headers: {}, corpo: null };
  r.setHeader = function (k, v) { r.headers[k.toLowerCase()] = v; };
  r.status = function (c) { r.statusCode = c; return r; };
  r.json = function (o) { r.corpo = o; return r; };
  r.end = function () { return r; };
  return r;
}
let ip = 0;
async function chamar(nome, o) {
  const res = resFalso();
  const headers = Object.assign({ host: 'app.exemplo.com', 'x-forwarded-for': '10.1.0.' + (++ip % 200) }, o.headers || {});
  if (o.cookie) headers.cookie = o.cookie;
  await api(nome)({ method: o.method || 'GET', query: o.query || {}, body: o.body, headers }, res);
  return res;
}
function cookieDe(res) {
  const c = [].concat(res.headers['set-cookie'] || []).filter(function (x) { return x.indexOf('fin_session=') === 0 && x.indexOf('fin_session=;') !== 0; })[0];
  return c ? c.split(';')[0] : null;
}
async function entrar(usuario, senha) {
  const r = await chamar('login', { method: 'POST', body: { usuario, senha } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.corpo));
  return cookieDe(r);
}
async function lerKv(cookie, key) {
  const r = await chamar('kv', { cookie, query: { key } });
  return r.statusCode === 200 ? JSON.parse(r.corpo.value) : null;
}
function sms(chave, texto) {
  return chamar('atalho', { method: 'POST', headers: { authorization: 'Bearer ' + chave }, body: { texto } });
}

let helo, adm, davi, chaveHelo, chaveDavi;

test('prepara: Heloisa com dois cartões e um mês já aberto', { skip: pular }, async function () {
  await pool.query('DROP TABLE IF EXISTS kv, usuarios, convites, login_attempts, atalho_chaves');
  helo = await entrar('heloisa', 'senha-da-helo');
  adm = await entrar('izaldo', 'senha-do-izaldo');
  const cfg = { contas: [{ id: 'azul', nome: 'Cartão Azul', tipo: 'cartao', sms: '1234, itau' }, { id: 'ultravioleta', nome: 'Cartão Ultravioleta', tipo: 'cartao', sms: 'nubank' }, { id: 'pix', nome: 'Pix', tipo: 'pix' }],
    entradasFixas: [], contasFixas: [{ id: 'f1', nome: 'Aluguel', dia: 15, valor: 3200, categoria: 'Moradia' }] };
  await chamar('kv', { cookie: helo, method: 'PUT', query: { key: 'fin:config' }, body: { value: JSON.stringify(cfg) } });
  await chamar('kv', { cookie: helo, method: 'PUT', query: { key: 'fin:mes:2026-12' }, body: { value: JSON.stringify({ entradas: [], fixas: [], lancamentos: [{ id: 'a1', data: '2026-12-02', descricao: 'Mercado', categoria: 'Mercado', valor: 100, conta: 'pix' }] }) } });
});

test('sem chave não lança; criar chave mostra ela uma vez', { skip: pular }, async function () {
  assert.strictEqual((await chamar('atalho', { cookie: helo })).corpo.temChave, false);
  assert.strictEqual((await sms('fin_' + 'x'.repeat(32), 'Compra aprovada R$ 10,00')).statusCode, 401);
  assert.strictEqual((await chamar('atalho', { method: 'POST', body: { acao: 'gerar' } })).statusCode, 401);
  const r = await chamar('atalho', { cookie: helo, method: 'POST', body: { acao: 'gerar' } });
  chaveHelo = r.corpo.chave;
  assert.match(chaveHelo, /^fin_/);
  const { rows } = await pool.query('SELECT hash FROM atalho_chaves');
  assert.strictEqual(rows.length, 1);
  assert.notStrictEqual(rows[0].hash, chaveHelo); // no banco fica só o hash
});

test('SMS do Itaú entra no Cartão Azul, sem apagar o que já havia', { skip: pular }, async function () {
  const r = await sms(chaveHelo, 'Itau: Compra aprovada no seu cartao final 1234 de R$ 45,90 em 21/12, as 14:32, local: DROGASIL.');
  assert.strictEqual(r.corpo.lancado, true, JSON.stringify(r.corpo));
  assert.strictEqual(r.corpo.mensagem, 'Lançado: R$ 45,90 em Drogasil no Cartão Azul');
  const m = await lerKv(helo, 'fin:mes:2026-12');
  assert.strictEqual(m.lancamentos.length, 2);
  const l = m.lancamentos[1];
  assert.deepStrictEqual([l.conta, l.valor, l.descricao, l.categoria, l.data, l.origem], ['azul', 45.9, 'Drogasil', 'Saúde', '2026-12-21', 'sms']);
  // o mesmo SMS de novo não duplica
  const de2 = await sms(chaveHelo, 'Itau: Compra aprovada no seu cartao final 1234 de R$ 45,90 em 21/12, as 14:32, local: DROGASIL.');
  assert.strictEqual(de2.corpo.lancado, false);
  assert.strictEqual((await lerKv(helo, 'fin:mes:2026-12')).lancamentos.length, 2);
});

test('Nubank vai para o Ultravioleta; Pix vai para Pix; parcelado cria os meses seguintes', { skip: pular }, async function () {
  assert.strictEqual((await sms(chaveHelo, 'Nubank: Compra de R$ 89,00 APROVADA em UBER *TRIP para o cartão com final 9876.')).corpo.conta, 'Cartão Ultravioleta');
  assert.strictEqual((await sms(chaveHelo, 'Nubank: Voce enviou um Pix de R$ 120,00 para MARIA DA SILVA em 21/12.')).corpo.conta, 'Pix');
  const p = await sms(chaveHelo, 'Itau: compra aprovada R$ 300,00 em 3x no cartao final 1234 em AMAZON BR em 21/12.');
  assert.strictEqual(p.corpo.mensagem, 'Lançado: R$ 300,00 em Amazon BR (3x de R$ 100,00) no Cartão Azul');
  const jan = await lerKv(helo, 'fin:mes:2027-01');
  const fev = await lerKv(helo, 'fin:mes:2027-02');
  assert.strictEqual(jan.lancamentos[0].descricao, 'Amazon BR (2/3)');
  assert.strictEqual(fev.lancamentos[0].descricao, 'Amazon BR (3/3)');
  // mês novo nasce com as contas fixas, como no app
  assert.strictEqual(jan.fixas[0].nome, 'Aluguel');
  const dez = await lerKv(helo, 'fin:mes:2026-12');
  assert.strictEqual(dez.lancamentos.length, 5);
});

test('Pix recebido e testar não gravam nada', { skip: pular }, async function () {
  const r = await sms(chaveHelo, 'Itau: Voce recebeu um Pix de R$ 300,00 de FULANO.');
  assert.strictEqual(r.corpo.ignorado, true);
  const t = await chamar('atalho', { cookie: helo, method: 'POST', body: { acao: 'testar', texto: 'Compra aprovada no cartao final 1234 de R$ 12,00 em PADARIA' } });
  assert.match(t.corpo.mensagem, /^Seria lançado: R\$ 12,00 em Padaria no Cartão Azul/);
  assert.strictEqual((await lerKv(helo, 'fin:mes:2026-12')).lancamentos.length, 5);
});

test('convidado lança só na casa dele; chave nova desliga a antiga', { skip: pular }, async function () {
  const c = await chamar('convites', { cookie: adm, method: 'POST' });
  const r = await chamar('cadastro', { method: 'POST', body: { convite: c.corpo.codigo, usuario: 'davi', senha: 'senha-do-davi' } });
  davi = cookieDe(r);
  // antes de abrir o app não há cartões: avisa e não grava
  chaveDavi = (await chamar('atalho', { cookie: davi, method: 'POST', body: { acao: 'gerar' } })).corpo.chave;
  assert.match((await sms(chaveDavi, 'Compra aprovada no cartao final 1111 de R$ 30,00 em PADARIA')).corpo.mensagem, /Abra o app/);
  await chamar('kv', { cookie: davi, method: 'PUT', query: { key: 'fin:config' }, body: { value: JSON.stringify({ contas: [{ id: 'cartao1', nome: 'Meu cartão', tipo: 'cartao' }, { id: 'pix', nome: 'Pix', tipo: 'pix' }], entradasFixas: [], contasFixas: [] }) } });
  const ok = await sms(chaveDavi, 'Compra aprovada no cartao final 1111 de R$ 30,00 em 21/12 PADARIA DO DAVI');
  assert.strictEqual(ok.corpo.conta, 'Meu cartão');
  assert.strictEqual((await lerKv(davi, 'fin:mes:2026-12')).lancamentos.length, 1);
  assert.strictEqual((await lerKv(helo, 'fin:mes:2026-12')).lancamentos.length, 5);
  const nova = (await chamar('atalho', { cookie: davi, method: 'POST', body: { acao: 'gerar' } })).corpo.chave;
  assert.strictEqual((await sms(chaveDavi, 'Compra aprovada R$ 10,00 em LOJA')).statusCode, 401);
  assert.strictEqual((await sms(nova, 'Compra aprovada no cartao de R$ 10,00 em 21/12 LOJA NOVA')).corpo.lancado, true);
  // a chave da Heloisa continua valendo
  assert.strictEqual((await chamar('atalho', { cookie: helo })).corpo.temChave, true);
  await chamar('atalho', { cookie: davi, method: 'DELETE' });
  assert.strictEqual((await sms(nova, 'Compra aprovada R$ 10,00 em LOJA')).statusCode, 401);
});

test.after(async function () { if (pool) await pool.end(); });
