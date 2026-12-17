// =========================================================
//  PIN DE ADMINISTRADOR
//  1) Autorización: cuando alguien que no es administrador (cajero, cajero_cocina) anula una venta,
//     anula un pago o reactiva, y esa acción está en Configuración › Seguridad de caja
//     (negocio_config.pin_acciones), un administrador escribe su PIN en la ventana "Autorización
//     de administrador". autorizar_con_pin(pin, acción) deja una autorización de un solo uso por 2
//     minutos y enseguida se llama a la función de la acción (anular_pedido, anular_pago_pedido,
//     reactivar_pedido), sin cambios. Si la base pide el PIN aunque acá no estaba configurado
//     ("Requiere el PIN de un administrador"), se abre la misma ventana y se reintenta una vez.
//     Un administrador nunca necesita PIN.
//     Si no hay un administrador en el local, la misma ventana ofrece "Pedir aprobación a un
//     administrador" (pedir_aprobacion): la ven en la campana 🔔 (js/aprobaciones.js) y la aprueban o
//     rechazan desde su sesión. Acá se consulta la solicitud cada 3 s; aprobada → usar_aprobacion y
//     enseguida la acción original. El campo de PIN sigue disponible mientras se espera.
//  2) Configuración › Seguridad de caja (solo administrador): crear o cambiar el PIN
//     (establecer_pin), qué acciones lo piden y si los turnos son obligatorios.
//  Seguridad: el PIN solo vive en el campo mientras se escribe. Se lee, se borra el campo y se manda
//  a la base; nunca se guarda (ni en memoria de la app, ni en localStorage, ni en la URL) ni se
//  escribe en la consola.
// =========================================================
(function () {
  'use strict';

  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.KM_ROL && window.KM_ROL.rol === 'administrador');
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  const $ = id => document.getElementById(id);
  const ACCIONES = { anular: 'Anular una venta o un pedido', anular_pago: 'Anular un pago', reactivar: 'Reactivar una venta o un pedido' };
  const FORMATO_HORA_LA_PAZ = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const horaLaPaz = iso => { const d = new Date(iso); return isNaN(d) ? '' : FORMATO_HORA_LA_PAZ.format(d); };
  // un PIN válido para la pantalla: de 6 a 12 números y no obvio (todos iguales o seguidos)
  function errorPin(pin) {
    if (!/^\d{6,12}$/.test(pin)) return 'El PIN tiene que tener de 6 a 12 números.';
    if (/^(\d)\1+$/.test(pin)) return 'Ese PIN es muy fácil de adivinar (todos los números iguales).';
    const sube = '01234567890123456789', baja = '98765432109876543210';
    if (sube.includes(pin) || baja.includes(pin)) return 'Ese PIN es muy fácil de adivinar (números seguidos).';
    return null;
  }
  // campo de PIN: tipo password, teclado numérico y sin que el navegador ofrezca guardarlo
  const campoPin = (id, etiqueta) => `
    <label class="caja-label" for="${id}">${etiqueta}</label>
    <input type="password" id="${id}" name="km-${id}-${Math.random().toString(36).slice(2, 8)}" class="caja-input pin-campo" inputmode="numeric" pattern="[0-9]*" maxlength="12" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore>`;

  // ---------------- 1) autorización de administrador ----------------
  let pedido = null; // { accion, contexto, resolver, rechazar } de la ventana abierta
  let bloqueadoHasta = 0;
  let timerBloqueo = null;
  const ventanaAuto = window.kmVentanas.crear('pinModalAutorizar', '🔐 Autorización de administrador', `
      <p class="pin-explica" id="pinAutorizarQue"></p>
      <form id="pinAutorizarForm" autocomplete="off" novalidate>
        ${campoPin('pinAutorizarCampo', 'PIN del administrador')}
        <p class="auth-error" id="pinAutorizarError" role="alert" hidden></p>
        <button type="submit" hidden></button>
      </form>
      <div class="pin-aprobacion" id="pinAprobacion" hidden>
        <button type="button" class="btn btn-ghost caja-btn-tactil" id="pinPedirAprobacion">📲 Pedir aprobación a un administrador</button>
        <div class="pin-esperando" id="pinEsperando" role="status" hidden>
          <span id="pinEsperandoTexto"></span>
          <button type="button" class="btn btn-ghost caja-btn-tactil" id="pinCancelarSolicitud">Cancelar solicitud</button>
        </div>
        <p class="pin-aprobacion-aviso" id="pinAprobacionAviso" role="status" hidden></p>
      </div>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="pinAutorizarAceptar">Autorizar</button>`,
    { clase: 'pin-ventana', sinCerrarFuera: true, alCerrar: () => cancelarPedido() });
  function limpiarCampo() { const c = $('pinAutorizarCampo'); if (c) c.value = ''; }
  function errorAuto(texto) { const e = $('pinAutorizarError'); e.textContent = texto || ''; e.hidden = !texto; }
  function cancelarPedido() {
    limpiarCampo();
    errorAuto('');
    terminarSolicitud(true);
    if (!pedido) return;
    const p = pedido;
    pedido = null;
    const err = new Error('No se hizo: hace falta la autorización de un administrador.');
    err.cancelado = true;
    p.rechazar(err);
  }
  function pintarBloqueo() {
    const bloqueado = Date.now() < bloqueadoHasta;
    $('pinAutorizarCampo').disabled = bloqueado;
    $('pinAutorizarAceptar').disabled = bloqueado;
    if (bloqueado) errorAuto(`Demasiados intentos. Bloqueado hasta las ${horaLaPaz(bloqueadoHasta)}.`);
    clearTimeout(timerBloqueo);
    if (bloqueado) timerBloqueo = setTimeout(() => { errorAuto(''); pintarBloqueo(); if (ventanaAuto.abierta()) $('pinAutorizarCampo').focus(); }, Math.min(bloqueadoHasta - Date.now() + 200, 2147483000));
  }
  // abre la ventana y espera: se resuelve cuando un administrador autorizó; se rechaza si se cancela
  // contexto = { pedidoId, pagoId, motivo }: sin pedidoId no se ofrece pedir aprobación
  function pedirAutorizacion(accion, contexto) {
    if (pedido) cancelarPedido();
    return new Promise((resolver, rechazar) => {
      pedido = { accion, contexto: contexto || {}, resolver, rechazar };
      limpiarCampo();
      errorAuto('');
      const remota = !!(contexto && contexto.pedidoId) && !esAdmin();
      $('pinAutorizarQue').textContent = `${ACCIONES[accion] || 'Esta acción'} necesita la autorización de un administrador. Pídele que escriba su PIN${remota ? ' o, si no está en el local, pídele la aprobación desde aquí' : ''}.`;
      $('pinAprobacion').hidden = !remota;
      pintarSolicitud('', '');
      ventanaAuto.abrir();
      pintarBloqueo();
      if (!$('pinAutorizarCampo').disabled) $('pinAutorizarCampo').focus();
    });
  }
  let autorizando = false;
  async function autorizar() {
    if (!pedido || autorizando || Date.now() < bloqueadoHasta) return;
    const campo = $('pinAutorizarCampo');
    const valor = campo.value.trim();
    campo.value = ''; // el PIN no queda en la pantalla
    if (!/^\d{6,12}$/.test(valor)) { errorAuto('El PIN tiene de 6 a 12 números.'); campo.focus(); return; }
    autorizando = true;
    $('pinAutorizarAceptar').disabled = true;
    errorAuto('');
    let r = null, fallo = null;
    try {
      const { data, error } = await sb().rpc('autorizar_con_pin', { p_pin: valor, p_accion: pedido.accion });
      if (error) throw error;
      r = data || {};
    } catch (err) {
      fallo = err;
    } finally {
      autorizando = false;
      $('pinAutorizarAceptar').disabled = false;
    }
    if (!pedido) return; // se canceló mientras tanto
    if (fallo) { errorAuto(`No se pudo verificar el PIN: ${textoError(fallo)}`); campo.focus(); return; }
    if (r.ok === true) {
      terminarSolicitud(true); // con el PIN ya no hace falta la solicitud pendiente
      autorizado(r.admin || '');
      return;
    }
    if (r.motivo === 'bloqueado') {
      bloqueadoHasta = Date.parse(r.bloqueado_hasta) || (Date.now() + 5 * 60000);
      pintarBloqueo();
      return;
    }
    const n = Number(r.intentos_restantes);
    errorAuto(Number.isFinite(n) ? `PIN incorrecto. Te ${n === 1 ? 'queda 1 intento' : `quedan ${n} intentos`}.` : 'PIN incorrecto.');
    campo.focus();
  }
  $('pinAutorizarAceptar').addEventListener('click', autorizar);
  $('pinAutorizarForm').addEventListener('submit', e => { e.preventDefault(); autorizar(); });
  // cierra la ventana sin cancelar y sigue con la acción
  function autorizado(admin) {
    const p = pedido;
    pedido = null;
    limpiarCampo();
    ventanaAuto.el.hidden = true; // sin alCerrar: no es una cancelación
    if (p) p.resolver(admin);
  }

  // ---- aprobación remota (sin PIN) ----
  let solicitud = null; // { id, expira, timer } de la solicitud pendiente de esta ventana
  const CONSULTA_MS = 3000;
  function pintarSolicitud(esperando, aviso) {
    $('pinPedirAprobacion').hidden = !!esperando;
    $('pinEsperando').hidden = !esperando;
    $('pinEsperandoTexto').textContent = esperando || '';
    const a = $('pinAprobacionAviso');
    a.textContent = aviso || '';
    a.hidden = !aviso;
  }
  // deja de consultar; si sigue pendiente y cancelar es true, la cancela en la base
  function terminarSolicitud(cancelar) {
    if (!solicitud) return;
    const s = solicitud;
    solicitud = null;
    clearTimeout(s.timer);
    if (cancelar) sb().rpc('cancelar_solicitud', { p_id: s.id }).then(() => {}, () => {}); // si ya no estaba pendiente, no pasa nada
  }
  let pidiendo = false;
  async function pedirAprobacion() {
    if (!pedido || pidiendo || solicitud || esAdmin()) return;
    const c = pedido.contexto || {};
    if (!c.pedidoId) return;
    pidiendo = true;
    $('pinPedirAprobacion').disabled = true;
    pintarSolicitud('', '');
    try {
      const { data, error } = await sb().rpc('pedir_aprobacion', { p_accion: pedido.accion, p_pedido_id: c.pedidoId, p_pago_id: c.pagoId || null, p_motivo: c.motivo || '' });
      if (error) throw error;
      if (!pedido) return;
      solicitud = { id: data, expira: null, timer: null };
      pintarSolicitud('Esperando la aprobación de un administrador…', '');
      await consultarSolicitud();
    } catch (err) {
      pintarSolicitud('', `No se pudo pedir la aprobación: ${textoError(err)}`);
    } finally {
      pidiendo = false;
      $('pinPedirAprobacion').disabled = false;
    }
  }
  async function consultarSolicitud() {
    const s = solicitud;
    if (!s || !pedido) return;
    let fila = null;
    try {
      const { data, error } = await sb().from('solicitudes_aprobacion').select('estado,resuelta_nombre,expira_at').eq('id', s.id).maybeSingle();
      if (error) throw error;
      fila = data;
    } catch (err) { fila = undefined; /* sin conexión: se vuelve a intentar */ }
    if (s !== solicitud || !pedido) return;
    if (fila === null) { terminarSolicitud(false); pintarSolicitud('', 'La solicitud ya no existe. Puedes volver a pedirla o usar el PIN.'); return; }
    if (fila) {
      s.expira = Date.parse(fila.expira_at) || s.expira;
      if (fila.estado === 'aprobada') { await usarAprobacion(s.id); return; }
      if (fila.estado === 'rechazada') { terminarSolicitud(false); pintarSolicitud('', `Rechazada por ${fila.resuelta_nombre || 'un administrador'}.`); return; }
      if (fila.estado === 'cancelada') { terminarSolicitud(false); cancelarPedido(); ventanaAuto.el.hidden = true; return; }
      if (fila.estado !== 'pendiente' || (s.expira && s.expira <= Date.now())) {
        terminarSolicitud(true);
        pintarSolicitud('', 'No respondieron a tiempo. Puedes volver a pedirla o usar el PIN.');
        return;
      }
      pintarSolicitud(`Esperando la aprobación de un administrador… Vence a las ${horaLaPaz(s.expira)}.`, '');
    }
    s.timer = setTimeout(consultarSolicitud, CONSULTA_MS);
  }
  // aprobada: deja la autorización (usar_aprobacion) y enseguida sigue la acción original
  async function usarAprobacion(id) {
    terminarSolicitud(false);
    try {
      const { data, error } = await sb().rpc('usar_aprobacion', { p_id: id });
      if (error) throw error;
      if (!data || data.ok === false) throw new Error('La solicitud no está aprobada');
      autorizado(data.aprobada_por || '');
    } catch (err) {
      pintarSolicitud('', `No se pudo usar la aprobación: ${textoError(err)}`);
    }
  }
  $('pinPedirAprobacion').addEventListener('click', pedirAprobacion);
  $('pinCancelarSolicitud').addEventListener('click', () => { terminarSolicitud(true); pintarSolicitud('', 'Solicitud cancelada.'); });

  // Hace una acción que puede pedir PIN. fn() llama a la función de la base y lanza el error si falla.
  // accion: 'anular' (también "Anular y rehacer"), 'anular_pago' o 'reactivar'.
  // contexto = { pedidoId, pagoId, motivo }: permite pedir la aprobación remota.
  async function conPin(accion, fn, contexto) {
    if (esAdmin()) return fn();
    const configurada = !!(window.kmNegocio && window.kmNegocio.pinAcciones().includes(accion));
    if (configurada) {
      await pedirAutorizacion(accion, contexto);
      return fn();
    }
    try {
      return await fn();
    } catch (err) {
      if (!window.kmEsErrorDePin || !window.kmEsErrorDePin(err)) throw err;
      // la base lo pide aunque acá no estaba configurado (otro equipo lo activó): una vez
      await pedirAutorizacion(accion, contexto);
      if (window.kmNegocio) window.kmNegocio.cargar();
      return fn();
    }
  }

  // ---------------- 2) Configuración › Seguridad de caja ----------------
  let tienePin = null; // null = no se sabe todavía
  function estado(texto, tipo) {
    const el = $('seguridadEstado');
    if (!el) return;
    el.textContent = texto || '';
    el.className = 'config-negocio-estado' + (tipo ? ' ' + tipo : '');
  }
  function pintarSeguridad() {
    const sec = $('configSeguridad');
    if (!sec) return;
    sec.hidden = !esAdmin();
    if (!esAdmin()) return;
    $('seguridadPinEstado').textContent = tienePin === null ? 'Consultando…' : (tienePin ? 'Configurado ✓' : 'Sin PIN');
    $('seguridadPinEstado').className = 'pin-estado' + (tienePin ? ' ok' : '');
    $('seguridadPinBoton').textContent = tienePin ? 'Cambiar PIN' : 'Crear PIN';
    const acciones = window.kmNegocio ? window.kmNegocio.pinAcciones() : [];
    document.querySelectorAll('#configSeguridad [data-pin-accion]').forEach(c => {
      c.checked = acciones.includes(c.dataset.pinAccion);
      c.disabled = !tienePin;
    });
    $('seguridadSinPin').hidden = !!tienePin;
    $('seguridadTurnos').checked = !!(window.kmNegocio && window.kmNegocio.turnosObligatorios());
  }
  async function consultarPin() {
    if (!esAdmin()) return;
    try {
      const { data, error } = await sb().rpc('tiene_pin');
      if (error) throw error;
      tienePin = data === true;
    } catch (err) {
      console.warn('No se pudo saber si hay PIN de administrador:', (err && err.message) || err);
    }
    pintarSeguridad();
  }
  async function guardarConfig(campos, ok) {
    estado('Guardando…');
    try {
      await window.kmNegocio.actualizar(campos);
      estado(ok, 'ok');
    } catch (err) {
      estado(`No se pudo guardar: ${textoError(err)}.`, 'error');
    }
    pintarSeguridad();
  }
  if ($('configSeguridad')) {
    document.querySelectorAll('#configSeguridad [data-pin-accion]').forEach(c => c.addEventListener('change', () => {
      if (!esAdmin() || !tienePin) { pintarSeguridad(); return; }
      const lista = [...document.querySelectorAll('#configSeguridad [data-pin-accion]')].filter(x => x.checked).map(x => x.dataset.pinAccion);
      guardarConfig({ pin_acciones: lista }, lista.length ? '✓ Guardado: esas acciones piden el PIN de un administrador.' : '✓ Guardado: ninguna acción pide PIN.');
    }));
    $('seguridadTurnos').addEventListener('change', () => {
      if (!esAdmin()) { pintarSeguridad(); return; }
      const si = $('seguridadTurnos').checked;
      guardarConfig({ turnos_obligatorios: si }, si ? '✓ Turnos obligatorios: en todos los dispositivos, la Caja no cobra sin un turno abierto.' : '✓ Turnos no obligatorios: se puede cobrar sin turno abierto.');
    });
    $('seguridadPinBoton').addEventListener('click', abrirCambioPin);
  }
  if ($('btnConfiguracion')) $('btnConfiguracion').addEventListener('click', () => { estado(''); pintarSeguridad(); consultarPin(); });
  document.addEventListener('km:negocio', pintarSeguridad);
  // al cambiar de sesión: nada queda abierto ni pendiente
  document.addEventListener('km:rol', () => {
    tienePin = null;
    if (ventanaAuto.abierta()) ventanaAuto.cerrar(); else cancelarPedido();
    if (ventanaPin.abierta()) ventanaPin.cerrar();
    pintarSeguridad();
  });

  // crear o cambiar el PIN
  const ventanaPin = window.kmVentanas.crear('pinModalCambiar', '🔐 PIN de administrador', `
      <form id="pinCambiarForm" autocomplete="off" novalidate>
        <p class="pin-explica">De 6 a 12 números. Evita los fáciles de adivinar (111111, 123456…). No lo compartas: con él se autorizan anulaciones desde la sesión de un cajero.</p>
        <div id="pinCambiarActualFila">${campoPin('pinCambiarActual', 'PIN actual')}</div>
        ${campoPin('pinCambiarNuevo', 'PIN nuevo')}
        ${campoPin('pinCambiarRepetir', 'Repite el PIN nuevo')}
        <p class="auth-error" id="pinCambiarError" role="alert" hidden></p>
        <button type="submit" hidden></button>
      </form>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="pinCambiarGuardar">Guardar PIN</button>`,
    { clase: 'pin-ventana', sinCerrarFuera: true, alCerrar: () => limpiarCambio() });
  const CAMPOS_CAMBIO = ['pinCambiarActual', 'pinCambiarNuevo', 'pinCambiarRepetir'];
  function limpiarCambio() { CAMPOS_CAMBIO.forEach(id => { $(id).value = ''; }); errorCambio(''); }
  function errorCambio(t) { const e = $('pinCambiarError'); e.textContent = t || ''; e.hidden = !t; }
  function abrirCambioPin() {
    if (!esAdmin()) return;
    limpiarCambio();
    $('pinCambiarActualFila').hidden = !tienePin;
    ventanaPin.abrir();
    $(tienePin ? 'pinCambiarActual' : 'pinCambiarNuevo').focus();
  }
  let guardandoPin = false;
  async function guardarPin() {
    if (guardandoPin || !esAdmin()) return;
    const actual = $('pinCambiarActual').value.trim(), nuevo = $('pinCambiarNuevo').value.trim(), repetir = $('pinCambiarRepetir').value.trim();
    const error = (tienePin && !/^\d{6,12}$/.test(actual)) ? 'Escribe tu PIN actual (de 6 a 12 números).'
      : errorPin(nuevo) || (nuevo !== repetir ? 'Los dos PIN nuevos no coinciden.' : null);
    if (error) {
      CAMPOS_CAMBIO.forEach(id => { $(id).value = ''; });
      errorCambio(error);
      $(tienePin ? 'pinCambiarActual' : 'pinCambiarNuevo').focus();
      return;
    }
    CAMPOS_CAMBIO.forEach(id => { $(id).value = ''; }); // nada queda en la pantalla
    guardandoPin = true;
    $('pinCambiarGuardar').disabled = true;
    errorCambio('');
    try {
      const { error: e } = await sb().rpc('establecer_pin', { p_pin: nuevo, p_pin_actual: tienePin ? actual : null });
      if (e) throw e;
      tienePin = true;
      ventanaPin.cerrar();
      estado('✓ PIN de administrador guardado.', 'ok');
      pintarSeguridad();
    } catch (err) {
      errorCambio(`No se pudo guardar el PIN: ${textoError(err)}`);
      $(tienePin ? 'pinCambiarActual' : 'pinCambiarNuevo').focus();
    } finally {
      guardandoPin = false;
      $('pinCambiarGuardar').disabled = false;
    }
  }
  $('pinCambiarGuardar').addEventListener('click', guardarPin);
  $('pinCambiarForm').addEventListener('submit', e => { e.preventDefault(); guardarPin(); });

  window.kmPin = { conPin, pedirAutorizacion, consultarPin };
  pintarSeguridad();
})();
