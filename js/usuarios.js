// =========================================================
//  USUARIOS Y FUNCIONES (solo administrador)
//  Todo pasa por la función de Supabase "gestionar-usuarios":
//    supabaseClient.functions.invoke('gestionar-usuarios', { body: { accion, ... } })
//  Acciones: listar; crear {email, nickname, password, nombre, rol}; cambiar_rol {user_id, rol};
//  estado {user_id, activo}; resetear_clave {user_id, password}; editar {user_id, nombre, nickname}.
//  Respuestas: { ok: true, ... } o { error }: el error se muestra tal cual.
//  Las contraseñas solo viven en el campo mientras se escriben: no se guardan, no se muestran
//  en la tabla y nunca se escriben en la consola ni en el almacenamiento del navegador.
// =========================================================
(function () {
  'use strict';

  const vista = document.getElementById('view-usuarios');
  if (!vista) return;

  const ROLES = [
    { valor: 'administrador', etiqueta: 'Administrador', explica: 'Ve y maneja todo: Caja, Pedidos, Calendario, Clientes, Insumos, Recetas, Compras, Finanzas, Producción, Data, Actividad y esta pantalla de usuarios. Es el único que reactiva pedidos anulados y elimina para siempre.' },
    { valor: 'cajero', etiqueta: 'Cajero', explica: 'Vende en la Caja (con Elegir productos, Consultar precios y Cierre del día), crea, cobra y entrega Pedidos, anula pagos y pedidos con motivo, y usa Clientes y Calendario. No ve costos, márgenes ni precios de compra.' },
    { valor: 'cajero_cocina', etiqueta: 'Cajero y cocina', explica: 'Atiende la caja y también prepara pedidos: cobra, anula pagos y pedidos con motivo, cambia la preparación, ve las comandas y cómo se prepara cada receta. No ve costos ni finanzas.' },
    { valor: 'cocina', etiqueta: 'Cocina', explica: 'Ve los Pedidos y solo cambia su Preparación; consulta el Calendario y las Recetas (nombre, foto, ingredientes y preparación), sin costos ni márgenes.' },
  ];
  const ETIQUETA = Object.fromEntries(ROLES.map(r => [r.valor, r.etiqueta]));
  // nombre de usuario (al crear y al editar): de 3 a 30 entre minúsculas, números, punto, guion y guion bajo
  const RE_NICK = /^[a-z0-9._-]{3,30}$/;
  const MSJ_NICK = 'El nombre de usuario debe tener de 3 a 30 caracteres: letras minúsculas, números, punto, guion o guion bajo.';

  let usuarios = [];
  let cargando = false;

  // ---------------- utilidades ----------------
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function aviso(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3500);
  }
  function fechaHora(v) {
    if (!v) return 'Nunca';
    const d = new Date(v);
    if (isNaN(d)) return '—';
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // llamada a la función; devuelve los datos o lanza un Error con el mensaje tal cual
  async function llamar(accion, campos) {
    const { data, error } = await window.supabaseClient.functions.invoke('gestionar-usuarios', { body: { accion, ...(campos || {}) } });
    if (error) {
      let mensaje = error.message || 'No se pudo completar la acción.';
      try {
        const ctx = error.context;
        if (ctx && typeof ctx.json === 'function') {
          const j = await ctx.clone().json();
          if (j && j.error) mensaje = j.error;
        }
      } catch (e) { /* respuesta sin JSON: queda el mensaje general */ }
      throw new Error(mensaje);
    }
    if (data && data.error) throw new Error(data.error);
    return data || {};
  }
  // "listar" puede traer la lista con distintos nombres de campo: se normaliza acá
  function normalizar(u) {
    return {
      id: u.user_id || u.id,
      nombre: u.nombre || '',
      nickname: u.nickname || u.usuario || u.username || '',
      email: u.email || u.correo || '',
      rol: u.rol || '',
      activo: u.activo !== false,
      ultimoIngreso: u.ultimo_ingreso || u.last_sign_in_at || u.ultimoIngreso || null,
    };
  }

  // ---------------- estructura ----------------
  vista.innerHTML = `
    <div class="view-toolbar usuarios-toolbar">
      <h2 class="caja-titulo">👥 Usuarios y funciones</h2>
      <button type="button" class="btn btn-primary" id="btnNuevoUsuario">+ Nuevo usuario</button>
      <button type="button" class="btn btn-ghost empuja-derecha" id="btnRecargarUsuarios">↻ Actualizar</button>
    </div>
    <div class="usuarios-roles" aria-label="Qué puede hacer cada rol">
      ${ROLES.map(r => `<div class="usuarios-rol-card"><span class="rol-chip" data-rol="${r.valor}">${r.etiqueta}</span><p>${esc(r.explica)}</p></div>`).join('')}
    </div>
    <p class="usuarios-error" id="usuariosError" role="alert" hidden></p>
    <div class="table-wrap usuarios-tabla-wrap">
      <table class="data-table" id="tablaUsuarios">
        <thead><tr><th>Nombre</th><th>Usuario</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Último ingreso</th><th class="col-actions">Acciones</th></tr></thead>
        <tbody id="tbodyUsuarios"></tbody>
      </table>
      <p class="empty-state" id="emptyUsuarios" hidden></p>
    </div>
  `;

  function crearModal(id, titulo, cuerpo, pie) {
    const m = document.createElement('div');
    m.className = 'modal-backdrop';
    m.id = id;
    m.hidden = true;
    m.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="${id}Titulo">
        <div class="modal-header"><h2 id="${id}Titulo">${titulo}</h2>
          <button type="button" class="btn btn-ghost btn-sm" data-usuarios-cerrar="${id}" aria-label="Cerrar">✕</button></div>
        <form id="${id}Form" class="usuarios-form" novalidate>${cuerpo}
          <div class="modal-footer">${pie}</div>
        </form>
      </div>`;
    document.body.appendChild(m);
    m.querySelectorAll('[data-usuarios-cerrar]').forEach(b => b.addEventListener('click', () => cerrarModal(id)));
    return m;
  }
  function abrirModal(id) { document.getElementById(id).hidden = false; }
  function cerrarModal(id) {
    const m = document.getElementById(id);
    m.hidden = true;
    // las contraseñas no quedan en el campo al cerrar
    m.querySelectorAll('input[type="password"], input[data-clave]').forEach(i => { i.value = ''; i.type = 'password'; });
    m.querySelectorAll('[data-toggle-password]').forEach(b => { b.textContent = '👁'; b.title = 'Mostrar contraseña'; b.setAttribute('aria-label', 'Mostrar contraseña'); });
    // el mensaje de error no queda para la próxima vez que se abra
    m.querySelectorAll('.auth-error').forEach(p => { p.hidden = true; p.textContent = ''; });
  }
  const campoClave = (id, etiqueta) => `
    <label for="${id}">${etiqueta}</label>
    <div class="password-field">
      <input type="password" id="${id}" data-clave autocomplete="new-password" minlength="8" required>
      <button type="button" class="btn-toggle-password" data-toggle-password="${id}" title="Mostrar contraseña" aria-label="Mostrar contraseña">👁</button>
    </div>
    <p class="field-note">Mínimo 8 caracteres.</p>`;

  crearModal('modalNuevoUsuario', '+ Nuevo usuario', `
      <div class="form-row"><label for="nuevoUsuarioNombre">Nombre</label>
        <input type="text" id="nuevoUsuarioNombre" class="sin-auto-mayuscula" autocomplete="off" autocapitalize="off" required placeholder="Ej: maria gomez"></div>
      <div class="form-row"><label for="nuevoUsuarioNick">Nombre de usuario</label>
        <input type="text" id="nuevoUsuarioNick" class="sin-auto-mayuscula" autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="Ej: maria.gomez">
        <p class="field-note">De 3 a 30 caracteres: letras minúsculas, números, punto, guion o guion bajo.</p></div>
      <div class="form-row"><label for="nuevoUsuarioEmail">Correo</label>
        <input type="email" id="nuevoUsuarioEmail" class="sin-auto-mayuscula" autocomplete="off" autocapitalize="off" required placeholder="Ej: maria@correo.com"></div>
      <div class="form-row">${campoClave('nuevoUsuarioClave', 'Contraseña inicial')}</div>
      <div class="form-row"><label for="nuevoUsuarioRol">Rol</label>
        <select id="nuevoUsuarioRol">${ROLES.map(r => `<option value="${r.valor}"${r.valor === 'cajero' ? ' selected' : ''}>${r.etiqueta}</option>`).join('')}</select></div>
      <p class="auth-error" id="nuevoUsuarioError" role="alert" hidden></p>`,
    `<button type="button" class="btn btn-ghost" data-usuarios-cerrar="modalNuevoUsuario">Cancelar</button>
     <button type="submit" class="btn btn-primary" id="btnCrearUsuario">Crear usuario</button>`);

  crearModal('modalClaveUsuario', 'Cambiar contraseña', `
      <p id="claveUsuarioPara" class="usuarios-para"></p>
      <div class="form-row">${campoClave('claveUsuarioNueva', 'Nueva contraseña')}</div>
      <p class="auth-error" id="claveUsuarioError" role="alert" hidden></p>`,
    `<button type="button" class="btn btn-ghost" data-usuarios-cerrar="modalClaveUsuario">Cancelar</button>
     <button type="submit" class="btn btn-primary" id="btnGuardarClave">Guardar contraseña</button>`);

  crearModal('modalEditarUsuario', 'Editar usuario', `
      <p class="usuarios-para">Correo: <b id="editarUsuarioCorreo"></b></p>
      <div class="form-row"><label for="editarUsuarioNombre">Nombre</label>
        <input type="text" id="editarUsuarioNombre" class="sin-auto-mayuscula" autocomplete="off" autocapitalize="off" required placeholder="Ej: maria gomez"></div>
      <div class="form-row"><label for="editarUsuarioNick">Nombre de usuario</label>
        <input type="text" id="editarUsuarioNick" class="sin-auto-mayuscula" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Ej: maria.gomez">
        <p class="field-note">De 3 a 30 caracteres: letras minúsculas, números, punto, guion o guion bajo.</p></div>
      <p class="auth-error" id="editarUsuarioError" role="alert" hidden></p>`,
    `<button type="button" class="btn btn-ghost" data-usuarios-cerrar="modalEditarUsuario">Cancelar</button>
     <button type="submit" class="btn btn-primary" id="btnGuardarEdicion">Guardar cambios</button>`);

  // ---------------- tabla ----------------
  const tbody = document.getElementById('tbodyUsuarios');
  const errorEl = document.getElementById('usuariosError');
  function mostrarError(msg) { errorEl.textContent = msg; errorEl.hidden = !msg; }

  function render() {
    const vacio = document.getElementById('emptyUsuarios');
    if (cargando && !usuarios.length) { tbody.innerHTML = ''; vacio.textContent = 'Cargando usuarios...'; vacio.hidden = false; return; }
    vacio.hidden = usuarios.length > 0;
    vacio.textContent = 'No hay usuarios para mostrar.';
    const yo = window.SUPABASE_USER_ID;
    tbody.innerHTML = usuarios.map(u => `
      <tr data-usuario="${esc(u.id)}" class="${u.activo ? '' : 'usuario-inactivo'}">
        <td class="cell-nombre">${esc(u.nombre) || '<span class="cell-muted">—</span>'}${u.id === yo ? ' <span class="cell-muted">(tú)</span>' : ''}</td>
        <td>${esc(u.nickname) || '<span class="cell-muted">—</span>'}</td>
        <td>${esc(u.email)}</td>
        <td><select class="usuarios-rol-select" data-rol-de="${esc(u.id)}" aria-label="Rol de ${esc(u.nombre || u.email)}">
          ${ROLES.map(r => `<option value="${r.valor}"${r.valor === u.rol ? ' selected' : ''}>${r.etiqueta}</option>`).join('')}
          ${ETIQUETA[u.rol] ? '' : `<option value="" selected>Sin rol</option>`}
        </select></td>
        <td><span class="usuario-estado ${u.activo ? 'activo' : 'inactivo'}">${u.activo ? 'Activo' : 'Inactivo'}</span></td>
        <td class="cell-muted cell-nowrap">${fechaHora(u.ultimoIngreso)}</td>
        <td class="col-actions usuarios-acciones">
          <button type="button" class="btn btn-ghost btn-sm" data-editar-de="${esc(u.id)}">Editar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-estado-de="${esc(u.id)}">${u.activo ? 'Desactivar' : 'Activar'}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-clave-de="${esc(u.id)}">Cambiar contraseña</button>
        </td>
      </tr>`).join('');
  }

  async function cargar() {
    cargando = true;
    tbody.querySelectorAll('select, button').forEach(el => { el.disabled = true; });
    mostrarError('');
    render();
    try {
      const data = await llamar('listar');
      const lista = Array.isArray(data) ? data : (data.usuarios || data.data || data.lista || []);
      usuarios = lista.map(normalizar).sort((a, b) => (a.nombre || a.email).localeCompare(b.nombre || b.email));
    } catch (err) {
      console.error('Usuarios: no se pudo listar:', err.message);
      mostrarError(err.message);
    } finally {
      cargando = false;
      render();
    }
  }

  // cambiar rol
  tbody.addEventListener('change', async e => {
    const sel = e.target.closest('[data-rol-de]');
    if (!sel) return;
    const u = usuarios.find(x => x.id === sel.dataset.rolDe);
    if (!u || !sel.value) return;
    const anterior = u.rol;
    sel.disabled = true;
    try {
      const nuevoRol = sel.value;
      await llamar('cambiar_rol', { user_id: u.id, rol: nuevoRol });
      mostrarError('');
      await cargar(); // el aviso sale con la tabla ya actualizada
      aviso(`${u.nombre || u.email} ahora es ${ETIQUETA[nuevoRol]}`);
    } catch (err) {
      sel.value = anterior;
      mostrarError(err.message);
      aviso(err.message);
    } finally {
      sel.disabled = false;
    }
  });

  // activar / desactivar y cambiar contraseña
  let claveDe = null;
  let editarDe = null;
  let guardandoEdicion = false;
  tbody.addEventListener('click', async e => {
    const be = e.target.closest('[data-estado-de]');
    if (be) {
      const u = usuarios.find(x => x.id === be.dataset.estadoDe);
      if (!u) return;
      const activar = !u.activo;
      if (!activar && !confirm(`¿Desactivar a ${u.nombre || u.email}? No podrá iniciar sesión hasta que lo vuelvas a activar.`)) return;
      be.disabled = true;
      try {
        await llamar('estado', { user_id: u.id, activo: activar });
        mostrarError('');
        await cargar();
        aviso(`${u.nombre || u.email} quedó ${activar ? 'activo' : 'inactivo'}`);
      } catch (err) {
        mostrarError(err.message);
        aviso(err.message);
        be.disabled = false;
      }
      return;
    }
    const bed = e.target.closest('[data-editar-de]');
    if (bed) {
      const u = usuarios.find(x => x.id === bed.dataset.editarDe);
      if (!u) return;
      editarDe = u;
      document.getElementById('editarUsuarioCorreo').textContent = u.email || '—';
      document.getElementById('editarUsuarioNombre').value = u.nombre || '';
      document.getElementById('editarUsuarioNick').value = (u.nickname || '').toLowerCase();
      document.getElementById('editarUsuarioError').hidden = true;
      abrirModal('modalEditarUsuario');
      document.getElementById('editarUsuarioNombre').focus();
      return;
    }
    const bc = e.target.closest('[data-clave-de]');
    if (bc) {
      const u = usuarios.find(x => x.id === bc.dataset.claveDe);
      if (!u) return;
      claveDe = u;
      document.getElementById('claveUsuarioPara').textContent = `Usuario: ${u.nombre || ''} (${u.email})`;
      document.getElementById('claveUsuarioError').hidden = true;
      abrirModal('modalClaveUsuario');
      document.getElementById('claveUsuarioNueva').focus();
    }
  });

  // ---- editar nombre y nombre de usuario ----
  const inputNickEditar = document.getElementById('editarUsuarioNick');
  // nombre de usuario a minúsculas mientras escribes, sin mover el cursor (Nuevo y Editar)
  ['editarUsuarioNick', 'nuevoUsuarioNick'].forEach(id => {
    const input = document.getElementById(id);
    input.addEventListener('input', () => {
      const ini = input.selectionStart, fin = input.selectionEnd;
      const v = input.value.toLowerCase();
      if (v !== input.value) { input.value = v; try { input.setSelectionRange(ini, fin); } catch (e) {} }
    });
  });
  function bloquearPantalla(bloquear) {
    // mientras se guarda no se puede tocar otra acción (tabla, Nuevo usuario, Actualizar ni la ventana)
    tbody.querySelectorAll('select, button').forEach(el => { el.disabled = bloquear; });
    ['btnNuevoUsuario', 'btnRecargarUsuarios'].forEach(id => { document.getElementById(id).disabled = bloquear; });
    document.querySelectorAll('#modalEditarUsuario button, #modalEditarUsuario input').forEach(el => { el.disabled = bloquear; });
  }
  document.getElementById('modalEditarUsuarioForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (guardandoEdicion || !editarDe) return; // un doble clic no envía dos veces
    const err = document.getElementById('editarUsuarioError');
    const nombre = document.getElementById('editarUsuarioNombre').value.trim();
    const nickname = inputNickEditar.value.trim().toLowerCase();
    let problema = '';
    if (!nombre) problema = 'Escribe el nombre.';
    else if (!RE_NICK.test(nickname)) problema = MSJ_NICK;
    if (problema) { err.textContent = problema; err.hidden = false; return; }
    err.hidden = true;
    guardandoEdicion = true;
    const u = editarDe;
    const btn = document.getElementById('btnGuardarEdicion');
    btn.textContent = 'Guardando...';
    bloquearPantalla(true);
    let ok = false;
    try {
      await llamar('editar', { user_id: u.id, nombre, nickname });
      ok = true;
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      guardandoEdicion = false;
      btn.textContent = 'Guardar cambios';
      bloquearPantalla(false);
    }
    if (!ok) return;
    cerrarModal('modalEditarUsuario');
    // si es la persona con la sesión abierta, se actualiza el nombre de arriba sin volver a entrar
    if (u.id === window.SUPABASE_USER_ID && window.KM_ROL) {
      window.KM_ROL.nombre = nombre;
      const el = document.getElementById('usuarioRolNombre');
      if (el) el.textContent = nombre;
    }
    await cargar();
    aviso(`Usuario actualizado: ${nombre}`);
  });

  document.getElementById('modalClaveUsuarioForm').addEventListener('submit', async e => {
    e.preventDefault();
    const input = document.getElementById('claveUsuarioNueva');
    const err = document.getElementById('claveUsuarioError');
    err.hidden = true;
    if (input.value.length < 8) { err.textContent = 'La contraseña debe tener al menos 8 caracteres.'; err.hidden = false; return; }
    const btn = document.getElementById('btnGuardarClave');
    btn.disabled = true;
    try {
      await llamar('resetear_clave', { user_id: claveDe.id, password: input.value });
      cerrarModal('modalClaveUsuario');
      aviso(`Contraseña actualizada para ${claveDe.nombre || claveDe.email}`);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  // nuevo usuario
  document.getElementById('btnNuevoUsuario').addEventListener('click', () => {
    document.getElementById('modalNuevoUsuarioForm').reset();
    document.getElementById('nuevoUsuarioError').hidden = true;
    abrirModal('modalNuevoUsuario');
    document.getElementById('nuevoUsuarioNombre').focus();
  });
  document.getElementById('modalNuevoUsuarioForm').addEventListener('submit', async e => {
    e.preventDefault();
    const err = document.getElementById('nuevoUsuarioError');
    const nombre = document.getElementById('nuevoUsuarioNombre').value.trim();
    const nickname = document.getElementById('nuevoUsuarioNick').value.trim().toLowerCase();
    const email = document.getElementById('nuevoUsuarioEmail').value.trim();
    const clave = document.getElementById('nuevoUsuarioClave');
    const rol = document.getElementById('nuevoUsuarioRol').value;
    let problema = '';
    if (!nombre) problema = 'Escribe el nombre.';
    else if (!RE_NICK.test(nickname)) problema = MSJ_NICK;
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problema = 'Escribe un correo válido.';
    else if (clave.value.length < 8) problema = 'La contraseña inicial debe tener al menos 8 caracteres.';
    else if (!ETIQUETA[rol]) problema = 'Elige un rol.';
    if (problema) { err.textContent = problema; err.hidden = false; return; }
    err.hidden = true;
    const btn = document.getElementById('btnCrearUsuario');
    btn.disabled = true;
    try {
      await llamar('crear', { email, nickname, password: clave.value, nombre, rol });
      cerrarModal('modalNuevoUsuario');
      aviso(`Usuario creado: ${nombre} (${ETIQUETA[rol]})`);
      await cargar();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btnRecargarUsuarios').addEventListener('click', cargar);
  const tab = document.querySelector('.tab-btn[data-view="usuarios"]');
  if (tab) tab.addEventListener('click', () => { if (window.kmRoles && window.kmRoles.puede('usuarios')) cargar(); });

  // al cerrar sesión no queda nada de la lista en pantalla
  document.addEventListener('km:rol', ev => {
    if (!ev.detail || ev.detail.rol !== 'administrador') {
      usuarios = [];
      render();
      ['modalNuevoUsuario', 'modalClaveUsuario', 'modalEditarUsuario'].forEach(cerrarModal);
    }
  });
})();
