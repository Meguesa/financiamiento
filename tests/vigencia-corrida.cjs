'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('solicitud-integracion.js','utf8');
const listeners = {};
const controls = new Map();
const document = {
  readyState:'loading',
  head:{appendChild(){}},
  createElement(){return {}},
  getElementById(id){if(!controls.has(id)) controls.set(id,{disabled:false,textContent:'',addEventListener(){}});return controls.get(id)},
  addEventListener(name,fn){(listeners[name]??=[]).push(fn)}
};
const window = {location:{search:'?integracion=solicitud&folio=SV-2026-000001&total=100000&enganche=20000',origin:'https://qa.example.invalid'},addEventListener(){},setInterval(){return 1}};
const sandbox=vm.createContext({document,window,URLSearchParams,console,lastResult:null,baseResult:null});
vm.runInContext(source,sandbox);
for(const id of ['total','engancheMonto','tasaAnual','meses','primerPago','pagosAnuales','importeAnualidad','fechaPrimerAnualidad']){
  sandbox.lastResult={mode:'nueva'}; sandbox.baseResult=sandbox.lastResult;
  for(const button of ['btnAplicarSolicitud','btnPDF','btnCompartir']) document.getElementById(button).disabled=false;
  for(const fn of listeners.input) fn({target:{id}});
  assert.equal(sandbox.lastResult,null,id);
  assert.equal(sandbox.baseResult,null,id);
  assert.equal(document.getElementById('btnAplicarSolicitud').disabled,true);
}
sandbox.baseResult={mode:'nueva'};sandbox.lastResult={mode:'abono'};
for(const fn of listeners.change) fn({target:{id:'abonoExtra'}});
assert.equal(sandbox.lastResult,null);
assert.equal(sandbox.baseResult.mode,'nueva');
assert.match(source,/lastResult !== resultadoAplicado/);
assert.match(source,/solicitud-venta\(\?:-qa\)\?/);
console.log('Vigencia: 8 campos base, abono, protección durante PDF y retorno QA comprobados.');
