import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-j6", "browser-fixtures.json"), "utf8")) as {
  users: { admin: { id: string } };
};
await prisma.user.update({
  where: { id: fixtures.users.admin.id },
  data: { roles: ["CLIENT"], defaultRole: "CLIENT" }
});
console.log(JSON.stringify({ ok: true, revoked: true }));
await closeLocalTestResources();
