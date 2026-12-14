// =========================================================
//  MODO TABLET (Modo Caja) — por dispositivo, no por usuario
//  - Interruptor en el inicio de sesión y en el encabezado ("📱 Modo tablet: sí/no").
//  - Se guarda en localStorage (km_modo_tablet = 'si' | 'no'); sobrevive al cierre de sesión
//    (js/limpieza-local.js la conserva). Sin localStorage funciona igual, sin guardar.
//  - La primera vez, en un dispositivo táctil de 768 a 1366 px de ancho, pregunta una sola vez
//    "¿Usar el modo tablet en este dispositivo?".
//  - Pone la clase body.modo-tablet: TODO el diseño nuevo vive en CSS bajo esa clase (el modo
//    normal no cambia). Además lleva las pestañas al encabezado (una sola barra delgada) y las
//    devuelve a su lugar al apagarlo.
//  - --km-alto: alto visible real (visualViewport). Cuando el teclado del iPad se abre, la Caja
//    se achica para que Cobrar no quede tapado.
// =========================================================
(function () {
  'use strict';

  const CLAVE = 'km_modo_tablet';
  const leer = () => { try { return localStorage.getItem(CLAVE); } catch (e) { return null; } };
  const guardar = v => { try { localStorage.setItem(CLAVE, v); } catch (e) { /* sin localStorage: no se guarda */ } };
  let activo = leer() === 'si';

  // pestañas: en modo tablet van dentro del encabezado; un marcador recuerda su lugar original
  const nav = document.querySelector('nav.tabs');
  const topbar = document.querySelector('header.topbar');
  const marcador = document.createComment(' lugar de las pestañas (modo normal) ');
  if (nav && nav.parentNode) nav.parentNode.insertBefore(marcador, nav);
  function ubicarPestanas() {
    if (!nav || !topbar) return;
    if (activo) {
      const derecha = topbar.querySelector('.topbar-right');
      if (nav.parentNode !== topbar) topbar.insertBefore(nav, derecha);
    } else if (marcador.parentNode && nav.previousSibling !== marcador) {
      marcador.parentNode.insertBefore(nav, marcador.nextSibling);
    }
  }

  function ajustarAlto() {
    const vv = window.visualViewport;
    document.documentElement.style.setProperty('--km-alto', Math.round(vv ? vv.height : window.innerHeight) + 'px');
  }

  function aplicar() {
    document.body.classList.toggle('modo-tablet', activo);
    ubicarPestanas();
    document.querySelectorAll('[data-modo-tablet]').forEach(b => {
      b.textContent = `📱 Modo tablet: ${activo ? 'sí' : 'no'}`;
      b.setAttribute('aria-pressed', String(activo));
    });
    ajustarAlto();
    if (activo) {
      const t = document.querySelector('.tab-btn.active');
      if (t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  function cambiar(valor) {
    activo = !!valor;
    guardar(activo ? 'si' : 'no');
    aplicar();
    const p = document.getElementById('tabletPregunta');
    if (p) p.remove();
  }

  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-modo-tablet]');
    if (b) { e.preventDefault(); cambiar(!activo); }
  });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', ajustarAlto);
  window.addEventListener('resize', ajustarAlto);
  window.addEventListener('orientationchange', ajustarAlto);

  // primera vez en un dispositivo táctil con ancho de tablet: se pregunta una sola vez
  function esPantallaDeTablet() {
    const tactil = (navigator.maxTouchPoints || 0) > 0 || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const ancho = Math.max(window.innerWidth, 0);
    return tactil && ancho >= 768 && ancho <= 1366;
  }
  function preguntar() {
    if (document.getElementById('tabletPregunta')) return;
    const caja = document.createElement('div');
    caja.className = 'tablet-pregunta';
    caja.id = 'tabletPregunta';
    caja.setAttribute('role', 'dialog');
    caja.setAttribute('aria-label', 'Modo tablet');
    caja.innerHTML = '<span>¿Usar el modo tablet en este dispositivo?</span>'
      + '<button type="button" class="btn btn-primary btn-sm" data-tablet-respuesta="si">Sí</button>'
      + '<button type="button" class="btn btn-ghost btn-sm" data-tablet-respuesta="no">No</button>';
    caja.addEventListener('click', e => {
      const b = e.target.closest('[data-tablet-respuesta]');
      if (b) cambiar(b.dataset.tabletRespuesta === 'si');
    });
    document.body.appendChild(caja);
  }

  aplicar();
  if (leer() === null && esPantallaDeTablet()) preguntar();
  window.kmModoTablet = { activo: () => activo, cambiar };
})();
