// =========================================================
//  COLA DE LA CAJA ("En cola (N)")
//  Una sola persona cobra, prepara y entrega, a veces a varios clientes a la vez: la cola se ve
//  SIEMPRE arriba de la Caja (cocina, que no tiene Caja, la ve arriba de Pedidos), sin abrir
//  nada. Una ficha por cada pedido de HOY que no está entregado ni anulado (ventas de la Caja
//  que requieren preparación y encargos con entrega hoy), de la más antigua a la más reciente.
//  - N.° de ticket: el número de la nota de entrega (numero_nota, el que se imprime); si la
//    venta todavía no tiene nota, el número de pedido (#numero_pedido).
//  - "hace N min" desde la hora de la venta (hora_entrega, que la Caja pone a la hora del cobro);
//    en los encargos, la hora de entrega. Normal < 10 min, ámbar 10–20, rojo desde 20.
//  - Tocar el número abre el detalle (panel dentro de la página, nunca un bloqueo): se puede
//    seguir cobrando con el detalle abierto.
//  - "✓" entrega de un toque, con "Deshacer" durante 3 segundos.
//  - Los cambios de estado son un update de un solo campo (estado_preparacion), como en Pedidos.
//  - Se actualiza sola cada 30 s (consultas con tiempo límite de 8 s) y al volver a la pestaña;
//    si falla, se queda con lo que había y lo avisa en la misma franja.
//  - Cocina: productos y cantidades, sin montos ni formas de pago.
// =========================================================
(function () {
  'use strict';

  const REFRESCO_MS = 30000;
  const DESHACER_MS = 3000;
  const PREP_LABEL = { sin_accion: 'En espera', preparando: '🍳 Preparando', terminado: '🔔 Listo', enviado: '🚚 Enviado', entregado: '✅ Entregado' };

  const api = () => window.kmApp;
  const rol = () => (window.kmRoles ? window.kmRoles.rol() : '');
  const tiene = p => !!(window.kmRoles && window.kmRoles.tiene(p));
  const conMontos = () => tiene('verMontos');
  const puedeOperar = () => tiene('preparar') || tiene('entregar');
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const cant = n => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 });
  const textoError = err => (window.kmTextoError ? window.kmTextoError(err) : ((err && err.message) || String(err)));
  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function aviso(msg) {
    if (!toastEl) return;
    if (/No tienes permiso para hacer esto/.test(msg)) msg = 'No tienes permiso para hacer esto.';
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }

  // ---------------- contenedores ----------------
  // Caja: #cajaCola (lo crea js/caja.js). Cocina: una franja propia arriba de Pedidos.
  const vistaPedidos = document.getElementById('view-pedidos');
  if (vistaPedidos && !document.getElementById('colaPedidos')) {
    const s = document.createElement('section');
    s.className = 'cola cola-en-pedidos';
    s.id = 'colaPedidos';
    s.setAttribute('aria-label', 'Pedidos en cola');
    vistaPedidos.insertBefore(s, vistaPedidos.firstChild);
  }
  function contenedor() {
    return document.getElementById(rol() === 'cocina' ? 'colaPedidos' : 'cajaCola');
  }

  // ---------------- datos ----------------
  let detalleId = null;
  let verEntregadas = false;
  let fallo = false;
  let deshacer = null; // { id, anterior, numero, timer }
  let ocupados = new Set(); // pedidos con un cambio en curso (evita dobles toques)

  function pedidosDeHoy() {
    try { return api().pedidosDeFecha(api().hoy()).filter(p => !p.cancelado); } catch (e) { return []; }
  }
  function numeroTicket(p) { return p.numeroNota ? `N.° ${p.numeroNota}` : (p.numeroPedido ? `#${p.numeroPedido}` : '—'); }
  function esEncargo(p) { return !p.esMostrador; }
  // minutos desde la hora de la venta (o de entrega, en encargos); negativo = todavía falta
  function minutos(p) {
    if (!p.horaEntrega || !p.fechaEntrega) return null;
    const [y, m, d] = p.fechaEntrega.split('-').map(Number);
    const [hh, mm] = p.horaEntrega.split(':').map(Number);
    return Math.floor((Date.now() - new Date(y, m - 1, d, hh, mm).getTime()) / 60000);
  }
  function textoTiempo(p) {
    const n = minutos(p);
    if (n === null) return '';
    if (esEncargo(p)) return n < 0 ? `entrega ${p.horaEntrega} (en ${-n} min)` : `entrega ${p.horaEntrega} · hace ${n} min`;
    return n < 1 ? 'recién' : `hace ${n} min`;
  }
  function nivel(p) {
    const n = minutos(p);
    if (n === null || n < 10) return 'normal';
    return n < 20 ? 'ambar' : 'rojo';
  }
  const ordenar = (a, b) => ((a.horaEntrega || '99:99').localeCompare(b.horaEntrega || '99:99')) || ((a.numeroPedido || 0) - (b.numeroPedido || 0));

  // ---------------- dibujo ----------------
  let ultimoHTML = '';
  function pintar() {
    const cont = contenedor();
    if (!cont) return;
    const todos = pedidosDeHoy();
    const enCola = todos.filter(p => p.estadoPreparacion !== 'entregado').sort(ordenar);
    const entregadas = todos.filter(p => p.estadoPreparacion === 'entregado').sort(ordenar).reverse();
    const operar = puedeOperar();
    const fichas = enCola.map(p => `
      <div class="cola-ficha cola-${nivel(p)}${p.estadoPreparacion === 'preparando' ? ' cola-preparando' : ''}${p.id === detalleId ? ' cola-abierta' : ''}" data-cola-ficha="${esc(p.id)}">
        <button type="button" class="cola-num" data-cola-abrir="${esc(p.id)}" aria-label="Ver el ticket ${esc(numeroTicket(p))}">${esc(numeroTicket(p))}</button>
        <span class="cola-tiempo">${esc(textoTiempo(p))}</span>
        ${esEncargo(p) ? '<span class="cola-etiqueta">Encargo</span>' : ''}
        ${p.estadoPreparacion === 'preparando' ? '<span class="cola-estado" title="Preparando">🍳</span>' : p.estadoPreparacion === 'terminado' ? '<span class="cola-estado" title="Listo">🔔</span>' : ''}
        ${operar ? `<button type="button" class="cola-ok" data-cola-entregar="${esc(p.id)}" title="Finalizar y entregar" aria-label="Finalizar y entregar el ticket ${esc(numeroTicket(p))}"${ocupados.has(p.id) ? ' disabled' : ''}>✓</button>` : ''}
      </div>`).join('');
    const html = `
      <div class="cola-cabecera">
        <b class="cola-titulo">En cola (${enCola.length})</b>
        <button type="button" class="cola-link" data-cola-entregadas aria-expanded="${verEntregadas}">Entregadas hoy (${entregadas.length})</button>
        ${fallo ? '<span class="cola-fallo" role="status">⚠ Sin conexión: se muestra lo último</span>' : ''}
      </div>
      ${deshacer ? `<div class="cola-deshacer" role="status">Ticket ${esc(deshacer.numero)} entregado <button type="button" class="btn btn-ghost btn-sm" data-cola-deshacer>Deshacer</button></div>` : ''}
      ${enCola.length ? `<div class="cola-fichas">${fichas}</div>` : '<p class="cola-vacia">Sin pedidos en cola</p>'}
      ${verEntregadas ? entregadasHTML(entregadas) : ''}
      ${detalleHTML(todos.find(p => p.id === detalleId))}`;
    // sin parpadeo: solo se redibuja si algo cambió, y se conserva el foco
    if (html === ultimoHTML) return;
    const foco = document.activeElement && cont.contains(document.activeElement) ? selectorDe(document.activeElement) : null;
    cont.innerHTML = html;
    ultimoHTML = html;
    if (foco) { const el = cont.querySelector(foco); if (el) el.focus(); }
  }
  function selectorDe(el) {
    for (const a of ['data-cola-abrir', 'data-cola-entregar', 'data-cola-accion', 'data-cola-volver']) {
      if (el.hasAttribute(a)) return `[${a}="${el.getAttribute(a)}"]`;
    }
    if (el.hasAttribute('data-cola-entregadas')) return '[data-cola-entregadas]';
    if (el.hasAttribute('data-cola-cerrar')) return '[data-cola-cerrar]';
    return null;
  }
  function entregadasHTML(lista) {
    if (!lista.length) return '<div class="cola-entregadas"><p class="cola-vacia">Todavía no hay entregas hoy.</p></div>';
    return `<div class="cola-entregadas"><table class="cola-tabla"><thead><tr><th>Ticket</th><th>Hora</th>${conMontos() ? '<th class="num">Total</th>' : ''}<th></th></tr></thead><tbody>
      ${lista.map(p => `<tr><td><b>${esc(numeroTicket(p))}</b>${esEncargo(p) ? ' <span class="cola-etiqueta">Encargo</span>' : ''}</td><td>${esc(p.horaEntrega || '—')}</td>${conMontos() ? `<td class="num">${money(p.total)}</td>` : ''}
        <td class="col-actions">${puedeOperar() ? `<button type="button" class="btn btn-ghost btn-sm" data-cola-volver="${esc(p.id)}">Volver a la cola</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  }
  function itemHTML(it) {
    const contenido = it.tipo === 'paquete' && it.contenido && it.contenido.length
      ? `<div class="cola-contenido">${it.contenido.map(c => `${cant(c.cantidad * it.cantidad)} × ${esc(c.nombre)}${c.tipo === 'reventa' ? ' (reventa)' : ''}`).join(' · ')}</div>` : '';
    return `<li><b>${cant(it.cantidad)} ×</b> ${esc(it.nombre)}${it.tipo === 'paquete' ? ' <span class="cola-etiqueta">Paquete</span>' : it.tipo === 'reventa' ? ' <span class="cola-etiqueta">Reventa</span>' : ''}${contenido}</li>`;
  }
  // notas: la línea automática "Caja · Pago: ..." no se repite (el pago se muestra aparte, y a
  // cocina no se le muestra)
  function notasVisibles(notas) {
    return String(notas || '').split('\n').filter(l => !/^Caja · Pago:/.test(l.trim())).join('\n').trim();
  }
  function detalleHTML(p) {
    if (!p) return '';
    const n = minutos(p);
    const entregado = p.estadoPreparacion === 'entregado';
    const operar = puedeOperar();
    const pago = conMontos()
      ? `<p class="cola-pago">${p.pagado ? `✅ Pagado${p.formasPago ? ' · ' + esc(p.formasPago) : ''}` : `⏳ ${p.pagadoMonto > 0 ? 'Pago parcial' : 'Pendiente de cobro'} · saldo ${money(p.saldo)}`} · Total ${money(p.total)}</p>` : '';
    const notas = notasVisibles(p.notas);
    return `
      <div class="cola-detalle" id="colaDetalle" role="region" aria-label="Detalle del ticket ${esc(numeroTicket(p))}">
        <div class="cola-detalle-cabecera">
          <h3>Ticket ${esc(numeroTicket(p))}${esEncargo(p) ? ' <span class="cola-etiqueta">Encargo</span>' : ''}</h3>
          <span class="cola-detalle-hora">${esc(p.horaEntrega || '')}${n !== null && n >= 0 ? ` · hace ${n} min` : ''} · ${esc(PREP_LABEL[p.estadoPreparacion] || p.estadoPreparacion)}</span>
        </div>
        ${p.cliente ? `<p class="cola-cliente">👤 ${esc(p.cliente)}</p>` : ''}
        <ul class="cola-items">${p.items.map(itemHTML).join('')}</ul>
        ${notas ? `<p class="cola-notas">📝 ${esc(notas)}</p>` : ''}
        ${pago}
        <div class="cola-detalle-acciones">
          ${operar && !entregado && p.estadoPreparacion !== 'preparando' ? `<button type="button" class="btn btn-ghost" data-cola-accion="preparar" data-id="${esc(p.id)}"${ocupados.has(p.id) ? ' disabled' : ''}>🍳 Empezar a preparar</button>` : ''}
          ${operar && !entregado ? `<button type="button" class="btn btn-primary" data-cola-accion="entregar" data-id="${esc(p.id)}"${ocupados.has(p.id) ? ' disabled' : ''}>✅ Finalizar y entregar</button>` : ''}
          ${conMontos() && window.kmCaja ? `<button type="button" class="btn btn-ghost" data-cola-accion="nota" data-id="${esc(p.id)}">🖨 Reimprimir nota</button>` : ''}
          <button type="button" class="btn btn-ghost" data-cola-cerrar>Cerrar</button>
        </div>
      </div>`;
  }

  // ---------------- acciones ----------------
  async function cambiar(id, estado) {
    ocupados.add(id);
    pintar();
    try {
      await api().cambiarPreparacion(id, estado);
      return true;
    } catch (err) {
      console.warn('Cola: no se pudo cambiar el estado', err);
      aviso(`No se pudo guardar el cambio: ${textoError(err)}`);
      return false;
    } finally {
      ocupados.delete(id);
      pintar();
    }
  }
  async function entregar(id) {
    const p = pedidosDeHoy().find(x => x.id === id);
    if (!p || ocupados.has(id)) return;
    const anterior = p.estadoPreparacion || 'sin_accion';
    if (!(await cambiar(id, 'entregado'))) return;
    if (detalleId === id) detalleId = null;
    if (deshacer) clearTimeout(deshacer.timer);
    deshacer = { id, anterior, numero: numeroTicket(p), timer: setTimeout(() => { deshacer = null; pintar(); }, DESHACER_MS) };
    pintar();
  }

  document.addEventListener('click', async e => {
    const cont = contenedor();
    if (!cont || !cont.contains(e.target)) return;
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.colaAbrir) { detalleId = detalleId === b.dataset.colaAbrir ? null : b.dataset.colaAbrir; pintar(); return; }
    if (b.hasAttribute('data-cola-cerrar')) { detalleId = null; pintar(); return; }
    if (b.hasAttribute('data-cola-entregadas')) { verEntregadas = !verEntregadas; pintar(); return; }
    if (b.dataset.colaEntregar) { entregar(b.dataset.colaEntregar); return; }
    if (b.hasAttribute('data-cola-deshacer') && deshacer) {
      const d = deshacer;
      clearTimeout(d.timer);
      deshacer = null;
      if (await cambiar(d.id, d.anterior)) aviso(`Ticket ${d.numero} volvió a la cola`);
      return;
    }
    if (b.dataset.colaVolver) {
      // se entregó por error: vuelve a la cola como "listo" (igual que deshacer la entrega en Pedidos)
      const p = pedidosDeHoy().find(x => x.id === b.dataset.colaVolver);
      if (p && await cambiar(p.id, 'terminado')) aviso(`Ticket ${numeroTicket(p)} volvió a la cola`);
      return;
    }
    const accion = b.dataset.colaAccion, id = b.dataset.id;
    if (accion === 'preparar') cambiar(id, 'preparando');
    else if (accion === 'entregar') entregar(id);
    else if (accion === 'nota' && window.kmCaja) window.kmCaja.reimprimirNota(id);
  });

  // ---------------- refresco ----------------
  let refrescando = false;
  function visible() {
    const cont = contenedor();
    return !!(cont && cont.offsetParent !== null && window.SUPABASE_USER_ID && document.visibilityState === 'visible');
  }
  async function refrescar() {
    if (refrescando || !window.SUPABASE_USER_ID || !api() || !api().refrescarPedidosDeHoy) return;
    refrescando = true;
    try {
      await api().refrescarPedidosDeHoy();
      fallo = false;
    } catch (err) {
      console.warn('Cola: no se pudo actualizar (se mantiene lo que había)', err);
      fallo = true;
    } finally {
      refrescando = false;
      pintar();
    }
  }
  // cada 30 s: se actualizan los datos (y los minutos) si la franja está a la vista
  setInterval(() => { if (visible()) refrescar(); else pintar(); }, REFRESCO_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && window.SUPABASE_USER_ID) refrescar(); });
  // al abrir la Caja (o Pedidos, para cocina) y cuando cambia el rol
  document.querySelectorAll('.tab-btn[data-view="caja"], .tab-btn[data-view="pedidos"]').forEach(b => b.addEventListener('click', () => { pintar(); if (window.SUPABASE_USER_ID) refrescar(); }));
  document.addEventListener('km:rol', () => { detalleId = null; verEntregadas = false; deshacer = null; ultimoHTML = ''; pintar(); });

  window.kmCola = { pintar, refrescar };
  pintar();
})();
