import { api } from "./api";

let cached: boolean | null = null;

/** Missing or failed public-config keeps the durable cart off. */
export function authenticatedCartEnabled(): boolean {
  return cached === true;
}

export async function refreshAuthenticatedCartFlag(): Promise<boolean> {
  try {
    const cfg = await api.commercePublicConfig();
    cached = cfg.authenticatedCartEnabled === true;
  } catch {
    cached = false;
  }
  return cached === true;
}
