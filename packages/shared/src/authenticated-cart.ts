/**
 * Authenticated PostgreSQL cart helpers.
 * Default OFF. Explicit true/1/yes/on enables the server-authoritative path.
 */

export function parseAuthenticatedCartEnabled(value?: string | boolean | null): boolean {
  if (value === true) return true;
  if (typeof value !== "string") return false;
  const v = value.trim().toLowerCase();
  if (!v) return false;
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

/** Non-null sentinel so PostgreSQL unique indexes can collide equal logical lines. */
export const CART_IDENTITY_NULL = "-";

export type CartIdentityInput = {
  catalogProductId: string;
  productId?: string | null;
  variantId?: string | null;
  sellerId?: string | null;
  merchantId?: string | null;
  shopId: string;
};

export function cartItemIdentityKey(input: CartIdentityInput): string {
  const n = (value?: string | null) => (value && value.trim() ? value.trim() : CART_IDENTITY_NULL);
  return [
    n(input.catalogProductId),
    n(input.productId),
    n(input.variantId),
    n(input.sellerId),
    n(input.merchantId),
    n(input.shopId)
  ].join("|");
}

export type CartPayloadLine = CartIdentityInput & { quantity: number };

export function canonicalCartPayload(lines: CartPayloadLine[]): string {
  return lines
    .map((line) => `${cartItemIdentityKey(line)}:${line.quantity}`)
    .sort()
    .join("\n");
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isDurableGuestCartId(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export async function hashCartPayload(lines: CartPayloadLine[]): Promise<string> {
  const canonical = canonicalCartPayload(lines);
  if (!globalThis.crypto?.subtle) {
    throw new Error("SHA-256 is unavailable");
  }
  const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(buf)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function newDurableGuestCartId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
