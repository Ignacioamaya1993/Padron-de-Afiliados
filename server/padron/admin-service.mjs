const SUPER_ADMIN_EMAIL = "ignacioamaya04@gmail.com";
const BOOTSTRAP_ADMIN_EMAILS = new Set([
  "npagano@obra-social.local",
  "pfernandezmaceo@gmail.com"
]);
const SUPABASE_URL = "https://vzqduywffrzhcrjtercs.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_SWACMtwkxQ58dhDSwFSofA_ZfEe6HIt";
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
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function userRoles(user) {
  const email = typeof user?.email === "string" ? user.email.toLowerCase() : "";
  const appMetadata = user?.app_metadata || {};
  const isSuperAdmin = email === SUPER_ADMIN_EMAIL || appMetadata.padron_superadmin === true;
  const isAdmin = isSuperAdmin ||
    appMetadata.padron_admin === true ||
    (BOOTSTRAP_ADMIN_EMAILS.has(email) && appMetadata.padron_admin !== false);
  return { isAdmin, isSuperAdmin };
}

export const CATALOGS = {
  planes: { label: "Planes", fields: ["nombre", "activo"], idType: "uuid" },
  categorias: { label: "Categorías", fields: ["nombre", "activo"], idType: "uuid" },
  parentescos: { label: "Parentescos", fields: ["nombre", "es_titular"], idType: "uuid" },
  localidades: { label: "Localidades", fields: ["nombre"], idType: "uuid" },
  grupo_sanguineo: {
    label: "Grupos sanguíneos",
    fields: ["nombre"],
    idType: "uuid",
    maxNameLength: 3,
  },
  tipo_medicamentos: { label: "Tipos de medicamentos", fields: ["nombre"] },
  tipo_material_ortopedico: { label: "Tipos de materiales ortopédicos", fields: ["nombre"] },
  tipo_practicasxreintegro: { label: "Tipos de prácticas por reintegro", fields: ["nombre"] },
  tipoequipo_oxigenoterapia: { label: "Equipos de oxigenoterapia", fields: ["nombre"] },
  tipo_atencion_domiciliaria: { label: "Tipos de atención domiciliaria", fields: ["nombre"] },
  tipo_derivaciones: { label: "Tipos de derivación", fields: ["nombre"] },
  tipo_expediente_discapacidad: { label: "Tipos de expediente de discapacidad", fields: ["nombre"] },
  tipo_internaciones: { label: "Tipos de internación", fields: ["nombre"] },
  lugar_internaciones: { label: "Lugares de internación", fields: ["nombre"] }
};

export class AdminError extends Error {
  constructor(status, code, metadata = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, metadata);
  }
}

function parseResponseBody(response) {
  return response.text().then(text => {
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
  });
}

export function createAdminService({ env = process.env, transport = fetch } = {}) {
  const secret = env.PADRON_SUPABASE_SECRET_KEY;
  let auditActor = null;

  async function verifyAdmin(accessToken) {
    if (!accessToken || !secret?.startsWith("sb_secret_")) {
      throw new AdminError(503, "SERVICE_UNAVAILABLE");
    }

    let response;
    try {
      response = await transport(`${SUPABASE_URL}/auth/v1/user`, {
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${accessToken}`
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new AdminError(503, "SERVICE_UNAVAILABLE");
    }

    const user = await parseResponseBody(response);
    const roles = userRoles(user);
    if (!response.ok || !roles.isAdmin) {
      throw new AdminError(403, "FORBIDDEN");
    }
    return { id: user.id, email: user.email.toLowerCase(), ...roles };
  }

  async function authAdminRequest(path, { method = "GET", payload } = {}) {
    let response;
    try {
      response = await transport(`${SUPABASE_URL}/auth/v1/admin/${path}`, {
        method,
        headers: {
          apikey: secret,
          Authorization: `Bearer ${secret}`,
          ...(payload ? { "Content-Type": "application/json" } : {})
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000)
      });
    } catch {
      throw new AdminError(503, "SERVICE_UNAVAILABLE");
    }

    const data = await parseResponseBody(response);
    if (!response.ok) {
      const code = data?.code || data?.error_code || data?.msg;
      console.error("Admin auth user update failed", {
        status: response.status,
        code: typeof code === "string" ? code.slice(0, 80) : "unknown"
      });
      if (["email_exists", "user_already_exists"].includes(code)) {
        throw new AdminError(409, "EMAIL_IN_USE");
      }
      if (["password_too_short", "weak_password"].includes(code)) {
        throw new AdminError(400, "INVALID_PASSWORD");
      }
      throw new AdminError(response.status < 500 ? 400 : 503, "USER_UPDATE_FAILED");
    }
    return data;
  }

  async function listAuthUsers() {
    const users = [];
    let page = 1;
    while (page <= 10000) {
      const result = await authAdminRequest(`users?page=${page}&per_page=100`);
      if (!Array.isArray(result?.users)) {
        throw new AdminError(503, "SERVICE_UNAVAILABLE");
      }
      users.push(...result.users);
      if (result.nextPage) {
        page = Number(result.nextPage);
        if (!Number.isSafeInteger(page) || page < 1) {
          throw new AdminError(503, "SERVICE_UNAVAILABLE");
        }
      } else if (result.users.length < 100) {
        break;
      } else {
        page += 1;
      }
    }
    if (page > 10000) throw new AdminError(503, "SERVICE_UNAVAILABLE");
    return users;
  }

  function parseContentRange(value, fallback = 0) {
    const match = typeof value === "string" ? value.match(/\/(\d+)$/) : null;
    return match ? Number(match[1]) : fallback;
  }

  async function databaseRequest(path, options = {}) {
    const { withMeta = false, ...requestOptions } = options;
    let response;
    try {
      response = await transport(`${SUPABASE_URL}/rest/v1/${path}`, {
        ...requestOptions,
        headers: {
          apikey: secret,
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
          "Accept-Profile": "public",
          "Content-Profile": "public",
          ...(auditActor ? {
            "x-audit-actor-id": auditActor.id,
            "x-audit-actor-email": auditActor.email
          } : {}),
          ...requestOptions.headers
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000)
      });
    } catch {
      throw new AdminError(503, "SERVICE_UNAVAILABLE");
    }

    const data = await parseResponseBody(response);
    if (!response.ok) {
      const databaseCode = typeof data?.code === "string" ? data.code : "";
      console.error("Admin catalog database request failed", {
        status: response.status,
        code: databaseCode || "unknown"
      });
      if (databaseCode === "23505") throw new AdminError(409, "DUPLICATE_NAME");
      if (databaseCode === "23503") throw new AdminError(409, "IN_USE");
      if (databaseCode === "22001") throw new AdminError(400, "INVALID_NAME_LENGTH");
      if (["22P02", "23502", "23514"].includes(databaseCode)) {
        throw new AdminError(400, "INVALID_VALUES");
      }
      if (databaseCode === "42501") throw new AdminError(503, "DATABASE_PERMISSION");
      throw new AdminError(400, "DATABASE_ERROR", { databaseCode: databaseCode || null });
    }
    if (withMeta) {
      return {
        data,
        count: parseContentRange(response.headers?.get?.("content-range"), Array.isArray(data) ? data.length : 0)
      };
    }
    return data;
  }

  function auditQuery(values, dateField, sortField, operatorField) {
    const input = values && typeof values === "object" && !Array.isArray(values) ? values : {};
    const page = Number.isInteger(input.page) ? input.page : Number(input.page || 1);
    const pageSize = Number.isInteger(input.pageSize) ? input.pageSize : Number(input.pageSize || 25);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new AdminError(400, "INVALID_VALUES");
    const params = new URLSearchParams({
      select: dateField === "inicio" ? "id,user_id,email,session_id,inicio,fin,ultima_actividad,motivo_cierre,navegador" : "id,accion,tabla,registro_id,actor_id,actor_email,ocurrido_en,datos_anteriores,datos_nuevos",
      order: `${sortField}.desc`, limit: String(pageSize), offset: String((page - 1) * pageSize)
    });
    if (input.day) {
      if (typeof input.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw new AdminError(400, "INVALID_VALUES");
      const start = `${input.day}T00:00:00-03:00`;
      const next = new Date(`${input.day}T00:00:00-03:00`);
      next.setUTCDate(next.getUTCDate() + 1);
      params.set(dateField, `gte.${start}`);
      params.append(dateField, `lt.${next.toISOString()}`);
    }
    if (input.operator) {
      if (typeof input.operator !== "string" || input.operator.length > 320) throw new AdminError(400, "INVALID_VALUES");
      params.set(operatorField, `eq.${input.operator}`);
    }
    return { path: `${dateField === "inicio" ? "historial_sesiones" : "auditoria_eventos"}?${params}` };
  }

  function validAuditIds(values) {
    if (!values || typeof values !== "object" || Array.isArray(values) || !Array.isArray(values.ids) || !values.ids.length || values.ids.length > 100) throw new AdminError(400, "INVALID_VALUES");
    const ids = [...new Set(values.ids.map(value => String(value)))];
    if (ids.some(value => !/^\d+$/.test(value) || Number(value) <= 0 || !Number.isSafeInteger(Number(value)))) throw new AdminError(400, "INVALID_ID");
    return ids;
  }

  return async function manage({ accessToken, action, table, id, values }) {
    auditActor = await verifyAdmin(accessToken);
    if (action === "list_users") {
      const [users, authUsers] = await Promise.all([
        databaseRequest("usuarios?select=id,email,username,notificaciones,nombre_completo,auth_user_id&order=email.asc"),
        listAuthUsers()
      ]);
      const authById = new Map(authUsers.map(user => [user.id, user]));
      return users.map(user => {
        const authUser = authById.get(user.auth_user_id);
        const roles = userRoles(authUser);
        return {
          ...user,
          email: authUser?.email || user.email,
          is_admin: roles.isAdmin,
          is_superadmin: roles.isSuperAdmin
        };
      });
    }
    if (action === "create_user") {
      if (!values || typeof values !== "object" || Array.isArray(values) ||
          Object.keys(values).some(key => !["email", "username", "nombre_completo", "notificaciones", "password", "is_admin", "is_superadmin"].includes(key))) {
        throw new AdminError(400, "INVALID_VALUES");
      }
      if (Object.hasOwn(values, "is_superadmin") && !auditActor.isSuperAdmin) {
        throw new AdminError(403, "SUPER_ADMIN_REQUIRED");
      }
      const email = typeof values.email === "string" ? values.email.trim().toLowerCase() : "";
      const username = typeof values.username === "string" ? values.username.trim() : "";
      const nombreCompleto = typeof values.nombre_completo === "string" ? values.nombre_completo.trim() : "";
      const password = values.password;
      const notifications = values.notificaciones === undefined ? [] : values.notificaciones;
      const isAdmin = values.is_admin === undefined ? false : values.is_admin;
      const isSuperAdmin = values.is_superadmin === undefined ? false : values.is_superadmin;
      if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new AdminError(400, "INVALID_EMAIL");
      }
      if (!username || username.length > 80 || !nombreCompleto || nombreCompleto.length > 160) {
        throw new AdminError(400, "INVALID_VALUES");
      }
      if (typeof password !== "string" || password.length < 6 || password.length > 128) {
        throw new AdminError(400, "INVALID_PASSWORD");
      }
      if (typeof isAdmin !== "boolean") throw new AdminError(400, "INVALID_VALUES");
      if (typeof isSuperAdmin !== "boolean") throw new AdminError(400, "INVALID_VALUES");
      if (!Array.isArray(notifications) || notifications.length > USER_NOTIFICATIONS.length ||
          notifications.some(value => typeof value !== "string" || !USER_NOTIFICATIONS.includes(value)) ||
          new Set(notifications).size !== notifications.length) {
        throw new AdminError(400, "INVALID_VALUES");
      }

      const [existingEmail, existingUsername] = await Promise.all([
        databaseRequest(`usuarios?${new URLSearchParams({ select: "id", email: `eq.${email}`, limit: "1" })}`),
        databaseRequest(`usuarios?${new URLSearchParams({ select: "id", username: `eq.${username}`, limit: "1" })}`)
      ]);
      if (existingEmail.length) throw new AdminError(409, "EMAIL_IN_USE");
      if (existingUsername.length) throw new AdminError(409, "USERNAME_IN_USE");

      const createdAuthUser = await authAdminRequest("users", {
        method: "POST",
        payload: {
          email,
          password,
          email_confirm: true,
          app_metadata: {
            padron_admin: isAdmin || isSuperAdmin,
            padron_superadmin: isSuperAdmin
          }
        }
      });
      if (!createdAuthUser?.id || !UUID_PATTERN.test(createdAuthUser.id)) {
        throw new AdminError(503, "USER_SYNC_FAILED");
      }
      try {
        await databaseRequest("usuarios", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            email,
            username,
            nombre_completo: nombreCompleto,
            notificaciones: notifications,
            auth_user_id: createdAuthUser.id
          })
        });
      } catch {
        try {
          await authAdminRequest(`users/${encodeURIComponent(createdAuthUser.id)}`, { method: "DELETE" });
        } catch {
          throw new AdminError(503, "USER_SYNC_FAILED");
        }
        throw new AdminError(400, "USER_CREATE_FAILED");
      }
      return { ok: true };
    }
    if (action === "update_user") {
      if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
        throw new AdminError(400, "INVALID_ID");
      }
      if (!values || typeof values !== "object" || Array.isArray(values) ||
          Object.keys(values).some(key => !["email", "username", "nombre_completo", "notificaciones", "password", "is_admin", "is_superadmin"].includes(key))) {
        throw new AdminError(400, "INVALID_VALUES");
      }

      const hasAdminRole = Object.hasOwn(values, "is_admin");
      const hasSuperAdminRole = Object.hasOwn(values, "is_superadmin");
      if (hasSuperAdminRole && !auditActor.isSuperAdmin) {
        throw new AdminError(403, "SUPER_ADMIN_REQUIRED");
      }
      const email = typeof values.email === "string" ? values.email.trim().toLowerCase() : "";
      const username = typeof values.username === "string" ? values.username.trim() : "";
      const nombreCompleto = typeof values.nombre_completo === "string" ? values.nombre_completo.trim() : "";
      const notifications = values.notificaciones;
      const password = values.password;
      const isAdmin = values.is_admin;
      const isSuperAdmin = values.is_superadmin;
      if ((isAdmin !== undefined && typeof isAdmin !== "boolean") ||
          (isSuperAdmin !== undefined && typeof isSuperAdmin !== "boolean")) {
        throw new AdminError(400, "INVALID_VALUES");
      }
      if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new AdminError(400, "INVALID_EMAIL");
      }
      if (!username || username.length > 80 || !nombreCompleto || nombreCompleto.length > 160) {
        throw new AdminError(400, "INVALID_VALUES");
      }
      if (!Array.isArray(notifications) || notifications.length > USER_NOTIFICATIONS.length ||
          notifications.some(value => typeof value !== "string" || !USER_NOTIFICATIONS.includes(value)) ||
          new Set(notifications).size !== notifications.length) {
        throw new AdminError(400, "INVALID_VALUES");
      }
      if (password !== undefined && password !== "" &&
          (typeof password !== "string" || password.length < 6 || password.length > 128)) {
        throw new AdminError(400, "INVALID_PASSWORD");
      }

      const matches = await databaseRequest(`usuarios?${new URLSearchParams({
        select: "email,auth_user_id",
        auth_user_id: `eq.${id}`,
        limit: "1"
      })}`);
      if (!Array.isArray(matches) || matches.length !== 1) {
        throw new AdminError(404, "USER_NOT_FOUND");
      }

      const authPayload = {};
      let authUser;
      if (hasAdminRole || hasSuperAdminRole) {
        authUser = await authAdminRequest(`users/${encodeURIComponent(id)}`);
        const targetRoles = userRoles(authUser);
        const targetIsOwner = authUser?.email?.toLowerCase() === SUPER_ADMIN_EMAIL;
        const nextIsSuperAdmin = isSuperAdmin === undefined ? targetRoles.isSuperAdmin : isSuperAdmin;
        const nextIsAdmin = nextIsSuperAdmin || (isAdmin === undefined ? targetRoles.isAdmin : isAdmin);

        if (!auditActor.isSuperAdmin && targetRoles.isAdmin && !nextIsAdmin) {
          throw new AdminError(403, "ADMIN_DEMOTION_FORBIDDEN");
        }
        if (targetIsOwner && (!nextIsAdmin || !nextIsSuperAdmin)) {
          throw new AdminError(409, "PROTECTED_SUPER_ADMIN");
        }
        if (nextIsSuperAdmin && isAdmin === false) {
          throw new AdminError(400, "INVALID_ROLE_CHANGE");
        }
        if (authUser?.app_metadata?.padron_admin !== nextIsAdmin ||
            authUser?.app_metadata?.padron_superadmin !== nextIsSuperAdmin) {
          authPayload.app_metadata = {
            ...(authUser?.app_metadata || {}),
            padron_admin: nextIsAdmin,
            padron_superadmin: nextIsSuperAdmin
          };
        }
      }
      const currentEmail = (authUser?.email || matches[0].email)?.toLowerCase();
      if (currentEmail !== email) {
        authPayload.email = email;
        authPayload.email_confirm = true;
      }
      if (typeof password === "string" && password) authPayload.password = password;

      const authUpdated = Object.keys(authPayload).length > 0;
      if (authUpdated) {
        await authAdminRequest(`users/${encodeURIComponent(id)}`, {
          method: "PUT",
          payload: authPayload
        });
      }

      let updated;
      try {
        updated = await databaseRequest(`usuarios?auth_user_id=eq.${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            email,
            username,
            nombre_completo: nombreCompleto,
            notificaciones: notifications
          })
        });
      } catch (error) {
        if (authUpdated) throw new AdminError(503, "USER_SYNC_FAILED");
        throw error;
      }
      if (!Array.isArray(updated) || updated.length !== 1) {
        throw new AdminError(404, authUpdated ? "USER_SYNC_FAILED" : "USER_NOT_FOUND");
      }
      return { ok: true };
    }
    if (action === "list_sessions") {
      return databaseRequest(auditQuery(values, "inicio", "inicio", "email").path, { withMeta: true, headers: { Prefer: "count=exact" } });
    }
    if (action === "list_audit_events") {
      return databaseRequest(auditQuery(values, "ocurrido_en", "ocurrido_en", "actor_email").path, { withMeta: true, headers: { Prefer: "count=exact" } });
    }
    if (action === "list_audit_operators") {
      if (!values || !["sessions", "changes"].includes(values.auditType)) throw new AdminError(400, "INVALID_VALUES");
      const field = values.auditType === "sessions" ? "email" : "actor_email";
      const result = await databaseRequest(`${values.auditType === "sessions" ? "historial_sesiones" : "auditoria_eventos"}?${new URLSearchParams({ select: field, [`${field}`]: "not.is.null", order: `${field}.asc`, limit: "1000" })}`);
      return [...new Set(result.map(row => row[field]).filter(value => typeof value === "string" && value.trim()))];
    }
    if (action === "delete_audit_records") {
      const ids = validAuditIds(values);
      const auditTable = values.auditType === "sessions" ? "historial_sesiones" : values.auditType === "changes" ? "auditoria_eventos" : null;
      if (!auditTable) throw new AdminError(400, "INVALID_VALUES");
      await databaseRequest(`${auditTable}?${new URLSearchParams({ id: `in.(${ids.join(",")})` })}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      return { ok: true, deleted: ids.length };
    }
    if (action === "list_reference_labels") {
      const referenceTables = [
        "planes", "categorias", "parentescos", "localidades", "grupo_sanguineo", "tipo_medicamentos",
        "tipo_material_ortopedico", "tipo_practicasxreintegro", "tipoequipo_oxigenoterapia",
        "tipo_atencion_domiciliaria", "tipo_derivaciones", "tipo_expediente_discapacidad",
        "tipo_internaciones", "lugar_internaciones"
      ];
      const entries = await Promise.all(referenceTables.map(async referenceTable => [
        referenceTable,
        await databaseRequest(`${referenceTable}?select=id,nombre&order=nombre.asc`)
      ]));
      return Object.fromEntries(entries);
    }
    const catalog = CATALOGS[table];
    if (!catalog) throw new AdminError(400, "INVALID_CATALOG");

    const fields = catalog.fields;
    if (action === "list") {
      return databaseRequest(`${table}?select=*&order=nombre.asc`);
    }
    if (catalog.readOnly) throw new AdminError(409, "READ_ONLY_CATALOG");

    if (!["create", "update", "delete"].includes(action)) {
      throw new AdminError(400, "INVALID_ACTION");
    }
    if (action !== "create") {
      const validId = catalog.idType === "uuid"
        ? typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
        : Number.isSafeInteger(Number(id)) && Number(id) > 0;
      if (!validId) throw new AdminError(400, "INVALID_ID");
    }

    if (action === "delete") {
      await databaseRequest(`${table}?id=eq.${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
      return { ok: true };
    }

    if (!values || typeof values !== "object" || Array.isArray(values)) {
      throw new AdminError(400, "INVALID_VALUES");
    }
    const payload = {};
    for (const field of fields) {
      if (field === "nombre") {
        const value = typeof values.nombre === "string" ? values.nombre.trim() : "";
        if (!value) throw new AdminError(400, "INVALID_NAME");
        if (value.length > (catalog.maxNameLength || 120)) {
          throw new AdminError(400, "INVALID_NAME_LENGTH");
        }
        payload.nombre = value;
      } else if (field in values) {
        if (typeof values[field] !== "boolean") throw new AdminError(400, "INVALID_VALUES");
        payload[field] = values[field];
      }
    }

    if (action === "create") {
      await databaseRequest(table, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(payload)
      });
    } else {
      await databaseRequest(`${table}?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(payload)
      });
    }
    return { ok: true };
  };
}
