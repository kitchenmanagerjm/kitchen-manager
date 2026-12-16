// =========================================================
//  MENÚ ⚙ DEL MODO TABLET — window.kmMenuTablet
//  En modo tablet la barra queda con logo, pestañas, ⚙ y avatar. El ⚙ abre un menú con: Actualizar
//  (con su estado), ⟳ Recargar app, Aa (Tamaño), Tema, 💾 Respaldo, Modo tablet y Configuración.
//  Cada ítem acciona el botón original (que en modo tablet queda oculto en la barra), así no se
//  duplica nada y se respetan los permisos: un ítem se ve solo si su botón original está disponible
//  (por ejemplo, 💾 solo para el administrador y cuando falta respaldo).
//  El ⚙ muestra un punto rojo cuando no hay conexión o falló la sincronización, y uno ámbar cuando
//  falta el respaldo completo (solo administrador); el ítem 💾 dice el último respaldo y "Pendiente".
//  El menú es un panel fijo fuera del zoom del control de Tamaño (como las ventanas), con alto máximo
//  según el área visible real y desplazamiento interno; se cierra al tocar fuera, con Esc y al
//  elegir una acción (Tema no lo cierra: se ve el cambio al instante).
//  Fuera del modo tablet no aparece y no cambia nada.
// =========================================================
(function () {
  const $ = id => document.getElementById(id);
  const acciones = document.querySelector('.topbar-actions');
  if (!acciones || $('btnMenuTablet')) return;

  // ---- botón ⚙ en la barra (antes del avatar) ----
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'btn btn-ghost btn-menu-tablet';
  boton.id = 'btnMenuTablet';
  boton.innerHTML = '<span aria-hidden="true">⚙</span><span class="menu-tablet-alerta" hidden></span><span class="menu-tablet-pendiente" hidden></span>';
  boton.setAttribute('aria-label', 'Menú: actualizar, tamaño, tema y más');
  boton.setAttribute('aria-haspopup', 'true');
  boton.setAttribute('aria-expanded', 'false');
  boton.setAttribute('aria-controls', 'menuTablet');
  acciones.insertBefore(boton, acciones.querySelector('.cuenta-icono-wrap'));

  // ---- el menú ----
  const menu = document.createElement('div');
  menu.className = 'menu-tablet';
  menu.id = 'menuTablet';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  // ítem: [id del botón original, ícono, texto] — el texto de algunos se toma del original al abrir
  const ITEMS = [
    { id: 'actualizar', original: 'btnActualizar', icono: '↻', texto: 'Actualizar', cierra: true },
    { id: 'recargar', original: 'btnRecargarApp', icono: '⟳', texto: 'Recargar app', cierra: true },
    { id: 'tamano', original: 'btnTamanoTablet', icono: 'Aa', texto: 'Tamaño', cierra: true },
    { id: 'tema', original: 'btnTemaTablet', icono: '', texto: 'Tema', cierra: false },
    { id: 'respaldo', original: 'btnRespaldoTablet', icono: '💾', texto: 'Respaldo', cierra: true },
    { id: 'modo', original: 'btnModoTablet', icono: '📱', texto: 'Modo tablet: sí', cierra: true },
    { id: 'config', original: 'btnConfiguracion', icono: '⚙', texto: 'Configuración', cierra: true },
  ];
  menu.innerHTML = ITEMS.map(it => `<button type="button" class="menu-tablet-item" role="menuitem" data-menu-item="${it.id}">
      <span class="menu-tablet-icono" aria-hidden="true">${it.icono}</span><span class="menu-tablet-texto">${it.texto}</span><span class="menu-tablet-estado"></span></button>`).join('');
  document.body.appendChild(menu);
  const item = id => menu.querySelector(`[data-menu-item="${id}"]`);

  // ---- estado: conexión (punto rojo en ⚙ y texto en "Actualizar"), tema, respaldo ----
  function sinConexion() {
    const b = $('btnActualizar'), est = $('actualizarEstado');
    return !!((b && b.classList.contains('sin-conexion')) || (est && est.classList.contains('sin-conexion')));
  }
  function pintar() {
    const sc = sinConexion();
    const br = $('btnRespaldoTablet');
    const respaldoPendiente = !!(br && !br.hidden && br.classList.contains('pendiente'));
    boton.querySelector('.menu-tablet-alerta').hidden = !sc;
    boton.querySelector('.menu-tablet-pendiente').hidden = sc || !respaldoPendiente; // el rojo (sin conexión) tiene prioridad
    boton.classList.toggle('con-alerta', sc);
    boton.setAttribute('aria-label', 'Menú' + (sc ? ' (sin conexión)' : '') + (respaldoPendiente ? ' (respaldo pendiente)' : '') + ': actualizar, tamaño, tema y más');
    // respaldo: el último respaldo en letra chica y "Pendiente" si falta
    const ir = item('respaldo');
    ir.querySelector('.menu-tablet-texto').innerHTML = '';
    ir.querySelector('.menu-tablet-texto').append('Respaldo', Object.assign(document.createElement('small'), { className: 'menu-tablet-sub', textContent: br ? (br.dataset.estado || '') : '' }));
    ir.querySelector('.menu-tablet-estado').innerHTML = respaldoPendiente ? '<span class="menu-tablet-tag">Pendiente</span>' : '';
    const est = $('actualizarEstado');
    const ia = item('actualizar');
    ia.querySelector('.menu-tablet-estado').textContent = est ? est.textContent.trim() : '';
    ia.classList.toggle('sin-conexion', sc);
    // tema: el ícono y el nombre del tema actual (los pinta app.js en su botón)
    const bt = $('btnTemaTablet');
    if (bt) {
      item('tema').querySelector('.menu-tablet-icono').textContent = (bt.querySelector('.tema-icono') || {}).textContent || '🖥';
      item('tema').querySelector('.menu-tablet-texto').textContent = `Tema: ${((bt.querySelector('.tema-texto') || {}).textContent || '').trim() || 'Auto'}`;
    }
    // modo tablet: el texto actual del botón original
    const bm = $('btnModoTablet');
    if (bm) item('modo').querySelector('.menu-tablet-texto').textContent = bm.textContent.replace(/^📱\s*/, '').trim();
    // disponibilidad: cada ítem solo si existe su botón original y no está ocultado por rol o estado
    ITEMS.forEach(it => {
      const o = $(it.original);
      item(it.id).hidden = !o || o.hidden;
    });
  }
  ['btnActualizar', 'btnTemaTablet', 'btnRespaldoTablet', 'btnModoTablet'].forEach(id => {
    const o = $(id);
    if (o) new MutationObserver(pintar).observe(o, { attributes: true, childList: true, subtree: true, characterData: true });
  });

  // ---- abrir y cerrar ----
  function posicionar() {
    const r = boton.getBoundingClientRect();
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
    menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    const vv = window.visualViewport;
    const alto = vv ? vv.height : window.innerHeight;
    menu.style.maxHeight = `${Math.max(160, Math.round(alto - r.bottom - 18))}px`;
  }
  function abrir() {
    pintar();
    posicionar();
    menu.hidden = false;
    boton.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('km-menu-abierto');
    const primero = menu.querySelector('.menu-tablet-item:not([hidden])');
    if (primero) primero.focus({ preventScroll: true });
  }
  function cerrar(devolverFoco) {
    if (menu.hidden) return;
    menu.hidden = true;
    boton.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('km-menu-abierto');
    if (devolverFoco) boton.focus({ preventScroll: true });
  }
  boton.addEventListener('click', e => { e.stopPropagation(); if (menu.hidden) abrir(); else cerrar(); });
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-menu-item]');
    if (!b) return;
    const it = ITEMS.find(x => x.id === b.dataset.menuItem);
    if (!it) return;
    if (it.cierra) cerrar();
    if (it.id === 'tamano') {
      // solo el panel flotante de Tamaño, sin fondo oscuro, para ver la pantalla mientras se ajusta
      e.stopPropagation();
      if (window.kmTamano) setTimeout(() => window.kmTamano.abrir(boton), 0);
      return;
    }
    const o = $(it.original);
    if (o) o.click();
    if (!it.cierra) pintar();
  });
  // tocar fuera cierra (ese toque no activa nada de atrás)
  let tragarClic = 0;
  document.addEventListener('pointerdown', e => {
    if (menu.hidden || menu.contains(e.target) || boton.contains(e.target)) return;
    cerrar();
    tragarClic = Date.now();
  }, true);
  document.addEventListener('click', e => {
    if (tragarClic && Date.now() - tragarClic < 800 && !menu.contains(e.target)) { e.preventDefault(); e.stopPropagation(); }
    tragarClic = 0;
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) cerrar(true); });
  window.addEventListener('resize', () => { if (!menu.hidden) posicionar(); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (!menu.hidden) posicionar(); });
  // al salir del modo tablet, se cierra
  new MutationObserver(() => { if (!document.body.classList.contains('modo-tablet')) cerrar(); })
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });

  pintar();
  window.kmMenuTablet = { abrir, cerrar, pintar };
})();
