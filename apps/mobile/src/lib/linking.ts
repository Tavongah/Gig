import Constants from "expo-constants";

const extra = Constants.expoConfig?.extra as { apiUrl?: string; webUrl?: string } | undefined;
const apiUrl = extra?.apiUrl ?? "http://localhost:4000/v1";
const RETURN_PATH_KEY = "duts.auth.return-path";

const webOrigins = [
  "http://localhost:8081",
  "http://localhost:19006",
  process.env.EXPO_PUBLIC_WEB_URL,
  extra?.webUrl,
  apiUrl.replace(/\/v1\/?$/, "")
].filter((value): value is string => Boolean(value));

export const appLinkingPrefixes = Array.from(new Set([...webOrigins, "gigflow://"]));

function currentWebPath(): string | null {
  if (typeof window === "undefined") return null;
  const path = `${window.location.pathname}${window.location.search}`;
  if (!path || path === "/" || path.startsWith("/login")) return null;
  return path;
}

export function rememberAuthReturnPath(path = currentWebPath()): void {
  if (!path || typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(RETURN_PATH_KEY, path);
}

export function consumeAuthReturnPath(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  const path = sessionStorage.getItem(RETURN_PATH_KEY);
  if (!path) return null;
  sessionStorage.removeItem(RETURN_PATH_KEY);
  return path;
}

export function restoreAuthReturnPath(): void {
  if (typeof window === "undefined") return;
  const path = consumeAuthReturnPath();
  if (!path) return;
  if (`${window.location.pathname}${window.location.search}` === path) return;
  window.history.replaceState({}, "", path);
}

export function getRestoredInitialURL(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const path = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(RETURN_PATH_KEY);
  if (path) {
    window.history.replaceState({}, "", path);
    return `${window.location.origin}${path}`;
  }
  return window.location.href;
}
