// =========================================================
//  TURNOS DE CAJA (tabla turnos; funciones abrir_turno, cerrar_turno y cerrar_turno_forzado)
//  - Estado en la Caja (administrador, cajero y cajero_cocina; cocina no): un botón compacto en la
//    fila de "En cola" de la Caja ("🟢 Turno 08:05 · Tamara" o "🟠 Sin turno · Abrir"; el detalle completo,
//    "Turno abierto desde 08:05 · Tamara · Efectivo inicial Bs 50", en su title y en las ventanas)
//    que abre Abrir / Cerrar turno, y un chip en la barra del modo tablet. Se lee al iniciar
//    sesión, con cada actualización (js/actualizar.js) y después de abrir o cerrar.
//  - Abrir turno: efectivo inicial y nota. Cerrar turno (cualquiera de caja: relevo): resumen de los
//    pagos del turno (pedido_pagos con su turno_id, sin anulados), efectivo contado con la
//    diferencia en vivo, y al confirmar el resultado guardado con impresión A4 o ticket 80 mm (el
//    mismo diseño del Cierre del día).
//  - Turnos obligatorios (Configuración › Seguridad de caja): sin turno abierto la Caja no cobra;
//    se avisa y se ofrece abrirlo, sin perder el pedido en curso.
//  - Historial de turnos (solo administrador): los últimos 30, con cierre forzado del abierto.
//  Horas siempre en hora de Bolivia (America/La_Paz).
// =========================================================
(function () {
  'use strict';

  const sb = () => window.supabaseClient;
  const tiene = p => !!(window.kmRoles && window.kmRoles.tiene(p));
  const $ = id => document.getElementById(id);
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const redondear2 = n => Math.round(Number(n || 0) * 100) / 100;
  const HORA = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const FECHA = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', year: 'numeric' });
  const hora = iso => { const d = new Date(iso); return iso && !isNaN(d) ? HORA.format(d) : '—'; };
  const fechaHora = iso => { const d = new Date(iso); return iso && !isNaN(d) ? `${FECHA.format(d)} ${HORA.format(d)}` : '—'; };
  const nombre = uid => { if (!uid) return '—'; try { return window.kmApp.nombreUsuario(uid) || '—'; } catch (e) { return '—'; } };
  const LIMITE_MS = 8000;
  function conLimite(promesa) {
    let t;
    const limite = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo. Revisa tu conexión e intenta de nuevo.')), LIMITE_MS); });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  const toastEl = $('toast');
  let toastTimer = null;
  function aviso(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3600);
  }
  const obligatorios = () => !!(window.kmNegocio && window.kmNegocio.turnosObligatorios());
  const letras = t => (String(t).match(/\p{L}/gu) || []).length;
  const numero = v => { const n = parseFloat(String(v).replace(',', '.')); return String(v).trim() !== '' && isFinite(n) ? n : null; };

  // ---------------- estado ----------------
  let turno = null;    // fila del turno abierto, o null
  let leido = false;   // si ya se leyó alguna vez (antes no se afirma "Sin turno")
  async function cargar() {
    if (!window.SUPABASE_USER_ID || !tiene('turno') || !sb()) return false;
    try {
      const { data, error } = await conLimite(sb().from('turnos').select('*').is('cerrado_at', null).order('abierto_at', { ascending: false }).limit(1));
      if (error) throw error;
      turno = (data && data[0]) || null;
      leido = true;
      pintar();
      return true;
    } catch (err) {
      console.warn('No se pudo leer el turno de caja:', (err && err.message) || err);
      return false;
    }
  }

  // ---------------- botón en la Caja (fila de "En cola") y chip en la barra (modo tablet) ----------------
  // Compactos, para no mover el resto de la Caja: el detalle completo va en el title y en las
  // ventanas. El botón lo dibuja js/cola.js en su cabecera (htmlCola). Tocarlo, o el chip, abre
  // Cerrar turno (si hay uno abierto) o Abrir turno.
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'turno-chip';
  chip.id = 'turnoChip';
  chip.hidden = true;
  const acciones = document.querySelector('.topbar-actions');
  if (acciones) acciones.insertBefore(chip, acciones.querySelector('.cuenta-icono-wrap'));
  const ver = () => tiene('turno') && !!window.SUPABASE_USER_ID;

  function textoTurno() {
    if (!turno) return obligatorios() ? '🟠 Sin turno abierto: abre el turno para empezar a vender' : '🟠 Sin turno abierto';
    return `🟢 Turno abierto desde ${hora(turno.abierto_at)} · ${nombre(turno.abierto_por)} · Efectivo inicial ${money(turno.efectivo_inicial)}`;
  }
  const estadoClase = () => (turno ? ' abierto' : (leido ? ' cerrado' : ''));
  function htmlCola() {
    if (!ver()) return '';
    const bloquea = leido && !turno && obligatorios();
    const texto = !leido ? '⏳ Turno' : (turno ? `🟢 Turno ${hora(turno.abierto_at)} · ${nombre(turno.abierto_por)}` : (bloquea ? '🟠 Abre el turno para vender' : '🟠 Sin turno · Abrir'));
    const t = esc(leido ? textoTurno() : 'Turno de caja');
    return `<button type="button" class="btn btn-ghost turno-caja${estadoClase()}${bloquea ? ' bloquea' : ''}" id="cajaTurno" data-turno-boton title="${t}" aria-label="${t}">${esc(texto)}</button>`;
  }
  function pintar() {
    chip.hidden = !ver();
    if (window.kmCola) window.kmCola.pintar();
    if (!ver()) return;
    chip.className = 'turno-chip' + estadoClase();
    // en pantallas angostas (celular) solo se ve el punto de color, para no quitarles lugar a las pestañas
    chip.innerHTML = !leido ? '<span class="turno-chip-punto">⏳</span><span class="turno-chip-texto"> Turno</span>'
      : `<span class="turno-chip-punto">${turno ? '🟢' : '🟠'}</span><span class="turno-chip-texto"> ${turno ? esc(hora(turno.abierto_at)) : 'Sin turno'}</span>`;
    chip.title = leido ? textoTurno() : 'Turno de caja';
    chip.setAttribute('aria-label', chip.title);
  }
  document.addEventListener('click', e => {
    if (!(e.target.closest && e.target.closest('[data-turno-boton]'))) return;
    if (turno) abrirVentanaCerrar(); else abrirVentanaAbrir();
  });
  chip.addEventListener('click', () => { if (turno) abrirVentanaCerrar(); else abrirVentanaAbrir(); });

  // ---------------- abrir turno ----------------
  const vAbrir = window.kmVentanas.crear('turnoModalAbrir', '🟢 Abrir turno', `
      <p class="turno-aviso-modal" id="turnoAbrirAviso" role="status" hidden></p>
      <div id="turnoAbrirForm">
        <label class="caja-label" for="turnoEfectivoInicial">Efectivo inicial en caja (Bs)</label>
        <input type="number" id="turnoEfectivoInicial" class="caja-input" inputmode="decimal" min="0" step="any" autocomplete="off" placeholder="0">
        <label class="caja-label" for="turnoAbrirNota">Nota (opcional)</label>
        <input type="text" id="turnoAbrirNota" class="caja-input" maxlength="200" autocomplete="off">
        <p class="auth-error" id="turnoAbrirError" role="alert" hidden></p>
      </div>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-turno-historial hidden>🗂 Turnos</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="turnoAbrirConfirmar">Abrir turno</button>`);
  function errorEn(id, t) { const e = $(id); e.textContent = t || ''; e.hidden = !t; }
  async function abrirVentanaAbrir(mensaje) {
    if (!tiene('turno')) return;
    $('turnoEfectivoInicial').value = '';
    $('turnoAbrirNota').value = '';
    errorEn('turnoAbrirError', '');
    const av = $('turnoAbrirAviso');
    av.textContent = mensaje || '';
    av.hidden = !mensaje;
    pintarAbrir();
    pintarBotonesHistorial();
    vAbrir.abrir();
    if (!turno) $('turnoEfectivoInicial').focus();
    await cargar();
    pintarAbrir();
  }
  function pintarAbrir() {
    const ya = !!turno;
    $('turnoAbrirForm').hidden = ya;
    $('turnoAbrirConfirmar').hidden = ya;
    if (ya) {
      const av = $('turnoAbrirAviso');
      av.textContent = `Ya hay un turno abierto: lo abrió ${nombre(turno.abierto_por)} el ${fechaHora(turno.abierto_at)}, con ${money(turno.efectivo_inicial)} de efectivo inicial.`;
      av.hidden = false;
    }
  }
  let abriendo = false;
  $('turnoAbrirConfirmar').addEventListener('click', async () => {
    if (abriendo) return;
    const v = numero($('turnoEfectivoInicial').value === '' ? '0' : $('turnoEfectivoInicial').value);
    if (v === null || v < 0) { errorEn('turnoAbrirError', 'Escribe el efectivo inicial: 0 o más.'); $('turnoEfectivoInicial').focus(); return; }
    abriendo = true;
    $('turnoAbrirConfirmar').disabled = true;
    errorEn('turnoAbrirError', '');
    try {
      const { error } = await conLimite(sb().rpc('abrir_turno', { p_efectivo_inicial: redondear2(v), p_notas: $('turnoAbrirNota').value.trim() || null }));
      if (error) throw error;
      await cargar();
      vAbrir.cerrar();
      aviso(`Turno abierto con ${money(v)} de efectivo inicial.`);
    } catch (err) {
      if (/ya hay un turno abierto/i.test(String((err && err.message) || ''))) { await cargar(); pintarAbrir(); }
      else errorEn('turnoAbrirError', `No se pudo abrir el turno: ${textoError(err)}`);
    } finally {
      abriendo = false;
      $('turnoAbrirConfirmar').disabled = false;
    }
  });

  // ---------------- cerrar turno ----------------
  const vCerrar = window.kmVentanas.crear('turnoModalCerrar', '🔒 Cerrar turno', `
      <div id="turnoCerrarResumen"><p class="empty-state">Calculando el turno…</p></div>
      <div id="turnoCerrarForm">
        <p class="turno-aviso-modal" id="turnoCerrarPendientes" role="status" hidden></p>
        <label class="caja-label" for="turnoEfectivoContado">Efectivo contado</label>
        <input type="number" id="turnoEfectivoContado" class="caja-input" inputmode="decimal" min="0" step="any" placeholder="Bs que hay en la caja" autocomplete="off">
        <div id="turnoDiferencia" class="caja-cierre-diferencia" aria-live="polite"></div>
        <label class="caja-label" for="turnoCerrarNota">Nota (opcional)</label>
        <input type="text" id="turnoCerrarNota" class="caja-input" maxlength="200" autocomplete="off">
        <p class="auth-error" id="turnoCerrarError" role="alert" hidden></p>
      </div>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-turno-historial hidden>🗂 Turnos</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="turnoImprimirA4" hidden>🖨 Imprimir A4</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="turnoImprimirTicket" hidden>🧾 Ticket 80 mm</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar id="turnoCerrarCancelar">Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="turnoCerrarConfirmar">Cerrar turno</button>`, { grande: true });
  let resumen = null;  // { turno, efectivo, qr, pedidos } del turno que se está cerrando
  let cerrado = null;  // { turno (fila final), r (lo que devolvió cerrar_turno) } para imprimir
  async function abrirVentanaCerrar() {
    if (!tiene('turno')) return;
    cerrado = null;
    resumen = null;
    $('turnoEfectivoContado').value = '';
    $('turnoCerrarNota').value = '';
    errorEn('turnoCerrarError', '');
    $('turnoCerrarForm').hidden = false;
    $('turnoCerrarConfirmar').hidden = false;
    $('turnoCerrarConfirmar').disabled = true;
    $('turnoCerrarCancelar').textContent = 'Cancelar';
    ['turnoImprimirA4', 'turnoImprimirTicket'].forEach(id => { $(id).hidden = true; });
    $('turnoCerrarResumen').innerHTML = '<p class="empty-state">Calculando el turno…</p>';
    $('turnoDiferencia').textContent = '';
    pintarBotonesHistorial();
    vCerrar.abrir();
    await cargar();
    if (!turno) {
      $('turnoCerrarResumen').innerHTML = '<p class="empty-state">No hay un turno abierto.</p>';
      $('turnoCerrarForm').hidden = true;
      $('turnoCerrarConfirmar').hidden = true;
      return;
    }
    const t = turno;
    try {
      const { data, error } = await conLimite(sb().from('pedido_pagos').select('monto,forma,pedido_id,anulado').eq('turno_id', t.id));
      if (error) throw error;
      const validos = (data || []).filter(pg => !pg.anulado);
      const suma = f => redondear2(validos.filter(pg => (pg.forma === 'deposito') === f).reduce((s, pg) => s + Number(pg.monto || 0), 0));
      resumen = { turno: t, efectivo: suma(false), qr: suma(true), pedidos: new Set(validos.map(pg => pg.pedido_id)).size };
    } catch (err) {
      $('turnoCerrarResumen').innerHTML = `<p class="empty-state">No se pudo calcular el turno: ${esc(textoError(err))}</p>`;
      return;
    }
    $('turnoCerrarResumen').innerHTML = resumenHTML(resumen);
    // ventas de hoy que quedaron sin cobrar (solo aviso)
    let pend = [];
    try {
      const h = window.kmApp.hoy();
      pend = window.kmApp.ventasDelLocal(h, h).filter(v => !v.cancelado && v.saldo > 0.004);
    } catch (e) { pend = []; }
    const p = $('turnoCerrarPendientes');
    p.textContent = pend.length ? `Ojo: hay ${pend.length === 1 ? '1 venta de hoy pendiente' : `${pend.length} ventas de hoy pendientes`} de cobro (${money(pend.reduce((s, v) => s + v.saldo, 0))}).` : '';
    p.hidden = !pend.length;
    $('turnoCerrarConfirmar').disabled = false;
    pintarDiferencia();
    $('turnoEfectivoContado').focus();
  }
  const esperado = r => redondear2(Number(r.turno.efectivo_inicial || 0) + r.efectivo);
  function resumenHTML(r) {
    const fila = (a, b, clase) => `<div class="ci-fila ${clase || ''}"><span>${a}</span><b>${b}</b></div>`;
    return `<div class="cierre turno-resumen">
        <div class="ci-sec">
          ${fila('Abrió', `${esc(nombre(r.turno.abierto_por))} · ${esc(fechaHora(r.turno.abierto_at))}`, 'largo')}
          ${fila('Efectivo inicial', money(r.turno.efectivo_inicial))}
          ${fila('Cobrado en efectivo', money(r.efectivo))}
          ${fila('Cobrado por QR', money(r.qr))}
          ${fila('Pedidos cobrados', r.pedidos)}
          ${fila('Efectivo esperado <small>(inicial + efectivo cobrado)</small>', money(esperado(r)), 'fuerte')}
        </div>
      </div>`;
  }
  function textoDif(dif) { return dif === 0 ? 'Cuadra: el efectivo contado es igual al esperado.' : (dif > 0 ? `Sobran ${money(dif)}` : `Faltan ${money(-dif)}`); }
  function pintarDiferencia() {
    if (!resumen) return;
    const c = numero($('turnoEfectivoContado').value);
    const el = $('turnoDiferencia');
    const dif = c === null ? null : redondear2(c - esperado(resumen));
    el.className = 'caja-cierre-diferencia' + (dif === null ? '' : dif === 0 ? ' ok' : dif > 0 ? ' sobra' : ' falta');
    el.textContent = dif === null ? `Efectivo esperado: ${money(esperado(resumen))}` : textoDif(dif);
  }
  $('turnoEfectivoContado').addEventListener('input', pintarDiferencia);
  let cerrando = false;
  $('turnoCerrarConfirmar').addEventListener('click', async () => {
    if (cerrando || !resumen) return;
    const c = numero($('turnoEfectivoContado').value);
    if (c === null || c < 0) { errorEn('turnoCerrarError', 'Escribe el efectivo contado (0 o más).'); $('turnoEfectivoContado').focus(); return; }
    cerrando = true;
    $('turnoCerrarConfirmar').disabled = true;
    errorEn('turnoCerrarError', '');
    const t = resumen.turno;
    try {
      const { data, error } = await conLimite(sb().rpc('cerrar_turno', { p_id: t.id, p_efectivo_contado: redondear2(c), p_notas: $('turnoCerrarNota').value.trim() || null }));
      if (error) throw error;
      const r = data || {};
      let fila = null;
      try { const x = await conLimite(sb().from('turnos').select('*').eq('id', t.id).maybeSingle()); fila = x.data || null; } catch (e) { fila = null; }
      cerrado = { turno: fila || { ...t, cerrado_por: window.SUPABASE_USER_ID, cerrado_at: new Date().toISOString(), notas: $('turnoCerrarNota').value.trim() || t.notas }, r };
      $('turnoCerrarResumen').innerHTML = `<p class="turno-ok" role="status">✓ Turno cerrado.</p>` + cierreTurnoHTML(cerrado.turno, r);
      $('turnoCerrarForm').hidden = true;
      $('turnoCerrarConfirmar').hidden = true;
      $('turnoCerrarCancelar').textContent = 'Cerrar';
      ['turnoImprimirA4', 'turnoImprimirTicket'].forEach(id => { $(id).hidden = false; });
      resumen = null;
      await cargar();
    } catch (err) {
      errorEn('turnoCerrarError', `No se pudo cerrar el turno: ${textoError(err)}`);
      if (/no hay un turno abierto|ya est[aá] cerrado/i.test(String((err && err.message) || ''))) cargar();
    } finally {
      cerrando = false;
      $('turnoCerrarConfirmar').disabled = false;
    }
  });
  // el comprobante (en la ventana y en el papel): el mismo diseño del Cierre del día
  function cierreTurnoHTML(t, r) {
    const fila = (a, b, clase) => `<div class="ci-fila ${clase || ''}"><span>${a}</span><b>${b}</b></div>`;
    const v = k => (r && r[k] !== undefined && r[k] !== null ? Number(r[k]) : (t[k] !== undefined && t[k] !== null ? Number(t[k]) : null));
    const dif = v('diferencia');
    const negocio = window.kmCaja && window.kmCaja.nombreNegocio ? window.kmCaja.nombreNegocio() : '';
    return `<div class="cierre">
        <div class="ci-cab">${esc(negocio)}<br><span>CIERRE DE TURNO</span></div>
        <div class="ci-sec">
          ${fila('Abrió', `${esc(nombre(t.abierto_por))} · ${esc(fechaHora(t.abierto_at))}`, 'largo')}
          ${fila('Cerró', `${esc(nombre(t.cerrado_por))} · ${esc(fechaHora(t.cerrado_at))}`, 'largo')}
          ${t.forzado ? fila('Cierre', 'FORZADO (sin contar el efectivo)', 'fuerte') : ''}
        </div>
        <h4>Arqueo de efectivo</h4>
        <div class="ci-sec">
          ${fila('Efectivo inicial', money(v('efectivo_inicial')))}
          ${r && r.cobrado_efectivo !== undefined ? fila('Cobrado en efectivo', money(r.cobrado_efectivo)) : ''}
          ${r && r.cobrado_qr !== undefined ? fila('Cobrado por QR', money(r.cobrado_qr)) : ''}
          ${r && r.pedidos_cobrados !== undefined ? fila('Pedidos cobrados', esc(r.pedidos_cobrados)) : ''}
          ${fila('Efectivo esperado', v('efectivo_esperado') === null ? '—' : money(v('efectivo_esperado')))}
          ${fila('Efectivo contado', v('efectivo_contado') === null ? '—' : money(v('efectivo_contado')))}
          ${fila('Diferencia', dif === null ? '—' : (dif === 0 ? 'Cuadra' : (dif > 0 ? 'Sobran ' : 'Faltan ') + money(Math.abs(dif))), 'fuerte')}
        </div>
        ${t.notas ? `<h4>Notas</h4><p class="ci-nada">${esc(t.notas)}</p>` : ''}
      </div>`;
  }
  function imprimir(formato) {
    if (!cerrado || !window.kmCaja || !window.kmCaja.imprimirHoja) return;
    window.kmCaja.imprimirHoja(`Cierre de turno ${fechaHora(cerrado.turno.cerrado_at)}`, cierreTurnoHTML(cerrado.turno, cerrado.r), formato);
  }
  $('turnoImprimirA4').addEventListener('click', () => imprimir('a4'));
  $('turnoImprimirTicket').addEventListener('click', () => imprimir('ticket'));

  // ---------------- historial de turnos y cierre forzado (solo administrador) ----------------
  // se abre con "🗂 Turnos" de las ventanas de abrir y cerrar turno, y desde Configuración
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-turno-historial]');
    if (!b) return;
    if (vAbrir.abierta()) vAbrir.cerrar();
    if (vCerrar.abierta()) vCerrar.cerrar();
    const conf = document.getElementById('modalConfiguracion');
    if (conf && !conf.hidden && b.closest('#modalConfiguracion')) conf.hidden = true;
    abrirHistorial();
  });
  function pintarBotonesHistorial() { document.querySelectorAll('[data-turno-historial]').forEach(b => { b.hidden = !tiene('turnosAdmin'); }); }
  const vHist = window.kmVentanas.crear('turnoModalHistorial', '🗂 Turnos de caja', `
      <p class="field-note">Los últimos 30 turnos. Horas de Bolivia.</p>
      <div id="turnoHistLista"><p class="empty-state">Cargando…</p></div>`,
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true, clase: 'turno-historial' });
  async function abrirHistorial() {
    if (!tiene('turnosAdmin')) return;
    vHist.abrir();
    await pintarHistorial();
  }
  async function pintarHistorial() {
    const cont = $('turnoHistLista');
    cont.innerHTML = '<p class="empty-state">Cargando…</p>';
    let filas = [];
    try {
      const { data, error } = await conLimite(sb().from('turnos').select('*').order('abierto_at', { ascending: false }).limit(30));
      if (error) throw error;
      filas = data || [];
    } catch (err) {
      cont.innerHTML = `<p class="empty-state">No se pudieron leer los turnos: ${esc(textoError(err))}</p>`;
      return;
    }
    if (!filas.length) { cont.innerHTML = '<p class="empty-state">Todavía no hay turnos.</p>'; return; }
    const dinero = n => (n === null || n === undefined ? '—' : money(n));
    cont.innerHTML = `<table class="turno-tabla"><thead><tr><th>Abierto</th><th>Cerrado</th><th>Abrió</th><th>Cerró</th><th class="num">Inicial</th><th class="num">Esperado</th><th class="num">Contado</th><th class="num">Diferencia</th><th>Notas</th></tr></thead><tbody>
      ${filas.map(t => {
        const dif = t.diferencia === null || t.diferencia === undefined ? null : Number(t.diferencia);
        const clase = dif === null ? '' : dif === 0 ? 'ok' : Math.abs(dif) < 10 ? 'sobra' : 'falta';
        return `<tr data-turno-id="${esc(t.id)}" class="${t.cerrado_at ? '' : 'turno-abierto'}">
          <td class="th-abierto">${esc(fechaHora(t.abierto_at))}</td>
          <td class="th-cerrado">${t.cerrado_at ? esc(fechaHora(t.cerrado_at)) : '<b class="turno-etiqueta abierto">ABIERTO</b>'}${t.forzado ? ' <b class="turno-etiqueta forzado">Forzado</b>' : ''}</td>
          <td class="th-abrio">${esc(nombre(t.abierto_por))}</td>
          <td class="th-cerro">${t.cerrado_por ? esc(nombre(t.cerrado_por)) : '—'}</td>
          <td class="num th-inicial">${dinero(t.efectivo_inicial)}</td>
          <td class="num th-esperado">${dinero(t.efectivo_esperado)}</td>
          <td class="num th-contado">${dinero(t.efectivo_contado)}</td>
          <td class="num th-dif"><span class="turno-dif ${clase}">${dif === null ? '—' : dif === 0 ? 'Cuadra' : (dif > 0 ? '+' : '−') + money(Math.abs(dif))}</span></td>
          <td class="th-notas">${esc(t.notas || '')}${t.cerrado_at ? '' : ' <button type="button" class="btn btn-ghost btn-sm turno-forzar" data-turno-forzar="' + esc(t.id) + '">Cierre forzado</button>'}</td>
        </tr>`;
      }).join('')}
    </tbody></table>`;
  }
  $('turnoHistLista').addEventListener('click', e => {
    const b = e.target.closest('[data-turno-forzar]');
    if (b) abrirForzado(b.dataset.turnoForzar);
  });
  const vForzar = window.kmVentanas.crear('turnoModalForzado', '⚠ Cierre forzado', `
      <p class="turno-aviso-modal">Cierra sin contar el efectivo; queda registrado como forzado, con tu nombre y el motivo.</p>
      <label class="caja-label" for="turnoForzadoMotivo">Motivo</label>
      <input type="text" id="turnoForzadoMotivo" class="caja-input" maxlength="200" autocomplete="off" placeholder="Ej.: la cajera se fue sin cerrar">
      <p class="auth-error" id="turnoForzadoError" role="alert" hidden></p>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil turno-peligro" id="turnoForzadoConfirmar">Cerrar sin contar</button>`);
  let forzarId = null, forzando = false;
  function abrirForzado(id) {
    if (!tiene('turnosAdmin')) return;
    forzarId = id;
    $('turnoForzadoMotivo').value = '';
    errorEn('turnoForzadoError', '');
    vForzar.abrir();
    $('turnoForzadoMotivo').focus();
  }
  $('turnoForzadoConfirmar').addEventListener('click', async () => {
    if (forzando || !forzarId) return;
    const motivo = $('turnoForzadoMotivo').value.trim();
    if (letras(motivo) < 3) { errorEn('turnoForzadoError', 'Escribe el motivo (mínimo 3 letras).'); $('turnoForzadoMotivo').focus(); return; }
    forzando = true;
    $('turnoForzadoConfirmar').disabled = true;
    try {
      const { error } = await conLimite(sb().rpc('cerrar_turno_forzado', { p_id: forzarId, p_motivo: motivo }));
      if (error) throw error;
      vForzar.cerrar();
      aviso('Turno cerrado (forzado).');
      await cargar();
      if (vHist.abierta()) await pintarHistorial();
    } catch (err) {
      errorEn('turnoForzadoError', `No se pudo cerrar el turno: ${textoError(err)}`);
    } finally {
      forzando = false;
      $('turnoForzadoConfirmar').disabled = false;
    }
  });

  // ---------------- turnos obligatorios: antes de cobrar ----------------
  // true si se puede cobrar. Con turnos obligatorios y sin turno abierto, ofrece abrirlo (el pedido
  // en curso queda como está). Lee el turno (y, si no hay, la configuración) recién, por si otro
  // dispositivo lo cerró o activó la obligación; si la base no responde, deja seguir (ella decide).
  async function puedeCobrar() {
    if (!tiene('turno')) return true;
    const ok = await cargar();
    if (turno) return true;
    if (window.kmNegocio && ok) await window.kmNegocio.cargar();
    if (!obligatorios()) return true;
    if (!ok) return true;
    pintar();
    abrirVentanaAbrir('Abre el turno para empezar a vender. El pedido en curso no se pierde.');
    return false;
  }

  // ---------------- cuándo se lee ----------------
  document.addEventListener('km:rol', e => {
    turno = null; leido = false;
    [vAbrir, vCerrar, vHist, vForzar].forEach(v => { v.el.hidden = true; });
    pintar();
    if (e.detail) cargar();
  });
  document.addEventListener('km:negocio', pintar);
  document.addEventListener('km:usuarios-nombres', pintar);

  window.kmTurno = {
    cargar,
    htmlCola,
    puedeCobrar,
    abierto: () => (turno ? { ...turno } : null),
    abrirVentanaAbrir,
    abrirVentanaCerrar,
    abrirHistorial,
  };
  pintar();
  if (window.SUPABASE_USER_ID) cargar();
})();
