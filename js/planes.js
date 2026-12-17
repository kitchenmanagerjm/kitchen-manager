// =========================================================
//  PRODUCCIÓN › PLANES (solo administrador)
//  Planificar la producción de una fecha especial: qué se vende (recetas, paquetes y reventa),
//  con qué precio, cuánto cuesta, el margen y la lista de compras completa.
//  Tablas: planes_produccion + plan_items. Funciones: guardar_plan_completo (solo en borrador),
//  aprobar_plan (guarda un snapshot), reabrir_plan y cerrar_plan.
//  - Nunca se cambian precios de recetas, paquetes o reventa desde un plan: el precio de cada
//    fila es solo para este plan.
//  - Costo por porción: window.kmApp (calcReceta); costo de un paquete: window.kmProduccion.
//    Porcentajes: window.kmMargenes, en la base de Configuración › Ganancia (sobre el costo o sobre
//    el precio) y con el piso/techo generales. En un plan aprobado se recalculan desde el precio y el
//    costo guardados; su margen_pct guardado sigue siendo sobre el precio, como siempre.
//  - Lista de compras: window.kmApp.necesidadesReceta (calcularInsumosNecesarios + la misma
//    conversión de unidades del carrito). No hay stock todavía: es lo que necesitas en total.
//  - Nada se borra: papelera = deleted_at.
// =========================================================
(function () {
  'use strict';

  const P = window.kmProduccion;
  const M = window.kmMargenes;
  const cont = document.getElementById('prodview-planes');
  if (!P || !M || !cont) return;
  const { esc, money, pct, num, norm, fechaCorta, aviso, esAdmin, ejecutar, badgeMargen, crearModal, abrirModal, cerrarModal } = P;
  const sb = () => window.supabaseClient;
  const V = window.kmVigencia; // vigencia de precios (misma regla que Insumos)
  const vigDe = x => (x && x.estado_precio ? { estado: x.estado_precio, texto: x.texto_precio || '' } : null);
  const $ = id => document.getElementById(id);

  const TIPOS = ['Panetón', 'Desayunos', 'Día de la Madre', 'Otro'];
  const ESTADO = { borrador: 'Borrador', aprobado: 'Aprobado', cerrado: 'Cerrado' };
  const cantidadTxt = n => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 });
  const numTxt = n => (n === null || n === undefined ? '' : String(n).replace('.', ','));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

  let planes = [];
  let cargadoPlanes = false;
  let errorPlanes = '';

  const filaAPlan = (f, items) => ({
    id: f.id, nombre: f.nombre || '', tipo: f.tipo || '', fechaEvento: f.fecha_evento || '', estado: f.estado || 'borrador',
    notas: f.notas || '', aprobadoAt: f.aprobado_at || null, aprobadoPor: f.aprobado_por || null, snapshot: f.snapshot || null,
    items: items.filter(i => i.plan_id === f.id).sort((a, b) => (a.posicion || 0) - (b.posicion || 0)).map(i => ({
      recetaId: i.receta_id || null, paqueteId: i.paquete_id || null, reventaId: i.producto_reventa_id || null,
      cantidad: Number(i.cantidad) || 0,
      precioVenta: i.precio_venta === null || i.precio_venta === undefined ? null : Number(i.precio_venta),
    })),
  });

  async function cargarPlanes() {
    if (!esAdmin() || !sb()) return;
    errorPlanes = '';
    try {
      const filas = (await ejecutar(sb().from('planes_produccion').select('*').is('deleted_at', null).order('nombre'))) || [];
      const ids = filas.map(f => f.id);
      const items = ids.length ? (await ejecutar(sb().from('plan_items').select('*').in('plan_id', ids))) || [] : [];
      planes = filas.map(f => filaAPlan(f, items));
      cargadoPlanes = true;
    } catch (err) {
      console.warn('Planes: no se pudieron cargar', err);
      errorPlanes = kmTextoError(err);
    }
    renderLista();
  }

  // ---------------- cálculo (con los costos de hoy) ----------------
  function contexto() { return { recetas: new Map(P.recetasCosto().map(r => [r.id, r])) }; }
  const tipoDe = it => (it.recetaId ? 'receta' : it.paqueteId ? 'paquete' : 'reventa');
  const idDe = it => it.recetaId || it.paqueteId || it.reventaId;
  function infoPlanItem(it, ctx) {
    if (it.recetaId) {
      const r = ctx.recetas.get(it.recetaId);
      return r ? { nombre: r.nombre, grupo: 'Mi producto', costoUnit: r.costoPorcion || 0, precioVigente: r.precioVenta || null, incompleto: r.incompleto, sinPrecioVenta: r.sinPrecioVenta }
        : { nombre: '(receta eliminada)', grupo: 'Mi producto', costoUnit: 0, precioVigente: null, incompleto: true };
    }
    if (it.paqueteId) {
      const p = P.paquetes().find(x => x.id === it.paqueteId);
      return p ? { nombre: p.nombre, grupo: 'Paquete', costoUnit: P.costoPaquete(p.items, ctx.recetas), precioVigente: p.precioVenta, incompleto: p.items.some(x => P.infoItem(x, ctx.recetas).incompleto) }
        : { nombre: '(paquete no encontrado)', grupo: 'Paquete', costoUnit: 0, precioVigente: null, incompleto: true };
    }
    const rv = P.reventa().find(x => x.id === it.reventaId);
    const ic = rv ? window.kmCostoReventaInfo(rv) : null; // función central: manual o desde su insumo
    return rv ? { nombre: rv.nombre, grupo: 'Reventa', costoUnit: ic.costo, precioVigente: rv.precioVenta, incompleto: ic.incompleto }
      : { nombre: '(producto no encontrado)', grupo: 'Reventa', costoUnit: 0, precioVigente: null, incompleto: true };
  }
  function calcFila(it, ctx) {
    const inf = infoPlanItem(it, ctx);
    const cantidad = Number(it.cantidad) || 0;
    const precio = it.precioVenta === null || it.precioVenta === undefined || !isFinite(it.precioVenta) ? null : Number(it.precioVenta);
    const sinCosto = !!inf.incompleto && !(inf.costoUnit > 0); // costo 0 o vacío: sin margen
    return {
      ...inf, cantidad, precio, sinCosto,
      costoTotal: inf.costoUnit * cantidad,
      ingreso: (precio || 0) * cantidad,
      margen: precio === null || sinCosto ? null : M.porcentaje(precio, inf.costoUnit),
    };
  }
  function totales(filas) {
    const costo = filas.reduce((s, f) => s + f.costoTotal, 0);
    const ingreso = filas.reduce((s, f) => s + f.ingreso, 0);
    return { costo, ingreso, ganancia: ingreso - costo, margen: M.porcentaje(ingreso, costo) };
  }

  // lista de compras: recetas (y las de cada paquete) desplegadas en insumos, otros costos aparte
  // y reventa aparte. Cantidad de cada ingrediente = cantidad en la receta × (cantidad ÷ porciones).
  function listaCompras(items) {
    const insumos = new Map(), otros = new Map(), reventa = new Map();
    const agregarReceta = (id, porciones) => {
      const n = window.kmApp && window.kmApp.necesidadesReceta ? window.kmApp.necesidadesReceta(id, porciones) : null;
      if (!n) return;
      n.ingredientes.forEach(ing => {
        const clave = ing.insumoId && !ing.incompatible ? ing.insumoId : `x|${ing.nombre}|${ing.unidad}`;
        const a = insumos.get(clave) || { insumo_id: ing.insumoId, nombre: ing.nombre, categoria: ing.categoria || '', proveedor: ing.proveedor || '', unidad: ing.unidadCorta, cantidad: 0, costo: 0, sin_precio: false, unidad_no_corresponde: false,
          merma_pct: ing.mermaPct || 0,
          estado_precio: ing.vigencia ? ing.vigencia.estado : null, texto_precio: ing.vigencia ? ing.vigencia.texto : '', dias_precio: ing.vigencia ? ing.vigencia.dias : null };
        a.cantidad += ing.cantidad;
        a.costo += ing.costo;
        a.sin_precio = a.sin_precio || ing.sinPrecio;
        a.unidad_no_corresponde = a.unidad_no_corresponde || ing.incompatible;
        insumos.set(clave, a);
      });
      n.otros.forEach(o => {
        const clave = `${norm(o.concepto)}|${o.precioUnitario}`;
        const a = otros.get(clave) || { concepto: o.concepto || '(sin concepto)', precio_unitario: o.precioUnitario, cantidad: 0, costo: 0 };
        a.cantidad += o.cantidad;
        a.costo += o.costo;
        otros.set(clave, a);
      });
    };
    const agregarReventa = (id, cantidad) => {
      const rv = P.reventa().find(x => x.id === id);
      const vg = rv && P.vigCosto ? P.vigCosto(rv) : null;
      const ic = rv ? window.kmCostoReventaInfo(rv) : null; // función central: manual o desde su insumo
      const a = reventa.get(id) || { id, nombre: rv ? rv.nombre : '(producto no encontrado)', categoria: rv ? rv.categoria : '', proveedor: rv ? rv.proveedor : '', cantidad: 0, costo: 0,
        estado_precio: vg ? vg.estado : null, texto_precio: vg ? vg.texto : '', dias_precio: vg ? vg.dias : null, costo_incompleto: !ic || ic.incompleto };
      a.cantidad += cantidad;
      a.costo += (ic ? ic.costo : 0) * cantidad;
      reventa.set(id, a);
    };
    items.forEach(it => {
      const cant = Number(it.cantidad) || 0;
      if (it.recetaId) agregarReceta(it.recetaId, cant);
      else if (it.paqueteId) {
        const p = P.paquetes().find(x => x.id === it.paqueteId);
        if (p) p.items.forEach(pi => (pi.recetaId ? agregarReceta(pi.recetaId, pi.cantidad * cant) : agregarReventa(pi.reventaId, pi.cantidad * cant)));
      } else if (it.reventaId) agregarReventa(it.reventaId, cant);
    });
    const porCategoria = (a, b) => ((a.categoria || '￿').localeCompare(b.categoria || '￿')) || a.nombre.localeCompare(b.nombre);
    const lista = {
      insumos: [...insumos.values()].sort(porCategoria),
      otros_costos: [...otros.values()].sort((a, b) => a.concepto.localeCompare(b.concepto)),
      reventa: [...reventa.values()].sort(porCategoria),
    };
    // "A comprar (con merma)" = necesario ÷ (1 − merma). El costo estimado ya es sobre esa
    // cantidad: sale de calcReceta, que usa el costo efectivo del insumo (precio con merma).
    lista.insumos.forEach(x => { x.cantidad_comprar = x.cantidad / Math.max(1 - (x.merma_pct || 0) / 100, 0.0001); });
    lista.total_insumos = lista.insumos.reduce((s, x) => s + x.costo, 0);
    lista.total_otros = lista.otros_costos.reduce((s, x) => s + x.costo, 0);
    lista.total_reventa = lista.reventa.reduce((s, x) => s + x.costo, 0);
    lista.total = lista.total_insumos + lista.total_otros + lista.total_reventa;
    return lista;
  }

  // precios por revisar en la lista de compras (insumos y reventa). soloVencidosViejos: sin "sin precio"
  function preciosPorRevisar(lista, soloVencidosViejos) {
    const ok = e => e && (soloVencidosViejos ? (e === 'vencido' || e === 'viejo') : e !== 'vigente');
    return [
      ...lista.insumos.filter(x => ok(x.estado_precio)).map(x => ({ tipo: 'insumo', id: x.insumo_id, nombre: x.nombre, estado: x.estado_precio, dias: x.dias_precio, texto: x.texto_precio })),
      ...lista.reventa.filter(x => ok(x.estado_precio)).map(x => ({ tipo: 'reventa', id: x.id, nombre: x.nombre, estado: x.estado_precio, dias: x.dias_precio, texto: x.texto_precio })),
    ];
  }
  function avisoPreciosHTML(lista, titulo) {
    if (!lista.length) return '';
    return `<div class="vig-aviso" role="status"><b>⚠ ${esc(titulo)}</b><ul>${lista.map(x => `<li>${esc(x.nombre)}${x.tipo === 'reventa' ? ' (reventa)' : ''} — ${V.etiqueta[x.estado] || x.estado}: ${esc(x.texto)}</li>`).join('')}</ul>
      <span class="cell-muted">El costo se calcula igual, pero estos precios pueden no estar al día. Solo es un aviso.</span></div>`;
  }

  function armarSnapshot(nombre, items) {
    const ctx = contexto();
    const filas = items.map(it => ({ it, f: calcFila(it, ctx) }));
    const t = totales(filas.map(x => x.f));
    const lista = listaCompras(items);
    const redondearLista = l => ({
      ...l,
      insumos: l.insumos.map(x => ({ ...x, cantidad: Math.round(x.cantidad * 1000) / 1000, cantidad_comprar: Math.round(x.cantidad_comprar * 1000) / 1000, costo: r2(x.costo) })),
      otros_costos: l.otros_costos.map(x => ({ ...x, cantidad: Math.round(x.cantidad * 1000) / 1000, costo: r2(x.costo) })),
      reventa: l.reventa.map(x => ({ ...x, cantidad: Math.round(x.cantidad * 1000) / 1000, costo: r2(x.costo) })),
      total_insumos: r2(l.total_insumos), total_otros: r2(l.total_otros), total_reventa: r2(l.total_reventa), total: r2(l.total),
    });
    return {
      version: 1,
      plan: nombre,
      generado_at: new Date().toISOString(),
      margen_minimo: M.MARGEN_MINIMO,
      margen_objetivo: M.MARGEN_OBJETIVO,
      margen_base: M.base(),
      items: filas.map(({ it, f }) => ({
        tipo: tipoDe(it), id: idDe(it), nombre: f.nombre, cantidad: f.cantidad,
        precio_venta: f.precio, costo_unitario: r2(f.costoUnit), costo_total: r2(f.costoTotal), ingreso: r2(f.ingreso),
        margen_pct: f.margen === null ? null : r2(M.margenSobrePrecio(f.precio, f.costoUnit)), costo_incompleto: !!f.incompleto, sin_precio_venta: f.precio === null,
      })),
      totales: { costo: r2(t.costo), ingreso: r2(t.ingreso), ganancia: r2(t.ganancia), margen_pct: t.margen === null ? null : r2(M.margenSobrePrecio(t.ingreso, t.costo)) },
      lista_compras: redondearLista(lista),
      // insumos y reventa con precio vencido o viejo al momento de aprobar
      precios_por_revisar: preciosPorRevisar(lista, true),
    };
  }
  // costo e ingreso para la lista: aprobado/cerrado = snapshot; borrador = costos de hoy
  function resumenPlan(p) {
    if (p.estado !== 'borrador' && p.snapshot && p.snapshot.totales) {
      const t = p.snapshot.totales;
      return { costo: Number(t.costo) || 0, ingreso: Number(t.ingreso) || 0, margen: t.margen_pct === null || t.margen_pct === undefined ? null : M.porcentaje(Number(t.ingreso) || 0, Number(t.costo) || 0) };
    }
    const ctx = contexto();
    return totales(p.items.map(it => calcFila(it, ctx)));
  }

  // ---------------- estructura ----------------
  cont.innerHTML = `
    <div class="view-toolbar">
      <button type="button" class="btn btn-primary" id="prodNuevoPlan">+ Nuevo plan</button>
      <input type="search" id="planBuscar" class="prod-buscar" placeholder="Buscar plan..." autocomplete="off">
      <select id="planFiltroEstado" aria-label="Filtrar por estado"><option value="">Todos los estados</option><option value="borrador">Borrador</option><option value="aprobado">Aprobado</option><option value="cerrado">Cerrado</option></select>
      <button type="button" class="btn btn-ghost empuja-derecha" id="planPapelera">🗑 Papelera</button>
    </div>
    <p class="usuarios-error" id="planError" hidden></p>
    <div class="table-wrap">
      <table class="data-table prod-tabla" id="planTabla">
        <thead><tr><th>Plan</th><th>Tipo</th><th>Fecha del evento</th><th>Estado</th><th class="num">Costo total</th><th class="num">Ingreso esperado</th><th>Ganancia %</th><th class="col-actions">Acciones</th></tr></thead>
        <tbody id="planTbody"></tbody>
      </table>
      <p class="empty-state" id="planVacio" hidden></p>
    </div>`;

  crearModal('prodModalPlan', 'Plan', `
      <div class="plan-estado-banner" id="planBanner" hidden></div>
      <div class="plan-resumen" id="planResumen" aria-live="polite"></div>
      <div id="planAvisoVigencia"></div>
      <form id="planForm" novalidate>
        <div class="form-row form-row-split">
          <div><label for="planNombre">Nombre</label><input type="text" id="planNombre" maxlength="120" placeholder="Ej: Panetón navideño 2026"></div>
          <div><label for="planTipo">Tipo</label><input type="text" id="planTipo" list="planListaTipos" placeholder="Elige o escribe otro"></div>
        </div>
        <datalist id="planListaTipos">${TIPOS.map(t => `<option value="${esc(t)}">`).join('')}</datalist>
        <div class="form-row form-row-split">
          <div><label for="planFecha">Fecha del evento (opcional)</label><input type="date" id="planFecha"></div>
          <div><label for="planNotas">Notas (opcional)</label><input type="text" id="planNotas" maxlength="300"></div>
        </div>
        <div class="prod-contenido">
          <h4>Qué vas a vender</h4>
          <div class="prod-buscador" id="planBuscadorWrap">
            <input type="search" id="planBuscarItem" class="prod-buscar" placeholder="Busca una receta, un paquete o un producto de reventa..." autocomplete="off" aria-controls="planResultados">
            <div class="prod-resultados" id="planResultados" hidden></div>
          </div>
          <div class="table-wrap">
            <table class="data-table prod-items plan-items">
              <thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Precio de venta</th><th class="num">Costo unit.</th><th class="num">Costo</th><th class="num">Ingreso</th><th>Ganancia %</th><th></th></tr></thead>
              <tbody id="planItems"></tbody>
            </table>
          </div>
          <p class="field-note">Para las recetas, la cantidad son las porciones o unidades a vender. El precio de cada fila es solo para este plan: no cambia el precio de la receta, del paquete ni del producto.</p>
        </div>
        <details class="plan-compras" id="planCompras">
          <summary>🛒 Lista de compras</summary>
          <div id="planComprasContenido"></div>
        </details>
        <p class="auth-error" id="planFormError" role="alert" hidden></p>
      </form>`,
    `<button type="button" class="btn btn-ghost" data-prod-cerrar="prodModalPlan" id="planBtnCerrarVentana">Cancelar</button>
     <button type="button" class="btn btn-ghost" id="planBtnImprimir">🖨 Imprimir lista de compras</button>
     <button type="button" class="btn btn-ghost" id="planBtnDuplicar" hidden>Duplicar</button>
     <button type="button" class="btn btn-ghost" id="planBtnReabrir" hidden>Reabrir para editar</button>
     <button type="button" class="btn btn-ghost" id="planBtnCerrarPlan" hidden>Cerrar plan</button>
     <button type="button" class="btn btn-ghost" id="planBtnGuardar">Guardar</button>
     <button type="button" class="btn btn-primary" id="planBtnAprobar">Aprobar plan</button>`, true);

  crearModal('prodModalAprobar', 'Aprobar plan', `<div id="planAprobarContenido"></div><p class="auth-error" id="planAprobarError" role="alert" hidden></p>`,
    `<button type="button" class="btn btn-ghost" id="planAprobarVolver">Volver a revisar</button>
     <button type="button" class="btn btn-primary" id="planAprobarSi">Aprobar de todas formas</button>`);

  crearModal('prodModalPlanPapelera', 'Papelera de planes', `
      <p class="field-note">Aquí nada se borra para siempre: puedes restaurar los planes que enviaste a la papelera.</p>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Plan</th><th>Enviado</th><th class="col-actions"></th></tr></thead>
        <tbody id="planPapeleraLista"></tbody></table>
        <p class="empty-state" id="planPapeleraVacia" hidden>La papelera está vacía.</p></div>
      <p class="auth-error" id="planPapeleraError" role="alert" hidden></p>`,
    '<button type="button" class="btn btn-primary" data-prod-cerrar="prodModalPlanPapelera">Cerrar</button>');

  // ---------------- lista de planes ----------------
  function chipEstado(e) { return `<span class="plan-estado plan-estado-${esc(e)}">${ESTADO[e] || esc(e)}</span>`; }
  function renderLista() {
    const err = $('planError');
    err.hidden = !errorPlanes;
    err.textContent = errorPlanes ? `No se pudieron cargar los planes: ${errorPlanes}` : '';
    const q = norm($('planBuscar').value);
    const est = $('planFiltroEstado').value;
    const orden = { borrador: 0, aprobado: 1, cerrado: 2 };
    const lista = planes
      .filter(p => (!est || p.estado === est) && (!q || norm(p.nombre).includes(q) || norm(p.tipo).includes(q)))
      .sort((a, b) => (orden[a.estado] - orden[b.estado]) || (a.fechaEvento || '9999').localeCompare(b.fechaEvento || '9999') || a.nombre.localeCompare(b.nombre));
    $('planTbody').innerHTML = lista.map(p => {
      const r = resumenPlan(p);
      return `<tr data-plan="${esc(p.id)}">
        <td data-label="Plan" class="cell-nombre">${esc(p.nombre)}<div class="cell-muted prod-notas">${p.items.length} producto${p.items.length === 1 ? '' : 's'}</div></td>
        <td data-label="Tipo">${esc(p.tipo) || '<span class="cell-muted">—</span>'}</td>
        <td data-label="Fecha del evento">${p.fechaEvento ? fechaCorta(p.fechaEvento) : '<span class="cell-muted">Sin fecha</span>'}</td>
        <td data-label="Estado">${chipEstado(p.estado)}</td>
        <td data-label="Costo total" class="num">${money(r.costo)}</td>
        <td data-label="Ingreso esperado" class="num">${money(r.ingreso)}</td>
        <td data-label="Ganancia %">${badgeMargen(r.margen)}</td>
        <td class="col-actions prod-acciones">
          <button type="button" class="btn btn-ghost btn-sm" data-plan-abrir="${esc(p.id)}">${p.estado === 'borrador' ? 'Editar' : 'Ver'}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-plan-duplicar="${esc(p.id)}">Duplicar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-plan-papelera="${esc(p.id)}" title="Enviar a la papelera">🗑</button>
        </td></tr>`;
    }).join('');
    const vacio = $('planVacio');
    vacio.hidden = lista.length > 0;
    vacio.textContent = !cargadoPlanes ? 'Cargando…' : (planes.length ? 'No hay planes que coincidan.' : 'Todavía no hay planes. Crea el primero con «+ Nuevo plan».');
  }
  $('planBuscar').addEventListener('input', renderLista);
  $('planFiltroEstado').addEventListener('change', renderLista);

  $('planTbody').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.planAbrir || b.dataset.planDuplicar || b.dataset.planPapelera;
    const p = id && planes.find(x => x.id === id);
    if (!p) return;
    if (b.dataset.planAbrir) abrirPlan(p);
    else if (b.dataset.planDuplicar) duplicar(p);
    else if (b.dataset.planPapelera && confirm(`¿Enviar el plan “${p.nombre}” a la papelera? Podrás restaurarlo después.`)) enviarPapelera(p);
  });
  async function enviarPapelera(p) {
    if (P.puedeEliminar && !P.puedeEliminar()) return;
    try {
      await ejecutar(sb().from('planes_produccion').update({ deleted_at: new Date().toISOString() }).eq('id', p.id));
      aviso('Plan enviado a la papelera');
      await cargarPlanes();
    } catch (err) {
      console.warn('Planes: no se pudo enviar a la papelera', err);
      aviso(`No se pudo enviar a la papelera: ${kmTextoError(err)}`);
    }
  }
  async function abrirPapelera() {
    $('planPapeleraLista').innerHTML = '<tr><td colspan="3" class="cell-muted">Cargando…</td></tr>';
    $('planPapeleraVacia').hidden = true;
    abrirModal('prodModalPlanPapelera');
    try {
      const filas = (await ejecutar(sb().from('planes_produccion').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false }))) || [];
      $('planPapeleraLista').innerHTML = filas.map(f => `<tr><td>${esc(f.nombre || '(sin nombre)')} ${chipEstado(f.estado || 'borrador')}</td>
        <td class="cell-muted cell-nowrap">${f.deleted_at ? fechaCorta(f.deleted_at) : ''}</td>
        <td class="col-actions"><button type="button" class="btn btn-ghost btn-sm" data-plan-restaurar="${esc(f.id)}">↺ Restaurar</button></td></tr>`).join('');
      $('planPapeleraVacia').hidden = filas.length > 0;
    } catch (err) {
      $('planPapeleraLista').innerHTML = '';
      const p = $('planPapeleraError');
      p.textContent = `No se pudo abrir la papelera: ${kmTextoError(err)}`;
      p.hidden = false;
    }
  }
  $('planPapelera').addEventListener('click', abrirPapelera);
  $('planPapeleraLista').addEventListener('click', async e => {
    const b = e.target.closest('[data-plan-restaurar]');
    if (!b) return;
    b.disabled = true;
    try {
      await ejecutar(sb().from('planes_produccion').update({ deleted_at: null }).eq('id', b.dataset.planRestaurar));
      aviso('Plan restaurado');
      await cargarPlanes();
      await abrirPapelera();
    } catch (err) {
      const p = $('planPapeleraError');
      p.textContent = `No se pudo restaurar: ${kmTextoError(err)}`;
      p.hidden = false;
      b.disabled = false;
    }
  });

  // ---------------- editor ----------------
  // editor = { id, esNuevo, estado, plan (el original, si existe), items: [...] }
  let editor = null;
  function abrirPlan(p, opciones) {
    const op = opciones || {};
    editor = {
      id: op.nuevoId || (p ? p.id : crypto.randomUUID()),
      esNuevo: !p || !!op.nuevoId,
      estado: op.nuevoId || !p ? 'borrador' : p.estado,
      plan: op.nuevoId ? null : p,
      items: p ? p.items.map(it => ({ ...it })) : [],
    };
    $('planNombre').value = p ? (op.nombre || p.nombre) : '';
    $('planTipo').value = p ? p.tipo : '';
    $('planFecha').value = p && !op.sinFecha ? (p.fechaEvento || '') : '';
    $('planNotas').value = p ? p.notas : '';
    $('planBuscarItem').value = '';
    $('planResultados').hidden = true;
    $('prodModalPlanTitulo').textContent = op.titulo || (editor.esNuevo ? 'Nuevo plan' : (editor.estado === 'borrador' ? 'Editar plan' : `Plan ${ESTADO[editor.estado].toLowerCase()}`));
    pintarModo();
    renderEditor();
    abrirModal('prodModalPlan');
    if (editor.estado === 'borrador') $('planNombre').focus();
  }
  function soloLectura() { return !!editor && editor.estado !== 'borrador'; }
  function pintarModo() {
    const ro = soloLectura();
    ['planNombre', 'planTipo', 'planFecha', 'planNotas'].forEach(id => { $(id).disabled = ro; });
    $('planBuscadorWrap').hidden = ro;
    $('planBtnGuardar').hidden = ro;
    $('planBtnAprobar').hidden = ro;
    $('planBtnReabrir').hidden = editor.estado !== 'aprobado';
    $('planBtnCerrarPlan').hidden = editor.estado !== 'aprobado';
    $('planBtnDuplicar').hidden = editor.estado !== 'cerrado';
    $('planBtnCerrarVentana').textContent = ro ? 'Cerrar' : 'Cancelar';
    const banner = $('planBanner');
    if (!ro) { banner.hidden = true; banner.innerHTML = ''; return; }
    const p = editor.plan;
    const quien = p && p.aprobadoPor && window.kmApp && window.kmApp.nombreUsuario ? window.kmApp.nombreUsuario(p.aprobadoPor) : '';
    const cuando = p && p.aprobadoAt ? new Date(p.aprobadoAt).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    let html = `${chipEstado(editor.estado)} <span>Aprobado${cuando ? ` el ${esc(cuando)}` : ''}${quien ? ` por ${esc(quien)}` : ''}.</span>
      <span class="cell-muted">${editor.estado === 'cerrado' ? 'Plan cerrado: solo para consulta (puedes duplicarlo).' : 'Solo lectura: para cambiarlo, reábrelo.'} Se muestran los costos y precios del momento de la aprobación.</span>`;
    if (p && p.snapshot && p.snapshot.totales) {
      const ctx = contexto();
      const costoHoy = totales(p.items.map(it => calcFila(it, ctx))).costo;
      const dif = r2(costoHoy - (Number(p.snapshot.totales.costo) || 0));
      if (Math.abs(dif) >= 0.01) html += `<p class="plan-cambio-costos" id="planCambioCostos">⚠ Los costos de insumos cambiaron desde que se aprobó: hoy el plan cuesta ${money(costoHoy)} (al aprobar: ${money(p.snapshot.totales.costo)}), diferencia ${dif > 0 ? '+' : '−'}${money(Math.abs(dif))}.</p>`;
    } else if (p) {
      html += '<p class="plan-cambio-costos">Este plan no tiene datos guardados de la aprobación: se muestran los costos de hoy.</p>';
    }
    banner.innerHTML = html;
    banner.hidden = false;
  }
  // filas que se muestran: snapshot (aprobado/cerrado) o cálculo de hoy (borrador)
  function filasEditor() {
    const p = editor.plan;
    if (soloLectura() && p && p.snapshot && Array.isArray(p.snapshot.items)) {
      return p.snapshot.items.map(s => ({
        nombre: s.nombre, grupo: s.tipo === 'receta' ? 'Mi producto' : s.tipo === 'paquete' ? 'Paquete' : 'Reventa',
        cantidad: Number(s.cantidad) || 0, precio: s.precio_venta === null || s.precio_venta === undefined ? null : Number(s.precio_venta),
        costoUnit: Number(s.costo_unitario) || 0, costoTotal: Number(s.costo_total) || 0, ingreso: Number(s.ingreso) || 0,
        margen: s.margen_pct === null || s.margen_pct === undefined ? null : M.porcentaje(Number(s.precio_venta), Number(s.costo_unitario) || 0), incompleto: !!s.costo_incompleto,
        sinCosto: !!s.costo_incompleto && !(Number(s.costo_unitario) > 0),
      }));
    }
    const ctx = contexto();
    return editor.items.map(it => calcFila(it, ctx));
  }
  function renderEditor() {
    if (!editor) return;
    const ro = soloLectura();
    const filas = filasEditor();
    $('planItems').innerHTML = filas.length ? filas.map((f, i) => `<tr data-fila="${i}">
        <td data-label="Producto">${esc(f.nombre)} <span class="cell-muted prod-grupo">${esc(f.grupo)}</span>
          ${f.incompleto ? '<div class="prod-alerta">Este producto tiene costo incompleto</div>' : ''}
          ${!ro && f.sinPrecioVenta && f.precio === null ? '<div class="prod-aviso">Sin precio de venta</div>' : ''}</td>
        <td data-label="Cantidad" class="num">${ro ? cantidadTxt(f.cantidad) : `<input type="text" inputmode="decimal" class="prod-cantidad" data-plan-cant="${i}" value="${numTxt(f.cantidad)}" aria-label="Cantidad de ${esc(f.nombre)}">`}</td>
        <td data-label="Precio de venta" class="num">${ro ? (f.precio === null ? '<span class="cell-muted">Sin precio</span>' : money(f.precio)) : `<input type="text" inputmode="decimal" class="prod-cantidad" data-plan-precio="${i}" value="${numTxt(f.precio)}" placeholder="Sin precio" aria-label="Precio de venta de ${esc(f.nombre)}">`}</td>
        <td data-label="Costo unit." class="num">${money(f.costoUnit)}</td>
        <td data-label="Costo" class="num" data-celda="costo">${money(f.costoTotal)}</td>
        <td data-label="Ingreso" class="num" data-celda="ingreso">${money(f.ingreso)}</td>
        <td data-label="Ganancia %" data-celda="margen">${badgeMargen(f.margen, f.sinCosto)}</td>
        <td class="col-actions">${ro ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-plan-quitar="${i}" aria-label="Quitar ${esc(f.nombre)}">Quitar</button>`}</td></tr>`).join('')
      : `<tr><td colspan="8" class="cell-muted">${ro ? 'Sin productos.' : 'Todavía no hay productos: búscalos arriba para agregarlos.'}</td></tr>`;
    renderResumen(filas);
    renderCompras();
  }
  function renderResumen(filas) {
    let t;
    const p = editor.plan;
    if (soloLectura() && p && p.snapshot && p.snapshot.totales) {
      const s = p.snapshot.totales;
      t = { costo: Number(s.costo) || 0, ingreso: Number(s.ingreso) || 0, ganancia: Number(s.ganancia) || 0, margen: s.margen_pct === null || s.margen_pct === undefined ? null : M.porcentaje(Number(s.ingreso) || 0, Number(s.costo) || 0) };
    } else t = totales(filas || filasEditor());
    const n = M.nivelMargen(t.margen);
    const res = $('planResumen');
    res.className = `plan-resumen prod-calculo prod-calculo-${n}`;
    res.innerHTML = `<div class="prod-calculo-grid">
        <div><span>Costo total</span><b id="planResCosto">${money(t.costo)}</b></div>
        <div><span>Ingreso esperado</span><b id="planResIngreso">${money(t.ingreso)}</b></div>
        <div><span>Ganancia</span><b id="planResGanancia">${money(t.ganancia)}</b></div>
        <div><span>${M.base() === 'precio' ? 'Margen sobre precio' : 'Ganancia sobre costo'}</span><b id="planResMargen">${M.texto(t.margen)}</b></div>
      </div>`;
  }
  // HTML de la lista de compras (sirve para la pantalla y para imprimir)
  function comprasHTML(l, paraImprimir) {
    if (!l || (!l.insumos.length && !l.otros_costos.length && !l.reventa.length)) return '<p class="cell-muted">Agrega productos al plan para ver qué necesitas comprar.</p>';
    let html = '';
    if (l.insumos.length) {
      // los planes aprobados antes de este cambio no traen la cantidad con merma: solo "Necesario"
      const conMerma = l.insumos.some(x => x.cantidad_comprar !== undefined && x.cantidad_comprar !== null);
      const nCols = conMerma ? 6 : 5;
      html += `<h5>Insumos</h5><table class="data-table plan-compras-tabla"><thead><tr><th>Insumo</th><th class="num">Necesario</th>${conMerma ? '<th class="num">A comprar (con merma)</th>' : ''}<th>Unidad</th><th class="num">Costo estimado</th><th>Proveedor</th></tr></thead><tbody>`;
      let cat = null;
      l.insumos.forEach(x => {
        const c = x.categoria || 'Sin categoría';
        if (c !== cat) { cat = c; html += `<tr class="plan-compras-cat"><td colspan="${nCols}">${esc(c)}</td></tr>`; }
        const marca = x.sin_precio ? `<span class="${paraImprimir ? 'imp-ambar' : 'prod-aviso'}">sin precio: costo incompleto</span>` : (x.unidad_no_corresponde ? `<span class="${paraImprimir ? 'imp-ambar' : 'prod-aviso'}">la unidad no corresponde: costo incompleto</span>` : '');
        html += `<tr class="${x.sin_precio || x.unidad_no_corresponde ? 'plan-sin-precio' : ''}"><td data-label="Insumo">${esc(x.nombre)} ${marca}${paraImprimir ? (vigDe(x) && V.porRevisar(vigDe(x)) && !x.sin_precio ? ` <span class="imp-ambar">(${esc(vigDe(x).texto)})</span>` : '') : (x.sin_precio ? '' : V.insignia(vigDe(x)))}</td><td data-label="Necesario" class="num">${cantidadTxt(x.cantidad)}</td>${conMerma ? `<td data-label="A comprar (con merma)" class="num"><b>${cantidadTxt(x.cantidad_comprar)}</b>${x.merma_pct ? ` <span class="${paraImprimir ? 'imp-nota' : 'cell-muted'}">(merma ${cantidadTxt(x.merma_pct)} %)</span>` : ''}</td>` : ''}<td data-label="Unidad">${esc(x.unidad)}</td><td data-label="Costo estimado" class="num">${money(x.costo)}</td><td data-label="Proveedor">${esc(x.proveedor) || '—'}</td></tr>`;
      });
      html += `</tbody><tfoot><tr><td colspan="${conMerma ? 4 : 3}">Total insumos</td><td class="num">${money(l.total_insumos)}</td><td></td></tr></tfoot></table>`;
    }
    if (l.otros_costos.length) {
      html += '<h5>Otros costos (mano de obra, servicios, etc.)</h5><table class="data-table plan-compras-tabla"><thead><tr><th>Concepto</th><th class="num">Cantidad</th><th class="num">Precio unit.</th><th class="num">Costo</th></tr></thead><tbody>';
      html += l.otros_costos.map(x => `<tr><td data-label="Concepto">${esc(x.concepto)}</td><td data-label="Cantidad" class="num">${cantidadTxt(x.cantidad)}</td><td data-label="Precio unit." class="num">${money(x.precio_unitario)}</td><td data-label="Costo" class="num">${money(x.costo)}</td></tr>`).join('');
      html += `</tbody><tfoot><tr><td colspan="3">Total otros costos</td><td class="num">${money(l.total_otros)}</td></tr></tfoot></table>`;
    }
    if (l.reventa.length) {
      html += '<h5>Reventa y empaque</h5><table class="data-table plan-compras-tabla"><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Costo</th><th>Proveedor</th></tr></thead><tbody>';
      html += l.reventa.map(x => `<tr><td data-label="Producto">${esc(x.nombre)}${x.costo_incompleto ? ` <span class="${paraImprimir ? 'imp-ambar' : 'prod-alerta'}">costo incompleto</span>` : ''}${paraImprimir ? (vigDe(x) && V.porRevisar(vigDe(x)) ? ` <span class="imp-ambar">(${esc(vigDe(x).texto)})</span>` : '') : V.insignia(vigDe(x))}</td><td data-label="Cantidad" class="num">${cantidadTxt(x.cantidad)}</td><td data-label="Costo" class="num">${money(x.costo)}</td><td data-label="Proveedor">${esc(x.proveedor) || '—'}</td></tr>`).join('');
      html += `</tbody><tfoot><tr><td>Total reventa y empaque</td><td></td><td class="num">${money(l.total_reventa)}</td><td></td></tr></tfoot></table>`;
    }
    html += `<p class="plan-compras-total">Total estimado de compras: <b>${money(l.total)}</b></p>`;
    return html;
  }
  function listaActual() {
    const p = editor && editor.plan;
    if (soloLectura() && p && p.snapshot && p.snapshot.lista_compras) return p.snapshot.lista_compras;
    return listaCompras(editor ? editor.items : []);
  }
  function renderCompras() {
    const l = listaActual();
    $('planComprasContenido').innerHTML = `<p class="field-note">Es lo que necesitas en total para este plan (todavía no se descuenta stock).</p>${comprasHTML(l, false)}`;
    const p = editor && editor.plan;
    const snap = soloLectura() && p && p.snapshot;
    $('planAvisoVigencia').innerHTML = snap
      ? avisoPreciosHTML(Array.isArray(snap.precios_por_revisar) ? snap.precios_por_revisar : [], 'Al aprobar, estos precios estaban por revisar')
      : avisoPreciosHTML(preciosPorRevisar(l, false), 'Precios por revisar en este plan');
  }

  // buscador: Mis productos (recetas), Paquetes (activos), Reventa y empaque (activos)
  function renderResultados() {
    const q = norm($('planBuscarItem').value.trim());
    const res = $('planResultados');
    if (!q) { res.hidden = true; res.innerHTML = ''; return; }
    const recs = P.recetasCosto().filter(r => norm(r.nombre).includes(q) || norm(r.categoria).includes(q)).slice(0, 10);
    const ctx = contexto();
    const pqs = P.paquetes().filter(p => p.activo && norm(p.nombre).includes(q)).slice(0, 10);
    const rvs = P.reventa().filter(r => r.activo && (norm(r.nombre).includes(q) || norm(r.categoria).includes(q))).slice(0, 10);
    const grupo = (titulo, items) => (items.length ? `<div class="prod-res-grupo">${titulo}</div>` + items.join('') : '');
    res.innerHTML = (grupo('Mis productos', recs.map(r => `<button type="button" class="prod-res-item" data-plan-agregar="receta" data-id="${esc(r.id)}"><span>${esc(r.nombre)}${r.incompleto ? ' <span class="prod-alerta">costo incompleto</span>' : ''}</span><b>${money(r.costoPorcion)} / porción</b></button>`))
      + grupo('Paquetes', pqs.map(p => `<button type="button" class="prod-res-item" data-plan-agregar="paquete" data-id="${esc(p.id)}"><span>${esc(p.nombre)}</span><b>${money(P.costoPaquete(p.items, ctx.recetas))}</b></button>`))
      + grupo('Reventa y empaque', rvs.map(r => `<button type="button" class="prod-res-item" data-plan-agregar="reventa" data-id="${esc(r.id)}"><span>${esc(r.nombre)}</span><b>${money(window.kmCostoReventa(r))}</b></button>`)))
      || '<p class="cell-muted prod-res-vacio">No hay productos que coincidan.</p>';
    res.hidden = false;
  }
  $('planBuscarItem').addEventListener('input', renderResultados);
  $('planResultados').addEventListener('click', e => {
    const b = e.target.closest('[data-plan-agregar]');
    if (!b || !editor || soloLectura()) return;
    const tipo = b.dataset.planAgregar, id = b.dataset.id;
    const campo = tipo === 'receta' ? 'recetaId' : tipo === 'paquete' ? 'paqueteId' : 'reventaId';
    const ya = editor.items.find(it => it[campo] === id);
    if (ya) ya.cantidad = Math.round(((Number(ya.cantidad) || 0) + 1) * 1000) / 1000; // mismo producto: suma, no duplica
    else {
      const it = { recetaId: null, paqueteId: null, reventaId: null, cantidad: 1, precioVenta: null };
      it[campo] = id;
      it.precioVenta = infoPlanItem(it, contexto()).precioVigente; // precio vigente por defecto (solo para este plan)
      editor.items.push(it);
    }
    $('planBuscarItem').value = '';
    renderResultados();
    renderEditor();
    $('planBuscarItem').focus();
  });
  // al escribir cantidad o precio solo se actualizan las celdas y totales (no se pierde el cursor)
  $('planItems').addEventListener('input', e => {
    const inp = e.target.closest('[data-plan-cant],[data-plan-precio]');
    if (!inp || !editor || soloLectura()) return;
    const i = Number(inp.dataset.planCant ?? inp.dataset.planPrecio);
    const v = num(inp.value);
    if (inp.dataset.planCant !== undefined) editor.items[i].cantidad = v === null || !isFinite(v) ? 0 : v;
    else editor.items[i].precioVenta = v === null || !isFinite(v) ? null : v;
    const f = calcFila(editor.items[i], contexto());
    const tr = inp.closest('tr');
    tr.querySelector('[data-celda="costo"]').textContent = money(f.costoTotal);
    tr.querySelector('[data-celda="ingreso"]').textContent = money(f.ingreso);
    tr.querySelector('[data-celda="margen"]').innerHTML = badgeMargen(f.margen, f.sinCosto);
    renderResumen();
    renderCompras();
  });
  $('planItems').addEventListener('click', e => {
    const b = e.target.closest('[data-plan-quitar]');
    if (!b || !editor || soloLectura()) return;
    editor.items.splice(Number(b.dataset.planQuitar), 1);
    renderEditor();
  });

  // ---------------- guardar ----------------
  function validar() {
    const nombre = $('planNombre').value.trim();
    if (!nombre) return 'Escribe el nombre del plan.';
    if (!editor.items.length) return 'Agrega al menos un producto al plan.';
    if (editor.items.some(it => !(Number(it.cantidad) > 0))) return 'Cada producto debe tener una cantidad mayor a 0.';
    if (editor.items.some(it => it.precioVenta !== null && !(it.precioVenta >= 0))) return 'Los precios deben ser números iguales o mayores a 0, o déjalos vacíos.';
    return '';
  }
  async function guardarEnBase() {
    await ejecutar(sb().rpc('guardar_plan_completo', {
      p_id: editor.id,
      p_nombre: $('planNombre').value.trim(),
      p_tipo: $('planTipo').value.trim() || null,
      p_fecha_evento: $('planFecha').value || null,
      p_notas: $('planNotas').value.trim() || null,
      p_items: editor.items.map(it => {
        const base = it.recetaId ? { receta_id: it.recetaId } : it.paqueteId ? { paquete_id: it.paqueteId } : { producto_reventa_id: it.reventaId };
        return { ...base, cantidad: Number(it.cantidad), precio_venta: it.precioVenta === null ? null : Number(it.precioVenta) };
      }),
    }));
    editor.esNuevo = false; // ya existe: si después falla la aprobación, no se crea otro
  }
  let ocupado = false;
  async function conBotones(botones, tarea) {
    if (ocupado) return;
    ocupado = true;
    botones.forEach(b => { b.disabled = true; });
    try { await tarea(); } finally { ocupado = false; botones.forEach(b => { b.disabled = false; }); }
  }
  function errorEditor(t) { const p = $('planFormError'); p.textContent = t; p.hidden = !t; }
  $('planBtnGuardar').addEventListener('click', () => {
    if (!editor || soloLectura()) return;
    errorEditor('');
    const v = validar();
    if (v) return errorEditor(v);
    const esNuevo = editor.esNuevo;
    conBotones([$('planBtnGuardar'), $('planBtnAprobar')], async () => {
      try {
        await guardarEnBase();
        cerrarModal('prodModalPlan');
        aviso(esNuevo ? 'Plan creado' : 'Plan guardado');
        await cargarPlanes();
      } catch (err) {
        console.warn('Planes: no se pudo guardar', err);
        errorEditor(`No se pudo guardar el plan: ${kmTextoError(err)}. Lo que escribiste sigue aquí: puedes intentar de nuevo.`);
      }
    });
  });
  $('planForm').addEventListener('submit', e => e.preventDefault());

  // ---------------- aprobar ----------------
  function avisosAprobacion() {
    const ctx = contexto();
    return editor.items.map(it => calcFila(it, ctx)).filter(f => f.incompleto || f.precio === null || M.nivelMargen(f.margen) === 'bajo');
  }
  $('planBtnAprobar').addEventListener('click', () => {
    if (!editor || soloLectura()) return;
    errorEditor('');
    const v = validar();
    if (v) return errorEditor(v);
    const avisos = avisosAprobacion();
    const precios = preciosPorRevisar(listaCompras(editor.items), true);
    const hay = avisos.length || precios.length;
    const nombre = $('planNombre').value.trim();
    $('planAprobarError').hidden = true;
    $('prodModalAprobarTitulo').textContent = hay ? 'Antes de aprobar, revisa esto' : 'Aprobar plan';
    const seccionPrecios = precios.length ? `<h4 class="plan-avisos-titulo">Precios por revisar</h4>
        <ul class="plan-avisos">${precios.map(x => `<li><b>${esc(x.nombre)}</b>${x.tipo === 'reventa' ? ' (reventa)' : ''} — ${V.etiqueta[x.estado]}: ${esc(x.texto)}</li>`).join('')}</ul>` : '';
    $('planAprobarContenido').innerHTML = !avisos.length && precios.length
      ? `${seccionPrecios}<p class="field-note">Esto solo te informa: no cambia ningún precio. Si apruebas, queda anotado en el plan qué precios estaban por revisar.</p>`
      : avisos.length
      ? `${seccionPrecios ? '' : ''}<p>Estos productos tienen ${M.MARGEN_MINIMO === null ? '' : `${M.etiqueta()} menor a ${M.texto(M.MARGEN_MINIMO)}, `}costo incompleto o no tienen precio:</p>
        <ul class="plan-avisos">${avisos.map(f => {
          const sug = M.precioSugerido(f.costoUnit);
          return `<li><b>${esc(f.nombre)}</b> — ${f.precio === null ? 'sin precio de venta' : `${M.etiqueta()} ${M.texto(f.margen)} (precio ${money(f.precio)})`}${f.incompleto ? ' · <span class="prod-alerta">costo incompleto</span>' : ''}
            ${sug ? `<div class="cell-muted">Precio sugerido para ${M.texto(M.MARGEN_OBJETIVO)}: <b>${money(sug)}</b></div>` : ''}</li>`;
        }).join('')}</ul>
        ${seccionPrecios}
        <p class="field-note">Esto solo te informa: no cambia ningún precio. Si apruebas, el plan queda guardado tal cual.</p>`
      : `<p>¿Aprobar el plan «${esc(nombre)}»? Quedarán guardados los costos, precios y la lista de compras de este momento, y para cambiarlo tendrás que reabrirlo.</p>`;
    $('planAprobarSi').textContent = hay ? 'Aprobar de todas formas' : 'Aprobar plan';
    $('planAprobarVolver').textContent = hay ? 'Volver a revisar' : 'Volver';
    abrirModal('prodModalAprobar');
  });
  $('planAprobarVolver').addEventListener('click', () => cerrarModal('prodModalAprobar'));
  $('planAprobarSi').addEventListener('click', () => {
    if (!editor || soloLectura()) return;
    const err = $('planAprobarError');
    err.hidden = true;
    conBotones([$('planAprobarSi'), $('planAprobarVolver'), $('planBtnGuardar'), $('planBtnAprobar')], async () => {
      try {
        await guardarEnBase(); // aprueba exactamente lo que ves
        const snapshot = armarSnapshot($('planNombre').value.trim(), editor.items);
        await ejecutar(sb().rpc('aprobar_plan', { p_id: editor.id, p_snapshot: snapshot }));
        cerrarModal('prodModalAprobar');
        cerrarModal('prodModalPlan');
        aviso('Plan aprobado');
        await cargarPlanes();
      } catch (e) {
        console.warn('Planes: no se pudo aprobar', e);
        err.textContent = `No se pudo aprobar el plan: ${kmTextoError(e)}. Lo que escribiste sigue en el editor.`;
        err.hidden = false;
      }
    });
  });

  // ---------------- reabrir, cerrar, duplicar, imprimir ----------------
  async function cambiarEstado(fn, okMsg, errMsg) {
    const id = editor.id;
    await conBotones([$('planBtnReabrir'), $('planBtnCerrarPlan')], async () => {
      try {
        await ejecutar(sb().rpc(fn, { p_id: id }));
        aviso(okMsg);
        await cargarPlanes();
        const p = planes.find(x => x.id === id);
        if (p) abrirPlan(p); else cerrarModal('prodModalPlan');
      } catch (e) {
        console.warn('Planes: no se pudo cambiar el estado', e);
        errorEditor(`${errMsg}: ${kmTextoError(e)}`);
      }
    });
  }
  $('planBtnReabrir').addEventListener('click', () => {
    if (!editor || editor.estado !== 'aprobado') return;
    errorEditor('');
    if (confirm('¿Reabrir el plan para editarlo? Vuelve a borrador y, al aprobarlo de nuevo, se guardarán los costos de ese momento.')) cambiarEstado('reabrir_plan', 'Plan reabierto: ya puedes editarlo', 'No se pudo reabrir el plan');
  });
  $('planBtnCerrarPlan').addEventListener('click', () => {
    if (!editor || editor.estado !== 'aprobado') return;
    errorEditor('');
    if (confirm('¿Cerrar el plan? Úsalo cuando ya pasó la fecha. Quedará solo para consulta (podrás duplicarlo).')) cambiarEstado('cerrar_plan', 'Plan cerrado', 'No se pudo cerrar el plan');
  });
  function duplicar(p) {
    abrirPlan(p, { nuevoId: crypto.randomUUID(), nombre: `${p.nombre} (copia)`, sinFecha: true, titulo: 'Nuevo plan (copia)' });
  }
  $('planBtnDuplicar').addEventListener('click', () => { if (editor && editor.plan) duplicar(editor.plan); });
  $('planBtnImprimir').addEventListener('click', () => {
    if (!editor) return;
    const nombre = $('planNombre').value.trim() || 'Plan sin nombre';
    const fecha = $('planFecha').value;
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Lista de compras — ${esc(nombre)}</title>
<style>
  @page{size:A4;margin:16mm} body{font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#000;margin:0;font-size:11pt}
  h1{font-size:18pt;margin:0 0 2px} .sub{color:#444;margin:0 0 14px;font-size:10.5pt} h5{font-size:12pt;margin:16px 0 6px;border-bottom:2px solid #000;padding-bottom:2px}
  table{width:100%;border-collapse:collapse} th,td{padding:5px 6px;border-bottom:1px solid #bbb;text-align:left;vertical-align:top} th{font-size:9.5pt;text-transform:uppercase}
  .num{text-align:right;white-space:nowrap} tfoot td{font-weight:800;border-top:2px solid #000;border-bottom:none}
  .plan-compras-cat td{font-weight:800;background:#f1f1f1} .imp-ambar{color:#8a5a00;font-weight:700;font-size:9.5pt} .plan-sin-precio td{background:#fff6e0}
  .plan-compras-total{font-size:12pt;margin-top:14px} .field-note{display:none} tr{break-inside:avoid}
</style></head><body>
  <h1>Lista de compras · ${esc(nombre)}</h1>
  <p class="sub">${fecha ? `Fecha del evento: ${fechaCorta(fecha)} · ` : ''}Generada el ${new Date().toLocaleDateString('es-CO')} · Es lo que necesitas en total (sin descontar stock).</p>
  ${comprasHTML(listaActual(), true)}
</body></html>`;
    const v = window.open('', '_blank');
    if (!v) { aviso('El navegador bloqueó la ventana. Permite ventanas emergentes para imprimir.'); return; }
    v.document.open();
    v.document.write(html);
    v.document.close();
    setTimeout(() => { try { v.focus(); v.print(); } catch (e) { /* sin impresión */ } }, 300);
  });

  $('prodNuevoPlan').addEventListener('click', () => abrirPlan(null));

  // ---------------- arranque ----------------
  // se refresca con Producción (recetas, paquetes y reventa ya cargados) y al abrir la sub-pestaña
  P.alCargar(() => { if (esAdmin()) cargarPlanes(); else { planes = []; cargadoPlanes = false; renderLista(); } });
  const sub = document.querySelector('[data-prodview="planes"]');
  if (sub) sub.addEventListener('click', () => { if (esAdmin()) cargarPlanes(); });
  renderLista();
})();
