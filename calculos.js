// Cálculos puros do controle financeiro (sem DOM, sem armazenamento).
// Carregado pelo index.html (window.Calc) e pelos testes em Node (require).
(function(raiz){
  // ---------- números e meses ----------
  function parseNum(s){
    if(typeof s==='number') return s;
    if(!s) return 0;
    s=String(s).replace(/[^\d,.-]/g,'');
    if(s.indexOf(',')>-1){ s=s.replace(/\./g,'').replace(',','.'); }
    else if(/^-?\d{1,3}(\.\d{3})+$/.test(s)){ s=s.replace(/\./g,''); }
    var v=parseFloat(s); return isNaN(v)?0:v;
  }
  function arred2(v){ return Math.round((+v||0)*100)/100; }
  function proxId(id){ var p=id.split('-'),y=+p[0],m=+p[1]+1; if(m>12){m=1;y++;} return y+'-'+String(m).padStart(2,'0'); }
  function antId(id){ var p=id.split('-'),y=+p[0],m=+p[1]-1; if(m<1){m=12;y--;} return y+'-'+String(m).padStart(2,'0'); }
  function somaMesesData(d,n){
    var p=String(d||'').split('-'); if(p.length<3) return d;
    var y=+p[0], mo=+p[1]+n, dia=+p[2];
    while(mo>12){ mo-=12; y++; }
    while(mo<1){ mo+=12; y--; }
    var ultimoDia=new Date(y,mo,0).getDate();
    dia=Math.min(dia,ultimoDia);
    return y+'-'+String(mo).padStart(2,'0')+'-'+String(dia).padStart(2,'0');
  }

  // ---------- parcelas ----------
  var RX_PARCELA=/\(?\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\)?\s*$/;
  function detectaParcela(desc){
    var m=String(desc||'').match(RX_PARCELA);
    if(!m) return null;
    var atual=+m[1], total=+m[2];
    if(!atual||!total||atual>total||total>60) return null;
    return {atual:atual,total:total};
  }
  function nomeSemParcela(desc){ return String(desc||'').replace(RX_PARCELA,'').trim(); }
  // formatos por extenso que a IA às vezes deixa na descrição: "Parcela 1 de 2", "Parc. 01/02", "1 de 2", "em 3x"
  var RX_PARCELA_EXT=/[\s\-–—·,]*\(?\s*(?:parcelas?|parc\.?)?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\s*\)?\s*$/i;
  var RX_PARCELA_X=/[\s\-–—·,]*\(?\s*(?:em\s*)?(\d{1,2})\s*x\s*\)?\s*$/i;
  function parcelaDoTexto(desc){
    var t=String(desc||''), m=t.match(RX_PARCELA_EXT);
    if(m){ var a=+m[1], b=+m[2]; if(a&&b&&a<=b&&b>1&&b<=60) return {atual:a,total:b,nome:t.replace(RX_PARCELA_EXT,'').trim()}; }
    m=t.match(RX_PARCELA_X);
    if(m){ var n=+m[1]; if(n>1&&n<=60) return {atual:1,total:n,nome:t.replace(RX_PARCELA_X,'').trim()}; }
    return null;
  }
  // Parcelas que faltam gerar nos meses seguintes (atual+1 até total), a partir
  // do mês da compra. Só calcula: quem grava é propagarParcelas no index.html.
  function parcelasFuturas(base,pc,mesBase){
    var out=[]; if(!pc||pc.total<=1||pc.atual>=pc.total) return out;
    var nomeBase=nomeSemParcela(base.descricao), id=mesBase;
    for(var i=pc.atual+1;i<=pc.total;i++){
      id=proxId(id);
      out.push({mes:id,data:somaMesesData(base.data,i-pc.atual),descricao:nomeBase+' ('+i+'/'+pc.total+')'});
    }
    return out;
  }

  // ---------- gastos repetidos ----------
  // mesmo cartão + mesmo valor + mesma descrição (sem acento/caixa/pontuação).
  // Parcelas comparam o número da parcela (a data pode variar entre fatura e
  // parcela propagada); compras à vista comparam a data.
  function chaveDesc(desc){
    return nomeSemParcela(desc).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  }
  function mesmoGasto(a,b){
    if(a.conta!==b.conta) return false;
    if(Math.abs((+a.valor||0)-(+b.valor||0))>=0.005) return false;
    if(chaveDesc(a.descricao)!==chaveDesc(b.descricao)) return false;
    var pa=detectaParcela(a.descricao), pb=detectaParcela(b.descricao);
    if(pa||pb) return !!pa&&!!pb&&pa.atual===pb.atual&&pa.total===pb.total;
    return (a.data||'')===(b.data||'');
  }
  function gastoRepetido(lista,g){ return lista.some(function(l){ return mesmoGasto(l,g); }); }

  // ---------- cartões / faturas ----------
  function totConta(m,cid){ return m.lancamentos.filter(function(l){return l.conta===cid;}).reduce(function(a,l){return a+(+l.valor||0);},0); }
  function pagamentosDoCartao(m,cid){ return (m.pagamentosFatura||[]).filter(function(p){return p.conta===cid;}); }
  function totPagoCartao(m,cid){ return pagamentosDoCartao(m,cid).reduce(function(a,p){return a+(+p.valor||0);},0); }
  function faltaFatura(m,cid){ return Math.max(totConta(m,cid)-totPagoCartao(m,cid),0); }

  // ---------- jobs (IB Filmes) ----------
  function recebidoJob(j){ return +j.recebido||0; }
  function abertoJob(j){ return Math.max((+j.valor||0)-recebidoJob(j),0); }
  function statusJob(j){
    var r=recebidoJob(j);
    if(r<=0) return {k:'apagar',rot:'A receber'};
    if(r+0.005<(+j.valor||0)) return {k:'apagar',rot:'Parcial'};
    return {k:'pago',rot:'Recebido'};
  }
  // trabalho avulso dividido em n parcelas mensais a partir da primeira data.
  // Conta sempre da primeira: dia 31 vira 28 em fevereiro e volta a 31 em março.
  function parcelasTrabalho(data,n){
    var out=[];
    for(var i=0;i<n;i++){ var d=somaMesesData(data,i); out.push({parcela:i+1,parcelas:n,mes:d.slice(0,7),data:d}); }
    return out;
  }
  function totJobs(lista){ return lista.reduce(function(a,j){return a+(+j.valor||0);},0); }
  // total faturado, já recebido e ainda a receber de uma lista de jobs
  function resumoJobs(lista){
    var total=totJobs(lista), recebido=lista.reduce(function(a,j){return a+recebidoJob(j);},0);
    return {total:total,recebido:recebido,aberto:total-recebido};
  }

  // ---------- financiamentos ----------
  function pagasFin(f){ return Math.min(Math.max(+f.pagas||0,0),+f.total||0); }
  function faltamFin(f){ return Math.max((+f.total||0)-pagasFin(f),0); }
  function restaFin(f){ return faltamFin(f)*(+f.valor||0); }

  // ---------- categoria automática pela descrição ----------
  var REGRAS_CATEGORIA=[
    ['Assinaturas',/netflix|spotify|amazon\s*prime|hbo\s*max|max\b|disney\+|paramount\+|globoplay|deezer|youtube\s*premium|apple\s*(music|tv\+|one)|icloud|google\s*one|assinatura/i],
    ['Compras',/mercado\s*livre|amazon|shopee|aliexpress|shein|magalu|magazine luiza|marketplace/i],
    ['Mercado',/supermercado|hipermercado|mercado\b|hortifruti|a[cç]ougue|sacol[ãa]o|atacad[ãa]o|atacarejo|carrefour|extra\b|assa[íi]|p[ãa]o de a[çc][úu]car|feira\b/i],
    ['Alimentação',/ifood|rappi|uber\s*eats|restaurante|lanchonete|padaria|pizza|burger|mc\s*donald|habib|subway/i],
    ['Combustível',/posto\b|combust[íi]vel|gasolina|etanol|[áa]lcool\b|diesel|shell|ipiranga|petrobras|ale\b/i],
    ['Transporte',/uber|99app|99\s*pop|estacionamento|ped[áa]gio|metr[oô]|[ôo]nibus|passagem a[ée]rea|localiza|movida/i],
    ['Saúde',/farm[áa]cia|drogaria|drogasil|pacheco|clínica|cl[ií]nica|hospital|laborat[oó]rio|exame|dentista|academia\b/i],
    ['Vestuário',/renner|riachuelo|c&a|zara|calçado|cal[çc]ados|marisa|hering|sapataria/i],
    ['Pets',/petz|cobasi|pet\s*shop|veterin[áa]rio|ra[çc][ãa]o/i],
    ['Lazer',/cinema|ingresso|show\b|balada|parque|airbnb|booking\.com|hotel|pousada|bar\b|choperia/i],
    ['Cursos',/curso\b|udemy|alura|hotmart|bootcamp|workshop|treinamento/i],
    ['Educação',/faculdade|universidade|mensalidade escolar|material escolar/i],
    ['Serviços',/claro|vivo\b|tim\b|internet\b|celular\b/i],
    ['Impostos',/\bdas\b|imposto|irpf|inss|inpi|iptu|ipva/i],
    ['Moradia',/aluguel|condom[íi]nio|energia\b|luz\b|[áa]gua\b|g[áa]s\b/i]
  ];
  function categoriaAuto(desc){
    var d=String(desc||'');
    for(var i=0;i<REGRAS_CATEGORIA.length;i++){ if(REGRAS_CATEGORIA[i][1].test(d)) return REGRAS_CATEGORIA[i][0]; }
    return 'Outros';
  }


  var Calc={
    parseNum:parseNum, arred2:arred2, proxId:proxId, antId:antId, somaMesesData:somaMesesData,
    detectaParcela:detectaParcela, nomeSemParcela:nomeSemParcela, parcelaDoTexto:parcelaDoTexto, parcelasFuturas:parcelasFuturas,
    chaveDesc:chaveDesc, mesmoGasto:mesmoGasto, gastoRepetido:gastoRepetido,
    totConta:totConta, pagamentosDoCartao:pagamentosDoCartao, totPagoCartao:totPagoCartao, faltaFatura:faltaFatura,
    recebidoJob:recebidoJob, abertoJob:abertoJob, statusJob:statusJob, parcelasTrabalho:parcelasTrabalho, totJobs:totJobs, resumoJobs:resumoJobs,
    pagasFin:pagasFin, faltamFin:faltamFin, restaFin:restaFin,
    categoriaAuto:categoriaAuto
  };
  if(typeof module!=='undefined'&&module.exports) module.exports=Calc;
  else raiz.Calc=Calc;
})(this);
