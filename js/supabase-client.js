// Cliente único de Supabase, compartido por todos los módulos de la app.
//
// SUPABASE_USER_ID ya NO es un placeholder fijo (Fase B del login real) -- lo completa auth.js
// con el id del usuario autenticado en cuanto hay una sesión válida (supabase.auth.getUser()).
// Empieza en null a propósito: cualquier llamada que se dispare antes del login manda user_id
// null en vez de un valor prestado de otro usuario, así falla de forma obvia en vez de escribir
// datos bajo un id equivocado.
(function () {
  'use strict';
  window.SUPABASE_USER_ID = null;
  // Errores de permisos de la base (RLS, GRANT): se muestran como "No tienes permiso para hacer
  // esto" en vez del texto técnico. kmTextoError(err) se usa en todos los mensajes de error.
  const RE_PERMISO = /permission denied|row-level security|insufficient[_ ]privilege|not authorized/i;
  window.kmEsErrorDePermiso = err => !!err && (err.code === '42501' || err.status === 403 || err.statusCode === '403' || RE_PERMISO.test(String((err && err.message) || err)));
  // Turnos de caja y PIN de administrador: la base los rechaza con estos textos (pueden venir con el
  // código de permisos, por eso se miran antes): se muestran con un mensaje claro.
  const RE_TURNO = /no hay un turno abierto/i;
  const RE_PIN = /requiere el pin de un administrador/i;
  const textoDe = err => String((err && err.message) || err || '');
  window.kmEsErrorDeTurno = err => !!err && RE_TURNO.test(textoDe(err));
  window.kmEsErrorDePin = err => !!err && RE_PIN.test(textoDe(err));
  // aprobaciones remotas (js/pin.js y js/aprobaciones.js): textos claros aunque vengan con código de permisos
  const APROBACIONES = [
    [/la aprobaci[oó]n venci[oó]/i, 'La aprobación venció. Pide otra.'],
    [/la solicitud no est[aá] aprobada/i, 'La solicitud todavía no está aprobada.'],
    [/la solicitud no existe/i, 'La solicitud ya no existe.'],
    [/no puedes resolver tu propia solicitud/i, 'No puedes aprobar ni rechazar tu propia solicitud.'],
    // leche alternativa (la base pone el recargo y rechaza lo que no corresponde)
    [/esta receta no admite leche alternativa/i, 'Esta receta no admite la leche alternativa: quítala de esa línea.'],
    [/la leche alternativa no est[aá] configurada/i, 'La leche alternativa no está configurada (Configuración › Leche alternativa).'],
    // préstamos y mantenimiento de activos (js/prestamos.js y js/activos.js)
    [/la cuota ya est[aá] pagada/i, 'Esta cuota ya está pagada.'],
    [/la cuota no est[aá] pagada/i, 'Esta cuota no está pagada: no hay pago que deshacer.'],
    [/la suma del capital/i, 'El capital de las cuotas no suma el monto financiado (se acepta hasta Bs 1 de diferencia). Corrige el plan antes de guardar.'],
    [/la cuota es menor que el inter[eé]s/i, 'La cuota fija es menor que el interés del primer mes: con esa cuota la deuda nunca baja. Sube la cuota o déjala vacía.'],
    [/datos del pr[eé]stamo incompletos/i, 'Completa el monto, la cantidad de cuotas y el primer vencimiento.'],
    [/no tienes permiso para hacer esto/i, 'No tienes permiso para hacer esto'],
  ];
  window.kmTextoError = err => {
    const t = textoDe(err);
    const ap = APROBACIONES.find(([re]) => re.test(t));
    if (ap) return ap[1];
    if (window.kmEsErrorDeTurno(err)) return 'No hay un turno abierto. Abre el turno para cobrar.';
    if (window.kmEsErrorDePin(err)) return 'Esta acción necesita la autorización (PIN) de un administrador.';
    return window.kmEsErrorDePermiso(err) ? 'No tienes permiso para hacer esto' : textoDe(err);
  };
  window.kmTextoTecnicoDePermiso = texto => RE_PERMISO.test(String(texto || ''));
  window.supabaseClient = supabase.createClient(
    'https://vuxrrrcpbrfquublnqon.supabase.co',
    'sb_publishable_75sLmS--x930dxnDbhKLrw_3zHNY4Qk'
  );
})();
