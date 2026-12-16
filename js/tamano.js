// =========================================================
//  TAMAÑO DE LA INTERFAZ (preferencia de este dispositivo) — window.kmTamano
//  Una escala de 50 % a 130 % que agranda o achica TODA la app con `zoom`: barra, pestañas, botones,
//  Caja, ventanas y tablas. El zoom NO va en <html> sino en cada hijo del <body> (clase km-con-zoom en
//  <html>, ver styles.css), menos las ventanas y los paneles flotantes: en Safari, position:fixed dentro
//  de un elemento con zoom calcula mal el alto y la posición. La caja interior de cada ventana sí lleva
//  el zoom (no es fija), así el contenido de las ventanas también sigue el tamaño elegido. Se eligió zoom y no rem porque los estilos están en
//  px (cambiar todo a rem sería reescribir la hoja entera); zoom escala todo por igual, incluso lo
//  que no tiene estilos propios. Lo que zoom no resuelve solo, se compensa:
//   - las medidas de la pantalla (vh, dvh, vw y --km-alto) se dividen por --km-zoom en el CSS,
//     para que todo siga encajando en el alto y ancho reales;
//   - el JS que mide con getBoundingClientRect y escribe px (columnas, recorrido guiado, foto)
//     divide por kmTamano.escala().
//  A 100 % no se pone zoom: la app queda exactamente igual que antes.
//  Se guarda en km_tamano_caja (la misma clave de antes: el valor guardado sigue valiendo; la
//  conserva js/limpieza-local.js). Sin localStorage, funciona igual sin guardar.
//
//  EL CONTROL es un panel flotante (#tamanoPanel, position:fixed, colgado del <body>) que NO se
//  escala (queda fuera del zoom), así mide y queda siempre igual en pantalla mientras se arrastra la
//  barra; solo cambia lo de atrás. Se abre con cualquier botón [data-tamano-abrir]
//  ("Aa" de la Caja, "Aa" de la barra del modo tablet y Configuración) y se cierra con "Listo",
//  tocando afuera o con Esc. Mientras se arrastra, el porcentaje cambia en vivo y el zoom se aplica
//  con un pequeño retardo (y al soltar).
// =========================================================
(function () {
  const CLAVE = 'km_tamano_caja';
  const MIN = 50, MAX = 130, PASO = 5, NORMAL = 100; // los valores guardados de antes (80–130) siguen valiendo
  const RETARDO_ZOOM_MS = 100;
  const raiz = document.documentElement;

  function normalizar(v) {
    const n = Math.round(Number(v) / PASO) * PASO;
    return Number.isFinite(n) && n >= MIN && n <= MAX ? n : NORMAL;
  }
  let valor = (() => { try { const v = localStorage.getItem(CLAVE); return v === null ? NORMAL : normalizar(v); } catch (e) { return NORMAL; } })();

  // Cuánto mide en pantalla 1 px de CSS. Se mide en el navegador en vez de suponerlo: Chrome (zoom
  // estándar) da getBoundingClientRect en px de pantalla; otros motores pueden darlo sin el zoom.
  let factor = 1;
  function medirFactor() {
    if (valor === NORMAL || !document.body) { factor = 1; return; }
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;left:0;top:0;width:100px;height:1px;visibility:hidden;pointer-events:none';
    // se mide dentro del contenido escalado (el <body> no lleva zoom)
    (document.querySelector('main') || document.body).appendChild(d);
    const f = d.getBoundingClientRect().width / 100;
    d.remove();
    factor = f > 0.5 && f < 2 ? f : 1;
  }

  // ---- el panel flotante (uno solo para toda la app) ----
  const panel = document.createElement('div');
  panel.id = 'tamanoPanel';
  panel.className = 'tamano-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Tamaño de la interfaz');
  panel.setAttribute('data-km-tamano', '');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="tamano-panel-cab"><b>Tamaño de la interfaz</b><span class="km-tamano-valor" aria-live="polite">${valor} %</span></div>
    <div class="tamano-panel-barra">
      <span class="km-tamano-etq" aria-hidden="true">A−</span>
      <input type="range" class="km-tamano-rango" id="tamanoRango" min="${MIN}" max="${MAX}" step="${PASO}" value="${valor}" aria-label="Tamaño de la interfaz" aria-valuetext="${valor} %">
      <span class="km-tamano-etq km-tamano-etq-grande" aria-hidden="true">A+</span>
    </div>
    <div class="tamano-panel-pie">
      <button type="button" class="btn btn-ghost km-tamano-restablecer">Restablecer</button>
      <button type="button" class="btn btn-primary" data-tamano-listo>Listo</button>
    </div>`;
  document.body.appendChild(panel);
  const rango = panel.querySelector('.km-tamano-rango');

  // muestra un valor en todos los controles (el porcentaje cambia en vivo mientras se arrastra)
  function mostrar(v) {
    document.querySelectorAll('[data-km-tamano]').forEach(c => {
      c.querySelectorAll('.km-tamano-rango').forEach(r => {
        if (r.value !== String(v)) r.value = String(v);
        r.setAttribute('aria-valuetext', `${v} %`);
      });
      c.querySelectorAll('.km-tamano-valor').forEach(t => { t.textContent = `${v} %`; });
    });
  }
  function aplicar(v, guardar) {
    const nuevo = normalizar(v);
    const cambio = nuevo !== valor;
    valor = nuevo;
    if (valor === NORMAL) {
      raiz.classList.remove('km-con-zoom');
      raiz.style.removeProperty('--km-zoom');
    } else {
      raiz.style.setProperty('--km-zoom', String(valor / 100));
      raiz.classList.add('km-con-zoom'); // el zoom lo ponen los hijos del <body> (styles.css)
    }
    raiz.classList.toggle('km-zoom-reducido', valor < NORMAL);
    medirFactor();
    if (guardar) { try { localStorage.setItem(CLAVE, String(valor)); } catch (e) { /* sin localStorage: no se guarda */ } }
    mostrar(valor);
    revisarBarraLuego();
    if (cambio || guardar) document.dispatchEvent(new CustomEvent('km:tamano', { detail: { valor } }));
  }

  // arrastrar: el valor se ve en vivo; el zoom, con un pequeño retardo y al soltar
  let pendiente = null;
  function aplicarLuego(v) {
    clearTimeout(pendiente);
    pendiente = setTimeout(() => { pendiente = null; aplicar(v, true); }, RETARDO_ZOOM_MS);
  }
  function aplicarYa(v) { clearTimeout(pendiente); pendiente = null; aplicar(v, true); }
  rango.addEventListener('input', () => { const v = normalizar(rango.value); mostrar(v); aplicarLuego(v); });
  rango.addEventListener('change', () => aplicarYa(rango.value));
  panel.querySelector('.km-tamano-restablecer').addEventListener('click', () => aplicarYa(NORMAL));

  // abrir y cerrar
  let abridor = null;
  function abrir(desde) {
    abridor = desde || null;
    // queda debajo de la barra de arriba (medido al abrir: después no se mueve)
    const barra = document.querySelector('.topbar');
    const abajo = barra ? barra.getBoundingClientRect().bottom : 0;
    panel.style.top = `${Math.max(8, Math.round(abajo) + 8)}px`;
    panel.hidden = false;
    document.querySelectorAll('[data-tamano-abrir]').forEach(b => b.setAttribute('aria-expanded', 'true'));
    mostrar(valor);
    rango.focus({ preventScroll: true });
  }
  function cerrar() {
    if (panel.hidden) return;
    if (pendiente) aplicarYa(rango.value);
    panel.hidden = true;
    document.querySelectorAll('[data-tamano-abrir]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (abridor && abridor.isConnected && abridor.offsetParent) abridor.focus({ preventScroll: true });
    abridor = null;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-tamano-abrir]');
    if (b) { e.preventDefault(); if (panel.hidden) abrir(b); else cerrar(); return; }
    if (e.target.closest && e.target.closest('[data-tamano-listo]')) cerrar();
  });
  // tocar afuera cierra; ese toque no llega a lo de atrás (no cobra ni abre nada por accidente)
  let tragarClic = 0;
  document.addEventListener('pointerdown', e => {
    if (panel.hidden || panel.contains(e.target)) return;
    if (e.target.closest && e.target.closest('[data-tamano-abrir]')) return;
    cerrar();
    tragarClic = Date.now();
  }, true);
  document.addEventListener('click', e => {
    if (tragarClic && Date.now() - tragarClic < 800) { e.preventDefault(); e.stopPropagation(); }
    tragarClic = 0;
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) cerrar(); });

  // ---- modo tablet: "Aa" en la barra compacta, para usarlo desde cualquier pestaña ----
  const acciones = document.querySelector('.topbar-actions');
  if (acciones && !document.getElementById('btnTamanoTablet')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-ghost btn-tamano-tablet';
    b.id = 'btnTamanoTablet';
    b.textContent = 'Aa';
    b.title = 'Tamaño de la interfaz';
    b.setAttribute('aria-label', 'Tamaño de la interfaz');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', 'tamanoPanel');
    b.setAttribute('data-tamano-abrir', '');
    acciones.insertBefore(b, document.getElementById('btnModoTablet') || null);
  }

  // ---- modo tablet con la interfaz agrandada: si las pestañas casi no tienen lugar en la barra, la
  //      barra se compacta (sin el nombre de la app; "↻" y "📱" solos). A 100 % nunca cambia.
  const PESTANAS_MIN = 240; // px de CSS que deberían quedar para las pestañas
  function revisarBarra() {
    raiz.classList.remove('km-barra-apretada');
    if (valor <= NORMAL || !document.body.classList.contains('modo-tablet')) return;
    const tabs = document.querySelector('.topbar nav.tabs');
    if (tabs && tabs.clientWidth < PESTANAS_MIN) raiz.classList.add('km-barra-apretada');
  }
  let marco = 0;
  function revisarBarraLuego() { cancelAnimationFrame(marco); marco = requestAnimationFrame(revisarBarra); }
  window.addEventListener('resize', revisarBarraLuego);
  new MutationObserver(revisarBarraLuego).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  aplicar(valor, false);

  window.kmTamano = {
    MIN, MAX, PASO, NORMAL,
    valor: () => valor,
    escala: () => factor,  // para pasar medidas de getBoundingClientRect (en pantalla) a px de CSS
    aplicar: v => aplicarYa(v),
    abrir, cerrar,
  };
})();
