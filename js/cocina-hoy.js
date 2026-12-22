// =========================================================
//  COCINA HOY: producción del día y stock por lotes (SIN costos; todos los roles con sesión)
//  Tablas produccion_config (metas y duraciones), stock_lotes y stock_movimientos. Nadie escribe
//  directo en los lotes: todo pasa por las funciones de la base (registrar_lote, sacar_de_lote,
//  ajustar_lote, pasar_a_congelado, descongelar_lote), que validan y dejan el movimiento. Tras
//  cada acción se vuelven a leer los lotes: la base manda, la app no calcula cantidades sola.
//  Sub-pestañas: Hoy (meta y lo que falta), Stock (lotes por lugar, por vencimiento), Historial y
//  Metas (solo administrador; permiso "stockAdmin" de js/roles.js; la base igual lo exige).
//  De las recetas se leen SOLO id, nombre, categoría, porciones, disponible_caja y deleted_at:
//  nunca márgenes, costos ni precios. Sin refrescos automáticos: "↻ Actualizar" y tras cada acción.
//  Fechas: el "hoy" de la app (kmApp.hoy, hora de Bolivia). En la consola no se escriben
//  cantidades ni nombres. Lotes vencidos o que vencen hoy/mañana van a la campana 🔔 (administrador).
// =========================================================
(function () {
  'use strict';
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
  const LUGARES = { vitrina: 'Vitrina', refrigerado: 'Refrigerado', congelado: 'Congelado' };
  const TIPOS = { produccion: 'Producción', vendido: 'Vendido', consumo: 'Consumo interno', descarte: 'Descarte', ajuste: 'Conteo', a_congelado: 'Pasó a congelado', desde_congelado: 'Descongelado' };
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
    </nav>
    <p class="cocina-error" id="cocinaError" role="alert" hidden></p>
    <section class="cocina-subview active" id="cocinaview-hoy">
      <div id="cocinaBannerVencidos"></div>
      <p class="cocina-resumen" id="cocinaResumen" role="status"></p>
      <div class="cocina-tarjetas" id="cocinaTarjetas"></div>
    </section>
    <section class="cocina-subview" id="cocinaview-stock">
      <div class="view-toolbar cocina-stock-toolbar">
        <button type="button" class="btn btn-primary caja-btn-tactil" id="cocinaCierre">Contar al cierre</button>
        <label class="cocina-interruptor"><input type="checkbox" id="cocinaVerAgotados"> Ver agotados de hoy</label>
      </div>
      <div id="cocinaStock"></div>
    </section>
    <section class="cocina-subview" id="cocinaview-historial">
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
    </section>`;

  function mostrarError() { const e = $('cocinaError'); e.textContent = errorCarga ? `No se pudo leer: ${errorCarga}` : ''; e.hidden = !errorCarga; }
  function pintar() {
    if (!conSesion()) { ['cocinaTarjetas', 'cocinaStock', 'cocinaHistorial', 'cocinaMetas', 'cocinaDescartes', 'cocinaBannerVencidos'].forEach(id => { $(id).innerHTML = ''; }); $('cocinaResumen').textContent = ''; return; }
    vista.querySelectorAll('[data-cocinaview="historial"],[data-cocinaview="metas"]').forEach(b => { b.hidden = !esAdmin(); });
    if (!esAdmin() && (sub === 'historial' || sub === 'metas')) cambiarSub('hoy');
    mostrarError();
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
    if ((s === 'historial' || s === 'metas') && !esAdmin()) s = 'hoy';
    sub = s;
    vista.querySelectorAll('[data-cocinaview]').forEach(b => b.classList.toggle('active', b.dataset.cocinaview === s));
    vista.querySelectorAll('.cocina-subview').forEach(x => x.classList.toggle('active', x.id === 'cocinaview-' + s));
    if (s === 'historial') cargarHistorial();
    if (s === 'metas') pintarMetas();
  }
  vista.querySelectorAll('[data-cocinaview]').forEach(b => b.addEventListener('click', () => cambiarSub(b.dataset.cocinaview)));
  $('cocinaRecargar').addEventListener('click', cargar);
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
      falla(textoError(err));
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
          const { data, error } = await conLimite(sb().from('stock_movimientos').select('id,lote_id,receta_id,tipo,cantidad,motivo,user_id,created_at').gte('created_at', desde).order('created_at', { ascending: false }).range(i, i + 999));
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
        <tbody>${lista.slice(0, mostrarHasta).map(m => `<tr data-tipo="${esc(m.tipo)}"><td data-col="Cuándo">${fechaHora(m.created_at)}</td><td data-col="Receta">${esc(nombreReceta(m.receta_id))}</td><td data-col="Tipo">${esc(TIPOS[m.tipo] || m.tipo)}</td><td data-col="Cantidad" class="num">${num(m.cantidad) > 0 ? '+' : ''}${cant(m.cantidad)}</td><td data-col="Motivo">${esc(m.motivo || '—')}</td><td data-col="Quién">${esc(quien(m.user_id))}</td></tr>`).join('')}</tbody>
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

  // ---------------- alertas del administrador (campana 🔔) ----------------
  // consulta liviana (solo lotes activos que vencen hasta mañana) al entrar el administrador; al abrir
  // la pestaña y tras cada acción se usan los lotes recién leídos. Sin consultas periódicas.
  let alerta = { vencidos: [], porVencer: [] };
  function calcularDesde(lista) {
    const h = hoy(), m = sumarDias(h, 1);
    alerta = { vencidos: lista.filter(l => l.vence < h), porVencer: lista.filter(l => l.vence === h || l.vence === m) };
    if (window.kmAprobaciones && window.kmAprobaciones.calcularAlertas) window.kmAprobaciones.calcularAlertas();
  }
  async function revisarAlertas(conLeido) {
    if (!esAdmin()) { alerta = { vencidos: [], porVencer: [] }; return; }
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
    if (p.length) r.push({ id: 'stock-por-vencer', icono: '🥐', texto: `${p.length === 1 ? '1 lote vence' : `${p.length} lotes vencen`} hoy o mañana.`, lista: p.slice(0, 10).map(linea), mas: Math.max(0, p.length - 10), acciones: [ir] });
    return r;
  }

  // ---------------- arranque ----------------
  const tab = document.querySelector('.tab-btn[data-view="cocinahoy"]');
  function abrir(s) {
    if (tab && !vista.classList.contains('active')) tab.click();
    cambiarSub(s || 'hoy');
  }
  if (tab) tab.addEventListener('click', () => { if (conSesion()) { pintar(); cargar(); } });
  document.addEventListener('km:rol', () => {
    recetas = []; nombresSueltos = new Map(); config = new Map(); lotes = []; agotadosHoy = []; movimientos = []; cargado = false; errorCarga = '';
    alerta = { vencidos: [], porVencer: [] };
    [vProduje, vAccion, vCierre].forEach(v => v.cerrar());
    cambiarSub('hoy');
    pintar();
    if (esAdmin()) revisarAlertas(false);
    if (vista.classList.contains('active') && conSesion()) cargar();
  });

  window.kmCocinaHoy = { cargar, abrir, alertas: alertasCampana };
  pintar();
})();
