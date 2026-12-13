/**
 * PostgreSQL-backed authenticated cart. Redis is optional cache/legacy only.
 * Cart mutations do not create CommerceOrder, Gig, Payment, or earnings.
 * Stored unitPriceCents is a display snapshot, not checkout authority.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  canonicalCartPayload,
  cartItemIdentityKey,
  isDurableGuestCartId,
  parseAuthenticatedCartEnabled,
  type CartPayloadLine
} from "@gigflow/shared";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { redis } from "../../config/redis.js";

type Tx = Prisma.TransactionClient;

const LEGACY_CLAIM_PREFIX = "cart:claim:";
const LEGACY_TTL_SECONDS = 60 * 24 * 60 * 60;

export type CartLineInput = CartPayloadLine & {
  name?: string | null;
  imageUrl?: string | null;
  sizeLabel?: string | null;
  unitPriceCents?: number | null;
};

export type PublicCartItem = {
  id: string;
  catalogProductId: string;
  productId: string | null;
  variantId: string | null;
  sellerId: string | null;
  merchantId: string | null;
  shopId: string;
  identityKey: string;
  quantity: number;
  name: string | null;
  imageUrl: string | null;
  sizeLabel: string | null;
  unitPriceCents: number | null;
};

export type PublicCart = {
  id: string;
  userId: string;
  shopId: string | null;
  revision: number;
  items: PublicCartItem[];
};

export function isAuthenticatedCartEnabled(): boolean {
  return parseAuthenticatedCartEnabled(process.env.AUTHENTICATED_CART_ENABLED);
}

export function assertAuthenticatedCartEnabled(): void {
  if (!isAuthenticatedCartEnabled()) {
    throw new AppError("Authenticated cart is not enabled.", 404, "AUTHENTICATED_CART_DISABLED");
  }
}

export function hashCartPayload(lines: CartPayloadLine[]): string {
  return createHash("sha256").update(canonicalCartPayload(lines)).digest("hex");
}

function presentItem(row: {
  id: string;
  catalogProductId: string;
  productId: string | null;
  variantId: string | null;
  sellerId: string | null;
  merchantId: string | null;
  shopId: string;
  identityKey: string;
  quantity: number;
  name: string | null;
  imageUrl: string | null;
  sizeLabel: string | null;
  unitPriceCents: number | null;
}): PublicCartItem {
  return {
    id: row.id,
    catalogProductId: row.catalogProductId,
    productId: row.productId,
    variantId: row.variantId,
    sellerId: row.sellerId,
    merchantId: row.merchantId,
    shopId: row.shopId,
    identityKey: row.identityKey,
    quantity: row.quantity,
    name: row.name,
    imageUrl: row.imageUrl,
    sizeLabel: row.sizeLabel,
    unitPriceCents: row.unitPriceCents
  };
}

async function loadPublicCart(tx: Tx | typeof prisma, userId: string): Promise<PublicCart> {
  const cart = await tx.shoppingCart.findUnique({
    where: { userId },
    include: { items: { orderBy: { createdAt: "asc" } } }
  });
  if (!cart) {
    return { id: "", userId, shopId: null, revision: 0, items: [] };
  }
  return {
    id: cart.id,
    userId: cart.userId,
    shopId: cart.shopId,
    revision: cart.revision,
    items: cart.items.map(presentItem)
  };
}

function assertRevision(actual: number, expected?: number): void {
  if (expected == null) {
    throw new AppError("Cart revision is required.", 400, "CART_REVISION_REQUIRED");
  }
  if (expected !== actual) {
    throw new AppError("Cart changed. Refresh and try again.", 409, "CART_REVISION_MISMATCH");
  }
}

function shopKeyFromLine(line: { sellerId?: string | null; merchantId?: string | null; shopId: string }): string {
  if (line.sellerId) return `seller:${line.sellerId}`;
  if (line.merchantId) return `shop:${line.merchantId}`;
  return `shop:${line.shopId}`;
}

function assertSameShop(cartShopId: string | null, line: CartLineInput, existingItems: Array<{ sellerId: string | null; merchantId: string | null; shopId: string }>): void {
  if (existingItems.length === 0 && !cartShopId) return;
  const incoming = shopKeyFromLine(line);
  const current = cartShopId
    ? cartShopId.startsWith("seller:") || cartShopId.startsWith("shop:")
      ? cartShopId
      : `shop:${cartShopId}`
    : existingItems[0]
      ? shopKeyFromLine(existingItems[0])
      : null;
  if (current && current !== incoming) {
    throw new AppError(
      "This item is from another shop. Choose which basket to keep.",
      409,
      "CART_SHOP_CONFLICT"
    );
  }
  const hasSeller = existingItems.some((item) => item.sellerId) || Boolean(line.sellerId);
  const hasShop = existingItems.some((item) => item.merchantId && !item.sellerId) || Boolean(line.merchantId && !line.sellerId);
  if (hasSeller && hasShop) {
    throw new AppError(
      "This item is from another shop. Choose which basket to keep.",
      409,
      "CART_SHOP_CONFLICT"
    );
  }
}

async function lockOrCreateCart(tx: Tx, userId: string) {
  let cart = await tx.shoppingCart.findUnique({ where: { userId } });
  if (!cart) {
    try {
      cart = await tx.shoppingCart.create({ data: { userId, revision: 1 } });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "P2002") throw error;
      cart = await tx.shoppingCart.findUniqueOrThrow({ where: { userId } });
    }
  }
  await tx.$queryRaw`SELECT "id" FROM "ShoppingCart" WHERE "id" = ${cart.id} FOR UPDATE`;
  return tx.shoppingCart.findUniqueOrThrow({
    where: { id: cart.id },
    include: { items: true }
  });
}

async function bumpCart(tx: Tx, cartId: string, shopId: string | null) {
  return tx.shoppingCart.update({
    where: { id: cartId },
    data: { revision: { increment: 1 }, shopId, updatedAt: new Date() }
  });
}

async function rememberOperation(
  tx: Tx,
  cartId: string,
  operationId: string | undefined,
  appliedRevision: number
): Promise<boolean> {
  if (!operationId) return false;
  const existing = await tx.shoppingCartOperation.findUnique({
    where: { cartId_operationId: { cartId, operationId } }
  });
  if (existing) return true;
  try {
    await tx.shoppingCartOperation.create({
      data: { cartId, operationId, appliedRevision }
    });
    return false;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2002") return true;
    throw error;
  }
}

async function assertVariantBelongsToCatalog(catalogProductId: string, variantId?: string | null): Promise<void> {
  if (!variantId) return;
  const flavor = await prisma.catalogProductFlavorOption.findFirst({
    where: { id: variantId, catalogProductId }
  });
  if (!flavor) throw new AppError("That option is no longer listed.", 404, "VARIANT_NOT_FOUND");
}

async function resolveOfferSnapshot(line: CartLineInput): Promise<CartLineInput> {
  if (line.sellerId) {
    const offer = await prisma.sellerOffer.findFirst({
      where: {
        OR: [{ id: line.sellerId }, { sellerId: line.sellerId, catalogProductId: line.catalogProductId }]
      },
      include: { catalogProduct: true, seller: true }
    });
    if (!offer) throw new AppError("That product is no longer listed.", 404, "PRODUCT_NOT_FOUND");
    await assertVariantBelongsToCatalog(offer.catalogProductId, line.variantId);
    return {
      ...line,
      catalogProductId: offer.catalogProductId,
      shopId: `seller:${offer.sellerId}`,
      sellerId: offer.id,
      merchantId: null,
      name: line.name ?? offer.catalogProduct?.name ?? null,
      unitPriceCents: line.unitPriceCents ?? offer.priceCents
    };
  }
  if (line.productId) {
    const product = await prisma.product.findUnique({
      where: { id: line.productId },
      include: { merchant: true, catalogProduct: true }
    });
    if (!product) throw new AppError("That product is no longer listed.", 404, "PRODUCT_NOT_FOUND");
    const catalogProductId = product.catalogProductId ?? line.catalogProductId;
    if (!catalogProductId) throw new AppError("That product is no longer listed.", 404, "PRODUCT_NOT_FOUND");
    await assertVariantBelongsToCatalog(catalogProductId, line.variantId);
    return {
      ...line,
      catalogProductId,
      productId: product.id,
      merchantId: product.merchantId,
      sellerId: null,
      shopId: product.merchantId,
      name: line.name ?? product.catalogProduct?.name ?? product.name,
      imageUrl: line.imageUrl ?? product.imageUrl ?? product.catalogProduct?.primaryImageUrl ?? null,
      sizeLabel: line.sizeLabel ?? product.catalogProduct?.sizeLabel ?? null,
      unitPriceCents: line.unitPriceCents ?? product.priceCents
    };
  }
  throw new AppError("A product id is required.", 400, "PRODUCT_REQUIRED");
}

function normalizeLine(input: CartLineInput): CartLineInput {
  const shopId = input.shopId || input.merchantId || (input.sellerId ? `seller:${input.sellerId}` : "");
  if (!shopId) throw new AppError("A shop is required.", 400, "SHOP_REQUIRED");
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 99) {
    throw new AppError("Quantity must be between 1 and 99.", 400, "INVALID_QUANTITY");
  }
  return {
    ...input,
    shopId,
    catalogProductId: input.catalogProductId,
    identityKey: cartItemIdentityKey({ ...input, shopId })
  } as CartLineInput;
}

export async function getAuthenticatedCart(userId: string): Promise<PublicCart> {
  if (isAuthenticatedCartEnabled()) {
    return loadPublicCart(prisma, userId);
  }
  const cart = await prisma.shoppingCart.findUnique({
    where: { userId },
    include: { items: { orderBy: { createdAt: "asc" } } }
  });
  if (!cart) {
    throw new AppError("Authenticated cart is not enabled.", 404, "AUTHENTICATED_CART_DISABLED");
  }
  return {
    id: cart.id,
    userId: cart.userId,
    shopId: cart.shopId,
    revision: cart.revision,
    items: cart.items.map(presentItem)
  };
}

export function assertCartCoversCheckoutLines(
  cart: PublicCart,
  lines: Array<{ productId: string; quantity: number; flavorOptionId?: string | null }>
): void {
  if (!lines.length) throw new AppError("Your cart is empty.", 400, "EMPTY_BASKET");
  for (const line of lines) {
    const match = cart.items.find(
      (item) => item.productId === line.productId && (item.variantId ?? null) === (line.flavorOptionId ?? null)
    );
    if (!match || match.quantity < line.quantity) {
      throw new AppError("Your basket changed. Refresh and try again.", 409, "CART_CHECKOUT_MISMATCH");
    }
  }
}

export async function addAuthenticatedCartItem(
  userId: string,
  raw: CartLineInput,
  operationId?: string
): Promise<PublicCart> {
  assertAuthenticatedCartEnabled();
  const resolved = normalizeLine(await resolveOfferSnapshot(raw));
  const identityKey = cartItemIdentityKey(resolved);

  return prisma.$transaction(async (tx) => {
    const cart = await lockOrCreateCart(tx, userId);
    if (operationId) {
      const replay = await tx.shoppingCartOperation.findUnique({
        where: { cartId_operationId: { cartId: cart.id, operationId } }
      });
      if (replay) return loadPublicCart(tx, userId);
    }
    assertSameShop(cart.shopId, resolved, cart.items);
    const existing = cart.items.find((item) => item.identityKey === identityKey);
    const nextQty = Math.min(99, (existing?.quantity ?? 0) + resolved.quantity);
    if (existing) {
      await tx.shoppingCartItem.update({
        where: { id: existing.id },
        data: {
          quantity: nextQty,
          name: resolved.name ?? existing.name,
          imageUrl: resolved.imageUrl ?? existing.imageUrl,
          sizeLabel: resolved.sizeLabel ?? existing.sizeLabel,
          unitPriceCents: resolved.unitPriceCents ?? existing.unitPriceCents
        }
      });
    } else {
      await tx.shoppingCartItem.create({
        data: {
          cartId: cart.id,
          catalogProductId: resolved.catalogProductId,
          productId: resolved.productId ?? null,
          variantId: resolved.variantId ?? null,
          sellerId: resolved.sellerId ?? null,
          merchantId: resolved.merchantId ?? null,
          shopId: resolved.shopId,
          identityKey,
          quantity: resolved.quantity,
          name: resolved.name ?? null,
          imageUrl: resolved.imageUrl ?? null,
          sizeLabel: resolved.sizeLabel ?? null,
          unitPriceCents: resolved.unitPriceCents ?? null
        }
      });
    }
    const shopId = cart.shopId ?? resolved.shopId;
    await bumpCart(tx, cart.id, shopId);
    await rememberOperation(tx, cart.id, operationId, cart.revision + 1);
    return loadPublicCart(tx, userId);
  });
}

export async function setAuthenticatedCartItemQuantity(
  userId: string,
  itemId: string,
  quantity: number,
  revision?: number
): Promise<PublicCart> {
  assertAuthenticatedCartEnabled();
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 99) {
    throw new AppError("Quantity must be between 0 and 99.", 400, "INVALID_QUANTITY");
  }
  return prisma.$transaction(async (tx) => {
    const cart = await lockOrCreateCart(tx, userId);
    assertRevision(cart.revision, revision);
    const item = cart.items.find((row) => row.id === itemId);
    if (!item) throw new AppError("That cart item was not found.", 404, "CART_ITEM_NOT_FOUND");
    if (quantity === 0) {
      await tx.shoppingCartItem.delete({ where: { id: item.id } });
    } else {
      await tx.shoppingCartItem.update({ where: { id: item.id }, data: { quantity } });
    }
    const remaining = await tx.shoppingCartItem.count({ where: { cartId: cart.id } });
    await bumpCart(tx, cart.id, remaining === 0 ? null : cart.shopId);
    return loadPublicCart(tx, userId);
  });
}

export async function removeAuthenticatedCartItem(
  userId: string,
  itemId: string,
  revision?: number
): Promise<PublicCart> {
  return setAuthenticatedCartItemQuantity(userId, itemId, 0, revision);
}

export async function clearAuthenticatedCart(userId: string, revision?: number): Promise<PublicCart> {
  assertAuthenticatedCartEnabled();
  return prisma.$transaction(async (tx) => {
    const cart = await lockOrCreateCart(tx, userId);
    assertRevision(cart.revision, revision);
    await tx.shoppingCartItem.deleteMany({ where: { cartId: cart.id } });
    await bumpCart(tx, cart.id, null);
    return loadPublicCart(tx, userId);
  });
}

export async function checkoutLinesFromAuthenticatedCart(userId: string): Promise<
  Array<{ productId: string; quantity: number; flavorOptionId?: string | null; flavorPreference?: string | null }>
> {
  const cart = await getAuthenticatedCart(userId);
  if (!cart.items.length) throw new AppError("Your cart is empty.", 400, "EMPTY_BASKET");
  return cart.items.map((item) => {
    if (!item.productId) {
      throw new AppError("Some items are no longer available.", 409, "PRODUCT_UNAVAILABLE");
    }
    return {
      productId: item.productId,
      quantity: item.quantity,
      flavorOptionId: item.variantId,
      flavorPreference: item.variantId ? "SPECIFIC" : "ANY"
    };
  });
}

export async function reconcilePurchasedCartItems(
  userId: string,
  purchased: Array<{ productId: string; quantity: number; flavorOptionId?: string | null }>,
  operationId?: string
): Promise<void> {
  if (!isAuthenticatedCartEnabled() || !purchased.length) return;
  await prisma.$transaction(async (tx) => {
    const cart = await tx.shoppingCart.findUnique({
      where: { userId },
      include: { items: true }
    });
    if (!cart) return;
    await tx.$queryRaw`SELECT "id" FROM "ShoppingCart" WHERE "id" = ${cart.id} FOR UPDATE`;
    const locked = await tx.shoppingCart.findUniqueOrThrow({
      where: { id: cart.id },
      include: { items: true }
    });
    if (operationId) {
      const replay = await rememberOperation(tx, locked.id, operationId, locked.revision);
      if (replay) return;
    }
    let changed = false;
    for (const buy of purchased) {
      const match = locked.items.find(
        (item) => item.productId === buy.productId && (item.variantId ?? null) === (buy.flavorOptionId ?? null)
      );
      if (!match) continue;
      const next = match.quantity - buy.quantity;
      changed = true;
      if (next <= 0) {
        await tx.shoppingCartItem.delete({ where: { id: match.id } });
        locked.items = locked.items.filter((item) => item.id !== match.id);
      } else {
        await tx.shoppingCartItem.update({ where: { id: match.id }, data: { quantity: next } });
        match.quantity = next;
      }
    }
    if (!changed) return;
    const remaining = await tx.shoppingCartItem.count({ where: { cartId: locked.id } });
    await bumpCart(tx, locked.id, remaining === 0 ? null : locked.shopId);
  });
}

async function readLegacyClaim(userId: string, guestCartId: string): Promise<boolean> {
  try {
    const existing = await redis.get(`${LEGACY_CLAIM_PREFIX}${userId}:${guestCartId}`);
    return existing != null;
  } catch {
    return false;
  }
}

async function writeLegacyClaimMarker(userId: string, guestCartId: string): Promise<void> {
  try {
    await redis.set(`${LEGACY_CLAIM_PREFIX}${userId}:${guestCartId}`, "1", "EX", LEGACY_TTL_SECONDS);
  } catch {
    // Optional compatibility only. DB receipt is the authority.
  }
}

export async function claimAuthenticatedGuestCart(input: {
  userId: string;
  guestCartId: string;
  payloadHash: string;
  lines: CartLineInput[];
  idempotencyKey?: string;
}): Promise<{ cart: PublicCart; applied: boolean; alreadyClaimed: boolean; revision: number }> {
  assertAuthenticatedCartEnabled();
  if (!isDurableGuestCartId(input.guestCartId)) {
    throw new AppError(
      "This app version cannot claim a guest basket against the server cart.",
      400,
      "CLAIM_REQUIRES_PAYLOAD"
    );
  }
  if (!input.lines.length) {
    throw new AppError("Guest basket is empty.", 400, "EMPTY_BASKET");
  }
  const submittedHash = hashCartPayload(input.lines);
  if (input.payloadHash !== submittedHash) {
    throw new AppError("Guest basket snapshot does not match.", 409, "CLAIM_PAYLOAD_CONFLICT");
  }
  const resolvedLines: CartLineInput[] = [];
  for (const line of input.lines) {
    resolvedLines.push(normalizeLine(await resolveOfferSnapshot(line)));
  }

  const result = await prisma.$transaction(async (tx) => {
    const cart = await lockOrCreateCart(tx, input.userId);
    const receipt = await tx.cartClaimReceipt.findUnique({
      where: { userId_guestCartId: { userId: input.userId, guestCartId: input.guestCartId } }
    });
    if (receipt) {
      if (receipt.payloadHash !== submittedHash) {
        throw new AppError("This guest basket was already claimed with different items.", 409, "CLAIM_PAYLOAD_CONFLICT");
      }
      const current = await loadPublicCart(tx, input.userId);
      return { cart: current, applied: false, alreadyClaimed: true, revision: current.revision };
    }

    if (input.idempotencyKey) {
      const replay = await tx.shoppingCartOperation.findUnique({
        where: { cartId_operationId: { cartId: cart.id, operationId: input.idempotencyKey } }
      });
      if (replay) {
        const current = await loadPublicCart(tx, input.userId);
        return { cart: current, applied: false, alreadyClaimed: true, revision: current.revision };
      }
    }

    for (const line of resolvedLines) {
      assertSameShop(cart.shopId, line, cart.items);
      const identityKey = cartItemIdentityKey(line);
      const existing = cart.items.find((item) => item.identityKey === identityKey);
      if (existing) {
        const nextQty = Math.min(99, existing.quantity + line.quantity);
        await tx.shoppingCartItem.update({
          where: { id: existing.id },
          data: {
            quantity: nextQty,
            name: line.name ?? existing.name,
            imageUrl: line.imageUrl ?? existing.imageUrl,
            sizeLabel: line.sizeLabel ?? existing.sizeLabel,
            unitPriceCents: line.unitPriceCents ?? existing.unitPriceCents
          }
        });
        existing.quantity = nextQty;
      } else {
        const created = await tx.shoppingCartItem.create({
          data: {
            cartId: cart.id,
            catalogProductId: line.catalogProductId,
            productId: line.productId ?? null,
            variantId: line.variantId ?? null,
            sellerId: line.sellerId ?? null,
            merchantId: line.merchantId ?? null,
            shopId: line.shopId,
            identityKey,
            quantity: line.quantity,
            name: line.name ?? null,
            imageUrl: line.imageUrl ?? null,
            sizeLabel: line.sizeLabel ?? null,
            unitPriceCents: line.unitPriceCents ?? null
          }
        });
        cart.items.push(created);
      }
    }

    const shopId = cart.shopId ?? resolvedLines[0]?.shopId ?? null;
    const updated = await bumpCart(tx, cart.id, shopId);
    await tx.cartClaimReceipt.create({
      data: {
        id: randomUUID(),
        cartId: cart.id,
        userId: input.userId,
        guestCartId: input.guestCartId,
        payloadHash: submittedHash,
        appliedRevision: updated.revision,
        applied: true
      }
    });
    if (input.idempotencyKey) {
      await rememberOperation(tx, cart.id, input.idempotencyKey, updated.revision);
    }
    const publicCart = await loadPublicCart(tx, input.userId);
    return { cart: publicCart, applied: true, alreadyClaimed: false, revision: publicCart.revision };
  });

  if (result.applied) {
    await writeLegacyClaimMarker(input.userId, input.guestCartId);
  }
  return result;
}

export async function claimGuestCartForRequest(input: {
  userId: string;
  guestCartId: string;
  payloadHash?: string;
  lines?: CartLineInput[];
  idempotencyKey?: string;
}): Promise<{ applied: boolean; alreadyClaimed: boolean; cart?: PublicCart; revision?: number }> {
  if (!isAuthenticatedCartEnabled()) {
    const { claimGuestCartIdentity } = await import("./cart-claim.service.js");
    return claimGuestCartIdentity(input.userId, input.guestCartId);
  }

  if (!input.payloadHash || !input.lines) {
    throw new AppError(
      "This app version cannot claim a guest basket against the server cart.",
      400,
      "CLAIM_REQUIRES_PAYLOAD"
    );
  }

  const receipt = await prisma.cartClaimReceipt.findUnique({
    where: { userId_guestCartId: { userId: input.userId, guestCartId: input.guestCartId } }
  });
  if (!receipt) {
    const legacy = await readLegacyClaim(input.userId, input.guestCartId);
    if (legacy) {
      const cart = await loadPublicCart(prisma, input.userId);
      if (cart.items.length > 0) {
        return { applied: false, alreadyClaimed: true, cart, revision: cart.revision };
      }
    }
  }

  return claimAuthenticatedGuestCart({
    userId: input.userId,
    guestCartId: input.guestCartId,
    payloadHash: input.payloadHash,
    lines: input.lines,
    idempotencyKey: input.idempotencyKey
  });
}

export function checkoutLineFromCartItem(item: PublicCartItem): {
  productId: string;
  quantity: number;
  flavorOptionId: string | null;
} | null {
  if (!item.productId) return null;
  return { productId: item.productId, quantity: item.quantity, flavorOptionId: item.variantId };
}
