// =========================================================
//  PESTAÑA INICIAL
//  - Al abrir la app y al iniciar sesión se abre la Caja (o la primera pestaña que vea el rol:
//    Pedidos para cocina).
//  - Durante la sesión se recuerda la última pestaña usada (sessionStorage: se borra al
//    cerrar el navegador/pestaña y también al cerrar sesión).
//  Para cambiar de pestaña se usa el mismo botón .tab-btn de la app (su propio listener hace
//  todo: activa la vista y carga lo que haga falta, ej. los productos de la Caja).
// =========================================================
(function () {
  'use strict';

  // ORDEN DE LAS PESTAÑAS — la única lista: mover una pestaña es mover una línea. Cada botón
  // se queda en su grupo (Operación / Administración) y dentro de él se ordena según esta lista.
  // Qué pestañas ve cada rol se decide en js/roles.js.
  const ORDEN_PESTANAS = [
    'caja', 'pedidos', 'cocinahoy', 'calendario', 'horarios', 'clientes',          // Operación
    'insumos', 'recetas', 'produccion', 'activos', 'compras', 'finanzas', 'usuarios', 'actividad', // Administración
  ];
  const posicion = b => { const i = ORDEN_PESTANAS.indexOf(b.dataset.view); return i < 0 ? 999 : i; };
  document.querySelectorAll('nav.tabs .tab-grupo-botones').forEach(g => {
    [...g.querySelectorAll('.tab-btn')].sort((a, b) => posicion(a) - posicion(b)).forEach(b => g.appendChild(b));
  });

  const CLAVE = 'km_pestana_sesion';
  const INICIAL = 'caja';
  const overlay = document.getElementById('authOverlay');

  function leer() { try { return sessionStorage.getItem(CLAVE); } catch (e) { return null; } }
  function guardar(v) { try { sessionStorage.setItem(CLAVE, v); } catch (e) {} }
  function borrar() { try { sessionStorage.removeItem(CLAVE); } catch (e) {} }

  function boton(vista) { return vista ? document.querySelector('.tab-btn[data-view="' + vista + '"]') : null; }

  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => guardar(b.dataset.view)));

  function abrirPestanaInicial() {
    // la pestaña recordada solo si el rol la puede ver; si no, la primera que sí (js/roles.js)
    const roles = window.kmRoles;
    const permitida = v => !!v && (!roles || roles.puede(v));
    const guardada = leer();
    const vista = permitida(guardada) ? guardada : (roles ? roles.primera() : INICIAL);
    const b = boton(vista);
    if (b) b.click();
  }

  if (!overlay) { abrirPestanaInicial(); return; }
  let sesionAbierta = overlay.hidden;
  new MutationObserver(() => {
    if (overlay.hidden && !sesionAbierta) abrirPestanaInicial();   // entró (inicio de sesión o sesión ya guardada)
    if (!overlay.hidden && sesionAbierta) borrar();                // salió: el próximo ingreso abre la Caja
    sesionAbierta = overlay.hidden;
  }).observe(overlay, { attributes: true, attributeFilter: ['hidden'] });
  if (sesionAbierta) abrirPestanaInicial();
})();
