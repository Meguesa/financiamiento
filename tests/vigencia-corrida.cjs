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
  getElementById(id){
    if(!controls.has(id)){
      const control = {
        disabled:false, textContent:'', className:'',
        classList:{contains(name){return control.className.split(/\s+/).includes(name)}},
        addEventListener(type,fn){this['on'+type]=fn}
      };
      controls.set(id,control);
    }
    return controls.get(id);
  },
  addEventListener(name,fn){(listeners[name]??=[]).push(fn)}
};
const window = {location:{pathname:'/financiamiento/',search:'?integracion=solicitud&folio=SV-2026-000001&total=100000&enganche=20000',origin:'https://qa.example.invalid'},addEventListener(){},setInterval(){return 1}};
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
for(const [pathname,origin,allowed] of [
  ['/solicitud-venta/',window.location.origin,true],
  ['/solicitud-venta-qa/',window.location.origin,false],
  ['/solicitud-venta/','https://otro.example.invalid',false]
]){
  const calls=[];
  window.opener={closed:false,location:{pathname,origin},focus(){calls.push('focus')}};
  window.confirm=()=>{calls.push('confirm');return true};
  window.close=()=>calls.push('close');
  document.getElementById('btnVolverSolicitud').onclick();
  assert.deepEqual(calls,allowed?['confirm','focus','close']:[],origin+pathname);
}
console.log('Vigencia: 8 campos base, abono, control de PDF y retorno a SdV comprobados.');
