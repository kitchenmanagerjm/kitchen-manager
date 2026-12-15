// =========================================================
//  TAMAÑO DE LA INTERFAZ (preferencia de este dispositivo) — window.kmTamano
//  Una escala de 80 % a 130 % que agranda o achica TODA la app con `zoom` sobre <html>: barra,
//  pestañas, botones, Caja, ventanas y tablas. Se eligió zoom y no rem porque los estilos están en
//  px (cambiar todo a rem sería reescribir la hoja entera); zoom escala todo por igual, incluso lo
//  que no tiene estilos propios. Lo que zoom no resuelve solo, se compensa:
//   - las medidas de la pantalla (vh, dvh, vw y --km-alto) se dividen por --km-zoom en el CSS,
//     para que todo siga encajando en el alto y ancho reales;
//   - el JS que mide con getBoundingClientRect y escribe px (columnas, recorrido guiado, foto)
//     divide por kmTamano.escala().
//  A 100 % no se pone zoom: la app queda exactamente igual que antes.
//  Se guarda en km_tamano_caja (la misma clave de antes: el valor guardado sigue valiendo; la
//  conserva js/limpieza-local.js). Sin localStorage, funciona igual sin guardar.
//  Controles: cualquier elemento con [data-km-tamano] que tenga .km-tamano-rango, .km-tamano-valor
//  y .km-tamano-restablecer (fila de la Caja, Configuración y el "Aa" de la barra del modo tablet).
// =========================================================
(function () {
  const CLAVE = 'km_tamano_caja';
  const MIN = 80, MAX = 130, PASO = 5, NORMAL = 100;
  const raiz = document.documentElement;

  function normalizar(v) {
    const n = Math.round(Number(v) / PASO) * PASO;
    return Number.isFinite(n) && n >= MIN && n <= MAX ? n : NORMAL;
  }
  let valor = (() => { try { const v = localStorage.getItem(CLAVE); return v === null ? NORMAL : normalizar(v); } catch (e) { return NORMAL; } })();

  function pintarControles() {
    document.querySelectorAll('[data-km-tamano]').forEach(c => {
      const r = c.querySelector('.km-tamano-rango');
      if (r) { r.value = String(valor); r.setAttribute('aria-valuetext', `${valor} %`); }
      const t = c.querySelector('.km-tamano-valor');
      if (t) t.textContent = `${valor} %`;
    });
  }
  // Cuánto mide en pantalla 1 px de CSS. Se mide en el navegador en vez de suponerlo: Chrome (zoom
  // estándar) da getBoundingClientRect en px de pantalla; otros motores pueden darlo sin el zoom.
  let factor = 1;
  function medirFactor() {
    if (valor === NORMAL || !document.body) { factor = 1; return; }
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;left:0;top:0;width:100px;height:1px;visibility:hidden;pointer-events:none';
    document.body.appendChild(d);
    const f = d.getBoundingClientRect().width / 100;
    d.remove();
    factor = f > 0.5 && f < 2 ? f : 1;
  }
  function aplicar(v, guardar) {
    const nuevo = normalizar(v);
    const cambio = nuevo !== valor;
    valor = nuevo;
    if (valor === NORMAL) {
      raiz.style.removeProperty('zoom');
      raiz.style.removeProperty('--km-zoom');
    } else {
      raiz.style.zoom = String(valor / 100);
      raiz.style.setProperty('--km-zoom', String(valor / 100));
    }
    raiz.classList.toggle('km-zoom-reducido', valor < NORMAL);
    medirFactor();
    if (guardar) { try { localStorage.setItem(CLAVE, String(valor)); } catch (e) { /* sin localStorage: no se guarda */ } }
    pintarControles();
    revisarBarraLuego();
    if (cambio || guardar) document.dispatchEvent(new CustomEvent('km:tamano', { detail: { valor } }));
  }

  document.addEventListener('input', e => {
    const r = e.target.closest && e.target.closest('[data-km-tamano] .km-tamano-rango');
    if (r) aplicar(r.value, true);
  });
  document.addEventListener('change', e => {
    const r = e.target.closest && e.target.closest('[data-km-tamano] .km-tamano-rango');
    if (r) aplicar(r.value, true);
  });
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-km-tamano] .km-tamano-restablecer');
    if (b) aplicar(NORMAL, true);
  });

  // HTML del control (los textos y la barra; el contenedor lo pone quien lo usa)
  function controlHTML(id) {
    return `<span class="km-tamano-etq" aria-hidden="true">A−</span>
      <input type="range" class="km-tamano-rango"${id ? ` id="${id}"` : ''} min="${MIN}" max="${MAX}" step="${PASO}" value="${valor}" aria-label="Tamaño de la interfaz" aria-valuetext="${valor} %">
      <span class="km-tamano-etq km-tamano-etq-grande" aria-hidden="true">A+</span>
      <span class="km-tamano-valor" aria-hidden="true">${valor} %</span>
      <button type="button" class="btn btn-ghost km-tamano-restablecer">Restablecer</button>`;
  }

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
    b.setAttribute('aria-controls', 'tamanoPopover');
    acciones.insertBefore(b, document.getElementById('btnModoTablet') || null);
    const pop = document.createElement('div');
    pop.id = 'tamanoPopover';
    pop.className = 'tamano-popover';
    pop.setAttribute('role', 'group');
    pop.setAttribute('aria-label', 'Tamaño de la interfaz');
    pop.setAttribute('data-km-tamano', '');
    pop.hidden = true;
    pop.innerHTML = `<span class="km-tamano-titulo">Tamaño</span>${controlHTML('tamanoPopoverRango')}`;
    document.body.appendChild(pop);
    const cerrar = () => { pop.hidden = true; b.setAttribute('aria-expanded', 'false'); };
    b.addEventListener('click', e => {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
      b.setAttribute('aria-expanded', String(!pop.hidden));
    });
    document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== b) cerrar(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) cerrar(); });
    // si se sale del modo tablet, se cierra
    new MutationObserver(() => { if (!document.body.classList.contains('modo-tablet')) cerrar(); })
      .observe(document.body, { attributes: true, attributeFilter: ['class'] });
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

  // ---- Configuración ----
  const conf = document.getElementById('configTamano');
  if (conf) conf.innerHTML = controlHTML('configTamanoRango');

  aplicar(valor, false);
  pintarControles();

  window.kmTamano = {
    MIN, MAX, PASO, NORMAL,
    valor: () => valor,
    escala: () => factor,  // para pasar medidas de getBoundingClientRect (en pantalla) a px de CSS
    aplicar: v => aplicar(v, true),
    controlHTML,
  };
})();
