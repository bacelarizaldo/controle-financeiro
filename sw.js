// Service worker: deixa o app abrir rápido na Tela de Início do iPhone e
// mostrar a tela (mesmo sem internet). Os dados NUNCA passam por aqui:
// tudo em /api/ vai direto para o servidor, sem cache, para não mostrar
// valores velhos nem atrapalhar o salvamento.
var VERSAO='financas-v1';
var ARQUIVOS=['/','/calculos.js','/manifest.webmanifest','/favicon.svg','/favicon-32.png','/apple-touch-icon.png','/icon-192.png','/icon-512.png'];

self.addEventListener('install',function(e){
  e.waitUntil(caches.open(VERSAO).then(function(c){ return c.addAll(ARQUIVOS); }).then(function(){ return self.skipWaiting(); }));
});

self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(nomes){
    return Promise.all(nomes.filter(function(n){ return n!==VERSAO; }).map(function(n){ return caches.delete(n); }));
  }).then(function(){ return self.clients.claim(); }));
});

self.addEventListener('fetch',function(e){
  var req=e.request;
  if(req.method!=='GET') return;
  var url=new URL(req.url);
  if(url.origin!==self.location.origin) return;
  if(url.pathname.indexOf('/api/')===0) return;

  // sempre tenta a versão nova do servidor (assim a página e o calculos.js
  // nunca ficam de versões diferentes); sem internet, usa a cópia guardada
  var chave=req.mode==='navigate'?'/':req;
  e.respondWith(fetch(req).then(function(resp){
    if(resp.ok&&resp.type==='basic'){ var copia=resp.clone(); caches.open(VERSAO).then(function(c){ c.put(chave,copia); }); }
    return resp;
  }).catch(function(){
    return caches.match(chave,{ignoreSearch:true}).then(function(r){ return r||Response.error(); });
  }));
});
