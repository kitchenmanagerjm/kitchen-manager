// =========================================================
//  HORARIOS DEL PERSONAL: quién trabaja cuándo (planificador semanal; todos los roles con sesión)
//  OJO: no confundir con los turnos de CAJA (js/turnos.js: apertura y cierre de caja). En pantalla
//  siempre se dice "Horarios". Tablas horarios_personas y horarios_turnos (sin sueldos ni pagos):
//  todos las leen; solo el administrador escribe (permiso "horariosAdmin" de js/roles.js; la base
//  igual lo exige). La base rechaza salida <= entrada, descanso >= duración y horarios que se
//  cruzan para la misma persona el mismo día: esos mensajes se muestran tal cual.
//  Sub-pestañas: Semana (todos; el administrador edita), Personas y Horas (solo administrador).
//  Consultas: personas + horarios de la semana visible; Horas, solo el mes elegido. Sin refrescos
//  automáticos: "↻ Actualizar" y tras cada acción. Fechas: el "hoy" de la app (kmApp.hoy, hora de
//  Bolivia). En la consola no se escriben nombres ni horas.
// =========================================================
(function () {
  'use strict';
  const vista = document.getElementById('view-horarios');
  if (!vista) return;
  const sb = () => window.supabaseClient;
  const $ = id => document.getElementById(id);
  const conSesion = () => !!(window.kmRoles && window.kmRoles.puede('horarios') && window.SUPABASE_USER_ID);
  const esAdmin = () => !!(window.kmRoles && window.kmRoles.tiene('horariosAdmin') && window.SUPABASE_USER_ID);
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const pad = n => String(n).padStart(2, '0');
  const hoy = () => (window.kmApp && window.kmApp.hoy ? window.kmApp.hoy() : (d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)(new Date()));
  const aFecha = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const deFecha = x => `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
  const sumarDias = (f, n) => { const x = aFecha(f); x.setUTCDate(x.getUTCDate() + n); return deFecha(x); };
  const lunesDe = f => sumarDias(f, -((aFecha(f).getUTCDay() + 6) % 7));
  const diaMes = f => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
  const fechaLarga = f => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
  const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const DIAS_LARGOS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const diaSemana = f => (aFecha(f).getUTCDay() + 6) % 7;
  const hh = t => String(t || '').slice(0, 5);
  const minutos = t => { const [h, m] = hh(t).split(':').map(Number); return h * 60 + m; };
  const netoMin = t => Math.max(0, minutos(t.hora_fin) - minutos(t.hora_inicio) - (Number(t.descanso_min) || 0));
  const horas = min => (Math.round(min / 60 * 100) / 100).toLocaleString('es-BO', { maximumFractionDigits: 2 });
  const TIPOS = { administracion: 'Administración', produccion: 'Producción', caja_atencion: 'Caja y atención', otro: 'Otro' };
  const ORDEN_TIPO = Object.keys(TIPOS);
  const PUESTOS = { caja: 'caja', atencion: 'atención', produccion: 'producción', cocina: 'cocina', administracion: 'administración', otro: 'otro' };
  const PUESTO_POR_TIPO = { administracion: 'administracion', produccion: 'produccion', caja_atencion: 'caja', otro: 'otro' };
  const SOLO_ADMIN = ['personas', 'horas'];
  // horas de 15 en 15 minutos (selectores táctiles)
  const HORAS_15 = [];
  for (let m = 0; m < 24 * 60; m += 15) HORAS_15.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  const toastEl = $('toast');
  let toastTimer = null;
  function aviso(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3400); }
  const RE_RED = /failed to fetch|networkerror|load failed|network request failed|no respondió a tiempo/i;
  function textoError(err) {
    const t = String((err && err.message) || err || '');
    if ((typeof navigator !== 'undefined' && navigator.onLine === false) || RE_RED.test(t)) return 'Sin conexión: no se guardó. Revisa tu conexión e intenta de nuevo.';
    if (window.kmTextoTecnicoDePermiso && window.kmTextoTecnicoDePermiso(t)) return 'No tienes permiso para hacer esto';
    return t || 'No se pudo completar.';
  }
  const LIMITE_MS = 12000;
  function conLimite(promesa) {
    let t;
    const limite = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo. Revisa tu conexión e intenta de nuevo.')), LIMITE_MS); });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  async function pedir(q) { const { data, error } = await conLimite(q); if (error) throw error; return data; }
  const ahoraUTC = () => new Date().toISOString(); // instante guardado: UTC

  // ---------------- datos ----------------
  let sub = 'semana';
  let lunes = lunesDe(hoy());
  let diaLista = null;       // día elegido en la vista angosta
  let personas = [];         // todas (activas y de baja)
  let turnos = [];           // de la semana visible
  let mios = null;           // mis horarios de los próximos 14 días (null: no estoy vinculado)
  let usuarios = [];         // solo administrador (para vincular)
  let cargado = false, errorCarga = '';
  const COLS_TURNO = 'id,persona_id,fecha,hora_inicio,hora_fin,descanso_min,puesto,nota';
  const persona = id => personas.find(p => p.id === id);
  const activa = p => p && p.activo !== false && !p.deleted_at;
  const nombrePersona = id => (persona(id) || {}).nombre || 'Persona';
  const ordenPersonas = (a, b) => (ORDEN_TIPO.indexOf(a.tipo) - ORDEN_TIPO.indexOf(b.tipo)) || String(a.nombre).localeCompare(String(b.nombre), 'es');
  const ordenTurno = (a, b) => String(a.hora_inicio).localeCompare(String(b.hora_inicio));
  const diasSemana = () => [0, 1, 2, 3, 4, 5, 6].map(i => sumarDias(lunes, i));
  const delDia = (pid, f) => turnos.filter(t => t.persona_id === pid && t.fecha === f).sort(ordenTurno);
  const cruza = (a, b) => minutos(a.hora_inicio) < minutos(b.hora_fin) && minutos(a.hora_fin) > minutos(b.hora_inicio);

  async function leerPersonas() {
    const cols = esAdmin() ? 'id,nombre,tipo,usuario_id,activo,notas,deleted_at' : 'id,nombre,tipo,usuario_id,activo,deleted_at';
    personas = (await pedir(sb().from('horarios_personas').select(cols).order('nombre'))) || [];
  }
  async function leerSemana() {
    turnos = (await pedir(sb().from('horarios_turnos').select(COLS_TURNO).gte('fecha', lunes).lte('fecha', sumarDias(lunes, 6)).order('fecha').order('hora_inicio'))) || [];
  }
  async function leerMios() {
    const yo = personas.find(p => p.usuario_id && p.usuario_id === window.SUPABASE_USER_ID && activa(p));
    if (!yo) { mios = null; return; }
    const h = hoy();
    mios = (await pedir(sb().from('horarios_turnos').select(COLS_TURNO).eq('persona_id', yo.id).gte('fecha', h).lte('fecha', sumarDias(h, 13)).order('fecha').order('hora_inicio'))) || [];
  }
  let cargando = null;
  function cargar() {
    if (!conSesion() || !sb()) return Promise.resolve();
    if (cargando) return cargando;
    cargando = (async () => {
      errorCarga = '';
      try {
        await Promise.all([leerPersonas(), leerSemana()]);
        await leerMios();
        cargado = true;
      } catch (err) {
        console.warn('Horarios: no se pudo leer', (err && err.code) || '');
        errorCarga = textoError(err);
      }
    })().finally(() => { cargando = null; });
    return cargando.then(() => { pintar(); if (sub === 'personas') cargarPersonasAdmin(); if (sub === 'horas') cargarHoras(); });
  }
  async function cargarSemana() {
    try { await leerSemana(); errorCarga = ''; } catch (err) { errorCarga = textoError(err); }
    pintar();
  }

  // ---------------- pantalla ----------------
  vista.innerHTML = `
    <div class="view-toolbar">
      <h2 class="caja-titulo">🗓 Horarios</h2>
      <button type="button" class="btn btn-ghost empuja-derecha caja-btn-tactil" id="horRecargar">↻ Actualizar</button>
    </div>
    <nav class="subtabs" id="subtabsHorarios">
      <button type="button" class="subtab-btn active" data-horview="semana">Semana</button>
      <button type="button" class="subtab-btn" data-horview="personas">Personas</button>
      <button type="button" class="subtab-btn" data-horview="horas">Horas</button>
    </nav>
    <p class="cocina-error" id="horError" role="alert" hidden></p>
    <section class="hor-subview active" id="horview-semana">
      <div id="horMiHorario"></div>
      <div class="view-toolbar hor-nav">
        <div class="hor-semana-nav">
          <button type="button" class="btn caja-btn-tactil" id="horSemAnt" aria-label="Semana anterior">◀</button>
          <span class="hor-semana-titulo" id="horSemTitulo"></span>
          <button type="button" class="btn caja-btn-tactil" id="horSemSig" aria-label="Semana siguiente">▶</button>
          <button type="button" class="btn btn-ghost caja-btn-tactil" id="horSemHoy">Esta semana</button>
        </div>
        <div class="hor-semana-acciones">
          <button type="button" class="btn caja-btn-tactil" id="horWhatsapp">📋 Copiar horario para WhatsApp</button>
          <button type="button" class="btn btn-ghost caja-btn-tactil" id="horCopiarAnterior" data-hor-admin>Copiar semana anterior a esta</button>
        </div>
      </div>
      <p class="cocina-estado" id="horEstado" role="status"></p>
      <div class="hor-semana" id="horSemana">
        <div class="hor-grilla-caja" id="horGrilla"></div>
        <div class="hor-lista" id="horLista">
          <label class="cocina-campo hor-dia-campo">Día <select id="horDia" class="caja-input"></select></label>
          <div id="horListaDia"></div>
        </div>
      </div>
    </section>
    <section class="hor-subview" id="horview-personas">
      <div class="view-toolbar"><button type="button" class="btn btn-primary caja-btn-tactil" id="horPersonaNueva">+ Agregar persona</button></div>
      <p class="field-note">Solo nombre y notas: no hace falta ningún otro dato personal. Una persona de baja ya no aparece en las semanas nuevas, pero sus horarios pasados se siguen viendo.</p>
      <div id="horPersonas"></div>
    </section>
    <section class="hor-subview" id="horview-horas">
      <div class="view-toolbar hor-horas-toolbar">
        <label class="cocina-campo">Mes <input type="month" id="horMes" class="caja-input"></label>
        <button type="button" class="btn caja-btn-tactil" id="horDescargar">Descargar CSV</button>
      </div>
      <p class="field-note hor-nota-fija">Horas según lo planificado, no según lo que se trabajó realmente. Organización de tus cuentas; no es asesoría laboral.</p>
      <div id="horHoras"></div>
    </section>`;

  function mostrarError() { const e = $('horError'); e.textContent = errorCarga ? `No se pudo leer: ${errorCarga}` : ''; e.hidden = !errorCarga; }
  function estado(id, texto, tipo) { const e = $(id); if (!e) return; e.textContent = texto || ''; e.className = 'cocina-estado' + (tipo ? ' ' + tipo : ''); }
  function pintar() {
    vista.querySelectorAll(SOLO_ADMIN.map(x => `[data-horview="${x}"]`).join(',')).forEach(b => { b.hidden = !esAdmin(); });
    vista.querySelectorAll('[data-hor-admin]').forEach(b => { b.hidden = !esAdmin(); });
    if (!esAdmin() && SOLO_ADMIN.includes(sub)) cambiarSub('semana');
    if (!conSesion()) { ['horGrilla', 'horListaDia', 'horMiHorario', 'horPersonas', 'horHoras'].forEach(id => { $(id).innerHTML = ''; }); return; }
    mostrarError();
    pintarSemana();
  }
  // filas de la grilla: personas activas + las de baja que tengan horarios en la semana visible
  function filasSemana() {
    const conHorario = new Set(turnos.map(t => t.persona_id));
    return personas.filter(p => activa(p) || conHorario.has(p.id)).sort((a, b) => (activa(b) - activa(a)) || ordenPersonas(a, b)); // las de baja, al final
  }
  const nombreFila = p => `${esc(p.nombre)}${activa(p) ? '' : ' <small class="hor-baja">(baja)</small>'}`;
  function turnoHTML(t) {
    const desc = Number(t.descanso_min) > 0 ? `descanso ${Number(t.descanso_min)} min` : 'sin descanso';
    const det = [desc, t.nota ? esc(t.nota) : ''].filter(Boolean).join(' · ');
    const txt = `${hh(t.hora_inicio)}–${hh(t.hora_fin)}${t.puesto ? ` · ${PUESTOS[t.puesto] || esc(t.puesto)}` : ''}`;
    const cuerpo = `<span class="hor-turno-hora">${txt}</span><small class="hor-turno-det">${det}</small>`;
    return esAdmin()
      ? `<button type="button" class="hor-turno" data-editar-turno="${esc(t.id)}" title="${det}">${cuerpo}</button>`
      : `<div class="hor-turno" title="${det}">${cuerpo}</div>`;
  }
  const agregarHTML = (pid, f) => (esAdmin() ? `<button type="button" class="hor-agregar" data-agregar-persona="${esc(pid)}" data-fecha="${f}" aria-label="Agregar horario">+</button>` : '');
  function pieDia(f) {
    const n = new Set(turnos.filter(t => t.fecha === f).map(t => t.persona_id)).size;
    return n ? `${n} ${n === 1 ? 'persona' : 'personas'}` : '<span class="hor-nadie">Nadie</span>';
  }
  function pintarSemana() {
    const dias = diasSemana();
    const h = hoy();
    $('horSemTitulo').textContent = `${diaMes(dias[0])} – ${fechaLarga(dias[6])}`;
    pintarMiHorario();
    if (!cargado) { $('horGrilla').innerHTML = errorCarga ? '' : '<p class="empty-state">Cargando…</p>'; $('horListaDia').innerHTML = ''; return; }
    const filas = filasSemana();
    // grilla (pantalla ancha)
    $('horGrilla').innerHTML = !filas.length
      ? `<p class="empty-state">Todavía no hay personas.${esAdmin() ? ' Agrégalas en la pestaña "Personas".' : ''}</p>`
      : `<table class="hor-grilla">
        <thead><tr><th scope="col">Persona</th>${dias.map((f, i) => `<th scope="col" class="${f === h ? 'hor-hoy' : ''}" data-dia="${f}">${DIAS[i]} <b>${Number(f.slice(8, 10))}</b>${f === h ? ' <small>hoy</small>' : ''}</th>`).join('')}<th scope="col">Horas</th></tr></thead>
        <tbody>${filas.map(p => {
          const tot = turnos.filter(t => t.persona_id === p.id).reduce((s, t) => s + netoMin(t), 0);
          return `<tr data-persona="${esc(p.id)}"><th scope="row">${nombreFila(p)}</th>${dias.map(f => `<td class="hor-celda${f === h ? ' hor-hoy' : ''}" data-fecha="${f}">${delDia(p.id, f).map(turnoHTML).join('')}${activa(p) ? agregarHTML(p.id, f) : ''}</td>`).join('')}<td class="hor-total" data-horas>${horas(tot)} h</td></tr>`;
        }).join('')}</tbody>
        <tfoot><tr><th scope="row">Personas</th>${dias.map(f => `<td class="hor-pie${f === h ? ' hor-hoy' : ''}" data-pie="${f}">${pieDia(f)}</td>`).join('')}<td></td></tr></tfoot>
      </table>`;
    // lista por día (pantalla angosta)
    if (!diaLista || !dias.includes(diaLista)) diaLista = dias.includes(h) ? h : dias[0];
    $('horDia').innerHTML = dias.map((f, i) => `<option value="${f}"${f === diaLista ? ' selected' : ''}>${DIAS_LARGOS[i]} ${diaMes(f)}${f === h ? ' (hoy)' : ''}</option>`).join('');
    pintarListaDia(filas);
  }
  function pintarListaDia(filas) {
    const f = diaLista;
    filas = filas || filasSemana();
    const items = filas.map(p => {
      const ts = delDia(p.id, f);
      if (!ts.length && !activa(p)) return '';
      if (!ts.length && !esAdmin()) return '';
      return `<article class="hor-item" data-persona="${esc(p.id)}"><h4>${nombreFila(p)}</h4><div class="hor-item-turnos">${ts.length ? ts.map(turnoHTML).join('') : '<span class="hor-libre">Libre</span>'}${activa(p) ? agregarHTML(p.id, f) : ''}</div></article>`;
    }).join('');
    $('horListaDia').innerHTML = `<p class="hor-pie-lista" data-pie="${f}">${pieDia(f)}</p>${items || (filas.length ? '' : '<p class="empty-state">Todavía no hay personas.</p>')}`;
  }
  function pintarMiHorario() {
    const c = $('horMiHorario');
    if (!mios) { c.innerHTML = ''; return; }
    const h = hoy();
    c.innerHTML = `<section class="hor-mio" aria-labelledby="horMioTitulo"><h3 id="horMioTitulo">Mi horario <small>(próximos 14 días)</small></h3>
      ${mios.length ? `<ul>${mios.map(t => `<li${t.fecha === h ? ' class="hor-hoy"' : ''}><b>${DIAS[diaSemana(t.fecha)]} ${diaMes(t.fecha)}</b> · ${hh(t.hora_inicio)}–${hh(t.hora_fin)}${t.puesto ? ` · ${PUESTOS[t.puesto] || esc(t.puesto)}` : ''}${Number(t.descanso_min) > 0 ? ` <small>(descanso ${Number(t.descanso_min)} min)</small>` : ''}</li>`).join('')}</ul>`
        : '<p class="field-note">No tienes horarios en los próximos 14 días.</p>'}</section>`;
  }

  // ---------------- sub-pestañas y navegación ----------------
  function cambiarSub(s) {
    if (SOLO_ADMIN.includes(s) && !esAdmin()) s = 'semana';
    sub = s;
    vista.querySelectorAll('[data-horview]').forEach(b => b.classList.toggle('active', b.dataset.horview === s));
    vista.querySelectorAll('.hor-subview').forEach(x => x.classList.toggle('active', x.id === 'horview-' + s));
    if (s === 'personas') cargarPersonasAdmin();
    if (s === 'horas') cargarHoras();
  }
  vista.querySelectorAll('[data-horview]').forEach(b => b.addEventListener('click', () => cambiarSub(b.dataset.horview)));
  $('horRecargar').addEventListener('click', () => { estado('horEstado', ''); cargar(); });
  const irSemana = l => { lunes = l; diaLista = null; estado('horEstado', ''); cargarSemana(); };
  $('horSemAnt').addEventListener('click', () => irSemana(sumarDias(lunes, -7)));
  $('horSemSig').addEventListener('click', () => irSemana(sumarDias(lunes, 7)));
  $('horSemHoy').addEventListener('click', () => irSemana(lunesDe(hoy())));
  $('horDia').addEventListener('change', e => { diaLista = e.target.value; pintarListaDia(); });
  $('horSemana').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !esAdmin()) return;
    if (b.dataset.editarTurno) abrirTurno({ id: b.dataset.editarTurno });
    else if (b.dataset.agregarPersona) abrirTurno({ persona: b.dataset.agregarPersona, fecha: b.dataset.fecha });
  });

  // ---------------- agregar / editar un horario (solo administrador) ----------------
  const opcionesHora = sel => HORAS_15.map(x => `<option value="${x}"${x === sel ? ' selected' : ''}>${x}</option>`).join('');
  const vTurno = window.kmVentanas.crear('horariosTurno', 'Horario', '<div id="horTurnoCuerpo"></div><p class="cocina-estado" id="horTurnoEstado" role="alert"></p>',
    '<button type="button" class="btn btn-ghost caja-btn-tactil hor-btn-eliminar" id="horTurnoEliminar">Eliminar</button><button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" id="horTurnoGuardar">Guardar</button>',
    { clase: 'cocina-ventana hor-ventana' });
  let editando = null; // { id|null, persona_id, fecha }
  function abrirTurno({ id, persona: pid, fecha: f }) {
    if (!esAdmin()) return;
    const t = id ? turnos.find(x => x.id === id) : null;
    if (id && !t) { aviso('Ese horario ya no existe. Se actualizó la semana.'); cargarSemana(); return; }
    editando = { id: t ? t.id : null, persona_id: t ? t.persona_id : pid, fecha: t ? t.fecha : f };
    const p = persona(editando.persona_id) || {};
    const ini = t ? hh(t.hora_inicio) : '08:00', fin = t ? hh(t.hora_fin) : '14:00';
    const puesto = t ? (t.puesto || '') : (PUESTO_POR_TIPO[p.tipo] || '');
    const otros = diasSemana().filter(x => x !== editando.fecha);
    $('horariosTurnoTitulo').textContent = t ? 'Editar horario' : 'Agregar horario';
    $('horTurnoCuerpo').innerHTML = `
      <p class="hor-ventana-quien"><b>${esc(p.nombre || 'Persona')}</b> · ${DIAS_LARGOS[diaSemana(editando.fecha)]} ${fechaLarga(editando.fecha)}</p>
      <div class="hor-campos">
        <label class="cocina-campo">Hora de entrada <select id="horEntrada" class="caja-input">${opcionesHora(ini)}</select></label>
        <label class="cocina-campo">Hora de salida <select id="horSalida" class="caja-input">${opcionesHora(fin)}</select></label>
        <label class="cocina-campo">Descanso (minutos) <input type="number" id="horDescanso" class="caja-input" inputmode="numeric" min="0" max="480" step="5" value="${t ? Number(t.descanso_min) || 0 : 0}"></label>
        <label class="cocina-campo">Puesto <select id="horPuesto" class="caja-input"><option value="">—</option>${Object.entries(PUESTOS).map(([k, v]) => `<option value="${k}"${k === puesto ? ' selected' : ''}>${v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select></label>
      </div>
      <label class="cocina-campo">Nota <input type="text" id="horNota" class="caja-input" maxlength="200" autocomplete="off" value="${esc(t ? t.nota || '' : '')}"></label>
      <p class="field-note" id="horNeto"></p>
      <fieldset class="hor-repetir"><legend>Repetir en otros días de esta semana</legend>
        ${otros.map(x => `<label><input type="checkbox" data-repetir="${x}"> ${DIAS[diaSemana(x)]} ${diaMes(x)}</label>`).join('')}
        <p class="field-note">Solo se agrega en los días donde no se cruce con otro horario de esta persona.</p>
      </fieldset>`;
    $('horTurnoEliminar').hidden = !t;
    estado('horTurnoEstado', '');
    calcularNeto();
    vTurno.abrir();
  }
  function leerForm() {
    const ini = $('horEntrada').value, fin = $('horSalida').value;
    const dTxt = String($('horDescanso').value || '0').trim();
    const desc = Number(dTxt);
    return { hora_inicio: ini, hora_fin: fin, descanso_min: desc, puesto: $('horPuesto').value || null, nota: $('horNota').value.trim() || null, dTxt };
  }
  function errorForm(f) {
    if (!/^\d+$/.test(f.dTxt)) return 'El descanso va en minutos enteros (0 si no hay).';
    if (minutos(f.hora_fin) <= minutos(f.hora_inicio)) return 'La hora de salida tiene que ser después de la de entrada.';
    if (f.descanso_min >= minutos(f.hora_fin) - minutos(f.hora_inicio)) return 'El descanso tiene que ser menor que el horario.';
    return '';
  }
  function calcularNeto() {
    const f = leerForm();
    $('horNeto').textContent = errorForm(f) ? '' : `Horas netas: ${horas(netoMin(f))} h`;
  }
  vTurno.el.addEventListener('input', e => { if (e.target.matches('#horEntrada, #horSalida, #horDescanso')) calcularNeto(); });
  vTurno.el.addEventListener('change', e => { if (e.target.matches('#horEntrada, #horSalida')) calcularNeto(); });
  function ocupado(v, si) { v.el.querySelectorAll('button, input, select').forEach(x => { x.disabled = si; }); }
  $('horTurnoGuardar').addEventListener('click', async () => {
    if (!esAdmin() || !editando) return;
    const f = leerForm();
    const mal = errorForm(f);
    if (mal) { estado('horTurnoEstado', mal, 'error'); return; }
    const datos = { hora_inicio: f.hora_inicio, hora_fin: f.hora_fin, descanso_min: f.descanso_min, puesto: f.puesto, nota: f.nota };
    const repetir = [...vTurno.el.querySelectorAll('[data-repetir]:checked')].map(x => x.dataset.repetir);
    ocupado(vTurno, true);
    estado('horTurnoEstado', 'Guardando…');
    try {
      if (editando.id) {
        const filas = await pedir(sb().from('horarios_turnos').update(datos).eq('id', editando.id).select('id'));
        if (!filas || !filas.length) throw new Error('Ese horario ya no existe. Actualiza la semana.');
      } else {
        await pedir(sb().from('horarios_turnos').insert({ persona_id: editando.persona_id, fecha: editando.fecha, ...datos }));
      }
    } catch (err) {
      estado('horTurnoEstado', textoError(err), 'error');
      ocupado(vTurno, false);
      return;
    }
    // repetir: solo en los días donde no se cruce (con lo leído y, si igual choca, lo dice la base)
    const copiados = [], omitidos = [];
    for (const dia of repetir) {
      const choca = turnos.some(t => t.persona_id === editando.persona_id && t.fecha === dia && t.id !== editando.id && cruza(t, datos));
      if (choca) { omitidos.push(dia); continue; }
      try { await pedir(sb().from('horarios_turnos').insert({ persona_id: editando.persona_id, fecha: dia, ...datos })); copiados.push(dia); }
      catch (err) { omitidos.push(dia); }
    }
    ocupado(vTurno, false);
    vTurno.cerrar();
    const nom = d => `${DIAS[diaSemana(d)]} ${diaMes(d)}`;
    let msg = '✓ Horario guardado.';
    if (repetir.length) msg += ` Se repitió en ${copiados.length} ${copiados.length === 1 ? 'día' : 'días'}.` + (omitidos.length ? ` Se omitieron (se cruzan): ${omitidos.map(nom).join(', ')}.` : '');
    estado('horEstado', msg, omitidos.length ? 'aviso' : 'ok');
    await cargarSemana();
    await refrescarMios();
  });
  $('horTurnoEliminar').addEventListener('click', async () => {
    if (!esAdmin() || !editando || !editando.id) return;
    if (!window.confirm('¿Eliminar este horario? No se puede deshacer.')) return;
    ocupado(vTurno, true);
    estado('horTurnoEstado', 'Eliminando…');
    try {
      await pedir(sb().from('horarios_turnos').delete().eq('id', editando.id));
    } catch (err) {
      estado('horTurnoEstado', textoError(err), 'error');
      ocupado(vTurno, false);
      return;
    }
    ocupado(vTurno, false);
    vTurno.cerrar();
    estado('horEstado', '✓ Horario eliminado.', 'ok');
    await cargarSemana();
    await refrescarMios();
  });
  async function refrescarMios() { try { await leerMios(); } catch (err) { /* se verá al actualizar */ } pintarMiHorario(); }

  // ---------------- copiar la semana anterior (solo administrador) ----------------
  $('horCopiarAnterior').addEventListener('click', async () => {
    if (!esAdmin() || !cargado) return;
    const antes = sumarDias(lunes, -7);
    if (!window.confirm(`¿Copiar los horarios de la semana del ${diaMes(antes)} al ${fechaLarga(sumarDias(antes, 6))} a esta semana? Solo se copian a los días vacíos de cada persona; lo que se cruce se omite.`)) return;
    const b = $('horCopiarAnterior');
    b.disabled = true;
    estado('horEstado', 'Copiando…');
    try {
      const previos = (await pedir(sb().from('horarios_turnos').select(COLS_TURNO).gte('fecha', antes).lte('fecha', sumarDias(antes, 6)).order('fecha').order('hora_inicio'))) || [];
      if (!previos.length) { estado('horEstado', 'La semana anterior no tiene horarios para copiar.', 'aviso'); return; }
      // "celda vacía": la persona no tenía nada ese día en esta semana ANTES de copiar
      const ocupadas = new Set(turnos.map(t => t.persona_id + '|' + t.fecha));
      let n = 0, m = 0;
      for (const t of previos) {
        const dia = sumarDias(t.fecha, 7);
        if (ocupadas.has(t.persona_id + '|' + dia) || !activa(persona(t.persona_id))) { m++; continue; }
        try {
          await pedir(sb().from('horarios_turnos').insert({ persona_id: t.persona_id, fecha: dia, hora_inicio: hh(t.hora_inicio), hora_fin: hh(t.hora_fin), descanso_min: Number(t.descanso_min) || 0, puesto: t.puesto || null, nota: t.nota || null }));
          n++;
        } catch (err) { m++; }
      }
      estado('horEstado', `Se copiaron ${n} ${n === 1 ? 'horario' : 'horarios'}, se omitieron ${m}.`, m ? 'aviso' : 'ok');
      await cargarSemana();
      await refrescarMios();
    } catch (err) {
      estado('horEstado', textoError(err), 'error');
    } finally { b.disabled = false; }
  });

  // ---------------- texto para WhatsApp (todos los roles) ----------------
  function textoWhatsapp() {
    const dias = diasSemana();
    const L = [`Horarios del ${diaMes(dias[0])} al ${fechaLarga(dias[6])}`];
    dias.forEach((f, i) => {
      const del = turnos.filter(t => t.fecha === f).sort((a, b) => ordenTurno(a, b) || nombrePersona(a.persona_id).localeCompare(nombrePersona(b.persona_id), 'es'));
      L.push(`${DIAS[i]} ${diaMes(f)}: ${del.length ? del.map(t => `${nombrePersona(t.persona_id)} ${hh(t.hora_inicio)}–${hh(t.hora_fin)}${t.puesto ? ` (${PUESTOS[t.puesto] || t.puesto})` : ''}`).join(' · ') : 'Nadie'}`);
    });
    return L.join('\n');
  }
  function copiarConTextarea(texto) {
    const ta = document.createElement('textarea');
    ta.value = texto; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  const vTexto = window.kmVentanas.crear('horariosTexto', 'Horario para WhatsApp', '<p class="field-note">No se pudo copiar solo: selecciona el texto y cópialo.</p><textarea id="horTextoCopiar" class="caja-input hor-texto" rows="10" readonly></textarea>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Listo</button>', { clase: 'cocina-ventana' });
  $('horWhatsapp').addEventListener('click', async () => {
    if (!conSesion() || !cargado) return;
    const texto = textoWhatsapp();
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(texto); ok = true; } } catch (e) { ok = false; }
    if (!ok) ok = copiarConTextarea(texto);
    if (ok) { aviso('✓ Horario copiado: pégalo en WhatsApp.'); return; }
    $('horTextoCopiar').value = texto;
    vTexto.abrir();
    $('horTextoCopiar').select();
  });

  // ---------------- Personas (solo administrador) ----------------
  async function cargarPersonasAdmin() {
    if (!esAdmin()) return;
    $('horPersonas').innerHTML = '<p class="empty-state">Cargando…</p>';
    try {
      const [, us] = await Promise.all([leerPersonas(), pedir(sb().from('usuarios_roles').select('user_id,nombre,activo'))]);
      usuarios = us || [];
      errorCarga = '';
    } catch (err) { errorCarga = textoError(err); }
    mostrarError();
    pintarPersonas();
  }
  const nombreUsuario = uid => { const u = usuarios.find(x => x.user_id === uid); return u ? (u.nombre || 'Usuario sin nombre') + (u.activo === false ? ' (inactivo)' : '') : 'Usuario'; };
  function pintarPersonas() {
    if (!esAdmin()) { $('horPersonas').innerHTML = ''; return; }
    const lista = personas.slice().sort((a, b) => (activa(b) - activa(a)) || ordenPersonas(a, b));
    $('horPersonas').innerHTML = !lista.length ? '<p class="empty-state">Todavía no hay personas. Agrega la primera con "+ Agregar persona".</p>'
      : `<div class="hor-personas-caja"><table class="hor-personas">
        <thead><tr><th>Nombre</th><th>Tipo</th><th>Usuario de la app</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${lista.map(p => `<tr data-persona-fila="${esc(p.id)}" class="${activa(p) ? '' : 'hor-de-baja'}">
          <td data-label="Nombre"><b>${esc(p.nombre)}</b>${p.notas ? `<br><small>${esc(p.notas)}</small>` : ''}</td>
          <td data-label="Tipo">${TIPOS[p.tipo] || esc(p.tipo)}</td>
          <td data-label="Usuario">${p.usuario_id ? esc(nombreUsuario(p.usuario_id)) : '—'}</td>
          <td data-label="Estado">${activa(p) ? '<span class="badge badge-good">Activa</span>' : '<span class="badge badge-warn">De baja</span>'}</td>
          <td data-label="Acciones" class="hor-acciones"><button type="button" class="btn caja-btn-tactil" data-editar-persona="${esc(p.id)}">Editar</button>
            ${activa(p) ? `<button type="button" class="btn btn-ghost caja-btn-tactil" data-baja="${esc(p.id)}">Dar de baja</button>` : `<button type="button" class="btn caja-btn-tactil" data-reactivar="${esc(p.id)}">Reactivar</button>`}</td>
        </tr>`).join('')}</tbody></table></div>`;
  }
  const vPersona = window.kmVentanas.crear('horariosPersona', 'Persona', '<div id="horPersonaCuerpo"></div><p class="cocina-estado" id="horPersonaEstado" role="alert"></p>',
    '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" id="horPersonaGuardar">Guardar</button>',
    { clase: 'cocina-ventana hor-ventana' });
  let personaEdit = null;
  function abrirPersona(id) {
    if (!esAdmin()) return;
    const p = id ? persona(id) : null;
    personaEdit = p ? p.id : null;
    // solo usuarios activos que no estén vinculados a otra persona (un usuario, una persona)
    const tomados = new Set(personas.filter(x => x.usuario_id && x.id !== personaEdit).map(x => x.usuario_id));
    const opciones = usuarios.filter(u => (u.activo !== false && !tomados.has(u.user_id)) || (p && u.user_id === p.usuario_id)).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    $('horariosPersonaTitulo').textContent = p ? 'Editar persona' : 'Agregar persona';
    $('horPersonaCuerpo').innerHTML = `
      <label class="cocina-campo">Nombre <input type="text" id="horPersonaNombre" class="caja-input" maxlength="80" autocomplete="off" value="${esc(p ? p.nombre : '')}"></label>
      <label class="cocina-campo">Tipo <select id="horPersonaTipo" class="caja-input">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}"${(p ? p.tipo : 'caja_atencion') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="cocina-campo">Usuario de la app (opcional) <select id="horPersonaUsuario" class="caja-input"><option value="">Sin vincular</option>${opciones.map(u => `<option value="${esc(u.user_id)}"${p && p.usuario_id === u.user_id ? ' selected' : ''}>${esc(u.nombre || 'Usuario sin nombre')}${u.activo === false ? ' (inactivo)' : ''}</option>`).join('')}</select></label>
      <p class="field-note">Si la vinculas, esa persona ve "Mi horario" al entrar con su usuario.</p>
      <label class="cocina-campo">Notas (opcional) <textarea id="horPersonaNotas" class="caja-input" rows="2" maxlength="300">${esc(p ? p.notas || '' : '')}</textarea></label>`;
    estado('horPersonaEstado', '');
    vPersona.abrir();
    $('horPersonaNombre').focus();
  }
  $('horPersonaNueva').addEventListener('click', () => abrirPersona(null));
  $('horPersonaGuardar').addEventListener('click', async () => {
    if (!esAdmin()) return;
    const nombre = $('horPersonaNombre').value.trim().replace(/\s+/g, ' ');
    if (nombre.length < 2) { estado('horPersonaEstado', 'Escribe el nombre (al menos 2 letras).', 'error'); return; }
    const datos = { nombre, tipo: $('horPersonaTipo').value, usuario_id: $('horPersonaUsuario').value || null, notas: $('horPersonaNotas').value.trim() || null };
    ocupado(vPersona, true);
    estado('horPersonaEstado', 'Guardando…');
    try {
      if (personaEdit) await pedir(sb().from('horarios_personas').update({ ...datos, updated_at: ahoraUTC() }).eq('id', personaEdit));
      else await pedir(sb().from('horarios_personas').insert(datos));
    } catch (err) {
      estado('horPersonaEstado', textoError(err), 'error');
      ocupado(vPersona, false);
      return;
    }
    ocupado(vPersona, false);
    vPersona.cerrar();
    aviso(personaEdit ? '✓ Persona guardada.' : '✓ Persona agregada.');
    await cargarPersonasAdmin();
    await refrescarMios();
    pintarSemana();
  });
  async function cambiarEstadoPersona(id, activo) {
    const p = persona(id);
    if (!esAdmin() || !p) return;
    if (!activo && !window.confirm(`¿Dar de baja a ${p.nombre}? Ya no aparecerá en las semanas nuevas; sus horarios pasados se siguen viendo. Puedes reactivarla cuando quieras.`)) return;
    try {
      await pedir(sb().from('horarios_personas').update(activo ? { activo: true, deleted_at: null, updated_at: ahoraUTC() } : { activo: false, updated_at: ahoraUTC() }).eq('id', id));
      aviso(activo ? '✓ Persona reactivada.' : '✓ Persona dada de baja.');
    } catch (err) { aviso(textoError(err)); }
    await cargarPersonasAdmin();
    await refrescarMios();
    pintarSemana();
  }
  $('horPersonas').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !esAdmin()) return;
    if (b.dataset.editarPersona) abrirPersona(b.dataset.editarPersona);
    else if (b.dataset.baja) cambiarEstadoPersona(b.dataset.baja, false);
    else if (b.dataset.reactivar) cambiarEstadoPersona(b.dataset.reactivar, true);
  });

  // ---------------- Horas del mes (solo administrador) ----------------
  let horasMes = { mes: '', filas: [], semanas: [], error: '' };
  const mesActual = () => hoy().slice(0, 7);
  const finDeMes = ym => { const [y, m] = ym.split('-').map(Number); return deFecha(new Date(Date.UTC(y, m, 0))); };
  async function cargarHoras() {
    if (!esAdmin()) return;
    if (!$('horMes').value) $('horMes').value = mesActual();
    const ym = $('horMes').value;
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    const desde = `${ym}-01`, hasta = finDeMes(ym);
    $('horHoras').innerHTML = '<p class="empty-state">Cargando…</p>';
    try {
      const [ts] = await Promise.all([
        pedir(sb().from('horarios_turnos').select('persona_id,fecha,hora_inicio,hora_fin,descanso_min').gte('fecha', desde).lte('fecha', hasta)),
        personas.length ? Promise.resolve() : leerPersonas(),
      ]);
      // semanas de lunes a domingo, recortadas al mes
      const semanas = [];
      for (let l = lunesDe(desde); l <= hasta; l = sumarDias(l, 7)) semanas.push({ desde: l < desde ? desde : l, hasta: sumarDias(l, 6) > hasta ? hasta : sumarDias(l, 6) });
      const por = new Map();
      (ts || []).forEach(t => {
        if (!por.has(t.persona_id)) por.set(t.persona_id, { id: t.persona_id, min: 0, sem: semanas.map(() => 0), dias: new Set() });
        const x = por.get(t.persona_id);
        const n = netoMin(t);
        x.min += n; x.dias.add(t.fecha);
        const i = semanas.findIndex(s => t.fecha >= s.desde && t.fecha <= s.hasta);
        if (i >= 0) x.sem[i] += n;
      });
      const filas = [...por.values()].map(x => ({ ...x, persona: persona(x.id) || { id: x.id, nombre: 'Persona', tipo: 'otro' } })).sort((a, b) => ordenPersonas(a.persona, b.persona));
      horasMes = { mes: ym, filas, semanas, error: '' };
    } catch (err) {
      horasMes = { mes: ym, filas: [], semanas: [], error: textoError(err) };
    }
    pintarHoras();
  }
  const etiquetaSemana = s => `${Number(s.desde.slice(8, 10))}–${Number(s.hasta.slice(8, 10))}`;
  function pintarHoras() {
    const c = $('horHoras');
    if (!esAdmin()) { c.innerHTML = ''; return; }
    if (horasMes.error) { c.innerHTML = `<p class="cocina-error" role="alert">No se pudo leer: ${esc(horasMes.error)}</p>`; return; }
    const { filas, semanas } = horasMes;
    if (!filas.length) { c.innerHTML = '<p class="empty-state">No hay horarios en este mes.</p>'; return; }
    const tot = filas.reduce((s, f) => s + f.min, 0);
    const totSem = semanas.map((_, i) => filas.reduce((s, f) => s + f.sem[i], 0));
    c.innerHTML = `<div class="hor-horas-caja"><table class="hor-horas">
      <thead><tr><th>Persona</th>${semanas.map(s => `<th title="Semana del ${diaMes(s.desde)} al ${diaMes(s.hasta)}">Sem. ${etiquetaSemana(s)}</th>`).join('')}<th>Horas del mes</th><th>Días trabajados</th></tr></thead>
      <tbody>${filas.map(f => `<tr data-horas-persona="${esc(f.id)}"><th scope="row">${nombreFila(f.persona)}</th>${f.sem.map(m => `<td>${horas(m)}</td>`).join('')}<td data-horas-mes><b>${horas(f.min)}</b></td><td data-dias>${f.dias.size}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Total</th>${totSem.map(m => `<td>${horas(m)}</td>`).join('')}<td data-horas-total><b>${horas(tot)}</b></td><td></td></tr></tfoot>
    </table></div>`;
  }
  $('horMes').addEventListener('change', cargarHoras);
  $('horDescargar').addEventListener('click', () => {
    if (!esAdmin()) return;
    if (!horasMes.mes || horasMes.error) { aviso('Espera a que carguen las horas del mes.'); return; }
    const c = v => { const t = String(v ?? ''); return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const n2 = m => (Math.round(m / 60 * 100) / 100).toFixed(2);
    const { filas, semanas } = horasMes;
    const L = [['Horas planificadas', horasMes.mes],
      ['Persona', 'Tipo', ...semanas.map(s => `Semana ${diaMes(s.desde)} a ${diaMes(s.hasta)}`), 'Horas del mes', 'Días trabajados']];
    filas.forEach(f => L.push([f.persona.nombre + (activa(f.persona) ? '' : ' (baja)'), TIPOS[f.persona.tipo] || f.persona.tipo, ...f.sem.map(n2), n2(f.min), f.dias.size]));
    L.push(['Total', '', ...semanas.map((_, i) => n2(filas.reduce((s, f) => s + f.sem[i], 0))), n2(filas.reduce((s, f) => s + f.min, 0)), '']);
    L.push([]);
    L.push(['Horas según lo planificado, no según lo que se trabajó realmente. Organización de tus cuentas; no es asesoría laboral.']);
    const csv = '﻿' + L.map(f => f.map(c).join(',')).join('\r\n');
    const nombre = `horarios-${horasMes.mes}.csv`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = nombre; a.click();
    URL.revokeObjectURL(url);
    aviso(`Descargando ${nombre}`);
  });

  // ---------------- arranque ----------------
  const tab = document.querySelector('.tab-btn[data-view="horarios"]');
  if (tab) tab.addEventListener('click', () => { if (conSesion()) { pintar(); cargar(); } });
  document.addEventListener('km:rol', () => {
    personas = []; turnos = []; mios = null; usuarios = []; cargado = false; errorCarga = '';
    lunes = lunesDe(hoy()); diaLista = null; editando = null; personaEdit = null;
    horasMes = { mes: '', filas: [], semanas: [], error: '' }; $('horMes').value = '';
    [vTurno, vPersona, vTexto].forEach(v => v.cerrar());
    estado('horEstado', '');
    cambiarSub('semana');
    pintar();
    if (vista.classList.contains('active') && conSesion()) cargar();
  });

  window.kmHorarios = { cargar };
  pintar();
})();
