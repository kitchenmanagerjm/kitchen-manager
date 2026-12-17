// =========================================================
//  ACTUALIZAR Y RECARGAR
//  - "↻ Actualizar" (encabezado y barra del modo tablet): vuelve a leer pedidos, pagos,
//    clientes y productos / precios de venta, sin cerrar sesión, sin vaciar el pedido en curso
//    de la Caja y sin mover la pantalla. Muestra "Actualizando…" y luego "Actualizado hace N s".
//  - Automático: cada 30 s mientras la app está a la vista, y al volver a ella (si pasaron más
//    de 15 s), con una consulta liviana: los pedidos de hoy y los encargos pendientes. No se
//    actualiza en segundo plano, ni mientras se escribe en un campo, ni con una ventana abierta,
//    ni durante un cobro.
//  - Sin red: aviso discreto "Sin conexión · reintentando"; al volver la red se actualiza solo.
//  - "⟳ Recargar app" (Configuración y barra del modo tablet): carga la versión más nueva sin
//    usar la caché (y limpia la de un service worker si hubiera alguno), sin cerrar sesión ni
//    borrar lo que js/limpieza-local.js conserva. Si hay un pedido en curso, pregunta antes.
//  Solo usa lecturas que cada rol ya hace (js/app.js las arma según sus permisos).
// =========================================================
(function () {
  'use strict';

  const AUTO_MS = 30000;
  const AL_VOLVER_MS = 15000;
  const api = () => window.kmApp;
  const $ = id => document.getElementById(id);
  let ultimo = 0;          // última actualización correcta (ms)
  let enCurso = null;      // promesa de la actualización en marcha
  let sinConexion = false;
  let otraVez = false;     // se pidió otra actualización mientras una estaba en marcha

  // ---------------- cuándo se puede actualizar solo ----------------
  function hayVentanaAbierta() {
    return [...document.querySelectorAll('.modal-backdrop')].some(m => !m.hidden) || document.body.classList.contains('caja-cobrando');
  }
  function escribiendo() {
    const a = document.activeElement;
    return !!a && a !== document.body && a.matches('textarea, [contenteditable=""], [contenteditable="true"], input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"])');
  }
  function sePuedeSolo() {
    return !!window.SUPABASE_USER_ID && document.visibilityState === 'visible' && !hayVentanaAbierta() && !escribiendo();
  }

  // ---------------- estado ("Actualizado hace N s") ----------------
  function textoHace() {
    if (!ultimo) return '';
    const s = Math.max(0, Math.round((Date.now() - ultimo) / 1000));
    return s < 60 ? `Actualizado hace ${s} s` : `Actualizado hace ${Math.floor(s / 60)} min`;
  }
  function pintarEstado(fijo) {
    const el = $('actualizarEstado');
    if (!el) return;
    const t = fijo || (sinConexion ? 'Sin conexión · reintentando' : textoHace());
    if (el.textContent !== t) el.textContent = t;
    el.classList.toggle('sin-conexion', !fijo && sinConexion);
    const b = $('btnActualizar');
    if (b) b.classList.toggle('sin-conexion', sinConexion);
  }

  // completo = true (botón): pedidos, pagos, clientes y productos; si no, la consulta liviana
  // (pedidos de hoy y encargos pendientes). forzar = aunque haya una ventana abierta o se escriba.
  function actualizar(op) {
    const o = op || {};
    if (!window.SUPABASE_USER_ID || !api() || !api().refrescarPedidosDeHoy) return Promise.resolve(false);
    // si ya hay una en marcha, se anota otra para cuando termine (pudo empezar antes del cambio)
    if (enCurso) { otraVez = o.completo ? 'completa' : (otraVez || 'liviana'); return enCurso; }
    if (!o.completo && !o.forzar && !sePuedeSolo()) return Promise.resolve(false);
    const boton = $('btnActualizar');
    if (o.completo) { pintarEstado('Actualizando…'); if (boton) boton.disabled = true; }
    // botón: si al redibujar la página se movió, vuelve donde estaba, salvo que la persona haya
    // tocado, desplazado o escrito mientras tanto (nunca se pelea con ella). Las automáticas no
    // tocan la posición.
    const x = window.scrollX, y = window.scrollY;
    let tocó = false;
    const alTocar = () => { tocó = true; };
    const EVENTOS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    if (o.completo) EVENTOS.forEach(ev => window.addEventListener(ev, alTocar, { passive: true, capture: true }));
    enCurso = (async () => {
      try {
        if (o.completo) {
          await api().actualizarTodo();
          if (window.kmCaja && window.kmCaja.recargarProductos) await window.kmCaja.recargarProductos();
        } else {
          await api().refrescarPedidosDeHoy();
        }
        sinConexion = false;
        ultimo = Date.now();
        return true;
      } catch (err) {
        console.warn('No se pudo actualizar (se mantiene lo que había):', (err && err.message) || err);
        sinConexion = true;
        return false;
      } finally {
        if (window.kmCola) { window.kmCola.conexion(!sinConexion); window.kmCola.pintar(); }
        if (window.kmTurno && !sinConexion) window.kmTurno.cargar(); // turno de caja (otro equipo pudo abrirlo o cerrarlo)
        if (o.completo) {
          EVENTOS.forEach(ev => window.removeEventListener(ev, alTocar, { capture: true }));
          if (!tocó && (window.scrollX !== x || window.scrollY !== y)) window.scrollTo(x, y); // sin mover la pantalla
        }
        if (boton) boton.disabled = false;
        enCurso = null;
        pintarEstado();
        if (otraVez) { const completa = otraVez === 'completa'; otraVez = false; setTimeout(() => actualizar({ forzar: true, completo: completa }), 0); }
      }
    })();
    return enCurso;
  }

  // ---------------- Recargar app (versión nueva, sin cerrar sesión) ----------------
  async function recargarApp() {
    const items = window.kmCaja && window.kmCaja.itemsEnCurso ? window.kmCaja.itemsEnCurso() : 0;
    if (items > 0 && !confirm(`El pedido en curso tiene ${items} producto${items === 1 ? '' : 's'}. Si recargas la app, ese pedido se pierde. ¿Recargar de todas formas?`)) return false;
    pintarEstado('Recargando…');
    // la app no usa service worker; si hubiera alguno (o su caché), se quita
    try { if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch (e) { /* sin service worker */ }
    try { if (window.caches && caches.keys) for (const k of await caches.keys()) await caches.delete(k); } catch (e) { /* sin caché de service worker */ }
    // se vuelven a pedir la página, los scripts y los estilos saltando la caché del navegador, y
    // recién ahí se recarga (así usa la versión nueva). localStorage no se toca: la sesión sigue.
    const propias = [location.href.split('#')[0]]
      .concat([...document.scripts].map(s => s.src), [...document.querySelectorAll('link[rel="stylesheet"], link[rel="manifest"]')].map(l => l.href))
      .filter(u => { try { return u && new URL(u, location.href).origin === location.origin; } catch (e) { return false; } });
    await Promise.all(propias.map(u => fetch(u, { cache: 'reload' }).catch(() => null)));
    location.reload();
    return true;
  }

  // ---------------- botones y eventos ----------------
  const btn = $('btnActualizar');
  if (btn) btn.addEventListener('click', () => actualizar({ completo: true }));
  ['btnRecargarApp', 'configRecargarApp'].forEach(id => { const b = $(id); if (b) b.addEventListener('click', recargarApp); });

  setInterval(() => {
    // la campana 🔔 (js/aprobaciones.js) consulta sus pendientes en cada vuelta, aunque haya una ventana
    // abierta: es una lectura liviana y el administrador tiene que enterarse a tiempo
    if (window.kmAprobaciones) window.kmAprobaciones.consultar();
    if (sePuedeSolo()) actualizar();
  }, AUTO_MS);
  setInterval(() => pintarEstado(), 5000);
  function alVolver() {
    if (document.visibilityState === 'visible' && window.SUPABASE_USER_ID && Date.now() - ultimo > AL_VOLVER_MS) actualizar();
  }
  document.addEventListener('visibilitychange', alVolver);
  window.addEventListener('focus', alVolver);
  window.addEventListener('online', () => actualizar({ forzar: true }));
  window.addEventListener('offline', () => { sinConexion = true; pintarEstado(); if (window.kmCola) window.kmCola.conexion(false); });
  // al iniciar sesión la app acaba de leer todo
  document.addEventListener('km:rol', e => { if (e.detail) { ultimo = Date.now(); sinConexion = false; } pintarEstado(); });

  window.kmActualizar = { actualizar, recargarApp, ultimo: () => ultimo };
  pintarEstado();
})();
