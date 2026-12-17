/**
 * Full DUTS regression suite (API scripts + mobile UI scripts + typechecks).
 * Loads apps/api/.env for credentials; pins DATABASE_URL to 127.0.0.1:55432/<database>.
 *
 * usage: node scripts/duts-run-suite-fresh.mjs <repo> <database> <outdir> [redisDb]
 *
 * Isolated environment: credentials come from the repo env files, not the parent
 * shell. NODE_ENV is cleared so a leaked test value cannot change payment mode.
 * Redis database 1 is the regression database. Database 0 is left for the
 * long-running local outbox worker, which pins loopback Redis without a db index.
 */
import { readdirSync, mkdirSync, appendFileSync, writeFileSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const repo = process.argv[2];
const database = process.argv[3];
const outDir = process.argv[4];
const redisDb = process.argv[5] ?? "1";
if (!repo || !database || !outDir || !/^duts_gig_dev(_[a-z0-9_]+)?$/.test(database) || !/^[0-9]$/.test(redisDb)) {
  console.error("usage: node duts-run-suite-fresh.mjs <repo> <database> <outdir> [redisDb]");
  process.exit(2);
}

function loadEnvFile(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

delete process.env.DATABASE_URL;
delete process.env.REDIS_URL;
delete process.env.NODE_ENV;
loadEnvFile(resolve(repo, ".env"));
loadEnvFile(resolve(repo, "apps/api/.env"));
const raw = process.env.DATABASE_URL || "";
const parsed = new URL(raw);
if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55432") {
  console.error(`refusing host=${parsed.hostname} port=${parsed.port || "missing"}`);
  process.exit(1);
}
parsed.pathname = `/${database}`;
const databaseUrl = parsed.toString();
const redisUrl = `redis://127.0.0.1:56379/${redisDb}`;
mkdirSync(outDir, { recursive: true });
const jsonl = resolve(outDir, "results.jsonl");
const logPath = resolve(outDir, "suite.log");
writeFileSync(jsonl, "");
writeFileSync(
  logPath,
  `start ${new Date().toISOString()} database=${database} redisDb=${redisDb} sha=${process.env.DUTS_SUITE_GIT_SHA || "unknown"}\n`
);

function redact(text) {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s)'"]+/gi, "postgresql://***")
    .replace(/redis:\/\/[^\s)'"]+/gi, "redis://***")
    .replace(/(password|secret|token|authorization)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1$2***");
}

function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already exited
    }
  }
}

function run(cmd, args, cwd, timeoutMs) {
  return new Promise((resolveRun) => {
    let timedOut = false;
    let settled = false;
    const child = spawn(cmd, args, {
      cwd,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        REDIS_URL: redisUrl
      },
      shell: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    let hardKillTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      hardKillTimer = setTimeout(() => killProcessTree(child.pid), 5000);
    }, timeoutMs);
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardKillTimer);
      const exit = timedOut ? 1 : (code ?? 1);
      resolveRun({ code: exit, out, reason: timedOut ? "TIMEOUT" : undefined });
    };
    child.stdout.on("data", (buf) => {
      out += buf.toString();
      if (out.length > 200_000) out = out.slice(-120_000);
    });
    child.stderr.on("data", (buf) => {
      out += buf.toString();
      if (out.length > 200_000) out = out.slice(-120_000);
    });
    child.on("error", () => finish(1));
    child.on("close", (code) => finish(code));
  });
}

function recordResult(name, result, seconds, tailSlice) {
  const tail = redact(result.out).trim().split(/\r?\n/).slice(tailSlice).join("\n");
  const row = { name, exit: result.code, seconds, tail };
  if (result.reason) row.reason = result.reason;
  appendFileSync(jsonl, JSON.stringify(row) + "\n");
  const tag = result.reason ? `${result.code} TIMEOUT` : String(result.code);
  appendFileSync(logPath, `\n===== ${tag} ${name} ${seconds}s =====\n${tail}\n`);
  if (result.reason === "TIMEOUT") {
    appendFileSync(
      logPath,
      `DIAGNOSTIC: killed after ${seconds}s (soft SIGTERM then process-tree kill); exit recorded as 1 TIMEOUT\n`
    );
  }
  return row;
}

const scriptDir = resolve(repo, "apps/api/scripts");
const files = readdirSync(scriptDir)
  .filter((name) => name.startsWith("test-") && name.endsWith(".ts"))
  .sort();

let failed = 0;
for (const name of files) {
  const started = Date.now();
  process.stdout.write(`RUN ${name}\n`);
  const result = await run("npx", ["tsx", `scripts/${name}`], resolve(repo, "apps/api"), 180_000);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  recordResult(name, result, seconds, -30);
  if (result.code !== 0) failed += 1;
  const suffix = result.reason ? `\t${result.reason}` : "";
  process.stdout.write(`DONE ${result.code}\t${name}\t${seconds}s${suffix}\n`);
}

const mobileFails = ["test-account-dashboard-ui.ts", "test-bigie-stage-a-ui.ts"];
for (const name of mobileFails) {
  const started = Date.now();
  process.stdout.write(`RUN mobile ${name}\n`);
  const result = await run("npx", ["tsx", `scripts/${name}`], resolve(repo, "apps/mobile"), 120_000);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const label = `mobile/${name}`;
  recordResult(label, result, seconds, -20);
  if (result.code !== 0) failed += 1;
  const suffix = result.reason ? `\t${result.reason}` : "";
  process.stdout.write(`DONE ${result.code}\t${label}\t${seconds}s${suffix}\n`);
}

const typechecks = [
  ["packages/shared", "typecheck/shared"],
  ["apps/api", "typecheck/api"],
  ["apps/admin", "typecheck/admin"],
  ["apps/mobile", "typecheck/mobile"]
];
for (const [workspace, label] of typechecks) {
  const started = Date.now();
  process.stdout.write(`RUN ${label}\n`);
  const result = await run("npx", ["tsc", "-p", "tsconfig.json", "--noEmit"], resolve(repo, workspace), 300_000);
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  recordResult(label, result, seconds, -30);
  if (result.code !== 0) failed += 1;
  const suffix = result.reason ? `\t${result.reason}` : "";
  process.stdout.write(`DONE ${result.code}\t${label}\t${seconds}s${suffix}\n`);
}

appendFileSync(logPath, `\nSUITE_DONE failed=${failed} ${new Date().toISOString()}\n`);
process.stdout.write(`SUITE_DONE failed=${failed}\n`);
process.exit(failed === 0 ? 0 : 1);