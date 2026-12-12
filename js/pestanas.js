// =========================================================
//  PESTAÑA INICIAL
//  - Al abrir la app y al iniciar sesión se abre la Caja.
//  - Durante la sesión se recuerda la última pestaña usada (sessionStorage: se borra al
//    cerrar el navegador/pestaña y también al cerrar sesión).
//  Para cambiar de pestaña se usa el mismo botón .tab-btn de la app (su propio listener hace
//  todo: activa la vista y carga lo que haga falta, ej. los productos de la Caja).
// =========================================================
(function () {
  'use strict';

  const CLAVE = 'km_pestana_sesion';
  const INICIAL = 'caja';
  const overlay = document.getElementById('authOverlay');

  function leer() { try { return sessionStorage.getItem(CLAVE); } catch (e) { return null; } }
  function guardar(v) { try { sessionStorage.setItem(CLAVE, v); } catch (e) {} }
  function borrar() { try { sessionStorage.removeItem(CLAVE); } catch (e) {} }

  function boton(vista) { return vista ? document.querySelector('.tab-btn[data-view="' + vista + '"]') : null; }

  document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => guardar(b.dataset.view)));

  function abrirPestanaInicial() {
    const b = boton(leer()) || boton(INICIAL);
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
