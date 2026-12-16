// =========================================================
//  ACCIONES DE FILA: el mismo diseño en Cola › "Entregadas hoy" y en Caja › Historial
//  Cada fila lleva solo dos controles:
//  - 👁 Ver: un detalle SOLO DE LECTURA (productos, notas, quién entregó y a qué hora, motivo y
//    quién anuló; montos solo para quien los ve) con un único botón Cerrar.
//  - ⋯ Más acciones: un menú con lo que el rol puede hacer según el estado de la venta (Volver a la
//    cola, Reimprimir nota, Anular, Anular y rehacer, Reactivar). Si no hay ninguna, no se dibuja.
//  Este archivo arma el HTML (botones, menú y detalle) y maneja el menú: uno abierto a la vez, se
//  cierra al tocar fuera, al elegir una opción o con Escape, y se abre hacia arriba si abajo no
//  cabe. Lo que hace cada acción lo decide cada pantalla (js/cola.js y js/caja.js) con sus
//  atributos data-fila-ver, data-fila-accion y data-fila-cerrar.
// =========================================================
(function () {
  'use strict';

  const tiene = p => !!(window.kmRoles && window.kmRoles.tiene(p));
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(n) { return 'Bs ' + Number(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  const cant = n => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 });
  const PREP_LABEL = { sin_accion: 'En espera', preparando: '🍳 Preparando', terminado: '🔔 Listo', enviado: '🚚 Enviado', entregado: '✅ Entregado' };

  // hora real de la entrega (entregado_at), siempre en hora de Bolivia: "14:32"; sin dato, "—"
  const FORMATO_HORA_LA_PAZ = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function horaLaPaz(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d) ? '—' : FORMATO_HORA_LA_PAZ.format(d);
  }
  const numeroTicket = p => (p.numeroNota ? `N.° ${p.numeroNota}` : (p.numeroPedido ? `#${p.numeroPedido}` : '—'));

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
  // "Entregado por Carla a las 14:32" ("—" si no se sabe)
  function textoEntrega(p) {
    return `Entregado por <b>${esc(p.entregoNombre || '—')}</b> a las <b>${esc(horaLaPaz(p.entregadoAt))}</b>`;
  }

  // ---------------- acciones del menú ⋯ (las mismas que cada rol podía hacer antes) ----------------
  //  Anulada: Reactivar (solo con permiso). Activa: Volver a la cola (si está entregada y el rol
  //  prepara o entrega; opciones.volver === false la quita), Reimprimir nota (quien ve montos),
  //  Anular y Anular y rehacer (quien puede anular; "rehacer" solo en ventas del local).
  function acciones(p, opciones) {
    const o = opciones || {};
    const lista = [];
    if (p.cancelado) {
      if (tiene('reactivar')) lista.push({ accion: 'reactivar', texto: '↺ Reactivar' });
      return lista;
    }
    if (p.estadoPreparacion === 'entregado' && o.volver !== false && (tiene('preparar') || tiene('entregar'))) lista.push({ accion: 'volver', texto: '↩ Volver a la cola' });
    if (tiene('verMontos') && window.kmCaja && window.kmCaja.reimprimirNota) lista.push({ accion: 'nota', texto: '🧾 Reimprimir nota' });
    if (tiene('anular')) {
      lista.push({ accion: 'anular', texto: p.esMostrador ? '🚫 Anular venta' : '🚫 Anular pedido', peligro: true });
      if (p.esMostrador && window.kmCaja && window.kmCaja.anularYRehacer) lista.push({ accion: 'rehacer', texto: '↺ Anular y rehacer' });
    }
    return lista;
  }

  // 👁 y ⋯ de una fila. opciones: { verTexto, abierto (detalle abierto), lista (acciones) }
  function botonesHTML(p, opciones) {
    const o = opciones || {};
    const id = esc(p.id);
    const ticket = esc(numeroTicket(p));
    const verTexto = esc(o.verTexto || `Ver el ticket ${numeroTicket(p)}`);
    const lista = o.lista || acciones(p);
    return `<div class="fila-botones">
      <button type="button" class="fila-icono" data-fila-ver="${id}" title="${verTexto}" aria-label="${verTexto}" aria-expanded="${!!o.abierto}">👁</button>${lista.length ? `<span class="fila-menu">
        <button type="button" class="fila-icono" data-fila-menu="${id}" title="Más acciones" aria-label="Más acciones del ticket ${ticket}" aria-haspopup="true" aria-expanded="false">⋯</button>
        <span class="fila-menu-lista" hidden>${lista.map(a => `<button type="button" class="btn btn-ghost btn-sm${a.peligro ? ' cola-anular' : ''}" data-fila-accion="${a.accion}" data-id="${id}">${a.texto}</button>`).join('')}</span>
      </span>` : ''}
    </div>`;
  }

  // detalle SOLO DE LECTURA. opciones: { id (atributo id del panel), montos }
  function detalleHTML(p, opciones) {
    if (!p) return '';
    const o = opciones || {};
    const montos = o.montos !== undefined ? o.montos : tiene('verMontos');
    const ticket = esc(numeroTicket(p));
    const estado = p.cancelado
      ? `<span class="fila-detalle-anulada"><b class="etiqueta-anulado">ANULADA</b> Motivo: ${esc(p.motivoAnulacion || '—')}${p.anuladoPor ? ' · Anuló: ' + esc(p.anuladoPor) : ''}</span>`
      : p.estadoPreparacion === 'entregado'
        ? `<span class="cola-detalle-entrega">${textoEntrega(p)}</span>`
        : `<span class="cola-detalle-hora">${esc(p.horaEntrega || '')} · En cola · ${esc(PREP_LABEL[p.estadoPreparacion] || p.estadoPreparacion || '')}</span>`;
    const notas = notasVisibles(p.notas);
    const pago = montos
      ? `<p class="cola-pago">${p.pagado ? `✅ Pagado${p.formasPago ? ' · ' + esc(p.formasPago) : ''}` : `⏳ ${p.pagadoMonto > 0 ? 'Pago parcial' : 'Pendiente de cobro'} · saldo ${money(p.saldo)}`} · Total ${money(p.total)}</p>` : '';
    return `
      <div class="cola-detalle fila-detalle"${o.id ? ` id="${esc(o.id)}"` : ''} role="region" aria-label="Detalle del ticket ${ticket}">
        <div class="cola-detalle-cabecera">
          <h3>Ticket ${ticket}${!p.esMostrador ? ' <span class="cola-etiqueta">Encargo</span>' : ''}</h3>
          ${estado}
        </div>
        ${p.cliente ? `<p class="cola-cliente">👤 ${esc(p.cliente)}</p>` : ''}
        <ul class="cola-items">${(p.items || []).map(itemHTML).join('')}</ul>
        ${notas ? `<p class="cola-notas">📝 ${esc(notas)}</p>` : ''}
        ${pago}
        <div class="cola-detalle-acciones"><button type="button" class="btn btn-ghost" data-fila-cerrar>Cerrar</button></div>
      </div>`;
  }

  // ---------------- el menú ⋯ ----------------
  function abiertos() { return [...document.querySelectorAll('.fila-menu-lista:not([hidden])')]; }
  function cerrarMenus() {
    abiertos().forEach(l => {
      l.hidden = true;
      l.classList.remove('arriba');
      l.style.maxHeight = '';
      l.style.overflowY = '';
      const b = l.previousElementSibling;
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  // zona que se desplaza (la tabla de entregadas o la ventana del historial) y, dentro de ella, lo
  // que queda a la vista sin el encabezado y el pie fijos de la ventana
  function zona(el) {
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if (oy !== 'auto' && oy !== 'scroll') continue;
      const r = n.getBoundingClientRect();
      let arriba = Math.max(0, r.top), abajo = Math.min(vh, r.bottom);
      const cab = n.matches('.modal') && n.querySelector(':scope > .modal-header');
      const pie = n.matches('.modal') && n.querySelector(':scope > .caja-modal-pie, :scope > .modal-footer');
      if (cab) arriba = Math.max(arriba, cab.getBoundingClientRect().bottom);
      if (pie) abajo = Math.min(abajo, pie.getBoundingClientRect().top);
      return { arriba, abajo, margenArriba: arriba - r.top, margenAbajo: r.bottom - abajo };
    }
    return { arriba: 0, abajo: vh, margenArriba: 0, margenAbajo: 0 };
  }
  function abrirMenu(boton) {
    const lista = boton.nextElementSibling;
    if (!lista) return;
    cerrarMenus();
    lista.hidden = false;
    boton.setAttribute('aria-expanded', 'true');
    // hacia abajo si cabe; si no, hacia arriba si ahí cabe; si no cabe en ninguno, hacia el lado con
    // más lugar y con su alto limitado (las opciones se desplazan dentro del menú). Nunca queda debajo
    // del encabezado ni del pie fijos de la ventana.
    const z = zona(lista);
    const rb = boton.getBoundingClientRect(), alto = lista.getBoundingClientRect().height;
    const escala = lista.offsetHeight ? alto / lista.offsetHeight : 1; // px en pantalla por px de CSS (Tamaño)
    const abajo = z.abajo - rb.bottom - 4, arriba = rb.top - 4 - z.arriba;
    if (alto > abajo) {
      if (alto <= arriba || arriba > abajo) lista.classList.add('arriba');
      const lugar = Math.max(arriba, abajo);
      if (alto > lugar) { lista.style.maxHeight = Math.max(96, Math.floor(lugar / escala)) + 'px'; lista.style.overflowY = 'auto'; }
    }
    lista.style.scrollMarginTop = Math.ceil(z.margenArriba + 4) + 'px';
    lista.style.scrollMarginBottom = Math.ceil(z.margenAbajo + 4) + 'px';
    if (lista.scrollIntoView) lista.scrollIntoView({ block: 'nearest' });
    const primero = lista.querySelector('button');
    if (primero) primero.focus({ preventScroll: true });
  }
  document.addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target : null;
    const boton = t && t.closest('[data-fila-menu]');
    if (boton) {
      const lista = boton.nextElementSibling;
      if (lista && !lista.hidden) cerrarMenus(); else abrirMenu(boton);
      return;
    }
    // elegir una opción o tocar fuera: se cierra
    if (abiertos().length && (!t || !t.closest('.fila-menu-lista') || t.closest('[data-fila-accion]'))) cerrarMenus();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !abiertos().length) return;
    const b = abiertos()[0].previousElementSibling;
    cerrarMenus();
    e.stopPropagation();
    if (b) b.focus();
  }, true);

  window.kmFila = { acciones, botonesHTML, detalleHTML, cerrarMenus, horaLaPaz, textoEntrega, itemHTML, notasVisibles, numeroTicket };
})();
