// =========================================================
//  PRODUCCIÓN (solo administrador: muestra costos)
//  Sub-pestañas: "Reventa y empaque" (productos_reventa), "Paquetes" (paquetes + paquete_items,
//  guardados con la función guardar_paquete_completo) y "Planes" (contenido en js/planes.js, que
//  usa lo de acá mediante window.kmProduccion).
//  - Nada se borra: "Enviar a la papelera" pone deleted_at y "Restaurar" lo vuelve a null.
//  - Costo por porción de las recetas: sale de app.js (window.kmApp.recetasParaProduccion, que usa
//    calcReceta), no se recalcula acá.
//  - Porcentajes: en la base de Configuración › Ganancia (sobre el costo o sobre el precio), con el
//    piso y el techo generales (sin ellos no hay color ni alerta). Fórmulas: window.kmMargenes
//    (definidas una sola vez en app.js). El margen_pct que se GUARDA en productos y paquetes sigue
//    siendo sobre el precio, como siempre (no se reescriben esos datos).
// =========================================================
(function () {
  'use strict';

  const vista = document.getElementById('view-produccion');
  if (!vista) return;

  // ---------------- márgenes (definidos una sola vez en app.js) ----------------
  const M = window.kmMargenes;
  const { margenSobrePrecio, precioSugerido, nivelMargen } = M; // margenSobrePrecio: solo para lo que se guarda
  const porcentaje = (precio, costo) => M.porcentaje(precio, costo); // lo que se muestra, en la base elegida
  const etiquetaPct = () => (M.base() === 'precio' ? 'margen sobre precio' : 'ganancia sobre costo');
  // "Ganancia baja (menos de +40 % sobre costo)" / "Ganancia alta (más de +60 %…)"
  function alertaRango(n) {
    const { piso, techo } = M.limites(null);
    if (n === 'bajo') return `Ganancia baja (menos de ${M.texto(M.enBase(piso))} ${etiquetaPct()})`;
    if (n === 'alto') return `Ganancia alta (más de ${M.texto(M.enBase(techo))} ${etiquetaPct()})`;
    return '';
  }
  function notaMargen() {
    const { piso, techo } = M.limites(null);
    const rango = [piso !== null ? `mínimo ${M.texto(M.enBase(piso))}` : '', techo !== null ? `máximo ${M.texto(M.enBase(techo))}` : ''].filter(Boolean).join(', ');
    return `Porcentajes: ${etiquetaPct()}${rango ? ` (${rango})` : ' (sin mínimo ni máximo: Configuración › Ganancia)'}. El precio sugerido apunta a ${M.texto(M.MARGEN_OBJETIVO)} y se redondea hacia arriba a Bs 0,50.`;
  }
  const V = window.kmVigencia; // vigencia de precios (misma regla que Insumos)
  // costo de un producto de reventa: SIEMPRE con la función central de app.js (manual o desde su
  // insumo, con el precio actual). La vigencia de uno con insumo es la del insumo.
  const infoCosto = r => window.kmCostoReventaInfo(r);
  const vigCosto = r => infoCosto(r).vigencia;
  // insumos (de las recetas) y productos de reventa con precio/costo por revisar en una lista de ítems
  function porRevisarDeItems(items, recetasMap) {
    const vistos = new Set(), lista = [];
    items.forEach(it => {
      if (it.recetaId) {
        const r = recetasMap.get(it.recetaId);
        (r && r.porRevisar || []).forEach(x => { if (!vistos.has('i' + x.insumoId)) { vistos.add('i' + x.insumoId); lista.push({ nombre: x.nombre, estado: x.estado, texto: x.texto }); } });
      } else if (it.reventaId && !vistos.has('v' + it.reventaId)) {
        const p = reventa.find(x => x.id === it.reventaId) || reventaExtra.get(it.reventaId);
        if (p) { const e = vigCosto(p); if (V.porRevisar(e)) { vistos.add('v' + it.reventaId); lista.push({ nombre: `${p.nombre} (reventa)`, estado: e.estado, texto: e.texto }); } }
      }
    });
    return lista;
  }
  function avisoPorRevisarHTML(lista) {
    if (!lista.length) return '';
    return `<div class="vig-aviso" role="status"><b>⚠ Precios por revisar en este paquete</b><ul>${lista.map(x => `<li>${esc(x.nombre)} — ${V.etiqueta[x.estado]}: ${esc(x.texto)}</li>`).join('')}</ul><span class="cell-muted">El costo se calcula igual, pero estos precios pueden no estar al día.</span></div>`;
  }
  const TIEMPO_LIMITE_MS = 15000;
  const CATEGORIAS_SUGERIDAS = ['Bebidas', 'Extras', 'Empaque', 'Otros'];

  // ---------------- utilidades ----------------
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function money(n) {
    if (!isFinite(n)) n = 0;
    return 'Bs ' + Number(n).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function pct(m) { return m === null || !isFinite(m) ? '—' : `${m.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`; }
  function num(v) {
    const s = String(v ?? '').trim().replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    return isFinite(n) ? n : NaN;
  }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function fechaCorta(iso) { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; }
  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function aviso(msg) {
    if (!toastEl) return;
    if (window.kmTextoTecnicoDePermiso && window.kmTextoTecnicoDePermiso(msg)) msg = 'No tienes permiso para hacer esto.';
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }
  function esAdmin() { return !!(window.KM_ROL && window.KM_ROL.rol === 'administrador'); }
  // enviar a la papelera: se valida el permiso en el código, no solo ocultando el botón
  function puedeEliminar() {
    if (window.kmRoles && window.kmRoles.tiene('eliminar')) return true;
    aviso('No tienes permiso para hacer esto.');
    return false;
  }
  function sb() { return window.supabaseClient; }
  function conTiempoLimite(promesa, ms) {
    let t;
    const limite = new Promise((_, rechazar) => {
      t = setTimeout(() => rechazar(new Error('La base no respondió a tiempo. Revisa tu conexión e intenta de nuevo.')), ms || TIEMPO_LIMITE_MS);
    });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  async function ejecutar(consulta) {
    const { data, error } = await conTiempoLimite(consulta);
    if (error) throw error;
    return data;
  }
  function badgeMargen(m, sinCosto) {
    if (sinCosto) return '<span class="prod-margen prod-margen-sin">Sin costo</span>';
    const n = nivelMargen(m);
    return `<span class="prod-margen prod-margen-${n}" title="${etiquetaPct()}">${m === null || m === undefined ? 'Sin precio' : M.texto(m)}</span>`;
  }

  // ---------------- datos ----------------
  let reventa = [];          // productos_reventa sin deleted_at
  let reventaExtra = new Map(); // los que un paquete usa pero están en la papelera (solo para costo)
  let paquetes = [];         // paquetes sin deleted_at, cada uno con .items
  let cargado = false;
  let errorCarga = '';

  const filaAReventa = f => ({
    id: f.id, nombre: f.nombre || '', categoria: f.categoria || '', costo: Number(f.costo) || 0,
    precioVenta: f.precio_venta === null || f.precio_venta === undefined ? null : Number(f.precio_venta),
    proveedor: f.proveedor || '', notas: f.notas || '', activo: f.activo !== false, deletedAt: f.deleted_at || null,
    disponibleCaja: !!f.disponible_caja, cajaConfirmado: !!f.disponible_caja,
    costoFecha: f.costo_fecha ? String(f.costo_fecha).slice(0, 10) : null,
    costoHasta: f.costo_vigente_hasta ? String(f.costo_vigente_hasta).slice(0, 10) : null,
    insumoId: f.insumo_id || null, insumoUnidad: f.insumo_unidad || null,
    insumoCantidad: f.insumo_cantidad === null || f.insumo_cantidad === undefined ? null : Number(f.insumo_cantidad),
  });
  const filaAPaquete = (f, items) => ({
    id: f.id, nombre: f.nombre || '', descripcion: f.descripcion || '',
    precioVenta: f.precio_venta === null || f.precio_venta === undefined ? null : Number(f.precio_venta),
    cupo: f.cupo === null || f.cupo === undefined ? null : Number(f.cupo),
    fechaEvento: f.fecha_evento || '', notas: f.notas || '', activo: f.activo !== false, deletedAt: f.deleted_at || null,
    items: items.filter(i => i.paquete_id === f.id).sort((a, b) => (a.posicion || 0) - (b.posicion || 0))
      .map(i => ({ recetaId: i.receta_id || null, reventaId: i.producto_reventa_id || null, cantidad: Number(i.cantidad) || 0 })),
  });

  async function cargar() {
    if (!esAdmin() || !sb()) return;
    errorCarga = '';
    try {
      const [rv, pq] = await Promise.all([
        ejecutar(sb().from('productos_reventa').select('*').is('deleted_at', null).order('nombre')),
        ejecutar(sb().from('paquetes').select('*').is('deleted_at', null).order('nombre')),
      ]);
      const ids = (pq || []).map(p => p.id);
      const items = ids.length ? (await ejecutar(sb().from('paquete_items').select('*').in('paquete_id', ids))) || [] : [];
      reventa = (rv || []).map(filaAReventa);
      paquetes = (pq || []).map(p => filaAPaquete(p, items));
      // costos de productos de reventa que un paquete usa pero ya no están en la lista (papelera)
      const faltan = [...new Set(items.map(i => i.producto_reventa_id).filter(id => id && !reventa.some(r => r.id === id)))];
      reventaExtra = new Map();
      if (faltan.length) ((await ejecutar(sb().from('productos_reventa').select('*').in('id', faltan))) || []).forEach(f => reventaExtra.set(f.id, filaAReventa(f)));
      cargado = true;
      // Caja y Pedidos venden reventa y paquetes: que vean los cambios
      if (window.kmApp && window.kmApp.recargarCatalogo) window.kmApp.recargarCatalogo().catch(() => {});
    } catch (err) {
      console.warn('Producción: no se pudo cargar', err);
      errorCarga = kmTextoError(err);
    }
    renderTodo();
  }

  // recetas y su costo por porción (desde app.js)
  function recetasCosto() {
    try { return (window.kmApp && window.kmApp.recetasParaProduccion) ? window.kmApp.recetasParaProduccion() : []; }
    catch (err) { console.warn('Producción: no se pudo leer el costo de las recetas', err); return []; }
  }
  function infoItem(it, recetasMap) {
    if (it.recetaId) {
      const r = recetasMap.get(it.recetaId);
      return r
        ? { nombre: r.nombre, grupo: 'Mis productos', costo: r.costoPorcion || 0, incompleto: r.incompleto, sinPrecioVenta: !!r.sinPrecioVenta }
        : { nombre: '(receta eliminada)', grupo: 'Mis productos', costo: 0, incompleto: true, sinPrecioVenta: false };
    }
    const p = reventa.find(x => x.id === it.reventaId) || reventaExtra.get(it.reventaId);
    const ic = p ? infoCosto(p) : null;
    return p
      ? { nombre: p.nombre + (p.deletedAt ? ' (en la papelera)' : (p.activo ? '' : ' (inactivo)')), grupo: 'Reventa y empaque', costo: ic.costo, incompleto: ic.incompleto }
      : { nombre: '(producto no encontrado)', grupo: 'Reventa y empaque', costo: 0, incompleto: true };
  }
  function costoPaquete(items, recetasMap) {
    return items.reduce((s, it) => s + infoItem(it, recetasMap).costo * (Number(it.cantidad) || 0), 0);
  }
  function textoCupo(cupo) { return cupo ? `Caben ${cupo} paquete${cupo === 1 ? '' : 's'}` : 'Sin límite'; }

  // ---------------- estructura ----------------
  vista.innerHTML = `
    <div class="view-toolbar">
      <h2 class="caja-titulo">🏭 Producción</h2>
      <button type="button" class="btn btn-ghost empuja-derecha" id="prodRecargar">↻ Actualizar</button>
    </div>
    <nav class="subtabs" id="subtabsProduccion">
      <button class="subtab-btn active" data-prodview="reventa">🥤 Reventa y empaque</button>
      <button class="subtab-btn" data-prodview="paquetes">🎁 Paquetes</button>
      <button class="subtab-btn" data-prodview="planes">🗓 Planes</button>
    </nav>
    <p class="prod-nota" id="prodNotaMargen"></p>
    <p class="usuarios-error" id="prodError" hidden></p>

    <section class="prod-subview active" id="prodview-reventa">
      <div class="view-toolbar">
        <button type="button" class="btn btn-primary" id="prodNuevoReventa">+ Nuevo producto</button>
        <input type="search" id="prodBuscarReventa" class="prod-buscar" placeholder="Buscar producto..." autocomplete="off">
        <select id="prodFiltroCategoria" aria-label="Filtrar por categoría"><option value="">Todas las categorías</option></select>
        <button type="button" class="btn btn-ghost empuja-derecha" id="prodAyudaReventa" title="Ayuda">❓ Ayuda</button>
        <button type="button" class="btn btn-ghost" id="prodPapeleraReventa">🗑 Papelera</button>
      </div>
      <div class="table-wrap">
        <table class="data-table prod-tabla" id="prodTablaReventa">
          <thead><tr><th>Producto</th><th>Categoría</th><th>Proveedor</th><th class="num">Costo</th><th class="num">Precio</th><th>Ganancia %</th><th>Estado</th><th>Caja</th><th class="col-actions">Acciones</th></tr></thead>
          <tbody id="prodTbodyReventa"></tbody>
        </table>
        <p class="empty-state" id="prodVacioReventa" hidden></p>
      </div>
    </section>

    <section class="prod-subview" id="prodview-paquetes">
      <div class="view-toolbar">
        <button type="button" class="btn btn-primary" id="prodNuevoPaquete">+ Nuevo paquete</button>
        <input type="search" id="prodBuscarPaquete" class="prod-buscar" placeholder="Buscar paquete..." autocomplete="off">
        <select id="prodFiltroPaquetes" aria-label="Mostrar"><option value="activos">Solo activos</option><option value="todos">Todos</option></select>
        <button type="button" class="btn btn-ghost empuja-derecha" id="prodPapeleraPaquetes">🗑 Papelera</button>
      </div>
      <div class="table-wrap">
        <table class="data-table prod-tabla" id="prodTablaPaquetes">
          <thead><tr><th>Paquete</th><th>Fecha del evento</th><th>Cupo</th><th class="num">Costo</th><th class="num">Precio</th><th>Ganancia %</th><th>Estado</th><th class="col-actions">Acciones</th></tr></thead>
          <tbody id="prodTbodyPaquetes"></tbody>
        </table>
        <p class="empty-state" id="prodVacioPaquetes" hidden></p>
      </div>
    </section>

    <section class="prod-subview" id="prodview-planes"></section>`;

  // ---------------- ventanas ----------------
  function crearModal(id, titulo, cuerpo, pie, grande) {
    const m = document.createElement('div');
    m.className = 'modal-backdrop prod-modal';
    m.id = id;
    m.hidden = true;
    m.innerHTML = `
      <div class="modal ${grande ? 'modal-lg' : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}Titulo">
        <div class="modal-header"><h2 id="${id}Titulo">${titulo}</h2>
          <button type="button" class="btn btn-ghost btn-sm" data-prod-cerrar="${id}" aria-label="Cerrar">✕</button></div>
        <div class="prod-modal-cuerpo">${cuerpo}</div>
        <div class="modal-footer prod-modal-pie">${pie}</div>
      </div>`;
    document.body.appendChild(m);
    return m;
  }
  function abrirModal(id) {
    const m = document.getElementById(id);
    m.querySelectorAll('.auth-error').forEach(p => { p.hidden = true; p.textContent = ''; });
    m.hidden = false;
  }
  function cerrarModal(id) { document.getElementById(id).hidden = true; }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-prod-cerrar]');
    if (b) cerrarModal(b.dataset.prodCerrar);
  });

  crearModal('prodModalReventa', 'Producto de reventa', `
      <form id="prodFormReventa" novalidate>
        <div class="form-row"><label for="prodRvNombre">Nombre</label><input type="text" id="prodRvNombre" maxlength="120" placeholder="Ej: Coca-Cola 500 ml"></div>
        <div class="form-row form-row-split">
          <div><label for="prodRvCategoria">Categoría</label><input type="text" id="prodRvCategoria" list="prodListaCategorias" placeholder="Elige o escribe otra"></div>
          <div><label for="prodRvProveedor">Proveedor (opcional)</label><input type="text" id="prodRvProveedor" maxlength="120"></div>
        </div>
        <datalist id="prodListaCategorias"></datalist>
        <div class="form-row"><label id="prodRvOrigenTitulo">¿De dónde sale el costo?</label>
          <div class="prod-origen" role="radiogroup" aria-labelledby="prodRvOrigenTitulo">
            <label><input type="radio" name="prodRvOrigen" id="prodRvOrigenManual" value="manual" checked> Lo escribo yo</label>
            <label><input type="radio" name="prodRvOrigen" id="prodRvOrigenInsumo" value="insumo"> De un insumo</label>
          </div></div>
        <div class="prod-insumo-bloque" id="prodRvBloqueInsumo" hidden>
          <div class="form-row"><label for="prodRvInsumoBuscar">Insumo</label>
            <input type="search" id="prodRvInsumoBuscar" class="prod-buscar" placeholder="Busca el insumo..." autocomplete="off" aria-controls="prodRvInsumo">
            <select id="prodRvInsumo" aria-label="Insumo del que sale el costo"></select></div>
          <div class="form-row form-row-split">
            <div><label for="prodRvInsumoCantidad">Cantidad por porción</label><input type="text" inputmode="decimal" id="prodRvInsumoCantidad" placeholder="Ej: 120"></div>
            <div><label for="prodRvInsumoUnidad">Unidad</label><select id="prodRvInsumoUnidad"></select></div>
          </div>
          <div class="prod-insumo-calculo" id="prodRvInsumoCalculo" aria-live="polite"></div>
        </div>
        <div class="form-row form-row-split">
          <div id="prodRvCostoManual"><label for="prodRvCosto">Costo (lo que te cuesta, Bs)</label><input type="text" inputmode="decimal" id="prodRvCosto" placeholder="0"></div>
          <div><label for="prodRvPrecio">Precio de venta (opcional, Bs)</label><input type="text" inputmode="decimal" id="prodRvPrecio" placeholder="Vacío = sin precio"></div>
        </div>
        <div class="prod-calculo" id="prodRvCalculo" aria-live="polite"></div>
        <div class="form-row form-row-split vig-form">
          <div><label>Costo desde</label><p class="vig-desde" id="prodRvCostoDesde">—</p>
            <button type="button" class="btn btn-ghost btn-sm" id="prodRvConfirmarCosto" hidden>Confirmar costo vigente</button></div>
          <div id="prodRvHastaBloque"><label for="prodRvVigenteHasta">Vigente hasta (opcional)</label><input type="date" id="prodRvVigenteHasta">
            <p class="field-note">Después de esa fecha el costo aparece como vencido. Al cambiar el costo, se reinicia sola.</p></div>
        </div>
        <div class="form-row"><label for="prodRvNotas">Notas (opcional)</label><textarea id="prodRvNotas" rows="2"></textarea></div>
        <p class="auth-error" id="prodRvError" role="alert" hidden></p>
      </form>`,
    `<button type="button" class="btn btn-ghost" data-prod-cerrar="prodModalReventa">Cancelar</button>
     <button type="button" class="btn btn-primary" id="prodRvGuardar">Guardar</button>`);

  crearModal('prodModalPaquete', 'Paquete', `
      <form id="prodFormPaquete" novalidate>
        <div class="form-row"><label for="prodPqNombre">Nombre</label><input type="text" id="prodPqNombre" maxlength="120" placeholder="Ej: Canasta navideña"></div>
        <div class="form-row"><label for="prodPqDescripcion">Descripción (opcional)</label><textarea id="prodPqDescripcion" rows="2"></textarea></div>
        <div class="form-row form-row-split">
          <div><label for="prodPqFecha">Fecha del evento (opcional)</label><input type="date" id="prodPqFecha"></div>
          <div><label for="prodPqCupo">Cupo (cuántos paquetes como máximo)</label><input type="number" id="prodPqCupo" min="1" step="1" inputmode="numeric" placeholder="Vacío = sin límite"></div>
        </div>
        <p class="field-note" id="prodPqCupoTexto"></p>
        <div class="prod-contenido">
          <h4>Contenido del paquete</h4>
          <div class="prod-buscador">
            <input type="search" id="prodPqBuscar" class="prod-buscar" placeholder="Busca un producto para agregarlo..." autocomplete="off" aria-controls="prodPqResultados">
            <div class="prod-resultados" id="prodPqResultados" hidden></div>
          </div>
          <div class="table-wrap">
            <table class="data-table prod-items">
              <thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Costo unit.</th><th class="num">Subtotal</th><th></th></tr></thead>
              <tbody id="prodPqItems"></tbody>
            </table>
          </div>
        </div>
        <div class="form-row form-row-split">
          <div><label for="prodPqPrecio">Precio de venta (Bs)</label><input type="text" inputmode="decimal" id="prodPqPrecio" placeholder="0"></div>
          <div class="prod-usar-sugerido"><button type="button" class="btn btn-ghost" id="prodPqUsarSugerido">Usar precio sugerido</button></div>
        </div>
        <div class="prod-calculo" id="prodPqCalculo" aria-live="polite"></div>
        <div id="prodPqVigencia"></div>
        <div class="form-row"><label for="prodPqNotas">Notas (opcional)</label><textarea id="prodPqNotas" rows="2"></textarea></div>
        <p class="auth-error" id="prodPqError" role="alert" hidden></p>
      </form>`,
    `<button type="button" class="btn btn-ghost" data-prod-cerrar="prodModalPaquete">Cancelar</button>
     <button type="button" class="btn btn-primary" id="prodPqGuardar">Guardar paquete</button>`, true);

  crearModal('prodModalPapelera', 'Papelera', `
      <p class="field-note">Aquí nada se borra para siempre: puedes restaurar lo que enviaste a la papelera.</p>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Elemento</th><th>Enviado</th><th class="col-actions"></th></tr></thead>
        <tbody id="prodPapeleraLista"></tbody></table>
        <p class="empty-state" id="prodPapeleraVacia" hidden>La papelera está vacía.</p></div>
      <p class="auth-error" id="prodPapeleraError" role="alert" hidden></p>`,
    '<button type="button" class="btn btn-primary" data-prod-cerrar="prodModalPapelera">Cerrar</button>');

  const $ = id => document.getElementById(id);

  // ---------------- sub-pestañas ----------------
  vista.querySelectorAll('[data-prodview]').forEach(b => b.addEventListener('click', () => {
    vista.querySelectorAll('[data-prodview]').forEach(x => x.classList.toggle('active', x === b));
    vista.querySelectorAll('.prod-subview').forEach(s => s.classList.toggle('active', s.id === 'prodview-' + b.dataset.prodview));
  }));
  $('prodRecargar').addEventListener('click', cargar);

  function renderTodo() {
    if ($('prodNotaMargen')) $('prodNotaMargen').textContent = notaMargen();
    const err = $('prodError');
    err.hidden = !errorCarga;
    err.textContent = errorCarga ? `No se pudieron cargar los datos de Producción: ${errorCarga}` : '';
    renderReventa();
    renderPaquetes();
    alCargar.forEach(fn => { try { fn(); } catch (e) { console.warn('Producción: error al avisar a Planes', e); } });
  }

  // =========================================================
  //  REVENTA Y EMPAQUE
  // =========================================================
  function categoriasReventa() {
    return [...new Set([...CATEGORIAS_SUGERIDAS, ...reventa.map(r => r.categoria).filter(Boolean)])];
  }
  function renderReventa() {
    const sel = $('prodFiltroCategoria');
    const actual = sel.value;
    const cats = [...new Set(reventa.map(r => r.categoria || 'Sin categoría'))].sort((a, b) => a.localeCompare(b));
    sel.innerHTML = '<option value="">Todas las categorías</option>' + cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    sel.value = cats.includes(actual) ? actual : '';
    const q = norm($('prodBuscarReventa').value);
    const lista = reventa
      .filter(r => (!sel.value || (r.categoria || 'Sin categoría') === sel.value) && (!q || norm(r.nombre).includes(q) || norm(r.proveedor).includes(q) || norm(r.categoria).includes(q)))
      .sort((a, b) => (b.activo - a.activo) || a.nombre.localeCompare(b.nombre));
    $('prodTbodyReventa').innerHTML = lista.map(r => {
      const ic = infoCosto(r);
      const sinCosto = !(ic.costo > 0); // costo 0 o vacío: el margen no se calcula
      const m = sinCosto ? null : porcentaje(r.precioVenta, ic.costo);
      const sug = r.precioVenta === null ? precioSugerido(ic.costo) : null;
      const celdaCosto = ic.incompleto
        ? (ic.desdeInsumo ? `<span class="prod-alerta">Costo incompleto</span><div class="cell-muted prod-notas">${esc(ic.motivo)}</div>` : '<span class="prod-alerta">Falta el costo</span>')
        : `${money(ic.costo)} ${V.insignia(ic.vigencia)}`;
      return `<tr class="${r.activo ? '' : 'prod-inactivo'}" data-reventa="${esc(r.id)}">
        <td data-label="Producto" class="cell-nombre">${esc(r.nombre)}${ic.desdeInsumo ? `<div><span class="prod-desde-insumo">desde insumo: ${esc(ic.nombreInsumo)}</span></div>` : ''}${r.notas ? `<div class="cell-muted prod-notas">${esc(r.notas)}</div>` : ''}</td>
        <td data-label="Categoría">${esc(r.categoria) || '<span class="cell-muted">—</span>'}</td>
        <td data-label="Proveedor">${esc(r.proveedor) || '<span class="cell-muted">—</span>'}</td>
        <td data-label="Costo" class="num">${celdaCosto}</td>
        <td data-label="Precio" class="num">${r.precioVenta === null ? `<span class="cell-muted">Sin precio de venta</span>${sug ? `<div class="prod-sugerido">Sugerido ${money(sug)}</div>` : ''}` : money(r.precioVenta)}</td>
        <td data-label="Ganancia %">${badgeMargen(m, sinCosto)}${!sinCosto && ['bajo', 'alto'].includes(nivelMargen(m)) ? ` <span class="prod-alerta">${nivelMargen(m) === 'bajo' ? 'Ganancia baja' : 'Ganancia alta'}</span>` : ''}</td>
        <td data-label="Estado"><span class="usuario-estado ${r.activo ? 'activo' : 'inactivo'}">${r.activo ? 'Activo' : 'Inactivo'}</span></td>
        <td data-label="Caja"><label class="caja-switch prod-switch" title="${r.precioVenta === null ? 'Define el precio de venta para mostrarlo en la Caja' : 'Mostrar en la Caja'}">
          <input type="checkbox" role="switch" data-rv-caja="${esc(r.id)}" ${r.disponibleCaja ? 'checked' : ''} ${r.precioVenta === null && !r.disponibleCaja ? 'disabled' : ''} aria-label="Mostrar ${esc(r.nombre)} en la Caja">
          <span class="caja-switch-pista" aria-hidden="true"></span><span class="prod-switch-texto">Mostrar en la Caja</span></label></td>
        <td class="col-actions prod-acciones">
          <button type="button" class="btn btn-ghost btn-sm" data-rv-editar="${esc(r.id)}">Editar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-rv-categoria="${esc(r.id)}" title="Cambiar categoría" aria-label="Cambiar categoría de ${esc(r.nombre)}">🏷</button>
          <button type="button" class="btn btn-ghost btn-sm" data-rv-activo="${esc(r.id)}">${r.activo ? 'Desactivar' : 'Activar'}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-rv-papelera="${esc(r.id)}" title="Enviar a la papelera">🗑</button>
        </td></tr>`;
    }).join('');
    const vacio = $('prodVacioReventa');
    vacio.hidden = lista.length > 0;
    vacio.textContent = !cargado ? 'Cargando…' : (reventa.length ? 'No hay productos que coincidan.' : 'Todavía no hay productos de reventa. Crea el primero con «+ Nuevo producto».');
  }
  $('prodBuscarReventa').addEventListener('input', renderReventa);
  $('prodAyudaReventa').addEventListener('click', () => { if (window.kmApp && window.kmApp.abrirAyuda) window.kmApp.abrirAyuda('reventa', 'Ayuda — Reventa y empaque'); });
  $('prodFiltroCategoria').addEventListener('change', renderReventa);

  let reventaEditando = null; // id o null (nuevo)
  function abrirReventa(id) {
    const r = id ? reventa.find(x => x.id === id) : null;
    reventaEditando = r ? r.id : null;
    $('prodModalReventaTitulo').textContent = r ? 'Editar producto de reventa' : 'Nuevo producto de reventa';
    $('prodRvNombre').value = r ? r.nombre : '';
    $('prodRvCategoria').value = r ? r.categoria : '';
    $('prodRvProveedor').value = r ? r.proveedor : '';
    $('prodRvCosto').value = r ? String(r.costo).replace('.', ',') : '';
    const conInsumo = !!(r && r.insumoId);
    $('prodRvOrigenInsumo').checked = conInsumo;
    $('prodRvOrigenManual').checked = !conInsumo;
    $('prodRvInsumoUnidad').innerHTML = unidadesReventa().map(u => `<option value="${esc(u.valor)}">${esc(u.etiqueta)}</option>`).join('');
    $('prodRvInsumoUnidad').value = conInsumo && r.insumoUnidad ? r.insumoUnidad : 'g';
    $('prodRvInsumoCantidad').value = conInsumo && r.insumoCantidad !== null ? String(r.insumoCantidad).replace('.', ',') : '';
    $('prodRvInsumoBuscar').value = '';
    pintarInsumosReventa(conInsumo ? r.insumoId : '');
    $('prodRvPrecio').value = r && r.precioVenta !== null ? String(r.precioVenta).replace('.', ',') : '';
    $('prodRvNotas').value = r ? r.notas : '';
    $('prodRvVigenteHasta').value = r && r.costoHasta ? r.costoHasta : '';
    delete $('prodRvVigenteHasta').dataset.tocado;
    pintarCostoDesde();
    $('prodListaCategorias').innerHTML = categoriasReventa().map(c => `<option value="${esc(c)}">`).join('');
    calculoReventa();
    abrirModal('prodModalReventa');
    $('prodRvNombre').focus();
  }
  // ---- "¿De dónde sale el costo?": "Lo escribo yo" o "De un insumo" ----
  function unidadesReventa() { return window.kmApp && window.kmApp.unidadesReventa ? window.kmApp.unidadesReventa() : []; }
  function insumosReventa() { return window.kmApp && window.kmApp.insumosParaReventa ? window.kmApp.insumosParaReventa() : []; }
  function origenReventa() { return $('prodRvOrigenInsumo').checked ? 'insumo' : 'manual'; }
  // el producto tal como está en el formulario (para la función central)
  function productoDelForm() {
    if (origenReventa() !== 'insumo') { const c = num($('prodRvCosto').value); return { costo: c === null || !isFinite(c) ? 0 : c }; }
    const c = num($('prodRvInsumoCantidad').value);
    return { insumoId: $('prodRvInsumo').value || null, insumoCantidad: c === null || !isFinite(c) ? 0 : c, insumoUnidad: $('prodRvInsumoUnidad').value };
  }
  // desplegable buscable de insumos (solo los vivos; el elegido se conserva aunque no coincida)
  function pintarInsumosReventa(elegido) {
    const sel = $('prodRvInsumo');
    const actual = elegido !== undefined ? elegido : sel.value;
    const q = norm($('prodRvInsumoBuscar').value.trim());
    const todos = insumosReventa();
    const lista = todos.filter(i => !q || i.id === actual || norm(i.nombre).includes(q) || norm(i.categoria).includes(q));
    let html = '<option value="">Elige un insumo…</option>' + lista.map(i => `<option value="${esc(i.id)}">${esc(i.nombre)} (${esc(i.unidad)})</option>`).join('');
    if (actual && !todos.some(i => i.id === actual)) html += `<option value="${esc(actual)}">(insumo eliminado)</option>`;
    sel.innerHTML = html;
    sel.value = actual || '';
    if (!sel.value && q && lista.length === 1) sel.value = lista[0].id; // una sola coincidencia: se elige sola
  }
  // al elegir insumo, si la unidad no es de su tipo se pasa a la unidad chica (g, ml o unidad)
  function alCambiarInsumo() {
    const ins = insumosReventa().find(i => i.id === $('prodRvInsumo').value);
    const uSel = $('prodRvInsumoUnidad');
    const grupo = u => (window.kmApp && window.kmApp.grupoUnidad ? window.kmApp.grupoUnidad(u) : null);
    if (ins && grupo(uSel.value) !== grupo(ins.unidad)) {
      const chica = { peso: 'g', volumen: 'ml', conteo: 'unidad' }[grupo(ins.unidad)];
      if (chica) uSel.value = chica;
    }
    calculoReventa();
  }
  ['prodRvOrigenManual', 'prodRvOrigenInsumo'].forEach(id => $(id).addEventListener('change', () => {
    if (origenReventa() === 'insumo') pintarInsumosReventa();
    calculoReventa();
  }));
  $('prodRvInsumoBuscar').addEventListener('input', () => { pintarInsumosReventa(); alCambiarInsumo(); });
  $('prodRvInsumo').addEventListener('change', alCambiarInsumo);
  $('prodRvInsumoCantidad').addEventListener('input', calculoReventa);
  $('prodRvInsumoUnidad').addEventListener('change', calculoReventa);

  function pintarCostoDesde() {
    const r = reventaEditando ? reventa.find(x => x.id === reventaEditando) : null;
    const conInsumo = origenReventa() === 'insumo';
    $('prodRvHastaBloque').hidden = conInsumo;
    if (conInsumo) {
      // la vigencia es la del insumo: se confirma en Insumos, no acá
      $('prodRvConfirmarCosto').hidden = true;
      const ic = infoCosto(productoDelForm());
      $('prodRvCostoDesde').innerHTML = ic.desdeInsumo && ic.unidadInsumo
        ? `${V.insignia(ic.vigencia)} <span class="cell-muted">${esc(ic.vigencia.texto)}</span><div class="field-note" id="prodRvNotaInsumo">El costo viene del insumo «${esc(ic.nombreInsumo)}»: confírmalo en Insumos.</div>`
        : '<span class="cell-muted">El costo viene del insumo que elijas arriba.</span>';
      return;
    }
    $('prodRvConfirmarCosto').hidden = !r;
    if (!r) { $('prodRvCostoDesde').textContent = 'Se fija sola al guardar.'; return; }
    const e = vigCosto(r);
    $('prodRvCostoDesde').innerHTML = `${r.costoFecha ? fechaCorta(r.costoFecha) : 'Sin fecha'} ${V.insignia(e)} <span class="cell-muted">${esc(e.texto)}</span>`;
  }
  // confirma que el costo sigue vigente: costo_fecha = hoy (explícita), sin cambiar el costo
  $('prodRvVigenteHasta').addEventListener('input', e => { e.target.dataset.tocado = '1'; });
  $('prodRvConfirmarCosto').addEventListener('click', async () => {
    const r = reventaEditando ? reventa.find(x => x.id === reventaEditando) : null;
    if (!r) return;
    const b = $('prodRvConfirmarCosto');
    b.disabled = true;
    try {
      await ejecutar(sb().from('productos_reventa').update({ costo_fecha: V.hoy() }).eq('id', r.id));
      r.costoFecha = V.hoy();
      pintarCostoDesde();
      aviso('Costo confirmado como vigente hoy');
      cargar();
    } catch (err) {
      console.warn('Producción: no se pudo confirmar el costo', err);
      aviso(`No se pudo confirmar el costo: ${kmTextoError(err)}`);
    } finally { b.disabled = false; }
  });
  function calculoReventa() {
    const conInsumo = origenReventa() === 'insumo';
    $('prodRvBloqueInsumo').hidden = !conInsumo;
    $('prodRvCostoManual').hidden = conInsumo;
    pintarCostoDesde();
    let costo;
    if (conInsumo) {
      const ic = infoCosto(productoDelForm());
      const box = $('prodRvInsumoCalculo');
      if (!ic.desdeInsumo) box.innerHTML = '<span class="cell-muted">Elige el insumo del que sale el costo.</span>';
      else if (ic.motivo === 'Unidad no compatible con el insumo') box.innerHTML = `<span class="prod-alerta">Unidad no compatible con el insumo</span> <span class="cell-muted">(el insumo está en ${esc(ic.unidadInsumo)})</span>`;
      else if (ic.incompleto) box.innerHTML = `<span class="prod-alerta">Costo incompleto: ${esc(ic.motivo)}</span>${ic.precioTexto ? `<div class="cell-muted">${esc(ic.precioTexto)}</div>` : ''}`;
      else box.innerHTML = `Costo por porción: <b id="prodRvCostoCalculado">${money(ic.costo)}</b><div class="cell-muted" id="prodRvPrecioInsumo">${esc(ic.precioTexto)}</div>`;
      costo = ic.costo;
    } else costo = num($('prodRvCosto').value);
    const precio = num($('prodRvPrecio').value);
    const cont = $('prodRvCalculo');
    if (precio !== null && isFinite(precio) && (costo === null || costo === 0)) {
      cont.className = 'prod-calculo prod-calculo-sin';
      cont.innerHTML = '<b>Sin costo</b> · el margen se calcula cuando tengas el costo.';
      return;
    }
    if (precio === null) {
      const sug = costo > 0 ? precioSugerido(costo) : null;
      cont.className = 'prod-calculo prod-calculo-sin';
      cont.innerHTML = `<b>Sin precio de venta</b>${sug ? ` · Precio sugerido para ${M.texto(M.MARGEN_OBJETIVO)} ${etiquetaPct()}: <b>${money(sug)}</b>` : ''}`;
      return;
    }
    if (!isFinite(precio) || !isFinite(costo === null ? 0 : costo)) { cont.className = 'prod-calculo'; cont.textContent = 'Revisa los números.'; return; }
    const m = porcentaje(precio, costo || 0);
    const n = nivelMargen(m);
    cont.className = `prod-calculo prod-calculo-${n}`;
    cont.innerHTML = `${etiquetaPct().charAt(0).toUpperCase() + etiquetaPct().slice(1)}: <b>${M.texto(m)}</b> · Ganancia ${money(precio - (costo || 0))}${alertaRango(n) ? ` <span class="prod-alerta">${alertaRango(n)}</span>` : ''}`;
  }
  ['prodRvCosto', 'prodRvPrecio'].forEach(id => $(id).addEventListener('input', calculoReventa));
  $('prodNuevoReventa').addEventListener('click', () => abrirReventa(null));

  let guardandoReventa = false;
  async function guardarReventa() {
    if (guardandoReventa) return;
    const err = $('prodRvError');
    const mostrar = t => { err.textContent = t; err.hidden = false; };
    err.hidden = true;
    const nombre = $('prodRvNombre').value.trim();
    const precio = num($('prodRvPrecio').value);
    const conInsumo = origenReventa() === 'insumo';
    if (!nombre) return mostrar('Escribe el nombre del producto.');
    let costo, origen;
    if (conInsumo) {
      // costo = el calculado en este momento (respaldo de lectura); la app siempre lo recalcula
      // con el precio actual del insumo
      const p = productoDelForm();
      if (!p.insumoId) return mostrar('Elige el insumo del que sale el costo.');
      if (!(p.insumoCantidad > 0)) return mostrar('Escribe la cantidad por porción (un número mayor a 0).');
      const ic = infoCosto(p);
      if (ic.motivo === 'El insumo ya no existe') return mostrar('Ese insumo ya no existe: elige otro.');
      if (ic.motivo === 'Unidad no compatible con el insumo') return mostrar('Unidad no compatible con el insumo.');
      costo = Math.round(ic.costo * 10000) / 10000;
      origen = { insumo_id: p.insumoId, insumo_cantidad: p.insumoCantidad, insumo_unidad: p.insumoUnidad };
    } else {
      costo = num($('prodRvCosto').value);
      if (costo === null || !isFinite(costo) || costo < 0) return mostrar('Escribe el costo (un número igual o mayor a 0).');
      origen = { insumo_id: null, insumo_cantidad: null, insumo_unidad: null };
    }
    if (precio !== null && (!isFinite(precio) || precio < 0)) return mostrar('El precio de venta debe ser un número igual o mayor a 0, o déjalo vacío.');
    const m = costo > 0 ? margenSobrePrecio(precio, costo) : null; // sin costo no hay margen
    const datos = {
      nombre, categoria: $('prodRvCategoria').value.trim() || null, proveedor: $('prodRvProveedor').value.trim() || null,
      costo, precio_venta: precio, margen_pct: m === null ? null : Math.round(m * 100) / 100, notas: $('prodRvNotas').value.trim() || null,
      ...origen,
    };
    // nunca se manda costo_fecha (la base la fija sola si cambia el costo); vigente hasta solo si se
    // tocó y el costo es manual (con insumo, la vigencia es la del insumo)
    if (!conInsumo && $('prodRvVigenteHasta').dataset.tocado) datos.costo_vigente_hasta = $('prodRvVigenteHasta').value || null;
    const btn = $('prodRvGuardar');
    guardandoReventa = true; btn.disabled = true;
    try {
      if (reventaEditando) await ejecutar(sb().from('productos_reventa').update(datos).eq('id', reventaEditando));
      else await ejecutar(sb().from('productos_reventa').insert({ id: crypto.randomUUID(), activo: true, ...datos }));
      cerrarModal('prodModalReventa');
      aviso(reventaEditando ? 'Producto actualizado' : 'Producto creado');
      await cargar();
    } catch (e) {
      console.warn('Producción: no se pudo guardar el producto', e);
      mostrar(`No se pudo guardar: ${kmTextoError(e)}`);
    } finally {
      guardandoReventa = false; btn.disabled = false;
    }
  }
  $('prodRvGuardar').addEventListener('click', guardarReventa);
  $('prodFormReventa').addEventListener('submit', e => { e.preventDefault(); guardarReventa(); });

  async function cambiarFila(tabla, id, campos, okMsg) {
    try {
      await ejecutar(sb().from(tabla).update(campos).eq('id', id));
      aviso(okMsg);
      await cargar();
    } catch (e) {
      console.warn('Producción: no se pudo actualizar', e);
      aviso(`No se pudo guardar el cambio: ${kmTextoError(e)}`);
    }
  }
  $('prodTbodyReventa').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.rvEditar) abrirReventa(b.dataset.rvEditar);
    else if (b.dataset.rvCategoria) {
      // solo la categoría, con un update directo (sin abrir el formulario)
      const r = reventa.find(x => x.id === b.dataset.rvCategoria);
      if (r && window.kmApp && window.kmApp.abrirModalCategoria) window.kmApp.abrirModalCategoria({
        titulo: `Categoría de «${r.nombre}»`, categorias: categoriasReventa(), categoria: r.categoria || '', conSubcategoria: false,
        guardar: async categoria => {
          await ejecutar(sb().from('productos_reventa').update({ categoria: categoria || null }).eq('id', r.id));
          r.categoria = categoria;
          renderReventa();
          aviso(`Categoría de «${r.nombre}» actualizada`);
        },
      });
    }
    else if (b.dataset.rvActivo) {
      const r = reventa.find(x => x.id === b.dataset.rvActivo);
      if (r) cambiarFila('productos_reventa', r.id, { activo: !r.activo }, r.activo ? `“${r.nombre}” quedó inactivo` : `“${r.nombre}” quedó activo`);
    } else if (b.dataset.rvPapelera) {
      const r = reventa.find(x => x.id === b.dataset.rvPapelera);
      if (r && puedeEliminar() && confirm(`¿Enviar “${r.nombre}” a la papelera? Podrás restaurarlo después.`)) cambiarFila('productos_reventa', r.id, { deleted_at: new Date().toISOString() }, 'Enviado a la papelera');
    }
  });

  // "Mostrar en la Caja" (disponible_caja): cambia al instante, se guarda por detrás con tiempo
  // límite de 8 s y, si falla, vuelve atrás y avisa (mismo patrón que "Elegir productos").
  const LIMITE_CAJA_MS = 8000;
  const ultimoToqueCaja = new Map();
  $('prodTbodyReventa').addEventListener('change', async e => {
    const chk = e.target.closest('[data-rv-caja]');
    if (!chk) return;
    const r = reventa.find(x => x.id === chk.dataset.rvCaja);
    if (!r) return;
    const nuevo = chk.checked;
    if (nuevo && r.precioVenta === null) { chk.checked = false; aviso('Define el precio de venta antes de mostrarlo en la Caja.'); return; }
    const toque = (ultimoToqueCaja.get(r.id) || 0) + 1;
    ultimoToqueCaja.set(r.id, toque);
    const esElUltimo = () => ultimoToqueCaja.get(r.id) === toque;
    r.disponibleCaja = nuevo;
    try {
      const { error } = await conTiempoLimite(sb().from('productos_reventa').update({ disponible_caja: nuevo }).eq('id', r.id), LIMITE_CAJA_MS);
      if (error) throw error;
      r.cajaConfirmado = nuevo;
      if (esElUltimo()) aviso(nuevo ? `“${r.nombre}” ahora se muestra en la Caja` : `“${r.nombre}” ya no se muestra en la Caja`);
    } catch (err) {
      console.warn('Producción: no se pudo cambiar "Mostrar en la Caja"', err);
      if (!esElUltimo()) return;
      r.disponibleCaja = r.cajaConfirmado;
      aviso(`No se pudo guardar el cambio: ${kmTextoError(err)}`);
    } finally {
      if (esElUltimo()) {
        const actual = $('prodTbodyReventa').querySelector(`[data-rv-caja="${r.id}"]`);
        if (actual) { actual.checked = r.disponibleCaja; actual.disabled = r.precioVenta === null && !r.disponibleCaja; }
      }
    }
  });

  // ---------------- papelera (reventa y paquetes) ----------------
  let papeleraTabla = null;
  async function abrirPapelera(tabla) {
    papeleraTabla = tabla;
    $('prodModalPapeleraTitulo').textContent = tabla === 'paquetes' ? 'Papelera de paquetes' : 'Papelera de reventa y empaque';
    $('prodPapeleraLista').innerHTML = '<tr><td colspan="3" class="cell-muted">Cargando…</td></tr>';
    $('prodPapeleraVacia').hidden = true;
    abrirModal('prodModalPapelera');
    try {
      const filas = (await ejecutar(sb().from(tabla).select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false }))) || [];
      $('prodPapeleraLista').innerHTML = filas.map(f => `<tr><td>${esc(f.nombre || '(sin nombre)')}</td>
        <td class="cell-muted cell-nowrap">${f.deleted_at ? fechaCorta(f.deleted_at) : ''}</td>
        <td class="col-actions"><button type="button" class="btn btn-ghost btn-sm" data-prod-restaurar="${esc(f.id)}">↺ Restaurar</button></td></tr>`).join('');
      $('prodPapeleraVacia').hidden = filas.length > 0;
    } catch (e) {
      $('prodPapeleraLista').innerHTML = '';
      const err = $('prodPapeleraError');
      err.textContent = `No se pudo abrir la papelera: ${kmTextoError(e)}`;
      err.hidden = false;
    }
  }
  $('prodPapeleraReventa').addEventListener('click', () => abrirPapelera('productos_reventa'));
  $('prodPapeleraPaquetes').addEventListener('click', () => abrirPapelera('paquetes'));
  $('prodPapeleraLista').addEventListener('click', async e => {
    const b = e.target.closest('[data-prod-restaurar]');
    if (!b) return;
    b.disabled = true;
    try {
      await ejecutar(sb().from(papeleraTabla).update({ deleted_at: null }).eq('id', b.dataset.prodRestaurar));
      aviso('Restaurado');
      await cargar();
      await abrirPapelera(papeleraTabla);
    } catch (err) {
      const p = $('prodPapeleraError');
      p.textContent = `No se pudo restaurar: ${kmTextoError(err)}`;
      p.hidden = false;
      b.disabled = false;
    }
  });

  // =========================================================
  //  PAQUETES
  // =========================================================
  function renderPaquetes() {
    const recetasMap = new Map(recetasCosto().map(r => [r.id, r]));
    const q = norm($('prodBuscarPaquete').value);
    const soloActivos = $('prodFiltroPaquetes').value !== 'todos';
    const lista = paquetes
      .filter(p => (!soloActivos || p.activo) && (!q || norm(p.nombre).includes(q) || norm(p.descripcion).includes(q)))
      .sort((a, b) => (b.activo - a.activo) || (a.fechaEvento || '9999').localeCompare(b.fechaEvento || '9999') || a.nombre.localeCompare(b.nombre));
    $('prodTbodyPaquetes').innerHTML = lista.map(p => {
      const costo = costoPaquete(p.items, recetasMap);
      const sinCosto = p.items.length > 0 && !(costo > 0);
      const m = sinCosto ? null : porcentaje(p.precioVenta, costo);
      const incompleto = p.items.some(it => infoItem(it, recetasMap).incompleto);
      return `<tr class="${p.activo ? '' : 'prod-inactivo'}" data-paquete="${esc(p.id)}">
        <td data-label="Paquete" class="cell-nombre">${esc(p.nombre)}<div class="cell-muted prod-notas">${p.items.length} producto${p.items.length === 1 ? '' : 's'}${incompleto ? ' · <span class="prod-alerta">costo incompleto</span>' : ''}</div></td>
        <td data-label="Fecha del evento">${p.fechaEvento ? fechaCorta(p.fechaEvento) : '<span class="cell-muted">Sin fecha</span>'}</td>
        <td data-label="Cupo">${textoCupo(p.cupo)}</td>
        <td data-label="Costo" class="num">${money(costo)}</td>
        <td data-label="Precio" class="num">${p.precioVenta === null ? '<span class="cell-muted">Sin precio</span>' : money(p.precioVenta)}</td>
        <td data-label="Ganancia %">${badgeMargen(m, sinCosto)}</td>
        <td data-label="Estado"><span class="usuario-estado ${p.activo ? 'activo' : 'inactivo'}">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
        <td class="col-actions prod-acciones">
          <button type="button" class="btn btn-ghost btn-sm" data-pq-editar="${esc(p.id)}">Editar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-pq-duplicar="${esc(p.id)}">Duplicar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-pq-activo="${esc(p.id)}">${p.activo ? 'Desactivar' : 'Activar'}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-pq-papelera="${esc(p.id)}" title="Enviar a la papelera">🗑</button>
        </td></tr>`;
    }).join('');
    const vacio = $('prodVacioPaquetes');
    vacio.hidden = lista.length > 0;
    vacio.textContent = !cargado ? 'Cargando…' : (paquetes.length ? 'No hay paquetes que coincidan.' : 'Todavía no hay paquetes. Crea el primero con «+ Nuevo paquete».');
  }
  $('prodBuscarPaquete').addEventListener('input', renderPaquetes);
  $('prodFiltroPaquetes').addEventListener('change', renderPaquetes);

  // editor: { id, esNuevo, items: [{recetaId, reventaId, cantidad}] }
  let editor = null;
  function abrirPaquete(p, opciones) {
    const op = opciones || {};
    editor = {
      id: op.nuevoId || (p ? p.id : crypto.randomUUID()),
      esNuevo: !p || !!op.nuevoId,
      activo: p ? p.activo : true,
      items: p ? p.items.map(it => ({ ...it })) : [],
    };
    $('prodModalPaqueteTitulo').textContent = op.titulo || (editor.esNuevo ? 'Nuevo paquete' : 'Editar paquete');
    $('prodPqNombre').value = p ? (op.nombre || p.nombre) : '';
    $('prodPqDescripcion').value = p ? p.descripcion : '';
    $('prodPqFecha').value = p && !op.sinFecha ? (p.fechaEvento || '') : '';
    $('prodPqCupo').value = p && p.cupo ? p.cupo : '';
    $('prodPqPrecio').value = p && p.precioVenta !== null ? String(p.precioVenta).replace('.', ',') : '';
    $('prodPqNotas').value = p ? p.notas : '';
    $('prodPqBuscar').value = '';
    $('prodPqResultados').hidden = true;
    renderEditor();
    abrirModal('prodModalPaquete');
    $('prodPqNombre').focus();
  }
  function renderEditor() {
    if (!editor) return;
    const recetasMap = new Map(recetasCosto().map(r => [r.id, r]));
    $('prodPqItems').innerHTML = editor.items.length ? editor.items.map((it, i) => {
      const inf = infoItem(it, recetasMap);
      return `<tr>
        <td data-label="Producto">${esc(inf.nombre)} <span class="cell-muted prod-grupo">${inf.grupo === 'Mis productos' ? 'Mi producto' : 'Reventa'}</span>
          ${inf.incompleto ? '<div class="prod-alerta">Este producto tiene costo incompleto</div>' : ''}
          ${inf.sinPrecioVenta ? '<div class="prod-aviso">Sin precio de venta</div>' : ''}
          ${porRevisarDeItems([it], recetasMap).length ? `<div class="prod-aviso">⚠ ${porRevisarDeItems([it], recetasMap).length} precio(s) por revisar</div>` : ''}</td>
        <td data-label="Cantidad" class="num"><input type="text" inputmode="decimal" class="prod-cantidad" data-pq-cant="${i}" value="${String(it.cantidad).replace('.', ',')}" aria-label="Cantidad de ${esc(inf.nombre)}"></td>
        <td data-label="Costo unit." class="num">${money(inf.costo)}</td>
        <td data-label="Subtotal" class="num">${money(inf.costo * (Number(it.cantidad) || 0))}</td>
        <td class="col-actions"><button type="button" class="btn btn-ghost btn-sm" data-pq-quitar="${i}" aria-label="Quitar ${esc(inf.nombre)}">Quitar</button></td></tr>`;
    }).join('') : '<tr><td colspan="5" class="cell-muted">Todavía no hay productos: búscalos arriba para agregarlos.</td></tr>';
    $('prodPqVigencia').innerHTML = avisoPorRevisarHTML(porRevisarDeItems(editor.items, recetasMap));
    calculoPaquete();
  }
  function calculoPaquete() {
    if (!editor) return;
    const recetasMap = new Map(recetasCosto().map(r => [r.id, r]));
    const costo = costoPaquete(editor.items, recetasMap);
    const precio = num($('prodPqPrecio').value);
    const sug = precioSugerido(costo);
    const sinCosto = editor.items.length > 0 && !(costo > 0);
    const m = precio === null || !isFinite(precio) || sinCosto ? null : porcentaje(precio, costo);
    const n = nivelMargen(m);
    const cupo = parseInt($('prodPqCupo').value, 10);
    $('prodPqCupoTexto').textContent = cupo > 0 ? `${textoCupo(cupo)} en total.` : 'Sin límite de paquetes.';
    const cont = $('prodPqCalculo');
    cont.className = `prod-calculo prod-calculo-${n}`;
    cont.innerHTML = `
      <div class="prod-calculo-grid">
        <div><span>Costo total</span><b id="prodPqCosto">${money(costo)}</b></div>
        <div><span>Precio de venta</span><b>${precio === null || !isFinite(precio) ? 'Sin precio' : money(precio)}</b></div>
        <div><span>${etiquetaPct().charAt(0).toUpperCase() + etiquetaPct().slice(1)}</span><b id="prodPqMargen">${sinCosto ? 'Sin costo' : M.texto(m)}</b></div>
        <div><span>Ganancia</span><b id="prodPqGanancia">${m === null ? '—' : money(precio - costo)}</b></div>
        <div><span>Sugerido (${M.texto(M.MARGEN_OBJETIVO)})</span><b id="prodPqSugerido">${sug ? money(sug) : '—'}</b></div>
      </div>
      ${alertaRango(n) ? `<p class="prod-alerta prod-alerta-bloque">${alertaRango(n)}. Revisa el precio o el contenido.</p>` : ''}`;
    $('prodPqUsarSugerido').disabled = !sug;
  }
  ['prodPqPrecio', 'prodPqCupo'].forEach(id => $(id).addEventListener('input', calculoPaquete));
  $('prodPqUsarSugerido').addEventListener('click', () => {
    const recetasMap = new Map(recetasCosto().map(r => [r.id, r]));
    const sug = precioSugerido(costoPaquete(editor ? editor.items : [], recetasMap));
    if (sug) { $('prodPqPrecio').value = String(sug).replace('.', ','); calculoPaquete(); }
  });

  // buscador: "Mis productos" (recetas) y "Reventa y empaque" (solo activos)
  function renderResultados() {
    const q = norm($('prodPqBuscar').value.trim());
    const cont = $('prodPqResultados');
    if (!q) { cont.hidden = true; cont.innerHTML = ''; return; }
    const recs = recetasCosto().filter(r => norm(r.nombre).includes(q) || norm(r.categoria).includes(q)).slice(0, 12);
    const rvs = reventa.filter(r => r.activo && (norm(r.nombre).includes(q) || norm(r.categoria).includes(q))).slice(0, 12);
    const grupo = (titulo, items) => items.length ? `<div class="prod-res-grupo">${titulo}</div>` + items.join('') : '';
    cont.innerHTML = (grupo('Mis productos', recs.map(r => `<button type="button" class="prod-res-item" data-agregar-receta="${esc(r.id)}"><span>${esc(r.nombre)}${r.incompleto ? ' <span class="prod-alerta">costo incompleto</span>' : ''}${r.sinPrecioVenta ? ' <span class="prod-aviso">sin precio de venta</span>' : ''}</span><b>${money(r.costoPorcion)} / porción</b></button>`))
      + grupo('Reventa y empaque', rvs.map(r => { const ic = infoCosto(r); return `<button type="button" class="prod-res-item" data-agregar-reventa="${esc(r.id)}"><span>${esc(r.nombre)}${ic.incompleto ? ' <span class="prod-alerta">costo incompleto</span>' : ''}</span><b>${money(ic.costo)}</b></button>`; })))
      || '<p class="cell-muted prod-res-vacio">No hay productos que coincidan.</p>';
    cont.hidden = false;
  }
  $('prodPqBuscar').addEventListener('input', renderResultados);
  $('prodPqResultados').addEventListener('click', e => {
    const b = e.target.closest('[data-agregar-receta],[data-agregar-reventa]');
    if (!b || !editor) return;
    const recetaId = b.dataset.agregarReceta || null, reventaId = b.dataset.agregarReventa || null;
    const ya = editor.items.find(it => (recetaId && it.recetaId === recetaId) || (reventaId && it.reventaId === reventaId));
    if (ya) ya.cantidad = Math.round(((Number(ya.cantidad) || 0) + 1) * 1000) / 1000; // el mismo producto suma cantidad, no duplica la fila
    else editor.items.push({ recetaId, reventaId, cantidad: 1 });
    $('prodPqBuscar').value = '';
    renderResultados();
    renderEditor();
    $('prodPqBuscar').focus();
  });
  $('prodPqItems').addEventListener('input', e => {
    const inp = e.target.closest('[data-pq-cant]');
    if (!inp || !editor) return;
    const v = num(inp.value);
    editor.items[Number(inp.dataset.pqCant)].cantidad = v === null || !isFinite(v) ? 0 : v;
    // solo se actualizan subtotal y totales (sin redibujar la fila: no se pierde el cursor)
    const recetasMap = new Map(recetasCosto().map(r => [r.id, r]));
    const it = editor.items[Number(inp.dataset.pqCant)];
    const celdaSub = inp.closest('tr').querySelector('[data-label="Subtotal"]');
    if (celdaSub) celdaSub.textContent = money(infoItem(it, recetasMap).costo * (Number(it.cantidad) || 0));
    calculoPaquete();
  });
  $('prodPqItems').addEventListener('click', e => {
    const b = e.target.closest('[data-pq-quitar]');
    if (!b || !editor) return;
    editor.items.splice(Number(b.dataset.pqQuitar), 1);
    renderEditor();
  });

  let guardandoPaquete = false;
  async function guardarPaquete() {
    if (guardandoPaquete || !editor) return;
    const err = $('prodPqError');
    const mostrar = t => { err.textContent = t; err.hidden = false; };
    err.hidden = true;
    const nombre = $('prodPqNombre').value.trim();
    const precio = num($('prodPqPrecio').value);
    const cupoTxt = $('prodPqCupo').value.trim();
    const cupo = cupoTxt === '' ? null : Number(cupoTxt);
    if (!nombre) return mostrar('Escribe el nombre del paquete.');
    if (precio !== null && (!isFinite(precio) || precio < 0)) return mostrar('El precio de venta debe ser un número igual o mayor a 0, o déjalo vacío.');
    if (cupo !== null && !(Number.isInteger(cupo) && cupo > 0)) return mostrar('El cupo debe ser un número entero mayor a 0, o déjalo vacío para no tener límite.');
    if (!editor.items.length) return mostrar('Agrega al menos un producto al paquete.');
    if (editor.items.some(it => !(Number(it.cantidad) > 0))) return mostrar('Cada producto debe tener una cantidad mayor a 0.');
    const recetasMap = new Map(recetasCosto().map(r => [r.id, r]));
    const m = margenSobrePrecio(precio, costoPaquete(editor.items, recetasMap));
    const btn = $('prodPqGuardar');
    guardandoPaquete = true; btn.disabled = true;
    const esNuevo = editor.esNuevo;
    try {
      await ejecutar(sb().rpc('guardar_paquete_completo', {
        p_id: editor.id,
        p_nombre: nombre,
        p_descripcion: $('prodPqDescripcion').value.trim() || null,
        p_precio_venta: precio,
        p_margen_pct: m === null ? null : Math.round(m * 100) / 100,
        p_cupo: cupo,
        p_fecha_evento: $('prodPqFecha').value || null,
        p_notas: $('prodPqNotas').value.trim() || null,
        p_activo: editor.activo,
        p_items: editor.items.map(it => it.recetaId ? { receta_id: it.recetaId, cantidad: Number(it.cantidad) } : { producto_reventa_id: it.reventaId, cantidad: Number(it.cantidad) }),
      }));
      editor.esNuevo = false;
      cerrarModal('prodModalPaquete');
      const nRevisar = porRevisarDeItems(editor.items, new Map(recetasCosto().map(r => [r.id, r]))).length;
      aviso((esNuevo ? 'Paquete creado' : 'Paquete actualizado') + (nRevisar ? `. Ojo: ${nRevisar} precio(s) por revisar.` : ''));
      await cargar();
    } catch (e) {
      console.warn('Producción: no se pudo guardar el paquete', e);
      mostrar(`No se pudo guardar el paquete: ${kmTextoError(e)}. Lo que escribiste sigue aquí: puedes intentar de nuevo.`);
    } finally {
      guardandoPaquete = false; btn.disabled = false;
    }
  }
  $('prodPqGuardar').addEventListener('click', guardarPaquete);
  $('prodFormPaquete').addEventListener('submit', e => { e.preventDefault(); guardarPaquete(); });
  $('prodNuevoPaquete').addEventListener('click', () => abrirPaquete(null));

  $('prodTbodyPaquetes').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.pqEditar || b.dataset.pqDuplicar || b.dataset.pqActivo || b.dataset.pqPapelera;
    const p = id && paquetes.find(x => x.id === id);
    if (!p) return;
    if (b.dataset.pqEditar) abrirPaquete(p);
    else if (b.dataset.pqDuplicar) abrirPaquete(p, { nuevoId: crypto.randomUUID(), nombre: `${p.nombre} (copia)`, sinFecha: true, titulo: 'Nuevo paquete (copia)' });
    else if (b.dataset.pqActivo) cambiarFila('paquetes', p.id, { activo: !p.activo }, p.activo ? `“${p.nombre}” quedó inactivo` : `“${p.nombre}” quedó activo`);
    else if (b.dataset.pqPapelera && puedeEliminar() && confirm(`¿Enviar el paquete “${p.nombre}” a la papelera? Podrás restaurarlo después.`)) cambiarFila('paquetes', p.id, { deleted_at: new Date().toISOString() }, 'Paquete enviado a la papelera');
  });

  // ---------------- lo que usa js/planes.js ----------------
  const alCargar = [];
  window.kmProduccion = {
    esc, money, pct, num, norm, fechaCorta, aviso, esAdmin, puedeEliminar, ejecutar, badgeMargen, crearModal, abrirModal, cerrarModal,
    recetasCosto, infoItem, costoPaquete, textoCupo, vigCosto, infoCosto,
    reventa: () => reventa,
    paquetes: () => paquetes,
    cargado: () => cargado,
    cargar,
    alCargar: fn => alCargar.push(fn),
  };

  // ---------------- arranque ----------------
  // se carga fresco cada vez que el administrador abre la pestaña (los costos de las recetas
  // pueden haber cambiado); nunca para cajero o cocina
  // cambió la base de la ganancia, el piso o el techo (Configuración › Ganancia): se vuelve a dibujar
  document.addEventListener('km:costos', () => { if (esAdmin()) renderTodo(); });
  const tab = document.querySelector('.tab-btn[data-view="produccion"]');
  if (tab) tab.addEventListener('click', () => { if (esAdmin()) { renderTodo(); cargar(); } });
  const overlayLogin = document.getElementById('authOverlay');
  if (overlayLogin && window.MutationObserver) {
    new MutationObserver(() => {
      if (overlayLogin.hidden) return;
      reventa = []; paquetes = []; reventaExtra = new Map(); cargado = false; editor = null;
      ['prodModalReventa', 'prodModalPaquete', 'prodModalPapelera'].forEach(cerrarModal);
      document.querySelectorAll('.prod-modal').forEach(m => { m.hidden = true; });
      renderTodo();
    }).observe(overlayLogin, { attributes: true, attributeFilter: ['hidden'] });
  }
  renderTodo();
})();
