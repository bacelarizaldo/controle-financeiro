// Contas separadas: cadastro por convite, login e separação dos dados por
// casa. Roda contra um Postgres de verdade quando TEST_DATABASE_URL está
// definida (ex.: postgres://postgres@localhost:5433/postgres); sem ela,
// os testes são pulados. ATENÇÃO: apaga as tabelas kv, usuarios,
// convites e login_attempts desse banco — use um banco só de teste.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const URL_BANCO = process.env.TEST_DATABASE_URL;
const pular = URL_BANCO ? false : 'defina TEST_DATABASE_URL para rodar';

let pool;
if (URL_BANCO) {
  // Troca o @vercel/postgres por um sql`` em cima do pg, no mesmo formato.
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
process.env.GOOGLE_CLIENT_ID = 'cliente-teste.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'chave-teste';
process.env.GOOGLE_EMAILS = JSON.stringify({ 'izaldo@gmail.com': 'izaldo' });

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
async function chamar(nome, opcoes) {
  const res = resFalso();
  const headers = Object.assign({ host: 'app.exemplo.com', 'x-forwarded-for': '10.0.0.' + (++ip % 200) }, opcoes.headers || {});
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  await api(nome)({ method: opcoes.method || 'GET', query: opcoes.query || {}, body: opcoes.body, headers }, res);
  return res;
}

function cookieDe(res) {
  const sc = [].concat(res.headers['set-cookie'] || []);
  const c = sc.filter(function (x) { return x.indexOf('fin_session=') === 0 && x.indexOf('fin_session=;') !== 0; })[0];
  return c ? c.split(';')[0] : null;
}

async function entrar(usuario, senha) {
  const r = await chamar('login', { method: 'POST', body: { usuario, senha } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.corpo));
  return cookieDe(r);
}

const kv = {
  ler: function (cookie, key) { return chamar('kv', { cookie, query: { key } }); },
  gravar: function (cookie, key, valor) { return chamar('kv', { cookie, method: 'PUT', query: { key }, body: { value: JSON.stringify(valor) } }); },
  listar: function (cookie, prefix) { return chamar('kv', { cookie, query: { prefix } }); },
  lote: function (cookie, keys, prefix) { return chamar('kv', { cookie, query: { keys: keys.join(','), prefix } }); },
  apagar: function (cookie, key) { return chamar('kv', { cookie, method: 'DELETE', query: { key } }); }
};

async function convite(cookie) {
  const r = await chamar('convites', { cookie, method: 'POST' });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.corpo));
  return r.corpo.codigo;
}

let helo, davi, adm; // adm: login do Izaldo, o único que convida

test('prepara o banco com os dados atuais da casa principal', { skip: pular }, async function () {
  await pool.query('DROP TABLE IF EXISTS kv, usuarios, convites, login_attempts');
  helo = await entrar('heloisa', 'senha-da-helo');
  adm = await entrar('izaldo', 'senha-do-izaldo');
  assert.strictEqual((await kv.gravar(helo, 'fin:config', { dono: 'helo' })).statusCode, 200);
  assert.strictEqual((await kv.gravar(helo, 'fin:mes:2026-12', { dono: 'helo' })).statusCode, 200);
  // A chave da casa principal fica no banco exatamente como antes.
  const { rows } = await pool.query("SELECT key FROM kv ORDER BY key");
  assert.deepStrictEqual(rows.map(function (r) { return r.key; }), ['fin:config', 'fin:mes:2026-12']);
});

test('cookie antigo (sem casa) da Heloisa continua valendo', { skip: pular }, async function () {
  const crypto = require('crypto');
  const exp = Date.now() + 60000;
  const payload = exp + '|heloisa';
  const token = payload + '.' + crypto.createHmac('sha256', 'segredo-de-teste').update(payload).digest('hex');
  const r = await kv.ler('fin_session=' + token, 'fin:config');
  assert.strictEqual(JSON.parse(r.corpo.value).dono, 'helo');
  const payload2 = exp + '|estranho';
  const token2 = payload2 + '.' + crypto.createHmac('sha256', 'segredo-de-teste').update(payload2).digest('hex');
  assert.strictEqual((await kv.ler('fin_session=' + token2, 'fin:config')).statusCode, 401);
});

test('convite: só a casa principal gera; código errado não cria conta', { skip: pular }, async function () {
  const ruim = await chamar('cadastro', { method: 'POST', body: { convite: 'NAOEXISTE', usuario: 'davi', senha: 'senha-do-davi' } });
  assert.strictEqual(ruim.statusCode, 400);
  const semLogin = await chamar('convites', { method: 'POST' });
  assert.strictEqual(semLogin.statusCode, 401);
});

test('Davi cria conta com convite e cai numa casa vazia', { skip: pular }, async function () {
  const codigo = await convite(adm);
  assert.strictEqual((await chamar('cadastro', { query: { convite: codigo } })).corpo.ok, true);
  // nome reservado da casa principal é recusado, e o convite continua livre
  const reservado = await chamar('cadastro', { method: 'POST', body: { convite: codigo, usuario: 'Heloisa', senha: 'qualquer-senha' } });
  assert.strictEqual(reservado.statusCode, 409);
  const r = await chamar('cadastro', { method: 'POST', body: { convite: codigo, usuario: 'Davi', senha: 'senha-do-davi' } });
  assert.strictEqual(r.statusCode, 200, JSON.stringify(r.corpo));
  assert.strictEqual(r.corpo.usuario, 'davi');
  davi = cookieDe(r);
  assert.ok(davi);
  assert.strictEqual((await kv.ler(davi, 'fin:config')).statusCode, 404);
  assert.deepStrictEqual((await kv.listar(davi, 'fin:')).corpo.keys, []);
  const sessao = await chamar('session', { cookie: davi });
  assert.deepStrictEqual(sessao.corpo, { ok: true, usuario: 'davi', principal: false, admin: false, google: true });
  // convite usado não serve de novo
  const de2 = await chamar('cadastro', { method: 'POST', body: { convite: codigo, usuario: 'outro', senha: 'senha-do-outro' } });
  assert.strictEqual(de2.statusCode, 400);
});

test('usuário repetido não gasta o convite', { skip: pular }, async function () {
  const codigo = await convite(adm);
  const r = await chamar('cadastro', { method: 'POST', body: { convite: codigo, usuario: 'davi', senha: 'outra-senha-1' } });
  assert.strictEqual(r.statusCode, 409);
  assert.strictEqual((await chamar('cadastro', { query: { convite: codigo } })).corpo.ok, true);
});

test('dados de cada casa ficam separados', { skip: pular }, async function () {
  assert.strictEqual((await kv.gravar(davi, 'fin:config', { dono: 'davi' })).statusCode, 200);
  assert.strictEqual((await kv.gravar(davi, 'fin:mes:2027-01', { dono: 'davi' })).statusCode, 200);
  assert.strictEqual(JSON.parse((await kv.ler(davi, 'fin:config')).corpo.value).dono, 'davi');
  assert.strictEqual(JSON.parse((await kv.ler(helo, 'fin:config')).corpo.value).dono, 'helo');
  assert.deepStrictEqual((await kv.listar(helo, 'fin:')).corpo.keys, ['fin:config', 'fin:mes:2026-12']);
  assert.deepStrictEqual((await kv.listar(helo, '')).corpo.keys, ['fin:config', 'fin:mes:2026-12']);
  assert.deepStrictEqual((await kv.listar(davi, 'fin:')).corpo.keys, ['fin:config', 'fin:mes:2027-01']);
  const lote = (await kv.lote(davi, ['fin:config', 'fin:mes:2026-12'], 'fin:mes:')).corpo;
  assert.deepStrictEqual(Object.keys(lote.items), ['fin:config']);
  assert.strictEqual(JSON.parse(lote.items['fin:config'].value).dono, 'davi');
  assert.deepStrictEqual(lote.keys, ['fin:mes:2027-01']);
  // Davi apagar "fin:config" só apaga o dele
  await kv.apagar(davi, 'fin:config');
  assert.strictEqual(JSON.parse((await kv.ler(helo, 'fin:config')).corpo.value).dono, 'helo');
  // o Izaldo continua vendo os dados da Heloisa
  const iza = await entrar('izaldo', 'senha-do-izaldo');
  assert.strictEqual(JSON.parse((await kv.ler(iza, 'fin:config')).corpo.value).dono, 'helo');
});

test('ninguém alcança outra casa pelo nome da chave', { skip: pular }, async function () {
  const { rows } = await pool.query("SELECT key FROM kv WHERE key LIKE 'c:%' LIMIT 1");
  const chaveDoDavi = rows[0].key;
  assert.strictEqual((await kv.ler(helo, chaveDoDavi)).statusCode, 400);
  assert.strictEqual((await kv.gravar(helo, chaveDoDavi, 1)).statusCode, 400);
  assert.strictEqual((await kv.apagar(helo, chaveDoDavi)).statusCode, 400);
  assert.strictEqual((await kv.ler(davi, 'c:principal:fin:config')).statusCode, 400);
  assert.deepStrictEqual((await kv.listar(helo, 'c:')).corpo.keys, []);
  assert.deepStrictEqual(Object.keys((await kv.lote(helo, [chaveDoDavi])).corpo.items), []);
  // cookie adulterado para outra casa não vale
  const adulterado = davi.replace(/\|[^|.]+\./, '|principal.');
  assert.strictEqual((await kv.ler(adulterado, 'fin:config')).statusCode, 401);
});

test('Davi entra de novo com usuário e senha, mas não convida', { skip: pular }, async function () {
  const c = await entrar('DAVI', 'senha-do-davi');
  assert.strictEqual(JSON.parse((await kv.ler(c, 'fin:mes:2027-01')).corpo.value).dono, 'davi');
  assert.strictEqual((await chamar('convites', { cookie: c, method: 'POST' })).statusCode, 403);
  assert.strictEqual((await chamar('login', { method: 'POST', body: { usuario: 'davi', senha: 'errada-123' } })).statusCode, 401);
});

test('Google: e-mail novo com convite cria conta; depois entra sem convite', { skip: pular }, async function () {
  const codigo = await convite(adm);
  const tokenDe = function (email) {
    const b = function (o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); };
    return b({}) + '.' + b({ iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, email, email_verified: true, exp: Math.floor(Date.now() / 1000) + 300 }) + '.x';
  };
  async function viaGoogle(email, conviteCod) {
    global.fetch = async function () { return { ok: true, json: async function () { return { id_token: tokenDe(email) }; } }; };
    const ini = await chamar('google-inicio', { query: conviteCod ? { convite: conviteCod } : {} });
    const estado = /fin_google=([^;]+)/.exec(ini.headers['set-cookie'][0])[1];
    let cookie = 'fin_google=' + estado;
    const cc = /fin_convite=([^;]*)/.exec(ini.headers['set-cookie'][1]);
    if (cc && cc[1]) cookie += '; fin_convite=' + cc[1];
    const res = resFalso();
    await api('google-retorno')({ query: { code: 'c', state: estado }, headers: { host: 'app.exemplo.com', cookie } }, res);
    return res;
  }
  const semConvite = await viaGoogle('davi.produtora@gmail.com');
  assert.strictEqual(semConvite.headers.location, '/?login=google-negado');
  const novo = await viaGoogle('davi.produtora@gmail.com', codigo);
  assert.strictEqual(novo.headers.location, '/');
  const c1 = cookieDe(novo);
  assert.deepStrictEqual((await chamar('session', { cookie: c1 })).corpo, { ok: true, usuario: 'davi.produtora', principal: false, admin: false, google: true });
  await kv.gravar(c1, 'fin:config', { dono: 'davi-google' });
  const deNovo = await viaGoogle('davi.produtora@gmail.com');
  const c2 = cookieDe(deNovo);
  assert.strictEqual(JSON.parse((await kv.ler(c2, 'fin:config')).corpo.value).dono, 'davi-google');
  // convite já usado não cria outra conta para outro e-mail
  const outro = await viaGoogle('alguem@gmail.com', codigo);
  assert.strictEqual(outro.headers.location, '/?login=convite-invalido');
  // o Izaldo pelo Google continua na casa principal
  const iza = cookieDe(await viaGoogle('izaldo@gmail.com'));
  assert.strictEqual(JSON.parse((await kv.ler(iza, 'fin:config')).corpo.value).dono, 'helo');
});

test.after(async function () { if (pool) await pool.end(); });

test('link para várias pessoas aceita até o limite e lista quem entrou', { skip: pular }, async function () {
  const r = await chamar('convites', { cookie: adm, method: 'POST', body: { vagas: 2 } });
  assert.strictEqual(r.corpo.vagas, 2);
  const codigo = r.corpo.codigo;
  const criar = function (u) { return chamar('cadastro', { method: 'POST', body: { convite: codigo, usuario: u, senha: 'senha-' + u + '-123' } }); };
  const a = await criar('ana'); const b = await criar('bia'); const c = await criar('caio');
  assert.deepStrictEqual([a.statusCode, b.statusCode, c.statusCode], [200, 200, 400]);
  // cada um numa casa diferente
  await kv.gravar(cookieDe(a), 'fin:config', { dono: 'ana' });
  assert.strictEqual((await kv.ler(cookieDe(b), 'fin:config')).statusCode, 404);
  const lista = (await chamar('convites', { cookie: adm })).corpo.convites.filter(function (x) { return x.codigo === codigo; })[0];
  assert.deepStrictEqual([lista.usos, lista.vagas, lista.pessoas], [2, 2, ['ana', 'bia']]);
});

test('só o login do Izaldo convida e usa a leitura por IA', { skip: pular }, async function () {
  process.env.ANTHROPIC_API_KEY = '';
  const iza = await entrar('izaldo', 'senha-do-izaldo');
  assert.strictEqual((await chamar('read-receipt', { cookie: davi, method: 'POST', body: {} })).statusCode, 403);
  assert.strictEqual((await chamar('read-receipt', { cookie: helo, method: 'POST', body: {} })).statusCode, 403);
  // o do Izaldo passa dessa barreira (aqui para na falta de chave)
  assert.notStrictEqual((await chamar('read-receipt', { cookie: iza, method: 'POST', body: {} })).statusCode, 403);
  assert.strictEqual((await chamar('convites', { cookie: helo, method: 'POST' })).statusCode, 403);
  assert.strictEqual((await chamar('convites', { cookie: iza, method: 'POST' })).statusCode, 200);
  assert.strictEqual((await chamar('session', { cookie: helo })).corpo.admin, false);
  assert.strictEqual((await chamar('session', { cookie: iza })).corpo.admin, true);
});

test('conta criada com senha liga o Google e depois entra por ele', { skip: pular }, async function () {
  const b = function (o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); };
  const tokenDe = function (email) { return b({}) + '.' + b({ iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, email, email_verified: true, exp: Math.floor(Date.now() / 1000) + 300 }) + '.x'; };
  async function google(email, sessaoCookie, ligar) {
    global.fetch = async function () { return { ok: true, json: async function () { return { id_token: tokenDe(email) }; } }; };
    const ini = await chamar('google-inicio', { cookie: sessaoCookie, query: ligar ? { ligar: '1' } : {} });
    const sc = ini.headers['set-cookie'];
    const estado = /fin_google=([^;]+)/.exec(sc[0])[1];
    let cookie = 'fin_google=' + estado + (/fin_ligar=1/.test(sc[2]) ? '; fin_ligar=1' : '') + (sessaoCookie ? '; ' + sessaoCookie : '');
    const res = resFalso();
    await api('google-retorno')({ query: { code: 'c', state: estado }, headers: { host: 'app.exemplo.com', cookie } }, res);
    return res;
  }
  // davi (criado com senha) tenta o Google sem ligar: não entra
  assert.strictEqual((await google('davi.pessoal@gmail.com')).headers.location, '/?login=google-negado');
  // liga a partir da própria conta
  assert.strictEqual((await google('davi.pessoal@gmail.com', davi, true)).headers.location, '/?login=google-ligado');
  const entrou = await google('davi.pessoal@gmail.com');
  assert.strictEqual(entrou.headers.location, '/');
  const c = cookieDe(entrou);
  assert.strictEqual((await chamar('session', { cookie: c })).corpo.usuario, 'davi');
  // Google já usado por outra conta, ou o do Izaldo: recusado
  assert.strictEqual((await google('davi.produtora@gmail.com', davi, true)).headers.location, '/?login=google-em-uso');
  assert.strictEqual((await google('izaldo@gmail.com', davi, true)).headers.location, '/?login=google-em-uso');
  // a casa principal não liga Google por aqui (sem cookie de ligar)
  assert.strictEqual((await google('outro@gmail.com', helo, true)).headers.location, '/?login=google-negado');
});
