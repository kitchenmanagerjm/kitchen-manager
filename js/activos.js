// =========================================================
//  ACTIVOS FIJOS CON DEPRECIACIÓN (pestaña "Activos", solo administrador; tabla activos)
//  - window.kmDepreciacion: cálculo PURO (sin pantalla ni base), reutilizable. Línea recta mensual
//    con fechas locales de La Paz (las fechas son "AAAA-MM-DD"; nunca se pasan por UTC):
//      base = precio − valor residual · cuota = base / (vida útil en años × 12)
//      meses depreciados = meses COMPLETOS desde la compra hasta la fecha de corte (un mes se cumple
//        el mismo día del mes siguiente o, si ese mes es más corto, su último día), con tope en la
//        vida útil. Corte = hoy; si el activo está dado de baja o vendido, su fecha de baja.
//      acumulada = cuota × meses · valor en libros = precio − acumulada (nunca menos que el residual)
//      vendido: resultado = precio de venta − valor en libros a la fecha de baja (+ ganancia, − pérdida)
//      tabla por año calendario, y depreciación de un mes dado (para Finanzas más adelante; no se
//      usa todavía).
//    Se calcula con precisión completa; se redondea solo al mostrar.
//    Un activo FUERA DE USO sigue depreciándose (solo la baja y la venta lo detienen).
//  - Pantalla: resumen (activos vigentes: en uso y fuera de uso), lista con filtros/orden
//    (tarjetas en pantallas angostas), agregar/editar, detalle con tabla por año y acciones (fuera
//    de uso, volver a uso, baja, venta, reactivar, papelera; las que cambian el estado piden un
//    motivo, que queda en motivo_estado), papelera (restaurar, eliminar definitivo), imprimir A4 y
//    exportar CSV.
//  - Mantenimiento por activo (tabla activos_mantenimientos): historial, registrar (RPC
//    registrar_mantenimiento: si tiene costo, la base crea el gasto "Mantenimiento") y anular
//    (RPC anular_mantenimiento: anula también su gasto). "Costo total de tenerlo" = precio de compra
//    + mantenimientos no anulados. El próximo mantenimiento (7 días o vencido) va a la campana 🔔.
//  - El préstamo de un equipo (js/prestamos.js) se muestra en su detalle, de solo lectura.
//  Todo se lee una vez al entrar el administrador (para la campana) y al abrir la pestaña.
// =========================================================
(function () {
  'use strict';

  // =================== cálculo puro ===================
  const partes = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || '')); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; };
  const dosDig = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${dosDig(m)}-${dosDig(d)}`;
  const ultimoDia = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // días del mes m (1-12)
  // hoy en La Paz, "AAAA-MM-DD"
  function hoyLaPaz() {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const v = t => p.find(x => x.type === t).value;
    return `${v('year')}-${v('month')}-${v('day')}`;
  }
  // meses completos entre dos fechas (0 si la segunda es anterior)
  function mesesCompletos(desde, hasta) {
    const a = partes(desde), b = partes(hasta);
    if (!a || !b) return 0;
    let n = (b.y - a.y) * 12 + (b.m - a.m);
    if (b.d < a.d && b.d !== ultimoDia(b.y, b.m)) n -= 1; // todavía no se cumplió (salvo fin de un mes más corto)
    return Math.max(0, n);
  }
  // fecha en que se cumplen n meses desde f (día ajustado al último del mes si hace falta)
  function sumarMeses(f, n) {
    const a = partes(f);
    if (!a) return null;
    const total = a.y * 12 + (a.m - 1) + n;
    const y = Math.floor(total / 12), m = (total % 12) + 1;
    return iso(y, m, Math.min(a.d, ultimoDia(y, m)));
  }
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const conBaja = a => (a.estado === 'dado_de_baja' || a.estado === 'vendido') && partes(a.fecha_baja);
  // meses depreciados a una fecha (con el tope de la vida útil y, si hay baja, hasta la baja)
  function mesesA(a, fecha) {
    const total = Math.round(num(a.vida_util_anios) * 12);
    let corte = fecha;
    if (conBaja(a) && a.fecha_baja < corte) corte = a.fecha_baja;
    if (!partes(a.fecha_compra) || corte < a.fecha_compra) return 0;
    return Math.min(total, mesesCompletos(a.fecha_compra, corte));
  }
  function calcular(a, fechaCorte) {
    const precio = num(a.precio), residual = Math.min(num(a.valor_residual), precio);
    const totalMeses = Math.max(0, Math.round(num(a.vida_util_anios) * 12));
    const base = Math.max(0, precio - residual);
    const cuota = totalMeses > 0 ? base / totalMeses : 0;
    let corte = fechaCorte || hoyLaPaz();
    if (conBaja(a)) corte = !fechaCorte || a.fecha_baja < fechaCorte ? a.fecha_baja : fechaCorte;
    const meses = mesesA(a, corte);
    const acumulada = cuota * meses;
    const valorLibros = Math.max(residual, precio - acumulada);
    const totalmente = totalMeses > 0 && meses >= totalMeses;
    const fin = partes(a.fecha_compra) ? sumarMeses(a.fecha_compra, totalMeses) : null;
    const vendido = a.estado === 'vendido' && a.precio_venta !== null && a.precio_venta !== undefined && a.precio_venta !== '';
    const resultadoVenta = vendido ? num(a.precio_venta) - valorLibros : null;
    // tabla por año calendario: desde el año de compra hasta el fin de la vida útil (o la baja)
    const tabla = [];
    const c = partes(a.fecha_compra);
    if (c && totalMeses > 0) {
      const finTabla = conBaja(a) && a.fecha_baja < fin ? a.fecha_baja : fin;
      const ultimoAnio = partes(finTabla).y;
      let previos = 0;
      for (let y = c.y; y <= ultimoAnio; y++) {
        const hasta = y === ultimoAnio ? finTabla : iso(y, 12, 31);
        const m = mesesA(a, hasta);
        tabla.push({ anio: y, meses: m - previos, depreciacion: cuota * (m - previos), acumulada: cuota * m, valorLibros: Math.max(residual, precio - cuota * m) });
        previos = m;
      }
    }
    return {
      precio, residual, base, cuota, totalMeses, corte, meses, acumulada, valorLibros, totalmente, fin,
      porcentaje: base > 0 ? (acumulada / base) * 100 : (totalMeses > 0 ? 100 : 0),
      sigueDepreciando: (a.estado === 'en_uso' || a.estado === 'fuera_de_uso') && !totalmente && totalMeses > 0,
      resultadoVenta, tabla,
    };
  }
  // depreciación de un mes (año, mes 1-12) para una lista de activos: lo que se depreció en ese mes
  function depreciacionDelMes(activos, anio, mes) {
    const fin = iso(anio, mes, ultimoDia(anio, mes));
    const finPrevio = mes === 1 ? iso(anio - 1, 12, 31) : iso(anio, mes - 1, ultimoDia(anio, mes - 1));
    return (activos || []).filter(a => !a.deleted_at).reduce((s, a) => {
      const r = calcular(a, fin);
      return s + r.cuota * (mesesA(a, fin) - mesesA(a, finPrevio));
    }, 0);
  }
  window.kmDepreciacion = { calcular, depreciacionDelMes, mesesCompletos, sumarMeses, hoyLaPaz };

  // =================== pantalla ===================
  const vista = document.getElementById('view-activos');
  if (!vista) return;
  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.kmRoles && window.kmRoles.puede('activos'));
  const $ = id => document.getElementById(id);
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const fecha = f => { const p = partes(f); return p ? `${dosDig(p.d)}/${dosDig(p.m)}/${p.y}` : '—'; };
  const pct = n => `${Math.round(n)} %`;
  const CATEGORIAS = [
    ['Maquinaria y equipos de cocina', 8], ['Muebles y enseres', 10], ['Equipos de computación', 4], ['Vehículos', 5],
    ['Instalaciones', 8], ['Edificaciones', 40], ['Herramientas', 4], ['Otros', 5],
  ];
  const vidaSugerida = cat => (CATEGORIAS.find(c => c[0] === cat) || [null, 5])[1];
  const ESTADOS = { en_uso: 'En uso', totalmente: 'Totalmente depreciado', fuera_de_uso: 'Fuera de uso', dado_de_baja: 'Dado de baja', vendido: 'Vendido' };
  const estadoDe = (a, r) => (a.estado === 'en_uso' ? (r.totalmente ? 'totalmente' : 'en_uso') : a.estado);
  const vigente = a => a.estado === 'en_uso' || a.estado === 'fuera_de_uso'; // suman en los totales y se deprecian
  const desdeDe = a => a.estado_desde || a.fecha_baja || null; // fecha del estado actual
  const letras = t => (String(t || '').match(/\p{L}/gu) || []).length;
  const textoError = err => {
    const t = String((err && err.message) || err || '');
    if (/activos_motivo_chk/i.test(t)) return 'Escribe el motivo (mínimo 3 letras).';
    if (/activos_estado_desde_chk/i.test(t)) return 'La fecha no puede ser anterior a la compra.';
    if (/activos_mantenimientos_descripcion_check/i.test(t)) return 'Escribe qué se hizo (mínimo 3 letras).';
    if (/activos_mantenimientos_check/i.test(t)) return 'El próximo mantenimiento no puede ser anterior a la fecha del mantenimiento.';
    if (/activos_mantenimientos_costo_check/i.test(t)) return 'El costo no puede ser negativo.';
    if (/check constraint|violates check/i.test(t)) return 'Revisa los datos: el precio no puede ser negativo, el valor residual no puede ser mayor que el precio y la vida útil tiene que ser mayor que 0 y de hasta 100 años.';
    if (/not-null|null value/i.test(t)) return 'Falta completar un dato obligatorio.';
    return window.kmTextoError ? window.kmTextoError(err) : t;
  };
  const toastEl = $('toast');
  let toastTimer = null;
  function aviso(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3400); }

  let activos = [];   // sin los de la papelera
  let papelera = [];
  let mantenimientos = []; // no anulados (deleted_at null), de todos los activos
  let errorMant = '';
  let cargado = false, errorCarga = '';
  let filtro = { estado: '', categoria: '', texto: '' };
  let orden = { col: 'nombre', dir: 1 };

  vista.innerHTML = `
    <div class="view-toolbar activos-toolbar">
      <h2 class="caja-titulo">🏷 Activos</h2>
      <button type="button" class="btn btn-primary" id="activosAgregar">+ Agregar activo</button>
      <button type="button" class="btn btn-ghost empuja-derecha" id="activosImprimir">🖨 Imprimir</button>
      <button type="button" class="btn btn-ghost" id="activosCSV">⬇ Exportar CSV</button>
      <button type="button" class="btn btn-ghost" id="activosPapelera">🗑 Papelera</button>
      <button type="button" class="btn btn-ghost" id="activosRecargar">↻ Actualizar</button>
    </div>
    <div class="activos-resumen" id="activosResumen"></div>
    <div class="activos-filtros">
      <label>Estado <select id="activosFiltroEstado"><option value="">Todos</option>${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>Categoría <select id="activosFiltroCategoria"><option value="">Todas</option>${CATEGORIAS.map(c => `<option>${esc(c[0])}</option>`).join('')}</select></label>
      <label class="activos-buscar">Buscar <input type="search" id="activosBuscar" placeholder="Nombre del activo" autocomplete="off"></label>
    </div>
    <div id="activosLista"></div>
    <p class="field-note">Valores calculados por línea recta. Las vidas útiles son sugeridas: confírmalas con tu contador.</p>
    <p class="field-note">Un activo fuera de uso sigue depreciándose hasta darlo de baja; confírmalo con tu contador.</p>`;

  // ---------------- datos ----------------
  let cargando = null;
  function cargar() {
    if (!esAdmin() || !sb()) return Promise.resolve();
    if (cargando) return cargando;
    cargando = (async () => {
      errorCarga = '';
      const [ra, rm] = await Promise.all([
        sb().from('activos').select('*').order('nombre').then(r => r, e => ({ error: e })),
        sb().from('activos_mantenimientos').select('*').is('deleted_at', null).order('fecha', { ascending: false }).then(r => r, e => ({ error: e })),
      ]);
      if (!esAdmin()) return; // cambió la sesión mientras se leía
      try {
        if (ra.error) throw ra.error;
        const filas = ra.data || [];
        activos = filas.filter(a => !a.deleted_at);
        papelera = filas.filter(a => a.deleted_at);
        cargado = true;
      } catch (err) {
        console.warn('Activos: no se pudo cargar', err);
        errorCarga = textoError(err);
      }
      if (rm.error) { console.warn('Activos: no se pudo leer el mantenimiento', rm.error); errorMant = textoError(rm.error); }
      else { mantenimientos = rm.data || []; errorMant = ''; }
    })().finally(() => { cargando = null; });
    return cargando.then(() => {
      pintar();
      if (vDetalle.abierta() && detalleId) pintarDetalle();
      if (vPapelera.abierta()) pintarPapelera();
      avisarCambios();
    });
  }
  // la campana y Préstamos (equipo vinculado) usan estos datos ya leídos
  function avisarCambios() {
    if (window.kmAprobaciones && window.kmAprobaciones.calcularAlertas) window.kmAprobaciones.calcularAlertas();
    document.dispatchEvent(new CustomEvent('km:activos-cambiaron'));
  }
  async function guardar(id, campos) {
    const q = id ? sb().from('activos').update(campos).eq('id', id).select() : sb().from('activos').insert({ id: (crypto.randomUUID ? crypto.randomUUID() : undefined), ...campos }).select();
    const { data, error } = await q;
    if (error) throw error;
    if (!data || !data.length) throw new Error('No tienes permiso para hacer esto');
    await cargar();
    return data[0];
  }

  // fecha y motivo del estado (fuera de uso, baja o venta), debajo de la etiqueta
  const textoMotivo = a => (a.estado === 'en_uso' ? '' : [desdeDe(a) ? `desde el ${fecha(desdeDe(a))}` : '', a.motivo_estado || ''].filter(Boolean).join(': '));
  const motivoCorto = a => { const t = textoMotivo(a); return t ? `<small class="activos-motivo">${esc(t)}</small>` : ''; };

  // ---------------- resumen, filtros y lista ----------------
  function filas() {
    const t = filtro.texto.trim().toLowerCase();
    const lista = activos.map(a => ({ a, r: calcular(a) })).filter(({ a, r }) =>
      (!filtro.estado || estadoDe(a, r) === filtro.estado) && (!filtro.categoria || a.categoria === filtro.categoria) && (!t || String(a.nombre || '').toLowerCase().includes(t)));
    const valor = {
      nombre: x => String(x.a.nombre || '').toLowerCase(), categoria: x => String(x.a.categoria || '').toLowerCase(), compra: x => x.a.fecha_compra || '',
      precio: x => x.r.precio, vida: x => num(x.a.vida_util_anios), libros: x => x.r.valorLibros, porcentaje: x => x.r.porcentaje, estado: x => ESTADOS[estadoDe(x.a, x.r)],
    }[orden.col] || (x => x.a.nombre);
    return lista.sort((x, y) => { const a = valor(x), b = valor(y); return (a < b ? -1 : a > b ? 1 : 0) * orden.dir; });
  }
  function pintar() {
    if (!esAdmin()) { vista.querySelector('#activosLista').innerHTML = ''; return; }
    // resumen: activos vigentes (en uso y fuera de uso: los dos siguen depreciándose)
    const vigentes = activos.filter(vigente).map(a => ({ a, r: calcular(a) }));
    const nFuera = vigentes.filter(x => x.a.estado === 'fuera_de_uso').length;
    const suma = f => vigentes.reduce((s, x) => s + f(x), 0);
    $('activosResumen').innerHTML = [
      ['Activos en uso', String(vigentes.length - nFuera)],
      ...(nFuera ? [['Fuera de uso', String(nFuera), 'Suman en los totales y siguen depreciándose']] : []),
      ['Valor de compra', money(suma(x => x.r.precio))],
      ['Depreciación acumulada', money(suma(x => x.r.acumulada))],
      ['Valor en libros', money(suma(x => x.r.valorLibros))],
      ['Depreciación mensual', money(suma(x => (x.r.sigueDepreciando ? x.r.cuota : 0)))],
    ].map(([t, v, nota]) => `<div class="activos-tarjeta${nota ? ' activos-tarjeta-fuera' : ''}"><span>${t}</span><b>${v}</b>${nota ? `<small>${nota}</small>` : ''}</div>`).join('');
    const cont = $('activosLista');
    if (errorCarga) { cont.innerHTML = `<p class="empty-state">No se pudieron leer los activos: ${esc(errorCarga)}</p>`; return; }
    if (!cargado) { cont.innerHTML = '<p class="empty-state">Cargando…</p>'; return; }
    const lista = filas();
    if (!lista.length) { cont.innerHTML = `<p class="empty-state">${activos.length ? 'Ningún activo coincide con los filtros.' : 'Todavía no hay activos. Agrega el primero con «+ Agregar activo».'}</p>`; return; }
    const th = (col, texto, clase) => `<th class="${clase || ''}"><button type="button" class="activos-orden" data-orden="${col}" aria-sort="${orden.col === col ? (orden.dir > 0 ? 'ascending' : 'descending') : 'none'}">${texto}${orden.col === col ? (orden.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`;
    const tot = lista.reduce((s, x) => ({ precio: s.precio + x.r.precio, libros: s.libros + x.r.valorLibros }), { precio: 0, libros: 0 });
    cont.innerHTML = `<table class="activos-tabla"><thead><tr>${th('nombre', 'Nombre')}${th('categoria', 'Categoría')}${th('compra', 'Compra')}${th('precio', 'Precio', 'num')}${th('vida', 'Vida útil', 'num')}${th('libros', 'Valor en libros', 'num')}${th('porcentaje', '% depreciado')}${th('estado', 'Estado')}</tr></thead><tbody>
      ${lista.map(({ a, r }) => { const e = estadoDe(a, r); return `<tr class="activos-fila" data-activo="${esc(a.id)}" tabindex="0" aria-label="Ver ${esc(a.nombre)}">
        <td class="ac-nombre"><b>${esc(a.nombre)}</b></td>
        <td class="ac-categoria">${esc(a.categoria || '—')}</td>
        <td class="ac-compra" data-et="Compra">${fecha(a.fecha_compra)}</td>
        <td class="num ac-precio" data-et="Precio">${money(r.precio)}</td>
        <td class="num ac-vida" data-et="Vida útil">${esc(num(a.vida_util_anios))} años</td>
        <td class="num ac-libros" data-et="En libros">${money(r.valorLibros)}</td>
        <td class="ac-pct"><span class="activos-barra" aria-hidden="true"><span style="width:${Math.min(100, r.porcentaje).toFixed(1)}%"></span></span> ${pct(r.porcentaje)}</td>
        <td class="ac-estado"><span class="activos-estado ${e}">${ESTADOS[e]}</span>${motivoCorto(a)}</td>
      </tr>`; }).join('')}
    </tbody><tfoot><tr><td colspan="3"><b>Total (${lista.length})</b></td><td class="num ac-precio" data-et="Precio"><b>${money(tot.precio)}</b></td><td class="ac-vida"></td><td class="num ac-libros" data-et="En libros"><b>${money(tot.libros)}</b></td><td colspan="2"></td></tr></tfoot></table>`;
  }
  $('activosFiltroEstado').addEventListener('change', e => { filtro.estado = e.target.value; pintar(); });
  $('activosFiltroCategoria').addEventListener('change', e => { filtro.categoria = e.target.value; pintar(); });
  $('activosBuscar').addEventListener('input', e => { filtro.texto = e.target.value; pintar(); });
  vista.addEventListener('click', e => {
    const o = e.target.closest('[data-orden]');
    if (o) { orden = { col: o.dataset.orden, dir: orden.col === o.dataset.orden ? -orden.dir : 1 }; pintar(); return; }
    const f = e.target.closest('tr[data-activo]');
    if (f) abrirDetalle(f.dataset.activo);
  });
  vista.addEventListener('keydown', e => {
    const f = e.target.matches && e.target.matches('tr[data-activo]') ? e.target : null;
    if (f && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrirDetalle(f.dataset.activo); }
  });
  $('activosRecargar').addEventListener('click', cargar);

  // ---------------- agregar / editar ----------------
  const vForm = window.kmVentanas.crear('activosModalForm', '🏷 Agregar activo', `
      <form id="activosForm" class="activos-form" novalidate autocomplete="off">
        <label class="caja-label" for="afNombre">Nombre *</label>
        <input type="text" id="afNombre" class="caja-input" maxlength="120">
        <label class="caja-label" for="afCategoria">Categoría *</label>
        <select id="afCategoria" class="caja-input">${CATEGORIAS.map(c => `<option>${esc(c[0])}</option>`).join('')}</select>
        <div class="activos-form-fila">
          <div><label class="caja-label" for="afCompra">Fecha de compra *</label><input type="date" id="afCompra" class="caja-input"></div>
          <div><label class="caja-label" for="afPrecio">Precio (Bs) *</label><input type="number" id="afPrecio" class="caja-input" min="0" step="any" inputmode="decimal"></div>
        </div>
        <div class="activos-form-fila">
          <div><label class="caja-label" for="afResidual">Valor residual (Bs)</label><input type="number" id="afResidual" class="caja-input" min="0" step="any" inputmode="decimal"></div>
          <div><label class="caja-label" for="afVida">Vida útil (años) *</label><input type="number" id="afVida" class="caja-input" min="0" max="100" step="any" inputmode="decimal">
            <p class="field-note" id="afVidaNota">Sugerido. Confírmalo con tu contador.</p></div>
        </div>
        <div class="activos-form-fila">
          <div><label class="caja-label" for="afUbicacion">Ubicación</label><input type="text" id="afUbicacion" class="caja-input" maxlength="120"></div>
          <div><label class="caja-label" for="afProveedor">Proveedor</label><input type="text" id="afProveedor" class="caja-input" maxlength="120"></div>
        </div>
        <label class="caja-label" for="afComprobante">Comprobante (n.° de factura o recibo)</label>
        <input type="text" id="afComprobante" class="caja-input" maxlength="80">
        <label class="caja-label" for="afDescripcion">Descripción</label>
        <textarea id="afDescripcion" class="caja-input" rows="2" maxlength="500"></textarea>
        <label class="caja-label" for="afNotas">Notas</label>
        <textarea id="afNotas" class="caja-input" rows="2" maxlength="1000"></textarea>
        <p class="auth-error" id="afError" role="alert" hidden></p>
        <button type="submit" hidden></button>
      </form>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="afGuardar">Guardar</button>`, { grande: true, sinCerrarFuera: true });
  let editandoId = null, vidaTocada = false;
  function error(id, t) { const e = $(id); e.textContent = t || ''; e.hidden = !t; }
  function abrirForm(a) {
    editandoId = a ? a.id : null;
    vidaTocada = !!a;
    $('activosModalFormTitulo').textContent = a ? '✎ Editar activo' : '🏷 Agregar activo';
    $('afNombre').value = a ? a.nombre || '' : '';
    $('afCategoria').value = a ? a.categoria || 'Otros' : CATEGORIAS[0][0];
    $('afCompra').value = a ? a.fecha_compra || '' : hoyLaPaz();
    $('afPrecio').value = a ? a.precio : '';
    $('afResidual').value = a ? (a.valor_residual ?? 0) : '0';
    $('afVida').value = a ? a.vida_util_anios : vidaSugerida($('afCategoria').value);
    ['afUbicacion', 'afProveedor', 'afComprobante', 'afDescripcion', 'afNotas'].forEach(id => { $(id).value = a ? (a[{ afUbicacion: 'ubicacion', afProveedor: 'proveedor', afComprobante: 'comprobante', afDescripcion: 'descripcion', afNotas: 'notas' }[id]] || '') : ''; });
    error('afError', '');
    vForm.abrir();
    $('afNombre').focus();
  }
  // la vida útil se completa sola con la sugerida de la categoría (si no se cambió a mano)
  $('afCategoria').addEventListener('change', () => { if (!vidaTocada) $('afVida').value = vidaSugerida($('afCategoria').value); });
  $('afVida').addEventListener('input', () => { vidaTocada = true; });
  const numeroDe = id => { const v = String($(id).value).trim().replace(',', '.'); return v === '' ? null : Number(v); };
  function validar() {
    const nombre = $('afNombre').value.trim(), precio = numeroDe('afPrecio'), residual = numeroDe('afResidual') ?? 0, vida = numeroDe('afVida'), compra = $('afCompra').value;
    if (!nombre) return ['afNombre', 'Escribe el nombre del activo.'];
    if (!compra) return ['afCompra', 'Elige la fecha de compra.'];
    if (compra > hoyLaPaz()) return ['afCompra', 'La fecha de compra no puede ser posterior a hoy.'];
    if (precio === null || !Number.isFinite(precio) || precio < 0) return ['afPrecio', 'Escribe el precio: 0 o más.'];
    if (!Number.isFinite(residual) || residual < 0) return ['afResidual', 'El valor residual no puede ser negativo.'];
    if (residual > precio) return ['afResidual', 'El valor residual no puede ser mayor que el precio.'];
    if (vida === null || !Number.isFinite(vida) || vida <= 0) return ['afVida', 'La vida útil tiene que ser mayor que 0 años.'];
    if (vida > 100) return ['afVida', 'La vida útil puede ser de hasta 100 años.'];
    return null;
  }
  let guardando = false;
  async function guardarForm() {
    if (guardando) return;
    const e = validar();
    if (e) { error('afError', e[1]); $(e[0]).focus(); return; }
    const t = id => $(id).value.trim() || null;
    const campos = {
      nombre: $('afNombre').value.trim(), categoria: $('afCategoria').value, fecha_compra: $('afCompra').value,
      precio: numeroDe('afPrecio'), valor_residual: numeroDe('afResidual') ?? 0, vida_util_anios: numeroDe('afVida'),
      ubicacion: t('afUbicacion'), proveedor: t('afProveedor'), comprobante: t('afComprobante'), descripcion: t('afDescripcion'), notas: t('afNotas'),
    };
    if (!editandoId) campos.estado = 'en_uso';
    guardando = true;
    $('afGuardar').disabled = true;
    try {
      const fila = await guardar(editandoId, campos);
      vForm.cerrar();
      aviso(editandoId ? 'Activo actualizado' : 'Activo agregado');
      if (editandoId && vDetalle.abierta()) { detalleId = fila.id; pintarDetalle(); }
    } catch (err) {
      error('afError', `No se pudo guardar: ${textoError(err)}`);
    } finally {
      guardando = false;
      $('afGuardar').disabled = false;
    }
  }
  $('afGuardar').addEventListener('click', guardarForm);
  $('activosForm').addEventListener('submit', e => { e.preventDefault(); guardarForm(); });
  $('activosAgregar').addEventListener('click', () => abrirForm(null));

  // ---------------- detalle y acciones ----------------
  const vDetalle = window.kmVentanas.crear('activosModalDetalle', '🏷 Activo', '<div id="activosDetalle"></div>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true, alCerrar: () => { accion = null; anulandoMant = null; } });
  let detalleId = null;
  let accion = null; // sub-formulario abierto: 'mant' | 'fuera' | 'volver' | 'baja' | 'venta' | 'reactivar' | 'papelera'
  function abrirDetalle(id) {
    detalleId = id;
    accion = null;
    anulandoMant = null;
    pintarDetalle();
    vDetalle.abrir();
  }
  function pintarDetalle() {
    const a = activos.find(x => x.id === detalleId);
    const cont = $('activosDetalle');
    if (!a) { cont.innerHTML = '<p class="empty-state">Este activo ya no está en la lista.</p>'; return; }
    const r = calcular(a);
    const e = estadoDe(a, r);
    $('activosModalDetalleTitulo').textContent = `🏷 ${a.nombre}`;
    const fila = (t, v, clase) => `<div class="ci-fila ${clase || ''}"><span>${t}</span><b>${v}</b></div>`;
    const textos = [['Categoría', a.categoria], ['Ubicación', a.ubicacion], ['Proveedor', a.proveedor], ['Comprobante', a.comprobante], ['Descripción', a.descripcion], ['Notas', a.notas]].filter(x => x[1]);
    const enUso = a.estado === 'en_uso', fuera = a.estado === 'fuera_de_uso';
    const mants = mantenimientosDe(a.id);
    const costoMant = mants.reduce((s, m) => s + num(m.costo), 0);
    const prestamos = window.kmPrestamos && window.kmPrestamos.deActivo ? window.kmPrestamos.deActivo(a.id) : [];
    cont.innerHTML = `
      <p class="activos-estado-linea"><span class="activos-estado ${e}">${ESTADOS[e]}</span>${desdeDe(a) && !enUso ? ` desde el ${fecha(desdeDe(a))}` : ''}</p>
      ${!enUso && a.motivo_estado ? `<p class="activos-motivo-detalle"><b>Motivo:</b> ${esc(a.motivo_estado)}</p>` : ''}
      ${fuera ? '<p class="field-note">Fuera de uso: sigue sumando en los totales y depreciándose hasta darlo de baja.</p>' : ''}
      <div class="cierre activos-cifras">
        ${fila('Fecha de compra', fecha(a.fecha_compra))}
        ${fila('Precio', money(r.precio))}
        ${fila('Valor residual', money(r.residual))}
        ${fila('Vida útil', `${esc(num(a.vida_util_anios))} años (${r.totalMeses} meses)`)}
        ${fila('Cuota mensual', money(r.cuota))}
        ${fila('Meses depreciados', `${r.meses} de ${r.totalMeses}`)}
        ${fila(`Depreciación acumulada al ${fecha(r.corte)}`, money(r.acumulada))}
        ${fila(`Valor en libros al ${fecha(r.corte)}`, money(r.valorLibros), 'fuerte')}
        ${fila('Termina de depreciarse', fecha(r.fin))}
        ${a.estado === 'vendido' ? fila('Precio de venta', money(a.precio_venta)) + fila('Resultado de la venta', `${r.resultadoVenta >= 0 ? 'Ganancia' : 'Pérdida'} de ${money(Math.abs(r.resultadoVenta))}`, 'fuerte ' + (r.resultadoVenta >= 0 ? 'ganancia' : 'perdida')) : ''}
        ${textos.map(x => fila(x[0], esc(x[1]), 'largo')).join('')}
      </div>
      <h4 class="activos-subtitulo">Depreciación por año</h4>
      <table class="activos-anual"><thead><tr><th>Año</th><th class="num">Depreciación del año</th><th class="num">Acumulada al cierre</th><th class="num">Valor en libros</th></tr></thead>
        <tbody>${r.tabla.map(t => `<tr><td>${t.anio}</td><td class="num">${money(t.depreciacion)}</td><td class="num">${money(t.acumulada)}</td><td class="num">${money(t.valorLibros)}</td></tr>`).join('')}</tbody></table>
      <h4 class="activos-subtitulo">Mantenimiento</h4>
      <div class="cierre activos-cifras">
        ${fila('Mantenimientos registrados', `${mants.length} · ${money(costoMant)}`, 'largo')}
        ${fila('Costo total de tenerlo', money(r.precio + costoMant), 'fuerte')}
      </div>
      <p class="field-note">Costo total de tenerlo = precio de compra + mantenimientos. El mantenimiento con costo ya figura como gasto en Finanzas › Gastos (categoría Mantenimiento): no lo cargues otra vez.</p>
      ${errorMant ? `<p class="empty-state">No se pudo leer el mantenimiento: ${esc(errorMant)}</p>` : mants.length ? `<div class="activos-mant-lista">${mants.map(m => mantHTML(m)).join('')}</div>` : '<p class="empty-state">Todavía no hay mantenimientos registrados.</p>'}
      ${prestamos.length ? `<h4 class="activos-subtitulo">Préstamo asociado</h4>${prestamos.map(p => `<div class="cierre activos-cifras activos-prestamo">
          ${fila('Acreedor', esc(p.acreedor), 'largo')}
          ${fila('Estado', esc(p.estadoTexto))}
          ${fila('Saldo de capital', money(p.saldo))}
          ${fila('Próxima cuota', p.proxima ? `${fecha(p.proxima.vencimiento)} · ${money(p.proxima.total)}` : '—', 'largo')}
        </div>`).join('')}<p class="field-note">Solo lectura: se administra en Finanzas › Préstamos y cuotas.</p>` : ''}
      <div class="activos-acciones">
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="editar">✎ Editar</button>
        ${enUso || fuera ? '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="mant">🔧 Registrar mantenimiento</button>' : ''}
        ${enUso ? '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="fuera">Marcar fuera de uso</button>' : ''}
        ${fuera ? '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="volver">↺ Volver a uso</button>' : ''}
        ${enUso || fuera ? '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="baja">Dar de baja</button><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="venta">Registrar venta</button>'
          : '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="reactivar">↺ Reactivar</button>'}
        <button type="button" class="btn btn-ghost caja-btn-tactil activos-peligro" data-ac="papelera">🗑 Enviar a la papelera</button>
      </div>
      <div class="activos-subform" id="activosSubform">${subformHTML(a, r)}</div>`;
  }
  // mantenimientos no anulados de un activo, del más reciente al más antiguo
  function mantenimientosDe(id) {
    return mantenimientos.filter(m => m.activo_id === id && !m.deleted_at)
      .sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)) || String(y.created_at || '').localeCompare(String(x.created_at || '')));
  }
  let anulandoMant = null; // id con la confirmación de "Anular" abierta
  function mantHTML(m) {
    return `<article class="alerta-tarjeta activos-mant" data-mant="${esc(m.id)}">
        <p><b>${fecha(m.fecha)}</b> · ${esc(m.descripcion)}</p>
        <dl class="aprob-datos">
          <div><dt>Costo</dt><dd>${money(m.costo)}</dd></div>
          <div><dt>Proveedor</dt><dd>${esc(m.proveedor || '—')}</dd></div>
          <div class="ancho"><dt>Próximo mantenimiento</dt><dd>${m.proximo_mantenimiento ? fecha(m.proximo_mantenimiento) : '—'}</dd></div>
        </dl>
        ${anulandoMant === m.id
          ? `<p class="aprob-confirmar">¿Anular este mantenimiento?${num(m.costo) > 0 ? ` También se anula su gasto de ${money(m.costo)} en Finanzas.` : ''}</p>
             <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="mant-no">No</button><button type="button" class="btn btn-primary caja-btn-tactil activos-peligro-fondo" data-ac="mant-si" data-id="${esc(m.id)}">Sí, anular</button></div>`
          : `<div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil activos-peligro" data-ac="mant-anular" data-id="${esc(m.id)}">Anular</button></div>`}
      </article>`;
  }
  const campoMotivo = (id, ej) => `<label class="caja-label" for="${id}">Motivo *</label><input type="text" id="${id}" class="caja-input" maxlength="200" placeholder="${ej}">`;
  function subformHTML(a, r) {
    if (accion === 'mant') return `
      <h4>Registrar mantenimiento</h4>
      <div class="activos-form-fila">
        <div><label class="caja-label" for="amFecha">Fecha *</label><input type="date" id="amFecha" class="caja-input" value="${hoyLaPaz()}"></div>
        <div><label class="caja-label" for="amCosto">Costo (Bs)</label><input type="number" id="amCosto" class="caja-input" min="0" step="any" inputmode="decimal" placeholder="0"></div>
      </div>
      <label class="caja-label" for="amDescripcion">Qué se hizo *</label><input type="text" id="amDescripcion" class="caja-input" maxlength="300" placeholder="Ej.: cambio de resistencia y limpieza">
      <div class="activos-form-fila">
        <div><label class="caja-label" for="amProveedor">Proveedor</label><input type="text" id="amProveedor" class="caja-input" maxlength="120"></div>
        <div><label class="caja-label" for="amProximo">Próximo mantenimiento</label><input type="date" id="amProximo" class="caja-input"></div>
      </div>
      <p class="field-note">Si tiene costo, se registra solo como gasto en Finanzas › Gastos (categoría Mantenimiento).</p>
      <p class="auth-error" id="amError" role="alert" hidden></p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" data-ac="confirmar-mant">Guardar mantenimiento</button></div>`;
    if (accion === 'fuera') return `
      <h4>Marcar fuera de uso</h4>
      <label class="caja-label" for="afuFecha">Desde *</label><input type="date" id="afuFecha" class="caja-input" value="${hoyLaPaz()}">
      ${campoMotivo('afuMotivo', 'Ej.: en reparación, guardado en el depósito')}
      <p class="field-note">Sigue sumando en los totales y depreciándose hasta darlo de baja.</p>
      <p class="auth-error" id="afuError" role="alert" hidden></p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" data-ac="confirmar-fuera">Confirmar</button></div>`;
    if (accion === 'volver') return `
      <p class="aprob-confirmar">¿Volver a usar «${esc(a.nombre)}»? Pasa a «En uso» y se borran la fecha y el motivo de «Fuera de uso».</p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">No</button><button type="button" class="btn btn-primary caja-btn-tactil" data-ac="confirmar-volver">Sí, volver a uso</button></div>`;
    if (accion === 'baja') return `
      <h4>Dar de baja</h4>
      <label class="caja-label" for="abFecha">Fecha de baja</label><input type="date" id="abFecha" class="caja-input" value="${hoyLaPaz()}">
      ${campoMotivo('abMotivo', 'Ej.: se dañó y no tiene arreglo')}
      <p class="field-note">Deja de depreciarse en esa fecha y ya no suma en los totales.</p>
      <p class="auth-error" id="abError" role="alert" hidden></p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" data-ac="confirmar-baja">Confirmar baja</button></div>`;
    if (accion === 'venta') return `
      <h4>Registrar venta</h4>
      <div class="activos-form-fila">
        <div><label class="caja-label" for="avFecha">Fecha de venta</label><input type="date" id="avFecha" class="caja-input" value="${hoyLaPaz()}"></div>
        <div><label class="caja-label" for="avPrecio">Precio de venta (Bs)</label><input type="number" id="avPrecio" class="caja-input" min="0" step="any" inputmode="decimal"></div>
      </div>
      ${campoMotivo('avMotivo', 'Ej.: lo reemplazamos por uno nuevo')}
      <p class="activos-resultado" id="avResultado" role="status"></p>
      <p class="auth-error" id="avError" role="alert" hidden></p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" data-ac="confirmar-venta">Confirmar venta</button></div>`;
    if (accion === 'reactivar') return `
      <p class="aprob-confirmar">¿Reactivar «${esc(a.nombre)}»? Vuelve a «En uso», se borran la fecha de baja, el motivo${a.estado === 'vendido' ? ' y el precio de venta' : ''} y vuelve a sumar en los totales.</p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">No</button><button type="button" class="btn btn-primary caja-btn-tactil" data-ac="confirmar-reactivar">Sí, reactivar</button></div>`;
    if (accion === 'papelera') return `
      <p class="aprob-confirmar">¿Enviar «${esc(a.nombre)}» a la papelera? Deja de verse y de sumar; puedes restaurarlo desde «🗑 Papelera».</p>
      <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-ac="cancelar">No</button><button type="button" class="btn btn-primary caja-btn-tactil activos-peligro-fondo" data-ac="confirmar-papelera">Sí, a la papelera</button></div>`;
    return '';
  }
  // vista previa del resultado de la venta (precio de venta − valor en libros a la fecha de venta)
  function previaVenta() {
    const a = activos.find(x => x.id === detalleId);
    const el = $('avResultado');
    if (!a || !el) return null;
    const f = $('avFecha').value, p = numeroDe('avPrecio');
    if (!f || p === null || !Number.isFinite(p) || p < 0) { el.textContent = 'Escribe la fecha y el precio de venta para ver el resultado.'; el.className = 'activos-resultado'; return null; }
    const r = calcular({ ...a, estado: 'vendido', fecha_baja: f, precio_venta: p }, f);
    el.textContent = `Valor en libros al ${fecha(f)}: ${money(r.valorLibros)} · ${r.resultadoVenta >= 0 ? 'Ganancia' : 'Pérdida'} de ${money(Math.abs(r.resultadoVenta))}`;
    el.className = 'activos-resultado ' + (r.resultadoVenta >= 0 ? 'ganancia' : 'perdida');
    return r;
  }
  let ocupado = false;
  async function cambiar(id, campos, mensaje, errId) {
    if (ocupado) return;
    ocupado = true;
    vDetalle.el.querySelectorAll('[data-ac]').forEach(b => { b.disabled = true; });
    try {
      await guardar(id, campos);
      accion = null;
      aviso(mensaje);
      if (campos.deleted_at) vDetalle.cerrar(); else pintarDetalle();
    } catch (err) {
      if (errId && $(errId)) error(errId, `No se pudo guardar: ${textoError(err)}`); else aviso(`No se pudo guardar: ${textoError(err)}`);
    } finally {
      ocupado = false;
      vDetalle.el.querySelectorAll('[data-ac]').forEach(b => { b.disabled = false; });
    }
  }
  // la base crea o anula el gasto: Finanzas › Gastos se vuelve a leer
  const refrescarGastos = () => { if (window.kmApp && window.kmApp.sincronizarGastos) window.kmApp.sincronizarGastos().catch(() => {}); };
  const bloquear = si => vDetalle.el.querySelectorAll('[data-ac]').forEach(b => { b.disabled = si; });
  async function guardarMantenimiento(a) {
    if (ocupado) return;
    const f = $('amFecha').value, desc = $('amDescripcion').value.trim(), costo = numeroDe('amCosto') ?? 0, prov = $('amProveedor').value.trim(), prox = $('amProximo').value;
    if (!f) { error('amError', 'Elige la fecha del mantenimiento.'); $('amFecha').focus(); return; }
    if (f > hoyLaPaz()) { error('amError', 'La fecha no puede ser posterior a hoy.'); $('amFecha').focus(); return; }
    if (desc.length < 3 || letras(desc) < 3) { error('amError', 'Escribe qué se hizo (mínimo 3 letras).'); $('amDescripcion').focus(); return; }
    if (!Number.isFinite(costo) || costo < 0) { error('amError', 'El costo no puede ser negativo.'); $('amCosto').focus(); return; }
    if (prox && prox < f) { error('amError', 'El próximo mantenimiento no puede ser anterior a la fecha del mantenimiento.'); $('amProximo').focus(); return; }
    ocupado = true;
    bloquear(true);
    try {
      const { error: err } = await sb().rpc('registrar_mantenimiento', { p_activo: a.id, p_fecha: f, p_descripcion: desc, p_costo: costo, p_proveedor: prov || null, p_proximo: prox || null });
      if (err) throw err;
      accion = null;
      aviso(costo > 0 ? `Mantenimiento registrado; gasto de ${money(costo)} en Finanzas` : 'Mantenimiento registrado');
      refrescarGastos();
      await cargar();
    } catch (err) {
      if ($('amError')) error('amError', `No se pudo guardar: ${textoError(err)}`); else aviso(`No se pudo guardar: ${textoError(err)}`);
    } finally {
      ocupado = false;
      bloquear(false);
    }
  }
  async function anularMantenimiento(id) {
    if (ocupado) return;
    ocupado = true;
    bloquear(true);
    try {
      const { error: err } = await sb().rpc('anular_mantenimiento', { p_id: id });
      if (err) throw err;
      anulandoMant = null;
      aviso('Mantenimiento anulado (y su gasto)');
      refrescarGastos();
      await cargar();
    } catch (err) {
      aviso(`No se pudo anular: ${textoError(err)}`);
    } finally {
      ocupado = false;
      bloquear(false);
    }
  }
  vDetalle.el.addEventListener('input', e => { if (e.target.id === 'avPrecio' || e.target.id === 'avFecha') previaVenta(); });
  vDetalle.el.addEventListener('click', e => {
    const b = e.target.closest('[data-ac]');
    if (!b) return;
    const a = activos.find(x => x.id === detalleId);
    if (!a) return;
    const ac = b.dataset.ac;
    if (ac === 'editar') { abrirForm(a); return; }
    if (['mant', 'fuera', 'volver', 'baja', 'venta', 'reactivar', 'papelera'].includes(ac)) { accion = accion === ac ? null : ac; $('activosSubform').innerHTML = subformHTML(a, calcular(a)); if (accion === 'venta') previaVenta(); const c = $('activosSubform').querySelector('input, button'); if (c) c.focus(); $('activosSubform').scrollIntoView({ block: 'nearest' }); return; }
    if (ac === 'cancelar') { accion = null; $('activosSubform').innerHTML = ''; return; }
    if (ac === 'mant-anular' || ac === 'mant-no') { anulandoMant = ac === 'mant-anular' ? b.dataset.id : null; pintarDetalle(); const s = anulandoMant && vDetalle.el.querySelector('[data-ac="mant-si"]'); if (s) { s.focus(); s.scrollIntoView({ block: 'nearest' }); } return; }
    if (ac === 'mant-si') { anularMantenimiento(b.dataset.id); return; }
    // historial en las notas: el motivo del estado se borra al volver a uso, la nota queda
    const conNota = t => [a.notas, t].filter(Boolean).join('\n');
    const fechaValida = (f, errId, que) => { if (!f || f < a.fecha_compra || f > hoyLaPaz()) { error(errId, `${que} tiene que estar entre la compra y hoy.`); return false; } return true; };
    const motivoValido = (m, errId) => { if (letras(m) < 3) { error(errId, 'Escribe el motivo (mínimo 3 letras).'); $(errId.replace('Error', 'Motivo')).focus(); return false; } return true; };
    if (ac === 'confirmar-mant') {
      guardarMantenimiento(a);
    } else if (ac === 'confirmar-fuera') {
      const f = $('afuFecha').value, motivo = $('afuMotivo').value.trim();
      if (!fechaValida(f, 'afuError', 'La fecha') || !motivoValido(motivo, 'afuError')) return;
      cambiar(a.id, { estado: 'fuera_de_uso', estado_desde: f, motivo_estado: motivo, fecha_baja: null, precio_venta: null, notas: conNota(`Fuera de uso ${fecha(f)}: ${motivo}`) }, 'Activo marcado fuera de uso', 'afuError');
    } else if (ac === 'confirmar-volver') {
      cambiar(a.id, { estado: 'en_uso', estado_desde: null, motivo_estado: null, fecha_baja: null, precio_venta: null }, 'El activo volvió a uso');
    } else if (ac === 'confirmar-baja') {
      const f = $('abFecha').value, motivo = $('abMotivo').value.trim();
      if (!fechaValida(f, 'abError', 'La fecha de baja') || !motivoValido(motivo, 'abError')) return;
      cambiar(a.id, { estado: 'dado_de_baja', fecha_baja: f, estado_desde: f, motivo_estado: motivo, precio_venta: null, notas: conNota(`Baja ${fecha(f)}: ${motivo}`) }, 'Activo dado de baja', 'abError');
    } else if (ac === 'confirmar-venta') {
      const f = $('avFecha').value, p = numeroDe('avPrecio'), motivo = $('avMotivo').value.trim();
      if (!fechaValida(f, 'avError', 'La fecha de venta')) return;
      if (p === null || !Number.isFinite(p) || p < 0) { error('avError', 'Escribe el precio de venta: 0 o más.'); return; }
      if (!motivoValido(motivo, 'avError')) return;
      cambiar(a.id, { estado: 'vendido', fecha_baja: f, estado_desde: f, precio_venta: p, motivo_estado: motivo, notas: conNota(`Venta ${fecha(f)} por ${money(p)}: ${motivo}`) }, 'Venta registrada', 'avError');
    } else if (ac === 'confirmar-reactivar') {
      cambiar(a.id, { estado: 'en_uso', fecha_baja: null, precio_venta: null, estado_desde: null, motivo_estado: null }, 'Activo reactivado');
    } else if (ac === 'confirmar-papelera') {
      cambiar(a.id, { deleted_at: new Date().toISOString() }, 'Activo enviado a la papelera');
    }
  });

  // ---------------- papelera ----------------
  const vPapelera = window.kmVentanas.crear('activosModalPapelera', '🗑 Papelera de activos', '<div id="activosPapeleraLista"></div>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true, alCerrar: () => { borrando = null; } });
  let borrando = null; // id con la confirmación de "Eliminar definitivo" abierta
  function pintarPapelera() {
    const cont = $('activosPapeleraLista');
    if (!papelera.length) { cont.innerHTML = '<p class="empty-state">La papelera está vacía.</p>'; return; }
    cont.innerHTML = papelera.map(a => `<article class="alerta-tarjeta" data-pap="${esc(a.id)}">
        <p><b>${esc(a.nombre)}</b> · ${esc(a.categoria || '')} · ${money(a.precio)} · compra ${fecha(a.fecha_compra)}</p>
        ${borrando === a.id ? `<p class="aprob-confirmar">Eliminar definitivo borra «${esc(a.nombre)}» para siempre: no se puede deshacer. Escribe ELIMINAR para confirmar.</p>
          <input type="text" class="caja-input" id="apConfirmar" autocomplete="off" aria-label="Escribe ELIMINAR">
          <p class="auth-error" id="apError" role="alert" hidden></p>
          <div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-pap-ac="no">Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil activos-peligro-fondo" data-pap-ac="si">Eliminar definitivo</button></div>`
        : `<div class="aprob-botones"><button type="button" class="btn btn-ghost caja-btn-tactil" data-pap-ac="restaurar">↺ Restaurar</button><button type="button" class="btn btn-ghost caja-btn-tactil activos-peligro" data-pap-ac="eliminar">Eliminar definitivo…</button></div>`}
      </article>`).join('');
  }
  $('activosPapelera').addEventListener('click', () => { borrando = null; pintarPapelera(); vPapelera.abrir(); });
  vPapelera.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-pap-ac]');
    if (!b) return;
    const id = b.closest('[data-pap]').dataset.pap;
    const ac = b.dataset.papAc;
    if (ac === 'eliminar') { borrando = id; pintarPapelera(); $('apConfirmar').focus(); return; }
    if (ac === 'no') { borrando = null; pintarPapelera(); return; }
    try {
      if (ac === 'restaurar') { await guardar(id, { deleted_at: null }); aviso('Activo restaurado'); }
      else if (ac === 'si') {
        if ($('apConfirmar').value.trim().toUpperCase() !== 'ELIMINAR') { error('apError', 'Escribe ELIMINAR para confirmar.'); return; }
        const { error: err } = await sb().from('activos').delete().eq('id', id);
        if (err) throw err;
        borrando = null;
        await cargar();
        aviso('Activo eliminado definitivamente');
      }
    } catch (err) {
      aviso(`No se pudo: ${textoError(err)}`);
    }
    pintarPapelera();
  });

  // ---------------- imprimir y CSV (lo que se ve con los filtros) ----------------
  function imprimir() {
    if (!window.kmCaja || !window.kmCaja.imprimirHoja) { aviso('No se pudo abrir la impresión.'); return; }
    const lista = filas();
    const corte = hoyLaPaz();
    const tot = lista.reduce((s, x) => ({ precio: s.precio + x.r.precio, acum: s.acum + x.r.acumulada, libros: s.libros + x.r.valorLibros }), { precio: 0, acum: 0, libros: 0 });
    const negocio = window.kmCaja.nombreNegocio ? window.kmCaja.nombreNegocio() : '';
    const cuerpo = `<div class="cierre" style="max-width:none;font-size:9pt">
        <div class="ci-cab">${esc(negocio)}<br><span>ACTIVOS FIJOS · Fecha de corte ${fecha(corte)}</span></div>
        <table class="ci-tabla"><thead><tr><th>Nombre</th><th>Categoría</th><th>Compra</th><th class="n">Precio</th><th class="n">Vida</th><th class="n">Acumulada</th><th class="n">En libros</th><th class="n">%</th><th>Estado</th></tr></thead>
          <tbody>${lista.map(({ a, r }) => `<tr><td>${esc(a.nombre)}</td><td>${esc(a.categoria || '')}</td><td>${fecha(a.fecha_compra)}</td><td class="n">${money(r.precio)}</td><td class="n">${esc(num(a.vida_util_anios))} a</td><td class="n">${money(r.acumulada)}</td><td class="n">${money(r.valorLibros)}</td><td class="n">${pct(r.porcentaje)}</td><td>${ESTADOS[estadoDe(a, r)]}${textoMotivo(a) ? `<br><small>${esc(textoMotivo(a))}</small>` : ''}</td></tr>`).join('')}
            <tr><td colspan="3"><b>Total (${lista.length})</b></td><td class="n"><b>${money(tot.precio)}</b></td><td></td><td class="n"><b>${money(tot.acum)}</b></td><td class="n"><b>${money(tot.libros)}</b></td><td colspan="2"></td></tr></tbody></table>
        <p class="ci-nada">Valores calculados por línea recta; las vidas útiles son sugeridas, confírmalas con tu contador. Un activo fuera de uso sigue depreciándose hasta darlo de baja. No es un documento tributario.</p>
      </div>`;
    window.kmCaja.imprimirHoja(`Activos fijos ${fecha(corte)}`, cuerpo, 'a4');
  }
  function exportarCSV() {
    const lista = filas();
    const c = v => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const r2 = n => (Math.round(n * 100) / 100).toFixed(2);
    const filasCSV = [['Nombre', 'Categoría', 'Fecha de compra', 'Precio', 'Valor residual', 'Vida útil (años)', 'Cuota mensual', 'Meses depreciados', 'Depreciación acumulada', 'Valor en libros', '% depreciado', 'Estado', 'Fecha de baja', 'Precio de venta', 'Ubicación', 'Proveedor', 'Comprobante', 'Estado desde', 'Motivo del estado', 'Mantenimientos (Bs)', 'Costo total de tenerlo']]
      .concat(lista.map(({ a, r }) => { const cm = mantenimientosDe(a.id).reduce((s, m) => s + num(m.costo), 0); return [a.nombre, a.categoria, fecha(a.fecha_compra), r2(r.precio), r2(r.residual), num(a.vida_util_anios), r2(r.cuota), r.meses, r2(r.acumulada), r2(r.valorLibros), r2(r.porcentaje), ESTADOS[estadoDe(a, r)], a.fecha_baja ? fecha(a.fecha_baja) : '', a.precio_venta ?? '', a.ubicacion || '', a.proveedor || '', a.comprobante || '', a.estado !== 'en_uso' && desdeDe(a) ? fecha(desdeDe(a)) : '', a.estado !== 'en_uso' ? a.motivo_estado || '' : '', r2(cm), r2(r.precio + cm)]; }));
    const csv = '﻿' + filasCSV.map(f => f.map(c).join(',')).join('\r\n');
    const nombre = `activos-${hoyLaPaz()}.csv`.replace(/[^A-Za-z0-9.-]/g, '-');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    enlace.click();
    URL.revokeObjectURL(url);
    aviso(`Descargando ${nombre} (${lista.length} activo${lista.length === 1 ? '' : 's'})`);
  }
  $('activosImprimir').addEventListener('click', imprimir);
  $('activosCSV').addEventListener('click', exportarCSV);

  // ---------------- arranque ----------------
  // se lee una vez al entrar el administrador (campana y Préstamos) y cada vez que abre la
  // pestaña; nunca para otros roles
  const tab = document.querySelector('.tab-btn[data-view="activos"]');
  if (tab) tab.addEventListener('click', () => { if (esAdmin()) { pintar(); cargar(); } });
  document.addEventListener('km:rol', () => {
    activos = []; papelera = []; mantenimientos = []; cargado = false; errorCarga = ''; errorMant = '';
    [vForm, vDetalle, vPapelera].forEach(v => { v.el.hidden = true; });
    pintar();
    avisarCambios();
    if (esAdmin()) cargar();
  });
  // el detalle muestra el préstamo del equipo: se redibuja cuando cambian los préstamos
  document.addEventListener('km:prestamos-cambiaron', () => { if (vDetalle.abierta() && detalleId && accion === null) pintarDetalle(); });

  // mantenimiento próximo (dentro de 7 días) o vencido, de activos vigentes: el próximo de su
  // ÚLTIMO mantenimiento (uno más nuevo sin fecha de próximo lo reemplaza)
  function mantenimientosPorVencer() {
    if (!esAdmin()) return [];
    const hoy = hoyLaPaz(), limite = (() => { const p = partes(hoy); const d = new Date(Date.UTC(p.y, p.m - 1, p.d + 7)); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); })();
    return activos.filter(vigente).map(a => {
      const ultimo = mantenimientosDe(a.id)[0];
      const prox = ultimo && ultimo.proximo_mantenimiento;
      return prox && prox <= limite ? { id: a.id, nombre: a.nombre, fecha: prox, vencido: prox < hoy, hoy: prox === hoy } : null;
    }).filter(Boolean).sort((x, y) => x.fecha.localeCompare(y.fecha));
  }

  window.kmActivos = {
    cargar,
    // para el respaldo de Data (Exportar): los activos tal como están en la base (solo administrador)
    paraRespaldo: () => (esAdmin() ? activos.concat(papelera).map(a => ({ ...a })) : []),
    // Préstamos: lista de equipos para vincular y nombre de uno (vivos, sin la papelera)
    lista: () => (esAdmin() ? activos.map(a => ({ id: a.id, nombre: a.nombre, estado: a.estado })).sort((x, y) => String(x.nombre).localeCompare(String(y.nombre))) : []),
    nombre: id => { const a = activos.concat(papelera).find(x => x.id === id); return a ? a.nombre : ''; },
    mantenimientosPorVencer,
    abrir: id => {
      const ir = () => { if (activos.some(a => a.id === id)) abrirDetalle(id); };
      if (tab && !vista.classList.contains('active')) tab.click();
      if (cargado) ir(); else cargar().then(ir);
    },
  };
  pintar();
})();
