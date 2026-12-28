/**
 * Local admin actions for I7 browser scenarios. Loopback API only.
 * Does not print emails, phones, tokens, or connection strings.
 */
import "./local-regression-guard-autorun.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-i7", "browser-fixtures.json"), "utf8")) as {
  password: string;
  users: Record<string, { id: string; email: string }>;
};

const action = process.argv[2];
const targetId = process.argv[3];
if (!action || !targetId) {
  console.error("Usage: npx tsx scripts/i7-browser-admin.ts --approve|--suspend-courier|--suspend-global <user-id>");
  process.exit(1);
}

const login = await fetch("http://127.0.0.1:4000/v1/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: fixtures.users.admin.email, password: fixtures.password })
});
const loginBody = (await login.json()) as { token?: string; error?: string };
if (!login.ok || !loginBody.token) {
  console.error(JSON.stringify({ ok: false, step: "login", status: login.status }));
  process.exit(1);
}

const path =
  action === "--approve"
    ? `/v1/admin/workers/${targetId}/approve`
    : action === "--suspend-courier"
      ? `/v1/admin/workers/${targetId}/suspend`
      : action === "--suspend-global"
        ? `/v1/admin/accounts/${targetId}/suspend`
        : null;
if (!path) {
  console.error("Unknown action");
  process.exit(1);
}

const response = await fetch(`http://127.0.0.1:4000${path}`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: `Bearer ${loginBody.token}`
  },
  body:
    action === "--approve"
      ? undefined
      : JSON.stringify({ reason: action === "--suspend-global" ? "I7 synthetic global suspension" : "I7 synthetic suspend" })
});
const body = (await response.json().catch(() => null)) as { error?: string } | null;
console.log(
  JSON.stringify({
    ok: response.ok,
    status: response.status,
    action,
    targetId,
    error: body && typeof body.error === "string" ? body.error : undefined
  })
);
if (!response.ok) process.exit(1);
