import test from "node:test";
import assert from "node:assert/strict";

import {
  AdminError,
  createAdminService
} from "../server/padron/admin-service.mjs";

const env = {
  PADRON_SUPABASE_SECRET_KEY: "sb_secret_fake_test_key"
};
const adminId = "00000000-0000-4000-8000-000000000001";
const managedUserId = "00000000-0000-4000-8000-000000000002";
const oldEmail = "persona@example.invalid";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function setup({
  adminEmail = "ignacioamaya04@gmail.com",
  adminMetadata = {},
  managedAuthEmail = oldEmail,
  managedAuthMetadata = { provider: "email", padron_admin: false, padron_superadmin: false },
  listedAdminMetadata = { padron_admin: true, padron_superadmin: false }
} = {}) {
  const calls = [];
  const transport = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith("/auth/v1/user")) {
      return json({ id: adminId, email: adminEmail, app_metadata: adminMetadata });
    }
    if (url.includes("/auth/v1/admin/users?page=")) {
      return json({
        users: [{
          id: managedUserId,
          email: managedAuthEmail,
          app_metadata: listedAdminMetadata
        }],
        nextPage: null
      });
    }
    if (url.endsWith("/auth/v1/admin/users") && options.method === "POST") {
      return json({ id: managedUserId });
    }
    if (url.includes(`/auth/v1/admin/users/${managedUserId}`)) {
      if (options.method === "GET") {
        return json({
          id: managedUserId,
          email: managedAuthEmail,
          app_metadata: managedAuthMetadata
        });
      }
      return json({ id: managedUserId });
    }
    if (url.includes("/rest/v1/usuarios?select=email%2Cauth_user_id")) {
      return json([{ email: oldEmail, auth_user_id: managedUserId }]);
    }
    if (url.includes("/rest/v1/usuarios?auth_user_id=")) return json([{ id: 2 }]);
    if (url.includes("/rest/v1/usuarios?select=id,email,username")) {
      return json([{
        id: 2,
        email: oldEmail,
        username: "usuario",
        nombre_completo: "Nombre",
        notificaciones: [],
        auth_user_id: managedUserId
      }]);
    }
    if (url.includes("/rest/v1/usuarios?select=id&")) return json([]);
    if (url.endsWith("/rest/v1/usuarios") && options.method === "POST") return json(null);
    throw new Error(`Unexpected request: ${url}`);
  };
  return {
    calls,
    manage: createAdminService({ env, transport })
  };
}

test("admin autorizado puede listar usuarios", async () => {
  const { calls, manage } = setup({ adminEmail: "npagano@obra-social.local" });

  const result = await manage({
    accessToken: "fake-access-token",
    action: "list_users"
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].is_admin, true);
  assert.ok(calls.some(call => call.url.includes("/auth/v1/admin/users?page=")));
});

test("rechaza administradores que no están habilitados", async () => {
  const { calls, manage } = setup({ adminEmail: "otra-persona@example.invalid" });

  await assert.rejects(
    manage({
      accessToken: "fake-access-token",
      action: "list_users"
    }),
    error => error instanceof AdminError && error.code === "FORBIDDEN"
  );
  assert.equal(calls.some(call => call.url.includes("/rest/v1/")), false);
});

test("un administrador inicial deja de tener acceso si se le quita el rol", async () => {
  const { calls, manage } = setup({
    adminEmail: "pfernandezmaceo@gmail.com",
    adminMetadata: { padron_admin: false }
  });

  await assert.rejects(
    manage({
      accessToken: "fake-access-token",
      action: "list_users"
    }),
    error => error instanceof AdminError && error.code === "FORBIDDEN"
  );
  assert.equal(calls.some(call => call.url.includes("/rest/v1/")), false);
});

test("admin habilitado por app_metadata puede administrar usuarios", async () => {
  const { manage } = setup({
    adminEmail: "otra-persona@example.invalid",
    adminMetadata: { padron_admin: true }
  });

  const result = await manage({
    accessToken: "fake-access-token",
    action: "list_users"
  });

  assert.equal(result.length, 1);
});

test("actualizar usuario sincroniza email de Auth, perfil y contraseña", async () => {
  const { calls, manage } = setup();
  const values = {
    email: "nuevo@example.invalid",
    username: "nuevo-usuario",
    nombre_completo: "Nombre de Prueba",
    notificaciones: ["internaciones", "Insumo de diabetes"],
    password: "nueva-clave-segura",
    is_admin: true
  };

  const result = await manage({
    accessToken: "fake-access-token",
    action: "update_user",
    id: managedUserId,
    values
  });

  const authUpdate = calls.find(call => call.options.method === "PUT");
  const profileUpdate = calls.find(call => call.options.method === "PATCH");
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(JSON.parse(authUpdate.options.body), {
    email: values.email,
    email_confirm: true,
    password: values.password,
    app_metadata: { provider: "email", padron_admin: true, padron_superadmin: false }
  });
  assert.deepEqual(JSON.parse(profileUpdate.options.body), {
    email: values.email,
    username: values.username,
    nombre_completo: values.nombre_completo,
    notificaciones: values.notificaciones
  });
});

test("crear usuario enlaza Auth y perfil y permite no asignar notificaciones", async () => {
  const { calls, manage } = setup();
  const values = {
    email: "nuevo@example.invalid",
    username: "nuevo-usuario",
    nombre_completo: "Nombre Nuevo",
    password: "clave-segura",
    is_admin: true
  };

  const result = await manage({
    accessToken: "fake-access-token",
    action: "create_user",
    values
  });

  const authCreate = calls.find(call => call.options.method === "POST" && call.url.endsWith("/auth/v1/admin/users"));
  const profileCreate = calls.find(call => call.options.method === "POST" && call.url.endsWith("/rest/v1/usuarios"));
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(JSON.parse(authCreate.options.body), {
    email: values.email,
    password: values.password,
    email_confirm: true,
    app_metadata: { padron_admin: true, padron_superadmin: false }
  });
  assert.deepEqual(JSON.parse(profileCreate.options.body), {
    email: values.email,
    username: values.username,
    nombre_completo: values.nombre_completo,
    notificaciones: [],
    auth_user_id: managedUserId
  });
});

test("un administrador no puede quitarle el rol a otro administrador", async () => {
  const { calls, manage } = setup({
    adminEmail: "npagano@obra-social.local",
    managedAuthMetadata: { provider: "email", padron_admin: true, padron_superadmin: false }
  });

  await assert.rejects(
    manage({
      accessToken: "fake-access-token",
      action: "update_user",
      id: managedUserId,
      values: {
        email: oldEmail,
        username: "usuario",
        nombre_completo: "Nombre",
        notificaciones: [],
        is_admin: false
      }
    }),
    error => error instanceof AdminError && error.code === "ADMIN_DEMOTION_FORBIDDEN"
  );
  assert.equal(calls.some(call => call.options.method === "PUT"), false);
});

test("el superadministrador puede quitar el rol de administrador", async () => {
  const { calls, manage } = setup({
    managedAuthMetadata: { provider: "email", padron_admin: true, padron_superadmin: false }
  });

  await manage({
    accessToken: "fake-access-token",
    action: "update_user",
    id: managedUserId,
    values: {
      email: oldEmail,
      username: "usuario",
      nombre_completo: "Nombre",
      notificaciones: [],
      is_admin: false
    }
  });

  const authUpdate = calls.find(call => call.options.method === "PUT");
  assert.deepEqual(JSON.parse(authUpdate.options.body).app_metadata, {
    provider: "email",
    padron_admin: false,
    padron_superadmin: false
  });
});

test("solo el superadministrador puede asignar superadministradores", async () => {
  const { calls, manage } = setup({
    adminEmail: "pfernandezmaceo@gmail.com",
    adminMetadata: { padron_admin: true }
  });

  await assert.rejects(
    manage({
      accessToken: "fake-access-token",
      action: "update_user",
      id: managedUserId,
      values: {
        email: oldEmail,
        username: "usuario",
        nombre_completo: "Nombre",
        notificaciones: [],
        is_admin: true,
        is_superadmin: true
      }
    }),
    error => error instanceof AdminError && error.code === "SUPER_ADMIN_REQUIRED"
  );
  assert.equal(calls.some(call => call.options.method === "PUT"), false);
});

test("el superadministrador puede asignar el rol de superadministrador", async () => {
  const { calls, manage } = setup();

  await manage({
    accessToken: "fake-access-token",
    action: "update_user",
    id: managedUserId,
    values: {
      email: oldEmail,
      username: "usuario",
      nombre_completo: "Nombre",
      notificaciones: [],
      is_admin: true,
      is_superadmin: true
    }
  });

  const authUpdate = calls.find(call => call.options.method === "PUT");
  assert.deepEqual(JSON.parse(authUpdate.options.body).app_metadata, {
    provider: "email",
    padron_admin: true,
    padron_superadmin: true
  });
});

test("no cambia Auth si se envían notificaciones no permitidas", async () => {
  const { calls, manage } = setup();

  await assert.rejects(
    manage({
      accessToken: "fake-access-token",
      action: "update_user",
      id: managedUserId,
      values: {
        email: "nuevo@example.invalid",
        username: "nuevo-usuario",
        nombre_completo: "Nombre de Prueba",
        notificaciones: ["admin"]
      }
    }),
    error => error instanceof AdminError && error.code === "INVALID_VALUES"
  );
  assert.equal(calls.some(call => call.url.includes("/auth/v1/admin/users/")), false);
});

test("actualiza email sin cambiar contraseña cuando se deja vacía", async () => {
  const { calls, manage } = setup();

  await manage({
    accessToken: "fake-access-token",
    action: "update_user",
    id: managedUserId,
    values: {
      email: oldEmail,
      username: "usuario",
      nombre_completo: "Nombre",
      notificaciones: [],
      password: ""
    }
  });

  assert.equal(calls.some(call => call.url.includes("/auth/v1/admin/users/")), false);
});
