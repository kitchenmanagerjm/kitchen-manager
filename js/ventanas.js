// =========================================================
//  VENTANAS (modales) Y DIAGNÓSTICO — window.kmVentanas
//  - Las ventanas (.modal-backdrop) cuelgan directo del <body> y NO llevan el zoom del control de
//    Tamaño (ver js/tamano.js): su contenedor es position:fixed y su alto sale de --km-alto, el alto
//    visible real medido con visualViewport (js/tablet.js). Así Safari no calcula mal su alto ni su
//    posición. La caja interior (.modal) sí sigue el tamaño elegido.
//  - Mientras hay una ventana abierta, el fondo queda bloqueado (clase km-ventana-abierta: overflow
//    hidden) y al cerrar se restaura la posición de desplazamiento.
//  - Diagnóstico: tocar 5 veces el logo o el nombre "Kitchen Manager" de la barra (o abrir con ?diag=1) muestra
//    los números de la pantalla y de la ventana abierta, para sacar una captura desde el iPad. No
//    guarda ni envía nada.
// =========================================================
(function () {
  const raiz = document.documentElement;

  // ---- fondo bloqueado mientras hay una ventana abierta ----
  let posicion = null;
  const hayAbierta = () => !!document.querySelector('.modal-backdrop:not([hidden])');
  function revisarFondo() {
    const abierta = hayAbierta();
    if (abierta && posicion === null) {
      posicion = { x: window.scrollX, y: window.scrollY };
      raiz.classList.add('km-ventana-abierta');
    } else if (!abierta && posicion !== null) {
      raiz.classList.remove('km-ventana-abierta');
      const p = posicion;
      posicion = null;
      if (window.scrollX !== p.x || window.scrollY !== p.y) window.scrollTo(p.x, p.y);
    }
  }
  // (los cambios dentro del panel de diagnóstico no cuentan: si no, se redibujaría en un ciclo sin fin)
  new MutationObserver(cambios => { if (cambios.some(c => !(panel && panel.contains(c.target)))) revisarFondo(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'], childList: true });

  // ---- diagnóstico ----
  let diagActivo = false;
  let panel = null;
  const r1 = n => Math.round(n * 10) / 10;
  const caja = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: r1(r.top), bottom: r1(r.bottom), alto: r1(r.height) }; };
  function pintarDiag() {
    if (!panel) return;
    const vv = window.visualViewport;
    const altoVisible = vv ? vv.height : window.innerHeight;
    const abierta = [...document.querySelectorAll('.modal-backdrop:not([hidden])')].pop();
    const modal = abierta ? abierta.querySelector('.modal') : null;
    const pies = modal ? [...modal.querySelectorAll('.modal-footer, .caja-modal-pie')].filter(p => p.offsetParent) : [];
    const pie = pies[pies.length - 1];
    const cv = caja(abierta), cm = caja(modal), cp = caja(pie);
    const pieDentro = cp ? (cp.top >= 0 && cp.bottom <= altoVisible + 1) : null;
    const filas = [
      ['innerHeight', window.innerHeight],
      ['visualViewport.height', vv ? r1(vv.height) : '—'],
      ['visualViewport.scale', vv ? r1(vv.scale) : '—'],
      ['--km-alto', getComputedStyle(raiz).getPropertyValue('--km-alto').trim() || '—'],
      ['tamaño (escala)', window.kmTamano ? `${window.kmTamano.valor()} % (×${r1(window.kmTamano.escala())})` : '—'],
      ['ventana abierta', abierta ? '#' + abierta.id : 'ninguna'],
      ['contenedor fijo', cv ? `top ${cv.top} · bottom ${cv.bottom} · alto ${cv.alto}` : '—'],
      ['ventana', cm ? `top ${cm.top} · bottom ${cm.bottom} · alto ${cm.alto}` : '—'],
      ['pie', cp ? `top ${cp.top} · bottom ${cp.bottom}` : '—'],
      ['pie dentro de lo visible', pieDentro === null ? '—' : pieDentro ? 'SÍ' : 'NO'],
      ['pantalla', `${window.innerWidth}×${window.innerHeight} · ${navigator.userAgent.match(/(iPad|iPhone|Macintosh|Windows|Android)/)?.[0] || ''}`],
    ];
    panel.querySelector('.diag-cuerpo').innerHTML = filas.map(([k, v]) => `<div><span>${k}</span><b${k === 'pie dentro de lo visible' && v === 'NO' ? ' class="diag-mal"' : ''}>${String(v).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</b></div>`).join('');
  }
  let reloj = 0;
  function mostrarDiag(si) {
    diagActivo = si;
    if (si && !panel) {
      panel = document.createElement('div');
      panel.className = 'diag-panel';
      panel.id = 'diagPanel';
      panel.setAttribute('role', 'status');
      panel.innerHTML = '<div class="diag-cab"><b>Diagnóstico de pantalla</b><button type="button" class="diag-cerrar" aria-label="Cerrar diagnóstico">✕</button></div><div class="diag-cuerpo"></div>';
      panel.querySelector('.diag-cerrar').addEventListener('click', () => mostrarDiag(false));
      document.body.appendChild(panel);
    }
    if (panel) panel.hidden = !si;
    clearInterval(reloj);
    if (si) { pintarDiag(); reloj = setInterval(pintarDiag, 500); }
  }
  // 5 toques seguidos (en menos de 3 s) sobre el logo o el nombre de la app (en modo tablet solo se ve el logo)
  let toques = [];
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('#topbarNombre, #topbarIcono');
    if (!t) return;
    const ahora = Date.now();
    toques = toques.filter(x => ahora - x < 3000).concat(ahora);
    if (toques.length >= 5) { toques = []; mostrarDiag(!diagActivo); }
  });
  if (/[?&]diag=1\b/.test(location.search)) mostrarDiag(true);
  ['resize', 'orientationchange'].forEach(ev => window.addEventListener(ev, () => { if (diagActivo) pintarDiag(); }));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (diagActivo) pintarDiag(); });

  // ventana nueva con el mismo armado de las demás (encabezado con ✕, cuerpo y pie fijos; fuera del
  // zoom, con el alto del área visible real). Se cierra con ✕, con los botones [data-ventana-cerrar],
  // con Escape y tocando fuera (salvo opciones.sinCerrarFuera). opciones.alCerrar() se llama siempre.
  const pila = []; // ventanas creadas acá que están abiertas, en el orden en que se abrieron
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const v = pila.filter(x => !x.el.hidden).pop();
    if (!v) return;
    e.stopPropagation();
    v.cerrar();
  });
  function crear(id, titulo, cuerpo, pie, opciones) {
    const o = opciones || {};
    const m = document.createElement('div');
    m.className = 'modal-backdrop caja-modal km-ventana' + (o.clase ? ' ' + o.clase : ''); // mismo aspecto que las ventanas de la Caja
    m.id = id;
    m.hidden = true;
    m.innerHTML = `
      <div class="modal ${o.grande ? 'modal-lg' : ''}" role="dialog" aria-modal="true" aria-labelledby="${id}Titulo">
        <div class="modal-header">
          <h2 id="${id}Titulo">${titulo}</h2>
          <button type="button" class="btn btn-ghost btn-sm caja-cerrar" data-ventana-cerrar aria-label="Cerrar">✕</button>
        </div>
        <div class="caja-modal-cuerpo">${cuerpo}</div>
        ${pie ? `<div class="modal-footer caja-modal-pie">${pie}</div>` : ''}
      </div>`;
    document.body.appendChild(m);
    const v = { el: m };
    const quitar = () => { const i = pila.indexOf(v); if (i >= 0) pila.splice(i, 1); };
    v.cerrar = () => { quitar(); if (m.hidden) return; m.hidden = true; if (o.alCerrar) o.alCerrar(); };
    // la que se abre queda encima de las demás (p. ej. "Editar" desde un detalle abierto)
    v.abrir = () => { quitar(); pila.push(v); if (m !== document.body.lastElementChild) document.body.appendChild(m); m.hidden = false; };
    v.abierta = () => !m.hidden;
    m.addEventListener('click', e => {
      if (e.target.closest('[data-ventana-cerrar]') || (e.target === m && !o.sinCerrarFuera)) v.cerrar();
    });
    return v;
  }

  window.kmVentanas = { diagnostico: mostrarDiag, revisarFondo, crear };
})();
