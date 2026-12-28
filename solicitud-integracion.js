(() => {
  'use strict';
  if (!window.__jdjpAnualidadesScriptSolicitado && !window.__jdjpAnualidadesFinanciamiento) {
    window.__jdjpAnualidadesScriptSolicitado = true;
    const script = document.createElement('script');
    script.src = './anualidades.js?v=20261228-02b';
    script.async = false;
    script.onerror = () => console.error('[Financiamiento] No fue posible cargar el modulo de anualidades.');
    document.head.appendChild(script);
  }

  function idLocal() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),
      x => x.toString(16).padStart(2, '0')).join('');
  }

  if (window.__financiamientoSolicitudIntegracionActiva) return;
  window.__financiamientoSolicitudIntegracionActiva = true;

  const params = new URLSearchParams(window.location.search);
  if (params.get('integracion') !== 'solicitud' || params.get('entorno') === 'qa'
      || !window.location.pathname.startsWith('/financiamiento/')) return;

  const ORIGIN = window.location.origin;
  function esSolicitudValida() {
    try {
      const origen = window.opener;
      return Boolean(origen && !origen.closed && origen.location.origin === ORIGIN
        && origen.location.pathname.startsWith('/solicitud-venta/'));
    } catch { return false; }
  }
  const MSG_APPLY = 'JDJP_FINANCIAMIENTO_APPLY';
  const MSG_ACK = 'JDJP_FINANCIAMIENTO_ACK';
  const MSG_PROGRESS = 'JDJP_FINANCIAMIENTO_PROGRESS';
  let inicioOperacion = null, inicioTransferencia = null, idOperacion = null;
  let mediciones = [];

  function mostrarRendimiento(resultado) {
    if (inicioOperacion === null) return;
    const total = performance.now() - inicioOperacion;
    const filas = [...mediciones, { etapa: 'TOTAL', ms: total }];
    inicioOperacion = inicioTransferencia = idOperacion = null;
    mediciones = [];
    try {
      console.group('[SdV 02-B.2-D] Rendimiento - ' + resultado);
      console.table(filas.map(({ etapa, ms }) => ({
        Operacion: etapa, Milisegundos: Math.round(ms), Segundos: (ms / 1000).toFixed(3)
      })));
      console.groupEnd();
    } catch { /* La consola no debe interrumpir el flujo. */ }
  }

  let contexto = leerContextoUrl();
  let aplicando = false;
  const PING = 'JDJP_FINANCIAMIENTO_PING';
  const PONG = 'JDJP_FINANCIAMIENTO_PONG';
  const CLAVE = 'JDJP_FINANCIAMIENTO_CONEXION:hija';
  const textos = {recuperacion:'Recuperación pendiente',modificado:'Datos comerciales modificados', verificando:'Verificando conexión…', conectado:'Conectado a SdV',
    reconectando:'Reconectando…', desconectado:'Sin conexión a SdV'};
  let conexion = 'verificando', enlace = '', prueba = null, desde = null;
  let enviado = false, incierta = false, progreso = 0, aviso = 0;
  let siguiente = 0, ultimoOK = 0, reintento = null;
  let remoto = null;
  const mx = new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
  const difiere = (a,b) => Math.round(a*100) !== Math.round(b*100);
  function comparar() {
    if (!contexto) return '';
    const mensajes = [];
    for (const [campo, id, clave, nombre] of [
      ['total','total','total','El precio total'],
      ['enganche','engancheMonto','engancheIncl','El enganche']
    ]) {
      const control = document.getElementById(id);
      const local = lastResult ? Number(lastResult[clave]) :
        (control?.value?.trim() ? Number(control.value) : NaN);
      const base = contexto[campo], sdv = remoto?.[campo] ?? base;
      const padre = difiere(sdv,base), hija = difiere(local,base);
      if (!padre && !hija) continue;
      const origen = padre && hija ? 'Solicitud de Venta y Financiamiento' :
        padre ? 'Solicitud de Venta' : 'Financiamiento';
      mensajes.push(nombre + ' cambió en ' + origen + '.\nFinanciamiento: ' +
        (Number.isFinite(local) ? mx.format(local) : 'Revisa el importe') +
        ' · Solicitud de Venta: ' + mx.format(sdv));
    }
    return mensajes.join('\n');
  }
  function avisoConexion() {
    const e = document.getElementById('finAvisoConexion');
    if (!e) return;
    let texto = '';
    if (conexion === 'recuperacion') {
      texto = 'Solicitud de Venta tiene una verificación financiera pendiente. Regresa a la solicitud para revisar el expediente. Evita repetir la operación.';
    } else if (conexion === 'desconectado') {
      texto = !window.opener || window.opener.closed ?
        'La ventana original de Solicitud de Venta está cerrada. Abre Financiamiento nuevamente desde la solicitud.' :
        'No se pudo conectar. Revisa que esté abierto el mismo folio en Solicitud de Venta y reintenta.';
    } else if (conexion === 'verificando' || conexion === 'reconectando') {
      texto = 'Verificando la conexión con Solicitud de Venta…';
    } else {
      const detalle = comparar();
      if (detalle) texto = detalle + '\n' + (remoto ?
        'Abre nuevamente Financiamiento desde la solicitud para actualizar los datos.' :
        'Restablece los importes de Solicitud de Venta y vuelve a calcular.');
    }
    if (incierta || aplicando) {
      if (conexion === 'modificado') texto = comparar();
      if (conexion === 'desconectado') texto = 'Se perdió la conexión con Solicitud de Venta. Evita repetir la operación.';
    }
    e.className = 'fin-solicitud-status ' + (conexion === 'modificado' ? 'modificado' : 'warn');
    e.hidden = !texto;
    if (e.textContent !== texto) e.textContent = texto;
    const estadoUI = document.getElementById('finSolicitudStatus');
    if (estadoUI?.classList.contains('ok')) {
      if (['desconectado','modificado','recuperacion'].includes(conexion)) {
        estadoUI.textContent = '';
      }
      estadoUI.hidden = !!texto || !estadoUI.textContent;
    }
  }
  let exigirAnual=false;
  let ultima2D=null, enviada2D=null, repetida=false, recibida2D=false;
  function identidad2D() {
    if (!lastResult || !contexto) return null;
    const r=lastResult;
    return JSON.stringify([contexto.folio,r.cliente,r.producto,r.total,r.engancheIncl,
      r.tasaAnual,r.meses,r.primerPago,r.ivaRate,r.diasPeriodo,r.mode,r.mensualidad,r.totalPagos,
      r.pagosAnualesEfectivos??r.pagosAnuales,r.importeAnualidad,
      Number(r.pagosAnuales)>0?r.fechaPrimerAnualidad:null,r.abonoPagoN,r.abonoExtra,r.abonoEfecto,
      r.rows,getFirmaDataUrl()||null]);
  }
  function revisarFirma2D() {
    if (!lastResult || aplicando || incierta || !ultima2D) return;
    repetida=identidad2D()===ultima2D;
    estado(repetida?'Esta corrida ya fue aplicada.':'La firma cambió. Puedes actualizar la corrida.',repetida?'ok':'warn');
    botonAplicar();
  }
  for (const tipo of ['pointerup','pointercancel','click']) document.addEventListener(tipo,e=>{
    if ((tipo==='click' && e.target?.closest?.('#btnLimpiarFirma')) ||
        (tipo!=='click' && e.target?.id==='firmaCanvas')) queueMicrotask(revisarFirma2D);
  });
  function precargarRevision(d) {
    if (!d || recibida2D) return;
    recibida2D=true;
    lastResult=null; baseResult=null;
    setValue('tasaAnual',d.interesFinanciamiento);
    setValue('meses',d.mensualidades);
    setValue('primerPago',d.fechaPrimerVencimiento);
    setValue('pagosAnuales',d.pagosAnuales);
    setValue('importeAnualidad','');
    exigirAnual=Number(d.pagosAnuales)>0;
    if (exigirAnual) setValue('fechaPrimerAnualidad','');
    estado(Number(d.pagosAnuales)>0 ?
      'Revisa la corrida. Captura el importe y la primera fecha de anualidad antes de calcular.' :
      'Revisa los datos de SharePoint. Calcula y aplica para completar la revisión.', 'warn');
  }
  document.addEventListener('click',e=>{
    if (!exigirAnual || !e.target.closest?.('#btnCalcular') ||
        !(Number(document.getElementById('pagosAnuales')?.value)>0)) return;
    if (!document.getElementById('fechaPrimerAnualidad')?.value ||
        !(Number(document.getElementById('importeAnualidad')?.value)>0)) {
      e.preventDefault();e.stopImmediatePropagation();
      estado('Confirma el importe y la primera fecha de anualidad.','warn');
    }
  },true);
  function botonAplicar() {
    avisoConexion();
    const b = document.getElementById('btnAplicarSolicitud');
    const etiqueta=aplicando?'Aplicando…':repetida && lastResult && !incierta?'Corrida aplicada ✓':'Aplicar a Solicitud de Venta';
    if (b && b.textContent!==etiqueta) b.textContent=etiqueta;
    if (b) b.disabled = aplicando || incierta || repetida || !lastResult || !contexto?.folio ||
      conexion !== 'conectado' || !!comparar() || !esSolicitudValida();
  }
  function pintar(fase) {
    conexion = fase;
    const e = document.getElementById('finConexionSdV');
    if (e && e.textContent !== textos[fase]) {
      e.className = 'fin-enlace ' + fase;
      e.textContent = textos[fase];
    }
    if (reintento) reintento.hidden = fase !== 'desconectado';
    botonAplicar();
  }
  function datosEnlace() {
    return {connectionId: enlace, folio: contexto.folio,
      baseTotal: contexto.total, baseEnganche: contexto.enganche};
  }
  function resolver(ok) {
    const p = prueba;
    if (!p) return;
    prueba = null;
    clearTimeout(p.timer);
    p.fin(ok);
  }
  function desconectar() {
    resolver(false);
    desde = null;
    siguiente = Infinity;
    pintar('desconectado');
  }
  function sinRespuesta() {
    desde ??= prueba?.inicio ?? performance.now();
    resolver(false);
    if (performance.now() - desde >= 15000) desconectar();
    else pintar('reconectando');
  }
  function verificar() {
    if (!enlace || !esSolicitudValida()) {
      desconectar();
      return Promise.resolve(false);
    }
    if (prueba) return prueba.promesa;
    const inicio = performance.now();
    if (conexion !== 'conectado') desde ??= inicio;
    siguiente = inicio + 5000;
    const probe = idLocal();
    let fin;
    const promesa = new Promise(resolve => { fin = resolve; });
    prueba = {probe, promesa, fin, inicio, timer:setTimeout(sinRespuesta,3000)};
    try {
      window.opener.postMessage({type:PING, probe, ...datosEnlace()}, ORIGIN);
    } catch { desconectar(); }
    return promesa;
  }
  function recibirPong(m) {
    if (!prueba || prueba.probe !== m.probe || m.connectionId !== enlace ||
        m.folio !== contexto.folio) return;
    if (performance.now() - prueba.inicio >= 3000) return sinRespuesta();
    if (m.resultado === 'recuperacion_pendiente') {
      resolver(false);
      remoto = null;
      desde = null;
      siguiente = performance.now()+5000;
      pintar('recuperacion');
      return;
    }
    if (m.resultado === 'espera') return sinRespuesta();
    if (m.resultado === 'comercial' && Number.isFinite(m.totalActual) &&
        Number.isFinite(m.engancheActual)) {
      remoto = {total:m.totalActual, enganche:m.engancheActual};
      resolver(false);
      desde = null;
      siguiente = performance.now() + 5000;
      pintar('modificado');
      return;
    }
    remoto = null;
    if (m.resultado !== 'ok') return desconectar();
    if (m.condiciones2D && !aplicando && !incierta) precargarRevision(m.condiciones2D);
    desde = null;
    ultimoOK = performance.now();
    pintar('conectado');
    resolver(true);
  }
  function retomar() {
    if (document.hidden || !contexto || !reintento) return;
    if (!prueba) {
      desde = null;
      pintar('verificando');
    }
    verificar();
    vigilar();
  }
  function iniciarConexion() {
    try { enlace = sessionStorage.getItem(CLAVE) || ''; } catch {}
    reintento = document.getElementById('finReintento');
    reintento.addEventListener('click', () => {
      if (!window.opener || window.opener.closed) {
        desconectar();
        const e = document.getElementById('finAvisoConexion');
        e.animate?.([{opacity:0.35},{opacity:1}],{duration:500});
        reintento.textContent = 'Ventana original cerrada';
        reintento.disabled = true;
        return;
      }
      retomar();
    });
    document.addEventListener('visibilitychange', retomar);
    window.addEventListener('pageshow', retomar);
    retomar();
  }
  function vigilar() {
    const ahora = performance.now();
    if (prueba && ahora - prueba.inicio >= 3000) sinRespuesta();
    if (reintento && !document.hidden) {
      if (!esSolicitudValida() || (desde !== null && ahora - desde >= 15000)) desconectar();
      else if (ahora >= siguiente && !prueba) verificar();
      if (conexion === 'conectado' && ahora - ultimoOK > 8500) pintar('reconectando');
    }
    if (!aplicando || inicioOperacion === null) return;
    if (ahora - inicioOperacion >= 120000) {
      aplicando = false;
      incierta = enviado;
      if (enviado) {
        estado('No se confirmó el guardado. Conserva la ventana abierta y evita repetir la operación.', 'warn');
      } else {
        mostrarRendimiento('SIN ENVÍO');
        estado('Se agotó la espera antes del envío. Revisa la conexión y vuelve a intentarlo.', 'warn');
      }
      botonAplicar();
      return;
    }
    const demora = ahora - progreso;
    if (demora >= 60000 && aviso < 60) {
      aviso = 60;
      verificar();
      estado('Verificando la conexión con SdV. Aún no se confirma el guardado.', 'warn');
    } else if (demora >= 30000 && aviso < 30) {
      aviso = 30;
      estado('La operación tarda más de lo habitual. Mantén esta ventana abierta.', 'warn');
    } else if (demora >= 15000 && aviso < 15) {
      aviso = 15;
      estado('Seguimos esperando una respuesta. No repitas la operación.', 'warn');
    }
  }

  // En una solicitud, cualquier edición posterior invalida la corrida mostrada.
  // No modificar las fórmulas financieras ni el modo independiente.
  const camposCorrida = new Set(['cliente','producto','total','enganchePct','engancheMonto','tasaAnual','meses','primerPago','pagosAnuales','importeAnualidad','fechaPrimerAnualidad']);
  const camposAbono = new Set(['abonoPago','abonoExtra','abonoEfecto']);
  function invalidarCorridaPorEdicion(event) {
    const id = event.target?.id;
    const cambiaBase = camposCorrida.has(id);
    const cambiaAbono = camposAbono.has(id) && lastResult?.mode === 'abono';
    if ((!cambiaBase && !cambiaAbono) || (!lastResult && !baseResult)) return;
    lastResult = null;
    repetida=false;
    if (cambiaBase) baseResult = null;
    ['btnAplicarSolicitud','btnPDF','btnCompartir'].forEach(id => {
      const boton = document.getElementById(id);
      if (boton) boton.disabled = true;
    });
    botonAplicar();
    if (incierta || aplicando) return;
    estado('Los datos cambiaron. Vuelve a calcular la corrida antes de aplicarla a la solicitud.', 'warn');
  }
  document.addEventListener('input', invalidarCorridaPorEdicion);
  document.addEventListener('change', invalidarCorridaPorEdicion);

  // Navigation only. Never reopen a new request or send/apply financing on return.
  const volverSolicitud = document.getElementById('btnVolverSolicitud');
  const retornoEstado = document.getElementById('finReturnStatus');
  const avisarRetorno = (texto) => { if (retornoEstado) retornoEstado.textContent = texto; };
  volverSolicitud?.addEventListener('click', () => {
    if (aplicando || incierta) {
      avisarRetorno('Espera la confirmación de la corrida antes de regresar.');
      return;
    }
    let anterior;
    try {
      anterior = window.opener;
      if (!anterior || anterior.closed || anterior.location.origin !== ORIGIN ||
          !/^\/solicitud-venta\//.test(anterior.location.pathname)) {
        avisarRetorno('Selecciona la pestaña original de Solicitud de Venta. Esta ventana conservará tus datos.');
        return;
      }
    } catch (_) {
      avisarRetorno('Selecciona la pestaña original de Solicitud de Venta. Esta ventana conservará tus datos.');
      return;
    }
    if (!window.confirm('¿Regresar a la solicitud original? Los cambios que no hayas aplicado se perderán al cerrar esta pestaña.')) return;
    try {
      anterior.focus();
      window.close();
    } catch (_) {
      // Some browsers disallow closing/focusing windows. Leave the calculator intact.
    }
    avisarRetorno('Selecciona la pestaña original de Solicitud de Venta si el navegador no cerró esta ventana.');
  });


  function numero(value) {
    const n = Number(value ?? 0);
    return Number.isFinite(n) ? n : 0;
  }

  function leerContextoUrl() {
    const folio = String(params.get('folio') || '').trim().toUpperCase();
    const total = numero(params.get('total'));

    if (!/^SV-\d{4}-\d+$/.test(folio) || !(total > 0)) return null;

    return {
      folio,
      cliente: String(params.get('cliente') || '').trim(),
      producto: String(params.get('producto') || '').trim(),
      total,
      enganche: Math.max(0, numero(params.get('enganche')))
    };
  }

  function iniciar() {
    if (!esSolicitudValida()) {
      avisarRetorno('Abre Financiamiento desde Solicitud de Venta para aplicar una corrida.');
      return;
    }
    const resumen = document.querySelector('.summary')?.closest('.card');
    if (!resumen || typeof generarPDF !== 'function') {
      window.setTimeout(iniciar, 100);
      return;
    }

    instalarEstilos();
    instalarPanel(resumen);
    window.addEventListener('message', recibirMensaje);

    if (!contexto) {
      estado('La URL no contiene los datos necesarios de la Solicitud de Venta. Regresa a la solicitud y vuelve a pulsar Calcular financiamiento.', 'warn');
      console.warn('[Financiamiento] Precarga invalida o incompleta.', Object.fromEntries(params.entries()));
      return;
    }

    precargar(contexto);
    iniciarConexion();
  }

  function instalarEstilos() {
    if (document.getElementById('finSolicitudIntegracionStyle')) return;
    const style = document.createElement('style');
    style.id = 'finSolicitudIntegracionStyle';
    style.textContent = `
      .fin-solicitud-panel{margin-bottom:18px;padding:16px 18px;border:1px solid #cfe0ef;border-left:4px solid #225b8a;border-radius:14px;background:#f6fbff}
      .fin-solicitud-panel h2{margin:0 0 5px;font-size:18px}
      .fin-solicitud-panel p{margin:0 0 12px;color:#5c6b78;line-height:1.45}
      .fin-solicitud-folio{font-weight:800;color:#225b8a}
      .fin-solicitud-status{margin-top:10px;padding:9px 11px;border-radius:9px;background:#fff;border:1px solid #dce6ee;font-size:13px}
      .fin-solicitud-status.ok{background:#edf9f1;border-color:#b9dfc5;color:#176b38}
      .fin-solicitud-status.warn{background:#fff8e7;border-color:#ead49a;color:#805c00}
    .fin-enlace-cab{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px}
    .fin-enlace-cab h2{margin:0}
    .fin-enlace{display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border-radius:20px;font-size:12px;font-weight:600;background:#e5e7eb;color:#374151}
    .fin-enlace::before{content:'';width:9px;height:9px;border-radius:50%;background:currentColor}
    .fin-enlace.conectado{background:#dcfce7;color:#166534}
    .fin-enlace.reconectando{background:#fef3c7;color:#92400e}
    .fin-enlace.recuperacion,.fin-enlace.modificado,#finAvisoConexion.modificado{background:#ffedd5;color:#9a3412;border-color:#fdba74}
    #finAvisoConexion{white-space:pre-line;line-height:1.55;margin-bottom:10px}
    .fin-solicitud-panel [hidden]{display:none!important}
    .fin-enlace.desconectado{background:#fee2e2;color:#991b1b}
    #finReintento[hidden]{display:none!important}
    #finReintento{margin:0 0 10px}
    `;
    document.head.appendChild(style);
  }

  function instalarPanel(antesDe) {
    if (document.getElementById('finSolicitudIntegracionPanel')) return;

    const panel = document.createElement('section');
    panel.id = 'finSolicitudIntegracionPanel';
    panel.className = 'card fin-solicitud-panel';
    panel.innerHTML = `
      <div class="fin-enlace-cab">
      <h2>Integración con Solicitud de Venta</h2>
        <span id="finConexionSdV" class="fin-enlace verificando" role="status" aria-live="polite">Verificando conexión…</span>
      </div>
      <div id="finAvisoConexion" role="status" hidden></div>
      <button type="button" id="finReintento" class="btn" hidden>Reintentar conexión</button>
      <p>Captura aquí las condiciones de financiamiento y calcula la corrida. Al aplicarla, estos datos serán la fuente oficial para el folio <span id="finSolicitudFolio" class="fin-solicitud-folio">pendiente</span>.</p>
      <div class="actions">
        <button id="btnAplicarSolicitud" class="btn primary" type="button" disabled>Aplicar a Solicitud de Venta</button>
      </div>
      <div id="finSolicitudStatus" class="fin-solicitud-status">Leyendo datos de la solicitud...</div>
    `;

    antesDe.parentElement.insertBefore(panel, antesDe);
    document.getElementById('btnAplicarSolicitud')?.addEventListener('click', aplicarASolicitud);
  }

  function precargar(data) {
    setValue('cliente', data.cliente || '');
    setValue('producto', data.producto || '');
    setValue('total', Number(data.total).toFixed(2));
    setValue('engancheMonto', Number(data.enganche || 0).toFixed(2));
    setValue('enganchePct', data.total > 0 ? ((Number(data.enganche || 0) / Number(data.total)) * 100).toFixed(2) : '0.00');

    const folioControl = document.getElementById('finSolicitudFolio');
    if (folioControl) folioControl.textContent = data.folio;

    estado(`Datos comerciales precargados para ${data.folio}. Captura aquí tasa, plazo, fecha y anualidades; después pulsa Calcular.`, 'ok');
    // Evitar datos comerciales en la consola de medición.
  }

  function setValue(id, value) {
    const control = document.getElementById(id);
    if (!control) return;
    control.value = value == null ? '' : String(value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function recibirMensaje(event) {
    if (event.origin !== ORIGIN) return;
    if (!esSolicitudValida() || event.source !== window.opener) return;

    const msg = event.data || {};
    if (msg.type === PONG) { recibirPong(msg); return; }
    if ((!aplicando && !incierta) || !idOperacion || msg.operationId !== idOperacion) return;
    if (msg.type === MSG_PROGRESS) {
      progreso = performance.now(); aviso = 0;
      if (incierta) return;
      if (inicioTransferencia !== null) {
        mediciones.push({ etapa: 'Comunicación inicial', ms: performance.now() - inicioTransferencia });
        inicioTransferencia = null;
      }
      if (msg.message && lastResult) estado(msg.message, 'warn');
      if (msg.etapa && Number.isFinite(msg.ms)) mediciones.push({ etapa: msg.etapa, ms: msg.ms });
      return;
    }
    if (msg.type !== MSG_ACK) return;
    if (msg.parcial && !msg.ok) {
      incierta=true; aplicando=false; enviado=false;
      mostrarRendimiento('PARCIAL');
      estado(msg.message || 'Verifica la solicitud antes de continuar.', 'warn');
      botonAplicar();
      return;
    }
    if (msg.ok) {ultima2D=enviada2D; exigirAnual=false;}
    repetida=!!ultima2D && identidad2D()===ultima2D;
    incierta = false; enviado = false;
    mostrarRendimiento(msg.ok ? 'EXITOSO' : 'NO COMPLETADO');

    aplicando = false;
    botonAplicar();

    if (!lastResult) { estado('Los datos cambiaron. Vuelve a calcular antes de aplicar otra corrida.', 'warn'); return; }
    if (msg.ok && !repetida) {
      estado('Se guardó la versión enviada. Tu corrida actual tiene cambios.', 'warn');
      return;
    }
    estado(msg.message || (msg.ok ? 'Corrida aplicada correctamente.' : 'No fue posible aplicar la corrida.'), msg.ok ? 'ok' : 'warn');
  }

  async function aplicarASolicitud() {
    if (aplicando || incierta || conexion !== 'conectado' || comparar()) return;

    if (!contexto?.folio) {
      estado('No hay una Solicitud de Venta asociada a esta corrida.', 'warn');
      return;
    }

    if (!lastResult) {
      estado('Primero calcula una corrida financiera válida.', 'warn');
      return;
    }

    if (!esSolicitudValida()) {
      estado('La pestaña de Solicitud de Venta ya no está disponible. Vuelve a abrir Financiamiento desde la solicitud.', 'warn');
      return;
    }

    enviada2D=identidad2D();
    repetida=!!enviada2D && enviada2D===ultima2D;
    if (repetida) { estado('Esta corrida ya fue aplicada.', 'ok');botonAplicar();return; }
    const resultadoAplicado = lastResult;
    aplicando = true;
    botonAplicar();
    inicioOperacion = performance.now();
    mediciones = [];
    progreso = inicioOperacion; aviso = 0; enviado = false;
    const intento = idLocal();
    estado('Generando documento PDF...', 'warn');

    try {
      idOperacion = intento;

      const pdf = await generarPDF({ openPreview: false, returnBlob: true });
      if (idOperacion !== intento) return;
      if (!pdf?.blob) throw new Error('No fue posible generar el PDF de la corrida.');

      const pdfBuffer = await pdf.blob.arrayBuffer();
      if (idOperacion !== intento) return;
      mediciones.push({ etapa: 'Generación del PDF', ms: performance.now() - inicioOperacion });
      estado('Enviando corrida a Solicitud de Venta...', 'warn');
      if (lastResult !== resultadoAplicado || comparar()) throw new Error('La corrida cambió durante la generación del PDF. Vuelve a calcular y aplicar.');
      const primerPagoIso = formatDateISO(lastResult.primerPago);
      const payload = {
        type: MSG_APPLY,
        operationId: idOperacion,
        folio: contexto.folio,
        ...datosEnlace(),
        result: {
          total: Number(lastResult.total || 0),
          enganche: Number(lastResult.engancheIncl || 0),
          enganchePct: Number(lastResult.enganchePctReal || 0) * 100,
          precioLista: Number(lastResult.total || 0),
          bonificacion: 0,
          montoFinanciar: Number(lastResult.financiarIncl || 0),
          tasaAnualPct: Number(lastResult.tasaAnual || 0) * 100,
          meses: Number(lastResult.meses || 0),
          primerPago: primerPagoIso,
          diaPago: Number(primerPagoIso.slice(8, 10) || 0),
          // La mensualidad inicial del crédito permanece vigente hasta el
          // pago extraordinario. La posterior queda en cero al liquidar.
          mensualidad: Number(
            lastResult.liquidacionAnticipada
              ? (lastResult.mensualidadOriginal || 0)
              : (lastResult.mensualidad || 0)
          ),
          mensualidadPosteriorAbono: Number(lastResult.mensualidad || 0),
          abonoPagoN: Number(lastResult.abonoPagoN || 0),
          abonoExtraAplicado: Number(lastResult.abonoExtra || 0),
          liquidacionAnticipada: Boolean(lastResult.liquidacionAnticipada),
          periodoPagos: 'MENSUAL',
          pagosAnuales: Number(lastResult.pagosAnualesEfectivos ?? lastResult.pagosAnuales ?? 0),
          importeAnualidad: Number(lastResult.importeAnualidad || 0),
          totalPagos: Number(lastResult.totalPagos || 0),
          diasPeriodo: Number(lastResult.diasPeriodo || 30),
          ivaPct: Number(lastResult.ivaRate || IVA_RATE) * 100,
          mode: String(lastResult.mode || 'nueva')
        },
        pdfFilename: `CORRIDA_FINANCIERA_${contexto.folio}.pdf`,
        pdfBuffer
      };

      if (!esSolicitudValida()) throw new Error('La ventana original de SdV ya no esta disponible.');
      resolver(false);
      const listo = await verificar();
      if (idOperacion !== intento) return;
      if (!listo || conexion !== 'conectado') throw new Error('Espera a que se restablezca la conexión con SdV.');
      if (lastResult !== resultadoAplicado || comparar()) throw new Error('Los datos cambiaron. Vuelve a calcular.');
      if (performance.now() - inicioOperacion >= 120000) throw new Error('Se agotó la espera previa al envío.');
      if (identidad2D()!==enviada2D) throw new Error('La firma o las condiciones cambiaron. Revisa la corrida.');
      inicioTransferencia = performance.now();
      window.opener.postMessage(payload, ORIGIN, [pdfBuffer]);
      enviado = true;
    } catch (error) {
      if (idOperacion !== intento) return;
      mostrarRendimiento('NO COMPLETADO');
      aplicando = false;
      botonAplicar();
      estado(`No fue posible enviar la corrida: ${error.message || error}`, 'warn');
    }
  }

  document.addEventListener('jdjp:calculada', () => {
    if (!lastResult || !contexto || aplicando || incierta) return;
    repetida=!!ultima2D && identidad2D()===ultima2D;
    estado(repetida?'Esta corrida ya fue aplicada.':'Corrida calculada correctamente.', 'ok');
    botonAplicar();
  });
  function estado(text, tipo = '') {
    const control = document.getElementById('finSolicitudStatus');
    if (!control) return;
    control.hidden = false;
    control.className = `fin-solicitud-status ${tipo}`.trim();
    control.textContent = String(text || '');
  }

  window.setInterval(() => { vigilar(); botonAplicar(); }, 350);









  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  } else {
    iniciar();
  }
})();
