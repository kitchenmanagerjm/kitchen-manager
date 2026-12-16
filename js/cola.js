// =========================================================
//  COLA DE LA CAJA ("En cola (N)")
//  Una sola persona cobra, prepara y entrega, a veces a varios clientes a la vez: la cola se ve
//  SIEMPRE arriba de la Caja (cocina, que no tiene Caja, la ve arriba de Pedidos), sin abrir
//  nada. Una ficha por cada pedido de HOY que no está entregado ni anulado (ventas de la Caja
//  que requieren preparación y encargos con entrega hoy), de la más antigua a la más reciente.
//  - N.° de ticket: el número de la nota de entrega (numero_nota, el que se imprime); si la
//    venta todavía no tiene nota, el número de pedido (#numero_pedido).
//  - "hace N min" desde la hora de la venta (hora_entrega, que la Caja pone a la hora del cobro);
//    en los encargos, la hora de entrega.
//  - Semáforo con los límites de Configuración › Cola de pedidos (negocio_config, vía
//    window.kmNegocio; por defecto 10 / 20 / 30):
//      ventas: verde menos de "amarillo", amarillo de "amarillo" a "rojo", rojo MÁS de "rojo" (⚠);
//      encargos (solo esta regla): verde si faltan más de "aviso" minutos para la entrega,
//      amarillo en los últimos "aviso" minutos (incluido el minuto de la entrega), rojo si ya pasó.
//    Con el paso del tiempo solo se cambian el color y el texto de cada ficha, en su lugar.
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
  const puedeAnular = () => tiene('anular'); // administrador y cajero; cocina no
  // botones Anular / Anular y rehacer ("rehacer" solo para ventas del local, si está la Caja)
  function botonesAnularHTML(p, chico) {
    if (!puedeAnular()) return '';
    const c = chico ? ' btn-sm' : '';
    return `<button type="button" class="btn btn-ghost${c} cola-anular" data-cola-accion="anular" data-id="${esc(p.id)}">🚫 ${p.esMostrador ? 'Anular venta' : 'Anular pedido'}</button>` +
      (p.esMostrador && window.kmCaja && window.kmCaja.anularYRehacer ? `<button type="button" class="btn btn-ghost${c}" data-cola-accion="rehacer" data-id="${esc(p.id)}">↺ Anular y rehacer</button>` : '');
  }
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
  let menuId = null; // pedido con el menú "⋯" (Anular / Anular y rehacer) abierto en Entregadas hoy

  function pedidosDeHoy() {
    try { return api().pedidosDeFecha(api().hoy()).filter(p => !p.cancelado); } catch (e) { return []; }
  }
  // nombre corto del cliente para la ficha: el primer nombre, o hasta 14 caracteres con "…"
  function nombreCorto(nombre) {
    const primero = String(nombre || '').trim().split(/\s+/)[0] || '';
    return primero.length > 14 ? primero.slice(0, 13) + '…' : primero;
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
  // límites del semáforo (Configuración › Cola de pedidos); si no llegaron, los valores por defecto
  const LIMITES_POR_DEFECTO = { amarillo: 10, rojo: 20, avisoEncargo: 30 };
  function limites() {
    try { return (window.kmNegocio && window.kmNegocio.limitesCola()) || LIMITES_POR_DEFECTO; } catch (e) { return LIMITES_POR_DEFECTO; }
  }
  function nivel(p) {
    const n = minutos(p);
    if (n === null) return 'verde';
    const L = limites();
    if (esEncargo(p)) {
      if (n > 0) return 'rojo';                              // ya pasó la hora de entrega
      return -n <= L.avisoEncargo ? 'amarillo' : 'verde';     // últimos "aviso" minutos antes de entregar
    }
    if (n > L.rojo) return 'rojo';
    return n >= L.amarillo ? 'amarillo' : 'verde';
  }
  const NIVELES = ['verde', 'amarillo', 'rojo'];
  // texto del tiempo de la ficha: en rojo, además del color, un ⚠ (no depende solo del color)
  function tiempoHTML(p) {
    return esc(textoTiempo(p)) + (nivel(p) === 'rojo' ? ' <span class="cola-alerta" title="Demorado" aria-label="demorado">⚠</span>' : '');
  }
  const ordenar = (a, b) => ((a.horaEntrega || '99:99').localeCompare(b.horaEntrega || '99:99')) || ((a.numeroPedido || 0) - (b.numeroPedido || 0));

  // ---------------- dibujo ----------------
  // La franja tiene zonas fijas (cabecera, deshacer, fichas, entregadas y detalle). Cada zona se
  // redibuja solo si su contenido cambió, y las fichas una por una: las que no cambiaron quedan
  // intactas (con el paso del tiempo solo cambian su color y su "hace N min"), las nuevas se
  // agregan en su lugar y las que ya no están se quitan. Se conserva el foco.
  function fichaHTML(p, conTiempo) {
    const operar = puedeOperar();
    return `<div class="cola-ficha ${conTiempo ? 'cola-' + nivel(p) : ''}${p.estadoPreparacion === 'preparando' ? ' cola-preparando' : ''}${p.id === detalleId ? ' cola-abierta' : ''}" data-cola-ficha="${esc(p.id)}">
        <button type="button" class="cola-num" data-cola-abrir="${esc(p.id)}" aria-label="Ver el ticket ${esc(numeroTicket(p))}${p.cliente ? ' de ' + esc(p.cliente) : ''}">${esc(numeroTicket(p))}</button>
        ${p.cliente ? `<span class="cola-cliente-ficha" title="${esc(p.cliente)}">${esc(nombreCorto(p.cliente))}</span>` : ''}
        <span class="cola-tiempo">${conTiempo ? tiempoHTML(p) : ''}</span>
        ${esEncargo(p) ? '<span class="cola-etiqueta">Encargo</span>' : ''}
        ${p.estadoPreparacion === 'preparando' ? '<span class="cola-estado" title="Preparando">🍳</span>' : p.estadoPreparacion === 'terminado' ? '<span class="cola-estado" title="Listo">🔔</span>' : ''}
        ${operar ? `<button type="button" class="cola-ok" data-cola-entregar="${esc(p.id)}" title="Finalizar y entregar" aria-label="Finalizar y entregar el ticket ${esc(numeroTicket(p))}"${ocupados.has(p.id) ? ' disabled' : ''}>✓</button>` : ''}
      </div>`;
  }
  function zonas(cont) {
    if (!cont.querySelector(':scope > .cola-cabecera')) {
      cont.innerHTML = '<div class="cola-cabecera"></div><div class="cola-zona" data-zona="deshacer"></div><div class="cola-zona" data-zona="fichas"></div><div class="cola-zona" data-zona="entregadas"></div><div class="cola-zona" data-zona="detalle"></div>';
    }
    const z = n => cont.querySelector(`:scope > [data-zona="${n}"]`);
    return { cabecera: cont.querySelector(':scope > .cola-cabecera'), deshacer: z('deshacer'), fichas: z('fichas'), entregadas: z('entregadas'), detalle: z('detalle') };
  }
  function conFoco(cont, dentro, fn) {
    const a = document.activeElement;
    const foco = a && dentro.contains(a) ? selectorDe(a) : null;
    fn();
    if (foco) { const n = cont.querySelector(foco); if (n) n.focus(); }
  }
  // pone el HTML de una zona solo si cambió su clave; devuelve true si la redibujó
  function poner(cont, el, html, clave) {
    const k = clave === undefined ? html : clave;
    if (el.__clave === k) return false;
    conFoco(cont, el, () => { el.innerHTML = html; });
    el.__clave = k;
    return true;
  }
  function pintar() {
    const cont = contenedor();
    if (!cont) return;
    const todos = pedidosDeHoy();
    const enCola = todos.filter(p => p.estadoPreparacion !== 'entregado').sort(ordenar);
    const entregadas = todos.filter(p => p.estadoPreparacion === 'entregado').sort(ordenarEntregadas);
    const z = zonas(cont);
    poner(cont, z.cabecera, `
        <b class="cola-titulo">En cola (${enCola.length})</b>
        <button type="button" class="cola-link" data-cola-entregadas aria-expanded="${verEntregadas}">Entregadas hoy (${entregadas.length})</button>
        ${fallo ? '<span class="cola-fallo" role="status">⚠ Sin conexión: se muestra lo último</span>' : ''}`);
    poner(cont, z.deshacer, deshacer ? `<div class="cola-deshacer" role="status">Ticket ${esc(deshacer.numero)} entregado <button type="button" class="btn btn-ghost btn-sm" data-cola-deshacer>Deshacer</button></div>` : '');
    pintarFichas(cont, z.fichas, enCola);
    poner(cont, z.entregadas, verEntregadas ? entregadasHTML(entregadas) : '');
    const p = todos.find(x => x.id === detalleId);
    const conTiempo = !!p && p.estadoPreparacion !== 'entregado'; // una entregada no lleva cronómetro
    if (!poner(cont, z.detalle, detalleHTML(p, conTiempo), detalleHTML(p, false)) && conTiempo) {
      const d = z.detalle.querySelector('.cola-detalle-hace');
      const n = minutos(p);
      const txt = n !== null && n >= 0 ? ` · hace ${n} min` : '';
      if (d && d.textContent !== txt) d.textContent = txt;
    }
  }
  function pintarFichas(cont, zona, lista) {
    if (!lista.length) { poner(cont, zona, '<p class="cola-vacia">Sin pedidos en cola</p>'); return; }
    let fichas = zona.querySelector(':scope > .cola-fichas');
    if (!fichas) { zona.innerHTML = '<div class="cola-fichas"></div>'; zona.__clave = null; fichas = zona.firstElementChild; }
    const actuales = new Map([...fichas.children].map(e => [e.dataset.colaFicha, e]));
    let previa = null;
    lista.forEach(p => {
      const clave = fichaHTML(p, false);
      let el = actuales.get(p.id);
      actuales.delete(p.id);
      if (!el || el.__clave !== clave) {
        const t = document.createElement('template');
        t.innerHTML = fichaHTML(p, true).trim();
        const nueva = t.content.firstElementChild;
        nueva.__clave = clave;
        if (el) { const vieja = el; conFoco(cont, vieja, () => vieja.replaceWith(nueva)); }
        el = nueva;
      } else {
        const n = nivel(p);
        NIVELES.forEach(x => el.classList.toggle('cola-' + x, x === n));
        const t = el.querySelector('.cola-tiempo');
        const h = tiempoHTML(p);
        if (t && t.innerHTML !== h) t.innerHTML = h;
      }
      const siguiente = previa ? previa.nextElementSibling : fichas.firstElementChild;
      if (siguiente !== el) fichas.insertBefore(el, siguiente);
      previa = el;
    });
    actuales.forEach(e => e.remove());
  }
  function selectorDe(el) {
    for (const a of ['data-cola-abrir', 'data-cola-entregar', 'data-cola-menu', 'data-cola-volver', 'data-cola-nota', 'data-cola-fila']) {
      if (el.hasAttribute(a)) return `[${a}="${el.getAttribute(a)}"]`;
    }
    if (el.hasAttribute('data-cola-accion')) return `[data-cola-accion="${el.getAttribute('data-cola-accion')}"][data-id="${el.getAttribute('data-id')}"]`;
    if (el.hasAttribute('data-cola-entregadas')) return '[data-cola-entregadas]';
    if (el.hasAttribute('data-cola-cerrar')) return '[data-cola-cerrar]';
    return null;
  }
  // hora real de la entrega (entregado_at), siempre en hora de Bolivia: "14:32"; sin dato, "—"
  const FORMATO_HORA_LA_PAZ = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function horaEntregada(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d) ? '—' : FORMATO_HORA_LA_PAZ.format(d);
  }
  // la última entrega primero; las que no tienen hora real, al final (por hora de la venta)
  function ordenarEntregadas(a, b) {
    if (a.entregadoAt && b.entregadoAt) return Date.parse(b.entregadoAt) - Date.parse(a.entregadoAt);
    if (a.entregadoAt || b.entregadoAt) return a.entregadoAt ? -1 : 1;
    return ordenar(b, a);
  }
  // Entregadas hoy: Ticket · Entregó a las · Entregó · (Total) · acciones en una sola línea:
  // 👁 ver el detalle (todos), 🧾 nota de entrega en pestaña nueva (solo quien ve montos) y "⋯" con
  // Volver a la cola / Anular / Anular y rehacer (solo si el rol tiene alguna). Tocar la fila
  // (no los botones) también abre el detalle.
  function entregadasHTML(lista) {
    if (!lista.length) return '<div class="cola-entregadas"><p class="cola-vacia">Todavía no hay entregas hoy.</p></div>';
    const montos = conMontos();
    const operar = puedeOperar();
    const fila = p => {
      const anular = botonesAnularHTML(p, true);
      const abierto = menuId === p.id;
      const ticket = esc(numeroTicket(p));
      const visto = detalleId === p.id;
      const menu = (operar ? `<button type="button" class="btn btn-ghost btn-sm" data-cola-volver="${esc(p.id)}">↩ Volver a la cola</button>` : '') + anular;
      const acciones = `<button type="button" class="cola-accion-icono" data-cola-abrir="${esc(p.id)}" title="Ver entrega del ticket ${ticket}" aria-label="Ver entrega del ticket ${ticket}" aria-expanded="${visto}" aria-controls="colaDetalle">👁</button>` +
        (montos && window.kmCaja && window.kmCaja.notaEnPestana ? `<button type="button" class="cola-accion-icono" data-cola-nota="${esc(p.id)}" title="Nota de entrega del ticket ${ticket}" aria-label="Nota de entrega del ticket ${ticket}">🧾</button>` : '') +
        (menu ? `<span class="cola-menu"><button type="button" class="cola-accion-icono" data-cola-menu="${esc(p.id)}" title="Más acciones" aria-label="Más acciones del ticket ${ticket}" aria-haspopup="true" aria-expanded="${abierto}">⋯</button>` +
          `<span class="cola-menu-lista"${abierto ? '' : ' hidden'}>${menu}</span></span>` : '');
      return `<tr class="cola-e-fila${visto ? ' cola-e-abierta' : ''}" data-cola-fila="${esc(p.id)}" tabindex="0" aria-label="Ver entrega del ticket ${ticket}">
        <td class="cola-e-ticket"><b>${ticket}</b>${esEncargo(p) ? ` <span class="cola-etiqueta">Encargo</span>${p.horaEntrega ? ` <span class="cola-prometida">prometida ${esc(p.horaEntrega)}</span>` : ''}` : ''}</td>
        <td class="cola-e-hora" data-titulo="Entregó a las">${esc(horaEntregada(p.entregadoAt))}</td>
        <td class="cola-e-quien" data-titulo="Entregó">${esc(p.entregoNombre || '—')}</td>
        ${montos ? `<td class="num cola-e-total">${money(p.total)}</td>` : ''}
        <td class="cola-e-acciones"><div class="cola-e-botones">${acciones}</div></td>
      </tr>`;
    };
    return `<div class="cola-entregadas"><table class="cola-tabla cola-tabla-entregadas"><thead><tr><th>Ticket</th><th>Entregó a las</th><th>Entregó</th>${montos ? '<th class="num">Total</th>' : ''}<th aria-label="Acciones"></th></tr></thead><tbody>
      ${lista.map(fila).join('')}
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
  function detalleHTML(p, conTiempo) {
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
          ${entregado ? `<span class="cola-detalle-entrega">Entregado por <b>${esc(p.entregoNombre || '—')}</b> a las <b>${esc(horaEntregada(p.entregadoAt))}</b></span>` : `<span class="cola-detalle-hora">${esc(p.horaEntrega || '')}<span class="cola-detalle-hace">${conTiempo !== false && n !== null && n >= 0 ? ` · hace ${n} min` : ''}</span> · ${esc(PREP_LABEL[p.estadoPreparacion] || p.estadoPreparacion)}</span>`}
        </div>
        ${p.cliente ? `<p class="cola-cliente">👤 ${esc(p.cliente)}</p>` : ''}
        <ul class="cola-items">${p.items.map(itemHTML).join('')}</ul>
        ${notas ? `<p class="cola-notas">📝 ${esc(notas)}</p>` : ''}
        ${pago}
        <div class="cola-detalle-acciones">
          ${operar && !entregado && p.estadoPreparacion !== 'preparando' ? `<button type="button" class="btn btn-ghost" data-cola-accion="preparar" data-id="${esc(p.id)}"${ocupados.has(p.id) ? ' disabled' : ''}>🍳 Empezar a preparar</button>` : ''}
          ${operar && !entregado ? `<button type="button" class="btn btn-primary" data-cola-accion="entregar" data-id="${esc(p.id)}"${ocupados.has(p.id) ? ' disabled' : ''}>✅ Finalizar y entregar</button>` : ''}
          ${conMontos() && window.kmCaja ? `<button type="button" class="btn btn-ghost" data-cola-accion="nota" data-id="${esc(p.id)}">🖨 Reimprimir nota</button>` : ''}
          ${botonesAnularHTML(p, false)}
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

  // abre o cierra el detalle; si se abrió desde Entregadas hoy, lo trae a la vista
  function alternarDetalle(cont, id) {
    detalleId = detalleId === id ? null : id;
    pintar();
    const enTabla = cont.querySelector(`.cola-entregadas [data-cola-fila="${CSS.escape(id)}"]`);
    const d = detalleId && enTabla && document.getElementById('colaDetalle');
    if (d && d.scrollIntoView) d.scrollIntoView({ block: 'nearest' });
  }
  function cerrarMenu() { if (menuId === null) return false; menuId = null; pintar(); return true; }
  document.addEventListener('keydown', e => {
    // Enter o Espacio sobre una fila de Entregadas hoy: abre o cierra su detalle
    const tr = e.target && e.target.matches && e.target.matches('tr[data-cola-fila]') ? e.target : null;
    if (tr && (e.key === 'Enter' || e.key === ' ')) {
      const cont = contenedor();
      if (cont && cont.contains(tr)) { e.preventDefault(); alternarDetalle(cont, tr.dataset.colaFila); }
      return;
    }
    if (e.key !== 'Escape' || menuId === null) return;
    const id = menuId;
    cerrarMenu();
    const c = contenedor();
    const b = c && c.querySelector(`[data-cola-menu="${CSS.escape(id)}"]`);
    if (b) b.focus();
  });
  document.addEventListener('click', async e => {
    const cont = contenedor();
    // el menú "⋯" se cierra al tocar fuera de él (o al elegir una opción)
    if (menuId !== null && !(e.target.closest && e.target.closest('.cola-menu'))) cerrarMenu();
    if (!cont || !cont.contains(e.target)) return;
    const b = e.target.closest('button');
    if (!b) {
      // tocar la fila de una entregada (ticket, hora o nombre) abre o cierra su detalle
      const tr = e.target.closest('tr[data-cola-fila]');
      if (tr) alternarDetalle(cont, tr.dataset.colaFila);
      return;
    }
    if (b.dataset.colaNota) {
      // la pestaña se abre dentro de este mismo toque (sin esperas antes), para que no la bloqueen
      if (conMontos() && window.kmCaja && window.kmCaja.notaEnPestana) window.kmCaja.notaEnPestana(b.dataset.colaNota);
      return;
    }
    if (b.dataset.colaMenu) {
      menuId = menuId === b.dataset.colaMenu ? null : b.dataset.colaMenu;
      pintar();
      const lista = menuId && cont.querySelector(`[data-cola-menu="${CSS.escape(menuId)}"] + .cola-menu-lista`);
      if (lista) { if (lista.scrollIntoView) lista.scrollIntoView({ block: 'nearest' }); const primero = lista.querySelector('button'); if (primero) primero.focus(); }
      return;
    }
    if (b.closest('.cola-menu-lista')) cerrarMenu();
    if (b.dataset.colaAbrir) { alternarDetalle(cont, b.dataset.colaAbrir); return; }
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
    else if (accion === 'anular' && puedeAnular()) api().anularPedido(id, { alAnular: () => { if (detalleId === id) detalleId = null; pintar(); } });
    else if (accion === 'rehacer' && puedeAnular() && window.kmCaja) window.kmCaja.anularYRehacer(id);
  });

  // ---------------- refresco ----------------
  // Los datos los relee js/actualizar.js (cada 30 s, al volver a la app y con "Actualizar"); acá
  // se repinta (cada 30 s para los minutos y colores) y se muestra si no hay conexión.
  function conexion(ok) {
    if (fallo === !ok) return;
    fallo = !ok;
    pintar();
  }
  // una actualización liviana ya (por ejemplo, al abrir la Caja)
  function refrescar() {
    if (window.kmActualizar) return window.kmActualizar.actualizar({ forzar: true });
    return Promise.resolve(false);
  }
  setInterval(pintar, REFRESCO_MS);
  // al abrir la Caja (o Pedidos, para cocina) y cuando cambia el rol
  document.querySelectorAll('.tab-btn[data-view="caja"], .tab-btn[data-view="pedidos"]').forEach(b => b.addEventListener('click', () => { pintar(); if (window.SUPABASE_USER_ID) refrescar(); }));
  document.addEventListener('km:rol', () => { detalleId = null; menuId = null; verEntregadas = false; deshacer = null; ['cajaCola', 'colaPedidos'].forEach(id => { const c = document.getElementById(id); if (c) c.innerHTML = ''; }); pintar(); });

  // una venta anulada o reactivada (desde la cola, el historial o Pedidos) se refleja ya
  document.addEventListener('km:pedidos', () => pintar());

  window.kmCola = { pintar, refrescar, conexion };
  pintar();
})();
