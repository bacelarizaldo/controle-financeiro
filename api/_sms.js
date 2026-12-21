// Lê o texto de um SMS (ou e-mail/notificação) do banco e diz qual gasto
// ele representa, sem IA: só regras de texto. Funciona com os formatos mais
// comuns dos bancos brasileiros (Itaú, Bradesco, Santander, Banco do Brasil,
// Caixa, Nubank, Inter, C6...). Quando não dá para ter certeza de que é um
// gasto, devolve { ignorar: 'motivo' } em vez de lançar algo errado.
//
// lerMensagem(texto, hojeISO) → {
//   tipo: 'cartao' | 'pix',
//   valor: 45.9,            // valor de cada parcela
//   valorTotal: 137.7,      // valor da compra inteira
//   parcelas: 3,            // 1 quando é à vista
//   loja: 'Padaria Real',   // ou '' quando o texto não diz
//   final: '1234',          // últimos dígitos do cartão, ou ''
//   data: '2026-12-21'
// } ou { ignorar: '...' }

const RX_VALOR = /R\$\s*(-?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|-?\d+(?:[.,]\d{1,2})?)/i;

function semAcento(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function numero(s) {
  s = String(s || '').trim();
  if (s.indexOf(',') > -1) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const v = parseFloat(s);
  return isNaN(v) ? 0 : Math.round(v * 100) / 100;
}

// "21/12", "21/12/26" ou "21/12/2026" → ISO. Sem data no texto, usa hoje.
// Uma data "21/12" lida em janeiro é do ano anterior.
function dataDoTexto(t, hoje) {
  const m = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (!m) return hoje;
  const d = +m[1], mo = +m[2];
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return hoje;
  let y = m[3] ? +m[3] : +hoje.slice(0, 4);
  if (m[3] && m[3].length === 2) y += 2000;
  if (!m[3] && mo > +hoje.slice(5, 7) + 1) y -= 1;
  return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

// "PADARIA REAL LTDA" → "Padaria Real Ltda"; mantém siglas curtas (BR, SP).
function arrumarNome(s) {
  s = String(s || '').replace(/\s+/g, ' ').replace(/^[\s:,.\-–*]+|[\s:,.\-–*]+$/g, '').trim();
  if (!s) return '';
  if (s === s.toUpperCase()) {
    s = s.toLowerCase().replace(/(^|[\s\-/*.(])([a-zà-ú])/g, function (x, a, b) { return a + b.toUpperCase(); });
    s = s.replace(/\b(Ltda|Me|Sa|Br|Sp|Rj)\b/g, function (x) { return x.length <= 2 ? x.toUpperCase() : x; });
  }
  return s.slice(0, 60);
}

// Corta o nome da loja/pessoa onde começa outra informação.
const FIM_NOME = /\s*(?:[.;]\s|[.;]$|,|\bR\$|\bem\s+\d|\bdia\s+\d|\b\d{1,2}\/\d{1,2}|\b[aà]s\s+\d|\b\d{1,2}[:h]\d{2}|\bpara\s+(?:o|seu|sua)\s+cart|\bno\s+cart|\bcom\s+o\s+cart|\bcart[aã]o\b|\bfinal\s+\d|\bfoi\b|\baprovad|\bvalor\b|\bvia\b|\bpelo\b|\bpela\b|\bcom\s+sucesso|\bsaldo|\blimite|\bdispon|\bsenha|\bpara\s+mais|\bse\s+n[aã]o|\bd[uú]vidas|\bcaso\b|$)/i;

function cortarNome(s) {
  const m = s.match(FIM_NOME);
  return m ? s.slice(0, m.index) : s;
}

function lojaDoTexto(t, tipo) {
  const tentativas = tipo === 'pix'
    ? [/\b(?:para|p\/|a favor de|destinat[aá]rio:?|favorecido:?|recebedor:?)\s+(.+)/i]
    : [
        /\b(?:estabelecimento|local|loja|comerciante)\s*:?\s+(.+)/i,
        /\b(?:em|no|na)\s+(?!\d)(?!(?:seu|sua|cart|cr[eé]dito|d[eé]bito|compra|loja\s+virtual\b)\b)([A-Z0-9*][^,]*)/,
        /R\$\s*[\d.,]+\s+(?:-\s+)?([A-Za-z*][A-Za-z0-9 *.'&/-]{2,})/
      ];
  for (let i = 0; i < tentativas.length; i++) {
    const m = t.match(tentativas[i]);
    if (!m) continue;
    const nome = arrumarNome(cortarNome(m[1]));
    if (nome.length >= 2 && !/^(aprovad|compra|cart|valor|r\$|seu|sua)/i.test(semAcento(nome))) return nome;
  }
  // último recurso: um trecho todo em maiúsculas entre vírgulas, como em
  // "..., valor R$ 45,90, em 20/12 as 14h32, MAGAZINE LUIZA."
  if (tipo !== 'pix') {
    const partes = t.replace(/R\$\s*[\d.,]+/g, ' ').split(/[,;]|\.(?:\s|$)/);
    for (let i = partes.length - 1; i >= 0; i--) {
      const p = partes[i].trim();
      if (/^[A-Z0-9][A-Z0-9 *.'&/-]{2,}$/.test(p) && /[A-Z]{3}/.test(p) &&
          !/\b(ITAU|ITAUCARD|NUBANK|BRADESCO|SANTANDER|CAIXA|INTER|COMPRA|APROVADA|CARTAO|FINAL|VALOR|PIX)\b/.test(semAcento(p))) return arrumarNome(p);
    }
  }
  return '';
}

function lerMensagem(texto, hoje) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  const s = semAcento(t).toLowerCase();
  if (!t) return { ignorar: 'Mensagem vazia.' };
  if (t.length > 1000) return { ignorar: 'Mensagem longa demais.' };

  // o que nunca é um gasto
  if (/\b(codigo|token|senha|chave de seguranca|verificacao)\b/.test(s) && !/compra|pix enviado|transferencia/.test(s)) return { ignorar: 'Parece um código de segurança, não um gasto.' };
  if (/(nao aprovad|negad|recusad|nao autorizad|nao realizad|cancelad|bloquead|nao foi concluid|sem sucesso)/.test(s)) return { ignorar: 'Compra ou Pix que não foi aprovado.' };
  if (/(estorno|estornad|reembols|devolvid|devolucao|credito de|chargeback)/.test(s)) return { ignorar: 'É um estorno ou devolução, não um gasto.' };
  if (/(pix recebid|recebeu (um )?pix|voce recebeu|recebimento|credito em conta|transferencia recebida|deposito recebid|ted recebid|recebeu uma transferencia)/.test(s)) return { ignorar: 'É dinheiro que entrou, não um gasto.' };
  if (/\bfatura\b/.test(s) && /(fech|venc|disponivel|paga|pagamento)/.test(s) && !/compra/.test(s)) return { ignorar: 'É aviso de fatura, não uma compra.' };
  if (/\bagendad/.test(s) && !/(realizad|efetuad|enviad)/.test(s)) return { ignorar: 'Pix ou pagamento só agendado, ainda não saiu.' };

  const mv = t.match(RX_VALOR);
  if (!mv) return { ignorar: 'Não achei o valor (R$) na mensagem.' };
  const valorTotal = numero(mv[1]);
  if (!(valorTotal > 0)) return { ignorar: 'O valor da mensagem não é um gasto.' };

  let tipo = null;
  if (/\bpix\b|transferencia|\bted\b|\bdoc\b|boleto|pagamento (efetuado|realizado)|voce pagou|debito automatico/.test(s)) tipo = 'pix';
  if (/compra|cartao|credito|debito\b|aprovad/.test(s) && !/\bpix\b/.test(s)) tipo = 'cartao';
  if (!tipo) return { ignorar: 'Não reconheci como compra no cartão nem como Pix.' };

  const mf = s.match(/final\s*:?\s*(\d{4})/) || s.match(/(?:cartao|cart\.)\s*(?:de credito|de debito|visa|master(?:card)?|elo)?\s*\**\s*(\d{4})\b/);
  let parcelas = 1;
  const mp = s.match(/\b(?:em\s+)?(\d{1,2})\s*(?:x|vezes|parcelas)\b/);
  if (tipo === 'cartao' && mp && +mp[1] > 1 && +mp[1] <= 24) parcelas = +mp[1];
  // "em 3x de R$ 50,00": o valor que aparece é o da parcela
  const parcelaDada = parcelas > 1 && new RegExp('\\d\\s*(?:x|vezes|parcelas)\\s*de\\s*R\\$\\s*' + mv[1].replace(/[.$]/g, '\\$&')).test(t);
  const total = parcelaDada ? Math.round(valorTotal * parcelas * 100) / 100 : valorTotal;
  const valor = Math.round((total / parcelas) * 100) / 100;

  return {
    tipo,
    valor,
    valorTotal: total,
    parcelas,
    loja: lojaDoTexto(t, tipo),
    final: mf ? mf[1] : '',
    data: dataDoTexto(t, hoje)
  };
}

module.exports = { lerMensagem, numero, arrumarNome };
