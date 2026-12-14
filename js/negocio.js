// =========================================================
//  DATOS DEL LOCAL (public.negocio_config: una sola fila, id = true)
//  nombre, telefono, direccion y mensaje_pie: salen en la nota de entrega, la comanda y el
//  cierre del día (js/caja.js los lee con window.kmNegocio).
//  - Al iniciar sesión se lee la fila una vez; queda en memoria y en localStorage
//    (km_negocio_v1, que js/limpieza-local.js conserva) para que la nota salga bien aunque la
//    red falle un momento.
//  - Configuración › "Datos del local": solo el administrador la ve y la guarda (update con
//    id = true; la fila ya existe). Los demás roles solo leen.
// =========================================================
(function () {
  'use strict';

  const CLAVE = 'km_negocio_v1';
  const CAMPOS = ['nombre', 'telefono', 'direccion', 'mensaje_pie'];
  const LIMITE_MS = 8000;
  const normalizar = f => { const d = {}; CAMPOS.forEach(k => { d[k] = f && typeof f[k] === 'string' ? f[k] : ''; }); return d; };
  function leerCache() { try { return normalizar(JSON.parse(localStorage.getItem(CLAVE))); } catch (e) { return normalizar(null); } }
  function guardarCache() { try { localStorage.setItem(CLAVE, JSON.stringify(datos)); } catch (e) { /* sin localStorage: queda en memoria */ } }
  let datos = leerCache();

  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.KM_ROL && window.KM_ROL.rol === 'administrador');
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  function conLimite(promesa) {
    let t;
    const limite = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo. Revisa tu conexión e intenta de nuevo.')), LIMITE_MS); });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  const $ = id => document.getElementById(id);

  async function cargar() {
    if (!sb() || !window.SUPABASE_USER_ID) return;
    try {
      const { data, error } = await conLimite(sb().from('negocio_config').select('nombre,telefono,direccion,mensaje_pie').eq('id', true).maybeSingle());
      if (error) throw error;
      if (data) { datos = normalizar(data); guardarCache(); pintarFormulario(); }
    } catch (err) {
      console.warn('No se pudieron leer los datos del local (se usa la última copia guardada):', err.message || err);
    }
  }

  // ---------------- Configuración › Datos del local (solo administrador) ----------------
  function pintarFormulario() {
    const sec = $('configNegocio');
    if (!sec) return;
    sec.hidden = !esAdmin();
    $('negocioNombre').value = datos.nombre;
    $('negocioTelefono').value = datos.telefono;
    $('negocioDireccion').value = datos.direccion;
    $('negocioMensajePie').value = datos.mensaje_pie;
  }
  function estado(texto, tipo) {
    const el = $('negocioEstado');
    el.textContent = texto;
    el.className = 'config-negocio-estado' + (tipo ? ' ' + tipo : '');
  }
  let guardando = false;
  async function guardar() {
    if (guardando) return;
    if (!esAdmin()) { estado('No tienes permiso para hacer esto.', 'error'); return; }
    const nuevos = {
      nombre: $('negocioNombre').value.trim(),
      telefono: $('negocioTelefono').value.trim(),
      direccion: $('negocioDireccion').value.trim(),
      mensaje_pie: $('negocioMensajePie').value.trim(),
    };
    const btn = $('negocioGuardar');
    guardando = true; btn.disabled = true;
    estado('Guardando…');
    try {
      // la fila ya existe: update con id = true. Se pide la fila de vuelta para saber si de
      // verdad se guardó (si la base no deja cambiarla, no devuelve ninguna)
      const { data, error } = await conLimite(sb().from('negocio_config').update(nuevos).eq('id', true).select('id'));
      if (error) throw error;
      if (!data || !data.length) throw new Error('No tienes permiso para hacer esto');
      datos = normalizar(nuevos);
      guardarCache();
      pintarFormulario(); // muestra lo guardado (sin espacios de más)
      estado('✓ Datos del local guardados. Ya salen en la nota y la comanda.', 'ok');
    } catch (err) {
      console.warn('No se pudieron guardar los datos del local', err);
      estado(`No se pudieron guardar: ${textoError(err)}.`, 'error');
    } finally {
      guardando = false; btn.disabled = false;
    }
  }
  if ($('negocioGuardar')) $('negocioGuardar').addEventListener('click', guardar);
  if ($('btnConfiguracion')) $('btnConfiguracion').addEventListener('click', () => { estado(''); pintarFormulario(); });

  // al iniciar sesión (js/auth.js avisa con "km:rol"): se lee la fila una vez
  document.addEventListener('km:rol', e => { pintarFormulario(); if (e.detail) cargar(); });

  window.kmNegocio = {
    datos: () => ({ ...datos }),
    nombre: () => (datos.nombre || '').trim(),
    cargar,
  };
  pintarFormulario();
})();
