// =========================================================
//  CONFIGURACIÓN DEL NEGOCIO (public.negocio_config: una sola fila, id = true)
//  Módulo reutilizable: lee la fila, la guarda en memoria y en localStorage (km_negocio_v1,
//  que js/limpieza-local.js conserva) y la actualiza (update con id = true; la fila ya existe,
//  nunca insert). Todos los usuarios la leen; solo el administrador la cambia.
//  Hoy la usan:
//  - "Datos del local" (nombre, telefono, direccion, mensaje_pie): nota de entrega, comanda y
//    cierre del día (js/caja.js).
//  - "Cola de pedidos" (cola_amarillo_min, cola_rojo_min, cola_encargo_aviso_min): semáforo
//    de las fichas de la franja "En cola" (js/cola.js).
//  - Último respaldo completo (ultimo_respaldo_en, compartido entre dispositivos; lo fija la
//    función registrar_respaldo): recordatorio de respaldo (js/respaldo.js). Avisa con "km:negocio".
//  - Seguridad de caja (turnos_obligatorios y pin_acciones: qué acciones piden el PIN de un
//    administrador): js/turnos.js y js/pin.js.
//  - Leche alternativa (leche_alternativa_insumo_id, leche_alternativa_nombre, recargo_leche_alternativa):
//    el cliente puede cambiar la leche de un café por la alternativa (p. ej. Impostor) con un recargo
//    fijo. Sin insumo elegido, la función queda apagada en todas las pantallas. El nombre es lo que
//    ven cajero y cocina (no pueden leer insumos).
//  - Ganancia (margen_base: 'costo' | 'precio'; margen_piso_general y margen_techo_general, guardados
//    SIEMPRE como % de ganancia sobre el costo): cómo se muestran los porcentajes y el rango de
//    márgenes (js/app.js, window.kmMargenes).
//  - Stock automático (stock_auto_descuento y stock_auto_desde): si la base descuenta el stock de Cocina
//    hoy al entregar un pedido. Se enciende y apaga SOLO con la función configurar_stock_auto
//    (Configuración › Cocina hoy, en js/cocina-hoy.js); acá solo se lee.
//  Se lee al iniciar sesión y se relee cada 5 minutos (así los demás equipos toman los cambios
//  sin recargar); si la lectura falla, se usa la última copia o los valores por defecto.
// =========================================================
(function () {
  'use strict';

  // valores por defecto de la cola (los mismos de la base); se usan si la lectura falla o aún no llegó
  const COLA_AMARILLO_POR_DEFECTO = 10;
  const COLA_ROJO_POR_DEFECTO = 20;
  const COLA_AVISO_ENCARGO_POR_DEFECTO = 30;
  const COLA_MAXIMO_MIN = 600;

  const CLAVE = 'km_negocio_v1';
  const TEXTOS = ['nombre', 'telefono', 'direccion', 'mensaje_pie'];
  const COLA = { cola_amarillo_min: COLA_AMARILLO_POR_DEFECTO, cola_rojo_min: COLA_ROJO_POR_DEFECTO, cola_encargo_aviso_min: COLA_AVISO_ENCARGO_POR_DEFECTO };
  const COLUMNAS = TEXTOS.concat(Object.keys(COLA), ['ultimo_respaldo_en', 'turnos_obligatorios', 'pin_acciones',
    'recargo_leche_alternativa', 'leche_alternativa_insumo_id', 'leche_alternativa_nombre', 'margen_base', 'margen_piso_general', 'margen_techo_general', 'stock_auto_descuento', 'stock_auto_desde']).join(',');
  const RECARGO_LECHE_POR_DEFECTO = 5;
  const NOMBRE_LECHE_POR_DEFECTO = 'Impostor';
  const ACCIONES_CON_PIN = ['anular', 'anular_pago', 'reactivar'];
  const LIMITE_MS = 8000;
  const RELECTURA_MS = 5 * 60 * 1000;

  const entero = v => (typeof v === 'number' || (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) ? Number(v) : NaN);
  // error de los límites de la cola, con los mismos límites del check de la base (o null si están bien)
  function errorLimitesCola(a, r, e) {
    if (!Number.isInteger(a) || a < 1) return '«Pasa a amarillo después de» debe ser un número entero de 1 o más minutos.';
    if (!Number.isInteger(r)) return '«Pasa a rojo después de» debe ser un número entero de minutos.';
    if (r <= a) return '«Pasa a rojo después de» debe ser mayor que «Pasa a amarillo después de».';
    if (r > COLA_MAXIMO_MIN) return `«Pasa a rojo después de» puede ser como máximo ${COLA_MAXIMO_MIN} minutos.`;
    if (!Number.isInteger(e) || e < 1 || e > COLA_MAXIMO_MIN) return `El aviso de encargos debe ser un número entero entre 1 y ${COLA_MAXIMO_MIN} minutos.`;
    return null;
  }
  function normalizar(f) {
    const d = {};
    TEXTOS.forEach(k => { d[k] = f && typeof f[k] === 'string' ? f[k] : ''; });
    const a = entero(f && f.cola_amarillo_min), r = entero(f && f.cola_rojo_min), e = entero(f && f.cola_encargo_aviso_min);
    const ok = !errorLimitesCola(a, r, e);
    d.cola_amarillo_min = ok ? a : COLA.cola_amarillo_min;
    d.cola_rojo_min = ok ? r : COLA.cola_rojo_min;
    d.cola_encargo_aviso_min = ok ? e : COLA.cola_encargo_aviso_min;
    d.ultimo_respaldo_en = f && typeof f.ultimo_respaldo_en === 'string' && !isNaN(Date.parse(f.ultimo_respaldo_en)) ? f.ultimo_respaldo_en : null;
    d.turnos_obligatorios = !!(f && f.turnos_obligatorios === true);
    d.pin_acciones = f && Array.isArray(f.pin_acciones) ? ACCIONES_CON_PIN.filter(a => f.pin_acciones.includes(a)) : [];
    const n = v => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
    d.recargo_leche_alternativa = n(f && f.recargo_leche_alternativa) ?? RECARGO_LECHE_POR_DEFECTO;
    d.leche_alternativa_insumo_id = f && typeof f.leche_alternativa_insumo_id === 'string' && f.leche_alternativa_insumo_id ? f.leche_alternativa_insumo_id : null;
    d.leche_alternativa_nombre = f && typeof f.leche_alternativa_nombre === 'string' && f.leche_alternativa_nombre.trim() ? f.leche_alternativa_nombre.trim() : NOMBRE_LECHE_POR_DEFECTO;
    d.margen_base = f && f.margen_base === 'precio' ? 'precio' : 'costo';
    d.margen_piso_general = n(f && f.margen_piso_general);
    d.margen_techo_general = n(f && f.margen_techo_general);
    d.stock_auto_descuento = !!(f && f.stock_auto_descuento === true);
    d.stock_auto_desde = f && typeof f.stock_auto_desde === 'string' && !isNaN(Date.parse(f.stock_auto_desde)) ? f.stock_auto_desde : null;
    return d;
  }
  function leerCache() { try { return normalizar(JSON.parse(localStorage.getItem(CLAVE))); } catch (e) { return normalizar(null); } }
  function guardarCache() { try { localStorage.setItem(CLAVE, JSON.stringify(datos)); } catch (e) { /* sin localStorage: queda en memoria */ } }
  let datos = leerCache();
  let leidoDeBase = false;
  let ultimoLecheMargen = ''; // si la última lectura de la base salió bien (la fecha del respaldo es la de la base)
  const avisar = () => document.dispatchEvent(new CustomEvent('km:negocio'));

  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.KM_ROL && window.KM_ROL.rol === 'administrador');
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  function conLimite(promesa) {
    let t;
    const limite = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo. Revisa tu conexión e intenta de nuevo.')), LIMITE_MS); });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  const $ = id => document.getElementById(id);
  const limitesDe = d => ({ amarillo: d.cola_amarillo_min, rojo: d.cola_rojo_min, avisoEncargo: d.cola_encargo_aviso_min });

  // ---------------- lectura y escritura (reutilizables) ----------------
  // devuelve true si la lectura salió bien
  async function cargar() {
    if (!sb() || !window.SUPABASE_USER_ID) return false;
    try {
      const { data, error } = await conLimite(sb().from('negocio_config').select(COLUMNAS).eq('id', true).maybeSingle());
      if (error) throw error;
      if (data) { leidoDeBase = true; aplicar(normalizar(data)); }
      return !!data;
    } catch (err) {
      console.warn('No se pudo leer la configuración del negocio (se usa la última copia guardada):', err.message || err);
      return false;
    }
  }
  function aplicar(nuevos) {
    const colaAntes = JSON.stringify(limitesDe(datos));
    datos = nuevos;
    guardarCache();
    pintarFormularios();
    avisar();
    if (JSON.stringify(limitesDe(datos)) !== colaAntes && window.kmCola) window.kmCola.pintar(); // nuevos cortes del semáforo
    const otro = JSON.stringify([datos.recargo_leche_alternativa, datos.leche_alternativa_insumo_id, datos.leche_alternativa_nombre, datos.margen_base, datos.margen_piso_general, datos.margen_techo_general]);
    if (otro !== ultimoLecheMargen) { ultimoLecheMargen = otro; document.dispatchEvent(new CustomEvent('km:costos')); } // precios, costos y márgenes
  }
  // update con id = true (la fila ya existe). Se pide la fila de vuelta para saber si de verdad
  // se guardó: si la base no deja cambiarla, no devuelve ninguna.
  async function actualizar(campos) {
    if (!esAdmin()) throw new Error('No tienes permiso para hacer esto');
    const { data, error } = await conLimite(sb().from('negocio_config').update(campos).eq('id', true).select('id'));
    if (error) throw error;
    if (!data || !data.length) throw new Error('No tienes permiso para hacer esto');
    aplicar(normalizar({ ...datos, ...campos }));
  }

  // ---------------- Configuración (solo administrador) ----------------
  function pintarFormularios() {
    ['configNegocio', 'configCola', 'configLeche', 'configGanancia'].forEach(id => { if ($(id)) $(id).hidden = !esAdmin(); });
    if (esAdmin()) pintarLecheYGanancia();
    if ($('negocioNombre')) {
      $('negocioNombre').value = datos.nombre;
      $('negocioTelefono').value = datos.telefono;
      $('negocioDireccion').value = datos.direccion;
      $('negocioMensajePie').value = datos.mensaje_pie;
    }
    if ($('colaAmarilloMin')) {
      $('colaAmarilloMin').value = datos.cola_amarillo_min;
      $('colaRojoMin').value = datos.cola_rojo_min;
      $('colaAvisoEncargoMin').value = datos.cola_encargo_aviso_min;
      vistaPreviaCola();
    }
  }
  function estado(id, texto, tipo) {
    const el = $(id);
    if (!el) return;
    el.textContent = texto;
    el.className = 'config-negocio-estado' + (tipo ? ' ' + tipo : '');
  }
  function conBoton(id, fn) {
    let ocupado = false;
    return async () => {
      if (ocupado) return;
      ocupado = true; $(id).disabled = true;
      try { await fn(); } finally { ocupado = false; $(id).disabled = false; }
    };
  }

  // Datos del local
  if ($('negocioGuardar')) $('negocioGuardar').addEventListener('click', conBoton('negocioGuardar', async () => {
    if (!esAdmin()) { estado('negocioEstado', 'No tienes permiso para hacer esto.', 'error'); return; }
    estado('negocioEstado', 'Guardando…');
    try {
      await actualizar({
        nombre: $('negocioNombre').value.trim(),
        telefono: $('negocioTelefono').value.trim(),
        direccion: $('negocioDireccion').value.trim(),
        mensaje_pie: $('negocioMensajePie').value.trim(),
      });
      estado('negocioEstado', '✓ Datos del local guardados. Ya salen en la nota y la comanda.', 'ok');
    } catch (err) {
      console.warn('No se pudieron guardar los datos del local', err);
      estado('negocioEstado', `No se pudieron guardar: ${textoError(err)}.`, 'error');
    }
  }));

  // Cola de pedidos: límites del semáforo
  const valoresCola = () => ({ a: entero($('colaAmarilloMin').value), r: entero($('colaRojoMin').value), e: entero($('colaAvisoEncargoMin').value) });
  function vistaPreviaCola() {
    const { a, r, e } = valoresCola();
    const error = errorLimitesCola(a, r, e);
    const err = $('colaConfigError');
    err.textContent = error || '';
    err.hidden = !error;
    const ok = !error;
    $('colaVistaPrevia').innerHTML = ok ? `
      <span class="cola-muestra cola-verde"><b>Verde</b> menos de ${a} min</span>
      <span class="cola-muestra cola-amarillo"><b>Amarillo</b> de ${a} a ${r} min</span>
      <span class="cola-muestra cola-rojo"><b>Rojo</b> más de ${r} min <span class="cola-alerta" aria-hidden="true">⚠</span></span>
      <span class="cola-muestra-nota">Encargos: verde hasta ${e} min antes de la entrega, amarillo en los últimos ${e} min y rojo si ya pasó la hora.</span>` : '';
  }
  if ($('colaAmarilloMin')) {
    ['colaAmarilloMin', 'colaRojoMin', 'colaAvisoEncargoMin'].forEach(id => $(id).addEventListener('input', () => { estado('colaEstado', ''); vistaPreviaCola(); }));
    $('colaRestablecer').addEventListener('click', () => {
      $('colaAmarilloMin').value = COLA_AMARILLO_POR_DEFECTO;
      $('colaRojoMin').value = COLA_ROJO_POR_DEFECTO;
      $('colaAvisoEncargoMin').value = COLA_AVISO_ENCARGO_POR_DEFECTO;
      vistaPreviaCola();
      estado('colaEstado', 'Valores por defecto puestos: toca «Guardar» para aplicarlos.');
    });
    $('colaGuardar').addEventListener('click', conBoton('colaGuardar', async () => {
      if (!esAdmin()) { estado('colaEstado', 'No tienes permiso para hacer esto.', 'error'); return; }
      const { a, r, e } = valoresCola();
      const error = errorLimitesCola(a, r, e);
      if (error) { vistaPreviaCola(); estado('colaEstado', 'Revisa los minutos: ' + error, 'error'); return; }
      estado('colaEstado', 'Guardando…');
      try {
        await actualizar({ cola_amarillo_min: a, cola_rojo_min: r, cola_encargo_aviso_min: e });
        estado('colaEstado', '✓ Límites de la cola guardados. La franja ya usa los colores nuevos.', 'ok');
      } catch (err) {
        console.warn('No se pudieron guardar los límites de la cola', err);
        estado('colaEstado', `No se pudieron guardar: ${textoError(err)}.`, 'error');
      }
    }));
  }
  // ---------------- Leche alternativa y Ganancia (solo administrador) ----------------
  // conversión entre bases: x = % sobre costo, y = % sobre precio
  const costoAPrecio = x => (x === null ? null : (100 * x) / (100 + x));
  const precioACosto = y => (y === null || y >= 100 ? null : (100 * y) / (100 - y));
  const r2 = n => (n === null ? '' : String(Math.round(n * 100) / 100));
  let baseEnPantalla = 'costo';
  function pintarLecheYGanancia() {
    if ($('lecheInsumo')) {
      const lista = window.kmApp && window.kmApp.insumosParaConfig ? window.kmApp.insumosParaConfig() : [];
      const sel = $('lecheInsumo');
      sel.innerHTML = '<option value="">— Ninguno (la leche alternativa queda apagada) —</option>' + lista.map(i => `<option value="${i.id}">${i.nombre.replace(/[<>&"]/g, '')}</option>`).join('');
      sel.value = datos.leche_alternativa_insumo_id || '';
      if (datos.leche_alternativa_insumo_id && sel.value !== datos.leche_alternativa_insumo_id) sel.insertAdjacentHTML('beforeend', `<option value="${datos.leche_alternativa_insumo_id}" selected>(insumo no disponible)</option>`);
      $('lecheNombre').value = datos.leche_alternativa_nombre;
      $('lecheRecargo').value = datos.recargo_leche_alternativa;
      avisoLeche();
    }
    if ($('margenPiso')) {
      baseEnPantalla = datos.margen_base;
      document.querySelectorAll('input[name="margenBase"]').forEach(r => { r.checked = r.value === baseEnPantalla; });
      const ver = x => (baseEnPantalla === 'precio' ? costoAPrecio(x) : x);
      $('margenPiso').value = r2(ver(datos.margen_piso_general));
      $('margenTecho').value = r2(ver(datos.margen_techo_general));
      etiquetasGanancia();
    }
  }
  function avisoLeche() {
    const id = $('lecheInsumo').value;
    const i = id && window.kmApp && window.kmApp.insumosParaConfig ? window.kmApp.insumosParaConfig().find(x => x.id === id) : null;
    const el = $('lecheAviso');
    el.textContent = !id ? 'Sin insumo elegido, nadie ve la opción de leche alternativa.' : (i && !(Number(i.precio) > 0) ? `⚠ ${i.nombre}: su costo está en 0, los márgenes saldrán inflados.` : '');
    el.className = 'field-note' + (i && !(Number(i.precio) > 0) ? ' aviso-fuerte' : '');
  }
  function etiquetasGanancia() {
    const t = baseEnPantalla === 'precio' ? '% margen sobre precio' : '% ganancia sobre costo';
    document.querySelectorAll('.margen-unidad').forEach(e => { e.textContent = t; });
  }
  const leer = id => { const v = String($(id).value).trim().replace(',', '.'); return v === '' ? null : Number(v); };
  if ($('lecheInsumo')) {
    $('lecheInsumo').addEventListener('change', avisoLeche);
    $('lecheGuardar').addEventListener('click', conBoton('lecheGuardar', async () => {
      if (!esAdmin()) { estado('lecheEstado', 'No tienes permiso para hacer esto.', 'error'); return; }
      const recargo = leer('lecheRecargo'), nombre = $('lecheNombre').value.trim();
      if (recargo === null || !isFinite(recargo) || recargo < 0) { estado('lecheEstado', 'El recargo tiene que ser 0 o más.', 'error'); return; }
      if (!nombre) { estado('lecheEstado', 'Escribe el nombre que verán en la Caja y en cocina.', 'error'); return; }
      estado('lecheEstado', 'Guardando…');
      try {
        await actualizar({ leche_alternativa_insumo_id: $('lecheInsumo').value || null, leche_alternativa_nombre: nombre, recargo_leche_alternativa: recargo });
        estado('lecheEstado', $('lecheInsumo').value ? `✓ Guardado: «Leche ${nombre}» por + Bs ${recargo}.` : '✓ Guardado: la leche alternativa queda apagada.', 'ok');
      } catch (err) { estado('lecheEstado', `No se pudo guardar: ${textoError(err)}.`, 'error'); }
    }));
  }
  if ($('margenPiso')) {
    // cambiar la base convierte lo que está escrito (no guarda nada hasta tocar «Guardar»)
    document.querySelectorAll('input[name="margenBase"]').forEach(r => r.addEventListener('change', () => {
      if (!r.checked || r.value === baseEnPantalla) return;
      const conv = baseEnPantalla === 'costo' ? costoAPrecio : precioACosto;
      ['margenPiso', 'margenTecho'].forEach(id => { const v = leer(id); $(id).value = r2(v === null ? null : conv(v)); });
      baseEnPantalla = r.value;
      etiquetasGanancia();
    }));
    $('gananciaGuardar').addEventListener('click', conBoton('gananciaGuardar', async () => {
      if (!esAdmin()) { estado('gananciaEstado', 'No tienes permiso para hacer esto.', 'error'); return; }
      const piso = leer('margenPiso'), techo = leer('margenTecho');
      for (const v of [piso, techo]) {
        if (v !== null && (!isFinite(v) || v < 0)) { estado('gananciaEstado', 'Los márgenes tienen que ser 0 o más.', 'error'); return; }
        if (v !== null && baseEnPantalla === 'precio' && v >= 100) { estado('gananciaEstado', 'Sobre el precio, el margen tiene que ser menor a 100 %.', 'error'); return; }
      }
      if (piso !== null && techo !== null && piso > techo) { estado('gananciaEstado', 'El mínimo (piso) no puede ser mayor que el máximo (techo).', 'error'); return; }
      // si el número escrito es el mismo que se mostraba para lo guardado, se conserva lo guardado (así
      // cambiar solo la base no reescribe el piso ni el techo con el redondeo de la conversión)
      const ver = x => (baseEnPantalla === 'precio' ? costoAPrecio(x) : x);
      const aCostoBase = v => (v === null ? null : (baseEnPantalla === 'precio' ? precioACosto(v) : v));
      const aCosto = (v, guardado) => (v !== null && guardado !== null && r2(ver(guardado)) === r2(v) ? guardado : aCostoBase(v));
      estado('gananciaEstado', 'Guardando…');
      try {
        await actualizar({ margen_base: baseEnPantalla, margen_piso_general: aCosto(piso, datos.margen_piso_general), margen_techo_general: aCosto(techo, datos.margen_techo_general) });
        estado('gananciaEstado', `✓ Guardado: la ganancia se calcula ${baseEnPantalla === 'precio' ? 'sobre el precio de venta' : 'sobre el costo'}.`, 'ok');
      } catch (err) { estado('gananciaEstado', `No se pudo guardar: ${textoError(err)}.`, 'error'); }
    }));
  }
  if ($('btnConfiguracion')) $('btnConfiguracion').addEventListener('click', () => { estado('negocioEstado', ''); estado('colaEstado', ''); estado('lecheEstado', ''); estado('gananciaEstado', ''); pintarFormularios(); });

  // al iniciar sesión (js/auth.js avisa con "km:rol") se lee la fila; después, cada 5 minutos
  document.addEventListener('km:rol', e => { pintarFormularios(); if (e.detail) cargar(); });
  setInterval(() => { if (window.SUPABASE_USER_ID && document.visibilityState === 'visible') cargar(); }, RELECTURA_MS);

  window.kmNegocio = {
    datos: () => ({ ...datos }),
    nombre: () => (datos.nombre || '').trim(),
    limitesCola: () => limitesDe(datos),
    COLA_POR_DEFECTO: { amarillo: COLA_AMARILLO_POR_DEFECTO, rojo: COLA_ROJO_POR_DEFECTO, avisoEncargo: COLA_AVISO_ENCARGO_POR_DEFECTO },
    cargar,
    actualizar,
    // último respaldo completo: { fecha (ISO o null), deBase (si salió de una lectura de la base que anduvo bien) }
    ultimoRespaldo: () => ({ fecha: datos.ultimo_respaldo_en || null, deBase: leidoDeBase }),
    // después de registrar_respaldo: la fecha que devolvió la base
    fijarUltimoRespaldo(iso) { datos = { ...datos, ultimo_respaldo_en: iso }; leidoDeBase = true; guardarCache(); avisar(); },
    // Seguridad de caja: si no se puede cobrar sin turno abierto y qué acciones piden PIN
    turnosObligatorios: () => !!datos.turnos_obligatorios,
    // leche alternativa: activa solo con un insumo elegido; el recargo y el nombre los ve todo el personal
    lecheAlternativa: () => ({ activa: !!datos.leche_alternativa_insumo_id, insumoId: datos.leche_alternativa_insumo_id, nombre: datos.leche_alternativa_nombre, recargo: datos.recargo_leche_alternativa }),
    // ganancia: base de los porcentajes y piso/techo generales (siempre % sobre el costo; null = sin definir)
    margenes: () => ({ base: datos.margen_base, piso: datos.margen_piso_general, techo: datos.margen_techo_general }),
    pinAcciones: () => datos.pin_acciones.slice(),
    // stock automático de Cocina hoy: { activo, desde (ISO o null) }; lo cambia configurar_stock_auto
    stockAuto: () => ({ activo: !!datos.stock_auto_descuento, desde: datos.stock_auto_desde }),
    ACCIONES_CON_PIN: ACCIONES_CON_PIN.slice(),
  };
  pintarFormularios();
})();
