// =========================================================
//  MENÚ "AYUDA" + RECORRIDO GUIADO
//  JavaScript propio, sin librerías. No toca nada de app.js: para cambiar de pestaña usa el
//  mismo botón .tab-btn que usa la app (su propio listener hace todo el trabajo).
//
//  Reglas importantes:
//  - El recorrido NUNCA arranca solo. Solo se abre desde Ayuda → Recorrido guiado.
//  - No se guarda nada de "ya lo vio" (ni localStorage, ni cookies, ni Supabase).
//  - Mientras está abierto, una capa transparente captura todos los clics y el teclado,
//    así no se puede editar nada de la app por debajo.
// =========================================================
(function () {
  'use strict';

  // ---------------- pasos ----------------
  // vista: pestaña (data-view del .tab-btn) que se activa antes del paso; null = no cambia.
  // objetivo: selector del elemento que se ilumina.
  const PASOS = [
    {
      vista: null, objetivo: '.topbar-brand',
      titulo: 'Te damos la bienvenida',
      texto: () => `Este recorrido te muestra lo principal de la app en ${pasos.length} pasos. Avanza con «Siguiente» o con las flechas del teclado.`,
    },
    {
      vista: null, objetivo: 'nav.tabs',
      titulo: () => gruposVisibles() > 1 ? 'Las pestañas en dos grupos' : 'Tus pestañas de trabajo',
      texto: () => textoGrupos(),
    },
    {
      vista: 'caja', objetivo: '#view-caja .caja-toolbar',
      titulo: 'Vende rápido en la Caja',
      texto: 'Toca un producto para sumarlo; clic derecho (o mantenlo presionado en tablet) para restar uno. Después cobra con un botón; al cobrar sale la nota de entrega numerada para imprimir. Con «Elegir productos» decides qué se vende hoy y con «Consultar precios» buscas un precio sin salir de la venta.',
    },
    {
      vista: 'caja', objetivo: '#cajaBtnElegir',
      titulo: 'Vende agua, sodas y paquetes',
      texto: 'Además de tus recetas, en «Elegir productos» activas la reventa y los extras (agua, sodas, leche extra, empaque) para venderlos en la Caja. Los paquetes (por ejemplo, un desayuno para un evento) se venden desde Pedidos, y la app te avisa si superas su cupo.',
    },
    {
      vista: 'pedidos', objetivo: '#btnNuevoPedido',
      titulo: 'Registra tus pedidos',
      texto: 'Anota cada pedido o encargo para un evento con cliente, fecha de entrega y platos. Si te dejan un adelanto, anótalo como pago inicial.',
    },
    {
      vista: 'pedidos', objetivo: '#btnPendientesCobro',
      titulo: 'Cobra en partes',
      texto: 'Cada pedido guarda sus pagos: ves Total, Pagado y Saldo, y registras adelantos con «💵 Cobrar». «Pendientes de cobro» muestra solo los que deben; elige un evento para ver su producción y sus deudores.',
    },
    {
      vista: 'pedidos', objetivo: '#tablaPedidos',
      titulo: 'Sigue cobro y preparación',
      texto: 'En la tabla, Preparación y Entrega se cambian con un clic, sin abrir el pedido; el Pago se calcula solo con los pagos registrados. Así sabes qué falta preparar, entregar y cobrar.',
    },
    {
      vista: 'pedidos', objetivo: '#tablaPedidos th[data-sort="cancelado"]', roles: ['administrador', 'cajero', 'cajero_cocina'],
      titulo: 'Anula en vez de borrar',
      texto: () => 'Si un pedido o un pago se anotó mal, no se borra: toca «Anular pedido» o, dentro del pedido, «Anular pago», y escribe el motivo (es obligatorio). Queda marcado como ANULADO y deja de contar en totales y saldos. '
        + (window.kmRoles && window.kmRoles.rol() === 'administrador'
          ? 'Solo tú, como administrador, puedes reactivar un pedido anulado o eliminar algo para siempre desde la Papelera.'
          : 'Solo el administrador puede reactivar un pedido anulado o eliminar algo para siempre.'),
    },
    {
      vista: 'calendario', objetivo: '#calendarioGrid',
      titulo: 'Calendario de entregas',
      texto: 'Cada día muestra cuántos pedidos se entregan y los eventos programados. Toca un día para ver sus pedidos.',
    },
    {
      vista: 'clientes', objetivo: '#tablaClientes',
      titulo: 'Conoce a tus clientes',
      texto: 'Tu lista de clientes con cuántos pedidos hicieron y cuánto compraron en total. El ícono de historial muestra todos sus pedidos.',
    },
    {
      vista: 'insumos', objetivo: '#btnNuevoInsumo',
      titulo: 'Carga tus insumos',
      texto: 'Empieza por aquí: cada ingrediente que compras, con su unidad, precio y merma. Ese precio es la base de todos los costos de tus recetas.',
    },
    {
      vista: 'insumos', objetivo: '#btnVigenciaInsumos',
      titulo: 'Revisa la vigencia de precios',
      texto: 'Cada precio guarda desde cuándo rige. 🟠 Viejo: más de 30 días o sin fecha; 🔴 Vencido: pasó su «Vigente hasta». Con «Precios por revisar» ves solo esos y, en cada insumo, «Confirmar precio vigente» deja la fecha en hoy. La app solo avisa: nunca cambia un precio.',
    },
    {
      vista: 'insumos', objetivo: '#tablaInsumos',
      titulo: 'Tu lista de insumos',
      texto: 'Aquí ves todos tus insumos; búscalos o fíltralos por categoría. Con los íconos de Acciones los editas o ves su historial de precios.',
    },
    {
      vista: 'recetas', objetivo: '#btnNuevaReceta',
      titulo: 'Arma tus recetas',
      texto: 'Cada receta es un plato: eliges sus ingredientes, porciones y otros costos. La app calcula el costo por porción, el precio según el recargo sobre el costo que elijas y el margen sobre el precio.',
    },
    {
      vista: 'compras', objetivo: '#tablaCarritoConsolidado',
      titulo: 'Planifica tus compras',
      texto: 'Desde una receta usa «🧮 Calcular compra» y agrégala al carrito. Aquí se suman los insumos de todos los platos; anota lo que pagaste o te cotizaron y ves cómo cambia el costo. Al «Finalizar compra» eliges qué precios actualizar.',
    },
    {
      vista: 'finanzas', objetivo: '#subtabsFinanzas',
      titulo: 'Finanzas del negocio',
      texto: 'Resumen, jornadas y eventos, gastos, capital y rentabilidad. Te muestra cuánto ganas de verdad y qué plato te deja más.',
    },
    {
      vista: 'produccion', objetivo: '#subtabsProduccion',
      titulo: 'Arma paquetes y reventa',
      texto: 'En Producción cargas lo que compras para revender o empacar, y armas paquetes (por ejemplo, para un evento) con tus productos y los de reventa. Ves el costo, el margen sobre el precio y un precio sugerido. El costo de un extra puede salir de un insumo (por ejemplo, 120 ml de leche): si cambias el precio del insumo, se actualiza solo. Solo la ve el administrador.',
    },
    {
      vista: 'produccion', objetivo: '#subtabsProduccion [data-prodview="planes"]',
      titulo: 'Planifica fechas especiales',
      texto: 'En Producción › Planes armas lo que vas a producir para una fecha (panetón, desayunos, Día de la Madre): costo, ingreso y margen del plan, y la lista de compras con todos los ingredientes. Cuando lo apruebas, queda guardado tal cual.',
    },
    {
      vista: 'usuarios', objetivo: '#btnNuevoUsuario',
      titulo: 'Administra usuarios y funciones',
      texto: 'Crea usuarios y asígnales una función: administrador, cajero o cocina. Desde aquí también cambias su función, los desactivas o les cambias la contraseña.',
    },
    {
      vista: 'actividad', objetivo: '#view-actividad .actividad-filtros',
      titulo: 'Mira la actividad',
      texto: 'Aquí ves qué se hizo y quién lo hizo: lo creado, editado, anulado (con su motivo), reactivado, enviado a la papelera, restaurado y eliminado. Filtra por fecha, persona, acción y tipo. Solo la ve el administrador.',
    },
    {
      vista: null, objetivo: '#btnAbrirDatos',
      titulo: 'Respalda tus datos',
      texto: 'En «Data» descargas una copia de todo en JSON, Excel o CSV, y puedes volver a cargarla desde un archivo JSON.',
    },
    {
      vista: null, objetivo: '.cuenta-icono-wrap',
      titulo: 'Tu cuenta y apariencia',
      texto: 'En tu foto cambias tus datos y tu contraseña, o cierras sesión. El engranaje ⚙ junto al nombre elige tema claro, oscuro o automático.',
    },
    {
      vista: null, objetivo: '#btnAyuda',
      titulo: 'Vuelve a ver esta guía',
      texto: 'Cuando quieras, abre «Guía» para repetir este recorrido o leer el manual completo. Cada sección tiene además su propio botón ❓ Ayuda.',
    },
  ];

  // pasos que se muestran en este recorrido: solo los que el rol del usuario puede ver
  let pasos = PASOS;

  // paso 2: describe las pestañas que este usuario realmente tiene, por grupo
  function textoGrupos() {
    const partes = [];
    document.querySelectorAll('nav.tabs .tab-grupo').forEach(g => {
      if (!visible(g)) return;
      const titulo = (g.querySelector('.tab-grupo-titulo') || {}).textContent || '';
      const nombres = [...g.querySelectorAll('.tab-btn')].filter(visible).map(b => b.childNodes[0].textContent.trim().replace(/^\S+\s/, ''));
      if (!nombres.length) return;
      const lista = nombres.length > 1 ? nombres.slice(0, -1).join(', ') + ' y ' + nombres[nombres.length - 1] : nombres[0];
      const para = /operaci/i.test(titulo) ? 'para el día a día' : 'para organizar y costear tu negocio';
      partes.push(`${titulo} (${lista}) es ${para}.`);
    });
    return partes.length > 1 ? 'Tus pestañas están en dos grupos. ' + partes.join(' ') : 'Estas son tus pestañas. ' + (partes[0] || '');
  }

  // ¿el elemento se ve? Se ignora que su pestaña esté cerrada (eso se resuelve al activarla):
  // solo cuenta lo que oculta el rol o el propio elemento.
  function visible(el) {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (n.hidden) return false;
      const cs = getComputedStyle(n);
      if (cs.display === 'none' && !(n.classList.contains('view') && !n.classList.contains('active') && rolPermiteVista(n))) return false;
      if (cs.visibility === 'hidden' && n.tagName !== 'MAIN') return false;
    }
    return true;
  }
  function rolPermiteVista(seccion) {
    const v = seccion.id.replace(/^view-/, '');
    return !window.kmRoles || window.kmRoles.puede(v);
  }
  function pasoDisponible(p) {
    if (p.roles && window.kmRoles && !p.roles.includes(window.kmRoles.rol())) return false;
    if (p.vista) {
      const tab = document.querySelector('.tab-btn[data-view="' + p.vista + '"]');
      if (!tab || !visible(tab)) return false;
    }
    const el = document.querySelector(p.objetivo);
    return !!el && visible(el);
  }
  function gruposVisibles() { return [...document.querySelectorAll('nav.tabs .tab-grupo')].filter(visible).length; }
  function tituloDe(p) { return typeof p.titulo === 'function' ? p.titulo() : p.titulo; }
  function textoDe(p) { return typeof p.texto === 'function' ? p.texto() : p.texto; }
  function renderPuntos() {
    const puntos = globo.querySelector('#tourPuntos');
    puntos.innerHTML = '';
    pasos.forEach((p, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'tour-punto';
      d.setAttribute('aria-label', 'Ir al paso ' + (i + 1) + ': ' + tituloDe(p));
      d.title = (i + 1) + '. ' + tituloDe(p);
      d.addEventListener('click', () => irA(i));
      puntos.appendChild(d);
    });
  }

  const ESPERA_MEDICION_MS = 380; // después del desplazamiento suave (350-400 ms)
  const MARGEN = 12;              // distancia mínima del cuadrito a los bordes de la ventana
  const RELLENO_FOCO = 6;         // aire alrededor del elemento iluminado

  // ---------------- menú Guía (botón #btnAyuda de la barra) ----------------
  const btnAyuda = document.getElementById('btnAyuda');
  const menu = document.getElementById('menuAyuda');
  const opcionRecorrido = document.getElementById('ayudaOpcionRecorrido');
  const opcionManual = document.getElementById('ayudaOpcionManual');

  function abrirMenu() {
    menu.hidden = false;
    btnAyuda.setAttribute('aria-expanded', 'true');
  }
  function cerrarMenu() {
    menu.hidden = true;
    btnAyuda.setAttribute('aria-expanded', 'false');
  }
  if (btnAyuda && menu) {
    btnAyuda.addEventListener('click', e => {
      e.stopPropagation();
      if (menu.hidden) abrirMenu(); else cerrarMenu();
    });
    document.addEventListener('click', e => {
      if (!menu.hidden && !menu.contains(e.target) && e.target !== btnAyuda) cerrarMenu();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !menu.hidden) { cerrarMenu(); btnAyuda.focus(); }
    });
    opcionManual.addEventListener('click', () => cerrarMenu()); // el <a target=_blank> abre el PDF solo
    opcionRecorrido.addEventListener('click', () => { cerrarMenu(); abrir(0); });
  }

  // ---------------- recorrido ----------------
  let capa = null, foco = null, globo = null;
  let indice = 0;
  let abierto = false;
  let temporizador = null;
  let vistaOriginal = null;
  let scrollOriginal = 0;
  let focoPrevio = null;

  function vistaActiva() {
    const b = document.querySelector('.tab-btn.active');
    return b ? b.dataset.view : null;
  }
  function activarVista(vista) {
    if (!vista || vistaActiva() === vista) return;
    const b = document.querySelector('.tab-btn[data-view="' + vista + '"]');
    if (b) b.click(); // mismo listener que usa la app al tocar la pestaña
  }
  function cerrarModalesAbiertos() {
    document.querySelectorAll('.modal-backdrop').forEach(m => { if (!m.hidden) m.hidden = true; });
  }

  function crearDOM() {
    capa = document.createElement('div');
    capa.className = 'tour-capa';
    capa.setAttribute('data-tour', '');

    foco = document.createElement('div');
    foco.className = 'tour-foco';

    globo = document.createElement('div');
    globo.className = 'tour-globo';
    globo.setAttribute('role', 'dialog');
    globo.setAttribute('aria-modal', 'true');
    globo.setAttribute('aria-labelledby', 'tourTitulo');
    globo.setAttribute('aria-describedby', 'tourTexto');
    globo.innerHTML =
      '<div class="tour-contador" id="tourContador"></div>' +
      '<h3 class="tour-titulo" id="tourTitulo"></h3>' +
      '<p class="tour-texto" id="tourTexto"></p>' +
      '<div class="tour-puntos" id="tourPuntos"></div>' +
      '<div class="tour-botones">' +
        '<button type="button" class="btn btn-ghost btn-sm tour-saltar" id="tourSaltar">Saltar guía</button>' +
        '<span class="tour-botones-nav">' +
          '<button type="button" class="btn btn-ghost btn-sm" id="tourAnterior">← Anterior</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="tourSiguiente">Siguiente →</button>' +
        '</span>' +
      '</div>';

    capa.appendChild(foco);
    capa.appendChild(globo);

    globo.querySelector('#tourSaltar').addEventListener('click', () => cerrar());
    globo.querySelector('#tourAnterior').addEventListener('click', () => irA(indice - 1));
    globo.querySelector('#tourSiguiente').addEventListener('click', () => {
      if (indice >= pasos.length - 1) cerrar(); else irA(indice + 1);
    });

    // la capa se traga cualquier clic/toque fuera del cuadrito: no se puede tocar la app
    ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'touchstart'].forEach(tipo => {
      capa.addEventListener(tipo, e => {
        if (globo.contains(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
      }, { passive: false });
    });
  }

  function abrir(desde) {
    if (abierto) return;
    // con la pantalla de login visible no tiene sentido (y taparía el login)
    const overlayLogin = document.getElementById('authOverlay');
    if (overlayLogin && !overlayLogin.hidden) return;

    cerrarModalesAbiertos();
    if (!capa) crearDOM();
    vistaOriginal = vistaActiva();
    scrollOriginal = window.scrollY;
    focoPrevio = document.activeElement;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

    document.body.appendChild(capa);
    document.body.classList.add('tour-activo');
    abierto = true;
    document.addEventListener('keydown', alTeclear, true);
    window.addEventListener('resize', alCambiarTamano);
    window.addEventListener('scroll', alDesplazar, true);
    pasos = PASOS.filter(pasoDisponible);
    renderPuntos();
    irA(desde || 0);
  }

  function cerrar() {
    if (!abierto) return;
    abierto = false;
    clearTimeout(temporizador);
    document.removeEventListener('keydown', alTeclear, true);
    window.removeEventListener('resize', alCambiarTamano);
    window.removeEventListener('scroll', alDesplazar, true);
    if (capa && capa.parentNode) capa.parentNode.removeChild(capa);
    document.body.classList.remove('tour-activo');
    if (vistaOriginal) activarVista(vistaOriginal);
    window.scrollTo(0, scrollOriginal);
    if (btnAyuda) btnAyuda.focus();
    else if (focoPrevio && focoPrevio.focus) focoPrevio.focus();
  }

  function objetivoActual() {
    return document.querySelector(pasos[indice].objetivo);
  }

  function irA(i) {
    if (i < 0 || i >= pasos.length) return;
    indice = i;
    const paso = pasos[i];
    activarVista(paso.vista);

    globo.querySelector('#tourContador').textContent = 'Paso ' + (i + 1) + ' de ' + pasos.length;
    globo.querySelector('#tourTitulo').textContent = tituloDe(paso);
    globo.querySelector('#tourTexto').textContent = textoDe(paso);
    const ant = globo.querySelector('#tourAnterior');
    const sig = globo.querySelector('#tourSiguiente');
    ant.disabled = i === 0;
    sig.textContent = i === pasos.length - 1 ? 'Terminar' : 'Siguiente →';
    globo.querySelectorAll('.tour-punto').forEach((d, k) => {
      d.classList.toggle('activo', k === i);
      d.setAttribute('aria-current', k === i ? 'step' : 'false');
    });

    // mientras se desplaza, se oculta el cuadrito y se mide recién cuando terminó
    capa.classList.add('tour-midiendo');
    const el = objetivoActual();
    if (el) {
      const r = el.getBoundingClientRect();
      const fueraDeVista = r.top < cabeceraFija() || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth;
      if (fueraDeVista) el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      posicionar();
      capa.classList.remove('tour-midiendo');
      sig.focus({ preventScroll: true });
    }, ESPERA_MEDICION_MS);
  }

  // alto de lo que queda pegado arriba (barra + pestañas), para no dejar el objetivo debajo
  function cabeceraFija() {
    const tabs = document.querySelector('nav.tabs');
    return tabs ? Math.max(0, tabs.getBoundingClientRect().bottom) : 0;
  }

  function posicionar() {
    if (!abierto) return;
    // todo en px de CSS: con el tamaño de la interfaz (js/tamano.js, zoom) getBoundingClientRect e
    // innerHeight dan px de pantalla; se dividen por la escala (a 100 %, por 1)
    const z = window.kmTamano ? window.kmTamano.escala() : 1;
    const enCss = q => ({ left: q.left / z, top: q.top / z, right: q.right / z, bottom: q.bottom / z, width: q.width / z, height: q.height / z });
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight / z;
    const el = objetivoActual();

    // --- recuadro iluminado (siempre con tamaño, recortado a la ventana) ---
    let r = el ? enCss(el.getBoundingClientRect()) : null;
    let x1, y1, x2, y2;
    if (r && r.width > 0 && r.height > 0) {
      x1 = Math.max(4, r.left - RELLENO_FOCO);
      y1 = Math.max(4, r.top - RELLENO_FOCO);
      x2 = Math.min(vw - 4, r.right + RELLENO_FOCO);
      y2 = Math.min(vh - 4, r.bottom + RELLENO_FOCO);
    }
    if (x1 === undefined || x2 - x1 < 8 || y2 - y1 < 8) {
      // objetivo invisible o fuera de pantalla: un recuadro chico centrado, nunca de tamaño cero
      x1 = vw / 2 - 40; x2 = vw / 2 + 40; y1 = vh / 2 - 20; y2 = vh / 2 + 20;
    }
    foco.style.left = x1 + 'px';
    foco.style.top = y1 + 'px';
    foco.style.width = (x2 - x1) + 'px';
    foco.style.height = (y2 - y1) + 'px';

    // --- cuadrito: abajo, arriba, a un costado o, si nada entra, sobre el recuadro ---
    globo.style.maxWidth = Math.min(360, vw - MARGEN * 2) + 'px';
    globo.style.maxHeight = (vh - MARGEN * 2) + 'px';
    const g = enCss(globo.getBoundingClientRect());
    const gw = g.width, gh = g.height;
    const sep = 12;
    let left, top;
    const centroX = (x1 + x2) / 2 - gw / 2;

    if (y2 + sep + gh <= vh - MARGEN) {            // abajo
      top = y2 + sep; left = centroX;
    } else if (y1 - sep - gh >= MARGEN) {          // arriba
      top = y1 - sep - gh; left = centroX;
    } else if (x2 + sep + gw <= vw - MARGEN) {     // derecha
      left = x2 + sep; top = (y1 + y2) / 2 - gh / 2;
    } else if (x1 - sep - gw >= MARGEN) {          // izquierda
      left = x1 - sep - gw; top = (y1 + y2) / 2 - gh / 2;
    } else {                                       // no entra al lado: abajo de la ventana, encima
      left = centroX; top = vh - MARGEN - gh;
    }
    left = Math.min(Math.max(MARGEN, left), vw - MARGEN - gw);
    top = Math.min(Math.max(MARGEN, top), vh - MARGEN - gh);
    globo.style.left = Math.round(left) + 'px';
    globo.style.top = Math.round(top) + 'px';
  }

  let rafPendiente = false;
  function reposicionarPronto() {
    if (rafPendiente) return;
    rafPendiente = true;
    requestAnimationFrame(() => { rafPendiente = false; posicionar(); });
  }
  function alCambiarTamano() { reposicionarPronto(); }
  function alDesplazar() { if (!capa.classList.contains('tour-midiendo')) reposicionarPronto(); }

  function alTeclear(e) {
    if (!abierto) return;
    const enGlobo = globo.contains(e.target);
    const k = e.key;
    if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); return; }
    if (k === 'ArrowRight') {
      e.preventDefault(); e.stopPropagation();
      if (indice >= pasos.length - 1) cerrar(); else irA(indice + 1);
      return;
    }
    if (k === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); irA(indice - 1); return; }
    if (k === 'Enter') {
      // si el foco está en un botón del cuadrito, el Enter lo activa a él (sin avanzar dos veces)
      if (enGlobo && e.target.tagName === 'BUTTON' && e.target.id !== 'tourSiguiente') return;
      e.preventDefault(); e.stopPropagation();
      if (indice >= pasos.length - 1) cerrar(); else irA(indice + 1);
      return;
    }
    if (k === 'Tab') {
      // el foco no sale del cuadrito
      const foc = Array.from(globo.querySelectorAll('button:not([disabled])'));
      if (!foc.length) return;
      const pos = foc.indexOf(document.activeElement);
      e.preventDefault(); e.stopPropagation();
      const sig = e.shiftKey ? (pos <= 0 ? foc.length - 1 : pos - 1) : (pos + 1) % foc.length;
      foc[sig].focus();
      return;
    }
    // cualquier otra tecla fuera del cuadrito no llega a la app (no se puede escribir nada)
    if (!enGlobo || k.length === 1 || k === 'Backspace' || k === 'Delete') {
      e.preventDefault(); e.stopPropagation();
    }
  }

  // si la sesión se cierra (o vence) con el recorrido abierto, se cierra junto con el menú
  const overlayLogin = document.getElementById('authOverlay');
  if (overlayLogin && window.MutationObserver) {
    new MutationObserver(() => {
      if (!overlayLogin.hidden) { cerrarMenu(); if (abierto) cerrar(); }
    }).observe(overlayLogin, { attributes: true, attributeFilter: ['hidden'] });
  }

  // para depurar desde la consola; no se usa para arrancar nada solo
  window.kmRecorrido = { abrir: () => abrir(0), cerrar: cerrar, estaAbierto: () => abierto, pasos: () => pasos.length };
})();
