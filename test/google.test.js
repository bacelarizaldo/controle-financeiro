// Testes do "Continuar com o Google" (api/google-inicio.js e
// api/google-retorno.js), sem rede: o fetch para o Google é simulado.
const test = require('node:test');
const assert = require('node:assert');

process.env.SESSION_SECRET = 'segredo-de-teste';
process.env.GOOGLE_CLIENT_ID = 'cliente-teste.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'chave-teste';
process.env.GOOGLE_EMAILS = JSON.stringify({ 'Heloisa@Gmail.com': 'heloisa' });

const inicio = require('../api/google-inicio');
const retorno = require('../api/google-retorno');
const { autenticado } = require('../api/_auth');
const contas = require('../api/_contas');
// Sem banco nestes testes: nenhum e-mail tem conta criada por convite.
contas.contaPorGoogle = async function () { return null; };

function resFalso() {
  const r = { statusCode: 200, headers: {}, ended: false };
  r.setHeader = function (k, v) { r.headers[k.toLowerCase()] = v; };
  r.end = function () { r.ended = true; };
  return r;
}

function idToken(dados) {
  const b = function (o) { return Buffer.from(JSON.stringify(o)).toString('base64url'); };
  return b({ alg: 'RS256' }) + '.' + b(dados) + '.assinatura';
}

function googleResponde(dados) {
  global.fetch = async function (url, opts) {
    assert.strictEqual(url, 'https://oauth2.googleapis.com/token');
    const corpo = new URLSearchParams(opts.body);
    assert.strictEqual(corpo.get('redirect_uri'), 'https://app.exemplo.com/api/google-retorno');
    return { ok: true, json: async function () { return { id_token: idToken(dados) }; } };
  };
}

const tokenBom = {
  iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID,
  email: 'heloisa@gmail.com', email_verified: true, exp: Math.floor(Date.now() / 1000) + 300
};

async function comecar(lembrar) {
  const res = resFalso();
  await inicio({ query: lembrar ? { lembrar: '1' } : {}, headers: { host: 'app.exemplo.com' } }, res);
  const estado = /fin_google=([^;]+)/.exec(res.headers['set-cookie'])[1];
  return { res, estado };
}

async function voltar(estado, cookieEstado, extra) {
  const res = resFalso();
  await retorno({
    query: Object.assign({ code: 'codigo', state: estado }, extra || {}),
    headers: { host: 'app.exemplo.com', cookie: 'fin_google=' + cookieEstado }
  }, res);
  return res;
}

test('início manda para o Google com o endereço de volta certo', async function () {
  const { res, estado } = await comecar(false);
  assert.strictEqual(res.statusCode, 302);
  const url = new URL(res.headers.location);
  assert.strictEqual(url.host, 'accounts.google.com');
  assert.strictEqual(url.searchParams.get('redirect_uri'), 'https://app.exemplo.com/api/google-retorno');
  assert.strictEqual(url.searchParams.get('state'), estado);
});

test('e-mail liberado entra e recebe o cookie de sessão', async function () {
  googleResponde(tokenBom);
  const { estado } = await comecar(true);
  const res = await voltar(estado, estado);
  assert.strictEqual(res.headers.location, '/');
  const sessao = res.headers['set-cookie'].filter(function (c) { return c.indexOf('fin_session=') === 0; })[0];
  assert.ok(sessao && /Max-Age=/.test(sessao), 'lembrar de mim vira cookie persistente');
  const valor = /fin_session=([^;]+)/.exec(sessao)[1];
  assert.strictEqual(autenticado({ headers: { cookie: 'fin_session=' + valor } }), 'heloisa');
});

test('e-mail fora da lista e sem convite é recusado', async function () {
  googleResponde(Object.assign({}, tokenBom, { email: 'outra@gmail.com' }));
  const { estado } = await comecar(false);
  const res = await voltar(estado, estado);
  assert.strictEqual(res.headers.location, '/?login=google-negado');
  assert.ok(!res.headers['set-cookie'].some(function (c) { return c.indexOf('fin_session=') === 0; }));
});

test('e-mail não verificado é recusado', async function () {
  googleResponde(Object.assign({}, tokenBom, { email_verified: false }));
  const { estado } = await comecar(false);
  const res = await voltar(estado, estado);
  assert.strictEqual(res.headers.location, '/?login=google-negado');
});

test('token de outro cliente dá erro', async function () {
  googleResponde(Object.assign({}, tokenBom, { aud: 'outro' }));
  const { estado } = await comecar(false);
  const res = await voltar(estado, estado);
  assert.strictEqual(res.headers.location, '/?login=google-erro');
});

test('state diferente do cookie não entra (nem chama o Google)', async function () {
  global.fetch = async function () { throw new Error('não deveria chamar'); };
  const { estado } = await comecar(false);
  const res = await voltar(estado, 'outro-estado.0');
  assert.strictEqual(res.headers.location, '/?login=google-expirou');
});

test('cancelar na tela do Google volta com aviso', async function () {
  const { estado } = await comecar(false);
  const res = await voltar(estado, estado, { error: 'access_denied', code: undefined });
  assert.strictEqual(res.headers.location, '/?login=google-cancelado');
});
