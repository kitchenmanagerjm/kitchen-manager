// =========================================================
//  PRÉSTAMOS Y CUOTAS (Finanzas › Préstamos y cuotas; solo administrador)
//  Tablas prestamos y prestamo_cuotas; todo lo que mueve dinero lo hace la base:
//  - calcular_plan_prestamo: solo calcula el plan (cuota fija, sistema francés); no guarda.
//  - crear_prestamo: guarda el préstamo y su plan (rechaza si el capital no suma el monto, ±Bs 1).
//  - pagar_cuota: marca la cuota pagada y crea UN gasto "Gastos financieros" solo por intereses +
//    otros cargos (el capital no es gasto). deshacer_pago_cuota: la vuelve a pendiente y anula
//    ese gasto. Al pagar la última, el préstamo pasa a "pagado".
//  - Cancelar (estado 'cancelado' + notas), notas y papelera (deleted_at): update directo.
//  Pantalla: resumen (deuda pendiente = capital de las cuotas pendientes de préstamos vigentes,
//  cuotas por mes, próxima cuota, intereses pagados en el año), lista con filtro por estado
//  (tarjetas en pantallas angostas), nuevo préstamo con plan editable, detalle con el plan y sus
//  acciones, imprimir A4 y CSV. Cuotas vencidas o que vencen en 5 días van a la campana 🔔.
//  Fechas en hora de La Paz. Nada financiero se guarda en el navegador ni en la URL.
// =========================================================
(function () {
  'use strict';
  const sub = document.getElementById('subview-prestamos');
  if (!sub) return;
  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.kmRoles && window.kmRoles.puede('finanzas') && window.kmRoles.rol() === 'administrador');
  const $ = id => document.getElementById(id);
  const D = () => window.kmDepreciacion; // fechas de La Paz (js/activos.js)
  const hoy = () => D().hoyLaPaz();
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const r2 = n => Math.round(n * 100) / 100;
  const dos = n => r2(n).toFixed(2);
  const fecha = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const sumarDias = (f, n) => { const [y, m, d] = f.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`; };
  const letras = t => (String(t || '').match(/\p{L}/gu) || []).length;
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : String((err && err.message) || err || ''));
  const toastEl = $('toast');
  let toastTimer = null;
  function aviso(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3400); }
  const ESTADOS = { vigente: 'Vigente', pagado: 'Pagado', cancelado: 'Cancelado' };

  // ---------------- datos ----------------
  let prestamos = [];  // sin la papelera
  let papelera = [];
  let cuotas = [];     // de todos los préstamos leídos
  let cargado = false, errorCarga = '';
  let filtro = 'activos'; // 'activos' (vigentes) | 'pagado' | 'cancelado' | '' (todos)
  let cargando = null;
  function cargar() {
    if (!esAdmin() || !sb()) return Promise.resolve();
    if (cargando) return cargando;
    cargando = (async () => {
      errorCarga = '';
      try {
        const [rp, rc] = await Promise.all([
          sb().from('prestamos').select('*').order('created_at', { ascending: false }),
          sb().from('prestamo_cuotas').select('*').order('numero'),
        ]);
        if (rp.error) throw rp.error;
        if (rc.error) throw rc.error;
        if (!esAdmin()) return;
        const filas = rp.data || [];
        prestamos = filas.filter(p => !p.deleted_at);
        papelera = filas.filter(p => p.deleted_at);
        cuotas = rc.data || [];
        cargado = true;
      } catch (err) {
        console.warn('Préstamos: no se pudo cargar', err);
        errorCarga = textoError(err);
      }
    })().finally(() => { cargando = null; });
    return cargando.then(() => {
      pintar();
      if (vDetalle.abierta() && detalleId) pintarDetalle();
      if (vPapelera.abierta()) pintarPapelera();
      avisarCambios();
    });
  }
  function avisarCambios() {
    if (window.kmAprobaciones && window.kmAprobaciones.calcularAlertas) window.kmAprobaciones.calcularAlertas();
    document.dispatchEvent(new CustomEvent('km:prestamos-cambiaron'));
  }
  const refrescarGastos = () => { if (window.kmApp && window.kmApp.sincronizarGastos) window.kmApp.sincronizarGastos().catch(() => {}); };

  // ---------------- cálculos (con los datos ya leídos) ----------------
  const totalCuota = c => num(c.capital) + num(c.interes) + num(c.otros);
  const cargosCuota = c => num(c.interes) + num(c.otros);
  const cuotasDe = id => cuotas.filter(c => c.prestamo_id === id).sort((a, b) => a.numero - b.numero);
  const estadoCuota = c => (c.estado === 'pagada' ? 'pagada' : c.vencimiento < hoy() ? 'vencida' : 'pendiente');
  const nombreEquipo = id => (id ? (window.kmActivos && window.kmActivos.nombre ? window.kmActivos.nombre(id) : '') || 'Equipo sin nombre' : '');
  function datosDe(p) {
    const cs = cuotasDe(p.id);
    const pend = cs.filter(c => c.estado !== 'pagada');
    const pag = cs.filter(c => c.estado === 'pagada');
    const proxima = pend.slice().sort((a, b) => String(a.vencimiento).localeCompare(String(b.vencimiento)))[0] || null;
    return {
      cs, pend, pag, proxima,
      saldo: pend.reduce((s, c) => s + num(c.capital), 0),
      capitalPagado: pag.reduce((s, c) => s + num(c.capital), 0),
      cargosPagados: pag.reduce((s, c) => s + cargosCuota(c), 0),
      cargosPorPagar: pend.reduce((s, c) => s + cargosCuota(c), 0),
      vencidas: p.estado === 'vigente' ? pend.filter(c => c.vencimiento < hoy()) : [],
    };
  }
  function resumen() {
    const h = hoy(), anio = h.slice(0, 4);
    const vig = prestamos.filter(p => p.estado === 'vigente');
    const pend = vig.flatMap(p => cuotasDe(p.id).filter(c => c.estado !== 'pagada').map(c => ({ ...c, acreedor: p.acreedor })));
    const meses = [];
    for (let i = 0; i < 7; i++) {
      const y = Number(h.slice(0, 4)), m = Number(h.slice(5, 7)) - 1 + i;
      const clave = `${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
      const del = pend.filter(c => String(c.vencimiento).slice(0, 7) === clave);
      meses.push({ clave, nombre: `${MESES[m % 12]} ${y + Math.floor(m / 12)}`, total: del.reduce((s, c) => s + totalCuota(c), 0), n: del.length });
    }
    const proxima = pend.slice().sort((a, b) => String(a.vencimiento).localeCompare(String(b.vencimiento)))[0] || null;
    const vencidas = pend.filter(c => c.vencimiento < h);
    const interesesAnio = prestamos.flatMap(p => cuotasDe(p.id)).filter(c => c.estado === 'pagada' && String(c.pagada_fecha || '').slice(0, 4) === anio).reduce((s, c) => s + cargosCuota(c), 0);
    return { deuda: pend.reduce((s, c) => s + num(c.capital), 0), meses, proxima, vencidas, interesesAnio, anio };
  }

  // ---------------- pantalla ----------------
  sub.innerHTML = `
    <div class="view-toolbar prestamos-toolbar">
      <button type="button" class="btn btn-primary" id="prestamosNuevo">+ Nuevo préstamo</button>
      <label class="prestamos-filtro">Estado <select id="prestamosFiltro"><option value="activos">Vigentes</option><option value="pagado">Pagados</option><option value="cancelado">Cancelados</option><option value="">Todos</option></select></label>
      <button type="button" class="btn btn-ghost empuja-derecha" id="prestamosPapelera">🗑 Papelera</button>
      <button type="button" class="btn btn-ghost" id="prestamosRecargar">↻ Actualizar</button>
    </div>
    <p class="field-note prestamos-nota">Organización de tus cuentas; no es asesoría contable. Tu contador debe confirmar cómo registras los intereses.</p>
    <div class="activos-resumen prestamos-resumen" id="prestamosResumen"></div>
    <div id="prestamosMeses"></div>
    <div id="prestamosLista"></div>
    <p class="field-note">Al marcar una cuota como pagada, solo los intereses y otros cargos se registran como gasto (Finanzas › Gastos, categoría Gastos financieros). El capital no es gasto: es la devolución de la deuda.</p>`;

  function pintar() {
    if (!esAdmin()) { $('prestamosResumen').innerHTML = ''; $('prestamosMeses').innerHTML = ''; $('prestamosLista').innerHTML = ''; return; }
    const cont = $('prestamosLista');
    if (errorCarga) { $('prestamosResumen').innerHTML = ''; $('prestamosMeses').innerHTML = ''; cont.innerHTML = `<p class="empty-state">No se pudieron leer los préstamos: ${esc(errorCarga)}</p>`; return; }
    if (!cargado) { cont.innerHTML = '<p class="empty-state">Cargando…</p>'; return; }
    const r = resumen();
    $('prestamosResumen').innerHTML = [
      ['Deuda pendiente (capital)', money(r.deuda)],
      ['Por pagar este mes', money(r.meses[0].total), r.meses[0].n ? `${r.meses[0].n} cuota${r.meses[0].n === 1 ? '' : 's'}` : 'Sin cuotas'],
      ['Próxima cuota', r.proxima ? money(totalCuota(r.proxima)) : '—', r.proxima ? `${fecha(r.proxima.vencimiento)} · ${r.proxima.acreedor}` : 'No hay cuotas pendientes'],
      [`Intereses y cargos pagados en ${r.anio}`, money(r.interesesAnio)],
      ...(r.vencidas.length ? [['Cuotas vencidas', money(r.vencidas.reduce((s, c) => s + totalCuota(c), 0)), `${r.vencidas.length} sin pagar`, 'vencida']] : []),
    ].map(([t, v, nota, clase]) => `<div class="activos-tarjeta${clase ? ' prestamos-tarjeta-' + clase : ''}"><span>${esc(t)}</span><b>${v}</b>${nota ? `<small>${esc(nota)}</small>` : ''}</div>`).join('');
    $('prestamosMeses').innerHTML = `<h4 class="activos-subtitulo">Cuotas por pagar: este mes y los próximos 6</h4>
      <div class="prestamos-meses">${r.meses.map(m => `<div class="prestamos-mes"><span>${esc(m.nombre)}</span><b>${money(m.total)}</b></div>`).join('')}</div>`;
    const orden = { vigente: 0, pagado: 1, cancelado: 2 };
    const lista = prestamos.filter(p => (filtro === 'activos' ? p.estado === 'vigente' : !filtro || p.estado === filtro))
      .map(p => ({ p, d: datosDe(p) }))
      .sort((x, y) => (orden[x.p.estado] - orden[y.p.estado]) || String((x.d.proxima || {}).vencimiento || '9').localeCompare(String((y.d.proxima || {}).vencimiento || '9')) || String(x.p.acreedor).localeCompare(String(y.p.acreedor)));
    if (!lista.length) { cont.innerHTML = `<p class="empty-state">${prestamos.length ? 'Ningún préstamo con ese estado.' : 'Todavía no hay préstamos. Agrega el primero con «+ Nuevo préstamo».'}</p>`; return; }
    cont.innerHTML = `<table class="activos-tabla prestamos-tabla"><thead><tr><th>Acreedor</th><th>Equipo</th><th class="num">Monto</th><th>Cuotas</th><th class="num">Saldo de capital</th><th>Próxima cuota</th><th>Estado</th></tr></thead><tbody>
      ${lista.map(({ p, d }) => `<tr class="activos-fila" data-prestamo="${esc(p.id)}" tabindex="0" aria-label="Ver préstamo de ${esc(p.acreedor)}">
        <td class="ac-nombre"><b>${esc(p.acreedor)}</b>${p.descripcion ? `<small class="activos-motivo">${esc(p.descripcion)}</small>` : ''}</td>
        <td class="pr-equipo" data-et="Equipo">${esc(nombreEquipo(p.activo_id) || '—')}</td>
        <td class="num" data-et="Monto">${money(p.monto)}</td>
        <td class="pr-cuotas" data-et="Cuotas">${d.pag.length} de ${d.cs.length} pagadas</td>
        <td class="num" data-et="Saldo">${money(d.saldo)}</td>
        <td class="pr-proxima" data-et="Próxima cuota">${d.proxima && p.estado !== 'cancelado' ? `${fecha(d.proxima.vencimiento)} · ${money(totalCuota(d.proxima))}` : '—'}</td>
        <td class="ac-estado" data-et="Estado"><span class="activos-estado prestamo-${p.estado}">${ESTADOS[p.estado] || esc(p.estado)}</span>${d.vencidas.length ? ` <span class="activos-estado cuota-vencida">${d.vencidas.length} vencida${d.vencidas.length === 1 ? '' : 's'}</span>` : ''}</td>
      </tr>`).join('')}</tbody></table>`;
  }
  $('prestamosFiltro').addEventListener('change', e => { filtro = e.target.value; pintar(); });
  $('prestamosRecargar').addEventListener('click', cargar);
  sub.addEventListener('click', e => { const f = e.target.closest('tr[data-prestamo]'); if (f) abrirDetalle(f.dataset.prestamo); });
  sub.addEventListener('keydown', e => {
    const f = e.target.matches && e.target.matches('tr[data-prestamo]') ? e.target : null;
    if (f && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrirDetalle(f.dataset.prestamo); }
  });

  // ---------------- nuevo préstamo: datos y plan editable ----------------
  const vForm = window.kmVentanas.crear('prestamosModalForm', '💳 Nuevo préstamo', `
      <form id="prestamosForm" class="activos-form" novalidate autocomplete="off">
        <div class="activos-form-fila">
          <div><label class="caja-label" for="pfAcreedor">Acreedor *</label><input type="text" id="pfAcreedor" class="caja-input" maxlength="120" placeholder="Ej.: Banco Unión"></div>
          <div><label class="caja-label" for="pfEquipo">Equipo vinculado</label><select id="pfEquipo" class="caja-input"></select></div>
        </div>
        <label class="caja-label" for="pfDescripcion">Descripción</label>
        <input type="text" id="pfDescripcion" class="caja-input" maxlength="300" placeholder="Ej.: compra del horno">
        <div class="activos-form-fila">
          <div><label class="caja-label" for="pfMonto">Monto financiado (Bs) *</label><input type="number" id="pfMonto" class="caja-input" min="0" step="any" inputmode="decimal"></div>
          <div><label class="caja-label" for="pfTasa">Tasa anual (%)</label><input type="number" id="pfTasa" class="caja-input" min="0" step="any" inputmode="decimal" placeholder="Ej.: 12"></div>
        </div>
        <div class="activos-form-fila">
          <div><label class="caja-label" for="pfDesembolso">Fecha de desembolso</label><input type="date" id="pfDesembolso" class="caja-input"></div>
          <div><label class="caja-label" for="pfCuotas">Cantidad de cuotas *</label><input type="number" id="pfCuotas" class="caja-input" min="1" max="600" step="1" inputmode="numeric"></div>
        </div>
        <div class="activos-form-fila">
          <div><label class="caja-label" for="pfPrimer">Primer vencimiento *</label><input type="date" id="pfPrimer" class="caja-input"></div>
          <div><label class="caja-label" for="pfCuotaFija">Cuota fija (Bs)</label><input type="number" id="pfCuotaFija" class="caja-input" min="0" step="any" inputmode="decimal" placeholder="Opcional"></div>
          <div><label class="caja-label" for="pfDia">Día de pago</label><input type="number" id="pfDia" class="caja-input" min="1" max="31" step="1" inputmode="numeric" placeholder="1 a 31"></div>
        </div>
        <p class="field-note">«Calcular plan» arma las cuotas con la tasa (cuota fija). Después puedes corregir cada cuota para que coincida con el plan del banco. Sin tasa, usa «Plan a mano».</p>
        <div class="aprob-botones">
          <button type="button" class="btn btn-ghost caja-btn-tactil" id="pfCalcular">🧮 Calcular plan</button>
          <button type="button" class="btn btn-ghost caja-btn-tactil" id="pfManual">✎ Plan a mano</button>
        </div>
        <p class="auth-error" id="pfError" role="alert" hidden></p>
        <div id="pfPlan"></div>
        <label class="caja-label" for="pfNotas">Notas</label>
        <textarea id="pfNotas" class="caja-input" rows="2" maxlength="1000"></textarea>
        <button type="submit" hidden></button>
      </form>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="pfGuardar">Guardar préstamo</button>`, { grande: true, sinCerrarFuera: true });
  let plan = [];          // [{ numero, vencimiento, capital, interes, otros }]
  let planDe = '';        // datos con los que se armó el plan (para avisar si cambiaron)
  let diaTocado = false;
  function error(id, t) { const e = $(id); if (!e) return; e.textContent = t || ''; e.hidden = !t; }
  const numeroDe = id => { const v = String($(id).value).trim().replace(',', '.'); return v === '' ? null : Number(v); };
  const firma = () => [numeroDe('pfMonto'), numeroDe('pfCuotas'), numeroDe('pfTasa'), $('pfPrimer').value, numeroDe('pfCuotaFija')].join('|');
  function abrirForm() {
    ['pfAcreedor', 'pfDescripcion', 'pfMonto', 'pfTasa', 'pfCuotas', 'pfPrimer', 'pfCuotaFija', 'pfDia', 'pfNotas'].forEach(id => { $(id).value = ''; });
    $('pfDesembolso').value = hoy();
    const equipos = window.kmActivos && window.kmActivos.lista ? window.kmActivos.lista().filter(a => a.estado === 'en_uso' || a.estado === 'fuera_de_uso') : [];
    $('pfEquipo').innerHTML = '<option value="">Ninguno</option>' + equipos.map(a => `<option value="${esc(a.id)}">${esc(a.nombre)}</option>`).join('');
    plan = []; planDe = ''; diaTocado = false;
    error('pfError', '');
    pintarPlan();
    vForm.abrir();
    $('pfAcreedor').focus();
  }
  $('prestamosNuevo').addEventListener('click', abrirForm);
  $('pfDia').addEventListener('input', () => { diaTocado = true; });
  $('pfPrimer').addEventListener('change', () => { if (!diaTocado && $('pfPrimer').value) $('pfDia').value = Number($('pfPrimer').value.slice(8, 10)); });
  ['pfMonto', 'pfCuotas', 'pfTasa', 'pfPrimer', 'pfCuotaFija'].forEach(id => $(id).addEventListener('input', () => { if (plan.length) pintarTotales(); }));
  function validarDatos() {
    const monto = numeroDe('pfMonto'), n = numeroDe('pfCuotas'), tasa = numeroDe('pfTasa'), cuota = numeroDe('pfCuotaFija'), primer = $('pfPrimer').value;
    if (monto === null || !Number.isFinite(monto) || monto <= 0) return ['pfMonto', 'Escribe el monto financiado: mayor que 0.'];
    if (n === null || !Number.isInteger(n) || n < 1 || n > 600) return ['pfCuotas', 'La cantidad de cuotas tiene que ser un número entero de 1 a 600.'];
    if (tasa !== null && (!Number.isFinite(tasa) || tasa < 0)) return ['pfTasa', 'La tasa anual no puede ser negativa.'];
    if (cuota !== null && (!Number.isFinite(cuota) || cuota <= 0)) return ['pfCuotaFija', 'La cuota fija tiene que ser mayor que 0 (o déjala vacía).'];
    if (!primer) return ['pfPrimer', 'Elige el primer vencimiento.'];
    const des = $('pfDesembolso').value;
    if (des && primer < des) return ['pfPrimer', 'El primer vencimiento no puede ser anterior al desembolso.'];
    return null;
  }
  let calculando = false;
  $('pfCalcular').addEventListener('click', async () => {
    if (calculando) return;
    const e = validarDatos();
    if (e) { error('pfError', e[1]); $(e[0]).focus(); return; }
    error('pfError', '');
    calculando = true;
    $('pfCalcular').disabled = true;
    try {
      const { data, error: err } = await sb().rpc('calcular_plan_prestamo', { p_monto: numeroDe('pfMonto'), p_n: numeroDe('pfCuotas'), p_tasa_anual: numeroDe('pfTasa'), p_primer_vencimiento: $('pfPrimer').value, p_cuota: numeroDe('pfCuotaFija') });
      if (err) throw err;
      plan = (data || []).map(f => ({ numero: Number(f.numero), vencimiento: String(f.vencimiento).slice(0, 10), capital: num(f.capital), interes: num(f.interes), otros: 0 }));
      planDe = firma();
      pintarPlan();
    } catch (err) {
      error('pfError', `No se pudo calcular: ${textoError(err)}`);
    } finally {
      calculando = false;
      $('pfCalcular').disabled = false;
    }
  });
  // plan a mano: el capital repartido en partes iguales (la última ajusta el redondeo), sin interés
  $('pfManual').addEventListener('click', () => {
    const e = validarDatos();
    if (e) { error('pfError', e[1]); $(e[0]).focus(); return; }
    error('pfError', '');
    const monto = numeroDe('pfMonto'), n = numeroDe('pfCuotas'), primer = $('pfPrimer').value;
    const parte = r2(monto / n);
    plan = Array.from({ length: n }, (_, i) => ({ numero: i + 1, vencimiento: D().sumarMeses(primer, i), capital: i === n - 1 ? r2(monto - parte * (n - 1)) : parte, interes: 0, otros: 0 }));
    planDe = firma();
    pintarPlan();
  });
  function pintarPlan() {
    const cont = $('pfPlan');
    if (!plan.length) { cont.innerHTML = ''; return; }
    cont.innerHTML = `<h4 class="activos-subtitulo">Plan de cuotas (puedes corregir cada una)</h4>
      <div class="prestamo-plan-cont"><table class="prestamo-plan prestamo-plan-editable"><thead><tr><th>N.°</th><th>Vencimiento</th><th class="num">Capital</th><th class="num">Interés</th><th class="num">Otros cargos</th><th class="num">Total</th></tr></thead>
        <tbody>${plan.map((c, i) => `<tr data-i="${i}">
          <td class="pp-num">${c.numero}</td>
          <td data-et="Vencimiento"><input type="date" class="caja-input" data-campo="vencimiento" value="${esc(c.vencimiento)}" aria-label="Vencimiento de la cuota ${c.numero}"></td>
          <td data-et="Capital"><input type="number" class="caja-input" data-campo="capital" min="0" step="any" inputmode="decimal" value="${dos(c.capital)}" aria-label="Capital de la cuota ${c.numero}"></td>
          <td data-et="Interés"><input type="number" class="caja-input" data-campo="interes" min="0" step="any" inputmode="decimal" value="${dos(c.interes)}" aria-label="Interés de la cuota ${c.numero}"></td>
          <td data-et="Otros cargos"><input type="number" class="caja-input" data-campo="otros" min="0" step="any" inputmode="decimal" value="${dos(c.otros)}" aria-label="Otros cargos de la cuota ${c.numero}"></td>
          <td class="num pp-total" data-et="Total">${money(totalCuota(c))}</td>
        </tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="2"><b>Totales</b></td><td class="num" data-et="Capital" id="ppCapital"></td><td class="num" data-et="Interés" id="ppInteres"></td><td class="num" data-et="Otros" id="ppOtros"></td><td class="num" data-et="Total" id="ppTotal"></td></tr></tfoot></table></div>
      <p class="prestamo-plan-aviso" id="ppAviso" role="status"></p>`;
    pintarTotales();
  }
  function pintarTotales() {
    if (!plan.length || !$('ppCapital')) return;
    const t = plan.reduce((s, c) => ({ capital: s.capital + c.capital, interes: s.interes + c.interes, otros: s.otros + c.otros }), { capital: 0, interes: 0, otros: 0 });
    $('ppCapital').innerHTML = `<b>${money(t.capital)}</b>`;
    $('ppInteres').innerHTML = `<b>${money(t.interes)}</b>`;
    $('ppOtros').innerHTML = `<b>${money(t.otros)}</b>`;
    $('ppTotal').innerHTML = `<b>${money(t.capital + t.interes + t.otros)}</b>`;
    const monto = numeroDe('pfMonto') || 0, dif = r2(t.capital - monto);
    const avisos = [];
    let mal = false;
    if (Math.abs(dif) > 1) { mal = true; avisos.push(`El capital suma ${money(t.capital)} y el monto financiado es ${money(monto)}: ${dif > 0 ? 'sobran' : 'faltan'} ${money(Math.abs(dif))}. Corrígelo antes de guardar (se acepta hasta Bs 1 de diferencia).`); }
    else if (Math.abs(dif) >= 0.01) avisos.push(`El capital difiere del monto en ${money(Math.abs(dif))} (dentro de la tolerancia de Bs 1).`);
    else avisos.push('✓ El capital suma el monto financiado.');
    if (plan.length !== numeroDe('pfCuotas')) avisos.push(`El plan tiene ${plan.length} cuota${plan.length === 1 ? '' : 's'}; se guardará así.`);
    if (planDe && planDe !== firma()) avisos.push('Cambiaste los datos del préstamo: vuelve a calcular el plan si quieres que se actualice.');
    const el = $('ppAviso');
    el.textContent = avisos.join(' ');
    el.className = 'prestamo-plan-aviso' + (mal ? ' mal' : '');
  }
  $('pfPlan').addEventListener('input', e => {
    const inp = e.target.closest('[data-campo]');
    if (!inp) return;
    const c = plan[Number(inp.closest('tr').dataset.i)];
    if (!c) return;
    const campo = inp.dataset.campo;
    if (campo === 'vencimiento') c.vencimiento = inp.value;
    else { const v = Number(String(inp.value).replace(',', '.')); c[campo] = Number.isFinite(v) ? v : 0; }
    inp.closest('tr').querySelector('.pp-total').textContent = money(totalCuota(c));
    pintarTotales();
  });
  let guardando = false;
  async function guardarForm() {
    if (guardando) return;
    const acreedor = $('pfAcreedor').value.trim();
    if (acreedor.length < 2) { error('pfError', 'Escribe el acreedor (banco, cooperativa o persona).'); $('pfAcreedor').focus(); return; }
    const e = validarDatos();
    if (e) { error('pfError', e[1]); $(e[0]).focus(); return; }
    const dia = numeroDe('pfDia');
    if (dia !== null && (!Number.isInteger(dia) || dia < 1 || dia > 31)) { error('pfError', 'El día de pago va de 1 a 31.'); $('pfDia').focus(); return; }
    if (!plan.length) { error('pfError', 'Arma el plan de cuotas con «Calcular plan» o «Plan a mano».'); $('pfCalcular').focus(); return; }
    const malo = plan.find(c => !c.vencimiento || c.capital < 0 || c.interes < 0 || c.otros < 0);
    if (malo) { error('pfError', `Revisa la cuota ${malo.numero}: necesita vencimiento y montos de 0 o más.`); return; }
    const datos = { acreedor, descripcion: $('pfDescripcion').value.trim() || null, activo_id: $('pfEquipo').value || null, monto: numeroDe('pfMonto'), tasa_anual: numeroDe('pfTasa'), fecha_desembolso: $('pfDesembolso').value || null, dia_pago: dia, notas: $('pfNotas').value.trim() || null };
    const cuotasPlan = plan.map(c => ({ numero: c.numero, vencimiento: c.vencimiento, capital: r2(c.capital), interes: r2(c.interes), otros: r2(c.otros) }));
    guardando = true;
    $('pfGuardar').disabled = true;
    error('pfError', '');
    try {
      const { data, error: err } = await sb().rpc('crear_prestamo', { p_datos: datos, p_cuotas: cuotasPlan });
      if (err) throw err;
      vForm.cerrar();
      aviso('Préstamo guardado');
      await cargar();
      if (data) abrirDetalle(String(data));
    } catch (err) {
      error('pfError', `No se pudo guardar: ${textoError(err)}`);
    } finally {
      guardando = false;
      $('pfGuardar').disabled = false;
    }
  }
  $('pfGuardar').addEventListener('click', guardarForm);
  $('prestamosForm').addEventListener('submit', e => { e.preventDefault(); guardarForm(); });

  // ---------------- detalle y acciones ----------------
  const vDetalle = window.kmVentanas.crear('prestamosModalDetalle', '💳 Préstamo', '<div id="prestamosDetalle"></div>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true, alCerrar: () => { accion = null; } });
  let detalleId = null;
  let accion = null; // { tipo: 'pagar' | 'deshacer', cuota } | { tipo: 'notas' | 'cancelar' | 'vigente' | 'papelera' }
  function abrirDetalle(id) {
    detalleId = id;
    accion = null;
    pintarDetalle();
    vDetalle.abrir();
  }
  const ETQ_CUOTA = { pagada: 'Pagada', vencida: 'Vencida', pendiente: 'Pendiente' };
  function pintarDetalle() {
    const p = prestamos.find(x => x.id === detalleId);
    const cont = $('prestamosDetalle');
    if (!p) { cont.innerHTML = '<p class="empty-state">Este préstamo ya no está en la lista.</p>'; return; }
    const d = datosDe(p);
    $('prestamosModalDetalleTitulo').textContent = `💳 ${p.acreedor}`;
    const fila = (t, v, clase) => `<div class="ci-fila ${clase || ''}"><span>${t}</span><b>${v}</b></div>`;
    const cancelado = p.estado === 'cancelado';
    cont.innerHTML = `
      <p><span class="activos-estado prestamo-${p.estado}">${ESTADOS[p.estado] || esc(p.estado)}</span>${d.vencidas.length ? ` <span class="activos-estado cuota-vencida">${d.vencidas.length} cuota${d.vencidas.length === 1 ? '' : 's'} vencida${d.vencidas.length === 1 ? '' : 's'}</span>` : ''}</p>
      <div class="cierre activos-cifras">
        ${p.descripcion ? fila('Descripción', esc(p.descripcion), 'largo') : ''}
        ${fila('Equipo vinculado', esc(nombreEquipo(p.activo_id) || '—'), 'largo')}
        ${fila('Monto financiado', money(p.monto))}
        ${fila('Tasa anual', p.tasa_anual === null || p.tasa_anual === undefined ? '—' : `${num(p.tasa_anual).toLocaleString('es-CO', { maximumFractionDigits: 4 })} %`)}
        ${fila('Desembolso', fecha(p.fecha_desembolso))}
        ${fila('Cuotas', `${d.pag.length} de ${d.cs.length} pagadas`)}
        ${p.dia_pago ? fila('Día de pago', String(p.dia_pago)) : ''}
        ${fila('Saldo de capital', money(d.saldo), 'fuerte')}
        ${fila('Capital pagado', money(d.capitalPagado))}
        ${fila('Intereses y cargos pagados', money(d.cargosPagados))}
        ${fila('Intereses y cargos por pagar', money(d.cargosPorPagar))}
        ${d.proxima && !cancelado ? fila('Próxima cuota', `${fecha(d.proxima.vencimiento)} · ${money(totalCuota(d.proxima))}`, 'largo') : ''}
        ${p.notas ? fila('Notas', esc(p.notas).replace(/\n/g, '<br>'), 'largo') : ''}
      </div>
      <h4 class="activos-subtitulo">Plan de cuotas</h4>
      <div class="prestamo-plan-cont"><table class="prestamo-plan"><thead><tr><th>N.°</th><th>Vencimiento</th><th class="num">Capital</th><th class="num">Interés</th><th class="num">Otros</th><th class="num">Total</th><th>Estado</th><th><span class="solo-lectores">Acción</span></th></tr></thead>
        <tbody>${d.cs.map(c => { const e = estadoCuota(c); return `<tr class="cuota-${e}" data-cuota="${esc(c.id)}">
          <td class="pp-num">${c.numero}</td>
          <td data-et="Vencimiento">${fecha(c.vencimiento)}</td>
          <td class="num" data-et="Capital">${money(c.capital)}</td>
          <td class="num" data-et="Interés">${money(c.interes)}</td>
          <td class="num" data-et="Otros">${money(c.otros)}</td>
          <td class="num" data-et="Total"><b>${money(totalCuota(c))}</b></td>
          <td data-et="Estado"><span class="activos-estado cuota-${e}">${ETQ_CUOTA[e]}</span>${c.estado === 'pagada' && c.pagada_fecha ? `<small class="activos-motivo">el ${fecha(c.pagada_fecha)}</small>` : ''}</td>
          <td class="pp-accion">${c.estado === 'pagada' ? `<button type="button" class="btn btn-ghost btn-sm" data-pr="deshacer" data-id="${esc(c.id)}">Deshacer pago</button>`
            : cancelado ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-pr="pagar" data-id="${esc(c.id)}">Marcar pagada</button>`}</td>
        </tr>`; }).join('')}</tbody></table></div>
      <div class="activos-subform" id="prestamosSubform">${subformHTML(p, d)}</div>
      <div class="activos-acciones">
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-pr="notas">✎ Notas</button>
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-pr="imprimir">🖨 Imprimir plan</button>
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-pr="csv">⬇ Exportar CSV</button>
        ${p.estado === 'vigente' ? '<button type="button" class="btn btn-ghost caja-btn-tactil" data-pr="cancelar">Cancelar préstamo</button>' : ''}
        ${cancelado ? '<button type="button" class="btn btn-ghost caja-btn-tactil" data-pr="vigente">↺ Volver a vigente</button>' : ''}
        <button type="button" class="btn btn-ghost caja-btn-tactil activos-peligro" data-pr="papelera">🗑 Enviar a la papelera</button>
      </div>
      <p class="field-note">Organización de tus cuentas; no es asesoría contable. Tu contador debe confirmar cómo registras los intereses.</p>`;
  }
  const botones = (no, si, clase) => `<div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-pr="cancelar-accion">${no}</button><button type="button" class="btn btn-primary caja-btn-tactil${clase ? ' ' + clase : ''}" data-pr="confirmar">${si}</button></div>`;
  function subformHTML(p, d) {
    if (!accion) return '';
    const c = accion.cuota ? d.cs.find(x => x.id === accion.cuota) : null;
    if (accion.tipo === 'pagar' && c) {
      const cargos = cargosCuota(c);
      return `<h4>Marcar pagada la cuota ${c.numero} de ${d.cs.length}</h4>
        <p>Vence el ${fecha(c.vencimiento)} · total ${money(totalCuota(c))} (capital ${money(c.capital)}${cargos ? ` + intereses y cargos ${money(cargos)}` : ''}).</p>
        <label class="caja-label" for="ppFecha">Fecha de pago</label><input type="date" id="ppFecha" class="caja-input" value="${hoy()}">
        <p class="aprob-confirmar">${cargos > 0 ? `Se registrará como gasto solo la parte de intereses y cargos: ${money(cargos)}; el capital no es gasto.` : `Esta cuota no tiene intereses ni cargos: no se registra ningún gasto (el capital, ${money(c.capital)}, no es gasto).`}</p>
        <p class="auth-error" id="ppError" role="alert" hidden></p>
        ${botones('Cancelar', 'Confirmar pago')}`;
    }
    if (accion.tipo === 'deshacer' && c) return `<p class="aprob-confirmar">¿Deshacer el pago de la cuota ${c.numero}? Vuelve a pendiente${cargosCuota(c) > 0 ? ` y se anula su gasto de ${money(cargosCuota(c))} en Finanzas` : ''}.</p>
        <p class="auth-error" id="ppError" role="alert" hidden></p>${botones('No', 'Sí, deshacer')}`;
    if (accion.tipo === 'notas') return `<h4>Notas del préstamo</h4>
        <label class="caja-label solo-lectores" for="ppNotas">Notas</label><textarea id="ppNotas" class="caja-input" rows="3" maxlength="1000">${esc(p.notas || '')}</textarea>
        <p class="auth-error" id="ppError" role="alert" hidden></p>${botones('Cancelar', 'Guardar notas')}`;
    if (accion.tipo === 'cancelar') return `<h4>Cancelar el préstamo</h4>
        <p>Úsalo si el préstamo se anuló o se pagó por fuera de este plan. Las cuotas pendientes dejan de contar en la deuda y en las alertas; las pagadas y sus gastos quedan como están.</p>
        <label class="caja-label" for="ppMotivo">Motivo *</label><input type="text" id="ppMotivo" class="caja-input" maxlength="300" placeholder="Ej.: lo pagamos por adelantado">
        <p class="auth-error" id="ppError" role="alert" hidden></p>${botones('No', 'Sí, cancelar el préstamo', 'activos-peligro-fondo')}`;
    if (accion.tipo === 'vigente') return `<p class="aprob-confirmar">¿Volver a poner vigente este préstamo? Sus cuotas pendientes vuelven a contar en la deuda y en las alertas.</p>
        <p class="auth-error" id="ppError" role="alert" hidden></p>${botones('No', 'Sí, volver a vigente')}`;
    if (accion.tipo === 'papelera') return `<p class="aprob-confirmar">¿Enviar el préstamo de «${esc(p.acreedor)}» a la papelera? Deja de verse y de contar; los gastos de las cuotas ya pagadas quedan en Finanzas. Puedes restaurarlo desde «🗑 Papelera».</p>
        <p class="auth-error" id="ppError" role="alert" hidden></p>${botones('No', 'Sí, a la papelera', 'activos-peligro-fondo')}`;
    return '';
  }
  function abrirAccion(a) {
    accion = a;
    const p = prestamos.find(x => x.id === detalleId);
    if (!p) return;
    $('prestamosSubform').innerHTML = subformHTML(p, datosDe(p));
    const c = $('prestamosSubform').querySelector('input, textarea, [data-pr="confirmar"]');
    if (c) c.focus();
    $('prestamosSubform').scrollIntoView({ block: 'nearest' });
  }
  let ocupado = false;
  async function hacer(fn, mensaje, despues) {
    if (ocupado) return;
    ocupado = true;
    vDetalle.el.querySelectorAll('[data-pr]').forEach(b => { b.disabled = true; });
    try {
      await fn();
      accion = null;
      aviso(mensaje);
      if (despues) despues();
      await cargar();
    } catch (err) {
      if ($('ppError')) error('ppError', `No se pudo: ${textoError(err)}`); else aviso(`No se pudo: ${textoError(err)}`);
    } finally {
      ocupado = false;
      vDetalle.el.querySelectorAll('[data-pr]').forEach(b => { b.disabled = false; });
    }
  }
  const rpc = async (fn, args) => { const { data, error: err } = await sb().rpc(fn, args); if (err) throw err; return data; };
  async function actualizar(id, campos) {
    const { data, error: err } = await sb().from('prestamos').update({ ...campos, updated_at: new Date().toISOString() }).eq('id', id).select();
    if (err) throw err;
    if (!data || !data.length) throw new Error('No tienes permiso para hacer esto');
  }
  vDetalle.el.addEventListener('click', e => {
    const b = e.target.closest('[data-pr]');
    if (!b) return;
    const p = prestamos.find(x => x.id === detalleId);
    if (!p) return;
    const t = b.dataset.pr;
    if (t === 'pagar' || t === 'deshacer') { abrirAccion({ tipo: t, cuota: b.dataset.id }); return; }
    if (['notas', 'cancelar', 'vigente', 'papelera'].includes(t)) { abrirAccion(accion && accion.tipo === t ? null : { tipo: t }); return; }
    if (t === 'cancelar-accion') { accion = null; $('prestamosSubform').innerHTML = ''; return; }
    if (t === 'imprimir') { imprimir(p); return; }
    if (t === 'csv') { exportarCSV(p); return; }
    if (t !== 'confirmar' || !accion) return;
    const c = accion.cuota ? cuotas.find(x => x.id === accion.cuota) : null;
    if (accion.tipo === 'pagar' && c) {
      const f = $('ppFecha').value;
      if (!f) { error('ppError', 'Elige la fecha de pago.'); return; }
      if (f > hoy()) { error('ppError', 'La fecha de pago no puede ser posterior a hoy.'); return; }
      hacer(() => rpc('pagar_cuota', { p_cuota: c.id, p_fecha: f }), cargosCuota(c) > 0 ? `Cuota ${c.numero} pagada; gasto de ${money(cargosCuota(c))} en Finanzas` : `Cuota ${c.numero} pagada`, refrescarGastos);
    } else if (accion.tipo === 'deshacer' && c) {
      hacer(() => rpc('deshacer_pago_cuota', { p_cuota: c.id }), `Pago de la cuota ${c.numero} deshecho`, refrescarGastos);
    } else if (accion.tipo === 'notas') {
      hacer(() => actualizar(p.id, { notas: $('ppNotas').value.trim() || null }), 'Notas guardadas');
    } else if (accion.tipo === 'cancelar') {
      const motivo = $('ppMotivo').value.trim();
      if (letras(motivo) < 3) { error('ppError', 'Escribe el motivo (mínimo 3 letras).'); $('ppMotivo').focus(); return; }
      hacer(() => actualizar(p.id, { estado: 'cancelado', notas: [p.notas, `Cancelado el ${fecha(hoy())}: ${motivo}`].filter(Boolean).join('\n') }), 'Préstamo cancelado');
    } else if (accion.tipo === 'vigente') {
      const quedan = cuotasDe(p.id).some(x => x.estado !== 'pagada');
      hacer(() => actualizar(p.id, { estado: quedan ? 'vigente' : 'pagado' }), quedan ? 'El préstamo volvió a vigente' : 'El préstamo quedó pagado (no tiene cuotas pendientes)');
    } else if (accion.tipo === 'papelera') {
      hacer(() => actualizar(p.id, { deleted_at: new Date().toISOString() }), 'Préstamo enviado a la papelera', () => vDetalle.cerrar());
    }
  });

  // ---------------- papelera ----------------
  const vPapelera = window.kmVentanas.crear('prestamosModalPapelera', '🗑 Papelera de préstamos', '<div id="prestamosPapeleraLista"></div>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true });
  function pintarPapelera() {
    const cont = $('prestamosPapeleraLista');
    cont.innerHTML = papelera.length ? papelera.map(p => `<article class="alerta-tarjeta" data-pap="${esc(p.id)}">
        <p><b>${esc(p.acreedor)}</b> · ${money(p.monto)} · ${cuotasDe(p.id).length} cuotas · ${ESTADOS[p.estado] || esc(p.estado)}</p>
        <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-pap-ac="restaurar">↺ Restaurar</button></div>
      </article>`).join('') : '<p class="empty-state">La papelera está vacía.</p>';
  }
  $('prestamosPapelera').addEventListener('click', () => { pintarPapelera(); vPapelera.abrir(); });
  vPapelera.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-pap-ac="restaurar"]');
    if (!b) return;
    b.disabled = true;
    try {
      await actualizar(b.closest('[data-pap]').dataset.pap, { deleted_at: null });
      aviso('Préstamo restaurado');
      await cargar();
    } catch (err) {
      aviso(`No se pudo restaurar: ${textoError(err)}`);
      b.disabled = false;
    }
  });

  // ---------------- imprimir y CSV (el plan de un préstamo) ----------------
  function imprimir(p) {
    if (!window.kmCaja || !window.kmCaja.imprimirHoja) { aviso('No se pudo abrir la impresión.'); return; }
    const d = datosDe(p);
    const negocio = window.kmCaja.nombreNegocio ? window.kmCaja.nombreNegocio() : '';
    const t = d.cs.reduce((s, c) => ({ capital: s.capital + num(c.capital), interes: s.interes + num(c.interes), otros: s.otros + num(c.otros) }), { capital: 0, interes: 0, otros: 0 });
    const cuerpo = `<div class="cierre" style="max-width:none;font-size:9.5pt">
        <div class="ci-cab">${esc(negocio)}<br><span>PLAN DE CUOTAS · ${esc(p.acreedor)} · al ${fecha(hoy())}</span></div>
        <p>${p.descripcion ? `${esc(p.descripcion)} · ` : ''}Monto ${money(p.monto)}${p.tasa_anual !== null && p.tasa_anual !== undefined ? ` · Tasa anual ${esc(num(p.tasa_anual))} %` : ''} · Desembolso ${fecha(p.fecha_desembolso)}${p.activo_id ? ` · Equipo: ${esc(nombreEquipo(p.activo_id))}` : ''} · Estado: ${ESTADOS[p.estado] || esc(p.estado)}</p>
        <table class="ci-tabla"><thead><tr><th>N.°</th><th>Vencimiento</th><th class="n">Capital</th><th class="n">Interés</th><th class="n">Otros</th><th class="n">Total</th><th>Estado</th></tr></thead>
          <tbody>${d.cs.map(c => `<tr><td>${c.numero}</td><td>${fecha(c.vencimiento)}</td><td class="n">${money(c.capital)}</td><td class="n">${money(c.interes)}</td><td class="n">${money(c.otros)}</td><td class="n">${money(totalCuota(c))}</td><td>${ETQ_CUOTA[estadoCuota(c)]}${c.pagada_fecha ? ` ${fecha(c.pagada_fecha)}` : ''}</td></tr>`).join('')}
            <tr><td colspan="2"><b>Total (${d.cs.length})</b></td><td class="n"><b>${money(t.capital)}</b></td><td class="n"><b>${money(t.interes)}</b></td><td class="n"><b>${money(t.otros)}</b></td><td class="n"><b>${money(t.capital + t.interes + t.otros)}</b></td><td></td></tr></tbody></table>
        <p>Saldo de capital: <b>${money(d.saldo)}</b> · Intereses y cargos pagados: ${money(d.cargosPagados)} · por pagar: ${money(d.cargosPorPagar)}</p>
        <p class="ci-nada">Organización de tus cuentas; no es asesoría contable. Tu contador debe confirmar cómo registras los intereses.</p>
      </div>`;
    window.kmCaja.imprimirHoja(`Plan de cuotas ${p.acreedor}`, cuerpo, 'a4');
  }
  function exportarCSV(p) {
    const d = datosDe(p);
    const c = v => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const filas = [['Acreedor', 'N.° de cuota', 'Vencimiento', 'Capital', 'Interés', 'Otros cargos', 'Total', 'Estado', 'Fecha de pago']]
      .concat(d.cs.map(x => [p.acreedor, x.numero, fecha(x.vencimiento), dos(num(x.capital)), dos(num(x.interes)), dos(num(x.otros)), dos(totalCuota(x)), ETQ_CUOTA[estadoCuota(x)], x.pagada_fecha ? fecha(x.pagada_fecha) : '']));
    const csv = '﻿' + filas.map(f => f.map(c).join(',')).join('\r\n');
    const nombre = `plan-prestamo-${String(p.acreedor).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'prestamo'}-${hoy()}.csv`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    enlace.click();
    URL.revokeObjectURL(url);
    aviso(`Descargando ${nombre}`);
  }

  // ---------------- alertas para la campana (con lo ya leído) ----------------
  // por préstamo vigente: cuotas vencidas y las que vencen en los próximos 5 días
  function cuotasPorVencer() {
    if (!esAdmin()) return [];
    const h = hoy(), limite = sumarDias(h, 5);
    return prestamos.filter(p => p.estado === 'vigente').map(p => {
      const cs = cuotasDe(p.id).filter(c => c.estado !== 'pagada' && c.vencimiento <= limite);
      if (!cs.length) return null;
      const vencidas = cs.filter(c => c.vencimiento < h), proximas = cs.filter(c => c.vencimiento >= h);
      return { id: p.id, acreedor: p.acreedor, vencidas: vencidas.map(c => ({ numero: c.numero, vencimiento: c.vencimiento, total: totalCuota(c) })), proximas: proximas.map(c => ({ numero: c.numero, vencimiento: c.vencimiento, total: totalCuota(c) })), monto: cs.reduce((s, c) => s + totalCuota(c), 0) };
    }).filter(Boolean).sort((a, b) => b.vencidas.length - a.vencidas.length || String((a.vencidas[0] || a.proximas[0]).vencimiento).localeCompare(String((b.vencidas[0] || b.proximas[0]).vencimiento)));
  }

  // ---------------- cuándo se lee ----------------
  // al entrar el administrador (para la campana) y al abrir la sub-sección; nunca para otros roles
  const boton = document.querySelector('#subtabsFinanzas [data-subview="prestamos"]');
  if (boton) boton.addEventListener('click', () => { if (esAdmin()) { pintar(); cargar(); } });
  document.addEventListener('km:rol', () => {
    prestamos = []; papelera = []; cuotas = []; cargado = false; errorCarga = '';
    [vForm, vDetalle, vPapelera].forEach(v => { v.el.hidden = true; });
    pintar();
    avisarCambios();
    if (esAdmin()) cargar();
  });
  document.addEventListener('km:activos-cambiaron', () => { if (cargado) pintar(); });

  window.kmPrestamos = {
    cargar,
    cuotasPorVencer,
    // detalle de un activo: sus préstamos (no cancelados), de solo lectura
    deActivo: id => (esAdmin() ? prestamos.filter(p => p.activo_id === id && p.estado !== 'cancelado').map(p => { const d = datosDe(p); return { id: p.id, acreedor: p.acreedor, estado: p.estado, estadoTexto: ESTADOS[p.estado] || p.estado, saldo: d.saldo, proxima: d.proxima ? { vencimiento: d.proxima.vencimiento, total: totalCuota(d.proxima) } : null }; }) : []),
    abrir: id => {
      const tabF = document.querySelector('.tab-btn[data-view="finanzas"]');
      if (tabF && !tabF.classList.contains('active')) tabF.click();
      if (boton && !boton.classList.contains('active')) boton.click();
      const ir = () => { if (prestamos.some(p => p.id === id)) abrirDetalle(id); };
      if (cargado) ir(); else cargar().then(ir);
    },
  };
  pintar();
})();
