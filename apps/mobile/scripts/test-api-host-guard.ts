/**
 * Fail-closed local API host policy. No Metro, no network.
 * Run: npm run test:api-host-guard --workspace=@gigflow/mobile
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ApiHostRejectedError,
  assertApiHostAllowed,
  performGuardedSend,
  resolveAppEnvForApiGuard,
  type ApiHostGuardInput
} from "../src/lib/api-host-guard";

const here = fileURLToPath(new URL(".", import.meta.url));
const mobileRoot = resolve(here, "..");

let passed = 0;

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
  passed += 1;
}

function allows(input: ApiHostGuardInput): void {
  assert.doesNotThrow(() => assertApiHostAllowed(input));
  passed += 1;
}

function rejects(input: ApiHostGuardInput, host: string): ApiHostRejectedError {
  let fetched = 0;
  try {
    performGuardedSend(input, () => {
      fetched += 1;
      return "sent";
    });
    throw new Error(`expected rejection for ${input.apiUrl} (${input.appEnv ?? "unset"})`);
  } catch (error) {
    if (!(error instanceof ApiHostRejectedError)) throw error;
    check(fetched === 0, `fetch ran before rejection for ${input.apiUrl}`);
    check(error.host === host, `rejected host ${error.host} !== ${host}`);
    check(
      error.message.includes(`Development will not send requests to ${host}`) ||
        error.message.includes("Localhost and https://api.duts.tech are not allowed."),
      `unexpected message: ${error.message}`
    );
    if ((input.appEnv ?? "development").toLowerCase() !== "device") {
      check(error.message.includes("Development will not send requests"), error.message);
    }
    return error;
  }
}

function allowsWithoutSendingEarly(input: ApiHostGuardInput): void {
  let fetched = 0;
  const result = performGuardedSend(input, () => {
    fetched += 1;
    return "sent";
  });
  check(result === "sent" && fetched === 1, "allowed host did not send");
}

const loopback = ["http://localhost:4000/v1", "http://127.0.0.1:4000/v1", "http://LOCALHOST:4000/v1", "http://[::1]:4000/v1"];
for (const apiUrl of loopback) {
  allows({ apiUrl, appEnv: "development" });
  allows({ apiUrl, appEnv: undefined });
  allows({ apiUrl, appEnv: "" });
}
allowsWithoutSendingEarly({ apiUrl: "http://127.0.0.1:4000/v1", appEnv: "development" });

rejects({ apiUrl: "https://api.duts.tech/v1", appEnv: "development" }, "api.duts.tech");
rejects({ apiUrl: "https://API.duts.tech/v1", appEnv: "development" }, "api.duts.tech");
rejects({ apiUrl: "https://api.duts.tech/v1", appEnv: undefined }, "api.duts.tech");
rejects({ apiUrl: "http://192.168.0.165:4000/v1", appEnv: "development" }, "192.168.0.165");
rejects({ apiUrl: "https://example.test/v1", appEnv: "development" }, "example.test");
rejects({ apiUrl: "not a url", appEnv: "development" }, "not a url");
rejects({ apiUrl: "", appEnv: "development" }, "(empty API URL)");

allows({
  apiUrl: "https://api.duts.tech/v1",
  appEnv: "development",
  allowRemoteApi: "1"
});
allows({
  apiUrl: "http://192.168.0.165:4000/v1",
  appEnv: "development",
  allowRemoteApi: " 1 "
});
rejects(
  { apiUrl: "https://api.duts.tech/v1", appEnv: "development", allowRemoteApi: "true" },
  "api.duts.tech"
);
rejects(
  { apiUrl: "https://api.duts.tech/v1", appEnv: "development", allowRemoteApi: "0" },
  "api.duts.tech"
);

for (const appEnv of ["production", "staging", "pilot", "preview", "Production"]) {
  allows({ apiUrl: "https://api.duts.tech/v1", appEnv });
  allowsWithoutSendingEarly({ apiUrl: "https://api.duts.tech/v1", appEnv });
}

allows({ apiUrl: "http://192.168.0.165:4000/v1", appEnv: "device" });
allows({ apiUrl: "http://10.0.0.8:4000/v1", appEnv: "device" });
rejects({ apiUrl: "http://localhost:4000/v1", appEnv: "device" }, "localhost");
rejects({ apiUrl: "http://127.0.0.1:4000/v1", appEnv: "device" }, "127.0.0.1");
rejects({ apiUrl: "https://api.duts.tech/v1", appEnv: "device" }, "api.duts.tech");
rejects(
  { apiUrl: "http://localhost:4000/v1", appEnv: "device", allowRemoteApi: "1" },
  "localhost"
);
rejects(
  { apiUrl: "https://api.duts.tech/v1", appEnv: "device", allowRemoteApi: "1" },
  "api.duts.tech"
);

check(
  resolveAppEnvForApiGuard({ extraAppEnv: "development", processAppEnv: undefined }) === "development",
  "baked development stays development"
);
check(
  resolveAppEnvForApiGuard({ extraAppEnv: "production", processAppEnv: undefined }) === "production",
  "production bundle without a process env stays production"
);
check(
  resolveAppEnvForApiGuard({ extraAppEnv: "production", processAppEnv: "development" }) === "development",
  "inlined development wins over a stale release label"
);
check(
  resolveAppEnvForApiGuard({ extraAppEnv: null, processAppEnv: null }) === "development",
  "unset env is local development"
);
rejects(
  {
    apiUrl: "https://api.duts.tech/v1",
    appEnv: resolveAppEnvForApiGuard({ extraAppEnv: "development", processAppEnv: undefined })
  },
  "api.duts.tech"
);
allows({
  apiUrl: "https://api.duts.tech/v1",
  appEnv: resolveAppEnvForApiGuard({ extraAppEnv: "production", processAppEnv: undefined })
});

const apiSource = readFileSync(resolve(mobileRoot, "src/lib/api.ts"), "utf8");
const requestStart = apiSource.indexOf("async function request<");
const requestEnd = apiSource.indexOf("export const api", requestStart);
const requestBody = apiSource.slice(requestStart, requestEnd);
const guardAt = requestBody.indexOf("guardedApiSend(");
const fetchAt = requestBody.indexOf("fetch(");
const rethrowAt = requestBody.indexOf("isApiHostRejectedError(error)");
const networkAt = requestBody.indexOf("Unable to reach DUTS right now");
check(guardAt >= 0 && fetchAt > guardAt, "request() must guard before fetch");
check(rethrowAt > guardAt && rethrowAt < networkAt, "host rejection must not be rewritten as a network error");
check(apiSource.includes('request<ApiSession>("/auth/login"'), "login still goes through request()");
check(apiSource.includes('apiUrl = extra?.apiUrl ?? "http://localhost:4000/v1"'), "missing extra still defaults to loopback");

const socketSource = readFileSync(resolve(mobileRoot, "src/hooks/useSocket.ts"), "utf8");
const socketGuard = socketSource.indexOf("guardedApiSend(");
const socketIo = socketSource.indexOf("io(socketUrl");
check(socketGuard >= 0 && socketIo > socketGuard, "socket must guard before connecting");

const configSource = readFileSync(resolve(mobileRoot, "app.config.ts"), "utf8");
check(configSource.includes('if (appEnv === "device")'), "device guard remains");
check(
  configSource.includes(
    "The device-testing profile needs EXPO_PUBLIC_API_URL set to a reachable non-production DUTS API. Localhost and https://api.duts.tech are not allowed."
  ),
  "device guard message remains"
);
check(configSource.includes("assertApiHostAllowed({"), "config eval uses the shared guard");
check(configSource.includes('loadEnv({ path: path.resolve(__dirname, "../../.env") })'), "root .env still loads first");
check(!configSource.includes("EXPO_PUBLIC_ALLOW_REMOTE_API=1"), "config must not turn the override on");

const eas = readFileSync(resolve(mobileRoot, "eas.json"), "utf8");
check(!eas.includes("EXPO_PUBLIC_ALLOW_REMOTE_API"), "eas profiles must not set the remote override");
check(eas.includes('"EXPO_PUBLIC_APP_ENV": "device"'), "device profile remains");
check(eas.includes("http://127.0.0.1:4016/v1"), "development profile uses USB-forwarded loopback");
check(eas.includes('"EXPO_PUBLIC_APP_ENV": "development"'), "development profile stays development");
check(eas.includes("http://192.168.0.170:4000/v1"), "device profile LAN host tracks current Wi-Fi");
check(!eas.includes("http://192.168.0.165:4000/v1"), "stale 192.168.0.165 is not baked into EAS");
check(eas.includes('"EXPO_PUBLIC_APP_ENV": "production"'), "production profile remains");
check(eas.includes('"EXPO_PUBLIC_APP_ENV": "staging"'), "preview profile uses staging");
check(eas.includes('"EXPO_PUBLIC_APP_ENV": "pilot"'), "pilot profile remains");

type ProbeResult = {
  ok: boolean;
  apiUrl?: string;
  appEnv?: string;
  message?: string;
  fetched?: number;
};

function childEnv(overrides: Record<string, string | null>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (
      upper === "EXPO_PUBLIC_API_URL" ||
      upper === "EXPO_PUBLIC_APP_ENV" ||
      upper === "EXPO_PUBLIC_ALLOW_REMOTE_API"
    ) {
      delete env[key];
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value == null) delete env[key];
    else env[key] = value;
  }
  return env;
}

function probe(overrides: Record<string, string | null>): ProbeResult {
  const result = spawnSync("npx", ["--no-install", "tsx", "scripts/probe-app-config-api-target.ts"], {
    cwd: mobileRoot,
    env: childEnv(overrides),
    encoding: "utf8",
    shell: true
  });
  const text = `${result.stdout ?? ""}`;
  const jsonLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .at(-1);
  if (!jsonLine) {
    throw new Error(`app.config probe produced no JSON (status ${result.status}): ${result.stderr ?? ""}`);
  }
  return JSON.parse(jsonLine) as ProbeResult;
}

function expectConfigOk(overrides: Record<string, string | null>, apiUrl: string, appEnv: string): void {
  const result = probe(overrides);
  check(result.ok, result.message ?? "config should load");
  check(result.apiUrl === apiUrl, `resolved ${result.apiUrl} !== ${apiUrl}`);
  check(result.appEnv === appEnv, `app env ${result.appEnv} !== ${appEnv}`);
  check(result.fetched === 0, "config eval must not fetch");
}

function expectConfigReject(overrides: Record<string, string | null>, snippet: string): void {
  const result = probe(overrides);
  check(!result.ok, "config should reject");
  check(result.message?.includes(snippet), result.message ?? "missing rejection message");
  check(result.fetched === 0, "rejected config must not fetch");
}

expectConfigOk(
  { EXPO_PUBLIC_APP_ENV: "development", EXPO_PUBLIC_API_URL: "http://127.0.0.1:4000/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "http://127.0.0.1:4000/v1",
  "development"
);
expectConfigOk(
  { EXPO_PUBLIC_APP_ENV: "development", EXPO_PUBLIC_API_URL: "http://localhost:4000/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "http://localhost:4000/v1",
  "development"
);
expectConfigOk(
  { EXPO_PUBLIC_APP_ENV: null, EXPO_PUBLIC_API_URL: "http://localhost:4000/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "http://localhost:4000/v1",
  "development"
);
expectConfigReject(
  { EXPO_PUBLIC_APP_ENV: "development", EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "Development will not send requests to api.duts.tech"
);
expectConfigReject(
  { EXPO_PUBLIC_APP_ENV: null, EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "Development will not send requests to api.duts.tech"
);
expectConfigReject(
  { EXPO_PUBLIC_APP_ENV: "development", EXPO_PUBLIC_API_URL: "https://example.test/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "Development will not send requests to example.test"
);
expectConfigOk(
  {
    EXPO_PUBLIC_APP_ENV: "development",
    EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1",
    EXPO_PUBLIC_ALLOW_REMOTE_API: "1"
  },
  "https://api.duts.tech/v1",
  "development"
);
expectConfigOk(
  { EXPO_PUBLIC_APP_ENV: "production", EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "https://api.duts.tech/v1",
  "production"
);
expectConfigOk(
  { EXPO_PUBLIC_APP_ENV: "staging", EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "https://api.duts.tech/v1",
  "staging"
);
expectConfigOk(
  { EXPO_PUBLIC_APP_ENV: "pilot", EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "https://api.duts.tech/v1",
  "pilot"
);
expectConfigReject(
  { EXPO_PUBLIC_APP_ENV: "device", EXPO_PUBLIC_API_URL: "http://localhost:4000/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "Localhost and https://api.duts.tech are not allowed."
);
expectConfigReject(
  { EXPO_PUBLIC_APP_ENV: "device", EXPO_PUBLIC_API_URL: "http://127.0.0.1:4000/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "Localhost and https://api.duts.tech are not allowed."
);
expectConfigReject(
  { EXPO_PUBLIC_APP_ENV: "device", EXPO_PUBLIC_API_URL: "https://api.duts.tech/v1", EXPO_PUBLIC_ALLOW_REMOTE_API: "" },
  "Localhost and https://api.duts.tech are not allowed."
);
expectConfigOk(
  {
    EXPO_PUBLIC_APP_ENV: "device",
    EXPO_PUBLIC_API_URL: "http://192.168.0.165:4000/v1",
    EXPO_PUBLIC_ALLOW_REMOTE_API: ""
  },
  "http://192.168.0.165:4000/v1",
  "device"
);

console.log(`PASS api-host-guard checks=${passed}`);
