// =========================================================
//  COCINA HOY: producción del día y stock por lotes (SIN costos; todos los roles con sesión)
//  Tablas produccion_config (metas y duraciones), stock_lotes y stock_movimientos. Nadie escribe
//  directo en los lotes: todo pasa por las funciones de la base (registrar_lote, sacar_de_lote,
//  ajustar_lote, pasar_a_congelado, descongelar_lote), que validan y dejan el movimiento. Tras
//  cada acción se vuelven a leer los lotes: la base manda, la app no calcula cantidades sola.
//  Sub-pestañas: Hoy (meta y lo que falta), Stock (lotes por lugar, por vencimiento), Historial,
//  Metas y Mermas (solo administrador; permiso "stockAdmin" de js/roles.js; la base igual lo exige).
//  Mermas: lo que se pierde y cuánto cuesta (función resumen_mermas, solo administrador): el costo
//  es el de hoy (precios actuales de los insumos); nunca se pide para cajero ni cocina.
//  Stock automático (negocio_config.stock_auto_descuento): la BASE descuenta los lotes al entregar un
//  pedido y los devuelve si se anula o deja de estar entregado; la app no hace nada al vender. Acá:
//  el interruptor en Configuración › Cocina hoy (configurar_stock_auto, solo administrador), la línea
//  informativa en Hoy y Stock (todos los roles), las etiquetas del historial y el aviso "Vendido sin
//  stock registrado" (stock_descuentos_pedido con lote nulo, solo administrador).
//  De las recetas se leen SOLO id, nombre, categoría, porciones, disponible_caja y deleted_at:
//  nunca márgenes, costos ni precios. Sin refrescos automáticos: "↻ Actualizar" y tras cada acción.
//  Fechas: el "hoy" de la app (kmApp.hoy, hora de Bolivia). En la consola no se escriben
//  cantidades ni nombres. Lotes vencidos o que vencen hoy/mañana van a la campana 🔔 (administrador).
// =========================================================
(function () {
  'use strict';
  // merma alta: % de unidades descartadas sobre producidas desde el que una receta se marca en rojo
  // y va a la campana, solo si en el periodo se produjeron al menos MERMA_MIN_PRODUCIDO unidades
  const MERMA_ALTA_PCT = 15;
  const MERMA_MIN_PRODUCIDO = 10;
  const vista = document.getElementById('view-cocinahoy');
  if (!vista) return;
  const sb = () => window.supabaseClient;
  const $ = id => document.getElementById(id);
  const tiene = p => !!(window.kmRoles && window.kmRoles.tiene(p));
  const conSesion = () => !!(window.kmRoles && window.kmRoles.puede('cocinahoy') && window.SUPABASE_USER_ID);
  const esAdmin = () => tiene('stockAdmin') && !!window.SUPABASE_USER_ID;
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const cant = n => Number(n || 0).toLocaleString('es-BO', { maximumFractionDigits: 2 });
  const pad = n => String(n).padStart(2, '0');
  const hoy = () => (window.kmApp && window.kmApp.hoy ? window.kmApp.hoy() : (d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)(new Date()));
  const sumarDias = (f, n) => { const [y, m, d] = f.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
  const fecha = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
  const HORA = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fechaHora = iso => { const d = new Date(iso); return isNaN(d) ? '—' : HORA.format(d); };
  const letras = t => (String(t || '').match(/\p{L}/gu) || []).length;
  const SOLO_ADMIN = ['historial', 'metas', 'mermas'];
  const LUGARES = { vitrina: 'Vitrina', refrigerado: 'Refrigerado', congelado: 'Congelado' };
  const TIPOS = { produccion: 'Producción', vendido: 'Vendido', consumo: 'Consumo interno', descarte: 'Descarte', ajuste: 'Conteo', a_congelado: 'Pasó a congelado', desde_congelado: 'Descongelado', devolucion: 'Devuelto (pedido anulado o no entregado)' };
  // venta automática de un pedido: "Venta · Pedido #N" (el número viene en el motivo)
  const tipoTexto = m => (m.tipo === 'vendido' && m.pedido_id ? `Venta · ${m.motivo || 'Pedido'}` : (TIPOS[m.tipo] || m.tipo));
  const motivoTexto = m => (m.tipo === 'vendido' && m.pedido_id ? '—' : (m.motivo || '—'));
  const LINEA_AUTO = 'Stock automático: se descuenta al entregar pedidos. «Vendí» sirve para ventas fuera del sistema.';
  const stockAuto = () => (window.kmNegocio && window.kmNegocio.stockAuto ? window.kmNegocio.stockAuto() : { activo: false, desde: null });
  const MOTIVOS_DESCARTE = ['Vencido', 'Se cayó', 'Mal estado', 'Otro'];
  const toastEl = $('toast');
  let toastTimer = null;
  function aviso(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3400); }
  // los mensajes de la base se muestran tal cual; sin red, el aviso de siempre (no se guarda nada para después)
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
  async function rpc(fn, args) {
    const { data, error } = await conLimite(sb().rpc(fn, args));
    if (error) throw error;
    return data;
  }

  // ---------------- datos ----------------
  let recetas = [];       // id, nombre, categoria, porciones, disponible_caja, deleted_at
  let config = new Map(); // receta_id → { meta_diaria, vida_vitrina_dias, vida_congelado_dias }
  let lotes = [];         // lotes activos
  let agotadosHoy = [];
  let verAgotados = false;
  let cargado = false, errorCarga = '';
  let sub = 'hoy';
  const COLS_RECETAS = 'id,nombre,categoria,porciones,disponible_caja,deleted_at';
  const COLS_LOTES = 'id,receta_id,ubicacion,cantidad_inicial,cantidad,producido_en,vence,estado,created_at,updated_at';
  let nombresSueltos = new Map(); // solo para la campana, si todavía no se abrió la pestaña
  const nombreReceta = id => { const r = recetas.find(x => x.id === id); return r ? r.nombre : (nombresSueltos.get(id) || 'Receta sin nombre'); };
  async function leerRecetas() {
    const [rr, rc] = await Promise.all([
      conLimite(sb().from('recetas').select(COLS_RECETAS).order('nombre')),
      conLimite(sb().from('produccion_config').select('receta_id,meta_diaria,vida_vitrina_dias,vida_congelado_dias')),
    ]);
    if (rr.error) throw rr.error;
    if (rc.error) throw rc.error;
    recetas = rr.data || [];
    config = new Map((rc.data || []).map(c => [c.receta_id, c]));
  }
  async function leerLotes() {
    const { data, error } = await conLimite(sb().from('stock_lotes').select(COLS_LOTES).eq('estado', 'activo').order('vence', { ascending: true }));
    if (error) throw error;
    lotes = data || [];
    if (verAgotados) await leerAgotados();
  }
  async function leerAgotados() {
    const desde = `${hoy()}T00:00:00-04:00`; // inicio del día en La Paz (sin horario de verano)
    const { data, error } = await conLimite(sb().from('stock_lotes').select(COLS_LOTES).eq('estado', 'agotado').gte('updated_at', new Date(desde).toISOString()).order('vence', { ascending: true }));
    if (error) throw error;
    agotadosHoy = data || [];
  }
  let cargando = null;
  // todo (recetas, configuración y lotes): al abrir la pestaña y con "↻ Actualizar"
  function cargar() {
    if (!conSesion() || !sb()) return Promise.resolve();
    if (cargando) return cargando;
    cargando = (async () => {
      errorCarga = '';
      try {
        await Promise.all([leerRecetas(), leerLotes()]);
        cargado = true;
      } catch (err) {
        console.warn('Cocina hoy: no se pudo leer', (err && err.code) || '');
        errorCarga = textoError(err);
      }
    })().finally(() => { cargando = null; });
    return cargando.then(despuesDeLeer);
  }
  // solo los lotes (tras cada acción)
  async function recargarLotes() {
    try { await leerLotes(); errorCarga = ''; } catch (err) { errorCarga = textoError(err); }
    despuesDeLeer();
  }
  function despuesDeLeer() {
    pintar();
    revisarAlertas(true);
    if (sub === 'historial' && esAdmin()) cargarHistorial();
  }

  // ---------------- cálculos (con lo ya leído) ----------------
  const vencido = l => l.vence < hoy();
  function claseVence(l) {
    const h = hoy();
    if (l.vence < h) return 'vencido';
    if (l.vence === h) return 'hoy';
    if (l.vence === sumarDias(h, 1)) return 'manana';
    return '';
  }
  const textoVence = l => { const c = claseVence(l); return c === 'vencido' ? `Venció el ${fecha(l.vence)}` : c === 'hoy' ? 'Vence hoy' : c === 'manana' ? 'Vence mañana' : `Vence el ${fecha(l.vence)}`; };
  // "En vitrina": lotes activos NO vencidos en vitrina y refrigerado; el congelado va aparte
  function tarjetasHoy() {
    const ids = new Set();
    config.forEach((c, id) => { if (num(c.meta_diaria) > 0 && recetas.some(r => r.id === id && !r.deleted_at)) ids.add(id); });
    lotes.forEach(l => ids.add(l.receta_id));
    return [...ids].map(id => {
      const c = config.get(id);
      const meta = c ? num(c.meta_diaria) : 0;
      const del = lotes.filter(l => l.receta_id === id);
      const enVitrina = del.filter(l => l.ubicacion !== 'congelado' && !vencido(l)).reduce((s, l) => s + num(l.cantidad), 0);
      const congelado = del.filter(l => l.ubicacion === 'congelado' && !vencido(l)).reduce((s, l) => s + num(l.cantidad), 0);
      const falta = meta > 0 ? Math.max(0, Math.round((meta - enVitrina) * 100) / 100) : 0;
      return { id, nombre: nombreReceta(id), meta, enVitrina, congelado, falta, listo: meta > 0 && enVitrina >= meta, configurada: !!c };
    }).sort((a, b) => (b.falta - a.falta) || ((b.meta > 0) - (a.meta > 0)) || a.nombre.localeCompare(b.nombre));
  }

  // ---------------- pantalla ----------------
  vista.innerHTML = `
    <div class="view-toolbar">
      <h2 class="caja-titulo">🥐 Cocina hoy</h2>
      <button type="button" class="btn btn-ghost empuja-derecha caja-btn-tactil" id="cocinaRecargar">↻ Actualizar</button>
    </div>
    <nav class="subtabs" id="subtabsCocina">
      <button type="button" class="subtab-btn active" data-cocinaview="hoy">Hoy</button>
      <button type="button" class="subtab-btn" data-cocinaview="stock">Stock</button>
      <button type="button" class="subtab-btn" data-cocinaview="historial">Historial</button>
      <button type="button" class="subtab-btn" data-cocinaview="metas">Metas</button>
      <button type="button" class="subtab-btn" data-cocinaview="mermas">Mermas</button>
    </nav>
    <p class="cocina-error" id="cocinaError" role="alert" hidden></p>
    <section class="cocina-subview active" id="cocinaview-hoy">
      <p class="cocina-auto" data-stock-auto hidden>${LINEA_AUTO}</p>
      <div id="cocinaBannerVencidos"></div>
      <p class="cocina-resumen" id="cocinaResumen" role="status"></p>
      <div class="cocina-tarjetas" id="cocinaTarjetas"></div>
    </section>
    <section class="cocina-subview" id="cocinaview-stock">
      <p class="cocina-auto" data-stock-auto hidden>${LINEA_AUTO}</p>
      <div class="view-toolbar cocina-stock-toolbar">
        <button type="button" class="btn btn-primary caja-btn-tactil" id="cocinaCierre">Contar al cierre</button>
        <label class="cocina-interruptor"><input type="checkbox" id="cocinaVerAgotados"> Ver agotados de hoy</label>
      </div>
      <div id="cocinaStock"></div>
    </section>
    <section class="cocina-subview" id="cocinaview-historial">
      <div id="cocinaSinStock"></div>
      <div class="view-toolbar cocina-filtros">
        <label>Tipo <select id="cocinaFiltroTipo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
        <label>Receta <select id="cocinaFiltroReceta"><option value="">Todas</option></select></label>
      </div>
      <p class="field-note">Movimientos de los últimos 30 días.</p>
      <div id="cocinaDescartes"></div>
      <div id="cocinaHistorial"></div>
    </section>
    <section class="cocina-subview" id="cocinaview-metas">
      <p class="field-note cocina-metas-nota">Meta diaria: cuántas unidades quieres tener en vitrina cada día (0 = no aparece en "Hoy" salvo que tenga stock). Duración: cuántos días dura en vitrina o refrigerado, y congelado. Si dejas una duración vacía se guarda la de siempre (1 día en vitrina, 30 congelado).</p>
      <div class="view-toolbar">
        <label class="cocina-interruptor"><input type="checkbox" id="cocinaSoloSinConfig"> Solo las que no tienen configuración</label>
        <button type="button" class="btn btn-primary caja-btn-tactil empuja-derecha" id="cocinaGuardarMetas">Guardar cambios</button>
      </div>
      <p class="cocina-estado" id="cocinaMetasEstado" role="status"></p>
      <div id="cocinaMetas"></div>
    </section>
    <section class="cocina-subview" id="cocinaview-mermas">
      <div class="view-toolbar cocina-filtros mermas-filtros">
        <label>Periodo <select id="mermasPeriodo">
          <option value="hoy">Hoy</option><option value="semana">Esta semana</option><option value="mes" selected>Este mes</option><option value="anterior">Mes anterior</option><option value="rango">Desde / hasta</option>
        </select></label>
        <label class="mermas-rango" hidden>Desde <input type="date" id="mermasDesde" class="caja-input"></label>
        <label class="mermas-rango" hidden>Hasta <input type="date" id="mermasHasta" class="caja-input"></label>
        <button type="button" class="btn caja-btn-tactil mermas-rango" id="mermasVer" hidden>Ver</button>
        <button type="button" class="btn btn-ghost caja-btn-tactil empuja-derecha" id="mermasDescargar">⬇ Descargar</button>
      </div>
      <p class="field-note" id="mermasRangoTexto"></p>
      <div id="mermasCuerpo"></div>
      <p class="field-note">El costo es el de hoy (precios actuales de los insumos): sirve para dimensionar la pérdida, no es contabilidad. Organización de tus cuentas; tu contador debe confirmar.</p>
    </section>`;

  function mostrarError() { const e = $('cocinaError'); e.textContent = errorCarga ? `No se pudo leer: ${errorCarga}` : ''; e.hidden = !errorCarga; }
  function pintar() {
    if (!conSesion()) { ['cocinaTarjetas', 'cocinaStock', 'cocinaHistorial', 'cocinaMetas', 'cocinaDescartes', 'cocinaBannerVencidos'].forEach(id => { $(id).innerHTML = ''; }); $('cocinaResumen').textContent = ''; return; }
    vista.querySelectorAll(SOLO_ADMIN.map(x => `[data-cocinaview="${x}"]`).join(',')).forEach(b => { b.hidden = !esAdmin(); });
    if (!esAdmin() && SOLO_ADMIN.includes(sub)) cambiarSub('hoy');
    mostrarError();
    pintarLineaAuto();
    pintarSinStock();
    pintarHoy();
    pintarStock();
    if (esAdmin()) pintarMetas();
  }
  function pintarHoy() {
    const cont = $('cocinaTarjetas');
    if (!cargado) { cont.innerHTML = errorCarga ? '' : '<p class="empty-state">Cargando…</p>'; $('cocinaResumen').textContent = ''; $('cocinaBannerVencidos').innerHTML = ''; return; }
    const venc = lotes.filter(vencido);
    $('cocinaBannerVencidos').innerHTML = venc.length
      ? `<div class="cocina-banner" role="alert"><span>⚠ Hay ${venc.length === 1 ? '1 lote vencido' : `${venc.length} lotes vencidos`}: retíra${venc.length === 1 ? 'lo' : 'los'}.</span><button type="button" class="btn caja-btn-tactil" data-ir-stock>Ver en Stock</button></div>`
      : '';
    const ts = tarjetasHoy();
    const faltan = ts.reduce((s, t) => s + t.falta, 0);
    $('cocinaResumen').innerHTML = !ts.some(t => t.meta > 0) ? 'Todavía no hay metas de producción.' : faltan > 0 ? `Faltan <b>${cant(faltan)}</b> productos por preparar` : '✔ Todo listo por hoy';
    cont.innerHTML = ts.length ? ts.map(t => `
      <article class="cocina-tarjeta${t.listo ? ' listo' : ''}" data-receta="${esc(t.id)}">
        <h3>${esc(t.nombre)}</h3>
        <dl class="cocina-cifras">
          <div><dt>Meta</dt><dd data-meta>${t.meta > 0 ? cant(t.meta) : 'Sin meta'}</dd></div>
          <div><dt>En vitrina</dt><dd data-vitrina>${cant(t.enVitrina)}</dd></div>
          ${t.congelado > 0 ? `<div><dt>Congelado</dt><dd data-congelado>${cant(t.congelado)}</dd></div>` : ''}
        </dl>
        ${t.meta > 0 ? (t.listo ? '<p class="cocina-falta ok" data-falta>✔ Listo</p>' : `<p class="cocina-falta" data-falta>Falta: <b>${cant(t.falta)}</b></p>`) : ''}
        <button type="button" class="btn btn-primary cocina-btn-grande" data-produje="${esc(t.id)}">+ Produje</button>
      </article>`).join('')
      : `<p class="empty-state">No hay productos con meta ni stock.${esAdmin() ? ' Configura las metas en la pestaña "Metas".' : ''}</p>`;
  }
  function loteHTML(l, agotado) {
    const c = agotado ? '' : claseVence(l);
    const acciones = agotado ? '' : `<div class="cocina-acciones">
        <button type="button" class="btn caja-btn-tactil" data-accion="vendido" data-lote="${esc(l.id)}">Vendí</button>
        <button type="button" class="btn caja-btn-tactil" data-accion="consumo" data-lote="${esc(l.id)}">Usé</button>
        <button type="button" class="btn caja-btn-tactil cocina-btn-descartar" data-accion="descarte" data-lote="${esc(l.id)}">Descartar</button>
        <button type="button" class="btn caja-btn-tactil" data-accion="contar" data-lote="${esc(l.id)}">Contar</button>
        ${l.ubicacion === 'congelado'
          ? `<button type="button" class="btn caja-btn-tactil" data-accion="descongelar" data-lote="${esc(l.id)}">Descongelar</button>`
          : `<button type="button" class="btn caja-btn-tactil" data-accion="congelar" data-lote="${esc(l.id)}">Congelar</button>`}
      </div>`;
    return `<article class="cocina-lote${c ? ' vence-' + c : ''}${agotado ? ' agotado' : ''}" data-lote-id="${esc(l.id)}">
        <div class="cocina-lote-cab">
          <h4>${esc(nombreReceta(l.receta_id))}</h4>
          <span class="cocina-lote-cant" data-cantidad><b>${cant(l.cantidad)}</b> de ${cant(l.cantidad_inicial)}</span>
        </div>
        <p class="cocina-lote-fechas">Producido el ${fecha(l.producido_en)} · <span class="cocina-vence" data-vence>${agotado ? 'Agotado' : textoVence(l)}</span></p>
        ${acciones}
      </article>`;
  }
  function pintarStock() {
    const cont = $('cocinaStock');
    if (!cargado) { cont.innerHTML = errorCarga ? '' : '<p class="empty-state">Cargando…</p>'; return; }
    const orden = (a, b) => String(a.vence).localeCompare(String(b.vence)) || String(a.producido_en).localeCompare(String(b.producido_en)) || nombreReceta(a.receta_id).localeCompare(nombreReceta(b.receta_id));
    const html = Object.entries(LUGARES).map(([k, t]) => {
      const del = lotes.filter(l => l.ubicacion === k).sort(orden);
      const ag = verAgotados ? agotadosHoy.filter(l => l.ubicacion === k).sort(orden) : [];
      if (!del.length && !ag.length) return '';
      return `<section class="cocina-lugar" data-lugar="${k}"><h3>${t} <small>(${del.length} ${del.length === 1 ? 'lote' : 'lotes'})</small></h3>
        <div class="cocina-lotes">${del.map(l => loteHTML(l, false)).join('')}${ag.map(l => loteHTML(l, true)).join('')}</div></section>`;
    }).join('');
    cont.innerHTML = html || '<p class="empty-state">No hay lotes activos. Registra lo que produces con "+ Produje" en "Hoy".</p>';
  }

  // ---------------- sub-pestañas ----------------
  function cambiarSub(s) {
    if (SOLO_ADMIN.includes(s) && !esAdmin()) s = 'hoy';
    sub = s;
    vista.querySelectorAll('[data-cocinaview]').forEach(b => b.classList.toggle('active', b.dataset.cocinaview === s));
    vista.querySelectorAll('.cocina-subview').forEach(x => x.classList.toggle('active', x.id === 'cocinaview-' + s));
    if (s === 'historial') cargarHistorial();
    if (s === 'metas') pintarMetas();
    if (s === 'mermas') cargarMermas();
  }
  vista.querySelectorAll('[data-cocinaview]').forEach(b => b.addEventListener('click', () => cambiarSub(b.dataset.cocinaview)));
  // ↻ Actualizar: también vuelve a pedir la merma del periodo si estás en Mermas
  $('cocinaRecargar').addEventListener('click', () => { cargar(); if (sub === 'mermas') cargarMermas(); });
  $('cocinaVerAgotados').addEventListener('change', async e => {
    verAgotados = e.target.checked;
    if (verAgotados) { try { await leerAgotados(); } catch (err) { errorCarga = textoError(err); mostrarError(); } }
    pintarStock();
  });
  vista.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-ir-stock')) cambiarSub('stock');
    else if (b.dataset.produje) abrirProduje(b.dataset.produje);
    else if (b.dataset.accion) abrirAccion(b.dataset.accion, b.dataset.lote);
  });

  // ---------------- campo de cantidad (teclado numérico y botones rápidos) ----------------
  const campoCantidad = (id, valor, rapidos) => `
    <label class="cocina-campo">Cantidad
      <input type="number" id="${id}" class="caja-input cocina-cantidad" inputmode="decimal" min="0" step="any" value="${valor ?? ''}" autocomplete="off">
    </label>
    <div class="cocina-rapidos">${(rapidos || [1, 5, 10]).map(n => typeof n === 'number' ? `<button type="button" class="btn caja-btn-tactil" data-sumar="${n}" data-campo="${id}">+${n}</button>` : `<button type="button" class="btn caja-btn-tactil" data-todo="${n}" data-campo="${id}">Todo (${cant(n)})</button>`).join('')}
      <button type="button" class="btn btn-ghost caja-btn-tactil" data-limpiar="${id}">Borrar</button></div>`;
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-sumar],[data-todo],[data-limpiar]');
    if (!b || !b.closest('.cocina-ventana')) return;
    const inp = $(b.dataset.campo || b.dataset.limpiar);
    if (!inp) return;
    if (b.dataset.sumar) inp.value = String(Math.round((num(inp.value) + Number(b.dataset.sumar)) * 100) / 100);
    else if (b.dataset.todo) inp.value = b.dataset.todo;
    else inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const leerCantidad = id => { const v = String($(id).value || '').replace(',', '.').trim(); const n = Number(v); return v !== '' && Number.isFinite(n) ? n : null; };
  function estado(id, texto, tipo) { const e = $(id); if (!e) return; e.textContent = texto || ''; e.className = 'cocina-estado' + (tipo ? ' ' + tipo : ''); }
  // mientras se guarda no se puede tocar nada de la ventana (evita guardar dos veces)
  function ocupado(v, si) { v.el.querySelectorAll('button, input, select').forEach(x => { x.disabled = si; }); }

  // ---------------- + Produje ----------------
  const vProduje = window.kmVentanas.crear('cocinaProduje', '+ Produje', '<div id="cocinaProdujeCuerpo"></div>',
    '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" id="cocinaProdujeGuardar">Guardar</button>',
    { clase: 'cocina-ventana', sinCerrarFuera: true });
  let produje = null; // { receta, venceAuto, venceTocado }
  function venceSugerido(recetaId, lugar, desde) {
    const c = config.get(recetaId);
    if (!c) return '';
    return sumarDias(desde || hoy(), lugar === 'congelado' ? num(c.vida_congelado_dias) : num(c.vida_vitrina_dias));
  }
  function abrirProduje(recetaId) {
    const c = config.get(recetaId);
    produje = { receta: recetaId, venceTocado: false };
    $('cocinaProdujeTitulo').textContent = `+ Produje: ${nombreReceta(recetaId)}`;
    $('cocinaProdujeCuerpo').innerHTML = `
      ${campoCantidad('cocinaProdCantidad', '')}
      <fieldset class="cocina-lugares"><legend>Lugar</legend>
        ${Object.entries(LUGARES).map(([k, t]) => `<label class="cocina-opcion"><input type="radio" name="cocinaProdLugar" value="${k}"${k === 'vitrina' ? ' checked' : ''}> ${t}</label>`).join('')}
      </fieldset>
      <label class="cocina-campo">Vence el
        <input type="date" id="cocinaProdVence" class="caja-input" min="${hoy()}" value="${venceSugerido(recetaId, 'vitrina')}">
      </label>
      <p class="field-note" id="cocinaProdNota">${c ? 'Calculado con la duración configurada; puedes cambiarlo.' : 'Esta receta no tiene duración configurada: indica hasta cuándo dura.'}</p>
      <p class="cocina-estado" id="cocinaProdEstado" role="alert"></p>`;
    vProduje.abrir();
    setTimeout(() => { const i = $('cocinaProdCantidad'); if (i) i.focus(); }, 30);
  }
  vProduje.el.addEventListener('change', e => {
    if (e.target.name === 'cocinaProdLugar' && produje && !produje.venceTocado) $('cocinaProdVence').value = venceSugerido(produje.receta, e.target.value);
    if (e.target.id === 'cocinaProdVence' && produje) produje.venceTocado = true;
  });
  $('cocinaProdujeGuardar').addEventListener('click', async () => {
    if (!produje) return;
    const cantidad = leerCantidad('cocinaProdCantidad');
    if (!(cantidad > 0)) { estado('cocinaProdEstado', 'Indica cuántas unidades produjiste.', 'error'); return; }
    const lugar = (vProduje.el.querySelector('[name="cocinaProdLugar"]:checked') || {}).value || 'vitrina';
    const v = $('cocinaProdVence').value || '';
    // si la fecha es la calculada, decide la base con su duración; si la cambiaste, va la tuya
    const pVence = v && (produje.venceTocado || v !== venceSugerido(produje.receta, lugar)) ? v : null;
    ocupado(vProduje, true);
    estado('cocinaProdEstado', 'Guardando…');
    try {
      await rpc('registrar_lote', { p_receta: produje.receta, p_cantidad: cantidad, p_ubicacion: lugar, p_producido: null, p_vence: pVence });
      vProduje.cerrar();
      aviso(`✓ Registrado: ${cant(cantidad)} en ${LUGARES[lugar].toLowerCase()}.`);
      await recargarLotes();
    } catch (err) {
      estado('cocinaProdEstado', textoError(err), 'error');
      const f = $('cocinaProdVence'); if (f && !f.value) f.focus();
    } finally { ocupado(vProduje, false); }
  });

  // ---------------- acciones por lote ----------------
  const vAccion = window.kmVentanas.crear('cocinaAccion', 'Lote', '<div id="cocinaAccionCuerpo"></div>',
    '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" id="cocinaAccionGuardar">Guardar</button>',
    { clase: 'cocina-ventana', sinCerrarFuera: true });
  let accion = null; // { tipo, lote }
  const TITULOS = { vendido: 'Vendí', consumo: 'Usé (consumo interno)', descarte: 'Descartar', contar: 'Contar', congelar: 'Congelar', descongelar: 'Descongelar' };
  function abrirAccion(tipo, loteId) {
    const l = lotes.find(x => x.id === loteId);
    if (!l) return;
    accion = { tipo, lote: l, venceTocado: false };
    $('cocinaAccionTitulo').textContent = `${TITULOS[tipo]}: ${nombreReceta(l.receta_id)}`;
    const info = `<p class="cocina-lote-info">${LUGARES[l.ubicacion]} · quedan <b>${cant(l.cantidad)}</b> de ${cant(l.cantidad_inicial)} · ${textoVence(l)}</p>`;
    let cuerpo = info;
    if (tipo === 'vendido' || tipo === 'consumo') cuerpo += campoCantidad('cocinaAccCantidad', '', [1, 5, num(l.cantidad)]);
    if (tipo === 'descarte') {
      const pre = vencido(l) ? 'Vencido' : '';
      cuerpo += campoCantidad('cocinaAccCantidad', vencido(l) ? num(l.cantidad) : '', [1, 5, num(l.cantidad)]) + `
        <fieldset class="cocina-lugares"><legend>Motivo</legend>
          ${MOTIVOS_DESCARTE.map(m => `<label class="cocina-opcion"><input type="radio" name="cocinaMotivo" value="${m}"${m === pre ? ' checked' : ''}> ${m}</label>`).join('')}
        </fieldset>
        <label class="cocina-campo" id="cocinaMotivoOtroCampo" hidden>¿Cuál?
          <input type="text" id="cocinaMotivoOtro" class="caja-input" maxlength="120" autocomplete="off">
        </label>`;
    }
    if (tipo === 'contar') cuerpo += `
      <label class="cocina-campo">¿Cuántas hay en realidad?
        <input type="number" id="cocinaAccCantidad" class="caja-input cocina-cantidad" inputmode="decimal" min="0" max="${num(l.cantidad_inicial)}" step="any" value="${num(l.cantidad)}" autocomplete="off">
      </label>
      <label class="cocina-campo">Motivo (opcional)
        <input type="text" id="cocinaAccMotivo" class="caja-input" maxlength="120" autocomplete="off" placeholder="Conteo">
      </label>`;
    if (tipo === 'congelar' || tipo === 'descongelar') {
      cuerpo += campoCantidad('cocinaAccCantidad', num(l.cantidad), [1, 5, num(l.cantidad)]);
      if (tipo === 'descongelar') cuerpo += `<fieldset class="cocina-lugares"><legend>Pasa a</legend>
          <label class="cocina-opcion"><input type="radio" name="cocinaAccLugar" value="vitrina" checked> Vitrina</label>
          <label class="cocina-opcion"><input type="radio" name="cocinaAccLugar" value="refrigerado"> Refrigerado</label></fieldset>`;
      const sug = venceSugerido(l.receta_id, tipo === 'congelar' ? 'congelado' : 'vitrina');
      cuerpo += `<label class="cocina-campo">Vence el
          <input type="date" id="cocinaAccVence" class="caja-input" min="${hoy()}" value="${sug}"></label>
        <p class="field-note">${sug ? 'Calculado con la duración configurada; puedes cambiarlo.' : 'Esta receta no tiene duración configurada: indica hasta cuándo dura.'}</p>`;
    }
    cuerpo += '<p class="cocina-estado" id="cocinaAccEstado" role="alert"></p>';
    $('cocinaAccionCuerpo').innerHTML = cuerpo;
    vAccion.abrir();
    setTimeout(() => { const i = $('cocinaAccCantidad'); if (i) i.focus(); }, 30);
  }
  vAccion.el.addEventListener('change', e => {
    if (e.target.name === 'cocinaMotivo') { const otro = e.target.value === 'Otro'; $('cocinaMotivoOtroCampo').hidden = !otro; if (otro) $('cocinaMotivoOtro').focus(); }
    if (e.target.id === 'cocinaAccVence' && accion) accion.venceTocado = true;
  });
  $('cocinaAccionGuardar').addEventListener('click', async () => {
    if (!accion) return;
    const { tipo, lote: l } = accion;
    const cantidad = leerCantidad('cocinaAccCantidad');
    const falla = t => estado('cocinaAccEstado', t, 'error');
    if (tipo === 'contar') { if (cantidad === null || cantidad < 0) return falla('Indica cuántas hay (0 o más).'); }
    else if (!(cantidad > 0)) return falla('Indica la cantidad.');
    let motivo = null;
    if (tipo === 'descarte') {
      const m = (vAccion.el.querySelector('[name="cocinaMotivo"]:checked') || {}).value || '';
      motivo = m === 'Otro' ? String($('cocinaMotivoOtro').value || '').trim() : m;
      if (letras(motivo) < 3) return falla('Indica el motivo del descarte.');
    }
    if (tipo === 'contar') motivo = String($('cocinaAccMotivo').value || '').trim() || null;
    let pVence = null;
    if (tipo === 'congelar' || tipo === 'descongelar') {
      const v = $('cocinaAccVence').value || '';
      const sug = venceSugerido(l.receta_id, tipo === 'congelar' ? 'congelado' : 'vitrina');
      pVence = v && (accion.venceTocado || v !== sug) ? v : null;
    }
    ocupado(vAccion, true);
    estado('cocinaAccEstado', 'Guardando…');
    try {
      if (tipo === 'vendido' || tipo === 'consumo' || tipo === 'descarte') await rpc('sacar_de_lote', { p_lote: l.id, p_cantidad: cantidad, p_tipo: tipo, p_motivo: motivo });
      else if (tipo === 'contar') await rpc('ajustar_lote', { p_lote: l.id, p_cantidad_nueva: cantidad, p_motivo: motivo });
      else if (tipo === 'congelar') await rpc('pasar_a_congelado', { p_lote: l.id, p_cantidad: cantidad, p_vence: pVence });
      else if (tipo === 'descongelar') {
        const lugar = (vAccion.el.querySelector('[name="cocinaAccLugar"]:checked') || {}).value || 'vitrina';
        await rpc('descongelar_lote', { p_lote: l.id, p_cantidad: cantidad, p_ubicacion: lugar, p_vence: pVence });
      }
      vAccion.cerrar();
      aviso('✓ Guardado.');
      await recargarLotes();
    } catch (err) {
      // el lote pudo cambiar (p. ej. lo descontó la entrega de un pedido): mensaje de la base tal cual
      // y se releen los lotes para que veas lo que hay ahora
      falla(textoError(err));
      await recargarLotes();
      const nuevo = lotes.find(x => x.id === l.id);
      const info = vAccion.el.querySelector('.cocina-lote-info');
      if (vAccion.abierta() && accion && accion.lote.id === l.id) {
        if (nuevo) { accion.lote = nuevo; if (info) info.innerHTML = `${LUGARES[nuevo.ubicacion]} · quedan <b>${cant(nuevo.cantidad)}</b> de ${cant(nuevo.cantidad_inicial)} · ${textoVence(nuevo)}`; }
        else if (info) info.textContent = 'Este lote ya no está activo.';
      }
    } finally { ocupado(vAccion, false); }
  });

  // ---------------- contar al cierre ----------------
  const vCierre = window.kmVentanas.crear('cocinaCierreVentana', 'Contar al cierre', '<p class="field-note">Escribe cuántas quedan de cada lote. Solo se corrigen los que cambiaste (motivo "Cierre").</p><div id="cocinaCierreLista"></div><p class="cocina-estado" id="cocinaCierreEstado" role="alert"></p>',
    '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" id="cocinaCierreGuardar">Guardar conteo</button>',
    { clase: 'cocina-ventana', grande: true, sinCerrarFuera: true });
  let cierreLotes = [];
  $('cocinaCierre').addEventListener('click', () => {
    cierreLotes = lotes.filter(l => l.ubicacion !== 'congelado').sort((a, b) => String(a.vence).localeCompare(String(b.vence)));
    $('cocinaCierreLista').innerHTML = cierreLotes.length ? cierreLotes.map(l => `
      <label class="cocina-cierre-fila${claseVence(l) ? ' vence-' + claseVence(l) : ''}">
        <span><b>${esc(nombreReceta(l.receta_id))}</b><small>${LUGARES[l.ubicacion]} · ${textoVence(l)} · había ${cant(l.cantidad)}</small></span>
        <input type="number" class="caja-input cocina-cantidad" inputmode="decimal" min="0" max="${num(l.cantidad_inicial)}" step="any" value="${num(l.cantidad)}" data-cierre="${esc(l.id)}" autocomplete="off">
      </label>`).join('') : '<p class="empty-state">No hay lotes en vitrina ni refrigerado.</p>';
    estado('cocinaCierreEstado', '');
    vCierre.abrir();
  });
  $('cocinaCierreGuardar').addEventListener('click', async () => {
    const cambios = [];
    let malo = false;
    vCierre.el.querySelectorAll('[data-cierre]').forEach(inp => {
      const l = cierreLotes.find(x => x.id === inp.dataset.cierre);
      const v = String(inp.value || '').replace(',', '.').trim();
      const n = Number(v);
      inp.classList.remove('invalido');
      if (v === '' || !Number.isFinite(n) || n < 0) { inp.classList.add('invalido'); malo = true; return; }
      if (l && n !== num(l.cantidad)) cambios.push({ l, n });
    });
    if (malo) { estado('cocinaCierreEstado', 'Revisa las cantidades marcadas (0 o más).', 'error'); return; }
    if (!cambios.length) { vCierre.cerrar(); aviso('No cambiaste ninguna cantidad.'); return; }
    ocupado(vCierre, true);
    estado('cocinaCierreEstado', 'Guardando…');
    const errores = [];
    for (const { l, n } of cambios) {
      try { await rpc('ajustar_lote', { p_lote: l.id, p_cantidad_nueva: n, p_motivo: 'Cierre' }); }
      catch (err) { errores.push(`${nombreReceta(l.receta_id)}: ${textoError(err)}`); }
    }
    ocupado(vCierre, false);
    await recargarLotes();
    if (errores.length) {
      estado('cocinaCierreEstado', `Se corrigieron ${cambios.length - errores.length} de ${cambios.length}. ${errores.join(' · ')}`, 'error');
    } else {
      vCierre.cerrar();
      aviso(`✓ Conteo guardado: ${cambios.length === 1 ? '1 lote corregido' : `${cambios.length} lotes corregidos`}.`);
    }
  });

  // ---------------- historial (solo administrador) ----------------
  let movimientos = [], errorHist = '', leyendoHist = null, mostrarHasta = 200;
  async function cargarHistorial() {
    if (!esAdmin()) return;
    if (leyendoHist) return leyendoHist;
    $('cocinaHistorial').innerHTML = '<p class="empty-state">Cargando…</p>';
    leyendoHist = (async () => {
      errorHist = '';
      try {
        if (!recetas.length) await leerRecetas();
        const desde = new Date(Date.now() - 30 * 86400000).toISOString();
        const todas = [];
        for (let i = 0; ; i += 1000) {
          const { data, error } = await conLimite(sb().from('stock_movimientos').select('id,lote_id,receta_id,tipo,cantidad,motivo,user_id,created_at,pedido_id').gte('created_at', desde).order('created_at', { ascending: false }).range(i, i + 999));
          if (error) throw error;
          todas.push(...(data || []));
          if (!data || data.length < 1000) break;
        }
        movimientos = todas;
      } catch (err) { errorHist = textoError(err); }
    })().finally(() => { leyendoHist = null; });
    await leyendoHist;
    mostrarHasta = 200;
    pintarHistorial();
  }
  const quien = uid => { try { return (uid && window.kmApp.nombreUsuario(uid)) || '—'; } catch (e) { return '—'; } };
  function pintarHistorial() {
    const selR = $('cocinaFiltroReceta'), elegida = selR.value;
    const ids = [...new Set(movimientos.map(m => m.receta_id))].sort((a, b) => nombreReceta(a).localeCompare(nombreReceta(b)));
    selR.innerHTML = '<option value="">Todas</option>' + ids.map(id => `<option value="${esc(id)}"${id === elegida ? ' selected' : ''}>${esc(nombreReceta(id))}</option>`).join('');
    if (errorHist) { $('cocinaHistorial').innerHTML = `<p class="empty-state">No se pudo leer el historial: ${esc(errorHist)}</p>`; $('cocinaDescartes').innerHTML = ''; return; }
    const tipo = $('cocinaFiltroTipo').value, rec = selR.value;
    const lista = movimientos.filter(m => (!tipo || m.tipo === tipo) && (!rec || m.receta_id === rec));
    // resumen de descartes (unidades, sin costos)
    const desc = movimientos.filter(m => m.tipo === 'descarte' && (!rec || m.receta_id === rec));
    const porReceta = new Map(), porMotivo = new Map();
    desc.forEach(m => { const u = Math.abs(num(m.cantidad)); porReceta.set(m.receta_id, (porReceta.get(m.receta_id) || 0) + u); const k = m.motivo || 'Sin motivo'; porMotivo.set(k, (porMotivo.get(k) || 0) + u); });
    const filas = (mapa, nombre) => [...mapa.entries()].sort((a, b) => b[1] - a[1]).map(([k, u]) => `<li><span>${esc(nombre(k))}</span><b>${cant(u)}</b></li>`).join('');
    $('cocinaDescartes').innerHTML = desc.length ? `<section class="cocina-descartes"><h3>Descartes en 30 días: ${cant(desc.reduce((s, m) => s + Math.abs(num(m.cantidad)), 0))} unidades</h3>
        <div class="cocina-descartes-grid"><div><h4>Por receta</h4><ul data-descartes-receta>${filas(porReceta, nombreReceta)}</ul></div><div><h4>Por motivo</h4><ul data-descartes-motivo>${filas(porMotivo, x => x)}</ul></div></div></section>` : '';
    $('cocinaHistorial').innerHTML = lista.length ? `<div class="cocina-tabla-cont"><table class="cocina-tabla">
        <thead><tr><th>Cuándo</th><th>Receta</th><th>Tipo</th><th class="num">Cantidad</th><th>Motivo</th><th>Quién</th></tr></thead>
        <tbody>${lista.slice(0, mostrarHasta).map(m => `<tr data-tipo="${esc(m.tipo)}"><td data-col="Cuándo">${fechaHora(m.created_at)}</td><td data-col="Receta">${esc(nombreReceta(m.receta_id))}</td><td data-col="Tipo">${esc(tipoTexto(m))}</td><td data-col="Cantidad" class="num">${num(m.cantidad) > 0 ? '+' : ''}${cant(m.cantidad)}</td><td data-col="Motivo">${esc(motivoTexto(m))}</td><td data-col="Quién">${esc(m.pedido_id && !m.user_id ? 'Automático' : quien(m.user_id))}</td></tr>`).join('')}</tbody>
      </table></div>${lista.length > mostrarHasta ? `<p class="cocina-mas"><button type="button" class="btn btn-ghost caja-btn-tactil" id="cocinaHistMas">Mostrar más (${lista.length - mostrarHasta} más)</button></p>` : ''}`
      : '<p class="empty-state">No hay movimientos con ese filtro en los últimos 30 días.</p>';
  }
  $('cocinaFiltroTipo').addEventListener('change', () => { mostrarHasta = 200; pintarHistorial(); });
  $('cocinaFiltroReceta').addEventListener('change', () => { mostrarHasta = 200; pintarHistorial(); });
  $('cocinaHistorial').addEventListener('click', e => { if (e.target.id === 'cocinaHistMas') { mostrarHasta += 200; pintarHistorial(); } });

  // ---------------- metas (solo administrador) ----------------
  function pintarMetas() {
    const cont = $('cocinaMetas');
    if (!esAdmin()) { cont.innerHTML = ''; return; }
    if (!cargado) { cont.innerHTML = errorCarga ? '' : '<p class="empty-state">Cargando…</p>'; return; }
    const vivas = recetas.filter(r => !r.deleted_at);
    const sinConfig = vivas.filter(r => !config.has(r.id));
    const solo = $('cocinaSoloSinConfig').checked;
    const lista = (solo ? sinConfig : vivas).slice().sort((a, b) => (config.has(a.id) - config.has(b.id)) || a.nombre.localeCompare(b.nombre));
    estado('cocinaMetasEstado', sinConfig.length ? `${sinConfig.length === 1 ? '1 receta no tiene' : `${sinConfig.length} recetas no tienen`} configuración.` : '✓ Todas las recetas tienen configuración.', sinConfig.length ? 'aviso' : 'ok');
    const val = v => (v === null || v === undefined ? '' : String(Number(v)));
    cont.innerHTML = lista.length ? `<div class="cocina-tabla-cont"><table class="cocina-tabla cocina-metas">
        <thead><tr><th>Receta</th><th class="num">Meta diaria</th><th class="num">Días en vitrina</th><th class="num">Días congelado</th></tr></thead>
        <tbody>${lista.map(r => { const c = config.get(r.id); return `<tr data-meta-receta="${esc(r.id)}" class="${c ? '' : 'sin-config'}">
          <td data-col="Receta"><b>${esc(r.nombre)}</b>${c ? '' : ' <span class="cocina-chip">Sin configurar</span>'}${r.categoria ? `<small>${esc(r.categoria)}</small>` : ''}</td>
          <td data-col="Meta diaria" class="num"><input type="number" class="caja-input" inputmode="decimal" min="0" step="any" data-campo-meta="meta_diaria" value="${c ? val(c.meta_diaria) : ''}" placeholder="0" aria-label="Meta diaria de ${esc(r.nombre)}"></td>
          <td data-col="Días en vitrina" class="num"><input type="number" class="caja-input" inputmode="numeric" min="0" step="1" data-campo-meta="vida_vitrina_dias" value="${c ? val(c.vida_vitrina_dias) : ''}" placeholder="1" aria-label="Días en vitrina de ${esc(r.nombre)}"></td>
          <td data-col="Días congelado" class="num"><input type="number" class="caja-input" inputmode="numeric" min="0" step="1" data-campo-meta="vida_congelado_dias" value="${c ? val(c.vida_congelado_dias) : ''}" placeholder="30" aria-label="Días congelado de ${esc(r.nombre)}"></td>
        </tr>`; }).join('')}</tbody></table></div>`
      : '<p class="empty-state">No hay recetas para mostrar.</p>';
  }
  $('cocinaSoloSinConfig').addEventListener('change', pintarMetas);
  $('cocinaGuardarMetas').addEventListener('click', async () => {
    if (!esAdmin()) return;
    const filas = [];
    let malo = false;
    $('cocinaMetas').querySelectorAll('[data-meta-receta]').forEach(tr => {
      const id = tr.dataset.metaReceta, c = config.get(id);
      const vals = {};
      let tocado = false;
      tr.querySelectorAll('[data-campo-meta]').forEach(inp => {
        const campo = inp.dataset.campoMeta, v = String(inp.value || '').replace(',', '.').trim();
        inp.classList.remove('invalido');
        if (v !== '') tocado = true;
        const def = { meta_diaria: 0, vida_vitrina_dias: 1, vida_congelado_dias: 30 }[campo];
        const n = v === '' ? (c ? null : def) : Number(v);
        const entero = campo !== 'meta_diaria';
        if (n === null || !Number.isFinite(n) || n < 0 || (entero && !Number.isInteger(n))) { inp.classList.add('invalido'); malo = true; return; }
        vals[campo] = n;
      });
      if (malo) return;
      const cambio = c ? ['meta_diaria', 'vida_vitrina_dias', 'vida_congelado_dias'].some(k => Number(c[k]) !== vals[k]) : tocado;
      if (cambio) filas.push({ receta_id: id, ...vals, updated_at: new Date().toISOString() });
    });
    if (malo) { estado('cocinaMetasEstado', 'Revisa los números marcados: 0 o más (los días, enteros).', 'error'); return; }
    if (!filas.length) { estado('cocinaMetasEstado', 'No hay cambios para guardar.'); return; }
    const b = $('cocinaGuardarMetas');
    b.disabled = true;
    estado('cocinaMetasEstado', 'Guardando…');
    try {
      const { error } = await conLimite(sb().from('produccion_config').upsert(filas, { onConflict: 'receta_id' }));
      if (error) throw error;
      await leerRecetas();
      pintar();
      estado('cocinaMetasEstado', `✓ Guardado: ${filas.length === 1 ? '1 receta' : `${filas.length} recetas`}.`, 'ok');
    } catch (err) {
      estado('cocinaMetasEstado', `No se pudo guardar: ${textoError(err)}`, 'error');
    } finally { b.disabled = false; }
  });

  // ---------------- mermas (solo administrador; con costos) ----------------
  // una consulta a resumen_mermas por periodo elegido; el detalle de una receta lee sus movimientos de
  // descarte y ajuste del periodo. Nada de esto se pide si no eres administrador.
  const money = n => 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const pctMerma = f => (num(f.producido) > 0 ? num(f.descartado) / num(f.producido) * 100 : null);
  const pctTexto = p => (p === null ? '—' : `${Number(p.toFixed(1)).toLocaleString('es-BO')} %`);
  const esAlta = f => { const p = pctMerma(f); return p !== null && p >= MERMA_ALTA_PCT && num(f.producido) >= MERMA_MIN_PRODUCIDO; };
  const perdido = f => r2(num(f.costo_descartado) + num(f.costo_faltante));
  const finDeMes = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
  const mesAntes = ym => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + m - 2; return `${Math.floor(t / 12)}-${pad(t % 12 + 1)}`; };
  function rangoDe(periodo) {
    const h = hoy();
    if (periodo === 'hoy') return [h, h];
    if (periodo === 'semana') { const [y, m, d] = h.split('-').map(Number); const dia = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return [sumarDias(h, -((dia + 6) % 7)), h]; }
    if (periodo === 'anterior') { const ym = mesAntes(h.slice(0, 7)); return [`${ym}-01`, finDeMes(ym)]; }
    if (periodo === 'rango') return [$('mermasDesde').value || '', $('mermasHasta').value || ''];
    return [`${h.slice(0, 7)}-01`, h]; // este mes
  }
  let mermas = { clave: '', filas: [], error: '', desde: '', hasta: '' };
  let leyendoMermas = null;
  async function leerMermas(desde, hasta) {
    const { data, error } = await conLimite(sb().rpc('resumen_mermas', { p_desde: desde, p_hasta: hasta }));
    if (error) throw error;
    return data || [];
  }
  async function cargarMermas() {
    if (!esAdmin()) return;
    const periodo = $('mermasPeriodo').value;
    vista.querySelectorAll('.mermas-rango').forEach(e => { e.hidden = periodo !== 'rango'; });
    const [desde, hasta] = rangoDe(periodo);
    const cuerpo = $('mermasCuerpo');
    $('mermasRangoTexto').textContent = desde && hasta ? (desde === hasta ? `Del ${fecha(desde)}.` : `Del ${fecha(desde)} al ${fecha(hasta)}.`) : '';
    if (!desde || !hasta) { mermas = { clave: '', filas: [], error: '', desde: '', hasta: '' }; cuerpo.innerHTML = '<p class="empty-state">Elige las fechas desde y hasta.</p>'; return; }
    if (hasta < desde) { mermas = { clave: '', filas: [], error: '', desde: '', hasta: '' }; cuerpo.innerHTML = '<p class="empty-state">La fecha "hasta" no puede ser anterior a "desde".</p>'; return; }
    const clave = desde + '|' + hasta;
    cuerpo.innerHTML = '<p class="empty-state">Cargando…</p>';
    const yo = leyendoMermas = (async () => {
      try { return { clave, filas: await leerMermas(desde, hasta), error: '', desde, hasta }; }
      catch (err) { return { clave, filas: [], error: textoError(err), desde, hasta }; }
    })();
    const r = await yo;
    if (yo !== leyendoMermas || !esAdmin()) return;
    mermas = r;
    pintarMermas();
  }
  function pintarMermas() {
    const cuerpo = $('mermasCuerpo');
    if (!esAdmin()) { cuerpo.innerHTML = ''; return; }
    if (mermas.error) { cuerpo.innerHTML = `<p class="cocina-error" role="alert">No se pudo calcular la merma: ${esc(mermas.error)}</p>`; return; }
    const fs = mermas.filas;
    if (!fs.length) { cuerpo.innerHTML = '<p class="empty-state">Sin movimientos en este periodo.</p>'; return; }
    const tot = k => fs.reduce((a, f) => a + num(f[k]), 0);
    const cDesc = r2(tot('costo_descartado')), cFalt = r2(tot('costo_faltante'));
    const prod = tot('producido'), desc = tot('descartado');
    const incompleto = fs.some(f => f.costo_incompleto);
    const ast = incompleto ? ' *' : '';
    cuerpo.innerHTML = `
      ${incompleto ? '<p class="mermas-aviso" role="status">⚠ El costo de algunas recetas está incompleto: falta el precio de algún insumo; la pérdida real puede ser mayor.</p>' : ''}
      <div class="activos-resumen mermas-resumen">
        <div class="activos-tarjeta"><span>Costo de descartes</span><b data-merma="descartes">${money(cDesc)}${ast}</b></div>
        <div class="activos-tarjeta"><span>Costo de faltantes por conteo</span><b data-merma="faltantes">${money(cFalt)}${ast}</b></div>
        <div class="activos-tarjeta mermas-total"><span>Total perdido estimado</span><b data-merma="total">${money(r2(cDesc + cFalt))}${ast}</b></div>
        <div class="activos-tarjeta"><span>% de merma</span><b data-merma="pct">${pctTexto(prod > 0 ? desc / prod * 100 : null)}</b><small>${cant(desc)} descartadas de ${cant(prod)} producidas</small></div>
      </div>
      <div class="cocina-tabla-cont"><table class="cocina-tabla mermas-tabla">
        <thead><tr><th>Receta</th><th class="num">Producido</th><th class="num">Vendido</th><th class="num">Consumo</th><th class="num">Descartado</th><th class="num">Faltante por conteo</th><th class="num">% merma</th><th class="num">Costo perdido</th></tr></thead>
        <tbody>${fs.map(f => `<tr class="mermas-fila${esAlta(f) ? ' merma-alta' : ''}" data-merma-receta="${esc(f.receta_id)}" tabindex="0" role="button" aria-label="Ver el detalle de ${esc(f.nombre)}">
          <td data-col="Receta"><b>${esc(f.nombre)}</b>${esAlta(f) ? ' <span class="cocina-chip merma-chip">Merma alta</span>' : ''}</td>
          <td data-col="Producido" class="num">${cant(f.producido)}</td>
          <td data-col="Vendido" class="num">${cant(f.vendido)}</td>
          <td data-col="Consumo" class="num">${cant(f.consumo)}</td>
          <td data-col="Descartado" class="num">${cant(f.descartado)}</td>
          <td data-col="Faltante por conteo" class="num">${cant(f.faltante_conteo)}</td>
          <td data-col="% merma" class="num" data-pct>${pctTexto(pctMerma(f))}</td>
          <td data-col="Costo perdido" class="num" data-costo>${f.costo_unitario === null || f.costo_unitario === undefined ? 'Sin costo *' : money(perdido(f)) + (f.costo_incompleto ? ' *' : '')}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      <p class="field-note">% merma = unidades descartadas ÷ producidas. En rojo: ${MERMA_ALTA_PCT} % o más con al menos ${MERMA_MIN_PRODUCIDO} producidas. Costo perdido = descartes + faltantes al contar.${incompleto ? ' * Costo incompleto.' : ''} Toca una receta para ver el detalle.</p>`;
  }
  $('mermasPeriodo').addEventListener('change', () => {
    if ($('mermasPeriodo').value === 'rango' && !$('mermasDesde').value) { const [d, h] = mermas.desde ? [mermas.desde, mermas.hasta] : rangoDe('mes'); $('mermasDesde').value = d; $('mermasHasta').value = h; }
    cargarMermas();
  });
  $('mermasVer').addEventListener('click', cargarMermas);
  const abrirFilaMerma = e => { const tr = e.target.closest('[data-merma-receta]'); if (tr) abrirDetalleMerma(tr.dataset.mermaReceta); };
  $('mermasCuerpo').addEventListener('click', abrirFilaMerma);
  $('mermasCuerpo').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-merma-receta]')) { e.preventDefault(); abrirFilaMerma(e); } });

  // detalle de una receta: motivos de descarte agrupados y movimientos de descarte y ajuste del periodo
  const vMerma = window.kmVentanas.crear('mermasDetalle', 'Merma', '<div id="mermasDetalleCuerpo"></div>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true, clase: 'cocina-ventana' });
  async function abrirDetalleMerma(recetaId) {
    if (!esAdmin()) return;
    const f = mermas.filas.find(x => x.receta_id === recetaId);
    if (!f) return;
    const { desde, hasta } = mermas;
    $('mermasDetalleTitulo').textContent = `Merma: ${f.nombre}`;
    const cuerpo = $('mermasDetalleCuerpo');
    cuerpo.innerHTML = '<p class="empty-state">Cargando…</p>';
    vMerma.abrir();
    let movs;
    try {
      const ini = new Date(`${desde}T00:00:00-04:00`).toISOString(), fin = new Date(`${sumarDias(hasta, 1)}T00:00:00-04:00`).toISOString();
      const { data, error } = await conLimite(sb().from('stock_movimientos').select('id,receta_id,tipo,cantidad,motivo,user_id,created_at').eq('receta_id', recetaId).in('tipo', ['descarte', 'ajuste']).gte('created_at', ini).lt('created_at', fin).order('created_at', { ascending: false }));
      if (error) throw error;
      movs = data || [];
    } catch (err) {
      cuerpo.innerHTML = `<p class="cocina-error" role="alert">No se pudieron leer los movimientos: ${esc(textoError(err))}</p>`;
      return;
    }
    const cu = f.costo_unitario === null || f.costo_unitario === undefined ? null : num(f.costo_unitario);
    const porMotivo = new Map();
    movs.filter(m => m.tipo === 'descarte').forEach(m => { const k = m.motivo || 'Sin motivo'; porMotivo.set(k, (porMotivo.get(k) || 0) + Math.abs(num(m.cantidad))); });
    const ast = f.costo_incompleto ? ' *' : '';
    const costoDe = u => (cu === null ? 'Sin costo' : money(r2(u * cu)) + ast);
    cuerpo.innerHTML = `
      <p class="cocina-lote-info">Del ${fecha(desde)} al ${fecha(hasta)} · producido ${cant(f.producido)} · descartado ${cant(f.descartado)} · faltante al contar ${cant(f.faltante_conteo)}${num(f.sobrante_conteo) ? ` · sobrante al contar ${cant(f.sobrante_conteo)}` : ''} · costo por unidad ${cu === null ? 'sin costo' : money(cu) + ast}</p>
      ${f.costo_incompleto ? '<p class="mermas-aviso" role="status">⚠ El costo de esta receta está incompleto: falta el precio de algún insumo; la pérdida real puede ser mayor.</p>' : ''}
      <h4 class="activos-subtitulo">Descartes por motivo</h4>
      ${porMotivo.size ? `<div class="cocina-tabla-cont"><table class="cocina-tabla mermas-motivos"><thead><tr><th>Motivo</th><th class="num">Unidades</th><th class="num">Costo</th></tr></thead><tbody>
        ${[...porMotivo.entries()].sort((a, b) => b[1] - a[1]).map(([k, u]) => `<tr data-motivo="${esc(k)}"><td data-col="Motivo">${esc(k)}</td><td data-col="Unidades" class="num">${cant(u)}</td><td data-col="Costo" class="num">${costoDe(u)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="field-note">Sin descartes en el periodo.</p>'}
      <h4 class="activos-subtitulo">Descartes y conteos</h4>
      ${movs.length ? `<div class="cocina-tabla-cont"><table class="cocina-tabla mermas-movs"><thead><tr><th>Cuándo</th><th>Tipo</th><th class="num">Cantidad</th><th>Motivo</th><th>Quién</th></tr></thead><tbody>
        ${movs.map(m => `<tr><td data-col="Cuándo">${fechaHora(m.created_at)}</td><td data-col="Tipo">${esc(TIPOS[m.tipo] || m.tipo)}</td><td data-col="Cantidad" class="num">${num(m.cantidad) > 0 ? '+' : ''}${cant(m.cantidad)}</td><td data-col="Motivo">${esc(m.motivo || '—')}</td><td data-col="Quién">${esc(quien(m.user_id))}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="field-note">Sin descartes ni conteos en el periodo.</p>'}`;
  }

  // descargar (CSV, al navegador)
  $('mermasDescargar').addEventListener('click', () => {
    if (!esAdmin()) return;
    if (!mermas.clave || mermas.error) { aviso('Espera a que cargue la merma del periodo.'); return; }
    const c = v => { const t = String(v ?? ''); return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const n2 = v => (v === null || v === undefined ? '' : r2(v).toFixed(2));
    const L = [['Mermas', `${fecha(mermas.desde)} al ${fecha(mermas.hasta)}`],
      ['Receta', 'Producido', 'Vendido', 'Consumo', 'Descartado', 'Faltante por conteo', 'Sobrante por conteo', '% merma', 'Costo por unidad (Bs)', 'Costo descartado (Bs)', 'Costo faltante (Bs)', 'Costo perdido (Bs)', 'Costo incompleto']];
    mermas.filas.forEach(f => { const p = pctMerma(f); L.push([f.nombre, num(f.producido), num(f.vendido), num(f.consumo), num(f.descartado), num(f.faltante_conteo), num(f.sobrante_conteo), p === null ? '' : p.toFixed(1), n2(f.costo_unitario), n2(f.costo_descartado), n2(f.costo_faltante), n2(perdido(f)), f.costo_incompleto ? 'sí' : 'no']); });
    L.push([]);
    L.push(['El costo es el de hoy (precios actuales de los insumos): sirve para dimensionar la pérdida, no es contabilidad.']);
    const csv = '\ufeff' + L.map(f => f.map(c).join(',')).join('\r\n');
    const nombre = `mermas-${mermas.desde}_${mermas.hasta}.csv`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = nombre; a.click();
    URL.revokeObjectURL(url);
    aviso(`Descargando ${nombre}`);
  });
  // abrir Mermas con un periodo (desde el Informe financiero o la campana)
  function abrirMermas(desde, hasta) {
    if (!esAdmin()) return;
    const h = hoy(), ym = h.slice(0, 7);
    const per = desde === `${ym}-01` && (hasta === h || hasta === finDeMes(ym)) ? 'mes'
      : desde === `${mesAntes(ym)}-01` && hasta === finDeMes(mesAntes(ym)) ? 'anterior' : 'rango';
    $('mermasPeriodo').value = per;
    if (per === 'rango') { $('mermasDesde').value = desde; $('mermasHasta').value = hasta > h ? h : hasta; }
    abrir('mermas');
  }

  // ---------------- alertas del administrador (campana 🔔) ----------------
  // consulta liviana (solo lotes activos que vencen hasta mañana) al entrar el administrador; al abrir
  // la pestaña y tras cada acción se usan los lotes recién leídos. Sin consultas periódicas.
  let alerta = { vencidos: [], porVencer: [] };
  let mermaAlta = []; // recetas con merma alta en los últimos 7 días (las 3 peores)
  async function revisarMermaSemana() {
    if (!esAdmin()) { mermaAlta = []; return; }
    try {
      const h = hoy();
      const filas = await leerMermas(sumarDias(h, -6), h);
      mermaAlta = filas.filter(esAlta).sort((a, b) => pctMerma(b) - pctMerma(a)).slice(0, 3);
    } catch (err) { /* sin conexión o error: se mantiene lo último */ }
    if (window.kmAprobaciones && window.kmAprobaciones.calcularAlertas) window.kmAprobaciones.calcularAlertas();
  }
  function calcularDesde(lista) {
    const h = hoy(), m = sumarDias(h, 1);
    alerta = { vencidos: lista.filter(l => l.vence < h), porVencer: lista.filter(l => l.vence === h || l.vence === m) };
    if (window.kmAprobaciones && window.kmAprobaciones.calcularAlertas) window.kmAprobaciones.calcularAlertas();
  }
  // ---------------- vendido sin stock registrado (solo administrador) ----------------
  // stock_descuentos_pedido de los últimos 7 días con lote nulo, sumado por (pedido, receta): solo
  // lo que queda con saldo > 0 (las filas negativas cancelan faltantes de un pedido editado o anulado)
  let sinStock = []; // [{ pedido_id, numero, receta_id, nombre, unidades }]
  async function revisarSinStock() {
    if (!esAdmin()) { sinStock = []; return; }
    try {
      const desde = new Date(Date.now() - 7 * 86400000).toISOString();
      const { data, error } = await conLimite(sb().from('stock_descuentos_pedido').select('pedido_id,receta_id,cantidad,created_at').is('lote_id', null).gte('created_at', desde));
      if (error) throw error;
      const suma = new Map();
      (data || []).forEach(f => { const k = f.pedido_id + '|' + f.receta_id; suma.set(k, (suma.get(k) || 0) + num(f.cantidad)); });
      const con = [...suma.entries()].map(([k, u]) => { const [pedido_id, receta_id] = k.split('|'); return { pedido_id, receta_id, unidades: Math.round(u * 100) / 100 }; }).filter(x => x.unidades > 0);
      const numeros = new Map(), nombres = new Map();
      if (con.length) {
        const ped = [...new Set(con.map(x => x.pedido_id))];
        const faltan = [...new Set(con.map(x => x.receta_id))].filter(id => !recetas.some(r => r.id === id) && !nombresSueltos.has(id));
        const [rp, rr] = await Promise.all([
          conLimite(sb().from('pedidos').select('id,numero_pedido').in('id', ped)),
          faltan.length ? conLimite(sb().from('recetas').select('id,nombre').in('id', faltan)) : Promise.resolve({ data: [] }),
        ]);
        if (!rp.error) (rp.data || []).forEach(p => numeros.set(p.id, p.numero_pedido));
        if (!rr.error) (rr.data || []).forEach(r => nombres.set(r.id, r.nombre));
      }
      sinStock = con.map(x => ({ ...x, numero: numeros.get(x.pedido_id) ?? null, nombre: nombres.get(x.receta_id) || nombreReceta(x.receta_id) }))
        .sort((a, b) => (b.numero ?? 0) - (a.numero ?? 0) || a.nombre.localeCompare(b.nombre));
    } catch (err) { /* sin conexión: se mantiene lo último */ }
    pintarSinStock();
    if (window.kmAprobaciones && window.kmAprobaciones.calcularAlertas) window.kmAprobaciones.calcularAlertas();
  }
  const resumenSinStock = () => ({ unidades: Math.round(sinStock.reduce((a, x) => a + x.unidades, 0) * 100) / 100, pedidos: new Set(sinStock.map(x => x.pedido_id)).size });
  function pintarSinStock() {
    const cont = $('cocinaSinStock');
    if (!cont) return;
    if (!esAdmin() || !sinStock.length) { cont.innerHTML = ''; cont.dataset.html = ''; return; }
    const r = resumenSinStock();
    const html = `<section class="cocina-sin-stock" id="cocinaSinStockTarjeta" tabindex="-1" aria-labelledby="cocinaSinStockTit">
        <h3 id="cocinaSinStockTit">⚠ Vendido sin stock registrado: ${cant(r.unidades)} ${r.unidades === 1 ? 'unidad' : 'unidades'} en ${r.pedidos} ${r.pedidos === 1 ? 'pedido' : 'pedidos'} (últimos 7 días)</h3>
        <ul>${sinStock.map(x => `<li data-sin-stock="${esc(x.pedido_id)}|${esc(x.receta_id)}"><span>${esc(x.nombre)}</span><b>${cant(x.unidades)}</b><small>${x.numero !== null ? `Pedido #${esc(x.numero)}` : 'Pedido'}</small></li>`).join('')}</ul>
        <p class="field-note">Pasa cuando se entrega algo y nadie registró la producción. Registra la producción o corrige el conteo para que el stock cuadre.</p>
      </section>`;
    // si no cambió, no se redibuja (así no se pierde el foco que deja "Ver")
    if (cont.dataset.html !== html) { cont.innerHTML = html; cont.dataset.html = html; }
  }
  function verSinStock() {
    abrir('historial');
    const t = $('cocinaSinStockTarjeta');
    if (t) { t.scrollIntoView({ block: 'start' }); t.focus({ preventScroll: true }); }
  }

  async function revisarAlertas(conLeido) {
    if (!esAdmin()) { alerta = { vencidos: [], porVencer: [] }; mermaAlta = []; sinStock = []; return; }
    revisarMermaSemana();
    revisarSinStock();
    if (conLeido && cargado) { calcularDesde(lotes); return; }
    try {
      const { data, error } = await conLimite(sb().from('stock_lotes').select('id,receta_id,ubicacion,vence').eq('estado', 'activo').lte('vence', sumarDias(hoy(), 1)));
      if (error) throw error;
      if ((data || []).length && !recetas.length) {
        const r = await conLimite(sb().from('recetas').select('id,nombre').in('id', [...new Set(data.map(l => l.receta_id))]));
        if (!r.error) nombresSueltos = new Map((r.data || []).map(x => [x.id, x.nombre]));
      }
      calcularDesde(data || []);
    } catch (err) { /* sin conexión: se mantiene lo último */ }
  }
  function alertasCampana() {
    if (!esAdmin()) return [];
    const h = hoy();
    const linea = l => `${nombreReceta(l.receta_id)} (${LUGARES[l.ubicacion] || ''}): ${l.vence < h ? `venció el ${fecha(l.vence)}` : l.vence === h ? 'vence hoy' : 'vence mañana'}`;
    const ir = { texto: 'Ver stock', hacer: () => abrir('stock') };
    const r = [];
    const v = alerta.vencidos, p = alerta.porVencer;
    if (v.length) r.push({ id: 'stock-vencidos', icono: '🥐', texto: `${v.length === 1 ? '1 lote vencido' : `${v.length} lotes vencidos`} sin retirar.`, lista: v.slice(0, 10).map(linea), mas: Math.max(0, v.length - 10), acciones: [ir] });
    if (mermaAlta.length) {
      const h7 = sumarDias(h, -6);
      r.push({ id: 'merma-alta', icono: '📉', texto: `Merma alta esta semana: ${mermaAlta.map(f => `${f.nombre} (${pctTexto(pctMerma(f))})`).join(', ')}.`,
        acciones: [{ texto: 'Ver mermas', hacer: () => abrirMermas(h7, h) }] });
    }
    if (sinStock.length) {
      const t = resumenSinStock();
      r.push({ id: 'sin-stock', icono: '🥐', texto: `Se vendió sin stock registrado: ${cant(t.unidades)} ${t.unidades === 1 ? 'unidad' : 'unidades'} en ${t.pedidos} ${t.pedidos === 1 ? 'pedido' : 'pedidos'} (últimos 7 días).`,
        lista: sinStock.slice(0, 10).map(x => `${x.nombre}: ${cant(x.unidades)} · ${x.numero !== null ? `Pedido #${x.numero}` : 'Pedido'}`), mas: Math.max(0, sinStock.length - 10),
        acciones: [{ texto: 'Ver', hacer: verSinStock }] });
    }
    if (p.length) r.push({ id: 'stock-por-vencer', icono: '🥐', texto: `${p.length === 1 ? '1 lote vence' : `${p.length} lotes vencen`} hoy o mañana.`, lista: p.slice(0, 10).map(linea), mas: Math.max(0, p.length - 10), acciones: [ir] });
    return r;
  }

  // ---------------- stock automático: línea informativa (todos) y Configuración › Cocina hoy (admin) ----------------
  function pintarLineaAuto() {
    const on = conSesion() && stockAuto().activo;
    vista.querySelectorAll('[data-stock-auto]').forEach(p => { p.hidden = !on; });
  }
  const FECHA_HORA = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const TEXTO_ENCENDER = 'Desde ahora, cada vez que un pedido se marque como entregado, el stock de vitrina se descontará solo (primero el lote que vence antes). Solo cuentan los pedidos creados desde este momento y solo los productos con meta en Cocina hoy › Metas. Si no hay stock registrado, la venta sigue igual y te avisamos. Si anulas un pedido o lo pasas a no entregado, el stock vuelve.';
  const TEXTO_APAGAR = 'Los pedidos nuevos dejan de descontar. Los ya descontados siguen igual.';
  function pintarConfigStock() {
    const sec = $('configStockAuto');
    if (!sec) return;
    sec.hidden = !esAdmin();
    if (!esAdmin()) return;
    const e = stockAuto();
    $('stockAutoInterruptor').checked = e.activo;
    $('stockAutoDesde').textContent = e.activo && e.desde ? `Activo desde: ${FECHA_HORA.format(new Date(e.desde))}` : '';
  }
  const estadoConfig = (t, tipo) => { const el = $('stockAutoEstado'); if (el) { el.textContent = t || ''; el.className = 'config-negocio-estado' + (tipo ? ' ' + tipo : ''); } };
  const vStockAuto = window.kmVentanas.crear('stockAutoConfirmar', 'Stock automático', '<p id="stockAutoTexto" class="stock-auto-texto"></p><p class="cocina-estado" id="stockAutoConfEstado" role="alert"></p>',
    '<button type="button" class="btn btn-ghost caja-btn-tactil" data-ventana-cerrar>Cancelar</button><button type="button" class="btn btn-primary caja-btn-tactil" id="stockAutoSi">Encender</button>',
    { clase: 'cocina-ventana', sinCerrarFuera: true });
  let quiereActivo = null;
  if ($('stockAutoInterruptor')) {
    $('stockAutoInterruptor').addEventListener('change', e => {
      if (!esAdmin()) return;
      quiereActivo = e.target.checked;
      e.target.checked = stockAuto().activo; // cambia solo si confirmas y la base lo acepta
      $('stockAutoConfirmarTitulo').textContent = quiereActivo ? 'Encender el stock automático' : 'Apagar el stock automático';
      $('stockAutoTexto').textContent = quiereActivo ? TEXTO_ENCENDER : TEXTO_APAGAR;
      $('stockAutoSi').textContent = quiereActivo ? 'Encender' : 'Apagar';
      estado('stockAutoConfEstado', '');
      estadoConfig('');
      vStockAuto.abrir();
    });
    $('stockAutoSi').addEventListener('click', async () => {
      if (!esAdmin() || quiereActivo === null) return;
      ocupado(vStockAuto, true);
      estado('stockAutoConfEstado', 'Guardando…');
      try {
        await rpc('configurar_stock_auto', { p_activo: quiereActivo });
        if (window.kmNegocio) await window.kmNegocio.cargar(); // el estado real (y "desde") lo da la base
        vStockAuto.cerrar();
        pintarConfigStock();
        estadoConfig(quiereActivo ? '✓ Encendido: los pedidos entregados descuentan el stock.' : `✓ Apagado. ${TEXTO_APAGAR}`, 'ok');
      } catch (err) {
        estado('stockAutoConfEstado', textoError(err), 'error');
      } finally { ocupado(vStockAuto, false); }
    });
  }
  if ($('btnConfiguracion')) $('btnConfiguracion').addEventListener('click', () => { estadoConfig(''); pintarConfigStock(); if (esAdmin() && window.kmNegocio) window.kmNegocio.cargar(); });
  document.addEventListener('km:negocio', () => { pintarConfigStock(); pintarLineaAuto(); });

  // ---------------- arranque ----------------
  const tab = document.querySelector('.tab-btn[data-view="cocinahoy"]');
  function abrir(s) {
    if (tab && !vista.classList.contains('active')) tab.click();
    cambiarSub(s || 'hoy');
  }
  if (tab) tab.addEventListener('click', () => { if (conSesion()) { pintar(); cargar(); } });
  document.addEventListener('km:rol', () => {
    recetas = []; nombresSueltos = new Map(); config = new Map(); lotes = []; agotadosHoy = []; movimientos = []; cargado = false; errorCarga = '';
    alerta = { vencidos: [], porVencer: [] }; mermaAlta = []; sinStock = [];
    mermas = { clave: '', filas: [], error: '', desde: '', hasta: '' }; $('mermasPeriodo').value = 'mes'; $('mermasCuerpo').innerHTML = '';
    [vProduje, vAccion, vCierre, vMerma, vStockAuto].forEach(v => v.cerrar());
    cambiarSub('hoy');
    pintar();
    pintarConfigStock();
    if (esAdmin()) revisarAlertas(false);
    if (vista.classList.contains('active') && conSesion()) cargar();
  });

  window.kmCocinaHoy = { cargar, abrir, alertas: alertasCampana, abrirMermas, verSinStock, leerMermas: (d, h) => (esAdmin() ? leerMermas(d, h) : Promise.resolve([])) };
  pintar();
})();
