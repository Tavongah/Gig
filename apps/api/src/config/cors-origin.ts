/**
 * CORS origin policy. Browser-only. Native apps typically send no Origin.
 * CORS is not authentication. Local loopback exceptions never apply in
 * production, pilot, or staging even if CORS_ORIGINS still contains them.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const RELEASE_APP_ENVS = new Set(["production", "pilot", "staging"]);

/** Approved public web clients. Native apps do not need to be listed. */
export const PRODUCTION_WEB_ORIGINS = [
  "https://app.duts.tech",
  "https://admin.duts.tech",
  "https://www.duts.tech",
  "https://duts.tech"
] as const;

export function isReleaseCorsEnv(nodeEnv: string, appEnv?: string): boolean {
  const node = (nodeEnv ?? "").trim().toLowerCase();
  const app = (appEnv ?? node).trim().toLowerCase();
  return node === "production" || RELEASE_APP_ENVS.has(app);
}

function isPrivateIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function originAllowedInRelease(origin: string): boolean {
  if (!origin || origin === "*") return false;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:") return false;
    if (LOOPBACK_HOSTS.has(host) || isPrivateIpv4(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function selectCorsOrigin(input: {
  corsOrigins: string;
  nodeEnv: string;
  appEnv?: string;
}): true | string[] {
  const raw = input.corsOrigins
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (!isReleaseCorsEnv(input.nodeEnv, input.appEnv)) {
    if (raw.length === 0 || raw.includes("*")) return true;
    return raw;
  }

  const explicit = raw.filter(originAllowedInRelease);
  const list = explicit.length > 0 ? explicit : [...PRODUCTION_WEB_ORIGINS];
  return [...new Set(list)];
}
