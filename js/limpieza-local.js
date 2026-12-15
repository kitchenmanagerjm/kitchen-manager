// =========================================================
//  LIMPIEZA DE DATOS LOCALES (equipo compartido)
//  La app guarda copias de los datos en el navegador (insumos con precios, recetas, pedidos,
//  clientes, finanzas, papelera...). Para que la próxima persona que use el equipo no los vea:
//  - Al cerrar sesión (o si la sesión termina) se borran todos los datos de negocio.
//  - Al abrir la página sin sesión, o con la sesión de otra persona, se borran ANTES de que
//    js/app.js los lea (por eso este archivo se carga antes que app.js).
//  - Al iniciar sesión, si cambió el usuario o el rol respecto al último ingreso en este
//    navegador, se borran y la página se recarga (así tampoco quedan en memoria).
//  Solo se conservan preferencias inocuas: tema, fondo, logo y nombre de la app, anchos de
//  columnas y listas de categorías sugeridas (solo nombres). La última pestaña vive en
//  sessionStorage mientras dure la sesión (js/pestanas.js) y también se olvida al limpiar.
//  La sesión de Supabase (claves sb-*) la maneja la librería: acá no se toca ni se copia.
//  Nunca se guardan contraseñas ni tokens propios: la marca del último ingreso es solo
//  { usuario, rol }.
// =========================================================
(function () {
  'use strict';

  const MARCA = 'km_ultimo_ingreso';
  const SEMBRADO = 'costeo_seeded_v1'; // "ya se cargaron los datos de ejemplo": evita que vuelvan
  const CONSERVAR = new Set([
    'costeo_tema_v1', 'costeo_fondo_v1', 'costeo_fondos_v1', 'costeo_fondo_activo_v1', 'costeo_fondo_ajuste_v1', 'costeo_fondo_opacidad_v1',
    'costeo_logo_v1', 'costeo_nombre_app_v1', 'costeo_subtitulo_app_v1',
    'costeo_categorias_insumos_v1', 'costeo_categorias_recetas_v1', 'costeo_categorias_gastos_v1',
    SEMBRADO,
    'km_modo_tablet', // modo tablet: preferencia del dispositivo, no de la persona
    'km_al_cobrar',   // Caja: qué hacer con la nota al cobrar (preferencia del dispositivo)
    'km_tamano_caja', // tamaño de toda la interfaz (js/tamano.js; preferencia del dispositivo)
    'km_ultimo_respaldo', // fecha del último respaldo completo descargado en este dispositivo
    'km_negocio_v1',  // datos del local (nombre, teléfono, dirección, mensaje): para que la nota salga bien sin red
  ]);
  const esSesionSupabase = k => /^sb-/.test(k);
  const seConserva = k => CONSERVAR.has(k) || /^anchoColumnas_/.test(k) || esSesionSupabase(k);

  // borra todo lo que no sea una preferencia inocua; devuelve cuántas claves borró
  function limpiar() {
    let n = 0;
    try {
      Object.keys(localStorage).forEach(k => { if (!seConserva(k)) { localStorage.removeItem(k); n++; } });
      // los datos de ejemplo traen insumos con precios inventados: no deben volver a cargarse
      localStorage.setItem(SEMBRADO, '1');
    } catch (e) { /* almacenamiento no disponible */ }
    try {
      Object.keys(sessionStorage).forEach(k => { if (!esSesionSupabase(k)) { sessionStorage.removeItem(k); n++; } });
    } catch (e) { /* almacenamiento no disponible */ }
    // la app no usa IndexedDB; si algo quedó ahí, se borra también
    try {
      if (window.indexedDB && typeof indexedDB.databases === 'function') {
        indexedDB.databases().then(dbs => (dbs || []).forEach(d => { if (d && d.name) indexedDB.deleteDatabase(d.name); })).catch(() => {});
      }
    } catch (e) { /* sin IndexedDB */ }
    return n;
  }

  function leerMarca() {
    try { const m = JSON.parse(localStorage.getItem(MARCA)); return m && m.u ? m : null; } catch (e) { return null; }
  }
  // usuario de la sesión que la librería de Supabase dejó guardada (solo se lee el id)
  function usuarioDeLaSesionGuardada() {
    try {
      const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x));
      if (!k) return null;
      const s = JSON.parse(localStorage.getItem(k));
      return (s && s.user && s.user.id) || null;
    } catch (e) { return null; }
  }

  // al cargar la página, antes de que app.js lea nada
  const usuario = usuarioDeLaSesionGuardada();
  const marca = leerMarca();
  if (!usuario || !marca || marca.u !== usuario) limpiar();

  window.kmLimpiezaLocal = {
    limpiar,
    // al confirmar el rol: guarda { usuario, rol } y devuelve true si cambió el usuario o el rol
    // respecto al último ingreso (en ese caso ya borró los datos: hay que recargar la página)
    registrarIngreso(userId, rol) {
      const m = leerMarca();
      const cambio = !!m && (m.u !== userId || m.r !== rol);
      if (cambio) limpiar();
      try { localStorage.setItem(MARCA, JSON.stringify({ u: userId, r: rol })); } catch (e) { /* almacenamiento no disponible */ }
      return cambio;
    },
  };
})();
