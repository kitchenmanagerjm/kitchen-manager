// =========================================================
//  INFORME FINANCIERO MENSUAL (Finanzas › Informe; solo administrador)
//  Se lee al abrir la sub-sección y al cambiar de mes, solo el rango de fechas necesario (el mes,
//  el anterior para comparar y 6 meses para el gráfico); nunca se refresca solo.
//  1) Estado de resultados del mes:
//     - Ventas cobradas: mismo criterio que el cierre de Caja: pagos NO anulados de pedidos no
//       anulados (ni en la papelera), por la FECHA DEL PAGO.
//     - Costo de lo vendido: pedido_items_costos.costo_unitario × cantidad de los ítems de esos
//       pedidos, en la proporción cobrada en el mes (un pedido cobrado en dos meses reparte su
//       costo). Ítem sin costo o con incompleto=true: aviso, sin inventar cifra.
//     - Ganancia bruta (% con la regla de Configuración › Ganancia), gastos del mes por categoría
//       (los "Gastos financieros" aparte, como intereses y cargos), depreciación del mes
//       (kmDepreciacion: fuera de uso sigue; baja y venta no) y utilidad. Sin impuestos.
//  2) Comparación con el mes anterior (monto y %; verde si mejora, rojo si empeora).
//  3) Flujo de caja: entradas por forma de cobro; salidas = gastos + capital de cuotas pagadas +
//     compras de activos con fecha de compra en el mes (un equipo comprado con préstamo vinculado,
//     no borrado, cuenta solo por precio − monto financiado: el resto sale con las cuotas); aportes
//     y retiros de capital.
//  4) Detalle al tocar una línea (ventas por día, gastos de una categoría, intereses, cuotas).
//  5) Gráfico simple (SVG) de ventas y gastos de 6 meses. 6) Descargar CSV.
//  7) Línea informativa de mermas del mes (resumen_mermas: costo estimado con precios de hoy). NO se
//     resta de la utilidad ni cambia otra cifra; si falla o no hay datos, la línea no aparece.
//  No se escriben montos ni clientes en la consola. Fechas en hora de La Paz.
// =========================================================
(function () {
  'use strict';
  const sub = document.getElementById('subview-informe');
  if (!sub) return;
  const sb = () => window.supabaseClient;
  const esAdmin = () => !!(window.kmRoles && window.kmRoles.rol() === 'administrador');
  const $ = id => document.getElementById(id);
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const r2 = n => Math.round(n * 100) / 100;
  const fecha = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(f || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const hoy = () => (window.kmDepreciacion ? window.kmDepreciacion.hoyLaPaz() : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date()));
  // meses como "AAAA-MM"
  const sumarMes = (ym, n) => { const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
  const primerDia = ym => `${ym}-01`;
  const ultimoDia = ym => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
  const nombreMes = ym => `${MESES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
  const corto = ym => `${MESES[Number(ym.slice(5, 7)) - 1].slice(0, 3)} ${ym.slice(2, 4)}`;
  const enMes = (f, ym) => String(f || '').slice(0, 7) === ym;
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : String((err && err.message) || err || ''));
  const FINANCIEROS = 'Gastos financieros';
  const toastEl = $('toast');
  let toastTimer = null;
  function aviso(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3400); }

  // ---------------- pantalla ----------------
  let mes = null;       // mes en pantalla ("AAAA-MM")
  let datos = null;     // lo leído para ese mes (ver leer())
  let estado = 'vacio'; // 'vacio' | 'cargando' | 'listo'
  sub.innerHTML = `
    <div class="view-toolbar informe-toolbar">
      <div class="informe-mes" role="group" aria-label="Mes del informe">
        <button type="button" class="btn btn-ghost" id="informeAnterior" aria-label="Mes anterior">◀</button>
        <input type="month" id="informeMes" class="caja-input" aria-label="Mes">
        <button type="button" class="btn btn-ghost" id="informeSiguiente" aria-label="Mes siguiente">▶</button>
      </div>
      <button type="button" class="btn btn-ghost" id="informeMesPasado">Mes anterior</button>
      <button type="button" class="btn btn-ghost" id="informeEsteMes">Este mes</button>
      <button type="button" class="btn btn-ghost empuja-derecha" id="informeDescargar">⬇ Descargar informe</button>
      <button type="button" class="btn btn-ghost" id="informeRecargar">↻ Actualizar</button>
    </div>
    <h3 class="informe-titulo" id="informeTitulo"></h3>
    <div id="informeAvisos"></div>
    <div id="informeCuerpo"></div>
    <p class="field-note informe-nota">Organización de tus cuentas; no es asesoría contable. Tu contador debe confirmar.</p>`;

  // ---------------- lecturas (solo el rango necesario, paginadas) ----------------
  const PAGINA = 1000;
  async function todas(armar) {
    const filas = [];
    for (let desde = 0; ; desde += PAGINA) {
      const { data, error } = await armar().range(desde, desde + PAGINA - 1);
      if (error) throw error;
      filas.push(...(data || []));
      if (!data || data.length < PAGINA) return filas;
    }
  }
  async function porIds(tabla, columnas, campo, ids) {
    const filas = [];
    for (let i = 0; i < ids.length; i += 150) {
      const parte = ids.slice(i, i + 150);
      filas.push(...await todas(() => sb().from(tabla).select(columnas).in(campo, parte)));
    }
    return filas;
  }
  // una lectura que puede fallar sola: el resto del informe sigue
  async function seguro(nombre, fn, errores) {
    try { return await fn(); } catch (err) { console.warn(`Informe: no se pudo leer ${nombre}:`, (err && err.code) || ''); errores[nombre] = textoError(err); return null; }
  }
  async function leer(ym) {
    const errores = {};
    const ini6 = primerDia(sumarMes(ym, -5)), ini2 = primerDia(sumarMes(ym, -1)), fin = ultimoDia(ym);
    const [pagos, gastos, capital, cuotas, activos, prestamos] = await Promise.all([
      seguro('pagos', () => todas(() => sb().from('pedido_pagos').select('id,pedido_id,monto,forma,fecha,anulado').gte('fecha', ini6).lte('fecha', fin).eq('anulado', false).order('fecha')), errores),
      seguro('gastos', () => todas(() => sb().from('gastos').select('id,fecha,categoria,concepto,monto').gte('fecha', ini6).lte('fecha', fin).is('deleted_at', null).order('fecha')), errores),
      seguro('capital', () => todas(() => sb().from('capital_movimientos').select('id,tipo,fecha,monto,notas').gte('fecha', ini2).lte('fecha', fin).is('deleted_at', null).order('fecha')), errores),
      seguro('cuotas', () => todas(() => sb().from('prestamo_cuotas').select('id,prestamo_id,numero,capital,interes,otros,pagada_fecha').eq('estado', 'pagada').gte('pagada_fecha', ini2).lte('pagada_fecha', fin).order('pagada_fecha')), errores),
      seguro('activos', () => todas(() => sb().from('activos').select('id,nombre,fecha_compra,precio,valor_residual,vida_util_anios,estado,fecha_baja,deleted_at').order('nombre')), errores),
      // préstamos con equipo vinculado: esa parte de la compra sale después, con las cuotas
      seguro('prestamos', () => todas(() => sb().from('prestamos').select('id,activo_id,monto,deleted_at').not('activo_id', 'is', null)), errores),
    ]);
    // pedidos de esos pagos (para saber si están anulados) y, del mes y el anterior, sus ítems y costos
    const idsPedidos = [...new Set((pagos || []).map(p => p.pedido_id))];
    const pedidos = pagos ? await seguro('pedidos', () => porIds('pedidos', 'id,cancelado,deleted_at,es_mostrador', 'id', idsPedidos), errores) : null;
    const vivos = new Set((pedidos || []).filter(p => !p.cancelado && !p.deleted_at).map(p => p.id));
    const idsDos = [...new Set((pagos || []).filter(p => p.fecha >= ini2 && vivos.has(p.pedido_id)).map(p => p.pedido_id))];
    const items = idsDos.length ? await seguro('items', () => porIds('pedido_items', 'id,pedido_id,cantidad,precio_unitario', 'pedido_id', idsDos), errores) : [];
    const idsItems = (items || []).map(i => i.id).filter(Boolean);
    const costos = idsItems.length ? await seguro('costos', () => porIds('pedido_items_costos', 'item_id,costo_unitario,incompleto', 'item_id', idsItems), errores) : [];
    return { ym, pagos, gastos, capital, cuotas, activos, prestamos, pedidos, vivos, items, costos, errores };
  }

  // ---------------- cálculo de un mes con lo leído ----------------
  function calcular(d, ym) {
    const r = { ym, errores: d.errores };
    // ventas cobradas: pagos del mes de pedidos vivos (si no se pudieron leer los pedidos, todos)
    const valido = p => (d.pedidos ? d.vivos.has(p.pedido_id) : true);
    const pagos = (d.pagos || []).filter(p => enMes(p.fecha, ym) && valido(p));
    r.pagos = pagos;
    r.ventas = pagos.reduce((s, p) => s + num(p.monto), 0);
    // costo, en la proporción cobrada en el mes
    const cobradoPorPedido = new Map();
    pagos.forEach(p => cobradoPorPedido.set(p.pedido_id, (cobradoPorPedido.get(p.pedido_id) || 0) + num(p.monto)));
    const costoDe = new Map((d.costos || []).map(c => [c.item_id, c]));
    let costo = 0, incompletos = 0, sinItems = 0;
    cobradoPorPedido.forEach((cobrado, pid) => {
      const its = (d.items || []).filter(i => i.pedido_id === pid);
      if (!its.length) { sinItems++; return; }
      const total = its.reduce((s, i) => s + num(i.cantidad) * num(i.precio_unitario), 0);
      const parte = total > 0 ? Math.min(1, cobrado / total) : 0;
      its.forEach(i => {
        const c = costoDe.get(i.id);
        if (!c || c.incompleto) incompletos++;
        if (c) costo += num(c.costo_unitario) * num(i.cantidad) * parte;
      });
    });
    r.costoDisponible = !d.errores.items && !d.errores.costos && !(d.pagos && !d.pedidos);
    r.costo = costo;
    r.incompletos = incompletos + sinItems;
    r.bruta = r.ventas - costo;
    r.pctBruta = r.ventas > 0 && window.kmMargenes ? window.kmMargenes.porcentaje(r.ventas, costo) : null;
    // gastos del mes por categoría; los financieros aparte
    const gastos = (d.gastos || []).filter(g => enMes(g.fecha, ym));
    r.gastosLista = gastos;
    const porCat = new Map();
    gastos.filter(g => g.categoria !== FINANCIEROS).forEach(g => { const k = g.categoria || 'Sin categoría'; porCat.set(k, (porCat.get(k) || 0) + num(g.monto)); });
    r.categorias = [...porCat.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    r.gastosOp = r.categorias.reduce((s, c) => s + c[1], 0);
    r.intereses = gastos.filter(g => g.categoria === FINANCIEROS).reduce((s, g) => s + num(g.monto), 0);
    // depreciación del mes (vigentes y fuera de uso; la baja y la venta la detienen)
    const activos = (d.activos || []).filter(a => !a.deleted_at);
    r.depreciacion = window.kmDepreciacion && d.activos ? window.kmDepreciacion.depreciacionDelMes(activos, Number(ym.slice(0, 4)), Number(ym.slice(5, 7))) : 0;
    r.utilidad = r.bruta - r.gastosOp - r.intereses - r.depreciacion;
    // caja
    const forma = p => (p.forma === 'efectivo' ? 'efectivo' : p.forma === 'deposito' ? 'qr' : 'otros');
    r.entradas = { efectivo: 0, qr: 0, otros: 0 };
    pagos.forEach(p => { r.entradas[forma(p)] += num(p.monto); });
    r.entradasTotal = r.entradas.efectivo + r.entradas.qr + r.entradas.otros;
    r.gastosTotal = gastos.reduce((s, g) => s + num(g.monto), 0);
    r.cuotasLista = (d.cuotas || []).filter(c => enMes(c.pagada_fecha, ym));
    r.capitalCuotas = r.cuotasLista.reduce((s, c) => s + num(c.capital), 0);
    // compra de un equipo: sale de la caja lo que no se financió con préstamos vinculados (no borrados);
    // si no se pudieron leer los préstamos, el precio completo
    const financiado = id => (d.prestamos || []).filter(p => p.activo_id === id && !p.deleted_at).reduce((s, p) => s + num(p.monto), 0);
    r.comprasLista = activos.filter(a => enMes(a.fecha_compra, ym)).map(a => { const f = financiado(a.id); return { ...a, financiado: f, salida: Math.max(0, num(a.precio) - f) }; });
    r.compras = r.comprasLista.reduce((s, a) => s + a.salida, 0);
    r.salidas = r.gastosTotal + r.capitalCuotas + r.compras;
    r.capitalLeido = !!d.capital;
    const caps = (d.capital || []).filter(m => enMes(m.fecha, ym));
    r.capitalLista = caps;
    r.aportes = caps.filter(m => m.tipo === 'aporte').reduce((s, m) => s + num(m.monto), 0);
    r.retiros = caps.filter(m => m.tipo !== 'aporte').reduce((s, m) => s + num(m.monto), 0);
    r.resultadoCaja = r.entradasTotal - r.salidas + r.aportes - r.retiros;
    r.sinDatos = !pagos.length && !gastos.length && Math.abs(r.depreciacion) < 0.005 && !caps.length && !r.cuotasLista.length && !r.comprasLista.length;
    return r;
  }

  // ---------------- dibujo ----------------
  // variación: "ingreso" mejora si sube; "costo" mejora si baja
  function variacion(act, ant, tipo) {
    const dif = r2(act - ant);
    if (Math.abs(dif) < 0.005) return { html: '<span class="informe-igual">=</span>', clase: '' };
    const pct = Math.abs(ant) >= 0.005 ? (dif / Math.abs(ant)) * 100 : null;
    const mejora = tipo === 'costo' ? dif < 0 : dif > 0;
    const t = `${dif > 0 ? '+' : '−'}${money(Math.abs(dif))}${pct === null ? '' : ` (${dif > 0 ? '+' : '−'}${Math.abs(pct).toLocaleString('es-CO', { maximumFractionDigits: 1 })} %)`}`;
    return { html: `<span class="${mejora ? 'informe-mejora' : 'informe-empeora'}">${t}</span>`, clase: mejora ? 'mejora' : 'empeora' };
  }
  function fila(concepto, act, ant, tipo, opciones) {
    const o = opciones || {};
    const v = tipo ? variacion(act, ant, tipo) : { html: '' };
    const signo = o.resta ? '− ' : '';
    return `<tr class="${o.clase || ''}${o.detalle ? ' informe-tocable' : ''}"${o.detalle ? ` data-detalle="${esc(o.detalle)}" tabindex="0" role="button" aria-label="Ver detalle: ${esc(concepto)}"` : ''}>
      <th scope="row">${o.html || esc(concepto)}${o.detalle ? ' <span class="informe-ver" aria-hidden="true">›</span>' : ''}</th>
      <td class="num" data-et="Este mes">${o.textoAct !== undefined ? o.textoAct : signo + money(act)}</td>
      <td class="num informe-ant" data-et="Mes anterior">${o.textoAnt !== undefined ? o.textoAnt : signo + money(ant)}</td>
      <td class="num informe-var" data-et="Variación">${v.html}</td>
    </tr>`;
  }
  const cabecera = (titulo, r, a) => `<thead><tr><th scope="col">${titulo}</th><th scope="col" class="num">${esc(nombreMes(r.ym))}</th><th scope="col" class="num informe-ant">${esc(nombreMes(a.ym))}</th><th scope="col" class="num informe-var">Variación</th></tr></thead>`;
  function pintar() {
    $('informeMes').value = mes || '';
    $('informeTitulo').textContent = mes ? `Informe de ${nombreMes(mes)}` : '';
    $('informeSiguiente').disabled = !mes || mes >= hoy().slice(0, 7);
    const cuerpo = $('informeCuerpo'), avisos = $('informeAvisos');
    if (!esAdmin()) { cuerpo.innerHTML = ''; avisos.innerHTML = ''; return; }
    if (estado === 'cargando' || !datos) { avisos.innerHTML = ''; cuerpo.innerHTML = '<p class="empty-state">Cargando…</p>'; return; }
    const r = calcular(datos, mes), a = calcular(datos, sumarMes(mes, -1));
    const NOMBRES = { pagos: 'los cobros', pedidos: 'los pedidos', items: 'los ítems vendidos', costos: 'los costos de lo vendido', gastos: 'los gastos', capital: 'los movimientos de capital', cuotas: 'las cuotas de préstamos', activos: 'los activos', prestamos: 'los préstamos (las compras de activos van por su precio completo)' };
    const errs = Object.entries(datos.errores).filter(([k]) => k !== 'capital');
    avisos.innerHTML = errs.map(([k, t]) => `<p class="informe-aviso informe-aviso-error" role="alert">No se pudieron leer ${NOMBRES[k] || k}: ${esc(t)}. Lo que depende de eso no está en el informe.</p>`).join('')
      + (r.incompletos ? `<p class="informe-aviso informe-aviso-costo" role="status">⚠ Costo incompleto en ${r.incompletos} ítem${r.incompletos === 1 ? '' : 's'}: el costo real puede ser mayor.</p>` : '');
    if (r.sinDatos && !errs.length) {
      cuerpo.innerHTML = `<p class="empty-state informe-sin-datos">Sin datos este mes.</p>${graficoHTML()}`;
      return;
    }
    const costoTxt = x => (x.costoDisponible ? `− ${money(x.costo)}${x.incompletos ? ' *' : ''}` : 'No disponible');
    const pctTxt = x => (x.pctBruta === null || x.pctBruta === undefined ? '' : ` <small>(${window.kmMargenes.texto(x.pctBruta)})</small>`);
    const catsTodas = [...new Set(r.categorias.map(c => c[0]).concat(a.categorias.map(c => c[0])))];
    const deCat = (x, k) => (x.categorias.find(c => c[0] === k) || [k, 0])[1];
    const etiquetaBase = window.kmMargenes ? window.kmMargenes.etiqueta() : 'ganancia sobre costo';
    cuerpo.innerHTML = `
      <section class="informe-seccion" aria-labelledby="informeResTit">
        <h4 class="activos-subtitulo" id="informeResTit">Estado de resultados</h4>
        <div class="informe-tabla-cont"><table class="informe-tabla">${cabecera('Concepto', r, a)}<tbody>
          ${fila('Ventas cobradas', r.ventas, a.ventas, 'ingreso', { detalle: 'ventas', clase: 'informe-fuerte' })}
          ${fila('Costo de lo vendido', r.costo, a.costo, 'costo', { textoAct: costoTxt(r), textoAnt: costoTxt(a), detalle: 'costo' })}
          ${fila('= Ganancia bruta', r.bruta, a.bruta, 'ingreso', { clase: 'informe-total', textoAct: money(r.bruta) + pctTxt(r), textoAnt: money(a.bruta) + pctTxt(a) })}
          <tr class="informe-grupo"><th scope="row" colspan="4">Gastos operativos</th></tr>
          ${catsTodas.length ? catsTodas.map(k => fila(k, deCat(r, k), deCat(a, k), 'costo', { resta: true, detalle: 'cat:' + k, clase: 'informe-sangria' })).join('') : '<tr class="informe-sangria"><th scope="row" colspan="4" class="informe-nada">Sin gastos operativos</th></tr>'}
          ${fila('Subtotal gastos operativos', r.gastosOp, a.gastosOp, 'costo', { resta: true, clase: 'informe-subtotal' })}
          ${fila('Intereses y cargos (préstamos)', r.intereses, a.intereses, 'costo', { resta: true, detalle: 'cat:' + FINANCIEROS })}
          ${fila('Depreciación de activos', r.depreciacion, a.depreciacion, 'costo', { resta: true, detalle: 'depreciacion' })}
          ${fila('= Utilidad del mes', r.utilidad, a.utilidad, 'ingreso', { clase: 'informe-total informe-utilidad' })}
        </tbody></table></div>
        ${lineaMermas()}
        <p class="field-note">El % de la ganancia bruta es ${esc(etiquetaBase)} (Configuración › Ganancia).${r.incompletos || a.incompletos ? ' * Con el costo conocido: faltan costos de algunos ítems.' : ''} Ventas cobradas: pagos registrados en el mes (no anulados) de ventas no anuladas, como en el cierre de Caja; el costo se cuenta en la proporción cobrada. Sin impuestos.</p>
      </section>
      <section class="informe-seccion" aria-labelledby="informeCajaTit">
        <h4 class="activos-subtitulo" id="informeCajaTit">Flujo de caja</h4>
        <div class="informe-tabla-cont"><table class="informe-tabla">${cabecera('Movimiento', r, a)}<tbody>
          <tr class="informe-grupo"><th scope="row" colspan="4">Entradas</th></tr>
          ${fila('Efectivo', r.entradas.efectivo, a.entradas.efectivo, 'ingreso', { clase: 'informe-sangria', detalle: 'ventas' })}
          ${fila('QR / depósito', r.entradas.qr, a.entradas.qr, 'ingreso', { clase: 'informe-sangria', detalle: 'ventas' })}
          ${r.entradas.otros || a.entradas.otros ? fila('Otros', r.entradas.otros, a.entradas.otros, 'ingreso', { clase: 'informe-sangria' }) : ''}
          ${fila('Total entradas', r.entradasTotal, a.entradasTotal, 'ingreso', { clase: 'informe-subtotal' })}
          <tr class="informe-grupo"><th scope="row" colspan="4">Salidas</th></tr>
          ${fila('Gastos pagados', r.gastosTotal, a.gastosTotal, 'costo', { resta: true, clase: 'informe-sangria', detalle: 'gastos' })}
          ${fila('Capital de cuotas de préstamos', r.capitalCuotas, a.capitalCuotas, 'costo', { resta: true, clase: 'informe-sangria', detalle: 'cuotas' })}
          ${fila('Compras de activos', r.compras, a.compras, 'costo', { resta: true, clase: 'informe-sangria', detalle: 'compras' })}
          ${fila('Total salidas', r.salidas, a.salidas, 'costo', { resta: true, clase: 'informe-subtotal' })}
          ${r.capitalLeido ? `<tr class="informe-grupo"><th scope="row" colspan="4">Capital</th></tr>
          ${fila('Aportes', r.aportes, a.aportes, null, { clase: 'informe-sangria', detalle: 'capital' })}
          ${fila('Retiros', r.retiros, a.retiros, null, { resta: true, clase: 'informe-sangria', detalle: 'capital' })}` : ''}
          ${fila('= Resultado de caja del mes', r.resultadoCaja, a.resultadoCaja, 'ingreso', { clase: 'informe-total' })}
        </tbody></table></div>
        <p class="field-note">La utilidad y la caja no coinciden: la caja incluye el capital de las cuotas, las compras de activos y los aportes o retiros (que no son ganancia ni gasto), y no incluye el costo de lo vendido ni la depreciación (que no son salidas de dinero del mes).${r.capitalLeido ? '' : ' Los aportes y retiros de capital no se pudieron leer: no están incluidos.'}</p>
      </section>
      ${graficoHTML()}`;
  }

  // ---------------- mermas del mes (solo informativa; Cocina hoy › Mermas) ----------------
  const finDeMes = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
  async function leerMermas(ym) {
    try {
      const { data, error } = await sb().rpc('resumen_mermas', { p_desde: `${ym}-01`, p_hasta: finDeMes(ym) });
      if (error) throw error;
      return data || [];
    } catch (err) { return null; } // si falla, la línea no se muestra
  }
  function lineaMermas() {
    const fs = datos && datos.mermas;
    if (!fs || !fs.length) return '';
    const total = r2(fs.reduce((a, f) => a + Number(f.costo_descartado || 0) + Number(f.costo_faltante || 0), 0));
    return `<p class="informe-mermas" id="informeMermas">Mermas del mes (costo estimado, no incluidas en la utilidad): <b>${money(total)}${fs.some(f => f.costo_incompleto) ? ' *' : ''}</b> <button type="button" class="informe-link" data-ver-mermas>Ver detalle</button></p>`;
  }
  sub.addEventListener('click', e => {
    if (!e.target.closest('[data-ver-mermas]') || !mes || !window.kmCocinaHoy) return;
    window.kmCocinaHoy.abrirMermas(`${mes}-01`, finDeMes(mes));
  });

  // ---------------- gráfico: ventas y gastos de los últimos 6 meses (SVG, sin librerías) ----------------
  function graficoHTML() {
    if (!datos) return '';
    const meses = Array.from({ length: 6 }, (_, i) => sumarMes(mes, i - 5));
    const serie = meses.map(ym => { const x = calcular(datos, ym); return { ym, ventas: x.ventas, gastos: x.gastosTotal }; });
    const max = Math.max(1, ...serie.map(s => Math.max(s.ventas, s.gastos)));
    const W = 600, H = 220, base = 180, alto = 150, ancho = W / 6;
    const barra = (x, v, clase, texto) => { const h = (v / max) * alto; return `<rect class="${clase}" x="${x}" y="${(base - h).toFixed(1)}" width="${(ancho * 0.3).toFixed(1)}" height="${Math.max(h, v > 0 ? 1 : 0).toFixed(1)}"><title>${esc(texto)}</title></rect>`; };
    return `<section class="informe-seccion" aria-labelledby="informeGrafTit">
        <h4 class="activos-subtitulo" id="informeGrafTit">Ventas cobradas y gastos: últimos 6 meses</h4>
        <p class="informe-leyenda"><span class="informe-cuadro ventas" aria-hidden="true"></span> Ventas cobradas <span class="informe-cuadro gastos" aria-hidden="true"></span> Gastos</p>
        <svg class="informe-grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(serie.map(s => `${nombreMes(s.ym)}: ventas ${money(s.ventas)}, gastos ${money(s.gastos)}`).join('; '))}">
          <line class="informe-eje" x1="0" y1="${base}" x2="${W}" y2="${base}"></line>
          ${serie.map((s, i) => { const x0 = i * ancho + ancho * 0.18; return barra(x0, s.ventas, 'ventas', `${nombreMes(s.ym)} · ventas ${money(s.ventas)}`) + barra(x0 + ancho * 0.34, s.gastos, 'gastos', `${nombreMes(s.ym)} · gastos ${money(s.gastos)}`)
            + `<text class="informe-etq${s.ym === mes ? ' actual' : ''}" x="${(i * ancho + ancho / 2).toFixed(1)}" y="${base + 26}" text-anchor="middle">${esc(corto(s.ym))}</text>`; }).join('')}
        </svg>
      </section>`;
  }

  // ---------------- detalle de una línea ----------------
  const vDetalle = window.kmVentanas.crear('informeModalDetalle', '📑 Detalle', '<div id="informeDetalle"></div>',
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-ventana-cerrar>Cerrar</button>', { grande: true });
  function tablaDetalle(cols, filas, totales) {
    return `<div class="informe-tabla-cont"><table class="prestamo-plan informe-detalle"><thead><tr>${cols.map(c => `<th${c.num ? ' class="num"' : ''}>${esc(c.t)}</th>`).join('')}</tr></thead>
      <tbody>${filas.map(f => `<tr>${f.map((v, i) => `<td${cols[i].num ? ' class="num"' : ''} data-et="${esc(cols[i].t)}">${v}</td>`).join('')}</tr>`).join('')}</tbody>
      ${totales ? `<tfoot><tr>${totales.map((v, i) => `<td${cols[i].num ? ' class="num"' : ''}${v === '' ? '' : ` data-et="${esc(cols[i].t)}"`}>${v}</td>`).join('')}</tr></tfoot>` : ''}</table></div>`;
  }
  function abrirDetalle(clave) {
    if (!datos) return;
    const r = calcular(datos, mes);
    let titulo = '', html = '';
    const vacio = t => `<p class="empty-state">${t}</p>`;
    if (clave === 'ventas') {
      titulo = `Ventas cobradas por día · ${nombreMes(mes)}`;
      const dias = new Map();
      r.pagos.forEach(p => { const x = dias.get(p.fecha) || { n: 0, ef: 0, qr: 0, ot: 0 }; x.n++; if (p.forma === 'efectivo') x.ef += num(p.monto); else if (p.forma === 'deposito') x.qr += num(p.monto); else x.ot += num(p.monto); dias.set(p.fecha, x); });
      const filas = [...dias.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([f, x]) => [fecha(f), String(x.n), money(x.ef), money(x.qr + x.ot), `<b>${money(x.ef + x.qr + x.ot)}</b>`]);
      html = filas.length ? tablaDetalle([{ t: 'Día' }, { t: 'Cobros', num: true }, { t: 'Efectivo', num: true }, { t: 'QR y otros', num: true }, { t: 'Total', num: true }], filas, ['<b>Total</b>', String(r.pagos.length), `<b>${money(r.entradas.efectivo)}</b>`, `<b>${money(r.entradas.qr + r.entradas.otros)}</b>`, `<b>${money(r.ventas)}</b>`]) : vacio('No hay cobros este mes.');
    } else if (clave === 'costo') {
      titulo = `Costo de lo vendido · ${nombreMes(mes)}`;
      html = `<div class="cierre activos-cifras"><div class="ci-fila"><span>Costo (en la proporción cobrada)</span><b>${r.costoDisponible ? money(r.costo) : 'No disponible'}</b></div><div class="ci-fila"><span>Ítems sin costo o con costo incompleto</span><b>${r.incompletos}</b></div></div>
        <p class="field-note">Sale del costo guardado de cada ítem vendido (costo unitario × cantidad). Si un pedido se cobró en dos meses, cada mes lleva la parte de su costo que corresponde a lo cobrado.</p>`;
    } else if (clave.startsWith('cat:') || clave === 'gastos') {
      const cat = clave === 'gastos' ? null : clave.slice(4);
      titulo = `${cat === null ? 'Gastos pagados' : cat === FINANCIEROS ? 'Intereses y cargos' : `Gastos: ${cat}`} · ${nombreMes(mes)}`;
      const lista = r.gastosLista.filter(g => cat === null || (g.categoria || 'Sin categoría') === cat).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      html = lista.length ? tablaDetalle([{ t: 'Fecha' }, { t: 'Categoría' }, { t: 'Concepto' }, { t: 'Monto', num: true }], lista.map(g => [fecha(g.fecha), esc(g.categoria || 'Sin categoría'), esc(g.concepto), money(g.monto)]), ['<b>Total</b>', '', '', `<b>${money(lista.reduce((s, g) => s + num(g.monto), 0))}</b>`]) : vacio('No hay gastos de esta categoría este mes.');
    } else if (clave === 'depreciacion') {
      titulo = `Depreciación · ${nombreMes(mes)}`;
      const y = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
      const lista = (datos.activos || []).filter(a => !a.deleted_at).map(a => ({ a, v: window.kmDepreciacion.depreciacionDelMes([a], y, m) })).filter(x => x.v > 0.004);
      html = lista.length ? tablaDetalle([{ t: 'Activo' }, { t: 'Estado' }, { t: 'Depreciación', num: true }], lista.map(x => [esc(x.a.nombre), x.a.estado === 'fuera_de_uso' ? 'Fuera de uso' : 'En uso', money(x.v)]), ['<b>Total</b>', '', `<b>${money(r.depreciacion)}</b>`]) : vacio('Ningún activo se depreció este mes.');
    } else if (clave === 'cuotas') {
      titulo = `Capital de cuotas pagadas · ${nombreMes(mes)}`;
      html = r.cuotasLista.length ? tablaDetalle([{ t: 'Pagada' }, { t: 'Cuota' }, { t: 'Capital', num: true }, { t: 'Intereses y cargos', num: true }], r.cuotasLista.map(c => [fecha(c.pagada_fecha), `N.° ${c.numero}`, money(c.capital), money(num(c.interes) + num(c.otros))]), ['<b>Total</b>', '', `<b>${money(r.capitalCuotas)}</b>`, ''])
        + '<p class="field-note">El capital sale de la caja pero no es gasto; los intereses y cargos ya están en Gastos (Gastos financieros).</p>' : vacio('No se pagaron cuotas este mes.');
    } else if (clave === 'compras') {
      titulo = `Compras de activos · ${nombreMes(mes)}`;
      html = r.comprasLista.length ? tablaDetalle([{ t: 'Fecha' }, { t: 'Activo' }, { t: 'Precio', num: true }, { t: 'Salió de caja', num: true }],
          r.comprasLista.map(a => [fecha(a.fecha_compra), esc(a.nombre) + (a.financiado > 0 ? `<small class="activos-motivo">financiado con préstamo: ${money(a.financiado)}</small>` : ''), money(a.precio), `<b>${money(a.salida)}</b>`]),
          ['<b>Total</b>', '', `<b>${money(r.comprasLista.reduce((s, a) => s + num(a.precio), 0))}</b>`, `<b>${money(r.compras)}</b>`])
        + '<p class="field-note">Los equipos comprados con préstamo cuentan solo por lo que pagaste al comprar; el resto sale con las cuotas. Si también cargaste la compra como gasto, figura dos veces.</p>' : vacio('No hay activos comprados este mes.');
    } else if (clave === 'capital') {
      titulo = `Aportes y retiros de capital · ${nombreMes(mes)}`;
      html = r.capitalLista.length ? tablaDetalle([{ t: 'Fecha' }, { t: 'Tipo' }, { t: 'Nota' }, { t: 'Monto', num: true }], r.capitalLista.map(m => [fecha(m.fecha), m.tipo === 'aporte' ? 'Aporte' : 'Retiro', esc(m.notas || ''), money(m.monto)])) : vacio('No hay aportes ni retiros este mes.');
    }
    if (!titulo) return;
    $('informeModalDetalleTitulo').textContent = `📑 ${titulo}`;
    $('informeDetalle').innerHTML = html;
    vDetalle.abrir();
  }
  sub.addEventListener('click', e => { const t = e.target.closest('[data-detalle]'); if (t) abrirDetalle(t.dataset.detalle); });
  sub.addEventListener('keydown', e => { const t = e.target.matches && e.target.matches('[data-detalle]') ? e.target : null; if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrirDetalle(t.dataset.detalle); } });

  // ---------------- cargar y cambiar de mes ----------------
  let token = 0;
  async function cargar(ym) {
    if (!esAdmin() || !sb()) return;
    mes = ym || mes || hoy().slice(0, 7);
    const mio = ++token;
    estado = 'cargando';
    pintar();
    const [d, mermas] = await Promise.all([leer(mes), leerMermas(mes)]);
    if (mio !== token || !esAdmin()) return;
    datos = d;
    datos.mermas = mermas;
    estado = 'listo';
    pintar();
  }
  const ir = n => { if (!mes) return; const nuevo = sumarMes(mes, n); if (nuevo > hoy().slice(0, 7)) return; cargar(nuevo); };
  $('informeAnterior').addEventListener('click', () => ir(-1));
  $('informeSiguiente').addEventListener('click', () => ir(1));
  $('informeMesPasado').addEventListener('click', () => cargar(sumarMes(hoy().slice(0, 7), -1)));
  $('informeEsteMes').addEventListener('click', () => cargar(hoy().slice(0, 7)));
  $('informeRecargar').addEventListener('click', () => cargar(mes));
  $('informeMes').addEventListener('change', e => { const v = e.target.value; if (/^\d{4}-\d{2}$/.test(v)) cargar(v > hoy().slice(0, 7) ? hoy().slice(0, 7) : v); });
  const boton = document.querySelector('#subtabsFinanzas [data-subview="informe"]');
  if (boton) boton.addEventListener('click', () => { if (esAdmin()) cargar(mes || hoy().slice(0, 7)); });
  document.addEventListener('km:rol', () => { token++; datos = null; mes = null; estado = 'vacio'; vDetalle.el.hidden = true; pintar(); });

  // ---------------- descargar (CSV, al navegador) ----------------
  function descargar() {
    if (!datos || estado !== 'listo') { aviso('Espera a que cargue el informe.'); return; }
    const r = calcular(datos, mes), a = calcular(datos, sumarMes(mes, -1));
    const c = v => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const n2 = v => r2(v).toFixed(2);
    const varTxt = (x, y) => { const d = r2(x - y); return Math.abs(y) >= 0.005 ? `${(d / Math.abs(y) * 100).toFixed(1)} %` : ''; };
    const L = [['Informe financiero', nombreMes(mes)], ['Concepto', nombreMes(mes), nombreMes(a.ym), 'Variación (Bs)', 'Variación (%)']];
    const lin = (t, x, y) => L.push([t, n2(x), n2(y), n2(x - y), varTxt(x, y)]);
    L.push(['ESTADO DE RESULTADOS']);
    lin('Ventas cobradas', r.ventas, a.ventas);
    lin(`Costo de lo vendido${r.incompletos ? ` (incompleto en ${r.incompletos} ítems)` : ''}`, r.costo, a.costo);
    lin('Ganancia bruta', r.bruta, a.bruta);
    [...new Set(r.categorias.map(x => x[0]).concat(a.categorias.map(x => x[0])))].forEach(k => lin(`Gasto: ${k}`, (r.categorias.find(x => x[0] === k) || [0, 0])[1], (a.categorias.find(x => x[0] === k) || [0, 0])[1]));
    lin('Subtotal gastos operativos', r.gastosOp, a.gastosOp);
    lin('Intereses y cargos', r.intereses, a.intereses);
    lin('Depreciación de activos', r.depreciacion, a.depreciacion);
    lin('Utilidad del mes', r.utilidad, a.utilidad);
    L.push(['FLUJO DE CAJA']);
    lin('Entradas: efectivo', r.entradas.efectivo, a.entradas.efectivo);
    lin('Entradas: QR / depósito', r.entradas.qr, a.entradas.qr);
    lin('Entradas: otros', r.entradas.otros, a.entradas.otros);
    lin('Salidas: gastos pagados', r.gastosTotal, a.gastosTotal);
    lin('Salidas: capital de cuotas', r.capitalCuotas, a.capitalCuotas);
    lin('Salidas: compras de activos', r.compras, a.compras);
    if (r.capitalLeido) { lin('Capital: aportes', r.aportes, a.aportes); lin('Capital: retiros', r.retiros, a.retiros); }
    lin('Resultado de caja del mes', r.resultadoCaja, a.resultadoCaja);
    L.push([]);
    L.push(['Organización de tus cuentas; no es asesoría contable. Tu contador debe confirmar.']);
    const csv = '﻿' + L.map(f => f.map(c).join(',')).join('\r\n');
    const nombre = `informe-financiero-${mes}.csv`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    enlace.click();
    URL.revokeObjectURL(url);
    aviso(`Descargando ${nombre}`);
  }
  $('informeDescargar').addEventListener('click', descargar);

  window.kmInforme = { cargar, mes: () => mes };
  pintar();
})();
