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

function setup({ adminEmail = "ignacioamaya04@gmail.com" } = {}) {
  const calls = [];
  const transport = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith("/auth/v1/user")) {
      return json({ id: adminId, email: adminEmail });
    }
    if (url.includes("/auth/v1/admin/users/")) return json({ id: managedUserId });
    if (url.includes("/rest/v1/usuarios?select=email%2Cauth_user_id")) {
      return json([{ email: oldEmail, auth_user_id: managedUserId }]);
    }
    if (url.includes("/rest/v1/usuarios?auth_user_id=")) return json([{ id: 2 }]);
    if (url.includes("/rest/v1/usuarios?select=id,email")) return json([]);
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

  assert.deepEqual(result, []);
  assert.ok(calls.some(call => call.url.includes("/rest/v1/usuarios?select=id,email")));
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

test("actualizar usuario sincroniza email de Auth, perfil y contraseña", async () => {
  const { calls, manage } = setup();
  const values = {
    email: "nuevo@example.invalid",
    username: "nuevo-usuario",
    nombre_completo: "Nombre de Prueba",
    notificaciones: ["internaciones", "Insumo de diabetes"],
    password: "nueva-clave-segura"
  };

  const result = await manage({
    accessToken: "fake-access-token",
    action: "update_user",
    id: managedUserId,
    values
  });

  const authUpdate = calls.find(call => call.url.includes("/auth/v1/admin/users/"));
  const profileUpdate = calls.find(call => call.options.method === "PATCH");
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(JSON.parse(authUpdate.options.body), {
    email: values.email,
    email_confirm: true,
    password: values.password
  });
  assert.deepEqual(JSON.parse(profileUpdate.options.body), {
    email: values.email,
    username: values.username,
    nombre_completo: values.nombre_completo,
    notificaciones: values.notificaciones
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
