import { supabase } from "./supabase.js";

const SUPER_ADMIN_EMAIL = "ignacioamaya04@gmail.com";
const BOOTSTRAP_ADMIN_EMAILS = new Set([
  "npagano@obra-social.local",
  "pfernandezmaceo@gmail.com"
]);
const USER_NOTIFICATIONS = [
  "internaciones",
  "practicas",
  "odontologia",
  "practicas_reintegro",
  "atencionDomiciliaria",
  "oxigenoterapia",
  "expediente_discapacidad",
  "materiales_ortopedicos",
  "traslado_ambulancia",
  "medicamentos",
  "derivaciones",
  "Insumo de diabetes"
];
const notificationLabels = {
  internaciones: "Internaciones",
  practicas: "Prácticas",
  odontologia: "Odontología",
  practicas_reintegro: "Prácticas por reintegro",
  atencionDomiciliaria: "Atención domiciliaria",
  oxigenoterapia: "Oxigenoterapia",
  expediente_discapacidad: "Expediente de discapacidad",
  materiales_ortopedicos: "Materiales ortopédicos",
  traslado_ambulancia: "Traslado en ambulancia",
  medicamentos: "Medicamentos",
  derivaciones: "Derivaciones",
  "Insumo de diabetes": "Insumo de diabetes"
};
const catalogs = [
  { key: "planes", label: "Planes", active: true },
  { key: "categorias", label: "Categorías", active: true },
  { key: "parentescos", label: "Parentescos", titular: true },
  { key: "localidades", label: "Localidades" },
  { key: "grupo_sanguineo", label: "Grupos sanguíneos", maxNameLength: 3, note: "La base permite hasta 3 caracteres por grupo sanguíneo." },
  { key: "tipo_medicamentos", label: "Tipos de medicamentos", note: "Los tipos nuevos se incorporan como opciones generales. Los tipos especiales actuales conservan sus reglas de carga y vencimiento." },
  { key: "tipo_material_ortopedico", label: "Tipos de materiales ortopédicos" },
  { key: "tipo_practicasxreintegro", label: "Tipos de prácticas por reintegro" },
  { key: "tipoequipo_oxigenoterapia", label: "Equipos de oxigenoterapia" },
  { key: "tipo_atencion_domiciliaria", label: "Tipos de atención domiciliaria" },
  { key: "tipo_derivaciones", label: "Tipos de derivación" },
  { key: "tipo_expediente_discapacidad", label: "Tipos de expediente de discapacidad" },
  { key: "tipo_internaciones", label: "Tipos de internación" },
  { key: "lugar_internaciones", label: "Lugares de internación" }
];

const nav = document.getElementById("catalogNav");
const panel = document.getElementById("catalogPanel");
const notice = document.getElementById("adminNotice");
const confirmModal = document.getElementById("adminConfirm");
const confirmTitle = document.getElementById("adminConfirmTitle");
const confirmMessage = document.getElementById("adminConfirmMessage");
const confirmCancel = document.getElementById("adminConfirmCancel");
const confirmAccept = document.getElementById("adminConfirmAccept");
const search = document.getElementById("catalogSearch");
let selected = null;
let rows = [];
let referenceLabels = {};
let currentIsSuperAdmin = false;
let auditState = { page: 1, pageSize: 25, total: 0, day: "", operator: "", operators: [], selectedIds: new Set() };
const auditViews = [
  { key: "audit_sessions", label: "Inicios de sesión", view: "sessions" },
  { key: "audit_changes", label: "Cambios de datos", view: "changes" }
];
const usersView = { key: "users", label: "Usuarios" };

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function userRoles(user) {
  const email = user?.email?.toLowerCase();
  const appMetadata = user?.app_metadata || {};
  const isSuperAdmin = email === SUPER_ADMIN_EMAIL || appMetadata.padron_superadmin === true;
  return {
    isSuperAdmin,
    isAdmin: isSuperAdmin || appMetadata.padron_admin === true ||
      (BOOTSTRAP_ADMIN_EMAILS.has(email) && appMetadata.padron_admin !== false)
  };
}

function showNotice(message, kind = "success") {
  notice.textContent = message;
  notice.className = `admin-notice ${kind}`;
  notice.setAttribute("role", kind === "error" ? "alert" : "status");
  notice.hidden = false;
  clearTimeout(showNotice.timer);
  showNotice.timer = setTimeout(() => { notice.hidden = true; }, 5000);
}

function confirmAction(message, { title = "¿Confirmar acción?", acceptLabel = "Confirmar" } = {}) {
  return new Promise(resolve => {
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    confirmAccept.textContent = acceptLabel;
    confirmModal.hidden = false;
    document.body.classList.add("modal-open");
    const finish = value => {
      confirmModal.hidden = true;
      document.body.classList.remove("modal-open");
      confirmCancel.removeEventListener("click", onCancel);
      confirmAccept.removeEventListener("click", onAccept);
      confirmModal.querySelector("[data-confirm-cancel]").removeEventListener("click", onCancel);
      resolve(value);
    };
    const onCancel = () => finish(false);
    const onAccept = () => finish(true);
    confirmCancel.addEventListener("click", onCancel);
    confirmAccept.addEventListener("click", onAccept);
    confirmModal.querySelector("[data-confirm-cancel]").addEventListener("click", onCancel);
    confirmAccept.focus();
  });
}

function drawNav(filter = "") {
  nav.replaceChildren();
  const audits = auditViews.filter(item => item.label.toLowerCase().includes(filter.toLowerCase()));
  if (audits.length) {
    const heading = document.createElement("p");
    heading.className = "admin-eyebrow";
    heading.textContent = "AUDITORÍAS";
    nav.append(heading);
    audits.forEach(item => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `catalog-nav-button${selected?.key === item.key ? " is-active" : ""}`;
      if (selected?.key === item.key) button.setAttribute("aria-current", "page");
      button.textContent = item.label;
      button.addEventListener("click", () => loadAudit(item));
      nav.append(button);
    });
  }
  if (usersView.label.toLowerCase().includes(filter.toLowerCase())) {
    const heading = document.createElement("p");
    heading.className = "admin-eyebrow";
    heading.textContent = "CUENTAS";
    nav.append(heading);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `catalog-nav-button${selected?.key === usersView.key ? " is-active" : ""}`;
    if (selected?.key === usersView.key) button.setAttribute("aria-current", "page");
    button.textContent = usersView.label;
    button.addEventListener("click", loadUsers);
    nav.append(button);
  }
  const visibleCatalogs = catalogs.filter(item => item.label.toLowerCase().includes(filter.toLowerCase()));
  if (visibleCatalogs.length) {
    const heading = document.createElement("p");
    heading.className = "admin-eyebrow";
    heading.textContent = "CATÁLOGOS";
    nav.append(heading);
  }
  visibleCatalogs.forEach(item => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `catalog-nav-button${selected?.key === item.key ? " is-active" : ""}`;
    if (selected?.key === item.key) button.setAttribute("aria-current", "page");
    button.innerHTML = `<span>${escapeText(item.label)}</span><small>›</small>`;
    button.addEventListener("click", () => loadCatalog(item));
    nav.append(button);
  });
  if (!nav.childElementCount) {
    const empty = document.createElement("p");
    empty.className = "catalog-nav-empty";
    empty.textContent = "No hay catálogos con ese nombre.";
    nav.append(empty);
  }
}

async function api(action, table, values = {}, id = null) {
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("La sesión venció. Ingresá nuevamente.");
  const send = token => fetch("/api/padron/admin", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify({ action, table, values, id })
  });
  let response = await send(session.access_token);
  if (response.status === 401) {
    const refreshed = await supabase.auth.refreshSession();
    session = refreshed.data.session;
    if (session?.access_token) response = await send(session.access_token);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const diagnostic = result.databaseCode ? ` (código ${result.databaseCode})` : "";
    throw new Error(`${result.message || "No se pudo completar el cambio."}${diagnostic}`);
  }
  return result;
}

function drawCatalog() {
  const item = selected;
  const extraColumn = item.active || item.titular;
  const actionColumn = !item.readOnly;
  const rowsMarkup = rows.map(row => `
    <tr data-id="${escapeText(row.id)}">
      <td data-label="Opción">${item.readOnly ? `<span class="catalog-value">${escapeText(row.nombre)}</span>` : `<input type="text" class="row-name" value="${escapeText(row.nombre)}" maxlength="${item.maxNameLength || 120}" aria-label="Nombre: ${escapeText(row.nombre)}">`}</td>
      ${extraColumn ? `<td data-label="${item.active ? "Estado" : "Titular"}"><label class="admin-check"><input class="row-extra" type="checkbox" ${row[item.active ? "activo" : "es_titular"] ? "checked" : ""}>${item.active ? "Activo" : "Titular"}</label></td>` : ""}
      ${actionColumn ? `<td data-label="Acciones"><div class="catalog-actions"><button class="admin-small-button save-row" type="button" aria-label="Guardar ${escapeText(row.nombre)}">Guardar</button><button class="admin-small-button danger delete-row" type="button" aria-label="Eliminar ${escapeText(row.nombre)}">Eliminar</button></div></td>` : ""}
    </tr>`).join("");
  panel.innerHTML = `
    <div class="catalog-heading"><div><p class="admin-eyebrow">CATÁLOGO</p><h2>${escapeText(item.label)}</h2><p>Los cambios se reflejan en los formularios conectados a este catálogo.</p></div><span class="catalog-count">${rows.length} ${rows.length === 1 ? "registro" : "registros"}</span></div>
    ${item.readOnly ? `<div class="admin-readonly-note" role="note">${escapeText(item.note)}</div>` : `<section class="catalog-create"><h3>Agregar opción</h3><form id="createForm"><label class="visually-hidden" for="newCatalogValue">Nombre de la opción</label><input id="newCatalogValue" name="nombre" type="text" maxlength="${item.maxNameLength || 120}" placeholder="${item.maxNameLength ? `Hasta ${item.maxNameLength} caracteres` : "Nombre de la opción"}" required>${item.active ? `<label class="admin-check"><input name="activo" type="checkbox" checked>Activo</label>` : ""}${item.titular ? `<label class="admin-check"><input name="es_titular" type="checkbox">Titular</label>` : ""}<button class="admin-primary" type="submit">Agregar</button></form></section>`}
    <div class="catalog-table-wrap"><table class="catalog-table catalog-values-table"><thead><tr><th scope="col">Nombre</th>${extraColumn ? `<th scope="col">${item.active ? "Estado" : "Titular"}</th>` : ""}${actionColumn ? `<th scope="col"><span class="visually-hidden">Acciones</span></th>` : ""}</tr></thead><tbody>${rowsMarkup || `<tr><td colspan="${(extraColumn ? 1 : 0) + (actionColumn ? 2 : 1)}">Todavía no hay opciones.</td></tr>`}</tbody></table></div>
    ${!item.readOnly ? (item.note ? `<p class="admin-note">${escapeText(item.note)}</p>` : `<p class="admin-note">Si una opción ya está usada por afiliados o fichas, la base de datos impedirá eliminarla para conservar las relaciones existentes.</p>`) : ""}`;

  if (item.readOnly) return;

  panel.querySelector("#createForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector("button[type=submit]");
    const values = { nombre: form.elements.nombre.value };
    if (item.active) values.activo = form.elements.activo.checked;
    if (item.titular) values.es_titular = form.elements.es_titular.checked;
    submit.disabled = true;
    try { await api("create", item.key, values); await loadCatalog(item); showNotice("Opción agregada."); }
    catch (error) { showNotice(error.message, "error"); submit.disabled = false; }
  });

  panel.querySelectorAll(".save-row").forEach(button => button.addEventListener("click", async () => {
    const row = button.closest("tr");
    const values = { nombre: row.querySelector(".row-name").value };
    if (extraColumn) values[item.active ? "activo" : "es_titular"] = row.querySelector(".row-extra").checked;
    button.disabled = true;
    try { await api("update", item.key, values, row.dataset.id); await loadCatalog(item); showNotice("Cambios guardados."); }
    catch (error) { showNotice(error.message, "error"); button.disabled = false; }
  }));

  panel.querySelectorAll(".row-name").forEach(input => input.addEventListener("input", () => {
    const row = input.closest("tr");
    const name = input.value.trim() || "opción";
    input.setAttribute("aria-label", `Nombre: ${name}`);
    row.querySelector(".save-row").setAttribute("aria-label", `Guardar ${name}`);
    row.querySelector(".delete-row").setAttribute("aria-label", `Eliminar ${name}`);
  }));

  panel.querySelectorAll(".delete-row").forEach(button => button.addEventListener("click", async () => {
    const row = button.closest("tr");
    const label = row.querySelector(".row-name").value;
    if (!await confirmAction(`Se eliminará “${label}” de forma permanente.`, { title: "Eliminar opción", acceptLabel: "Eliminar" })) return;
    button.disabled = true;
    try { await api("delete", item.key, {}, row.dataset.id); await loadCatalog(item); showNotice("Opción eliminada."); }
    catch (error) { showNotice(error.message, "error"); button.disabled = false; }
  }));
}

async function loadCatalog(item) {
  selected = item;
  drawNav(search.value);
  panel.innerHTML = `<div class="admin-empty"><span class="admin-empty-mark">…</span><h2>Cargando ${escapeText(item.label.toLowerCase())}</h2></div>`;
  try { rows = await api("list", item.key); drawCatalog(); }
  catch (error) { panel.innerHTML = `<div class="admin-empty"><h2>No se pudo cargar el catálogo</h2><p>${escapeText(error.message)}</p></div>`; }
}

function drawUsers() {
  const cards = rows.map(user => {
    const notifications = Array.isArray(user.notificaciones) ? user.notificaciones : [];
    const isOwner = user.email?.toLowerCase() === SUPER_ADMIN_EMAIL;
    const adminLabel = user.is_superadmin ? "Superadministrador" : user.is_admin ? "Administrador" : "Usuario";
    const canChangeAdmin = currentIsSuperAdmin || !user.is_admin;
    return `<details class="user-card"${user.auth_user_id === drawUsers.expandedId ? " open" : ""} data-user-id="${escapeText(user.auth_user_id)}">
      <summary class="user-card-summary">
        <span class="user-card-identity"><strong>${escapeText(user.nombre_completo || user.email)}</strong><small>${escapeText(user.email)}</small></span>
        <span class="user-card-badge${user.is_admin ? " is-admin" : ""}">${escapeText(adminLabel)}</span>
        <span class="user-card-expand" aria-hidden="true">Editar⌄</span>
      </summary>
      <div class="user-card-content">
      <form class="user-edit-form" data-id="${escapeText(user.auth_user_id)}">
        <div class="user-fields">
          <label>Email<input name="email" type="email" value="${escapeText(user.email)}" maxlength="320" autocomplete="email" required></label>
          <label>Usuario<input name="username" type="text" value="${escapeText(user.username)}" maxlength="80" autocomplete="off" required></label>
          <label>Nombre completo<input name="nombre_completo" type="text" value="${escapeText(user.nombre_completo)}" maxlength="160" autocomplete="name" required></label>
          <label>Nueva contraseña<input name="password" type="password" minlength="6" maxlength="128" autocomplete="new-password" placeholder="Dejar en blanco para mantenerla"></label>
        </div>
        <div class="user-role-controls">
          <label class="user-admin-toggle"><input name="is_admin" type="checkbox"${user.is_admin ? " checked" : ""}${canChangeAdmin && !isOwner ? "" : " disabled"}><span>${isOwner ? "Administrador permanente" : "Administrador"}</span></label>
          ${currentIsSuperAdmin
            ? `<label class="user-admin-toggle"><input name="is_superadmin" type="checkbox"${user.is_superadmin ? " checked" : ""}${isOwner ? " disabled" : ""}><span>${isOwner ? "Superadministrador permanente" : "Superadministrador"}</span></label>`
            : `<p class="user-role-note">Solo un superadministrador puede asignar o quitar el rol de superadministrador.</p>`}
          ${!currentIsSuperAdmin && user.is_admin && !isOwner ? `<p class="user-role-note">Solo un superadministrador puede quitar el rol de administrador a otro administrador.</p>` : ""}
        </div>
        <fieldset class="user-notifications"><legend>Notificaciones visibles</legend>
          <div class="user-notification-options">${USER_NOTIFICATIONS.map(notification => `<label><input type="checkbox" name="notificaciones" value="${escapeText(notification)}"${notifications.includes(notification) ? " checked" : ""}><span>${escapeText(notificationLabels[notification])}</span></label>`).join("")}</div>
        </fieldset>
        <div class="user-card-actions"><button class="admin-primary" type="submit">Guardar cambios</button></div>
      </form>
      </div>
    </details>`;
  }).join("");
  const notificationOptions = USER_NOTIFICATIONS.map(notification => `<label><input type="checkbox" name="notificaciones" value="${escapeText(notification)}"><span>${escapeText(notificationLabels[notification])}</span></label>`).join("");
  panel.innerHTML = `<div class="catalog-heading"><div><p class="admin-eyebrow">CUENTAS</p><h2>Usuarios</h2><p>Seleccioná un usuario para editar sus datos y permisos.</p></div><span class="catalog-count">${rows.length} ${rows.length === 1 ? "usuario" : "usuarios"}</span></div>
    <details class="user-create">
      <summary><span>Crear nuevo usuario</span><small aria-hidden="true">+</small></summary>
      <form id="userCreateForm">
        <div class="user-fields">
          <label>Email<input name="email" type="email" maxlength="320" autocomplete="email" required></label>
          <label>Contraseña<input name="password" type="password" minlength="6" maxlength="128" autocomplete="new-password" required></label>
          <label>Usuario<input name="username" type="text" maxlength="80" autocomplete="off" required></label>
          <label>Nombre completo<input name="nombre_completo" type="text" maxlength="160" autocomplete="name" required></label>
        </div>
        <div class="user-role-controls">
          <label class="user-admin-toggle"><input name="is_admin" type="checkbox"><span>Administrador</span></label>
          ${currentIsSuperAdmin ? `<label class="user-admin-toggle"><input name="is_superadmin" type="checkbox"><span>Superadministrador</span></label>` : ""}
        </div>
        <fieldset class="user-notifications"><legend>Notificaciones visibles (opcional)</legend>
          <div class="user-notification-options">${notificationOptions}</div>
          <p class="admin-note">Si todavía no están definidas, podés dejar todas sin seleccionar y asignarlas después.</p>
        </fieldset>
        <div class="user-card-actions"><button class="admin-primary" type="submit">Crear usuario</button></div>
      </form>
    </details>
    ${cards ? `<div class="user-list">${cards}</div>` : `<div class="admin-empty"><h2>No hay usuarios registrados</h2></div>`}`;

  panel.querySelectorAll(".user-edit-form").forEach(form => form.addEventListener("submit", async event => {
    event.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    const password = form.elements.password.value;
    const values = {
      email: form.elements.email.value,
      username: form.elements.username.value,
      nombre_completo: form.elements.nombre_completo.value,
      is_admin: form.elements.is_admin.checked,
      notificaciones: [...form.querySelectorAll('input[name="notificaciones"]:checked')].map(input => input.value)
    };
    if (currentIsSuperAdmin) values.is_superadmin = form.elements.is_superadmin.checked;
    if (password) values.password = password;
    submit.disabled = true;
    try {
      await api("update_user", null, values, form.dataset.id);
      await loadUsers(form.dataset.id);
      showNotice("Datos del usuario actualizados.");
    } catch (error) {
      showNotice(error.message, "error");
      submit.disabled = false;
    }
  }));

  panel.querySelectorAll(".user-edit-form").forEach(form => {
    const adminInput = form.elements.is_admin;
    const superAdminInput = form.elements.is_superadmin;
    superAdminInput?.addEventListener("change", () => {
      if (superAdminInput.checked) adminInput.checked = true;
    });
    adminInput.addEventListener("change", () => {
      if (!adminInput.checked && superAdminInput) superAdminInput.checked = false;
    });
  });

  const createForm = panel.querySelector("#userCreateForm");
  const createAdminInput = createForm.elements.is_admin;
  const createSuperAdminInput = createForm.elements.is_superadmin;
  createSuperAdminInput?.addEventListener("change", () => {
    if (createSuperAdminInput.checked) createAdminInput.checked = true;
  });
  createAdminInput.addEventListener("change", () => {
    if (!createAdminInput.checked && createSuperAdminInput) createSuperAdminInput.checked = false;
  });
  createForm.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector("button[type=submit]");
    const values = {
      email: form.elements.email.value,
      password: form.elements.password.value,
      username: form.elements.username.value,
      nombre_completo: form.elements.nombre_completo.value,
      is_admin: form.elements.is_admin.checked,
      notificaciones: [...form.querySelectorAll('input[name="notificaciones"]:checked')].map(input => input.value)
    };
    if (currentIsSuperAdmin) values.is_superadmin = form.elements.is_superadmin.checked;
    submit.disabled = true;
    try {
      await api("create_user", null, values);
      await loadUsers();
      showNotice("Usuario creado.");
    } catch (error) {
      showNotice(error.message, "error");
      submit.disabled = false;
    }
  });
}

async function loadUsers(expandedId = null) {
  selected = usersView;
  drawUsers.expandedId = expandedId;
  drawNav(search.value);
  panel.innerHTML = `<div class="admin-empty"><span class="admin-empty-mark">…</span><h2>Cargando usuarios</h2></div>`;
  try {
    rows = await api("list_users");
    drawUsers();
  } catch (error) {
    panel.innerHTML = `<div class="admin-empty"><h2>No se pudieron cargar los usuarios</h2><p>${escapeText(error.message)}</p></div>`;
  }
  drawUsers.expandedId = null;
}

function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

const tableLabels = Object.fromEntries(catalogs.map(item => [item.key, item.label]));
Object.assign(tableLabels, {
  afiliados: "Afiliados", medicamentos: "Medicamentos", fichamedica_documentos: "Adjuntos de ficha médica",
  cud_documentos: "Adjuntos de CUD", oxigenoterapia: "Oxigenoterapia", internaciones: "Internaciones",
  derivaciones: "Derivaciones", expediente_discapacidad: "Expedientes de discapacidad", practicas: "Prácticas",
  practicas_reintegro: "Prácticas por reintegro", materiales_ortopedicos: "Materiales ortopédicos",
  atencion_domiciliaria: "Atención domiciliaria", odontologia: "Odontología", traslado_ambulancia: "Traslados en ambulancia"
});

function safeAttachmentLink(data) {
  const url = data?.url || data?.archivo_url || data?.ruta;
  if (typeof url !== "string") return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return "";
    return `<a href="${escapeText(parsed.href)}" target="_blank" rel="noopener noreferrer">Abrir archivo</a>`;
  } catch { return ""; }
}

const fieldLabels = {
  nombre: "Nombre", apellido: "Apellido", activo: "Estado", es_titular: "Titular", afiliado_id: "Afiliado",
  fecha: "Fecha", fecha_inicio: "Fecha de inicio", fecha_fin: "Fecha de fin", observaciones: "Observaciones",
  descripcion: "Descripción", tipo: "Tipo", tipo_documento: "Tipo de documento", nombre_archivo: "Archivo",
  url: "Archivo adjunto", archivo_url: "Archivo adjunto", fecha_subida: "Fecha de carga", fecha_emision: "Emisión",
  fecha_vencimiento: "Vencimiento", sin_vencimiento: "Sin vencimiento", dosis: "Dosis", medicamento: "Medicamento",
  cantidad: "Cantidad", frecuencia: "Frecuencia", indicacion: "Indicación", cobertura: "Cobertura",
  numero_socio: "Número de afiliado", grupo_sanguineo_id: "Grupo sanguíneo", plan_id: "Plan", categoria_id: "Categoría"
};

const referenceFields = {
  plan_id: "planes", categoria_id: "categorias", parentesco_id: "parentescos", localidad_id: "localidades",
  grupo_sanguineo_id: "grupo_sanguineo", tipo_medicamento_id: "tipo_medicamentos", tipo_material_id: "tipo_material_ortopedico",
  tipo_practica_id: "tipo_practicasxreintegro", tipoequipo_id: "tipoequipo_oxigenoterapia",
  tipo_atencion_id: "tipo_atencion_domiciliaria", tipo_derivacion_id: "tipo_derivaciones",
  tipo_expediente_id: "tipo_expediente_discapacidad", tipo_internacion_id: "tipo_internaciones",
  lugar_internacion_id: "lugar_internaciones", categoria_anterior: "categorias", categoria_nueva: "categorias"
};

function prettyValue(value, field) {
  if (value === null || value === undefined || value === "") return "Sin dato";
  if (typeof value === "boolean") return value ? "Sí" : "No";
  const referenceTable = referenceFields[field];
  if (referenceTable && value !== null && value !== undefined) {
    const match = referenceLabels[referenceTable]?.get(String(value));
    if (match) return `${match} (${value})`;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function recordTitle(event, data) {
  const displayName = [data?.apellido, data?.nombre].filter(Boolean).join(", ") || data?.nombre || data?.nombre_archivo || data?.tipo || data?.descripcion;
  const reference = displayName ? ` · ${displayName}` : ` · registro #${event.registro_id}`;
  return `${tableLabels[event.tabla] || event.tabla}${reference}`;
}

function changeSummary(event) {
  const before = event.datos_anteriores || {};
  const after = event.datos_nuevos || {};
  const attachment = ["fichamedica_documentos", "cud_documentos"].includes(event.tabla);
  const action = { INSERT: "Alta", UPDATE: "Modificación", DELETE: "Eliminación" }[event.accion] || event.accion;
  let keys = event.accion === "INSERT" ? Object.keys(after) : event.accion === "DELETE" ? Object.keys(before) : [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  keys = keys.filter(key => !["id", "created_at", "updated_at", "fecha_subida"].includes(key));
  const details = keys.map(key => {
    const label = fieldLabels[key] || key.replaceAll("_", " ").replace(/^./, char => char.toUpperCase());
    const previous = event.accion === "INSERT" ? "—" : prettyValue(before[key], key);
    const current = event.accion === "DELETE" ? "—" : prettyValue(after[key], key);
    return `<div class="audit-change-field"><strong>${escapeText(label)}</strong><span class="audit-before">${escapeText(previous)}</span><span class="audit-arrow" aria-hidden="true">→</span><span class="audit-after">${escapeText(current)}</span></div>`;
  }).join("");
  const attachLink = attachment ? safeAttachmentLink(event.datos_nuevos || event.datos_anteriores) : "";
  const identity = recordTitle(event, event.accion === "DELETE" ? before : after);
  return `<details class="audit-detail"><summary><strong>${escapeText(action)}:</strong> ${escapeText(identity)}</summary><div class="audit-detail-content"><p class="audit-detail-intro">${event.accion === "INSERT" ? "Se creó este registro con los siguientes datos:" : event.accion === "DELETE" ? "Se eliminó el registro. Estos eran sus datos:" : "Campos modificados: valor anterior → valor actual."}</p>${attachment ? `<div class="audit-attachment"><strong>Adjunto:</strong> ${escapeText(after.nombre_archivo || before.nombre_archivo || "Archivo sin nombre")} · ${escapeText((after.tipo_documento || before.tipo_documento || after.tipo || before.tipo || "Tipo no indicado"))} ${attachLink}</div>` : ""}<div class="audit-change-list">${details || `<p>${attachment ? "No hay otros campos para mostrar." : "No se registraron campos adicionales."}</p>`}</div></div></details>`;
}

function auditId(row) { return String(row.id); }

function drawAudit(item) {
  const isSessions = item.view === "sessions";
  const headers = isSessions ? ["Inicio", "Usuario", "Navegador", "Fin", "Motivo"] : ["Fecha", "Usuario", "Accion", "Seccion", "Registro", "Detalle"];
  const body = rows.map(row => {
    const checked = auditState.selectedIds.has(auditId(row)) ? " checked" : "";
    if (isSessions) return `<tr><td data-label="Seleccionar"><input class="audit-row-check" type="checkbox" data-id="${escapeText(auditId(row))}"${checked} aria-label="Seleccionar inicio del ${escapeText(dateLabel(row.inicio))}"></td><td data-label="Inicio">${escapeText(dateLabel(row.inicio))}</td><td data-label="Usuario">${escapeText(row.email || "-")}</td><td data-label="Navegador">${escapeText(row.navegador || "-")}</td><td data-label="Fin">${row.fin ? escapeText(dateLabel(row.fin)) : "Activa"}</td><td data-label="Motivo">${escapeText(row.motivo_cierre || "-")}</td><td data-label="Acciones"><button class="admin-small-button danger audit-delete-one" type="button" data-id="${escapeText(auditId(row))}">Eliminar</button></td></tr>`;
    const action = { INSERT: "Alta", UPDATE: "Modificacion", DELETE: "Baja" }[row.accion] || row.accion;
    return `<tr><td data-label="Seleccionar"><input class="audit-row-check" type="checkbox" data-id="${escapeText(auditId(row))}"${checked} aria-label="Seleccionar cambio del ${escapeText(dateLabel(row.ocurrido_en))}"></td><td data-label="Fecha">${escapeText(dateLabel(row.ocurrido_en))}</td><td data-label="Usuario">${escapeText(row.actor_email || "Sistema / usuario")}</td><td data-label="Accion">${escapeText(action)}</td><td data-label="Seccion">${escapeText(tableLabels[row.tabla] || row.tabla)}</td><td data-label="Registro">${escapeText(row.registro_id)}</td><td data-label="Detalle">${changeSummary(row)}</td><td data-label="Acciones"><button class="admin-small-button danger audit-delete-one" type="button" data-id="${escapeText(auditId(row))}">Eliminar</button></td></tr>`;
  }).join("");
  const totalPages = Math.max(1, Math.ceil(auditState.total / auditState.pageSize));
  const allVisibleSelected = rows.length > 0 && rows.every(row => auditState.selectedIds.has(auditId(row)));
  const colspan = headers.length + 2;
  panel.innerHTML = `<div class="catalog-heading"><div><p class="admin-eyebrow">AUDITORIA</p><h2>${escapeText(item.label)}</h2><p>${isSessions ? "Sesiones registradas por el padron." : "Altas, modificaciones, bajas y metadatos de archivos guardados desde que se habilito esta auditoria."}</p></div><span class="catalog-count">${auditState.total} registros</span></div>
    <div class="audit-toolbar"><label for="auditDay">Filtrar por día</label><input id="auditDay" type="date" value="${escapeText(auditState.day)}"><label for="auditOperator">Operador</label><select id="auditOperator"><option value="">Todos los operadores</option>${auditState.operators.map(operator => `<option value="${escapeText(operator)}"${auditState.operator === operator ? " selected" : ""}>${escapeText(operator)}</option>`).join("")}</select><button id="auditApply" class="admin-primary" type="button">Aplicar filtros</button><button id="auditClear" class="admin-small-button" type="button"${auditState.day || auditState.operator ? "" : " disabled"}>Quitar filtros</button><button id="auditDeleteSelected" class="admin-small-button danger" type="button"${auditState.selectedIds.size ? "" : " disabled"}>Eliminar seleccionados</button></div>
    ${!isSessions && !rows.length ? `<div class="admin-readonly-note" role="note">El historial de cambios comienza desde la activacion de la auditoria.</div>` : ""}
    <div class="catalog-table-wrap"><table class="catalog-table"><thead><tr><th scope="col"><input id="auditSelectAll" type="checkbox"${allVisibleSelected ? " checked" : ""}${rows.length ? "" : " disabled"} aria-label="Seleccionar todos los registros visibles"></th>${headers.map(header => `<th scope="col">${header}</th>`).join("")}<th scope="col"><span class="visually-hidden">Acciones</span></th></tr></thead><tbody>${body || `<tr><td colspan="${colspan}">Todavia no hay registros.</td></tr>`}</tbody></table></div>
    <div class="audit-pagination"><span>Pagina ${auditState.page} de ${totalPages}</span><div><button id="auditPrevious" class="admin-small-button" type="button"${auditState.page <= 1 ? " disabled" : ""}>Anterior</button><button id="auditNext" class="admin-small-button" type="button"${auditState.page >= totalPages ? " disabled" : ""}>Siguiente</button></div></div>`;

  const reload = () => loadAudit(item);
  panel.querySelector("#auditApply").addEventListener("click", () => { auditState.day = panel.querySelector("#auditDay").value; auditState.operator = panel.querySelector("#auditOperator").value; auditState.page = 1; auditState.selectedIds.clear(); reload(); });
  panel.querySelector("#auditClear").addEventListener("click", () => { auditState.day = ""; auditState.operator = ""; auditState.page = 1; auditState.selectedIds.clear(); reload(); });
  panel.querySelector("#auditPrevious").addEventListener("click", () => { auditState.page -= 1; auditState.selectedIds.clear(); reload(); });
  panel.querySelector("#auditNext").addEventListener("click", () => { auditState.page += 1; auditState.selectedIds.clear(); reload(); });
  panel.querySelector("#auditSelectAll").addEventListener("change", event => { rows.forEach(row => event.target.checked ? auditState.selectedIds.add(auditId(row)) : auditState.selectedIds.delete(auditId(row))); drawAudit(item); });
  panel.querySelectorAll(".audit-row-check").forEach(input => input.addEventListener("change", event => { if (event.target.checked) auditState.selectedIds.add(event.target.dataset.id); else auditState.selectedIds.delete(event.target.dataset.id); drawAudit(item); }));
  const deleteSelected = async ids => {
    if (!ids.length || !await confirmAction(`Se eliminará ${ids.length === 1 ? "este registro" : `${ids.length} registros`} de Supabase. Esta acción no se puede deshacer.`, { title: "Eliminar auditoría", acceptLabel: "Eliminar" })) return;
    try { await api("delete_audit_records", null, { auditType: item.view, ids }); auditState.selectedIds.clear(); await loadAudit(item); if (!rows.length && auditState.page > 1) { auditState.page -= 1; await loadAudit(item); } showNotice("Registros eliminados de Supabase."); }
    catch (error) { showNotice(error.message, "error"); }
  };
  panel.querySelector("#auditDeleteSelected").addEventListener("click", () => deleteSelected([...auditState.selectedIds]));
  panel.querySelectorAll(".audit-delete-one").forEach(button => button.addEventListener("click", () => deleteSelected([button.dataset.id])));
}

async function loadAudit(item) {
  const changedView = selected?.key !== item.key;
  selected = item;
  if (changedView) auditState = { page: 1, pageSize: 25, total: 0, day: "", operator: "", operators: [], selectedIds: new Set() };
  drawNav(search.value);
  panel.innerHTML = `<div class="admin-empty"><h2>Cargando auditoria...</h2></div>`;
  try {
    if (!auditState.operators.length) {
      auditState.operators = await api("list_audit_operators", null, { auditType: item.view });
    }
    const values = { page: auditState.page, pageSize: auditState.pageSize, day: auditState.day, operator: auditState.operator };
    if (item.view === "sessions") {
      const result = await api("list_sessions", null, values);
      rows = result.data || []; auditState.total = result.count || 0;
    } else {
      const result = await api("list_audit_events", null, values);
      rows = result.data || []; auditState.total = result.count || 0;
      if (!Object.keys(referenceLabels).length) {
        const labels = await api("list_reference_labels");
        referenceLabels = Object.fromEntries(Object.entries(labels).map(([table, values]) => [table, new Map(values.map(value => [String(value.id), value.nombre]))]));
      }
    }
    drawAudit(item);
  } catch (error) { panel.innerHTML = `<div class="admin-empty"><h2>No se pudo cargar la auditoria</h2><p>${escapeText(error.message)}</p></div>`; }
}

search.addEventListener("input", () => drawNav(search.value));
document.getElementById("adminLogout").addEventListener("click", async () => {
  await supabase.auth.signOut({ scope: "local" });
  window.location.href = "/pages/login.html";
});

const { data: { user }, error } = await supabase.auth.getUser();
const roles = userRoles(user);
if (error || !roles.isAdmin) {
  window.location.replace(user ? "/pages/padron.html" : "/pages/login.html");
} else {
  currentIsSuperAdmin = roles.isSuperAdmin;
  document.getElementById("adminEmail").textContent = user.email;
  drawNav();
}
