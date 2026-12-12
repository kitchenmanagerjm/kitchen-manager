// =========================================================
//  CAJA ÁGIL
//  Pantalla de venta rápida para el mostrador. No guarda nada por su cuenta: cada cobro se
//  registra usando el MISMO formulario de "⚡ Venta de mostrador" de app.js (se completa por
//  código, sin mostrarlo, y se envía). Así se reutiliza toda esa lógica tal cual:
//  pedidos con es_mostrador, pedido_items, tipo_pago, cliente opcional (con la pregunta de
//  "¿es la misma persona?"), jornada automática del día, precio congelado, número de pedido
//  de la secuencia de Supabase, y la tabla de Pedidos se actualiza sola.
//
//  Lo único que esta pantalla escribe directo en Supabase es recetas.disponible_caja, desde
//  el selector "Elegir productos".
//
//  Incluye además, de solo lectura, la revisión de insumos con nombre parecido (duplicados).
// =========================================================
(function () {
  'use strict';

  const vista = document.getElementById('view-caja');
  if (!vista) return;

  // forma de pago de la caja -> valor de tipo_pago que entiende el resto de la app.
  // La app hoy solo conoce "efectivo" y "deposito": QR y transferencia se guardan como
  // "deposito" y el detalle exacto queda escrito en las notas del pedido.
  const FORMAS_PAGO = {
    efectivo: { etiqueta: '💵 Efectivo', tipoPago: 'efectivo' },
    qr: { etiqueta: '📱 QR', tipoPago: 'deposito' },
    transferencia: { etiqueta: '🏦 Transferencia', tipoPago: 'deposito' },
  };

  let productos = [];          // { id, nombre, categoria, precio (número o null), disponible }
  let cargando = false;
  let errorCarga = '';
  let pedido = [];             // { id, nombre, precio, cantidad }
  let formaPago = 'efectivo';
  let cobrando = false;
  let ultimaNota = null;

  // ---------------- utilidades ----------------
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function money(n) {
    if (!isFinite(n)) n = 0;
    return 'Bs ' + Number(n).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  // para precios chicos (ej. por gramo) se muestran hasta 4 decimales, si no Bs 0,007 se ve como Bs 0,01
  function moneyFino(n) {
    if (!isFinite(n)) n = 0;
    return 'Bs ' + Number(n).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: Math.abs(n) < 1 ? 4 : 2 });
  }
  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }
  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function aviso(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }
  function leerLS(clave) {
    try { return JSON.parse(localStorage.getItem(clave)) || []; } catch (e) { return []; }
  }
  function nombreNegocio() {
    const el = document.getElementById('topbarNombre');
    return (el && el.textContent.trim()) || 'Kitchen Manager';
  }
  function precioValido(p) { return typeof p === 'number' && isFinite(p) && p > 0; }

  // ---------------- estructura de la pantalla ----------------
  vista.innerHTML = `
    <div class="view-toolbar caja-toolbar">
      <h2 class="caja-titulo">💳 Caja</h2>
      <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnPrecios">🔍 Consultar precios</button>
      <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnElegir">✅ Elegir productos</button>
    </div>
    <div class="caja-layout">
      <div class="caja-productos" id="cajaProductos" aria-live="polite"></div>
      <aside class="caja-pedido" id="cajaPedido" aria-label="Pedido en curso">
        <div class="caja-pedido-cabecera">
          <h3>Pedido en curso</h3>
          <button type="button" class="btn btn-ghost btn-sm" id="cajaBtnVaciar">Vaciar</button>
        </div>
        <div class="caja-items" id="cajaItems"></div>
        <label class="caja-label" for="cajaCliente">Cliente (opcional)</label>
        <input type="text" id="cajaCliente" class="input-mayusculas caja-input" list="cajaListaClientes" placeholder="Escribe el nombre o déjalo vacío" autocomplete="off">
        <datalist id="cajaListaClientes"></datalist>
        <span class="caja-label">Forma de pago</span>
        <div class="caja-pagos" role="radiogroup" aria-label="Forma de pago">
          ${Object.keys(FORMAS_PAGO).map(k => `<button type="button" class="caja-pago" role="radio" data-pago="${k}">${FORMAS_PAGO[k].etiqueta}</button>`).join('')}
        </div>
        <div class="caja-total"><span>Total</span><strong id="cajaTotal">Bs 0</strong></div>
        <button type="button" class="btn btn-primary caja-cobrar" id="cajaBtnCobrar">Cobrar</button>
      </aside>
    </div>
    <div class="caja-barra" id="cajaBarra">
      <a href="#cajaPedido" class="caja-barra-total" id="cajaBarraVer"><span id="cajaBarraCant">0 productos</span><strong id="cajaBarraTotal">Bs 0</strong></a>
      <button type="button" class="btn btn-primary caja-cobrar" id="cajaBarraCobrar">Cobrar</button>
    </div>
  `;

  // ---------------- ventanas emergentes propias ----------------
  function crearModal(id, titulo, cuerpo, pie, grande) {
    const m = document.createElement('div');
    m.className = 'modal-backdrop caja-modal';
    m.id = id;
    m.hidden = true;
    m.innerHTML = `
      <div class="modal ${grande ? 'modal-lg' : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}Titulo">
        <div class="modal-header">
          <h2 id="${id}Titulo">${titulo}</h2>
          <button type="button" class="btn btn-ghost btn-sm caja-cerrar" data-caja-cerrar="${id}" aria-label="Cerrar">✕</button>
        </div>
        <div class="caja-modal-cuerpo">${cuerpo}</div>
        ${pie ? `<div class="modal-footer caja-modal-pie">${pie}</div>` : ''}
      </div>`;
    document.body.appendChild(m);
    m.querySelectorAll('[data-caja-cerrar]').forEach(b => b.addEventListener('click', () => cerrarModal(id)));
    return m;
  }
  function abrirModal(id) { document.getElementById(id).hidden = false; }
  function cerrarModal(id) { document.getElementById(id).hidden = true; }

  crearModal('cajaModalPrecios', '🔍 Consultar precios', `
      <input type="search" id="cajaBuscarPrecio" class="caja-input" placeholder="Busca un producto..." autocomplete="off">
      <ul class="caja-lista-precios" id="cajaListaPrecios"></ul>`,
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-caja-cerrar="cajaModalPrecios">Volver a la venta</button>');

  crearModal('cajaModalElegir', '✅ Elegir productos para la caja', `
      <p class="field-note">Activa los productos que vas a vender hoy. Cada cambio se guarda al instante. Solo pueden ir a la caja los productos con precio de venta definido.</p>
      <input type="search" id="cajaBuscarElegir" class="caja-input" placeholder="Busca una receta..." autocomplete="off">
      <div id="cajaListaElegir"></div>`,
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-caja-cerrar="cajaModalElegir">Listo</button>', true);

  crearModal('cajaModalNota', '🧾 Nota de entrega', `
      <div id="cajaNotaVista" class="caja-nota-vista"></div>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaA4">🖨 Imprimir A4</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaTicket">🧾 Ticket 80 mm</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaPDF">📄 Guardar PDF</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="cajaNotaNueva">Nueva venta</button>`, true);

  crearModal('cajaModalDuplicados', '🧩 Insumos con nombre parecido', `
      <p class="field-note">Revisión de solo lectura: compara insumos que podrían ser el mismo. Marca con cuál te quedarías; por ahora no se fusiona ni se borra nada.</p>
      <div id="cajaListaDuplicados"></div>`,
    '<button type="button" class="btn btn-primary caja-btn-tactil" data-caja-cerrar="cajaModalDuplicados">Cerrar</button>', true);

  // la consulta de precios es solo de lectura: se puede cerrar con Esc o tocando afuera
  const modalPrecios = document.getElementById('cajaModalPrecios');
  modalPrecios.addEventListener('click', e => { if (e.target === modalPrecios) cerrarModal('cajaModalPrecios'); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modalPrecios.hidden) cerrarModal('cajaModalPrecios');
  });

  // ---------------- datos ----------------
  async function cargarProductos() {
    if (!window.supabaseClient || !window.SUPABASE_USER_ID) return;
    cargando = true; errorCarga = '';
    renderProductos();
    try {
      const { data, error } = await window.supabaseClient
        .from('recetas')
        .select('id,nombre,categoria,precio_venta,disponible_caja,deleted_at')
        .is('deleted_at', null)
        .order('nombre');
      if (error) throw error;
      productos = (data || []).map(f => ({
        id: f.id,
        nombre: f.nombre || '',
        categoria: (f.categoria || '').trim() || 'Otros',
        precio: f.precio_venta === null || f.precio_venta === undefined ? null : Number(f.precio_venta),
        disponible: !!f.disponible_caja,
      }));
      // si un producto del pedido en curso dejó de estar en la caja, se avisa (no se quita solo)
    } catch (err) {
      console.error('Caja: no se pudieron cargar los productos', err);
      errorCarga = err.message || String(err);
    } finally {
      cargando = false;
      renderProductos();
      renderPrecios();
      renderElegir();
    }
  }

  function productosEnCaja() {
    return productos.filter(p => p.disponible && precioValido(p.precio));
  }
  function agruparPorCategoria(lista) {
    const grupos = new Map();
    lista.slice().sort((a, b) => a.categoria.localeCompare(b.categoria) || a.nombre.localeCompare(b.nombre))
      .forEach(p => { if (!grupos.has(p.categoria)) grupos.set(p.categoria, []); grupos.get(p.categoria).push(p); });
    return grupos;
  }

  // ---------------- productos (botones) ----------------
  const contProductos = document.getElementById('cajaProductos');
  function renderProductos() {
    if (cargando && !productos.length) { contProductos.innerHTML = '<p class="empty-state">Cargando productos...</p>'; return; }
    if (errorCarga) {
      contProductos.innerHTML = `<p class="empty-state">No se pudieron cargar los productos (${esc(errorCarga)}).<br><button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaReintentar">Reintentar</button></p>`;
      document.getElementById('cajaReintentar').addEventListener('click', cargarProductos);
      return;
    }
    const lista = productosEnCaja();
    if (!lista.length) {
      contProductos.innerHTML = '<p class="empty-state">Todavía no hay productos en la caja. Toca <strong>“✅ Elegir productos”</strong> para elegir cuáles vendes hoy.</p>';
      return;
    }
    let html = '';
    agruparPorCategoria(lista).forEach((items, cat) => {
      html += `<section class="caja-grupo"><h3 class="caja-grupo-titulo">${esc(cat)}</h3><div class="caja-grid">`;
      items.forEach(p => {
        const enPedido = pedido.find(x => x.id === p.id);
        html += `<button type="button" class="caja-producto${enPedido ? ' en-pedido' : ''}" data-producto="${esc(p.id)}">
          <span class="caja-producto-nombre">${esc(p.nombre)}</span>
          <span class="caja-producto-precio">${money(p.precio)}</span>
          ${enPedido ? `<span class="caja-producto-cant" aria-label="En el pedido">${enPedido.cantidad}</span>` : ''}
        </button>`;
      });
      html += '</div></section>';
    });
    contProductos.innerHTML = html;
  }
  contProductos.addEventListener('click', e => {
    const b = e.target.closest('[data-producto]');
    if (!b) return;
    const p = productos.find(x => x.id === b.dataset.producto);
    if (p) agregar(p);
  });

  // ---------------- pedido en curso ----------------
  function agregar(p) {
    const it = pedido.find(x => x.id === p.id);
    if (it) it.cantidad += 1;
    else pedido.push({ id: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1 });
    renderPedido();
  }
  function totalPedido() { return pedido.reduce((s, it) => s + it.precio * it.cantidad, 0); }
  function cantidadPedido() { return pedido.reduce((s, it) => s + it.cantidad, 0); }

  const contItems = document.getElementById('cajaItems');
  function renderPedido() {
    if (!pedido.length) {
      contItems.innerHTML = '<p class="caja-vacio">Toca un producto para agregarlo.</p>';
    } else {
      contItems.innerHTML = pedido.map(it => `
        <div class="caja-item" data-item="${esc(it.id)}">
          <div class="caja-item-info">
            <span class="caja-item-nombre">${esc(it.nombre)}</span>
            <span class="caja-item-sub">${money(it.precio)} c/u · <strong>${money(it.precio * it.cantidad)}</strong></span>
          </div>
          <div class="caja-cantidad">
            <button type="button" class="caja-cant-btn" data-accion="menos" aria-label="Quitar uno de ${esc(it.nombre)}">−</button>
            <span class="caja-cant-valor" aria-live="polite">${it.cantidad}</span>
            <button type="button" class="caja-cant-btn" data-accion="mas" aria-label="Agregar uno de ${esc(it.nombre)}">+</button>
          </div>
          <button type="button" class="caja-quitar" data-accion="quitar" aria-label="Quitar ${esc(it.nombre)} del pedido" title="Quitar">🗑</button>
        </div>`).join('');
    }
    const total = money(totalPedido());
    const cant = cantidadPedido();
    document.getElementById('cajaTotal').textContent = total;
    document.getElementById('cajaBarraTotal').textContent = total;
    document.getElementById('cajaBarraCant').textContent = cant === 1 ? '1 producto' : `${cant} productos`;
    const deshab = !pedido.length || cobrando;
    document.getElementById('cajaBtnCobrar').disabled = deshab;
    document.getElementById('cajaBarraCobrar').disabled = deshab;
    renderProductos();
  }
  contItems.addEventListener('click', e => {
    const b = e.target.closest('[data-accion]');
    if (!b || cobrando) return;
    const id = b.closest('[data-item]').dataset.item;
    const it = pedido.find(x => x.id === id);
    if (!it) return;
    if (b.dataset.accion === 'mas') it.cantidad += 1;
    if (b.dataset.accion === 'menos') it.cantidad -= 1;
    if (b.dataset.accion === 'quitar' || it.cantidad <= 0) pedido = pedido.filter(x => x.id !== id);
    renderPedido();
  });
  document.getElementById('cajaBtnVaciar').addEventListener('click', () => {
    if (cobrando || !pedido.length) return;
    if (!confirm('¿Vaciar el pedido en curso?')) return;
    pedido = [];
    renderPedido();
  });

  function renderFormaPago() {
    vista.querySelectorAll('.caja-pago').forEach(b => {
      const activo = b.dataset.pago === formaPago;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-checked', activo ? 'true' : 'false');
    });
  }
  vista.querySelectorAll('.caja-pago').forEach(b => b.addEventListener('click', () => { formaPago = b.dataset.pago; renderFormaPago(); }));

  function renderClientes() {
    const nombres = leerLS('costeo_clientes_v1').map(c => c && c.nombre).filter(Boolean).sort((a, b) => a.localeCompare(b));
    document.getElementById('cajaListaClientes').innerHTML = nombres.map(n => `<option value="${esc(n)}">`).join('');
  }

  // ---------------- cobrar (usa el formulario de Venta de mostrador) ----------------
  function esperar(ms) { return new Promise(r => setTimeout(r, ms)); }

  async function cobrar() {
    if (cobrando || !pedido.length) return;
    const btnMostrador = document.getElementById('btnVentaMostrador');
    const modalPedido = document.getElementById('modalPedido');
    const form = document.getElementById('formPedido');
    const btnAgregar = document.getElementById('btnAgregarPedidoItem');
    const tbody = document.getElementById('tbodyPedidoItems');
    if (!btnMostrador || !modalPedido || !form || !btnAgregar || !tbody) {
      aviso('No se encontró el formulario de Venta de mostrador. Recarga la página.');
      return;
    }
    const cliente = document.getElementById('cajaCliente').value.trim();
    const fp = FORMAS_PAGO[formaPago];
    const items = pedido.map(it => ({ ...it }));
    const total = totalPedido();
    const idsAntes = new Set(leerLS('costeo_pedidos_v1').map(p => p.id));

    cobrando = true;
    document.body.classList.add('caja-cobrando');
    renderPedido();
    const btnCobrar = document.getElementById('cajaBtnCobrar');
    btnCobrar.textContent = 'Cobrando...';

    let ok = false;
    try {
      btnMostrador.click(); // abre el formulario de venta de mostrador (fecha y hora de ahora)
      if (modalPedido.hidden) throw new Error('No se pudo abrir el formulario de venta (¿hay recetas cargadas?).');
      tbody.querySelectorAll('.pedido-item-row').forEach(tr => tr.remove());
      for (const it of items) {
        btnAgregar.click();
        const filas = tbody.querySelectorAll('.pedido-item-row');
        const tr = filas[filas.length - 1];
        if (!tr) throw new Error('No se pudo agregar un producto al pedido.');
        const sel = tr.querySelector('.item-receta');
        sel.value = it.id;
        if (sel.value !== it.id) throw new Error(`"${it.nombre}" todavía no está cargado en esta pantalla. Recarga la página e intenta de nuevo.`);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const cant = tr.querySelector('.item-cantidad');
        cant.value = String(it.cantidad);
        cant.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.getElementById('pedidoClienteNombre').value = cliente;
      document.getElementById('pedidoPagado').checked = true;
      document.getElementById('pedidoTipoPago').value = fp.tipoPago;
      document.getElementById('pedidoNotas').value = `Caja · Forma de pago: ${fp.etiqueta.replace(/^\S+\s/, '')}`;

      const btnGuardar = form.querySelector('button[type="submit"]');
      form.requestSubmit();
      // espera a que el formulario termine: se cierra solo si se guardó; si falla queda abierto
      let vioDeshabilitado = false;
      const inicio = Date.now();
      while (Date.now() - inicio < 30000) {
        await esperar(100);
        if (modalPedido.hidden) { ok = true; break; }
        if (btnGuardar.disabled) vioDeshabilitado = true;
        else if (vioDeshabilitado || Date.now() - inicio > 1500) break;
      }
      if (!ok) throw new Error((toastEl && !toastEl.hidden && toastEl.textContent) || 'No se pudo registrar la venta.');
    } catch (err) {
      console.error('Caja:', err);
      if (!modalPedido.hidden) {
        const cancelar = modalPedido.querySelector('[data-close-modal="modalPedido"]');
        if (cancelar) cancelar.click(); else modalPedido.hidden = true;
      }
      aviso(`No se cobró: ${err.message || err}`);
    } finally {
      document.body.classList.remove('caja-cobrando');
      cobrando = false;
      btnCobrar.textContent = 'Cobrar';
    }

    if (ok) {
      const nuevo = leerLS('costeo_pedidos_v1').find(p => !idsAntes.has(p.id));
      ultimaNota = {
        pedidoId: nuevo ? nuevo.id : null,
        numeroNota: null,      // lo asigna Supabase (asignar_numero_nota); nunca se inventa acá
        estadoNumero: 'pendiente',
        fecha: new Date(),
        cliente: cliente ? cliente.toUpperCase() : '',
        items,
        total,
        formaPago: fp.etiqueta.replace(/^\S+\s/, ''),
      };
      pedido = [];
      document.getElementById('cajaCliente').value = '';
      formaPago = 'efectivo';
      renderFormaPago();
      renderClientes();
      emitirNota();
    }
    renderPedido();
  }
  document.getElementById('cajaBtnCobrar').addEventListener('click', cobrar);
  document.getElementById('cajaBarraCobrar').addEventListener('click', cobrar);

  // ---------------- nota de entrega ----------------
  function fechaHora(d) {
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function notaHTML(n) {
    const filas = n.items.map(it => `
      <tr><td class="c">${it.cantidad}</td><td>${esc(it.nombre)}</td><td class="n">${money(it.precio)}</td><td class="n">${money(it.precio * it.cantidad)}</td></tr>`).join('');
    return `
      <div class="nota">
        <div class="nota-negocio">${esc(nombreNegocio())}</div>
        <div class="nota-tipo">NOTA DE ENTREGA N.° ${n.numeroNota ? esc(n.numeroNota) : '…'}</div>
        <div class="nota-dato"><span>Fecha</span><b>${fechaHora(n.fecha)}</b></div>
        <div class="nota-dato"><span>Cliente</span><b>${esc(n.cliente || 'Sin nombre')}</b></div>
        <table class="nota-tabla">
          <thead><tr><th class="c">Cant.</th><th>Detalle</th><th class="n">P. unit.</th><th class="n">Subtotal</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
        <div class="nota-total"><span>TOTAL</span><b>${money(n.total)}</b></div>
        <div class="nota-dato"><span>Forma de pago</span><b>${esc(n.formaPago)}</b></div>
        <p class="nota-aviso">ESTE DOCUMENTO NO ES UNA FACTURA.<br>Es solo un comprobante de entrega.</p>
      </div>`;
  }
  // ---- número de la nota: lo da Supabase con asignar_numero_nota(pedido_id) ----
  // La función guarda el número en pedidos.numero_nota y, si el pedido ya tenía uno, devuelve
  // ese mismo: por eso se vuelve a llamar antes de cada impresión (reimprimir repite el número).
  async function pedirNumeroNota(pedidoId) {
    if (!pedidoId) throw new Error('no se encontró el pedido recién guardado');
    let res = await window.supabaseClient.rpc('asignar_numero_nota', { pedido_id: pedidoId });
    // por si el parámetro de la función se llama p_pedido_id (convención del resto de las RPC)
    if (res.error && res.error.code === 'PGRST202') res = await window.supabaseClient.rpc('asignar_numero_nota', { p_pedido_id: pedidoId });
    if (res.error) throw res.error;
    let v = res.data;
    if (Array.isArray(v)) v = v[0];
    if (v && typeof v === 'object') v = v.numero_nota !== undefined ? v.numero_nota : v.asignar_numero_nota;
    const n = Number(v);
    if (v === null || v === undefined || !Number.isInteger(n) || n <= 0) throw new Error('la respuesta no trae un número válido');
    return n;
  }
  async function emitirNota() {
    const nota = ultimaNota;
    if (!nota) return;
    nota.estadoNumero = 'pendiente';
    mostrarNota();
    try {
      nota.numeroNota = await pedirNumeroNota(nota.pedidoId);
      nota.estadoNumero = 'ok';
    } catch (err) {
      console.error('Caja: no se pudo numerar la nota', err);
      nota.estadoNumero = 'error';
      aviso('No se pudo numerar la nota');
    }
    if (nota === ultimaNota) mostrarNota();
  }
  function mostrarNota() {
    if (!ultimaNota) return;
    const n = ultimaNota;
    const estado = n.estadoNumero === 'ok' ? ''
      : n.estadoNumero === 'error'
        ? `<div class="caja-nota-estado error" role="alert">⚠ No se pudo numerar la nota. La venta sí quedó registrada; la nota no se imprime hasta tener número.
             <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaReintentar">Reintentar</button></div>`
        : '<div class="caja-nota-estado" role="status">Numerando la nota...</div>';
    document.getElementById('cajaNotaVista').innerHTML = estado + notaHTML(n);
    document.getElementById('cajaModalNotaTitulo').textContent = n.numeroNota ? `🧾 Nota de entrega N.° ${n.numeroNota}` : '🧾 Nota de entrega';
    ['cajaNotaA4', 'cajaNotaTicket', 'cajaNotaPDF'].forEach(id => { document.getElementById(id).disabled = n.estadoNumero !== 'ok'; });
    const reintentar = document.getElementById('cajaNotaReintentar');
    if (reintentar) reintentar.addEventListener('click', emitirNota);
    abrirModal('cajaModalNota');
  }

  // estilos de la nota impresa: A4 (hoja completa) o ticketera de 80 mm (rollo continuo)
  const CSS_NOTA_BASE = `
    *{box-sizing:border-box} body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#000;background:#fff}
    .nota-negocio{font-weight:700;text-align:center}
    .nota-tipo{text-align:center;font-weight:700;letter-spacing:.08em;border-top:1px solid #000;border-bottom:1px solid #000;margin:6px 0 10px;padding:4px 0}
    .nota-dato{display:flex;justify-content:space-between;gap:10px;margin:2px 0}
    .nota-tabla{width:100%;border-collapse:collapse;margin:10px 0}
    .nota-tabla th{text-align:left;border-bottom:1px solid #000;padding:3px 2px}
    .nota-tabla td{padding:3px 2px;vertical-align:top;border-bottom:1px dotted #999}
    .nota-tabla .n{text-align:right;white-space:nowrap} .nota-tabla .c{text-align:center;width:1%}
    .nota-total{display:flex;justify-content:space-between;font-weight:700;border-top:2px solid #000;padding-top:6px;margin:6px 0}
    .nota-aviso{text-align:center;font-weight:700;border:1px dashed #000;padding:6px;margin-top:12px}
    tr,.nota-total,.nota-aviso{break-inside:avoid}`;
  const CSS_A4 = `@page{size:A4;margin:18mm}
    .nota{max-width:170mm;margin:0 auto;font-size:12pt}
    .nota-negocio{font-size:18pt}.nota-tipo{font-size:13pt}.nota-total{font-size:15pt}`;
  // el alto de la hoja se calcula al abrir (ver abrirImpresion): Chrome no acepta 'auto' como alto
  const CSS_TICKET = `@page{size:80mm 200mm;margin:3mm}
    html,body{width:74mm}
    .nota{width:72mm;margin:0 auto;font-size:9pt;line-height:1.3}
    .nota-negocio{font-size:12pt}.nota-tipo{font-size:10pt}.nota-total{font-size:12pt}
    .nota-tabla th:nth-child(3),.nota-tabla td:nth-child(3){display:none}`;

  async function abrirImpresion(formato) {
    const nota = ultimaNota;
    if (!nota || nota.estadoNumero !== 'ok') return;
    // la ventana se abre ya (dentro del toque) para que el navegador no la bloquee; se llena
    // recién cuando Supabase confirma el número de la nota
    const ventana = window.open('', '_blank');
    if (!ventana) { aviso('El navegador bloqueó la ventana. Permite ventanas emergentes para imprimir la nota.'); return; }
    try { ventana.document.write('<p style="font-family:sans-serif">Preparando la nota...</p>'); } catch (e) {}
    try {
      nota.numeroNota = await pedirNumeroNota(nota.pedidoId); // mismo número si ya tenía uno
    } catch (err) {
      console.error('Caja: no se pudo numerar la nota', err);
      try { ventana.close(); } catch (e) {}
      nota.estadoNumero = 'error';
      aviso('No se pudo numerar la nota');
      if (nota === ultimaNota) mostrarNota();
      return;
    }
    if (nota === ultimaNota) mostrarNota();
    const css = CSS_NOTA_BASE + (formato === 'ticket' ? CSS_TICKET : CSS_A4);
    const titulo = `Nota de entrega N.° ${nota.numeroNota}`;
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>${esc(titulo)}</title><style>${css}</style></head><body data-formato="${formato}">${notaHTML(nota)}</body></html>`;
    ventana.document.open();
    ventana.document.write(html);
    ventana.document.close();
    setTimeout(() => {
      try {
        if (formato === 'ticket') {
          // largo exacto del ticket: alto del contenido (px a 96 dpi -> mm) + márgenes
          const nota = ventana.document.querySelector('.nota');
          const altoMm = Math.ceil(nota.getBoundingClientRect().height * 25.4 / 96) + 10;
          const st = ventana.document.createElement('style');
          st.textContent = '@page{size:80mm ' + altoMm + 'mm;margin:3mm}';
          ventana.document.head.appendChild(st);
        }
        ventana.focus();
        ventana.print();
      } catch (e) {}
    }, 300);
  }
  document.getElementById('cajaNotaA4').addEventListener('click', () => abrirImpresion('a4'));
  document.getElementById('cajaNotaTicket').addEventListener('click', () => abrirImpresion('ticket'));
  document.getElementById('cajaNotaPDF').addEventListener('click', () => {
    if (!ultimaNota || ultimaNota.estadoNumero !== 'ok') return;
    aviso('En la ventana de impresión elige “Guardar como PDF” como impresora.');
    abrirImpresion('a4');
  });
  document.getElementById('cajaNotaNueva').addEventListener('click', () => cerrarModal('cajaModalNota'));

  // ---------------- consulta rápida de precios ----------------
  const inputBuscarPrecio = document.getElementById('cajaBuscarPrecio');
  function renderPrecios() {
    const q = norm(inputBuscarPrecio.value);
    const lista = productos.filter(p => precioValido(p.precio) && (!q || norm(p.nombre).includes(q) || norm(p.categoria).includes(q)))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
    const ul = document.getElementById('cajaListaPrecios');
    ul.innerHTML = lista.length
      ? lista.map(p => `<li><span><span class="caja-precio-nombre">${esc(p.nombre)}</span><span class="caja-precio-cat">${esc(p.categoria)}${p.disponible ? ' · en caja' : ''}</span></span><b>${money(p.precio)}</b></li>`).join('')
      : `<li class="caja-precio-vacio">${productos.length ? 'No hay productos que coincidan.' : 'Cargando productos...'}</li>`;
  }
  inputBuscarPrecio.addEventListener('input', renderPrecios);
  document.getElementById('cajaBtnPrecios').addEventListener('click', () => {
    inputBuscarPrecio.value = '';
    renderPrecios();
    abrirModal('cajaModalPrecios');
    inputBuscarPrecio.focus();
  });

  // ---------------- selector "Elegir productos" ----------------
  const inputBuscarElegir = document.getElementById('cajaBuscarElegir');
  const contElegir = document.getElementById('cajaListaElegir');
  function renderElegir() {
    const q = norm(inputBuscarElegir.value);
    const lista = productos.filter(p => !q || norm(p.nombre).includes(q) || norm(p.categoria).includes(q));
    if (!lista.length) { contElegir.innerHTML = `<p class="empty-state">${productos.length ? 'No hay recetas que coincidan.' : 'No hay recetas todavía.'}</p>`; return; }
    let html = '';
    agruparPorCategoria(lista).forEach((items, cat) => {
      html += `<h4 class="caja-grupo-titulo">${esc(cat)}</h4><ul class="caja-elegir-lista">`;
      items.forEach(p => {
        const conPrecio = precioValido(p.precio);
        html += `<li class="caja-elegir-item${conPrecio ? '' : ' sin-precio'}">
          <label class="caja-switch">
            <input type="checkbox" role="switch" data-elegir="${esc(p.id)}" ${p.disponible ? 'checked' : ''} ${conPrecio ? '' : 'disabled'}>
            <span class="caja-switch-pista" aria-hidden="true"></span>
            <span class="caja-elegir-texto"><span class="caja-elegir-nombre">${esc(p.nombre)}</span>
              <span class="caja-elegir-precio">${conPrecio ? money(p.precio) : 'Sin precio de venta: defínelo en la receta'}</span></span>
          </label>
        </li>`;
      });
      html += '</ul>';
    });
    contElegir.innerHTML = html;
  }
  inputBuscarElegir.addEventListener('input', renderElegir);
  contElegir.addEventListener('change', async e => {
    const chk = e.target.closest('[data-elegir]');
    if (!chk) return;
    const p = productos.find(x => x.id === chk.dataset.elegir);
    if (!p) return;
    const nuevo = chk.checked;
    chk.disabled = true;
    try {
      const { error } = await window.supabaseClient.from('recetas').update({ disponible_caja: nuevo }).eq('id', p.id);
      if (error) throw error;
      p.disponible = nuevo;
      aviso(nuevo ? `“${p.nombre}” ahora está en la caja` : `“${p.nombre}” ya no está en la caja`);
    } catch (err) {
      console.error('Caja: no se pudo guardar disponible_caja', err);
      chk.checked = !nuevo;
      aviso(`No se pudo guardar el cambio: ${err.message || err}`);
    } finally {
      chk.disabled = !precioValido(p.precio);
      renderProductos();
    }
  });
  document.getElementById('cajaBtnElegir').addEventListener('click', () => {
    inputBuscarElegir.value = '';
    renderElegir();
    abrirModal('cajaModalElegir');
  });

  // ---------------- revisión de insumos duplicados (solo lectura) ----------------
  const UNIDADES = {
    kg: { base: 'kg', factor: 1 }, g: { base: 'kg', factor: 0.001 }, libra: { base: 'kg', factor: 0.453592 },
    l: { base: 'l', factor: 1 }, ml: { base: 'l', factor: 0.001 },
    unidad: { base: 'unidad', factor: 1 }, docena: { base: 'unidad', factor: 12 },
  };
  const PALABRAS_VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'y', 'para']);
  // plural -> singular en español: limones->limon, nueces->nuez, tomates->tomate, huevos->huevo
  function singular(w) {
    if (w.length > 4 && w.endsWith('ces')) return w.slice(0, -3) + 'z';
    if (w.length > 4 && w.endsWith('es') && 'lnrdj'.includes(w[w.length - 3])) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  }
  function claveNombre(s) {
    return norm(s).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !PALABRAS_VACIAS.has(w))
      .map(singular)
      .join(' ');
  }
  function levenshtein(a, b) {
    if (a === b) return 0;
    const v = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = v[0]; v[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = v[j];
        v[j] = Math.min(v[j] + 1, v[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return v[b.length];
  }
  function parecidos(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const max = Math.max(a.length, b.length);
    if (max >= 4 && 1 - levenshtein(a, b) / max >= 0.8) return true;
    // mismas palabras en otro orden ("pollo pechuga" / "pechuga pollo")
    const pa = a.split(' '), pb = b.split(' ');
    if (pa.slice().sort().join(' ') === pb.slice().sort().join(' ')) return true;
    // el nombre corto es el comienzo del largo ("harina" / "harina trigo", "aceite" / "aceite vegetal");
    // una palabra suelta en otra posición no cuenta ("tomate" / "salsa tomate" son cosas distintas)
    const [corto, largo] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
    return corto.join('').length >= 3 && corto.every((w, k) => largo[k] === w);
  }
  function gruposDuplicados(insumos) {
    const claves = insumos.map(i => claveNombre(i.nombre));
    const padre = insumos.map((_, i) => i);
    const raiz = i => (padre[i] === i ? i : (padre[i] = raiz(padre[i])));
    for (let i = 0; i < insumos.length; i++)
      for (let j = i + 1; j < insumos.length; j++)
        if (parecidos(claves[i], claves[j])) padre[raiz(i)] = raiz(j);
    const grupos = new Map();
    insumos.forEach((ins, i) => { const r = raiz(i); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(ins); });
    return Array.from(grupos.values()).filter(g => g.length > 1)
      .sort((a, b) => a[0].nombre.localeCompare(b[0].nombre));
  }
  const elegidosDuplicados = new Map(); // solo en memoria: no se guarda ni se fusiona nada
  function renderDuplicados() {
    const insumos = leerLS('costeo_insumos_v1').filter(i => i && i.nombre);
    const grupos = gruposDuplicados(insumos);
    const cont = document.getElementById('cajaListaDuplicados');
    if (!grupos.length) { cont.innerHTML = '<p class="empty-state">No se encontraron insumos con nombre parecido. 👌</p>'; return; }
    cont.innerHTML = `<p class="caja-dup-resumen">${grupos.length} ${grupos.length === 1 ? 'grupo' : 'grupos'} para revisar</p>` + grupos.map((g, gi) => `
      <section class="caja-dup-grupo">
        <h4 class="caja-grupo-titulo">Grupo ${gi + 1}: ${esc(g.map(i => i.nombre).join(' · '))}</h4>
        <div class="caja-dup-cartas">
          ${g.map(i => {
            const u = UNIDADES[i.unidad];
            const precioBase = u && isFinite(i.precio) ? Number(i.precio) / u.factor : null;
            const elegido = elegidosDuplicados.get(gi) === i.id;
            return `<article class="caja-dup-carta${elegido ? ' elegido' : ''}">
              <div class="caja-dup-nombre">${esc(i.nombre)}</div>
              <dl>
                <dt>Precio</dt><dd>${moneyFino(Number(i.precio) || 0)} / ${esc(i.unidad || '—')}</dd>
                <dt>Unidad</dt><dd>${esc(i.unidad || '—')}</dd>
                ${precioBase !== null && u.factor !== 1 ? `<dt>Equivale a</dt><dd>${moneyFino(precioBase)} / ${u.base}</dd>` : ''}
                <dt>Categoría</dt><dd>${esc(i.categoria || '—')}</dd>
                <dt>Proveedor</dt><dd>${esc(i.proveedor || '—')}</dd>
                <dt>Merma</dt><dd>${Number(i.mermaPct) || 0}%</dd>
                <dt>Actualizado</dt><dd>${i.actualizado ? esc(String(i.actualizado).slice(0, 10)) : '—'}</dd>
              </dl>
              <button type="button" class="btn ${elegido ? 'btn-primary' : 'btn-ghost'} caja-btn-tactil" data-dup-grupo="${gi}" data-dup-id="${esc(i.id)}">${elegido ? '✓ Me quedo con este' : 'Quedarme con este'}</button>
            </article>`;
          }).join('')}
        </div>
      </section>`).join('');
  }
  document.getElementById('cajaListaDuplicados').addEventListener('click', e => {
    const b = e.target.closest('[data-dup-id]');
    if (!b) return;
    const gi = Number(b.dataset.dupGrupo);
    if (elegidosDuplicados.get(gi) === b.dataset.dupId) elegidosDuplicados.delete(gi);
    else elegidosDuplicados.set(gi, b.dataset.dupId);
    renderDuplicados();
  });
  // el botón vive en la barra de Insumos (index.html); la ventana de revisión se arma acá
  const btnDuplicados = document.getElementById('btnDuplicadosInsumos');
  if (btnDuplicados) btnDuplicados.addEventListener('click', () => {
    elegidosDuplicados.clear();
    renderDuplicados();
    abrirModal('cajaModalDuplicados');
  });

  // ---------------- arranque ----------------
  const tabCaja = document.querySelector('.tab-btn[data-view="caja"]');
  if (tabCaja) tabCaja.addEventListener('click', () => { renderClientes(); cargarProductos(); });

  // si la sesión se cierra, se descarta el pedido en curso y se cierran las ventanas de la caja
  const overlayLogin = document.getElementById('authOverlay');
  if (overlayLogin && window.MutationObserver) {
    new MutationObserver(() => {
      if (overlayLogin.hidden) return;
      pedido = []; productos = []; ultimaNota = null;
      ['cajaModalPrecios', 'cajaModalElegir', 'cajaModalNota', 'cajaModalDuplicados'].forEach(cerrarModal);
      renderPedido();
    }).observe(overlayLogin, { attributes: true, attributeFilter: ['hidden'] });
  }

  renderFormaPago();
  renderPedido();
})();
