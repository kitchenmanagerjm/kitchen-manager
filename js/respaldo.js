// =========================================================
//  RESPALDO COMPLETO, RECORDATORIO Y USO DE ALMACENAMIENTO (solo administrador)
//  - Data › "Respaldo completo (recomendado)": rpc('exportar_respaldo_completo') devuelve las
//    tablas de la base (también activos); se descarga tal cual como kitchencost-respaldo-completo-AAAA-MM-DD.json y se
//    muestra un resumen (filas por tabla y tamaño del archivo).
//  - Último respaldo: la fecha es la de la base (negocio_config.ultimo_respaldo_en, la misma en
//    todos los dispositivos; la lee js/negocio.js). Después de descargar el respaldo se llama a
//    rpc('registrar_respaldo'), que la fija. Si la lectura de la base falla, se usa la copia de este
//    dispositivo (km_ultimo_respaldo, que js/limpieza-local.js conserva). Se muestra con fecha y hora
//    de La Paz: "Último respaldo: 16 dic 2026, 12:30 (hace 0 días)".
//  - Recordatorio: si pasaron más de 7 días, o nunca se hizo: el botón Data del encabezado se pone
//    ámbar con un punto y dentro de Data sale el aviso con "Hacer respaldo ahora"; en modo tablet,
//    el ítem "💾 Respaldo" del menú ⚙ (siempre visible para el administrador) dice "Pendiente" y el
//    ⚙ muestra un punto ámbar. Nada flota sobre la pantalla ni tapa botones.
//  - Data › "Almacenamiento": rpc('uso_almacenamiento'): base y archivos contra el límite del
//    plan, y las tablas que más pesan.
//  Cajero y cocina no ven nada de esto ni hacen ninguna de estas llamadas.
// =========================================================
(function () {
  'use strict';

  // Límites del plan de Supabase (en MB). Ajusta estos límites si cambias de plan.
  const LIMITE_BASE_MB = 500;
  const LIMITE_ARCHIVOS_MB = 1024;
  const DIAS_AVISO_RESPALDO = 7;     // más días sin respaldo completo = aviso
  const UMBRAL_AMARILLO = 70;        // % de uso
  const UMBRAL_ROJO = 90;            // % de uso
  const CLAVE_ULTIMO = 'km_ultimo_respaldo';
  const LIMITE_RESPALDO_MS = 120000;
  const LIMITE_USO_MS = 15000;

  const $ = id => document.getElementById(id);
  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.KM_ROL && window.KM_ROL.rol === 'administrador');
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const numero = n => Number(n || 0).toLocaleString('es-CO');
  function tamano(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' MB';
    if (b >= 1024) return (b / 1024).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' KB';
    return b + ' B';
  }
  const mb = bytes => (Number(bytes) || 0) / 1024 / 1024;
  function conLimite(promesa, ms) {
    let t;
    const limite = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo. Intenta de nuevo.')), ms); });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  function hoyISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

  // ---------------- último respaldo ----------------
  //  Fuente de verdad: la base (negocio_config.ultimo_respaldo_en). Si la lectura de la base falló,
  //  la copia de este dispositivo (o la última copia de la base, la más nueva de las dos).
  const fechaValida = v => (v && !isNaN(Date.parse(v)) ? new Date(v) : null);
  function ultimoLocal() { try { return fechaValida(localStorage.getItem(CLAVE_ULTIMO)); } catch (e) { return null; } }
  function ultimoRespaldo() {
    const n = window.kmNegocio && window.kmNegocio.ultimoRespaldo ? window.kmNegocio.ultimoRespaldo() : null;
    if (n && n.deBase) return fechaValida(n.fecha);
    const a = n ? fechaValida(n.fecha) : null, b = ultimoLocal();
    return a && b ? (a > b ? a : b) : (a || b);
  }
  // fecha y hora en La Paz (no UTC): partes de la fecha para mostrar y para contar los días
  const ZONA = 'America/La_Paz';
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function partesLaPaz(fecha) {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: ZONA, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(fecha).forEach(x => { p[x.type] = x.value; });
    return { y: +p.year, m: +p.month, d: +p.day, hh: p.hour === '24' ? '00' : p.hour, mm: p.minute };
  }
  // días de calendario (en La Paz) entre la fecha y hoy
  function diasDesde(fecha) {
    if (!fecha) return null;
    const a = partesLaPaz(fecha), b = partesLaPaz(new Date());
    return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
  }
  // "16 dic 2026, 12:30"
  function fechaHora(fecha) { const p = partesLaPaz(fecha); return `${p.d} ${MESES[p.m - 1]} ${p.y}, ${p.hh}:${p.mm}`; }
  // "Último respaldo: 16 dic 2026, 12:30 (hace 0 días)" o "Todavía no hiciste un respaldo completo"
  function textoUltimo() {
    const f = ultimoRespaldo();
    if (!f) return 'Todavía no hiciste un respaldo completo';
    const d = Math.max(0, diasDesde(f));
    return `Último respaldo: ${fechaHora(f)} (hace ${d} ${d === 1 ? 'día' : 'días'})`;
  }
  const faltaRespaldo = () => { const d = diasDesde(ultimoRespaldo()); return d === null || d > DIAS_AVISO_RESPALDO; };

  // ---------------- interfaz en Data ----------------
  const cuerpoDatos = document.querySelector('#modalDatos .modal > div:not(.modal-header):not(.modal-footer)');
  if (cuerpoDatos) {
    const sec = document.createElement('section');
    sec.className = 'respaldo-seccion';
    sec.id = 'respaldoSeccion';
    sec.hidden = true;
    sec.innerHTML = `
      <div class="respaldo-aviso" id="respaldoAviso" role="status" hidden>
        <span id="respaldoAvisoTexto"></span>
        <button type="button" class="btn btn-sm aviso-respaldo-hacer" id="respaldoAvisoHacer">💾 Hacer respaldo ahora</button>
      </div>
      <div class="respaldo-caja" id="respaldoCaja">
        <button type="button" class="btn btn-primary respaldo-boton" id="btnRespaldoCompleto">💾 Respaldo completo (recomendado)</button>
        <label class="respaldo-check"><input type="checkbox" id="respaldoAuditoria"> Incluir historial de actividad (pesa más)</label>
        <p class="respaldo-ultimo" id="respaldoUltimo"></p>
        <div class="respaldo-resultado" id="respaldoResultado" role="status" aria-live="polite" hidden></div>
      </div>
      <div class="almacen" id="almacen">
        <div class="almacen-cabecera"><h3>Almacenamiento</h3><button type="button" class="btn btn-ghost btn-sm" id="btnAlmacenActualizar">↻ Actualizar</button></div>
        <div id="almacenCuerpo"><p class="cell-muted">Cargando…</p></div>
        <p class="field-note">Límites del plan: base ${LIMITE_BASE_MB} MB y archivos ${LIMITE_ARCHIVOS_MB} MB (ajusta estos límites en js/respaldo.js si cambias de plan).</p>
      </div>
      <h3 class="respaldo-otros">Otros exportadores</h3>`;
    cuerpoDatos.insertBefore(sec, cuerpoDatos.firstChild);
  }
  // el JSON viejo queda como exportador parcial (solo para importar)
  const btnViejo = $('btnExport');
  if (btnViejo) { btnViejo.innerHTML = '<span class="icon">⬇</span> Exportar JSON (parcial, solo para importar)'; btnViejo.title = 'Datos que esta app sabe volver a importar. Para un respaldo de todo, usa «Respaldo completo».'; }

  function pintarUltimo() {
    const el = $('respaldoUltimo');
    if (!el) return;
    const falta = faltaRespaldo();
    el.textContent = textoUltimo() + (falta ? ' — conviene hacer uno.' : '');
    el.classList.toggle('respaldo-pendiente', falta);
  }

  // ---------------- respaldo completo ----------------
  let respaldando = false;
  async function hacerRespaldo() {
    if (respaldando) return;
    const res = $('respaldoResultado');
    if (!esAdmin()) { res.hidden = false; res.className = 'respaldo-resultado error'; res.textContent = 'No tienes permiso para hacer esto.'; return; }
    respaldando = true;
    const btn = $('btnRespaldoCompleto');
    btn.disabled = true;
    const textoBtn = btn.textContent;
    btn.textContent = 'Preparando el respaldo…';
    res.hidden = true;
    try {
      const incluir = !!$('respaldoAuditoria').checked;
      const { data, error } = await conLimite(sb().rpc('exportar_respaldo_completo', { p_incluir_auditoria: incluir }), LIMITE_RESPALDO_MS);
      if (error) throw error;
      if (!data || typeof data !== 'object' || !data.tablas || !data.conteos) throw new Error('la respuesta no parece un respaldo completo');
      const contenido = JSON.stringify(data);
      const nombre = `kitchencost-respaldo-completo-${hoyISO()}.json`;
      const blob = new Blob([contenido], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      try { localStorage.setItem(CLAVE_ULTIMO, new Date().toISOString()); } catch (e) { /* sin localStorage: no se recuerda */ }
      // la fecha compartida: la fija la base (registrar_respaldo); si falla, se avisa y no se marca en la base
      let avisoRegistro = '';
      try {
        const r = await conLimite(sb().rpc('registrar_respaldo'), LIMITE_USO_MS);
        if (r.error) throw r.error;
        const fecha = typeof r.data === 'string' && !isNaN(Date.parse(r.data)) ? r.data : new Date().toISOString();
        if (window.kmNegocio && window.kmNegocio.fijarUltimoRespaldo) window.kmNegocio.fijarUltimoRespaldo(fecha);
      } catch (errReg) {
        console.warn('No se pudo registrar la fecha del respaldo', errReg);
        avisoRegistro = `<p class="respaldo-registro-error">⚠ El archivo se descargó, pero no se pudo registrar la fecha del respaldo en la base: ${esc(textoError(errReg))}. Los demás dispositivos no lo verán como hecho; intenta de nuevo más tarde.</p>`;
      }
      const conteos = Object.entries(data.conteos).sort((x, y) => (Number(y[1]) || 0) - (Number(x[1]) || 0));
      const total = conteos.reduce((s, [, n]) => s + (Number(n) || 0), 0);
      res.className = 'respaldo-resultado ' + (avisoRegistro ? 'aviso' : 'ok');
      res.innerHTML = avisoRegistro + `<p><b>✓ Respaldo descargado:</b> ${esc(nombre)} · ${tamano(blob.size)} · ${numero(total)} filas en ${conteos.length} tablas${data.incluye_auditoria ? ' (con historial de actividad)' : ''}.</p>
        <details><summary>Filas por tabla</summary><table class="respaldo-tabla"><tbody>${conteos.map(([t, n]) => `<tr><td>${esc(t)}</td><td class="num">${numero(n)}</td></tr>`).join('')}</tbody></table></details>
        <p class="field-note">Guarda el archivo fuera de este equipo (por ejemplo, en tu nube). No lo subas al repositorio.</p>`;
      res.hidden = false;
    } catch (err) {
      console.warn('No se pudo hacer el respaldo completo', err);
      res.className = 'respaldo-resultado error';
      res.textContent = `No se pudo hacer el respaldo: ${textoError(err)}.`;
      res.hidden = false;
    } finally {
      respaldando = false;
      btn.disabled = false;
      btn.textContent = textoBtn;
      pintarUltimo();
      pintarAviso();
    }
  }

  // ---------------- almacenamiento ----------------
  function nivel(pct) { return pct > UMBRAL_ROJO ? 'rojo' : pct > UMBRAL_AMARILLO ? 'amarillo' : 'verde'; }
  function barraHTML(id, titulo, usadoMB, limiteMB, extra) {
    const pct = limiteMB > 0 ? (usadoMB / limiteMB) * 100 : 0;
    const n = nivel(pct);
    const pctTxt = pct.toLocaleString('es-CO', { maximumFractionDigits: 1 });
    return `<div class="almacen-uso almacen-${n}" id="${id}" data-pct="${pct.toFixed(1)}">
        <div class="almacen-fila"><b>${titulo}</b><span>${usadoMB.toLocaleString('es-CO', { maximumFractionDigits: 1 })} MB de ${numero(limiteMB)} MB · <b class="almacen-pct">${pctTxt} %</b>${extra || ''}</span></div>
        <div class="almacen-barra" role="progressbar" aria-label="${titulo}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><span style="width:${Math.min(100, pct).toFixed(1)}%"></span></div>
      </div>`;
  }
  let leyendoUso = false;
  async function cargarUso() {
    const cuerpo = $('almacenCuerpo');
    if (!cuerpo || !esAdmin() || leyendoUso) return;
    leyendoUso = true;
    cuerpo.innerHTML = '<p class="cell-muted">Cargando…</p>';
    try {
      const { data, error } = await conLimite(sb().rpc('uso_almacenamiento'), LIMITE_USO_MS);
      if (error) throw error;
      const d = data || {};
      const tablas = Array.isArray(d.tablas) ? d.tablas : [];
      cuerpo.innerHTML = barraHTML('almacenBase', 'Base de datos', mb(d.base_bytes), LIMITE_BASE_MB)
        + barraHTML('almacenArchivos', 'Archivos (fotos)', mb(d.archivos_bytes), LIMITE_ARCHIVOS_MB, ` · ${numero(d.archivos_cantidad)} archivo${Number(d.archivos_cantidad) === 1 ? '' : 's'}`)
        + (tablas.length ? `<table class="data-table almacen-tablas"><thead><tr><th>Tabla</th><th class="num">Tamaño</th><th class="num">Filas</th></tr></thead><tbody>
            ${tablas.map(t => `<tr><td>${esc(t.tabla)}</td><td class="num">${tamano(t.bytes)}</td><td class="num">${numero(t.filas)}</td></tr>`).join('')}</tbody></table>` : '');
    } catch (err) {
      console.warn('No se pudo leer el uso de almacenamiento', err);
      cuerpo.innerHTML = `<p class="respaldo-resultado error">No se pudo leer el uso de almacenamiento: ${esc(textoError(err))}.</p>`;
    } finally {
      leyendoUso = false;
    }
  }

  // ---------------- aviso de respaldo (solo administrador) ----------------
  // modo tablet: el ítem "💾 Respaldo" del menú ⚙ acciona este botón (Data está oculto ahí); se ve
  // SIEMPRE para el administrador (nunca para otros roles) y lleva la clase "pendiente" si falta respaldo
  const acciones = document.querySelector('.topbar-actions');
  if (acciones && !$('btnRespaldoTablet')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-ghost btn-respaldo-tablet';
    b.id = 'btnRespaldoTablet';
    b.hidden = true;
    b.setAttribute('aria-label', 'Respaldo: abrir Data');
    b.title = 'Respaldo';
    b.textContent = '💾';
    acciones.insertBefore(b, $('btnModoTablet') || null);
    b.addEventListener('click', abrirDatos);
  }
  function pintarAviso() {
    const pendiente = esAdmin() && !!window.SUPABASE_USER_ID && faltaRespaldo();
    const texto = '⚠ ' + textoUltimo();
    const data = $('btnAbrirDatos');
    if (data) {
      data.classList.toggle('respaldo-pendiente', pendiente);
      data.title = pendiente ? `${texto.replace('⚠ ', '')}: abre Data para hacer el respaldo` : 'Exportar, importar, Excel, CSV';
    }
    const t = $('btnRespaldoTablet');
    if (t) {
      t.hidden = !(esAdmin() && !!window.SUPABASE_USER_ID);
      t.classList.toggle('pendiente', pendiente);
      t.dataset.estado = textoUltimo();
      t.title = textoUltimo();
    }
    pintarUltimo();
    const a = $('respaldoAviso');
    if (a) { a.hidden = !pendiente; $('respaldoAvisoTexto').textContent = texto; }
  }
  if ($('respaldoAvisoHacer')) $('respaldoAvisoHacer').addEventListener('click', hacerRespaldo);

  // ---------------- eventos ----------------
  // abre Data por el mismo camino que su botón (aunque el botón esté oculto, como en modo tablet)
  function abrirDatos() {
    const b = $('btnAbrirDatos');
    if (b) b.click(); else prepararDatos();
  }
  function prepararDatos() {
    const sec = $('respaldoSeccion');
    if (!sec) return;
    sec.hidden = !esAdmin();
    if (!esAdmin()) return;
    pintarUltimo();
    cargarUso();
  }
  if ($('btnRespaldoCompleto')) $('btnRespaldoCompleto').addEventListener('click', hacerRespaldo);
  if ($('btnAlmacenActualizar')) $('btnAlmacenActualizar').addEventListener('click', cargarUso);
  if ($('btnAbrirDatos')) $('btnAbrirDatos').addEventListener('click', prepararDatos);
  document.addEventListener('km:rol', () => { const sec = $('respaldoSeccion'); if (sec) sec.hidden = !esAdmin(); pintarAviso(); });
  setInterval(pintarAviso, 60 * 60 * 1000); // los días cuentan aunque la app quede abierta
  document.addEventListener('km:negocio', pintarAviso); // llegó (o cambió) la fecha de la base

  window.kmRespaldo = { hacerRespaldo, cargarUso, LIMITE_BASE_MB, LIMITE_ARCHIVOS_MB, estado: () => ({ pendiente: esAdmin() && faltaRespaldo(), texto: textoUltimo() }) };
})();
