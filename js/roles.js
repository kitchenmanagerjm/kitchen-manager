// =========================================================
//  ROLES EN PANTALLA (administrador, cajero, cocina)
//  js/auth.js lee la fila propia de usuarios_roles al iniciar sesión, deja el rol en
//  window.KM_ROL y avisa con el evento "km:rol". Acá se decide qué pestañas se ven; los botones
//  y datos de cada pantalla se ocultan con CSS según body[data-rol] (display:none: tampoco se
//  pueden alcanzar con el teclado). Esto es solo la pantalla: la protección real de los datos
//  la da la base (RLS).
// =========================================================
(function () {
  'use strict';

  // qué pestañas ve cada rol (el orden en pantalla vive en ORDEN_PESTANAS de js/pestanas.js)
  const PESTANAS = {
    administrador: ['caja', 'pedidos', 'cocinahoy', 'calendario', 'horarios', 'clientes', 'insumos', 'recetas', 'compras', 'finanzas', 'produccion', 'activos', 'usuarios', 'actividad'],
    cajero: ['caja', 'pedidos', 'cocinahoy', 'calendario', 'horarios', 'clientes'],
    cocina: ['pedidos', 'cocinahoy', 'calendario', 'horarios', 'recetas'],
  };
  const ETIQUETAS = { administrador: 'Administrador', cajero: 'Cajero', cocina: 'Cocina', cajero_cocina: 'Cajero y cocina' };

  // permisos para OPERAR (lo que se ve con CSS por body[data-rol] queda aparte, en styles.css)
  //  cobrar · anular (pagos y pedidos) · reactivar · preparar · entregar · verMontos (precios de
  //  venta, totales y saldos) · verCostos (costos y márgenes) · leerPreciosDeCompra (la app trae
  //  insumos con su precio y los costos de las recetas para calcular: solo el administrador) ·
  //  verReceta (vista de solo lectura de cómo se prepara, sin montos) · eliminar (enviar a la
  //  papelera) · eliminarDefinitivo · turno (ver, abrir y cerrar el turno de caja) · turnosAdmin
  //  (historial de turnos, cierre forzado y Configuración › Seguridad de caja) · alertas (campana 🔔:
  //  aprobaciones remotas y alertas; Configuración › Mis avisos) · stockAdmin (Cocina hoy › Historial y
  //  Metas; las demás sub-pestañas de Cocina hoy las usan todos los roles) · horariosAdmin (Horarios:
  //  editar la semana y las sub-pestañas Personas y Horas; la Semana la ven todos los roles)
  const PERMISOS = {
    administrador: ['cobrar', 'anular', 'reactivar', 'preparar', 'entregar', 'verMontos', 'verCostos', 'leerPreciosDeCompra', 'verReceta', 'eliminar', 'eliminarDefinitivo', 'turno', 'turnosAdmin', 'alertas', 'stockAdmin', 'horariosAdmin'],
    cajero: ['cobrar', 'anular', 'preparar', 'entregar', 'verMontos', 'turno'],
    cocina: ['preparar', 'verReceta'],
  };
  // "Cajero y cocina": la UNIÓN de cajero y cocina (gana lo más amplio para operar), pero nunca
  // nada de administrador ni de costos
  const union = (...listas) => [...new Set([].concat(...listas))];
  const PESTANAS_SOLO_ADMIN = ['insumos', 'compras', 'finanzas', 'produccion', 'activos', 'usuarios', 'actividad'];
  const PERMISOS_SOLO_ADMIN = ['reactivar', 'eliminar', 'eliminarDefinitivo', 'turnosAdmin', 'alertas', 'stockAdmin', 'horariosAdmin'];
  const PERMISOS_DE_COSTO = ['verCostos', 'leerPreciosDeCompra'];
  PESTANAS.cajero_cocina = union(PESTANAS.cajero, PESTANAS.cocina).filter(v => !PESTANAS_SOLO_ADMIN.includes(v));
  PERMISOS.cajero_cocina = union(PERMISOS.cajero, PERMISOS.cocina).filter(p => !PERMISOS_SOLO_ADMIN.includes(p) && !PERMISOS_DE_COSTO.includes(p));

  function rol() { return (window.KM_ROL && window.KM_ROL.rol) || ''; }
  function puede(vista) { return (PESTANAS[rol()] || []).includes(vista); }
  function tiene(permiso) { return (PERMISOS[rol()] || []).includes(permiso); }
  // primera pestaña permitida según el orden en pantalla (ORDEN_PESTANAS de js/pestanas.js)
  function primera() {
    const b = [...document.querySelectorAll('nav.tabs .tab-btn')].find(x => puede(x.dataset.view));
    return b ? b.dataset.view : ((PESTANAS[rol()] || [])[0] || null);
  }

  function aplicar() {
    const r = rol();
    document.querySelectorAll('.tab-btn').forEach(b => { b.hidden = !puede(b.dataset.view); });
    document.querySelectorAll('.tab-grupo').forEach(g => { g.hidden = !g.querySelector('.tab-btn:not([hidden])'); });

    const caja = document.getElementById('usuarioRol');
    if (caja) {
      caja.hidden = !r;
      document.getElementById('usuarioRolNombre').textContent = (window.KM_ROL && window.KM_ROL.nombre) || '';
      const chip = document.getElementById('usuarioRolChip');
      chip.textContent = ETIQUETAS[r] || '';
      chip.dataset.rol = r;
    }

    // si quedó abierta una pestaña que este rol no puede ver, se pasa a la primera permitida
    const activa = document.querySelector('.tab-btn.active');
    if (r && (!activa || !puede(activa.dataset.view))) {
      const b = document.querySelector('.tab-btn[data-view="' + primera() + '"]');
      if (b) b.click();
    }
  }

  // ninguna pestaña no permitida se puede abrir, ni con un clic hecho por código
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.tab-btn');
    if (b && !puede(b.dataset.view)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  document.addEventListener('km:rol', aplicar);
  aplicar();

  window.kmRoles = { rol, puede, tiene, primera, etiqueta: r => ETIQUETAS[r] || r, roles: () => Object.keys(ETIQUETAS) };
})();
