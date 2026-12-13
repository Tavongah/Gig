/**
 * Fail-closed API host policy. Plain CommonJS so Expo can evaluate
 * app.config.ts without a TypeScript require hook. The .ts module re-exports this.
 */

const PRODUCTION_API_HOST = "api.duts.tech";

/** APP_ENV values that may use a remote API, including https://api.duts.tech. */
const RELEASE_APP_ENVS = new Set(["production", "staging", "pilot", "preview"]);

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

class ApiHostRejectedError extends Error {
  constructor(host, message) {
    super(message);
    this.name = "ApiHostRejectedError";
    this.host = host;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function isApiHostRejectedError(error) {
  return error instanceof ApiHostRejectedError || (error instanceof Error && error.name === "ApiHostRejectedError");
}

/**
 * Bundle env can disagree with the inlined EXPO_PUBLIC_APP_ENV after a stale
 * Metro graph. An explicit development value wins so a baked release label
 * cannot authorize a remote host. A missing process env keeps the baked
 * manifest value so a production bundle still allows api.duts.tech.
 */
function resolveAppEnvForApiGuard(input) {
  const extra = normalizeEnv(input.extraAppEnv);
  const processEnv = normalizeEnv(input.processAppEnv);
  if (processEnv == null) return extra ?? "development";
  if (processEnv === "development") return "development";
  return processEnv;
}

function apiHostname(apiUrl) {
  try {
    return new URL(apiUrl).hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

function isLoopbackApiHost(hostname) {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase().replace(/\.$/, ""));
}

function remoteApiOverrideEnabled(value) {
  return (value ?? "").trim() === "1";
}

function assertApiHostAllowed(input) {
  const appEnv = normalizeEnv(input.appEnv) ?? "development";
  const hostname = apiHostname(input.apiUrl);

  if (RELEASE_APP_ENVS.has(appEnv)) return;

  if (appEnv === "device") {
    if (
      !String(input.apiUrl ?? "").trim() ||
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === PRODUCTION_API_HOST
    ) {
      throw new ApiHostRejectedError(
        hostname || String(input.apiUrl ?? "").trim() || "(empty API URL)",
        "The device-testing profile needs EXPO_PUBLIC_API_URL set to a reachable non-production DUTS API. Localhost and https://api.duts.tech are not allowed."
      );
    }
    return;
  }

  if (hostname && isLoopbackApiHost(hostname)) return;
  if (remoteApiOverrideEnabled(input.allowRemoteApi)) return;

  const label = hostname || String(input.apiUrl ?? "").trim() || "(empty API URL)";
  const shown =
    String(input.apiUrl ?? "").trim() && String(input.apiUrl).trim() !== label
      ? `${label} (${String(input.apiUrl).trim()})`
      : label;
  throw new ApiHostRejectedError(
    label,
    `Development will not send requests to ${shown}. Ordinary local development only allows localhost and 127.0.0.1. Set EXPO_PUBLIC_ALLOW_REMOTE_API=1 only when this remote host is deliberate.`
  );
}

/** Runs the host check before `send`, so a rejection never starts the request. */
function performGuardedSend(input, send) {
  assertApiHostAllowed(input);
  return send();
}

function normalizeEnv(value) {
  if (value == null) return null;
  const trimmed = String(value).trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

module.exports = {
  PRODUCTION_API_HOST,
  RELEASE_APP_ENVS,
  ApiHostRejectedError,
  isApiHostRejectedError,
  resolveAppEnvForApiGuard,
  apiHostname,
  isLoopbackApiHost,
  remoteApiOverrideEnabled,
  assertApiHostAllowed,
  performGuardedSend
};
