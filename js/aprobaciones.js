// =========================================================
//  CAMPANA 🔔: APROBACIONES REMOTAS Y ALERTAS (solo administrador; permiso "alertas")
//  - Solicitudes de aprobación (tabla solicitudes_aprobacion): cuando un cajero quiere anular algo
//    que pide autorización y no hay un administrador en el local, la pide desde la ventana del PIN
//    (js/pin.js). Acá el administrador las ve (pendientes y vigentes, de otras personas) y las aprueba
//    o rechaza con resolver_solicitud, desde su propia sesión: no existe ningún enlace que apruebe.
//  - Alertas calculadas en pantalla, sin tabla nueva: respaldo pendiente, turno abierto hace más de
//    12 horas, diferencias de caja en turnos cerrados de los últimos 7 días y recetas fuera de su
//    rango de ganancia (piso/techo; también con leche alternativa). Las de ganancia van juntas en UNA
//    alerta (cuenta 1 en el número), con hasta 10 recetas a la vista y "y N más". También: cuotas
//    de préstamos vencidas o que vencen en 5 días (una alerta por préstamo, js/prestamos.js) y
//    mantenimiento de activos vencido o dentro de 7 días (UNA alerta, js/activos.js); se calculan
//    con lo que esos módulos ya leyeron al entrar, sin consultas propias. Y lotes de Cocina hoy vencidos
//    sin retirar o que vencen hoy/mañana, merma alta de los últimos 7 días (hasta 3 recetas, en UNA
//    alerta) y lo vendido sin stock registrado en 7 días (UNA alerta, con "Ver"), de js/cocina-hoy.js, que hace sus propias consultas livianas al entrar el administrador,
//    al abrir la pestaña y tras cada acción de stock.
//  - Consulta de pendientes: cada 30 s dentro del ciclo de js/actualizar.js, cada 10 s con el panel
//    abierto y al volver a la app. Una solicitud nueva (de otra persona) suena, vibra y pone "(N) " en
//    el título, una sola vez; nada de eso si el administrador apagó "Avisarme…" (Configuración ›
//    Mis avisos, tabla avisos_preferencias; sin fila = activado).
//  Horas siempre en hora de Bolivia (America/La_Paz).
// =========================================================
(function () {
  'use strict';

  const sb = () => window.supabaseClient;
  const tiene = p => !!(window.kmRoles && window.kmRoles.tiene(p));
  const activo = () => tiene('alertas') && !!window.SUPABASE_USER_ID;
  const yo = () => window.SUPABASE_USER_ID;
  const $ = id => document.getElementById(id);
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const HORA = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const FECHA = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit' });
  const hora = iso => { const d = new Date(iso); return isNaN(d) ? '—' : HORA.format(d); };
  const fechaHora = iso => { const d = new Date(iso); return isNaN(d) ? '—' : `${FECHA.format(d)} ${HORA.format(d)}`; };
  const minutos = ms => Math.max(0, Math.round(ms / 60000));
  const LIMITE_MS = 8000;
  function conLimite(promesa) {
    let t;
    const limite = new Promise((_, rechazar) => { t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo.')), LIMITE_MS); });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  const PANEL_MS = 10000;
  const DIFERENCIAS_MS = 5 * 60000;
  const TURNO_LARGO_H = 12;

  // ---------------- estado ----------------
  let pendientes = [];        // solicitudes pendientes y vigentes (todas las que ve el administrador)
  let alertas = [];           // [{ id, texto, acciones: [{ texto, hacer }] }]
  let diferencias = [];       // turnos cerrados (7 días) con diferencia distinta de 0
  let avisarme = true;        // avisos_preferencias.aprobaciones del usuario actual (sin fila = true)
  let vistas = new Set();     // solicitudes que ya sonaron (una sola vez cada una)
  try { vistas = new Set(JSON.parse(sessionStorage.getItem('km_aprobaciones_vistas') || '[]')); } catch (e) { /* sin almacenamiento */ }
  const guardarVistas = () => { try { sessionStorage.setItem('km_aprobaciones_vistas', JSON.stringify([...vistas].slice(-200))); } catch (e) { /* nada */ } };
  const ajenas = () => pendientes.filter(s => s.solicitado_por !== yo() && Date.parse(s.expira_at) > Date.now());

  // ---------------- campana ----------------
  const campana = document.createElement('button');
  campana.type = 'button';
  campana.id = 'btnCampana';
  campana.className = 'btn btn-ghost btn-campana';
  campana.hidden = true;
  campana.innerHTML = '<span aria-hidden="true">🔔</span><span class="campana-numero" id="campanaNumero" hidden></span>';
  const acciones = document.querySelector('.topbar-actions');
  if (acciones) acciones.insertBefore(campana, $('turnoChip') || acciones.querySelector('.cuenta-icono-wrap'));
  const tituloBase = () => document.title.replace(/^\(\d+\)\s/, '');
  function pintarCampana() {
    campana.hidden = !activo();
    const nAprob = avisarme ? ajenas().length : 0;
    const n = activo() ? nAprob + alertas.length : 0;
    const num = $('campanaNumero');
    num.textContent = n > 9 ? '9+' : String(n);
    num.hidden = !n;
    const etiqueta = n ? `Alertas y aprobaciones: ${n} pendiente${n === 1 ? '' : 's'}` : 'Alertas y aprobaciones';
    campana.title = etiqueta;
    campana.setAttribute('aria-label', etiqueta);
    const t = tituloBase();
    document.title = activo() && nAprob ? `(${nAprob}) ${t}` : t;
  }
  campana.addEventListener('click', abrirPanel);

  // ---------------- sonido y vibración (una vez por solicitud nueva) ----------------
  let audio = null;
  function contextoAudio() {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return null;
    if (!audio) { try { audio = new A(); } catch (e) { audio = null; } }
    return audio;
  }
  // iOS solo deja sonar después de un toque: el primero "despierta" el audio
  document.addEventListener('pointerdown', () => { if (!activo()) return; const a = contextoAudio(); if (a && a.state === 'suspended') a.resume().catch(() => {}); }, { capture: true, passive: true });
  function avisarNueva() {
    try {
      const a = contextoAudio();
      if (a) {
        if (a.state === 'suspended') a.resume().catch(() => {});
        const o = a.createOscillator(), g = a.createGain();
        o.type = 'sine';
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, a.currentTime);
        g.gain.exponentialRampToValueAtTime(0.25, a.currentTime + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.35);
        o.connect(g); g.connect(a.destination);
        o.start(); o.stop(a.currentTime + 0.4);
      }
    } catch (e) { /* el navegador no dejó sonar: queda el número y el título */ }
    try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { /* sin vibración */ }
  }

  // ---------------- lecturas ----------------
  let consultando = null;
  // solo las pendientes vigentes (no toca nada más)
  function consultar() {
    if (!activo() || document.visibilityState !== 'visible') return Promise.resolve(false);
    if (consultando) return consultando;
    consultando = (async () => {
      try {
        const { data, error } = await conLimite(sb().from('solicitudes_aprobacion').select('*').eq('estado', 'pendiente').gt('expira_at', new Date().toISOString()).order('created_at', { ascending: true }));
        if (error) throw error;
        pendientes = data || [];
        const nuevas = ajenas().filter(s => !vistas.has(s.id));
        nuevas.forEach(s => vistas.add(s.id));
        if (nuevas.length) { guardarVistas(); if (avisarme) avisarNueva(); }
        calcularAlertas();
        return true;
      } catch (err) {
        console.warn('No se pudieron leer las solicitudes de aprobación:', (err && err.message) || err);
        return false;
      } finally {
        consultando = null;
      }
    })();
    return consultando;
  }
  async function leerPreferencia() {
    if (!activo()) return;
    try {
      const { data, error } = await conLimite(sb().from('avisos_preferencias').select('aprobaciones').eq('user_id', yo()).maybeSingle());
      if (error) throw error;
      avisarme = !data || data.aprobaciones !== false;
    } catch (err) { avisarme = true; }
    pintarCampana();
  }
  async function leerDiferencias() {
    if (!activo()) return;
    try {
      const desde = new Date(Date.now() - 7 * 86400000).toISOString();
      const { data, error } = await conLimite(sb().from('turnos').select('id,abierto_at,cerrado_at,cerrado_por,diferencia').gte('cerrado_at', desde).neq('diferencia', 0).order('cerrado_at', { ascending: false }));
      if (error) throw error;
      diferencias = (data || []).filter(t => t.diferencia !== null && Number(t.diferencia) !== 0);
    } catch (err) { /* se mantiene lo último */ }
    calcularAlertas();
  }

  // ---------------- alertas calculadas ----------------
  const nombre = uid => { try { return window.kmApp.nombreUsuario(uid) || '—'; } catch (e) { return '—'; } };
  function calcularAlertas() {
    const l = [];
    if (activo()) {
      const r = window.kmRespaldo && window.kmRespaldo.estado ? window.kmRespaldo.estado() : null;
      if (r && r.pendiente) l.push({ id: 'respaldo', icono: '💾', texto: `Respaldo pendiente: ${r.texto}.`, acciones: [{ texto: 'Hacer respaldo', hacer: () => { const b = $('btnRespaldoTablet') || $('btnAbrirDatos'); if (b) b.click(); } }] });
      const t = window.kmTurno && window.kmTurno.abierto ? window.kmTurno.abierto() : null;
      if (t && Date.now() - Date.parse(t.abierto_at) > TURNO_LARGO_H * 3600000) {
        const h = Math.floor((Date.now() - Date.parse(t.abierto_at)) / 3600000);
        l.push({ id: 'turno', icono: '🕒', texto: `El turno está abierto hace ${h} horas (lo abrió ${nombre(t.abierto_por)} el ${fechaHora(t.abierto_at)}).`, acciones: [{ texto: 'Cerrar turno', hacer: () => window.kmTurno.abrirVentanaCerrar() }, { texto: 'Cierre forzado', hacer: () => window.kmTurno.abrirHistorial() }] });
      }
      // recetas fuera de rango (con los costos y precios que ya están en memoria; sin ir a la base)
      const fuera = window.kmApp && window.kmApp.recetasFueraDeRango ? window.kmApp.recetasFueraDeRango() : [];
      if (fuera.length) {
        const M = window.kmMargenes;
        const linea = f => f.estado === 'bajo'
          ? `${f.nombre}: ${f.etiqueta.startsWith('margen') ? 'margen' : 'ganancia'} ${M.texto(f.porcentaje)} ${f.etiqueta.replace(/^(ganancia|margen) /, '')}, tu piso es ${M.texto(f.limite)}. Conviene subir el precio o revisar la receta.`
          : `${f.nombre}: ${M.texto(f.porcentaje)}, tu techo es ${M.texto(f.limite)}. Hay espacio para bajar el precio.`;
        l.push({ id: 'margenes', icono: '📊', texto: `${fuera.length === 1 ? '1 receta está' : `${fuera.length} recetas están`} fuera de su rango de ganancia.`,
          lista: fuera.slice(0, 10).map(linea), mas: Math.max(0, fuera.length - 10),
          acciones: fuera.slice(0, 10).map(f => ({ texto: `Ver receta: ${f.nombre}`, hacer: () => window.kmApp.abrirReceta(f.id) })) });
      }
      // cuotas de préstamos vencidas o que vencen en 5 días: una alerta por préstamo (js/prestamos.js)
      const fechaCorta = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
      const hoyLP = window.kmDepreciacion ? window.kmDepreciacion.hoyLaPaz() : '';
      const cuotasAlerta = window.kmPrestamos && window.kmPrestamos.cuotasPorVencer ? window.kmPrestamos.cuotasPorVencer() : [];
      cuotasAlerta.forEach(p => {
        const partes = [];
        if (p.vencidas.length) partes.push(`${p.vencidas.length === 1 ? '1 cuota vencida' : `${p.vencidas.length} cuotas vencidas`}`);
        if (p.proximas.length) partes.push(`${p.proximas.length === 1 ? '1 cuota vence' : `${p.proximas.length} cuotas vencen`} en los próximos 5 días`);
        const linea = (c, vencida) => `Cuota ${c.numero}: ${money(c.total)} · ${vencida ? `venció el ${fechaCorta(c.vencimiento)}` : c.vencimiento === hoyLP ? 'vence hoy' : `vence el ${fechaCorta(c.vencimiento)}`}`;
        const lista = p.vencidas.map(c => linea(c, true)).concat(p.proximas.map(c => linea(c, false)));
        l.push({ id: 'prestamo-' + p.id, icono: '💳', texto: `Préstamo de ${p.acreedor}: ${partes.join(' y ')} (${money(p.monto)}).`,
          lista: lista.slice(0, 10), mas: Math.max(0, lista.length - 10),
          acciones: [{ texto: 'Ver préstamo', hacer: () => window.kmPrestamos.abrir(p.id) }] });
      });
      // mantenimiento próximo (7 días) o vencido de activos en uso o fuera de uso: UNA alerta (js/activos.js)
      const mant = window.kmActivos && window.kmActivos.mantenimientosPorVencer ? window.kmActivos.mantenimientosPorVencer() : [];
      if (mant.length) {
        l.push({ id: 'mantenimiento', icono: '🔧', texto: `${mant.length === 1 ? '1 equipo tiene' : `${mant.length} equipos tienen`} el mantenimiento vencido o dentro de 7 días.`,
          lista: mant.slice(0, 10).map(m => `${m.nombre}: ${m.vencido ? `venció el ${fechaCorta(m.fecha)}` : m.hoy ? 'toca hoy' : `toca el ${fechaCorta(m.fecha)}`}`), mas: Math.max(0, mant.length - 10),
          acciones: mant.slice(0, 10).map(m => ({ texto: `Ver activo: ${m.nombre}`, hacer: () => window.kmActivos.abrir(m.id) })) });
      }
      // Cocina hoy: lotes vencidos o por vencer, merma alta de la semana y vendido sin stock registrado (js/cocina-hoy.js)
      if (window.kmCocinaHoy && window.kmCocinaHoy.alertas) window.kmCocinaHoy.alertas().forEach(a => l.push(a));
      diferencias.forEach(d => {
        const dif = Number(d.diferencia);
        l.push({ id: 'dif-' + d.id, icono: '⚖', texto: `Diferencia de caja: ${dif > 0 ? 'sobraron' : 'faltaron'} ${money(Math.abs(dif))} en el turno cerrado el ${fechaHora(d.cerrado_at)} (cerró ${nombre(d.cerrado_por)}).`, acciones: [{ texto: 'Ver turnos', hacer: () => window.kmTurno.abrirHistorial() }] });
      });
    }
    alertas = l;
    pintarCampana();
    if (panel.abierta()) pintarPanel();
  }

  // ---------------- panel ----------------
  const panel = window.kmVentanas.crear('alertasPanel', '🔔 Alertas y aprobaciones', `
      <p class="alertas-estado" id="alertasEstado" role="status" hidden></p>
      <section class="alertas-seccion" aria-labelledby="alertasAprobTitulo">
        <h3 id="alertasAprobTitulo">Solicitudes de aprobación</h3>
        <div id="alertasSolicitudes"></div>
      </section>
      <section class="alertas-seccion" aria-labelledby="alertasAlertasTitulo">
        <h3 id="alertasAlertasTitulo">Alertas</h3>
        <div id="alertasLista"></div>
      </section>`,
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>',
    { grande: true, clase: 'alertas-ventana', alCerrar: () => { clearInterval(timerPanel); confirmando = null; } });
  let timerPanel = null;
  let confirmando = null; // id de la solicitud con la confirmación de "Aprobar" abierta
  const ticket = r => (r.es_mostrador && r.numero_nota ? `N.° ${r.numero_nota}` : `#${r.numero_pedido ?? '—'}`);
  const queVenta = r => `${r.es_mostrador ? 'la venta' : 'el pedido'} ${ticket(r)}`;
  function quePide(s) {
    const r = s.resumen || {};
    if (s.accion === 'anular_pago') return `Anular un pago de ${money(r.pago_monto)}${r.pago_forma ? ` (${r.pago_forma === 'deposito' ? 'QR' : 'efectivo'})` : ''} de ${queVenta(r)}`;
    if (s.accion === 'reactivar') return `Reactivar ${queVenta(r)}`;
    return `Anular ${queVenta(r)}`;
  }
  function tarjetaHTML(s) {
    const r = s.resumen || {};
    const ahora = Date.now();
    const que = quePide(s);
    const mia = s.solicitado_por === yo();
    const pie = mia
      ? '<p class="aprob-propia">Es tu propia solicitud: la resuelve otro administrador.</p>'
      : confirmando === s.id
        ? `<p class="aprob-confirmar">¿Aprobar: ${esc(que.charAt(0).toLowerCase() + que.slice(1))}${s.accion === 'anular_pago' ? '' : ` de ${money(r.total)}`}?</p>
           <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-aprob="no" data-id="${esc(s.id)}">No</button><button type="button" class="btn btn-primary caja-btn-tactil" data-aprob="si" data-id="${esc(s.id)}">Sí, aprobar</button></div>`
        : `<div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil aprob-rechazar" data-aprob="rechazar" data-id="${esc(s.id)}">Rechazar</button><button type="button" class="btn btn-primary caja-btn-tactil" data-aprob="aprobar" data-id="${esc(s.id)}">Aprobar</button></div>`;
    return `<article class="aprob-tarjeta" data-solicitud="${esc(s.id)}">
        <h4>${esc(que)}</h4>
        <dl class="aprob-datos">
          <div><dt>Cliente</dt><dd>${esc(r.cliente || (r.es_mostrador ? 'Venta del local' : '—'))}</dd></div>
          <div><dt>Total</dt><dd>${money(r.total)}</dd></div>
          <div class="ancho"><dt>Motivo</dt><dd>${esc(s.motivo || '—')}</dd></div>
          <div><dt>Pide</dt><dd>${esc(s.solicitado_nombre || '—')}</dd></div>
          <div><dt>Hora</dt><dd>${esc(hora(s.created_at))} · hace ${minutos(ahora - Date.parse(s.created_at))} min</dd></div>
          <div class="ancho"><dt>Vence</dt><dd>en ${minutos(Date.parse(s.expira_at) - ahora)} min (a las ${esc(hora(s.expira_at))})</dd></div>
        </dl>
        ${pie}
      </article>`;
  }
  function pintarPanel() {
    const lista = pendientes.filter(s => Date.parse(s.expira_at) > Date.now());
    $('alertasSolicitudes').innerHTML = lista.length ? lista.map(tarjetaHTML).join('') : '<p class="empty-state">No hay solicitudes pendientes.</p>';
    $('alertasLista').innerHTML = alertas.length ? alertas.map((a, i) => `<article class="alerta-tarjeta" data-alerta="${esc(a.id)}">
        <p><span aria-hidden="true">${a.icono}</span> ${esc(a.texto)}</p>
        ${a.lista ? `<ul class="alerta-lista">${a.lista.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${a.mas ? `<p class="alerta-mas">y ${a.mas} más.</p>` : ''}` : ''}
        <div class="aprob-botones">${a.acciones.map((x, k) => `<button type="button" class="btn btn-ghost caja-btn-tactil" data-alerta-accion="${i}:${k}">${esc(x.texto)}</button>`).join('')}</div>
      </article>`).join('') : '<p class="empty-state">✓ Todo en orden.</p>';
  }
  function estadoPanel(texto) { const e = $('alertasEstado'); e.textContent = texto || ''; e.hidden = !texto; }
  async function abrirPanel() {
    if (!activo()) return;
    estadoPanel('');
    confirmando = null;
    pintarPanel();
    panel.abrir();
    clearInterval(timerPanel);
    timerPanel = setInterval(() => { if (panel.abierta()) consultar(); }, PANEL_MS);
    await Promise.all([consultar(), leerDiferencias()]);
  }
  let resolviendo = false;
  async function resolver(id, aprobar) {
    if (resolviendo) return;
    resolviendo = true;
    panel.el.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach(b => { b.disabled = true; });
    let r = '';
    try {
      const { data, error } = await conLimite(sb().rpc('resolver_solicitud', { p_id: id, p_aprobar: aprobar }));
      if (error) throw error;
      r = String(data || '');
      if (r === 'aprobada') estadoPanel('✓ Aprobada: quien la pidió ya puede continuar.');
      else if (r === 'rechazada') estadoPanel('Rechazada.');
      else if (r === 'vencida') estadoPanel('Venció: ya no se puede resolver.');
      else if (r.startsWith('ya_resuelta')) { const nombreR = r.split(':').slice(2).join(':'); estadoPanel(`Ya la resolvió ${nombreR || 'otro administrador'}.`); }
      else estadoPanel(r);
      pendientes = pendientes.filter(s => s.id !== id); // la tarjeta desaparece
    } catch (err) {
      estadoPanel(`No se pudo resolver: ${textoError(err)}`);
    } finally {
      resolviendo = false;
      confirmando = null;
      calcularAlertas();
      pintarPanel();
      consultar();
    }
  }
  panel.el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.aprob) {
      const id = b.dataset.id;
      if (b.dataset.aprob === 'aprobar') { confirmando = id; pintarPanel(); const si = panel.el.querySelector(`[data-aprob="si"][data-id="${CSS.escape(id)}"]`); if (si) si.focus(); }
      else if (b.dataset.aprob === 'no') { confirmando = null; pintarPanel(); }
      else if (b.dataset.aprob === 'si') resolver(id, true);
      else if (b.dataset.aprob === 'rechazar') resolver(id, false);
      return;
    }
    if (b.dataset.alertaAccion) {
      const [i, k] = b.dataset.alertaAccion.split(':').map(Number);
      const a = alertas[i] && alertas[i].acciones[k];
      if (a) { panel.cerrar(); a.hacer(); }
    }
  });

  // ---------------- Configuración › Mis avisos ----------------
  function estadoAvisos(texto, tipo) { const el = $('avisosEstado'); if (!el) return; el.textContent = texto || ''; el.className = 'config-negocio-estado' + (tipo ? ' ' + tipo : ''); }
  async function pintarAvisos() {
    const sec = $('configAvisos');
    if (!sec) return;
    sec.hidden = !activo();
    if (!activo()) return;
    const cont = $('avisosOtros');
    let admins = [], prefs = [];
    try {
      const [a, p] = await Promise.all([
        conLimite(sb().from('usuarios_roles').select('user_id,nombre,rol,activo').eq('rol', 'administrador')),
        conLimite(sb().from('avisos_preferencias').select('user_id,aprobaciones')),
      ]);
      if (a.error) throw a.error;
      if (p.error) throw p.error;
      admins = (a.data || []).filter(x => x.activo !== false);
      prefs = p.data || [];
    } catch (err) {
      estadoAvisos(`No se pudieron leer los avisos: ${textoError(err)}.`, 'error');
    }
    const de = uid => { const f = prefs.find(x => x.user_id === uid); return !f || f.aprobaciones !== false; };
    avisarme = de(yo());
    $('avisosPropio').checked = avisarme;
    const otros = admins.filter(x => x.user_id !== yo());
    cont.innerHTML = otros.length
      ? otros.map(x => `<label class="seguridad-check"><input type="checkbox" data-avisos-de="${esc(x.user_id)}"${de(x.user_id) ? ' checked' : ''}> ${esc(x.nombre || 'Administrador')}</label>`).join('')
      : '<p class="field-note">No hay otros administradores activos.</p>';
    pintarCampana();
  }
  async function guardarAviso(uid, si, quien) {
    estadoAvisos('Guardando…');
    try {
      const { error } = await conLimite(sb().from('avisos_preferencias').upsert({ user_id: uid, aprobaciones: si, updated_by: yo(), updated_at: new Date().toISOString() }, { onConflict: 'user_id' }));
      if (error) throw error;
      if (uid === yo()) { avisarme = si; pintarCampana(); }
      estadoAvisos(`✓ ${quien}: ${si ? 'recibe' : 'no recibe'} avisos de aprobaciones.`, 'ok');
    } catch (err) {
      estadoAvisos(`No se pudo guardar: ${textoError(err)}.`, 'error');
      pintarAvisos();
    }
  }
  if ($('configAvisos')) {
    $('avisosPropio').addEventListener('change', e => guardarAviso(yo(), e.target.checked, 'Tú'));
    $('avisosOtros').addEventListener('change', e => {
      const c = e.target.closest('[data-avisos-de]');
      if (c) guardarAviso(c.dataset.avisosDe, c.checked, c.parentElement.textContent.trim());
    });
  }
  if ($('btnConfiguracion')) $('btnConfiguracion').addEventListener('click', () => { estadoAvisos(''); pintarAvisos(); });

  // ---------------- cuándo se lee ----------------
  document.addEventListener('km:rol', e => {
    pendientes = []; alertas = []; diferencias = []; avisarme = true;
    if (panel.abierta()) panel.cerrar();
    pintarCampana();
    const sec = $('configAvisos'); if (sec) sec.hidden = !activo();
    if (e.detail && activo()) { leerPreferencia(); consultar(); leerDiferencias(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') consultar(); });
  document.addEventListener('km:negocio', calcularAlertas);  // fecha del último respaldo, ganancia y leche
  document.addEventListener('km:costos-cambiaron', calcularAlertas); // recetas o insumos cambiaron (js/app.js)
  document.addEventListener('km:usuarios-nombres', calcularAlertas);
  setInterval(leerDiferencias, DIFERENCIAS_MS);
  setInterval(() => { if (panel.abierta()) pintarPanel(); }, 30000); // "hace N min" / "vence en N min"

  window.kmAprobaciones = { consultar, abrirPanel, calcularAlertas, pendientes: () => pendientes.slice() };
  pintarCampana();
  if (activo()) { leerPreferencia(); consultar(); leerDiferencias(); }
})();
