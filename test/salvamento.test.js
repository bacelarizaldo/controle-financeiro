// Salvamento com versão (index.html): apagar um item tem que apagar de
// verdade, e a junção só deve entrar quando outro aparelho salvou mesmo.
// O código mora dentro do index.html, então o teste recorta aquele trecho.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ini = html.indexOf('  async function sget(k){');
const fim = html.indexOf('  var avisoJuncao=null;');
assert.ok(ini > 0 && fim > ini, 'trecho de salvamento não encontrado no index.html');

// servidor de mentira com a mesma regra de versão do api/kv.js
function novoApp(inicial) {
  const banco = { value: JSON.stringify(inicial), version: 1 };
  const conta = { juncoes: 0, erros: 0 };
  const espera = () => new Promise((r) => setTimeout(r, 5));
  const storage = {
    get: async (k) => { await espera(); return { key: k, value: banco.value, version: banco.version }; },
    set: async (k, v, base) => {
      await espera();
      if (banco.fora) return null;
      if (base !== banco.version) return { conflict: true, value: banco.value, version: banco.version };
      banco.value = v; banco.version++;
      return { key: k, value: v, version: banco.version };
    }
  };
  const app = new Function('window', 'avisarJuncao', 'toast',
    'var pre=null;\n' + html.slice(ini, fim) + '\nreturn {sget:sget,sset:sset,trocarLista:trocarLista};'
  )({ storage }, () => conta.juncoes++, () => conta.erros++);
  const ids = () => JSON.parse(banco.value).map((x) => x.id).join(',');
  const outroAparelho = (lista) => { banco.value = JSON.stringify(lista); banco.version++; };
  return { app, banco, conta, ids, outroAparelho };
}
const tirar = (app, lista, id) => app.trocarLista(lista, lista.filter((x) => x.id !== id));

test('apagar um item da lista apaga no servidor, sem aviso de outro aparelho', async () => {
  const { app, conta, ids } = novoApp([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  const jobs = await app.sget('k');
  tirar(app, jobs, 'b');
  assert.equal(await app.sset('k', jobs), true);
  assert.equal(ids(), 'a,c');
  assert.equal(conta.juncoes, 0);
});

test('apagar mantém o que outro aparelho acrescentou', async () => {
  const { app, conta, ids, outroAparelho } = novoApp([{ id: 'a' }, { id: 'b' }]);
  const jobs = await app.sget('k');
  outroAparelho([{ id: 'a' }, { id: 'b' }, { id: 'novo' }]);
  tirar(app, jobs, 'a');
  await app.sset('k', jobs);
  assert.equal(ids(), 'b,novo');
  assert.equal(conta.juncoes, 1);
});

test('lançar e apagar logo em seguida não traz o item de volta', async () => {
  const { app, conta, ids } = novoApp([{ id: 'a' }]);
  const jobs = await app.sget('k');
  jobs.push({ id: 'b' });
  const p1 = app.sset('k', jobs);
  await new Promise((r) => setTimeout(r, 2)); // o primeiro já saiu
  tirar(app, jobs, 'b');
  await Promise.all([p1, app.sset('k', jobs)]);
  assert.equal(ids(), 'a');
  assert.equal(conta.juncoes, 0);
});

test('nenhuma lista salva é trocada por um array novo', () => {
  const ruins = html.match(/\b(jobs|financ|investimentos)=\1\.(filter|concat|map|slice)\(/g);
  assert.equal(ruins, null, 'use trocarLista(lista, nova)');
});
