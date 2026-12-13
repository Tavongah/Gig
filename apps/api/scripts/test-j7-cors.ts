/**
 * J7 production CORS policy. No network. Does not print secrets.
 * Run: npx tsx scripts/test-j7-cors.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCTION_WEB_ORIGINS, selectCorsOrigin } from "../src/config/cors-origin.js";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const here = dirname(fileURLToPath(import.meta.url));

function main() {
  assert.equal(selectCorsOrigin({ corsOrigins: "*", nodeEnv: "development" }), true);
  assert.equal(selectCorsOrigin({ corsOrigins: "*", nodeEnv: "test" }), true);
  assert.equal(selectCorsOrigin({ corsOrigins: "", nodeEnv: "development" }), true);
  check("development and test still honor wildcard for local clients");

  const productionStar = selectCorsOrigin({
    corsOrigins: "*",
    nodeEnv: "production",
    appEnv: "production"
  });
  assert.deepEqual(productionStar, [...PRODUCTION_WEB_ORIGINS]);
  assert.equal(Array.isArray(productionStar) && productionStar.includes("*"), false);
  check("production wildcard is replaced with explicit https web origins");

  for (const appEnv of ["production", "pilot", "staging"]) {
    const selected = selectCorsOrigin({
      corsOrigins: "https://app.duts.tech,http://localhost:8081,http://127.0.0.1:8081,http://192.168.0.165:8081,*",
      nodeEnv: "development",
      appEnv
    });
    assert.ok(Array.isArray(selected), `${appEnv} must not reflect any origin`);
    assert.equal(selected.includes("http://localhost:8081"), false, `${appEnv} strips localhost`);
    assert.equal(selected.includes("http://127.0.0.1:8081"), false, `${appEnv} strips loopback`);
    assert.equal(selected.includes("http://192.168.0.165:8081"), false, `${appEnv} strips RFC1918`);
    assert.equal(selected.includes("*"), false);
    assert.ok(selected.includes("https://app.duts.tech"));
  }
  check("release APP_ENV strips loopback, LAN, and wildcard even if NODE_ENV is development");

  const onlyLocal = selectCorsOrigin({
    corsOrigins: "http://localhost:8081,http://127.0.0.1:5173",
    nodeEnv: "production"
  });
  assert.deepEqual(onlyLocal, [...PRODUCTION_WEB_ORIGINS]);
  check("production with only loopback origins falls back to approved web clients");

  const explicit = selectCorsOrigin({
    corsOrigins: "https://app.duts.tech,https://admin.duts.tech",
    nodeEnv: "production",
    appEnv: "production"
  });
  assert.deepEqual(explicit, ["https://app.duts.tech", "https://admin.duts.tech"]);
  check("production keeps an explicit https allow-list");

  const localList = selectCorsOrigin({
    corsOrigins: "http://127.0.0.1:8081,http://localhost:8081",
    nodeEnv: "development"
  });
  assert.deepEqual(localList, ["http://127.0.0.1:8081", "http://localhost:8081"]);
  check("local development exceptions do not require wildcard");

  const appSource = readFileSync(resolve(here, "../src/app.ts"), "utf8");
  assert.match(appSource, /origin: corsOrigin/);
  assert.match(appSource, /credentials: true/);
  assert.match(appSource, /resolveCorsOrigin/);
  const helmetBlock = appSource.slice(appSource.indexOf("helmet("), appSource.indexOf("const corsOrigin"));
  assert.match(helmetBlock, /env.NODE_ENV === "production"/);
  check("Helmet production CORP stays same-origin; CORS remains credentialed");

  const example = readFileSync(resolve(here, "../../../deploy/digitalocean/.env.production.example"), "utf8");
  assert.match(example, /CORS_ORIGINS=https:\/\/admin\.duts\.tech,https:\/\/app\.duts\.tech/);
  assert.equal(example.includes("localhost"), false);
  check("production example CORS list has no localhost exception");

  console.log(`J7 CORS passed ${passed.length} checks`);
}

try {
  main();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : "j7 cors failed";
  console.error(message);
  process.exitCode = 1;
}
