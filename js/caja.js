// =========================================================
//  CAJA ÁGIL
//  Pantalla de venta rápida del local. No guarda nada por su cuenta: cada venta se
//  registra usando el MISMO formulario de venta del local de app.js (se completa por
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
  // QR se guarda como "deposito", que en toda la app se muestra como "QR / Depósito".
  const FORMAS_PAGO = {
    efectivo: { etiqueta: '💵 Efectivo', texto: 'Efectivo', tipoPago: 'efectivo' },
    qr: { etiqueta: '📱 QR', texto: 'QR / Depósito', tipoPago: 'deposito' },
  };
  const BILLETES = [10, 20, 50, 100, 200];

  // { id, nombre, categoria, precio (número o null), disponible, tipo, tabla, dbId }
  // recetas: id = id de la receta (como siempre); reventa y extras: id = "v:" + id del producto
  let productos = [];
  let cargando = false;
  let errorCarga = '';
  let pedido = [];             // { id, nombre, precio, cantidad }
  let formaPago = 'efectivo';
  let cobrando = false;
  let ultimaNota = null;
  let cobrarAlElegirCliente = false; // si el cliente se eligió desde la pregunta previa al cobro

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
    if (window.kmTextoTecnicoDePermiso && window.kmTextoTecnicoDePermiso(msg)) msg = 'No tienes permiso para hacer esto.';
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }
  function leerLS(clave) {
    try { return JSON.parse(localStorage.getItem(clave)) || []; } catch (e) { return []; }
  }
  // nombre del local (Configuración › Datos del local, negocio_config); si está vacío, el de la app
  function nombreNegocio() {
    const local = window.kmNegocio ? window.kmNegocio.nombre() : '';
    if (local) return local;
    const el = document.getElementById('topbarNombre');
    return (el && el.textContent.trim()) || 'Kitchen Manager';
  }
  // ---- "Al cobrar": qué hacer con la nota (preferencia del dispositivo, km_al_cobrar) ----
  //  mostrar (como siempre) · preguntar (la nota con el botón "Sin recibo") · ocultar (no se abre
  //  la nota: aviso grande con el número y el cliente, y "Ver nota")
  const CLAVE_AL_COBRAR = 'km_al_cobrar';
  const AL_COBRAR = ['mostrar', 'preguntar', 'ocultar'];
  let alCobrar = (() => { try { const v = localStorage.getItem(CLAVE_AL_COBRAR); return AL_COBRAR.includes(v) ? v : 'mostrar'; } catch (e) { return 'mostrar'; } })();
  function fijarAlCobrar(v) {
    if (!AL_COBRAR.includes(v)) return;
    alCobrar = v;
    try { localStorage.setItem(CLAVE_AL_COBRAR, v); } catch (e) { /* sin localStorage: vale mientras la página siga abierta */ }
    ['cajaAlCobrar', 'configAlCobrar'].forEach(id => { const s = document.getElementById(id); if (s) s.value = v; });
  }
  function datosNegocio() { return window.kmNegocio ? window.kmNegocio.datos() : { telefono: '', direccion: '', mensaje_pie: '' }; }
  // debajo del nombre: teléfono y dirección, solo si existen (texto escapado)
  function contactoNegocioHTML() {
    const d = datosNegocio();
    const partes = [];
    if ((d.telefono || '').trim()) partes.push(`<div>Tel.: ${esc(d.telefono.trim())}</div>`);
    if ((d.direccion || '').trim()) partes.push(`<div>${esc(d.direccion.trim())}</div>`);
    return partes.length ? `<div class="nota-contacto">${partes.join('')}</div>` : '';
  }
  function precioValido(p) { return typeof p === 'number' && isFinite(p) && p > 0; }
  function hoyISO() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  // fecha local (AAAA-MM-DD) de un instante con hora (updated_at, en UTC). Cortar el texto daría
  // la fecha UTC: desde las 20:00 de Bolivia, el día siguiente. Una fecha pura se deja tal cual.
  function fechaLocalDe(v) {
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s), p = n => String(n).padStart(2, '0');
    return isNaN(d) ? s.slice(0, 10) : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function fechaLarga(iso, hora) {
    if (!iso) return '—';
    const [y, m, d] = iso.split('-');
    let h = '';
    if (hora) {
      const [hh, mm] = hora.split(':').map(Number);
      h = ` ${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'a. m.' : 'p. m.'}`;
    }
    return `${d}/${m}/${y}${h}`;
  }
  function api() {
    if (!window.kmApp) throw new Error('La app todavía no terminó de cargar. Recarga la página.');
    return window.kmApp;
  }

  // ---------------- estructura de la pantalla ----------------
  vista.innerHTML = `
    <div class="view-toolbar caja-toolbar">
      <h2 class="caja-titulo">💳 Caja</h2>
      <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnPrecios">🔍 Consultar precios</button>
      <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnElegir">✅ Elegir productos</button>
      <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnCierre">📊 Cierre del día</button>
      <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnHistorial">🧾 Historial</button>
      <!-- tamaño de toda la interfaz: "Aa" abre el panel flotante de js/tamano.js (que no se escala) -->
      <button type="button" class="btn btn-ghost caja-btn-tactil caja-tamano-aa" id="cajaTamanoAa" data-tamano-abrir aria-expanded="false" aria-controls="tamanoPanel" title="Tamaño de la interfaz">Aa</button>
    </div>
    <div class="caja-layout">
      <div class="caja-col-productos">
        <!-- cola siempre a la vista (js/cola.js): arriba de los productos, sin mover el panel del pedido -->
        <section class="cola" id="cajaCola" aria-label="Pedidos en cola"></section>
        <nav class="caja-cats" id="cajaCats" aria-label="Ir a una categoría"></nav>
        <div class="caja-productos" id="cajaProductos" aria-live="polite"></div>
      </div>
      <aside class="caja-pedido" id="cajaPedido" aria-label="Pedido en curso">
        <div class="caja-pedido-cabecera">
          <h3>Pedido en curso</h3>
          <button type="button" class="btn btn-ghost btn-sm" id="cajaBtnVaciar">Vaciar</button>
          <button type="button" class="btn btn-ghost btn-sm caja-cerrar-panel" id="cajaBtnCerrarPanel" aria-label="Cerrar el pedido">▾ Cerrar</button>
        </div>
        <div class="caja-items" id="cajaItems"></div>
        <label class="caja-label" for="cajaCliente">Cliente (opcional)</label>
        <input type="text" id="cajaCliente" class="input-mayusculas caja-input" list="cajaListaClientes" placeholder="Escribe el nombre o déjalo vacío" autocomplete="off">
        <datalist id="cajaListaClientes"></datalist>
        <button type="button" class="caja-link" id="cajaBtnNuevoCliente">+ Nuevo cliente</button>
        <span class="caja-label">Forma de pago</span>
        <div class="caja-pagos" role="radiogroup" aria-label="Forma de pago">
          ${Object.keys(FORMAS_PAGO).map(k => `<button type="button" class="caja-pago" role="radio" data-pago="${k}">${FORMAS_PAGO[k].etiqueta}</button>`).join('')}
        </div>
        <!-- acceso rápido: qué hacer con la nota al cobrar (preferencia de este dispositivo) -->
        <label class="caja-al-cobrar" for="cajaAlCobrar" title="Qué hacer con la nota al cobrar (en este dispositivo)"><span>🧾 Al cobrar:</span>
          <select id="cajaAlCobrar"><option value="mostrar">Mostrar la nota</option><option value="preguntar">Preguntar</option><option value="ocultar">No mostrar</option></select></label>
        <div class="caja-efectivo" id="cajaEfectivo">
          <label class="caja-label" for="cajaRecibido">Recibido (opcional)</label>
          <input type="number" id="cajaRecibido" class="caja-input" inputmode="decimal" min="0" step="any" placeholder="¿Con cuánto paga?" autocomplete="off">
          <div class="caja-billetes" aria-label="Montos rápidos">
            ${BILLETES.map(b => `<button type="button" class="caja-billete" data-billete="${b}">${b}</button>`).join('')}
          </div>
        </div>
        <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaBtnComanda">🍳 Imprimir comanda</button>
        <!-- pie fijo del panel: vuelto, total y Cobrar siempre a la vista -->
        <div class="caja-pie">
          <div class="caja-vuelto" id="cajaVuelto" aria-live="polite"></div>
          <div class="caja-total"><span>Total</span><strong id="cajaTotal">Bs 0</strong></div>
          <button type="button" class="btn btn-primary caja-cobrar" id="cajaBtnCobrar">Cobrar</button>
        </div>
      </aside>
    </div>
    <div class="caja-barra" id="cajaBarra">
      <a href="#cajaPedido" class="caja-barra-total" id="cajaBarraVer"><span id="cajaBarraCant">0 productos</span><strong id="cajaBarraTotal">Bs 0</strong><span class="caja-barra-vuelto" id="cajaBarraVuelto"></span></a>
      <button type="button" class="btn btn-primary caja-cobrar" id="cajaBarraCobrar">Cobrar</button>
      <button type="button" class="btn btn-primary caja-cobrar caja-ver-pedido" id="cajaBarraVerPedido">Ver pedido / Cobrar</button>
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
    // tocar fuera de la ventana la cierra (menos la de cliente nuevo, que tiene datos a medio escribir)
    if (id !== 'cajaModalCliente') m.addEventListener('click', e => { if (e.target === m) cerrarModal(id); });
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
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaComanda">🍳 Comanda</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaCompartir" hidden>📤 Compartir</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaNotaSinRecibo" hidden>Sin recibo</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="cajaNotaNueva">Nueva venta</button>`, true);

  crearModal('cajaModalCliente', '👤 Nuevo cliente', `
      <div id="cajaClienteForm" class="caja-form">
        <label class="caja-label" for="cajaNuevoNombre">Nombre</label>
        <input type="text" id="cajaNuevoNombre" class="caja-input input-mayusculas" autocomplete="off" placeholder="Ej: MARÍA GÓMEZ">
        <label class="caja-label" for="cajaNuevoTelefono">Teléfono (opcional)</label>
        <input type="tel" id="cajaNuevoTelefono" class="caja-input" inputmode="tel" autocomplete="off" placeholder="Ej: 70000000">
        <p class="caja-error" id="cajaNuevoError" role="alert" hidden></p>
      </div>
      <div id="cajaParecidos" class="caja-parecidos" hidden>
        <p id="cajaParecidosTexto"></p>
        <div id="cajaParecidosLista" class="caja-parecidos-lista"></div>
        <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaCrearIgual"></button>
        <button type="button" class="caja-link" id="cajaCorregirNombre">← Corregir el nombre</button>
      </div>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-caja-cerrar="cajaModalCliente">Cancelar</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" id="cajaGuardarCliente">Guardar y elegir</button>`);

  crearModal('cajaModalFormato', '🍳 Imprimir comanda', `
      <p id="cajaFormatoTexto">Elige el formato de la hoja.</p>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" data-caja-cerrar="cajaModalFormato">Cancelar</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" data-formato="a4">🖨 Hoja A4</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" data-formato="ticket">🧾 Ticket 80 mm</button>`);

  crearModal('cajaModalCierre', '📊 Cierre del día', `
      <div class="caja-cierre-filtros">
        <label class="caja-label" for="cajaCierreFecha">Fecha</label>
        <input type="date" id="cajaCierreFecha" class="caja-input">
      </div>
      <div id="cajaCierreContenido"></div>
      <div class="caja-cierre-contado">
        <label class="caja-label" for="cajaCierreContado">Efectivo contado</label>
        <input type="number" id="cajaCierreContado" class="caja-input" inputmode="decimal" min="0" step="any" placeholder="Bs que hay en la caja" autocomplete="off">
        <div id="cajaCierreDiferencia" class="caja-cierre-diferencia" aria-live="polite"></div>
      </div>
      <p class="field-note">Solo lectura: este cierre no guarda nada. Cuenta los pedidos con entrega en la fecha elegida (sin los anulados) y muestra aparte lo anulado ese día.</p>`,
    `<button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaCierreA4">🖨 Imprimir A4</button>
     <button type="button" class="btn btn-ghost caja-btn-tactil" id="cajaCierreTicket">🧾 Ticket 80 mm</button>
     <button type="button" class="btn btn-primary caja-btn-tactil" data-caja-cerrar="cajaModalCierre">Cerrar</button>`, true);
  crearModal('cajaModalHistorial', '🧾 Historial de ventas del local', `
      <div class="caja-historial-filtros" role="group" aria-label="Período">
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-hist-periodo="hoy" aria-pressed="true">Hoy</button>
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-hist-periodo="ayer" aria-pressed="false">Ayer</button>
        <button type="button" class="btn btn-ghost caja-btn-tactil" data-hist-periodo="rango" aria-pressed="false">Rango de fechas</button>
        <span class="caja-historial-rango" id="cajaHistRango" hidden>
          <label>Desde <input type="date" id="cajaHistDesde"></label>
          <label>Hasta <input type="date" id="cajaHistHasta"></label>
        </span>
      </div>
      <div class="caja-historial-totales" id="cajaHistorialTotales"></div>
      <div id="cajaHistorialLista"></div>`,
    `<button type="button" class="btn btn-primary caja-btn-tactil" data-caja-cerrar="cajaModalHistorial">Cerrar</button>`, true);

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
  function esRol(r) { return !!(window.kmRoles && window.kmRoles.rol() === r); }
  // "Elegir productos" y los productos de la Caja: solo para quien tiene la Caja (cocina no)
  function tieneCaja() { return !window.kmRoles || window.kmRoles.puede('caja'); }
  async function cargarProductos() {
    if (!window.supabaseClient || !window.SUPABASE_USER_ID || !tieneCaja()) return;
    cargando = true; errorCarga = '';
    renderProductos();
    try {
      // el cajero comparte la lectura de recetas con la carga inicial de la app (una sola petición)
      const compartida = esRol('cajero') && window.kmApp && window.kmApp.leerRecetasVenta;
      const { data, error } = compartida ? await window.kmApp.leerRecetasVenta() : await window.supabaseClient
        .from('recetas')
        .select('id,nombre,categoria,subcategoria,precio_venta,disponible_caja,deleted_at')
        .is('deleted_at', null)
        .order('nombre');
      if (error) throw error;
      // la lista se arma completa (recetas + reventa) y recién ahí se muestra
      let nuevos = (data || []).filter(f => !f.deleted_at).map(f => ({
        id: f.id,
        nombre: f.nombre || '',
        categoria: (f.categoria || '').trim() || 'Otros',
        subcategoria: (f.subcategoria || '').trim(),
        precio: f.precio_venta === null || f.precio_venta === undefined ? null : Number(f.precio_venta),
        disponible: !!f.disponible_caja,
        confirmado: !!f.disponible_caja, // último valor que la base confirmó (para revertir)
        tipo: 'receta', tabla: 'recetas', dbId: f.id,
      }));
      // reventa y extras (agua, sodas, extras, empaque): activos y no eliminados. Si falla, la
      // Caja sigue funcionando con las recetas.
      try {
        // los que no son administrador leen la vista de venta (sin costos)
        const rv = await window.supabaseClient.from(esRol('administrador') ? 'productos_reventa' : 'productos_reventa_venta')
          .select('id,nombre,categoria,precio_venta,activo,deleted_at,disponible_caja').is('deleted_at', null).order('nombre');
        if (rv.error) throw rv.error;
        nuevos = nuevos.concat((rv.data || []).filter(f => f.activo !== false).map(f => ({
          id: 'v:' + f.id, dbId: f.id, tipo: 'reventa', tabla: 'productos_reventa',
          nombre: f.nombre || '', categoria: (f.categoria || '').trim() || 'Otros', subcategoria: '',
          precio: f.precio_venta === null || f.precio_venta === undefined ? null : Number(f.precio_venta),
          disponible: !!f.disponible_caja, confirmado: !!f.disponible_caja,
        })));
      } catch (errRv) {
        console.warn('Caja: no se pudieron cargar los productos de reventa', errRv);
      }
      productos = nuevos;
    } catch (err) {
      console.error('Caja: no se pudieron cargar los productos', err);
      errorCarga = kmTextoError(err);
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

  // dentro de una categoría: grupos por subcategoría, las que no tienen van a "Otros" (al final).
  // Si ninguna receta de la categoría tiene subcategoría, no se agrega ningún título extra.
  function agruparPorSubcategoria(items) {
    const conSub = items.some(p => p.subcategoria);
    if (!conSub) return [[null, items]];
    const grupos = new Map();
    items.forEach(p => { const k = p.subcategoria || ''; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(p); });
    return Array.from(grupos.entries())
      .sort((a, b) => (a[0] === '') - (b[0] === '') || a[0].localeCompare(b[0]))
      .map(([k, l]) => [k || 'Otros', l]);
  }
  function coincide(p, q) {
    return !q || norm(p.nombre).includes(q) || norm(p.categoria).includes(q) || norm(p.subcategoria).includes(q);
  }

  // ---------------- productos (botones) ----------------
  const contProductos = document.getElementById('cajaProductos');

  // Nombres de producto: todas las tarjetas con la MISMA letra (la de la escala de la interfaz) y cada
  //  tarjeta tan ancha como su palabra más larga; lo resuelve el CSS (.caja-grid y .caja-producto), sin
  //  medir nada desde aquí, así funciona igual en Safari (iPad) y en Chrome.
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
    const cats = [];
    agruparPorCategoria(lista).forEach((items, cat) => {
      cats.push(cat);
      html += `<section class="caja-grupo" data-caja-cat="${cats.length - 1}"><h3 class="caja-grupo-titulo">${esc(cat)}</h3>`;
      agruparPorSubcategoria(items).forEach(([sub, lista]) => {
        if (sub) html += `<h4 class="caja-subgrupo-titulo">${esc(sub)}</h4>`;
        html += '<div class="caja-grid">';
        lista.forEach(p => {
          const enPedido = (() => { const n = pedido.filter(x => x.id === p.id).reduce((t, x) => t + x.cantidad, 0); return n ? { cantidad: n } : null; })();
          html += `<button type="button" class="caja-producto${enPedido ? ' en-pedido' : ''}" data-producto="${esc(p.id)}">
            <span class="caja-producto-nombre">${esc(p.nombre)}</span>
            <span class="caja-producto-precio">${money(p.precio)}</span>
            ${enPedido ? `<span class="caja-producto-cant" aria-label="En el pedido">${enPedido.cantidad}</span>` : ''}
          </button>`;
        });
        html += '</div>';
      });
      html += '</section>';
    });
    contProductos.innerHTML = html;
    // chips para saltar a una categoría (modo tablet); solo se redibujan si cambian
    const chips = cats.map((c, i) => `<button type="button" class="caja-cat" data-ir-cat="${i}">${esc(c)}</button>`).join('');
    const nav = document.getElementById('cajaCats');
    if (nav && nav.dataset.chips !== chips) { nav.innerHTML = chips; nav.dataset.chips = chips; }
  }
  document.getElementById('cajaCats').addEventListener('click', e => {
    const b = e.target.closest('[data-ir-cat]');
    if (!b) return;
    const sec = contProductos.querySelector(`[data-caja-cat="${b.dataset.irCat}"]`);
    if (sec) contProductos.scrollTo({ top: sec.offsetTop - contProductos.offsetTop, behavior: 'smooth' });
  });
  // tablet vertical: el pedido es un panel que sube desde abajo ("Ver pedido / Cobrar")
  const panelPedido = document.getElementById('cajaPedido');
  function abrirPanelPedido(abrir) { panelPedido.classList.toggle('panel-abierto', !!abrir); }
  document.getElementById('cajaBarraVerPedido').addEventListener('click', () => abrirPanelPedido(true));
  document.getElementById('cajaBtnCerrarPanel').addEventListener('click', () => abrirPanelPedido(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panelPedido.classList.contains('panel-abierto')) abrirPanelPedido(false); });
  // Clic (o toque): suma 1. Clic derecho: resta 1 (sin el menú del navegador, solo sobre los
  // botones de producto). En tablet y celular, mantener presionado ~500 ms también resta 1, y
  // ese toque largo no suma al soltar.
  const PULSACION_LARGA_MS = 500;
  let pulsacion = null;          // { id, timer, x, y } mientras se mantiene presionado un producto
  let ignorarClic = false;       // tras una pulsación larga, el clic que llega al soltar no suma
  let restoPorPulsacionEn = 0;   // para no restar dos veces si el navegador también abre el menú
  function cancelarPulsacion() {
    if (pulsacion) { clearTimeout(pulsacion.timer); pulsacion = null; }
  }
  contProductos.addEventListener('click', e => {
    const b = e.target.closest('[data-producto]');
    if (!b) return;
    if (ignorarClic) { ignorarClic = false; return; }
    const p = productos.find(x => x.id === b.dataset.producto);
    if (p) agregar(p);
  });
  contProductos.addEventListener('contextmenu', e => {
    const b = e.target.closest('[data-producto]');
    if (!b) return; // fuera de los botones de producto se conserva el menú del navegador
    e.preventDefault();
    if (pulsacion) { // el navegador táctil abrió el menú antes que nuestro temporizador: se resta acá
      cancelarPulsacion();
      restoPorPulsacionEn = Date.now();
      ignorarClic = true;
      restar(b.dataset.producto);
      return;
    }
    if (Date.now() - restoPorPulsacionEn < 1500) return; // ya restó la pulsación larga
    restar(b.dataset.producto);
  });
  contProductos.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return; // con mouse se usa el clic derecho
    const b = e.target.closest('[data-producto]');
    if (!b) return;
    cancelarPulsacion();
    ignorarClic = false; // cada toque nuevo empieza limpio (solo se ignora el clic de la misma pulsación)
    const id = b.dataset.producto;
    pulsacion = { id, x: e.clientX, y: e.clientY, timer: setTimeout(() => {
      pulsacion = null;
      restoPorPulsacionEn = Date.now();
      ignorarClic = true;
      restar(id);
    }, PULSACION_LARGA_MS) };
  });
  contProductos.addEventListener('pointermove', e => {
    if (pulsacion && Math.hypot(e.clientX - pulsacion.x, e.clientY - pulsacion.y) > 12) cancelarPulsacion(); // está desplazando
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => contProductos.addEventListener(t, cancelarPulsacion));

  // ---------------- pedido en curso ----------------
  //  Cada línea: { id, nombre, precio (base), cantidad, leche }. Con leche alternativa (cafés con una
  //  línea de leche marcada, si está configurada) es otra línea: misma receta y misma leche se suman;
  //  con distinta leche van separadas. El recargo sale de Configuración (js/negocio.js), nunca fijo.
  const lecheConf = () => { try { return api().lecheAlternativa(); } catch (e) { return { activa: false, nombre: '', recargo: 0 }; } };
  const admiteLeche = id => { if (String(id).startsWith('v:')) return false; try { return api().recetaAdmiteLeche(id); } catch (e) { return false; } };
  const claveLinea = it => it.id + (it.leche ? '|leche' : '');
  const precioLinea = it => it.precio + (it.leche ? lecheConf().recargo : 0);
  const nombreLinea = it => it.nombre + (it.leche ? ` · con leche ${lecheConf().nombre}` : '');
  function agregar(p) {
    const it = pedido.find(x => x.id === p.id && !x.leche);
    if (it) it.cantidad += 1;
    else pedido.push({ id: p.id, nombre: p.nombre, precio: p.precio, cantidad: 1, leche: false });
    renderPedido();
  }
  // resta 1 de un producto del pedido en curso (primero de la línea con leche normal); en 0 sale
  // del pedido. Si no está, no hace nada.
  function restar(id) {
    const it = pedido.find(x => x.id === id && !x.leche) || pedido.find(x => x.id === id);
    if (!it) return;
    it.cantidad -= 1;
    if (it.cantidad <= 0) pedido = pedido.filter(x => x !== it);
    renderPedido();
  }
  // pasa n unidades de una línea a la otra leche (se juntan con la línea que ya tenga esa leche)
  function moverLeche(it, n, aLeche) {
    if (it.leche === aLeche || n <= 0) return;
    const destino = pedido.find(x => x.id === it.id && !!x.leche === aLeche);
    const k = Math.min(n, it.cantidad);
    if (destino) destino.cantidad += k;
    else pedido.splice(pedido.indexOf(it) + (k === it.cantidad ? 0 : 1), 0, { ...it, cantidad: k, leche: aLeche });
    it.cantidad -= k;
    if (it.cantidad <= 0) pedido = pedido.filter(x => x !== it);
  }
  function totalPedido() { return pedido.reduce((s, it) => s + precioLinea(it) * it.cantidad, 0); }
  function cantidadPedido() { return pedido.reduce((s, it) => s + it.cantidad, 0); }

  const contItems = document.getElementById('cajaItems');
  function renderPedido() {
    if (!pedido.length) {
      contItems.innerHTML = '<p class="caja-vacio">Toca un producto para sumarlo; clic derecho (o mantenlo presionado en tablet) para restar uno.</p>';
    } else {
      const conf = lecheConf();
      contItems.innerHTML = pedido.map(it => `
        <div class="caja-item${it.leche ? ' con-leche' : ''}" data-item="${esc(claveLinea(it))}">
          <div class="caja-item-info">
            <span class="caja-item-nombre">${esc(nombreLinea(it))}</span>
            <span class="caja-item-sub">${money(precioLinea(it))} c/u · <strong>${money(precioLinea(it) * it.cantidad)}</strong></span>
          </div>
          ${conf.activa && admiteLeche(it.id) ? `<div class="caja-leche" role="group" aria-label="Leche de ${esc(it.nombre)}">
            <button type="button" class="caja-leche-btn" data-accion="leche-normal" aria-pressed="${!it.leche}">Leche normal</button>
            <button type="button" class="caja-leche-btn" data-accion="leche-alt" aria-pressed="${!!it.leche}">Leche ${esc(conf.nombre)} <span class="sin-cortar">(+${money(conf.recargo)})</span></button>
            ${it.cantidad >= 2 ? `<button type="button" class="caja-leche-una" data-accion="leche-una">Cambiar leche de 1 unidad</button>` : ''}
          </div>` : ''}
          <div class="caja-cantidad">
            <button type="button" class="caja-cant-btn" data-accion="menos" aria-label="Quitar uno de ${esc(it.nombre)}">−</button>
            <span class="caja-cant-valor" aria-live="polite">${it.cantidad}</span>
            <button type="button" class="caja-cant-btn" data-accion="mas" aria-label="Agregar uno de ${esc(it.nombre)}">+</button>
          </div>
          <button type="button" class="caja-quitar" data-accion="quitar" aria-label="Quitar ${esc(it.nombre)} del pedido" title="Quitar">🗑</button>
        </div>`).join('');
    }
    renderTotales();
    renderProductos();
  }

  // ---- vuelto en efectivo ----
  const inputRecibido = document.getElementById('cajaRecibido');
  function recibido() {
    const v = parseFloat(String(inputRecibido.value).replace(',', '.'));
    return isFinite(v) && v >= 0 && inputRecibido.value !== '' ? v : null;
  }
  // { ok, vuelto, falta } — "Recibido" es opcional: vacío no bloquea el cobro
  function estadoVuelto() {
    const total = totalPedido();
    const r = recibido();
    if (formaPago !== 'efectivo' || r === null || !pedido.length) return { ok: true, vuelto: null, falta: 0 };
    const dif = Math.round((r - total) * 100) / 100;
    return dif < 0 ? { ok: false, vuelto: null, falta: -dif } : { ok: true, vuelto: dif, falta: 0 };
  }
  function renderTotales() {
    const total = money(totalPedido());
    const cant = cantidadPedido();
    document.getElementById('cajaTotal').textContent = total;
    document.getElementById('cajaBarraTotal').textContent = total;
    document.getElementById('cajaBarraCant').textContent = cant === 1 ? '1 producto' : `${cant} productos`;
    const ev = estadoVuelto();
    const cajaVuelto = document.getElementById('cajaVuelto');
    const barraVuelto = document.getElementById('cajaBarraVuelto');
    cajaVuelto.className = 'caja-vuelto';
    barraVuelto.className = 'caja-barra-vuelto';
    if (!ev.ok) {
      cajaVuelto.innerHTML = `<span>Falta</span><strong>${money(ev.falta)}</strong><small>Lo recibido es menor al total.</small>`;
      cajaVuelto.classList.add('falta'); barraVuelto.classList.add('falta');
      barraVuelto.textContent = `Falta ${money(ev.falta)}`;
    } else if (ev.vuelto !== null) {
      cajaVuelto.innerHTML = `<span>Vuelto</span><strong>${money(ev.vuelto)}</strong>`;
      cajaVuelto.classList.add('ok');
      barraVuelto.textContent = `Vuelto ${money(ev.vuelto)}`;
    } else {
      cajaVuelto.innerHTML = '';
      barraVuelto.textContent = '';
    }
    vista.querySelectorAll('.caja-billete').forEach(b => b.classList.toggle('activo', recibido() === Number(b.dataset.billete)));
    const deshab = !pedido.length || cobrando || !ev.ok;
    document.getElementById('cajaBtnCobrar').disabled = deshab;
    document.getElementById('cajaBarraCobrar').disabled = deshab;
    document.getElementById('cajaBtnComanda').disabled = !pedido.length || cobrando;
  }
  inputRecibido.addEventListener('input', renderTotales);
  vista.querySelectorAll('.caja-billete').forEach(b => b.addEventListener('click', () => {
    inputRecibido.value = b.dataset.billete;
    renderTotales();
  }));
  contItems.addEventListener('click', e => {
    const b = e.target.closest('[data-accion]');
    if (!b || cobrando) return;
    const clave = b.closest('[data-item]').dataset.item;
    const it = pedido.find(x => claveLinea(x) === clave);
    if (!it) return;
    const ac = b.dataset.accion;
    if (ac === 'leche-normal' || ac === 'leche-alt') { moverLeche(it, it.cantidad, ac === 'leche-alt'); renderPedido(); return; }
    if (ac === 'leche-una') { moverLeche(it, 1, !it.leche); renderPedido(); return; }
    if (ac === 'mas') it.cantidad += 1;
    if (ac === 'menos') it.cantidad -= 1;
    if (ac === 'quitar' || it.cantidad <= 0) pedido = pedido.filter(x => x !== it);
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
    document.getElementById('cajaEfectivo').hidden = formaPago !== 'efectivo';
    renderTotales();
  }
  vista.querySelectorAll('.caja-pago').forEach(b => b.addEventListener('click', () => { formaPago = b.dataset.pago; renderFormaPago(); }));

  function renderClientes() {
    let nombres = [];
    try { nombres = api().nombresClientes(); } catch (e) { nombres = leerLS('costeo_clientes_v1').map(c => c && c.nombre); }
    nombres = nombres.filter(Boolean).sort((a, b) => a.localeCompare(b));
    document.getElementById('cajaListaClientes').innerHTML = nombres.map(n => `<option value="${esc(n)}">`).join('');
  }

  // ---------------- cliente rápido ----------------
  // Usa la lógica de clientes de la app (kmApp): mismo criterio de "nombre parecido" y misma
  // creación en Supabase. Los parecidos se muestran acá para elegir, sin cuadros del navegador.
  const inputCliente = document.getElementById('cajaCliente');
  const inNombre = document.getElementById('cajaNuevoNombre');
  const inTelefono = document.getElementById('cajaNuevoTelefono');
  const errNuevo = document.getElementById('cajaNuevoError');
  const btnGuardarCliente = document.getElementById('cajaGuardarCliente');
  function modoFormularioCliente() {
    document.getElementById('cajaClienteForm').hidden = false;
    document.getElementById('cajaParecidos').hidden = true;
    btnGuardarCliente.hidden = false;
    document.getElementById('cajaModalClienteTitulo').textContent = '👤 Nuevo cliente';
  }
  function abrirNuevoCliente() {
    cobrarAlElegirCliente = false;
    inNombre.value = inputCliente.value.trim();
    inTelefono.value = '';
    errNuevo.hidden = true;
    modoFormularioCliente();
    abrirModal('cajaModalCliente');
    inNombre.focus();
  }
  function elegirCliente(nombre) {
    inputCliente.value = nombre;
    renderClientes();
    cerrarModal('cajaModalCliente');
    if (cobrarAlElegirCliente) { cobrarAlElegirCliente = false; cobrar(); }
  }
  function mostrarParecidos(nombre, parecidos, conTelefono) {
    document.getElementById('cajaClienteForm').hidden = true;
    document.getElementById('cajaParecidos').hidden = false;
    btnGuardarCliente.hidden = true;
    document.getElementById('cajaModalClienteTitulo').textContent = '👤 ¿Es alguno de estos clientes?';
    document.getElementById('cajaParecidosTexto').innerHTML = `Ya hay clientes con un nombre parecido a <strong>${esc(nombre.toUpperCase())}</strong>. Toca el que corresponda:`;
    document.getElementById('cajaParecidosLista').innerHTML = parecidos.map(c => `
      <button type="button" class="caja-parecido" data-elegir-cliente="${esc(c.nombre)}">
        <span class="caja-parecido-nombre">${esc(c.nombre)}</span>
        <span class="caja-parecido-tel">${c.telefono ? '📞 ' + esc(c.telefono) : 'Sin teléfono'}</span>
      </button>`).join('');
    const crear = document.getElementById('cajaCrearIgual');
    crear.textContent = `No, crear «${nombre.toUpperCase()}» como cliente nuevo`;
    crear.onclick = () => crearYElegir(nombre, conTelefono);
    abrirModal('cajaModalCliente');
  }
  document.getElementById('cajaParecidosLista').addEventListener('click', e => {
    const b = e.target.closest('[data-elegir-cliente]');
    if (b) { elegirCliente(b.dataset.elegirCliente); aviso(`Cliente elegido: ${b.dataset.elegirCliente}`); }
  });
  document.getElementById('cajaCorregirNombre').addEventListener('click', () => {
    cobrarAlElegirCliente = false;
    modoFormularioCliente();
    inNombre.focus();
  });
  async function crearYElegir(nombre, telefono) {
    const botones = document.querySelectorAll('#cajaModalCliente button');
    botones.forEach(b => { b.disabled = true; });
    try {
      const c = await api().crearCliente(nombre, telefono);
      aviso(`Cliente creado y elegido: ${c.nombre}`);
      elegirCliente(c.nombre);
    } catch (err) {
      console.error('Caja: no se pudo crear el cliente', err);
      modoFormularioCliente();
      errNuevo.textContent = `No se pudo crear el cliente: ${kmTextoError(err)}`;
      errNuevo.hidden = false;
      cobrarAlElegirCliente = false;
    } finally {
      botones.forEach(b => { b.disabled = false; });
    }
  }
  btnGuardarCliente.addEventListener('click', () => {
    const nombre = inNombre.value.trim();
    const telefono = inTelefono.value.trim();
    errNuevo.hidden = true;
    if (!nombre) { errNuevo.textContent = 'Escribe el nombre del cliente.'; errNuevo.hidden = false; inNombre.focus(); return; }
    let exacto, parecidos;
    try { exacto = api().clienteExacto(nombre); parecidos = api().clientesParecidos(nombre); } catch (err) { errNuevo.textContent = err.message; errNuevo.hidden = false; return; }
    if (exacto) { aviso(`Ese cliente ya existía: lo elegí (${exacto.nombre})`); elegirCliente(exacto.nombre); return; }
    if (parecidos.length) { mostrarParecidos(nombre, parecidos, telefono); return; }
    crearYElegir(nombre, telefono);
  });
  [inNombre, inTelefono].forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); btnGuardarCliente.click(); } }));
  document.getElementById('cajaBtnNuevoCliente').addEventListener('click', abrirNuevoCliente);

  // ---------------- cobrar (usa el formulario de venta del local de app.js) ----------------
  function esperar(ms) { return new Promise(r => setTimeout(r, ms)); }

  async function cobrar() {
    if (cobrando || !pedido.length) return;
    const ev = estadoVuelto();
    if (!ev.ok) { aviso(`Lo recibido es menor al total: faltan ${money(ev.falta)}.`); inputRecibido.focus(); return; }
    // cliente escrito a mano y parecido a otro: se pregunta acá (no con el cuadro del navegador)
    const nombreEscrito = inputCliente.value.trim();
    if (nombreEscrito) {
      try {
        const a = api();
        if (!a.clienteExacto(nombreEscrito)) {
          const parecidos = a.clientesParecidos(nombreEscrito);
          if (parecidos.length) { cobrarAlElegirCliente = true; mostrarParecidos(nombreEscrito, parecidos, ''); return; }
        }
      } catch (err) { aviso(err.message); return; }
    }
    // turnos obligatorios (Configuración › Seguridad de caja): sin turno abierto no se cobra; se
    // ofrece abrirlo y el pedido en curso queda como está
    if (window.kmTurno) {
      cobrando = true;
      let seguir = true;
      try { seguir = await window.kmTurno.puedeCobrar(); } finally { cobrando = false; }
      if (!seguir) return;
    }
    const modalPedido = document.getElementById('modalPedido');
    const form = document.getElementById('formPedido');
    const btnAgregar = document.getElementById('btnAgregarPedidoItem');
    const tbody = document.getElementById('tbodyPedidoItems');
    if (!window.kmApp || !modalPedido || !form || !btnAgregar || !tbody) {
      aviso('No se encontró el formulario de venta. Recarga la página.');
      return;
    }
    const cliente = document.getElementById('cajaCliente').value.trim();
    const fp = FORMAS_PAGO[formaPago];
    const items = pedido.map(it => ({ ...it, nombreBase: it.nombre, nombre: nombreLinea(it), precio: precioLinea(it) }));
    const total = totalPedido();
    const idsAntes = new Set(leerLS('costeo_pedidos_v1').map(p => p.id));

    cobrando = true;
    document.body.classList.add('caja-cobrando');
    renderPedido();
    const btnCobrar = document.getElementById('cajaBtnCobrar');
    btnCobrar.textContent = 'Cobrando...';

    let ok = false;
    try {
      // si hay reventa, se refresca el catálogo del formulario (por si se activó hace un momento)
      if (items.some(it => String(it.id).startsWith('v:')) && api().recargarCatalogo) await api().recargarCatalogo();
      api().abrirVentaLocal(); // abre el formulario de venta del local (fecha y hora de ahora)
      if (modalPedido.hidden) throw new Error('No se pudo abrir el formulario de venta (¿hay recetas cargadas?).');
      tbody.querySelectorAll('.pedido-item-row').forEach(tr => tr.remove());
      for (const it of items) {
        btnAgregar.click();
        const filas = tbody.querySelectorAll('.pedido-item-row');
        const tr = filas[filas.length - 1];
        if (!tr) throw new Error('No se pudo agregar un producto al pedido.');
        const sel = tr.querySelector('.item-receta');
        const valor = String(it.id).startsWith('v:') ? it.id : 'r:' + it.id;
        sel.value = valor;
        if (sel.value !== valor) throw new Error(`"${it.nombre}" todavía no está cargado en esta pantalla. Recarga la página e intenta de nuevo.`);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const cant = tr.querySelector('.item-cantidad');
        cant.value = String(it.cantidad);
        cant.dispatchEvent(new Event('input', { bubbles: true }));
        if (it.leche) {
          const lbl = tr.querySelector('.item-leche'), chk = tr.querySelector('.item-leche-check');
          if (!chk || lbl.hidden) throw new Error('Esta receta no admite leche alternativa');
          chk.checked = true;
          chk.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      document.getElementById('pedidoClienteNombre').value = cliente;
      document.getElementById('pedidoNotas').value = `Caja · Pago: ${fp.texto}` +
        (ev.vuelto !== null ? ` · Recibido ${money(recibido())} · Vuelto ${money(ev.vuelto)}` : '');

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
      aviso(`No se cobró: ${kmTextoError(err)}`);
    } finally {
      document.body.classList.remove('caja-cobrando');
      cobrando = false;
      btnCobrar.textContent = 'Cobrar';
    }

    if (ok) {
      const nuevo = leerLS('costeo_pedidos_v1').find(p => !idsAntes.has(p.id));
      const recibidoTxt = ev.vuelto !== null ? recibido() : null;
      // si la venta requiere preparación (tiene algo que no es reventa: recetas) queda en la
      // cola ("En cola" arriba de la Caja) hasta que se entregue. Si es solo reventa (agua,
      // sodas...) se entrega en el momento: queda "Entregado" con la misma actualización que el
      // botón "Preparación" de Pedidos.
      const vaACola = items.some(it => !String(it.id).startsWith('v:'));
      if (nuevo && !vaACola) {
        try { await api().marcarPedidoEntregado(nuevo.id); }
        catch (err) { console.error('Caja: no se pudo marcar Entregado', err); aviso(`La venta se registró, pero no se pudo marcar como Entregado: ${kmTextoError(err)}`); }
      }
      // cobro: un pago por el total con registrar_pago_pedido (la base marca "pagado" sola)
      let cobrado = false;
      if (nuevo) {
        const notaPago = `Caja · ${fp.texto}` + (ev.vuelto !== null ? ` · Recibido ${money(recibido())} · Vuelto ${money(ev.vuelto)}` : '');
        try { await api().registrarPago(nuevo.id, total, fp.tipoPago, null, notaPago); cobrado = true; }
        catch (err) {
          console.error('Caja: no se pudo registrar el pago', err);
          if (window.kmEsErrorDeTurno && window.kmEsErrorDeTurno(err)) {
            // la base no cobra sin turno abierto (se cerró en otro dispositivo justo ahora)
            aviso('La venta quedó registrada SIN COBRAR: no hay un turno abierto. Abre el turno y regístrale el pago desde Pedidos.');
            if (window.kmTurno) window.kmTurno.cargar();
          } else aviso(`La venta se registró, pero no se pudo registrar el pago: ${kmTextoError(err)}`);
        }
      }
      let datos = null;
      try { datos = nuevo ? api().pedido(nuevo.id) : null; } catch (e) { datos = null; }
      ultimaNota = {
        origen: 'caja',
        pedidoId: nuevo ? nuevo.id : null,
        numeroNota: null,      // lo asigna Supabase (asignar_numero_nota); nunca se inventa acá
        estadoNumero: 'pendiente',
        fecha: new Date(),
        cliente: datos ? datos.cliente : (cliente ? cliente.toUpperCase() : ''),
        telefono: datos ? datos.telefono : '',
        entrega: null,
        items,
        total,
        formaPago: cobrado ? fp.texto : '',
        pagado: datos ? datos.pagadoMonto : (cobrado ? total : 0),
        saldo: datos ? datos.saldo : (cobrado ? 0 : total),
        recibido: recibidoTxt,
        vuelto: ev.vuelto,
        enCola: !!(nuevo && vaACola),
        modo: alCobrar, // qué hacer con la nota (mostrar / preguntar / ocultar)
        numeroPedido: (datos && datos.numeroPedido) || null,
        pagoFallido: !!nuevo && !cobrado, // el aviso de la cola no debe tapar que el pago no se registró
      };
      if (window.kmCola) window.kmCola.pintar(); // la ficha aparece ya, sin esperar el refresco
      pedido = [];
      panelPedido.classList.remove('panel-abierto');
      inputCliente.value = '';
      inputRecibido.value = '';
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
        ${contactoNegocioHTML()}
        <div class="nota-tipo">NOTA DE ENTREGA N.° ${n.numeroNota ? esc(n.numeroNota) : '…'}</div>
        <div class="nota-dato"><span>Fecha</span><b>${fechaHora(n.fecha)}</b></div>
        <div class="nota-dato"><span>Cliente</span><b>${esc(n.cliente || 'Sin nombre')}</b></div>
        ${n.telefono ? `<div class="nota-dato"><span>Teléfono</span><b>${esc(n.telefono)}</b></div>` : ''}
        ${n.entrega ? `<div class="nota-dato"><span>Entrega</span><b>${esc(n.entrega)}</b></div>` : ''}
        <table class="nota-tabla">
          <thead><tr><th class="c">Cant.</th><th>Detalle</th><th class="n">P. unit.</th><th class="n">Subtotal</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
        <div class="nota-total"><span>TOTAL</span><b>${money(n.total)}</b></div>
        ${n.formaPago ? `<div class="nota-dato"><span>Forma de pago</span><b>${esc(n.formaPago)}</b></div>` : ''}
        ${n.recibido !== null && n.recibido !== undefined ? `<div class="nota-dato"><span>Recibido</span><b>${money(n.recibido)}</b></div><div class="nota-dato"><span>Vuelto</span><b>${money(n.vuelto)}</b></div>` : ''}
        <div class="nota-dato"><span>Pagado</span><b>${money(n.pagado || 0)}</b></div>
        <div class="nota-dato"><span>Saldo</span><b>${money(n.saldo || 0)}</b></div>
        <div class="nota-dato"><span>Estado de pago</span><b>${(n.saldo || 0) > 0.004 ? ((n.pagado || 0) > 0 ? 'PAGO PARCIAL' : 'PENDIENTE DE COBRO') : 'PAGADO'}</b></div>
        <p class="nota-aviso">ESTE DOCUMENTO NO ES UNA FACTURA.<br>Es solo un comprobante de entrega.</p>
        ${(datosNegocio().mensaje_pie || '').trim() ? `<p class="nota-mensaje">${esc(datosNegocio().mensaje_pie.trim())}</p>` : ''}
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
    // "No mostrar": la venta se registra y numera igual, pero en lugar de la nota sale un aviso
    const sinNota = nota.origen === 'caja' && nota.modo === 'ocultar' && !nota.vista;
    nota.estadoNumero = 'pendiente';
    if (!sinNota) mostrarNota();
    try {
      nota.numeroNota = await pedirNumeroNota(nota.pedidoId);
      nota.estadoNumero = 'ok';
      // la ficha de la cola usa el mismo N.° que la nota
      try { api().fijarNumeroNota(nota.pedidoId, nota.numeroNota); } catch (e) { /* sin app: no pasa nada */ }
      if (window.kmCola) window.kmCola.pintar();
      if (nota.enCola && nota.origen === 'caja' && !sinNota) {
        nota.enCola = false;
        aviso(`Ticket N.° ${nota.numeroNota} en cola` + (nota.pagoFallido ? '. Ojo: no se pudo registrar el pago, queda pendiente de cobro.' : ''));
      }
    } catch (err) {
      console.error('Caja: no se pudo numerar la nota', err);
      nota.estadoNumero = 'error';
      if (!sinNota) aviso('No se pudo numerar la nota');
    }
    if (sinNota) { avisoVenta(nota); return; }
    if (nota === ultimaNota) mostrarNota();
  }

  // ---- aviso grande después de cobrar sin mostrar la nota ("N.° 5 · Daniela") ----
  const avisoVentaEl = document.createElement('div');
  avisoVentaEl.className = 'caja-aviso-venta';
  avisoVentaEl.id = 'cajaAvisoVenta';
  avisoVentaEl.hidden = true;
  avisoVentaEl.setAttribute('role', 'status');
  avisoVentaEl.setAttribute('aria-live', 'assertive');
  document.body.appendChild(avisoVentaEl);
  let avisoVentaTimer = null;
  function ocultarAvisoVenta() { clearTimeout(avisoVentaTimer); avisoVentaEl.hidden = true; }
  function avisoVenta(nota) {
    // si el pago no se registró, el aviso de error (ya mostrado al cobrar) tiene prioridad
    if (nota.pagoFallido) return;
    const numero = nota.numeroNota ? `N.° ${nota.numeroNota}` : (nota.numeroPedido ? `#${nota.numeroPedido}` : '');
    const nombre = String(nota.cliente || '').trim();
    avisoVentaEl.innerHTML = `
      <button type="button" class="caja-aviso-venta-cuerpo" data-aviso-ver-nota aria-label="Ver la nota ${esc(numero)}">
        <span class="caja-aviso-venta-num">${esc(numero || 'Venta registrada')}</span>
        ${nombre ? `<span class="caja-aviso-venta-nombre">${esc(nombre)}</span>` : ''}
        <span class="caja-aviso-venta-sub">✓ Venta registrada</span>
      </button>
      <button type="button" class="btn btn-ghost caja-btn-tactil" data-aviso-ver-nota>🧾 Ver nota</button>`;
    avisoVentaEl.hidden = false;
    clearTimeout(avisoVentaTimer);
    avisoVentaTimer = setTimeout(ocultarAvisoVenta, 5000);
  }
  avisoVentaEl.addEventListener('click', e => {
    if (!e.target.closest('[data-aviso-ver-nota]')) return;
    ocultarAvisoVenta();
    if (ultimaNota) { ultimaNota.vista = true; mostrarNota(); }
  });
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
    ['cajaNotaA4', 'cajaNotaTicket', 'cajaNotaPDF', 'cajaNotaCompartir'].forEach(id => { document.getElementById(id).disabled = n.estadoNumero !== 'ok'; });
    // Compartir solo si el navegador puede (Web Share API); "Sin recibo" solo con "Preguntar"
    document.getElementById('cajaNotaCompartir').hidden = typeof navigator.share !== 'function';
    document.getElementById('cajaNotaSinRecibo').hidden = !(n.origen === 'caja' && n.modo === 'preguntar');
    const reintentar = document.getElementById('cajaNotaReintentar');
    if (reintentar) reintentar.addEventListener('click', emitirNota);
    document.getElementById('cajaNotaNueva').textContent = n.origen === 'pedido' ? 'Cerrar' : 'Nueva venta';
    abrirModal('cajaModalNota');
  }

  // nota de entrega de un pedido normal (botón 🧾 de la tabla de Pedidos): mismo diseño y mismo
  // correlativo (asignar_numero_nota); si el pedido ya tiene número, Supabase devuelve el mismo
  function datosNotaPedido(d) {
    return {
      origen: 'pedido',
      pedidoId: d.id,
      numeroNota: null,
      estadoNumero: 'pendiente',
      fecha: new Date(),
      cliente: d.cliente,
      telefono: d.telefono,
      entrega: fechaLarga(d.fechaEntrega, d.horaEntrega),
      items: d.items,
      total: d.total,
      formaPago: d.formasPago || '',
      pagado: d.pagadoMonto,
      saldo: d.saldo,
      recibido: null,
      vuelto: null,
    };
  }
  function pedidoParaNota(id) {
    let d;
    try { d = api().pedido(id); } catch (err) { aviso(err.message); return null; }
    if (!d) { aviso('No se encontró el pedido.'); return null; }
    if (d.cancelado) { aviso('Este pedido está anulado: no se emite nota de entrega.'); return null; }
    return d;
  }
  function abrirNotaPedido(id) {
    const d = pedidoParaNota(id);
    if (!d) return;
    ultimaNota = datosNotaPedido(d);
    emitirNota();
  }
  // la cola (js/cola.js) reimprime la nota de una venta con el mismo diseño y número
  window.kmCaja = {
    reimprimirNota: abrirNotaPedido,
    imprimirHoja: (titulo, cuerpo, formato) => imprimirHoja(titulo, cuerpo, formato),
    nombreNegocio: () => nombreNegocio(),
    recargarProductos: () => cargarProductos(),                   // botón "Actualizar"
    itemsEnCurso: () => pedido.reduce((s, it) => s + (it.cantidad || 0), 0), // "Recargar app" pregunta si hay
  };

  // estilos de la nota impresa: A4 (hoja completa) o ticketera de 80 mm (rollo continuo)
  const CSS_NOTA_BASE = `
    *{box-sizing:border-box} body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#000;background:#fff}
    .nota-negocio{font-weight:700;text-align:center}
    .nota-tipo{text-align:center;font-weight:700;letter-spacing:.08em;border-top:1px solid #000;border-bottom:1px solid #000;margin:6px 0 10px;padding:4px 0}
    .nota-dato{display:flex;justify-content:space-between;gap:10px;margin:2px 0}
    .nota-tabla{width:100%;border-collapse:collapse;margin:10px 0}
    .nota-tabla th{text-align:left;border-bottom:1px solid #000;padding:3px 2px}
    .nota-tabla td{padding:3px 2px;vertical-align:top;border-bottom:1px dotted #999}
    .nota-tabla .n{text-align:right;white-space:nowrap} .nota-tabla .c{text-align:center;width:1%;white-space:nowrap;overflow-wrap:normal}
    .nota-total{display:flex;justify-content:space-between;font-weight:700;border-top:2px solid #000;padding-top:6px;margin:6px 0}
    .nota-aviso{text-align:center;font-weight:700;border:1px dashed #000;padding:6px;margin-top:12px}
    .nota{overflow-wrap:anywhere;word-break:break-word}
    .nota-contacto{text-align:center;font-size:.85em;line-height:1.3;margin-top:2px}
    .nota-mensaje{text-align:center;margin:8px 0 0;white-space:pre-wrap}
    .nota-dato b{text-align:right;min-width:0}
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

  // escribe un documento en una ventana ya abierta y lanza la impresión. En ticket, el largo de
  // la hoja se ajusta al contenido (Chrome no acepta 'auto' como alto de página).
  // Arriba va una barra (no se imprime) con "Volver a la app", que cierra la pestaña: en el iPad la
  // impresión se abre en otra pestaña a pantalla completa y sin ella no habría cómo volver.
  const BARRA_VOLVER = `<div class="km-barra-volver"><button type="button" onclick="window.close()">✕ Cerrar y volver a la app</button><button type="button" onclick="window.print()">🖨 Imprimir</button></div>`;
  const CSS_BARRA_VOLVER = `
    .km-barra-volver{position:fixed;top:0;left:0;right:0;display:flex;gap:8px;justify-content:center;padding:8px;background:#f3f3f3;border-bottom:1px solid #ccc;z-index:10}
    .km-barra-volver button{font:16px -apple-system,"Segoe UI",Roboto,sans-serif;min-height:44px;padding:8px 14px;border-radius:10px;border:1px solid #888;background:#fff;color:#000;cursor:pointer}
    @media screen{body{padding-top:68px}}
    @media print{.km-barra-volver{display:none}}`;
  function imprimirEnVentana(ventana, titulo, cuerpo, css, formato) {
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(titulo)}</title><style>${css}${CSS_BARRA_VOLVER}</style></head><body data-formato="${formato}">${cuerpo}${BARRA_VOLVER}</body></html>`;
    ventana.document.open();
    ventana.document.write(html);
    ventana.document.close();
    setTimeout(() => {
      try {
        if (formato === 'ticket') {
          const doc = ventana.document.body.firstElementChild;
          const altoMm = Math.ceil(doc.getBoundingClientRect().height * 25.4 / 96) + 10;
          const st = ventana.document.createElement('style');
          st.textContent = '@page{size:80mm ' + altoMm + 'mm;margin:3mm}';
          ventana.document.head.appendChild(st);
        }
        ventana.focus();
        ventana.print();
      } catch (e) {
        console.warn('Caja: no se pudo imprimir', e);
        aviso(MENSAJE_SIN_IMPRESION);
      }
    }, 300);
  }
  const MENSAJE_SIN_IMPRESION = 'No se pudo abrir la impresión. Puedes guardar el PDF o compartirla.';
  function abrirVentana() {
    let v = null;
    try { v = window.open('', '_blank'); } catch (e) { v = null; }
    if (!v) aviso(MENSAJE_SIN_IMPRESION);
    return v;
  }

  async function abrirImpresion(formato) {
    const nota = ultimaNota;
    if (!nota || nota.estadoNumero !== 'ok') return;
    // la ventana se abre ya (dentro del toque) para que el navegador no la bloquee; se llena
    // recién cuando Supabase confirma el número de la nota
    const ventana = abrirVentana(); // si no se abre, avisa; la venta y la nota siguen aquí
    if (!ventana) return;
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
    imprimirEnVentana(ventana, `Nota de entrega N.° ${nota.numeroNota}`, notaHTML(nota), css, formato);
  }
  document.getElementById('cajaNotaA4').addEventListener('click', () => abrirImpresion('a4'));
  document.getElementById('cajaNotaTicket').addEventListener('click', () => abrirImpresion('ticket'));
  document.getElementById('cajaNotaPDF').addEventListener('click', () => {
    if (!ultimaNota || ultimaNota.estadoNumero !== 'ok') return;
    aviso('En la ventana de impresión elige “Guardar como PDF” como impresora.');
    abrirImpresion('a4');
  });
  document.getElementById('cajaNotaNueva').addEventListener('click', () => cerrarModal('cajaModalNota'));
  // la nota también se cierra con Escape (además de ✕, el botón del pie y tocar fuera)
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.getElementById('cajaModalNota').hidden) cerrarModal('cajaModalNota'); });
  document.getElementById('cajaNotaSinRecibo').addEventListener('click', () => cerrarModal('cajaModalNota'));
  document.getElementById('cajaNotaCompartir').addEventListener('click', compartirNota);
  // "Al cobrar": acceso rápido en la Caja y en Configuración (los dos muestran el estado actual)
  ['cajaAlCobrar', 'configAlCobrar'].forEach(id => {
    const s = document.getElementById(id);
    if (!s) return;
    s.value = alCobrar;
    s.addEventListener('change', () => fijarAlCobrar(s.value));
  });

  // ---- Compartir la nota (Web Share API: una imagen PNG de la nota; nada va a ningún servidor) ----
  function lineasNota(n) {
    const d = datosNegocio();
    const L = [];
    L.push({ t: nombreNegocio(), e: 'titulo' });
    if ((d.telefono || '').trim()) L.push({ t: 'Tel.: ' + d.telefono.trim(), e: 'centro' });
    if ((d.direccion || '').trim()) L.push({ t: d.direccion.trim(), e: 'centro' });
    L.push({ e: 'raya' }, { t: `NOTA DE ENTREGA N.° ${n.numeroNota}`, e: 'fuerte-centro' }, { e: 'raya' });
    L.push({ t: 'Fecha', d: fechaHora(n.fecha) }, { t: 'Cliente', d: n.cliente || 'Sin nombre' });
    if (n.telefono) L.push({ t: 'Teléfono', d: n.telefono });
    if (n.entrega) L.push({ t: 'Entrega', d: n.entrega });
    L.push({ e: 'raya' });
    n.items.forEach(it => L.push({ t: `${it.cantidad} × ${it.nombre}`, d: money(it.precio * it.cantidad) }));
    L.push({ e: 'raya' }, { t: 'TOTAL', d: money(n.total), e: 'fuerte' });
    if (n.formaPago) L.push({ t: 'Forma de pago', d: n.formaPago });
    L.push({ t: 'Pagado', d: money(n.pagado || 0) }, { t: 'Saldo', d: money(n.saldo || 0) });
    L.push({ t: 'Estado de pago', d: (n.saldo || 0) > 0.004 ? ((n.pagado || 0) > 0 ? 'PAGO PARCIAL' : 'PENDIENTE DE COBRO') : 'PAGADO' });
    L.push({ e: 'raya' }, { t: 'ESTE DOCUMENTO NO ES UNA FACTURA.', e: 'fuerte-centro' }, { t: 'Es solo un comprobante de entrega.', e: 'centro' });
    if ((d.mensaje_pie || '').trim()) L.push({ t: d.mensaje_pie.trim(), e: 'centro' });
    return L;
  }
  function imagenNota(n) {
    const ANCHO = 600, M = 28, util = ANCHO - 2 * M;
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const fuente = e => (e === 'titulo' ? 'bold 28px sans-serif' : /fuerte/.test(e || '') ? 'bold 20px sans-serif' : '18px sans-serif');
    const cortar = (texto, ancho, f) => {
      ctx.font = f;
      const palabras = String(texto).split(/\s+/); const lineas = []; let l = '';
      palabras.forEach(p => { const prueba = l ? l + ' ' + p : p; if (ctx.measureText(prueba).width > ancho && l) { lineas.push(l); l = p; } else l = prueba; });
      if (l) lineas.push(l);
      return lineas.length ? lineas : [''];
    };
    const filas = [];
    lineasNota(n).forEach(x => {
      if (x.e === 'raya') { filas.push({ raya: true, alto: 16 }); return; }
      const f = fuente(x.e);
      const alto = x.e === 'titulo' ? 36 : 26;
      if (x.d !== undefined) {
        ctx.font = f;
        const anchoDer = Math.min(ctx.measureText(String(x.d)).width, util * 0.5);
        cortar(x.t, util - anchoDer - 12, f).forEach((t, i) => filas.push({ t, d: i === 0 ? String(x.d) : '', f, alto }));
      } else cortar(x.t, util, f).forEach(t => filas.push({ t, centro: true, f, alto }));
    });
    c.width = ANCHO;
    c.height = M * 2 + filas.reduce((s, x) => s + x.alto, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.textBaseline = 'middle';
    let y = M;
    filas.forEach(x => {
      if (x.raya) { ctx.beginPath(); ctx.moveTo(M, y + 8); ctx.lineTo(ANCHO - M, y + 8); ctx.stroke(); y += x.alto; return; }
      ctx.font = x.f;
      if (x.centro) { ctx.textAlign = 'center'; ctx.fillText(x.t, ANCHO / 2, y + x.alto / 2); }
      else {
        ctx.textAlign = 'left'; ctx.fillText(x.t, M, y + x.alto / 2);
        if (x.d) { ctx.textAlign = 'right'; ctx.fillText(x.d, ANCHO - M, y + x.alto / 2); }
      }
      y += x.alto;
    });
    return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('no se pudo armar la imagen de la nota'))), 'image/png'));
  }
  async function compartirNota() {
    const n = ultimaNota;
    if (!n || n.estadoNumero !== 'ok' || typeof navigator.share !== 'function') return;
    const titulo = `Nota de entrega N.° ${n.numeroNota}`;
    try {
      const archivo = new File([await imagenNota(n)], `nota-${n.numeroNota}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [archivo] })) await navigator.share({ files: [archivo], title: titulo });
      else await navigator.share({ title: titulo, text: lineasNota(n).filter(x => x.t).map(x => x.d !== undefined ? `${x.t}: ${x.d}` : x.t).join('\n') });
    } catch (err) {
      if (err && err.name === 'AbortError') return; // la persona cerró el menú de compartir
      console.warn('Caja: no se pudo compartir la nota', err);
      aviso(`No se pudo compartir la nota: ${(err && err.message) || err}`);
    }
  }
  document.getElementById('cajaNotaComanda').addEventListener('click', () => {
    if (!ultimaNota || !ultimaNota.pedidoId) return;
    let d = null;
    try { d = api().pedido(ultimaNota.pedidoId); } catch (e) { d = null; }
    if (d) pedirFormatoComanda(datosComandaDePedido(d));
  });

  // ---------------- comanda para cocina ----------------
  // hoja corta para leer de lejos: número, cliente, entrega, platos con cantidad y notas
  function notasParaCocina(notas) {
    // la nota automática de la Caja ("Caja · Pago: ...") no le sirve a la cocina
    return (notas || '').split('\n').filter(l => !/^Caja · Pago:/.test(l.trim())).join('\n').trim();
  }
  function datosComandaDePedido(d) {
    return {
      // el mismo número que la ficha de la cola: el de la nota (numero_nota) y, si la venta
      // todavía no tiene nota, el de pedido
      numero: d.numeroNota ? 'N.° ' + d.numeroNota : (d.numeroPedido ? '#' + d.numeroPedido : ''),
      cliente: d.cliente || (d.esMostrador ? 'Venta del local' : ''),
      entrega: fechaLarga(d.fechaEntrega, d.horaEntrega),
      items: d.items.map(it => ({ nombre: it.nombre, cantidad: it.cantidad, tipo: it.tipo, contenido: it.contenido || [] })),
      notas: notasParaCocina(d.notas),
    };
  }
  function datosComandaEnCurso() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return {
      numero: '',
      cliente: inputCliente.value.trim().toUpperCase() || 'Venta del local',
      entrega: `Ahora (${p(d.getHours())}:${p(d.getMinutes())})`,
      items: pedido.map(it => ({ nombre: nombreLinea(it), cantidad: it.cantidad, tipo: String(it.id).startsWith('v:') ? 'reventa' : 'receta', contenido: [] })),
      notas: '',
      enCurso: true,
    };
  }
  const cantidadComanda = n => Number(n || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 });
  function comandaHTML(c) {
    return `
      <div class="comanda">
        <div class="cm-local">${esc(nombreNegocio())}</div>
        <div class="cm-cab"><span class="cm-tit">COMANDA</span><span class="cm-num">${c.numero ? esc(c.numero) : 'SIN COBRAR'}</span></div>
        <div class="cm-dato"><span>Cliente</span><b>${esc(c.cliente || '—')}</b></div>
        <div class="cm-dato"><span>Entrega</span><b>${esc(c.entrega || '—')}</b></div>
        <ul class="cm-platos">${c.items.map(it => `<li><b>${it.cantidad} ×</b> ${esc(it.nombre)}${it.tipo === 'reventa' ? ' <span class="cm-reventa">(Reventa)</span>' : ''}${it.tipo === 'paquete' && it.contenido && it.contenido.length ? `<ul class="cm-paquete">${it.contenido.map(c2 => `<li>${cantidadComanda(c2.cantidad * it.cantidad)} × ${esc(c2.nombre)}${c2.tipo === 'reventa' ? ' (Reventa)' : ''}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ul>
        ${c.notas ? `<div class="cm-notas"><b>NOTAS:</b> ${esc(c.notas)}</div>` : ''}
        <div class="cm-pie">Impreso ${fechaHora(new Date())}</div>
      </div>`;
  }
  const CSS_COMANDA_BASE = `
    *{box-sizing:border-box} body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#000;background:#fff}
    .cm-cab{display:flex;justify-content:space-between;align-items:baseline;border-bottom:3px solid #000;padding-bottom:4px;margin-bottom:8px;font-weight:800}
    .cm-dato{display:flex;justify-content:space-between;gap:10px;margin:3px 0}
    .cm-platos{list-style:none;margin:10px 0;padding:8px 0;border-top:2px solid #000;border-bottom:2px solid #000}
    .cm-platos li{margin:4px 0;line-height:1.2;break-inside:avoid}
    .cm-paquete{list-style:none;margin:2px 0 4px 1em;padding:0;font-size:.8em} .cm-reventa{font-size:.7em}
    .cm-notas{border:2px dashed #000;padding:6px;margin-top:8px;white-space:pre-wrap}
    .cm-pie{margin-top:8px;font-size:.75em;text-align:right}
    .comanda{overflow-wrap:anywhere;word-break:break-word}
    .cm-local{text-align:center;font-weight:700;font-size:.85em;margin-bottom:4px}
    .cm-cab{gap:8px;flex-wrap:wrap}
    .cm-dato b{text-align:right;min-width:0}`;
  const CSS_COMANDA_A4 = `@page{size:A4;margin:15mm}
    .comanda{max-width:180mm;margin:0 auto;font-size:18pt}
    .cm-cab{font-size:30pt}.cm-platos{font-size:28pt}`;
  const CSS_COMANDA_TICKET = `@page{size:80mm 200mm;margin:3mm}
    html,body{width:74mm}
    .comanda{width:72mm;margin:0 auto;font-size:11pt}
    .cm-cab{font-size:17pt}.cm-platos{font-size:16pt}`;
  let comandaPendiente = null;
  function pedirFormatoComanda(c) {
    if (!c.items.length) { aviso('No hay platos para la comanda.'); return; }
    comandaPendiente = c;
    document.getElementById('cajaFormatoTexto').textContent = `Comanda ${c.numero || '(venta sin cobrar)'} · ${c.items.reduce((s, i) => s + i.cantidad, 0)} platos. Elige el formato de la hoja.`;
    abrirModal('cajaModalFormato');
  }
  document.querySelectorAll('#cajaModalFormato [data-formato]').forEach(b => b.addEventListener('click', () => {
    const c = comandaPendiente;
    cerrarModal('cajaModalFormato');
    if (!c) return;
    const v = abrirVentana();
    if (!v) return;
    const f = b.dataset.formato;
    imprimirEnVentana(v, `Comanda ${c.numero}`.trim(), comandaHTML(c), CSS_COMANDA_BASE + (f === 'ticket' ? CSS_COMANDA_TICKET : CSS_COMANDA_A4), f);
  }));
  document.getElementById('cajaBtnComanda').addEventListener('click', () => { if (pedido.length) pedirFormatoComanda(datosComandaEnCurso()); });

  // botones 🍳 y 🧾 de cada fila de Pedidos (la tabla la dibuja app.js)
  const tbodyPedidos = document.getElementById('tbodyPedidos');
  if (tbodyPedidos) tbodyPedidos.addEventListener('click', e => {
    const bc = e.target.closest('[data-comanda-pedido]');
    if (bc) {
      let d = null;
      try { d = api().pedido(bc.dataset.comandaPedido); } catch (err) { aviso(err.message); return; }
      if (d) pedirFormatoComanda(datosComandaDePedido(d));
      return;
    }
    const bn = e.target.closest('[data-nota-pedido]');
    if (bn) abrirNotaPedido(bn.dataset.notaPedido);
  });

  // ---------------- cierre del día (solo lectura) ----------------
  const inputCierreFecha = document.getElementById('cajaCierreFecha');
  const inputContado = document.getElementById('cajaCierreContado');
  let cierreActual = null;
  // Vendido, productos y pendientes: pedidos con entrega en la fecha. Cobrado: pagos registrados
  // en la fecha (por fecha de pago y por forma), sean de pedidos de ese día o de otro (ej. un
  // adelanto de un evento). Si no se pudieron leer los pagos, se usa "pagado" + tipo_pago.
  function calcularCierre(fecha) {
    const a = api();
    const todos = a.pedidosDeFecha(fecha);
    const activos = todos.filter(p => !p.cancelado);
    const pendientes = activos.filter(p => p.saldo > 0.004).map(p => ({ ...p, total: p.saldo }));
    const suma = l => l.reduce((s, p) => s + p.total, 0);
    const porPago = { efectivo: 0, deposito: 0, sin: 0 };
    let cobradoCaja = 0, cobradoPedidos = 0;
    const desdePagos = a.pagosLeidos();
    if (desdePagos) {
      a.pagosDeFecha(fecha).filter(pg => !pg.cancelado).forEach(pg => {
        porPago[pg.forma === 'deposito' ? 'deposito' : 'efectivo'] += pg.monto;
        if (pg.esMostrador) cobradoCaja += pg.monto; else cobradoPedidos += pg.monto;
      });
    } else {
      activos.filter(p => p.pagado).forEach(p => {
        porPago[p.tipoPago === 'efectivo' ? 'efectivo' : p.tipoPago === 'deposito' ? 'deposito' : 'sin'] += p.total;
        if (p.esMostrador) cobradoCaja += p.total; else cobradoPedidos += p.total;
      });
    }
    const origen = (l, caja) => l.filter(p => p.esMostrador === caja);
    const productos = new Map();
    activos.forEach(p => p.items.forEach(it => {
      const x = productos.get(it.nombre) || { nombre: it.nombre, cantidad: 0, total: 0 };
      x.cantidad += it.cantidad; x.total += it.subtotal;
      productos.set(it.nombre, x);
    }));
    return {
      fecha,
      ventas: activos.length,
      cancelados: todos.length - activos.length,
      totalVendido: suma(activos),
      totalCobrado: porPago.efectivo + porPago.deposito + porPago.sin,
      porPago,
      desdePagos,
      origen: {
        caja: { n: origen(activos, true).length, vendido: suma(origen(activos, true)), cobrado: cobradoCaja },
        pedidos: { n: origen(activos, false).length, vendido: suma(origen(activos, false)), cobrado: cobradoPedidos },
      },
      productos: Array.from(productos.values()).sort((a, b) => b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre)),
      pendientes,
      totalPendiente: suma(pendientes),
    };
  }
  function diferenciaCierre(c) {
    const v = parseFloat(String(inputContado.value).replace(',', '.'));
    if (inputContado.value === '' || !isFinite(v)) return null;
    const dif = Math.round((v - c.porPago.efectivo) * 100) / 100;
    return { contado: v, dif };
  }
  function textoDiferencia(d) {
    if (!d) return '';
    if (d.dif === 0) return 'Cuadra: el efectivo contado es igual al esperado.';
    return d.dif > 0 ? `Sobran ${money(d.dif)}` : `Faltan ${money(-d.dif)}`;
  }
  function anuladasHTML(an) {
    if (!an) return '<p class="ci-nada">Cargando…</p>';
    const filas = [
      ...an.pedidos.map(p => ({ que: `Pedido ${p.numeroPedido ? '#' + p.numeroPedido : ''} · ${p.cliente || (p.esMostrador ? 'Venta del local' : '—')}`, monto: p.monto, motivo: p.motivo, quien: p.quien })),
      ...an.pagos.map(pg => ({ que: `Pago ${pg.forma === 'deposito' ? 'QR' : 'en efectivo'} · Pedido ${pg.numeroPedido ? '#' + pg.numeroPedido : ''} · ${pg.cliente || (pg.esMostrador ? 'Venta del local' : '—')}`, monto: pg.monto, motivo: pg.motivo, quien: pg.quien })),
    ];
    if (!filas.length) return '<p class="ci-nada">Nada anulado.</p>';
    return `<table class="ci-tabla ci-anuladas"><tbody>${filas.map(x => `<tr><td>${esc(x.que)}<br><span class="ci-det">Motivo: ${esc(x.motivo || '—')}${x.quien ? ' · Anuló: ' + esc(x.quien) : ''}</span></td><td class="n">${money(x.monto)}</td></tr>`).join('')}</tbody></table>`;
  }
  function cierreHTML(c, d) {
    const fila = (a, b, clase) => `<div class="ci-fila ${clase || ''}"><span>${a}</span><b>${b}</b></div>`;
    return `
      <div class="cierre">
        <div class="ci-cab">${esc(nombreNegocio())}<br><span>CIERRE DEL DÍA · ${fechaLarga(c.fecha)}</span></div>
        <div class="ci-sec">
          ${fila('Ventas', c.ventas)}
          ${fila('Total vendido', money(c.totalVendido))}
          ${fila('Total cobrado', money(c.totalCobrado), 'fuerte')}
          ${fila('Pendiente de cobro', money(c.totalPendiente))}
          ${c.cancelados ? fila('Anulados (no se cuentan)', c.cancelados) : ''}
        </div>
        <h4>Cobrado en el día (por fecha de pago)</h4>
        ${c.desdePagos ? '' : '<p class="ci-nada">No se pudieron leer los pagos: se muestran los pedidos marcados como pagados.</p>'}
        <div class="ci-sec">
          ${fila('Efectivo', money(c.porPago.efectivo))}
          ${fila('QR / Depósito', money(c.porPago.deposito))}
          ${c.porPago.sin ? fila('Sin forma de pago', money(c.porPago.sin)) : ''}
        </div>
        <h4>Por origen</h4>
        <div class="ci-sec">
          ${fila(`Caja · local (${c.origen.caja.n})`, `${money(c.origen.caja.cobrado)} cobrado · vendido ${money(c.origen.caja.vendido)}`)}
          ${fila(`Pedidos y eventos (${c.origen.pedidos.n})`, `${money(c.origen.pedidos.cobrado)} cobrado · vendido ${money(c.origen.pedidos.vendido)}`)}
        </div>
        <h4>Productos vendidos</h4>
        <table class="ci-tabla"><thead><tr><th>Producto</th><th class="n">Cant.</th><th class="n">Total</th></tr></thead>
          <tbody>${c.productos.length ? c.productos.map(p => `<tr><td>${esc(p.nombre)}</td><td class="n">${p.cantidad}</td><td class="n">${money(p.total)}</td></tr>`).join('') : '<tr><td colspan="3">Sin ventas</td></tr>'}</tbody></table>
        <h4>Pendiente de cobro</h4>
        ${c.pendientes.length ? `<table class="ci-tabla"><tbody>${c.pendientes.map(p => `<tr><td>${p.numeroPedido ? '#' + esc(p.numeroPedido) : '—'}</td><td>${esc(p.cliente || 'Venta del local')}</td><td class="n">${money(p.total)}</td></tr>`).join('')}</tbody></table>` : '<p class="ci-nada">Nada pendiente.</p>'}
        <h4>Anuladas</h4>
        ${anuladasHTML(c.anuladas)}
        <h4>Arqueo de efectivo</h4>
        <div class="ci-sec">
          ${fila('Efectivo esperado', money(c.porPago.efectivo))}
          ${fila('Efectivo contado', d ? money(d.contado) : '—')}
          ${fila('Diferencia', d ? (d.dif === 0 ? 'Cuadra' : (d.dif > 0 ? '+' : '−') + money(Math.abs(d.dif))) : '—', 'fuerte')}
        </div>
      </div>`;
  }
  let tokenCierre = 0;
  async function renderCierre() {
    const cont = document.getElementById('cajaCierreContenido');
    const miToken = ++tokenCierre;
    let c;
    try { c = calcularCierre(inputCierreFecha.value || hoyISO()); }
    catch (err) { cont.innerHTML = `<p class="empty-state">${esc(err.message)}</p>`; return; }
    cierreActual = c;
    cont.innerHTML = cierreHTML(c, null);
    renderDiferencia();
    // lo anulado ese día (puede consultar el historial: llega después)
    let an = { pedidos: [], pagos: [] };
    try { an = await api().anuladasDelDia(c.fecha); } catch (e) { /* sin datos: queda vacío */ }
    if (miToken !== tokenCierre) return;
    c.anuladas = an;
    cont.innerHTML = cierreHTML(c, null);
  }
  function renderDiferencia() {
    if (!cierreActual) return;
    const d = diferenciaCierre(cierreActual);
    const el = document.getElementById('cajaCierreDiferencia');
    el.className = 'caja-cierre-diferencia' + (d ? (d.dif === 0 ? ' ok' : d.dif > 0 ? ' sobra' : ' falta') : '');
    el.textContent = d ? textoDiferencia(d) : `Efectivo esperado: ${money(cierreActual.porPago.efectivo)}`;
  }
  inputContado.addEventListener('input', renderDiferencia);
  inputCierreFecha.addEventListener('change', renderCierre);
  document.getElementById('cajaBtnCierre').addEventListener('click', async () => {
    inputCierreFecha.value = hoyISO();
    inputContado.value = '';
    document.getElementById('cajaCierreContenido').innerHTML = '<p class="empty-state">Actualizando las ventas...</p>';
    document.getElementById('cajaCierreDiferencia').textContent = '';
    abrirModal('cajaModalCierre');
    // trae las ventas de todos los dispositivos (solo lectura)
    let ok = false;
    try { ok = await api().sincronizarPedidos(); } catch (e) { ok = false; }
    if (!ok) aviso('No se pudo actualizar desde Supabase: se muestran las ventas de este dispositivo.');
    await renderCierre();
  });
  const CSS_CIERRE_BASE = `
    *{box-sizing:border-box} body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#000;background:#fff}
    .ci-cab{text-align:center;font-weight:800;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px}
    .ci-cab span{font-weight:700;font-size:.85em}
    h4{margin:12px 0 4px;text-transform:uppercase;font-size:.8em;border-bottom:1px solid #000}
    .ci-fila{display:flex;justify-content:space-between;gap:10px;margin:2px 0}
    .ci-fila.fuerte{font-weight:800}
    .ci-tabla{width:100%;border-collapse:collapse}
    .ci-tabla th,.ci-tabla td{padding:2px;border-bottom:1px dotted #999;text-align:left;vertical-align:top}
    .ci-tabla .n{text-align:right;white-space:nowrap}
    .ci-nada{margin:2px 0}
    .ci-det{font-size:.85em;color:#444}
    .ci-sec,tr{break-inside:avoid}
    .cierre{overflow-wrap:anywhere;word-break:break-word}`;
  function imprimirCierre(formato) {
    if (!cierreActual) return;
    const v = abrirVentana();
    if (!v) return;
    const css = CSS_CIERRE_BASE + (formato === 'ticket'
      ? '@page{size:80mm 200mm;margin:3mm} html,body{width:74mm} .cierre{width:72mm;margin:0 auto;font-size:9pt}'
      : '@page{size:A4;margin:18mm} .cierre{max-width:170mm;margin:0 auto;font-size:11pt} .ci-cab{font-size:16pt}');
    imprimirEnVentana(v, `Cierre del día ${fechaLarga(cierreActual.fecha)}`, cierreHTML(cierreActual, diferenciaCierre(cierreActual)), css, formato);
  }
  // otra hoja con el diseño del Cierre del día (Cierre de turno, js/turnos.js)
  function imprimirHoja(titulo, cuerpo, formato) {
    const v = abrirVentana();
    if (!v) return;
    const css = CSS_CIERRE_BASE + (formato === 'ticket'
      ? '@page{size:80mm 200mm;margin:3mm} html,body{width:74mm} .cierre{width:72mm;margin:0 auto;font-size:9pt}'
      : '@page{size:A4;margin:18mm} .cierre{max-width:170mm;margin:0 auto;font-size:11pt} .ci-cab{font-size:16pt}');
    imprimirEnVentana(v, titulo, cuerpo, css, formato);
  }
  document.getElementById('cajaCierreA4').addEventListener('click', () => imprimirCierre('a4'));
  document.getElementById('cajaCierreTicket').addEventListener('click', () => imprimirCierre('ticket'));

  // ---------------- historial de ventas del local ----------------
  //  Ventas de la Caja (es_mostrador) de Hoy, Ayer o un rango de fechas (fecha local, nunca UTC).
  //  Las anuladas quedan tachadas con su número de ticket (que no se vuelve a usar), el motivo y
  //  quién la anuló; los totales por forma de pago no las cuentan. Sin montos para quien no los ve.
  const inputHistDesde = document.getElementById('cajaHistDesde');
  const inputHistHasta = document.getElementById('cajaHistHasta');
  const modalHistorial = document.getElementById('cajaModalHistorial');
  let periodoHist = 'hoy';
  let verHist = null; // venta con el detalle (👁) abierto
  function diaISO(desplazamiento) {
    const d = new Date();
    d.setDate(d.getDate() + desplazamiento);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function rangoHist() {
    if (periodoHist === 'ayer') { const a = diaISO(-1); return [a, a]; }
    if (periodoHist === 'rango') {
      const d = inputHistDesde.value || hoyISO(), h = inputHistHasta.value || d;
      return d <= h ? [d, h] : [h, d];
    }
    const h = hoyISO();
    return [h, h];
  }
  const tienePermisoCaja = p => !!(window.kmRoles && window.kmRoles.tiene(p));
  const ticketDe = v => (v.numeroNota ? `N.° ${v.numeroNota}` : `#${v.numeroPedido || '—'}`);
  function pagoDe(v) {
    const f = [];
    if (v.porForma.efectivo > 0.004) f.push('Efectivo');
    if (v.porForma.deposito > 0.004) f.push('QR');
    return f.length ? f.join(' y ') : (v.saldo > 0.004 ? 'Pendiente' : '—');
  }
  function renderHistorial() {
    const [desde, hasta] = rangoHist();
    modalHistorial.querySelectorAll('[data-hist-periodo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.histPeriodo === periodoHist)));
    document.getElementById('cajaHistRango').hidden = periodoHist !== 'rango';
    let ventas = [];
    try { ventas = api().ventasDelLocal(desde, hasta); } catch (e) { aviso(e.message); }
    const montos = tienePermisoCaja('verMontos');
    const variosDias = desde !== hasta;
    const activas = ventas.filter(v => !v.cancelado);
    const tot = activas.reduce((t, v) => { t.efectivo += v.porForma.efectivo; t.qr += v.porForma.deposito; t.pendiente += v.saldo; t.total += v.total; return t; }, { efectivo: 0, qr: 0, pendiente: 0, total: 0 });
    const periodo = desde === hasta ? fechaLarga(desde) : `${fechaLarga(desde)} al ${fechaLarga(hasta)}`;
    document.getElementById('cajaHistorialTotales').innerHTML =
      `<span>${esc(periodo)}</span><span>Ventas: <b>${activas.length}</b>${ventas.length > activas.length ? ` · anuladas: <b>${ventas.length - activas.length}</b>` : ''}</span>` +
      (montos ? `<span>Efectivo: <b>${money(tot.efectivo)}</b></span><span>QR: <b>${money(tot.qr)}</b></span>${tot.pendiente > 0.004 ? `<span>Pendiente: <b>${money(tot.pendiente)}</b></span>` : ''}<span>Total vendido: <b>${money(tot.total)}</b></span>` : '');
    const lista = document.getElementById('cajaHistorialLista');
    if (!ventas.length) { lista.innerHTML = '<p class="empty-state">No hay ventas del local en este período.</p>'; return; }
    // cada fila: 👁 (detalle de solo lectura, también tocando la fila) y ⋯ con las acciones según su
    // estado y los permisos (js/acciones-fila.js, el mismo diseño que Cola › Entregadas hoy).
    // "Volver a la cola" solo en las de hoy: la cola muestra los pedidos del día.
    const columnas = montos ? 7 : 5;
    const hoy = hoyISO();
    if (verHist && !ventas.some(v => v.id === verHist)) verHist = null;
    lista.innerHTML = `<table class="caja-historial-tabla"><thead><tr><th>Ticket</th><th>${variosDias ? 'Fecha y hora' : 'Hora'}</th><th>Cliente</th>${montos ? '<th class="num">Total</th><th>Pago</th>' : ''}<th>Estado</th><th aria-label="Acciones"></th></tr></thead><tbody>
      ${ventas.map(v => {
        const abierta = verHist === v.id;
        const fila = `<tr class="hist-fila${v.cancelado ? ' anulada' : ''}${abierta ? ' hist-abierta' : ''}" data-hist-venta="${esc(v.id)}" tabindex="0" aria-label="Ver la venta ${esc(ticketDe(v))}">
        <td class="tachar hist-ticket"><b>${esc(ticketDe(v))}</b></td>
        <td class="tachar hist-hora">${esc((variosDias ? fechaLarga(v.fechaEntrega) + ' ' : '') + String(v.horaEntrega || '').slice(0, 5))}</td>
        <td class="tachar hist-cliente">${esc(v.cliente || '—')}</td>
        ${montos ? `<td class="num tachar hist-total">${money(v.total)}</td><td class="tachar hist-pago">${esc(pagoDe(v))}</td>` : ''}
        <td class="hist-estado">${v.cancelado
          ? `<b class="etiqueta-anulado">ANULADA</b><span class="caja-historial-motivo">Motivo: ${esc(v.motivoAnulacion || '—')}${v.anuladoPor ? ' · Anuló: ' + esc(v.anuladoPor) : ''}</span>`
          : v.estadoPreparacion === 'entregado'
            ? `Entregada<span class="hist-entrega">por ${esc(v.entregoNombre || '—')} a las ${esc(window.kmFila.horaLaPaz(v.entregadoAt))}</span>`
            : 'En cola'}</td>
        <td class="hist-acciones">${window.kmFila.botonesHTML(v, { verTexto: `Ver la venta ${ticketDe(v)}`, abierto: abierta, lista: window.kmFila.acciones(v, { volver: v.fechaEntrega === hoy }) })}</td></tr>`;
        return fila + (abierta ? `<tr class="hist-detalle"><td colspan="${columnas}">${window.kmFila.detalleHTML(v, { montos })}</td></tr>` : '');
      }).join('')}
    </tbody></table>`;
  }
  function alternarVerHist(id, foco) {
    verHist = verHist === id ? null : id;
    renderHistorial();
    if (foco) { const f = modalHistorial.querySelector(`[${foco}="${CSS.escape(id)}"]`); if (f) f.focus(); }
    const d = verHist && modalHistorial.querySelector('.hist-detalle');
    if (d && d.scrollIntoView) d.scrollIntoView({ block: 'nearest' });
  }
  // ⋯ del historial: cierra el detalle, hace la acción y repinta (permisos como siempre)
  async function accionHistorial(accion, id) {
    verHist = null;
    renderHistorial();
    if (accion === 'nota') { cerrarModal('cajaModalHistorial'); abrirNotaPedido(id); }
    else if (accion === 'anular' && tienePermisoCaja('anular')) api().anularPedido(id);
    else if (accion === 'rehacer' && tienePermisoCaja('anular')) anularYRehacer(id);
    else if (accion === 'reactivar' && tienePermisoCaja('reactivar')) api().reactivarPedido(id);
    else if (accion === 'volver' && (tienePermisoCaja('preparar') || tienePermisoCaja('entregar'))) {
      const v = api().pedido(id);
      try {
        await api().cambiarPreparacion(id, 'terminado');
        aviso(`Ticket ${v ? ticketDe(v) : ''} volvió a la cola`);
      } catch (err) {
        aviso(`No se pudo guardar el cambio: ${window.kmTextoError ? window.kmTextoError(err) : (err && err.message) || err}`);
      }
      if (window.kmCola) window.kmCola.pintar();
      if (!modalHistorial.hidden) renderHistorial();
    }
  }
  document.getElementById('cajaBtnHistorial').addEventListener('click', async () => {
    periodoHist = 'hoy';
    verHist = null;
    renderHistorial();
    abrirModal('cajaModalHistorial');
    // lectura liviana para traer lo último (otras cajas, anulaciones desde Pedidos)
    try { if (window.kmActualizar) await window.kmActualizar.actualizar({ forzar: true }); } catch (e) { /* se muestra lo que hay */ }
    if (!modalHistorial.hidden) renderHistorial();
  });
  modalHistorial.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) {
      // tocar la fila (no el menú ni el detalle) abre o cierra su detalle
      const tr = !e.target.closest('.fila-menu') && e.target.closest('tr[data-hist-venta]');
      if (tr) alternarVerHist(tr.dataset.histVenta);
      return;
    }
    if (b.dataset.filaVer) { alternarVerHist(b.dataset.filaVer, 'data-fila-ver'); return; }
    if (b.hasAttribute('data-fila-cerrar')) { verHist = null; renderHistorial(); return; }
    if (b.dataset.filaAccion) { accionHistorial(b.dataset.filaAccion, b.dataset.id); return; }
    if (b.dataset.histPeriodo) {
      verHist = null;
      periodoHist = b.dataset.histPeriodo;
      if (periodoHist === 'rango' && !inputHistDesde.value) { inputHistDesde.value = diaISO(-6); inputHistHasta.value = hoyISO(); }
      renderHistorial();
      return;
    }
  });
  // Enter o Espacio sobre una fila: abre o cierra su detalle
  modalHistorial.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr[data-hist-venta]')) {
      e.preventDefault();
      alternarVerHist(e.target.dataset.histVenta, 'data-hist-venta');
    }
  });
  [inputHistDesde, inputHistHasta].forEach(i => i.addEventListener('change', renderHistorial));
  document.addEventListener('km:pedidos', () => { if (!modalHistorial.hidden) renderHistorial(); });

  // ---------------- anular y rehacer ----------------
  //  Anula la venta (motivo obligatorio, misma ventana y función anular_pedido) y carga sus mismos
  //  productos y cliente en el pedido en curso, para corregir y cobrar con un ticket nuevo (el
  //  siguiente número). Si ya hay un pedido en curso con productos, pregunta antes de reemplazarlo.
  function anularYRehacer(id) {
    if (cobrando) return;
    const v = api().pedido(id);
    if (!v || v.cancelado) return;
    const t = ticketDe(v);
    if (pedido.length && !confirm(`Ya hay un pedido en curso con ${cantidadPedido()} producto(s). ¿Reemplazarlo por los productos de la venta ${t}?`)) return;
    api().anularPedido(id, {
      titulo: `Anular y rehacer la venta ${t}`,
      boton: 'Anular y rehacer',
      aviso: `Venta ${t} anulada: corrige el pedido y cobra (tendrá un ticket nuevo)`,
      nota: 'Después se cargan sus productos y su cliente en el pedido en curso, para corregir y cobrar con un ticket nuevo.',
      alAnular: () => cargarVentaEnPedido(v),
    });
  }
  function cargarVentaEnPedido(v) {
    const nuevos = [], sinCargar = [];
    v.items.forEach(it => {
      const idCaja = it.recetaId ? it.recetaId : it.reventaId ? 'v:' + it.reventaId : null;
      if (!idCaja) { sinCargar.push(it.nombre); return; } // paquetes: no se venden desde la Caja
      const prod = productos.find(p => p.id === idCaja);
      const leche = !!it.lecheAlternativa;
      const ya = nuevos.find(x => x.id === idCaja && !!x.leche === leche);
      const base = it.precio - (leche ? lecheConf().recargo : 0);
      if (ya) ya.cantidad += it.cantidad;
      else nuevos.push({ id: idCaja, nombre: prod ? prod.nombre : (it.nombreBase || it.nombre), precio: prod && precioValido(prod.precio) ? prod.precio : base, cantidad: it.cantidad, leche });
    });
    pedido = nuevos;
    inputCliente.value = v.cliente || '';
    cerrarModal('cajaModalHistorial');
    const tab = document.querySelector('.tab-btn[data-view="caja"]');
    if (tab && !tab.classList.contains('active')) tab.click();
    renderPedido();
    if (sinCargar.length) setTimeout(() => aviso(`No se pudo cargar en la Caja: ${sinCargar.join(', ')}. Agrégalo a mano.`), 1500);
  }
  window.kmCaja.anularYRehacer = anularYRehacer;

  // ---------------- consulta rápida de precios ----------------
  const inputBuscarPrecio = document.getElementById('cajaBuscarPrecio');
  function renderPrecios() {
    const q = norm(inputBuscarPrecio.value);
    const lista = productos.filter(p => precioValido(p.precio) && coincide(p, q));
    const ul = document.getElementById('cajaListaPrecios');
    if (!lista.length) {
      ul.innerHTML = `<li class="caja-precio-vacio">${productos.length ? 'No hay productos que coincidan.' : 'Cargando productos...'}</li>`;
      return;
    }
    let html = '';
    agruparPorCategoria(lista).forEach((items, cat) => {
      agruparPorSubcategoria(items).forEach(([sub, l]) => {
        html += `<li class="caja-precio-grupo">${esc(cat)}${sub ? ' · ' + esc(sub) : ''}</li>`;
        html += l.map(p => `<li><span><span class="caja-precio-nombre">${esc(p.nombre)}</span><span class="caja-precio-cat">${esc(p.categoria)}${p.subcategoria ? ' · ' + esc(p.subcategoria) : ''}${p.disponible ? ' · en caja' : ''}</span></span><b>${money(p.precio)}</b></li>`).join('');
      });
    });
    ul.innerHTML = html;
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
    const todos = productos.filter(p => coincide(p, q));
    const lista = todos.filter(p => p.tipo !== 'reventa');
    const reventa = todos.filter(p => p.tipo === 'reventa');
    if (!todos.length) { contElegir.innerHTML = `<p class="empty-state">${productos.length ? 'No hay productos que coincidan.' : 'No hay recetas todavía.'}</p>`; return; }
    const interruptor = (p, sinPrecio) => {
      const conPrecio = precioValido(p.precio);
      return `<li class="caja-elegir-item${conPrecio ? '' : ' sin-precio'}">
          <label class="caja-switch">
            <input type="checkbox" role="switch" data-elegir="${esc(p.id)}" ${p.disponible ? 'checked' : ''} ${conPrecio ? '' : 'disabled'}>
            <span class="caja-switch-pista" aria-hidden="true"></span>
            <span class="caja-elegir-texto"><span class="caja-elegir-nombre">${esc(p.nombre)}</span>
              <span class="caja-elegir-precio">${conPrecio ? money(p.precio) : sinPrecio}</span></span>
          </label>
        </li>`;
    };
    let html = '';
    agruparPorCategoria(lista).forEach((items, cat) => {
      html += `<h4 class="caja-grupo-titulo">${esc(cat)}</h4>`;
      agruparPorSubcategoria(items).forEach(([sub, l]) => {
      if (sub) html += `<h5 class="caja-subgrupo-titulo">${esc(sub)}</h5>`;
      html += '<ul class="caja-elegir-lista">';
      l.forEach(p => { html += interruptor(p, 'Sin precio de venta: defínelo en la receta'); });
      html += '</ul>';
      });
    });
    if (reventa.length) {
      html += '<h3 class="caja-elegir-seccion" id="cajaElegirReventa">🥤 Reventa y extras</h3>';
      agruparPorCategoria(reventa).forEach((items, cat) => {
        html += `<h4 class="caja-grupo-titulo">${esc(cat)}</h4><ul class="caja-elegir-lista">`;
        items.forEach(p => { html += interruptor(p, 'Sin precio de venta: defínelo en Producción'); });
        html += '</ul>';
      });
    }
    contElegir.innerHTML = html;
  }
  inputBuscarElegir.addEventListener('input', renderElegir);
  // Cada interruptor cambia al instante en pantalla (sin bloquearse) y se guarda por detrás.
  // - Tiempo límite: si la base no responde en 8 s, se avisa y se relee el valor real (la base
  //   pudo haber guardado aunque la respuesta se perdiera).
  // - Toques repetidos: solo la respuesta del último toque de cada producto decide lo que se ve.
  // - Pase lo que pase (error, excepción), el interruptor queda usable y la caja se repinta.
  const TIEMPO_LIMITE_MS = 8000;
  const ultimoToqueElegir = new Map(); // id de receta -> número del último toque
  function conTiempoLimite(promesa, ms) {
    let t;
    const limite = new Promise((_, rechazar) => {
      t = setTimeout(() => { const err = new Error('La base no respondió a tiempo'); err.tiempoLimite = true; rechazar(err); }, ms);
    });
    return Promise.race([Promise.resolve(promesa), limite]).finally(() => clearTimeout(t));
  }
  function pintarInterruptor(p) {
    const chk = contElegir.querySelector('[data-elegir="' + (window.CSS && CSS.escape ? CSS.escape(p.id) : p.id) + '"]');
    if (chk) { chk.checked = !!p.disponible; chk.disabled = !precioValido(p.precio); }
  }
  function repintarCaja() {
    try { renderProductos(); } catch (err) { console.warn('Caja: no se pudieron repintar los productos', err); }
  }
  // reventa: los que no son administrador la leen desde la vista de venta
  function tablaLectura(p) {
    const t = p.tabla || 'recetas';
    return t === 'productos_reventa' && !esRol('administrador') ? 'productos_reventa_venta' : t;
  }
  async function releerDisponible(p) {
    try {
      const { data, error } = await conTiempoLimite(
        window.supabaseClient.from(tablaLectura(p)).select('disponible_caja').eq('id', p.dbId || p.id).maybeSingle(), TIEMPO_LIMITE_MS);
      if (error || !data) return false;
      p.disponible = p.confirmado = !!data.disponible_caja;
      return true;
    } catch (err) { return false; }
  }
  contElegir.addEventListener('change', async e => {
    const chk = e.target.closest('[data-elegir]');
    if (!chk || !tieneCaja()) return;
    const p = productos.find(x => x.id === chk.dataset.elegir);
    if (!p) return;
    const nuevo = chk.checked;
    const toque = (ultimoToqueElegir.get(p.id) || 0) + 1;
    ultimoToqueElegir.set(p.id, toque);
    const esElUltimo = () => ultimoToqueElegir.get(p.id) === toque;
    p.disponible = nuevo; // al instante; se revierte solo si falla
    repintarCaja();
    try {
      // cajero y cajero_cocina: función set_disponible_caja (nunca un update directo a recetas o
      // productos_reventa); el administrador sigue con la tabla
      const consulta = esRol('administrador')
        ? window.supabaseClient.from(p.tabla || 'recetas').update({ disponible_caja: nuevo }).eq('id', p.dbId || p.id)
        : window.supabaseClient.rpc('set_disponible_caja', { p_tabla: p.tabla || 'recetas', p_id: p.dbId || p.id, p_valor: nuevo });
      const { error } = await conTiempoLimite(consulta, TIEMPO_LIMITE_MS);
      if (error) throw error;
      p.confirmado = nuevo;
      if (esElUltimo()) aviso(nuevo ? `“${p.nombre}” ahora está en la caja` : `“${p.nombre}” ya no está en la caja`);
    } catch (err) {
      console.warn('Caja: no se pudo guardar disponible_caja', err);
      if (!esElUltimo()) return; // hay un toque más nuevo en camino: ese decide
      if (err && err.tiempoLimite) {
        p.disponible = p.confirmado;
        const releido = await releerDisponible(p);
        if (esElUltimo()) aviso(releido
          ? `La base no respondió a tiempo. Se volvió a leer: “${p.nombre}” ${p.disponible ? 'está' : 'no está'} en la caja.`
          : 'La base no respondió a tiempo: revisa tu conexión y vuelve a intentarlo.');
      } else {
        p.disponible = p.confirmado;
        aviso(`No se pudo guardar el cambio: ${kmTextoError(err)}`);
      }
    } finally {
      if (esElUltimo()) pintarInterruptor(p);
      repintarCaja();
    }
  });
  document.getElementById('cajaBtnElegir').addEventListener('click', () => {
    if (!tieneCaja()) return;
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
                <dt>Actualizado</dt><dd>${i.actualizado ? esc(fechaLocalDe(i.actualizado)) : '—'}</dd>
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
      ['cajaModalPrecios', 'cajaModalElegir', 'cajaModalNota', 'cajaModalDuplicados', 'cajaModalCliente', 'cajaModalFormato', 'cajaModalCierre', 'cajaModalHistorial'].forEach(cerrarModal);
      inputRecibido.value = ''; inputCliente.value = '';
      renderPedido();
    }).observe(overlayLogin, { attributes: true, attributeFilter: ['hidden'] });
  }

  renderFormaPago();
  renderPedido();
})();
