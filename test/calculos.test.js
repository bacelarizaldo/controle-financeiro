// Testes dos cálculos financeiros. Rodar com: npm test  (Node 18+, sem dependências)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calculos.js');

// ---------- parcelas ----------
test('detectaParcela lê "(3/10)" e "3/10" no fim da descrição', () => {
  assert.deepEqual(C.detectaParcela('Geladeira (3/10)'), { atual: 3, total: 10 });
  assert.deepEqual(C.detectaParcela('Geladeira 03/10'), { atual: 3, total: 10 });
  assert.deepEqual(C.detectaParcela('Sofá ( 1 / 12 )'), { atual: 1, total: 12 });
});

test('detectaParcela recusa parcelas impossíveis', () => {
  assert.equal(C.detectaParcela('Mercado'), null);
  assert.equal(C.detectaParcela('Compra (11/10)'), null); // atual > total
  assert.equal(C.detectaParcela('Compra (0/10)'), null);
  assert.equal(C.detectaParcela('Compra (1/72)'), null);  // mais de 60
  assert.equal(C.detectaParcela(null), null);
});

test('nomeSemParcela tira só o sufixo da parcela', () => {
  assert.equal(C.nomeSemParcela('Geladeira (3/10)'), 'Geladeira');
  assert.equal(C.nomeSemParcela('Mercado'), 'Mercado');
});

test('parcelaDoTexto entende os formatos por extenso', () => {
  assert.deepEqual(C.parcelaDoTexto('TV Parcela 2 de 5'), { atual: 2, total: 5, nome: 'TV' });
  assert.deepEqual(C.parcelaDoTexto('TV - Parc. 01/02'), { atual: 1, total: 2, nome: 'TV' });
  assert.deepEqual(C.parcelaDoTexto('Notebook em 3x'), { atual: 1, total: 3, nome: 'Notebook' });
  assert.equal(C.parcelaDoTexto('Notebook 1x'), null); // à vista
  assert.equal(C.parcelaDoTexto('Padaria'), null);
});

test('parcelasFuturas gera as que faltam, mês a mês, com o nome certo', () => {
  const base = { descricao: 'Geladeira (3/5)', data: '2026-11-10' };
  assert.deepEqual(C.parcelasFuturas(base, { atual: 3, total: 5 }, '2026-11'), [
    { mes: '2026-12', data: '2026-12-10', descricao: 'Geladeira (4/5)' },
    { mes: '2027-01', data: '2027-01-10', descricao: 'Geladeira (5/5)' },
  ]);
});

test('parcelasFuturas não gera nada na última parcela ou à vista', () => {
  assert.deepEqual(C.parcelasFuturas({ descricao: 'X (5/5)', data: '2026-01-01' }, { atual: 5, total: 5 }, '2026-01'), []);
  assert.deepEqual(C.parcelasFuturas({ descricao: 'X', data: '2026-01-01' }, null, '2026-01'), []);
});

test('somaMesesData segura o dia no fim do mês e vira o ano', () => {
  assert.equal(C.somaMesesData('2026-01-31', 1), '2026-02-28');
  assert.equal(C.somaMesesData('2028-01-31', 1), '2028-02-29'); // bissexto
  assert.equal(C.somaMesesData('2026-12-15', 2), '2027-02-15');
  assert.equal(C.somaMesesData('2026-01-15', -1), '2025-12-15');
});

test('proxId e antId viram o ano', () => {
  assert.equal(C.proxId('2026-12'), '2027-01');
  assert.equal(C.antId('2027-01'), '2026-12');
});

// ---------- gastos repetidos ----------
test('mesmoGasto ignora acento, caixa e pontuação', () => {
  const a = { conta: 'nubank', valor: 50, descricao: 'Padaria São João', data: '2026-12-01' };
  const b = { conta: 'nubank', valor: 50, descricao: 'PADARIA SAO JOAO.', data: '2026-12-01' };
  assert.equal(C.mesmoGasto(a, b), true);
  assert.equal(C.mesmoGasto(a, { ...b, data: '2026-12-02' }), false); // à vista: data diferente
  assert.equal(C.mesmoGasto(a, { ...b, conta: 'itau' }), false);
  assert.equal(C.mesmoGasto(a, { ...b, valor: 50.01 }), false);
});

test('mesmoGasto em parcelas compara o número da parcela, não a data', () => {
  const a = { conta: 'nubank', valor: 100, descricao: 'TV (2/10)', data: '2026-12-05' };
  assert.equal(C.mesmoGasto(a, { ...a, data: '2026-12-20' }), true);
  assert.equal(C.mesmoGasto(a, { ...a, descricao: 'TV (3/10)' }), false);
  assert.equal(C.gastoRepetido([a], { ...a, data: '2026-12-20' }), true);
});

// ---------- faturas de cartão ----------
const mesCartao = {
  lancamentos: [
    { conta: 'nubank', valor: 300 },
    { conta: 'nubank', valor: 200.5 },
    { conta: 'nubank', valor: -50, tipo: 'estorno' },
    { conta: 'itau', valor: 80 },
  ],
  pagamentosFatura: [
    { conta: 'nubank', valor: 100 },
    { conta: 'itau', valor: 100 },
  ],
};

test('totConta soma a fatura do cartão já descontando estornos', () => {
  assert.equal(C.totConta(mesCartao, 'nubank'), 450.5);
  assert.equal(C.totConta(mesCartao, 'itau'), 80);
  assert.equal(C.totConta(mesCartao, 'inter'), 0);
});

test('faltaFatura desconta o pago antecipado e nunca fica negativa', () => {
  assert.equal(C.totPagoCartao(mesCartao, 'nubank'), 100);
  assert.equal(C.faltaFatura(mesCartao, 'nubank'), 350.5);
  assert.equal(C.faltaFatura(mesCartao, 'itau'), 0); // pagou 100 de uma fatura de 80
});

test('mês sem pagamentosFatura não quebra', () => {
  const m = { lancamentos: [{ conta: 'nubank', valor: 10 }] };
  assert.equal(C.totPagoCartao(m, 'nubank'), 0);
  assert.equal(C.faltaFatura(m, 'nubank'), 10);
});

// ---------- jobs IB Filmes ----------
test('abertoJob e statusJob: a receber, parcial e recebido', () => {
  assert.equal(C.abertoJob({ valor: 5000 }), 5000);
  assert.equal(C.statusJob({ valor: 5000 }).rot, 'A receber');
  assert.equal(C.abertoJob({ valor: 5000, recebido: 2000 }), 3000);
  assert.equal(C.statusJob({ valor: 5000, recebido: 2000 }).rot, 'Parcial');
  assert.equal(C.abertoJob({ valor: 5000, recebido: 5000 }), 0);
  assert.equal(C.statusJob({ valor: 5000, recebido: 5000 }).k, 'pago');
  assert.equal(C.statusJob({ valor: 5000, recebido: 4999.999 }).k, 'pago'); // tolerância de centavo
});

test('resumoJobs soma total, recebido e quanto falta receber no mês', () => {
  const jobs = [
    { valor: 5000, recebido: 5000 },
    { valor: 3000, recebido: 1000 },
    { valor: '1500' }, // valor salvo como texto
  ];
  assert.deepEqual(C.resumoJobs(jobs), { total: 9500, recebido: 6000, aberto: 3500 });
  assert.deepEqual(C.resumoJobs([]), { total: 0, recebido: 0, aberto: 0 });
});

test('resumoJobs: recebido a mais num job abate o que falta de outro (comportamento atual)', () => {
  // Job A recebeu 1000 a mais; job B ainda deve 1000. O "a receber" do mês sai 0,
  // embora a soma de abertoJob por job dê 1000.
  const jobs = [{ valor: 1000, recebido: 2000 }, { valor: 1000 }];
  assert.equal(C.resumoJobs(jobs).aberto, 0);
  assert.equal(jobs.reduce((a, j) => a + C.abertoJob(j), 0), 1000);
});

test('parcelasTrabalho: uma por mês, vira o ano e respeita o fim do mês', () => {
  assert.deepEqual(C.parcelasTrabalho('2026-12-31', 4).map((p) => p.data), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
  assert.deepEqual(C.parcelasTrabalho('2027-01-10', 5)[4], { parcela: 5, parcelas: 5, mes: '2027-05', data: '2027-05-10' });
  assert.equal(C.parcelasTrabalho('2027-01-10', 12)[11].mes, '2027-12');
});

// ---------- financiamentos e números ----------
test('financiamento: parcelas que faltam e saldo restante', () => {
  const f = { total: 48, pagas: 12, valor: 850 };
  assert.equal(C.faltamFin(f), 36);
  assert.equal(C.restaFin(f), 30600);
  assert.equal(C.faltamFin({ total: 10, pagas: 15, valor: 100 }), 0);
});

test('parseNum entende o formato brasileiro', () => {
  assert.equal(C.parseNum('R$ 1.234,56'), 1234.56);
  assert.equal(C.parseNum('1.500'), 1500);
  assert.equal(C.parseNum('12.5'), 12.5);
  assert.equal(C.parseNum(''), 0);
  assert.equal(C.parseNum('abc'), 0);
});
