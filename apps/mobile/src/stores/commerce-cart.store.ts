import { create } from "zustand";
import { Alert, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { cartLineIdentity, merchantCartBlockedBySellerPilot, planSellerPilotCartAdd } from "@gigflow/shared";
import {
  cartAlreadyClaimed,
  cartShopKey,
  cartsConflict,
  guestBasketPayloadHash,
  guestCartClaimIdentity,
  mergeSameShopCart,
  newDurableGuestCartId,
  planCartClaim,
  rememberClaimedIdentity,
  toClaimPayloadLines
} from "../lib/cart-claim";
import { api, type AuthenticatedCart } from "../lib/api";
import { authenticatedCartEnabled, refreshAuthenticatedCartFlag } from "../lib/authenticated-cart-flag";
import { requestNewCartConfirm } from "../lib/web-cart-confirm";
import { useSessionStore } from "./session.store";

export type CartLine = {
  productId: string;
  catalogProductId: string | null;
  name: string;
  imageUrl: string | null;
  sizeLabel: string | null;
  unitPriceCents: number;
  quantity: number;
  merchantId: string;
  merchantName: string;
  /** Set only for a controlled pilot purchase. Merchant lines omit this. */
  sellerOfferId?: string | null;
  sellableQuantity?: number | null;
  flavorOptionId?: string | null;
  flavorName?: string | null;
  flavorPreference?: "ANY" | "SPECIFIC" | null;
  variationId?: string | null;
  variationLabel?: string | null;
  deliveryEstimateLabel?: string | null;
  serverItemId?: string;
};

export function cartLineKey(
  line: Pick<CartLine, "productId" | "flavorOptionId"> & { variationId?: string | null }
): string {
  return cartLineIdentity(line.productId, line.flavorOptionId, line.variationId);
}

export type PersistedCart = {
  lines: CartLine[];
  merchantId: string | null;
  merchantName: string | null;
  /** Guest-basket identities already applied to this account cart. */
  claimedGuestIds?: string[];
  /** Durable random UUID. Not a content hash. */
  guestCartId?: string;
  revision?: number;
};

const WORKING_KEY = "duts.commerce.cart";
const ACCOUNT_KEY = (userId: string) => `duts.account.cart.${userId}`;

type CartState = {
  lines: CartLine[];
  merchantId: string | null;
  merchantName: string | null;
  hydrated: boolean;
  pendingCheckout: boolean;
  guestCartId: string;
  revision: number;
  addOffer: (
    line: Omit<CartLine, "quantity"> & { quantity?: number },
    options?: { allowMulti?: boolean; replaceConfirmed?: boolean }
  ) => boolean;
  addSellerPilot: (line: Omit<CartLine, "quantity"> & { sellerOfferId: string; sellableQuantity: number; quantity?: number }) => boolean;
  notice: string | null;
  clearNotice: () => void;
  setQuantity: (lineKey: string, quantity: number) => void;
  remove: (lineKey: string) => void;
  clear: () => void;
  replaceCart: (cart: PersistedCart) => void;
  setPendingCheckout: (value: boolean) => void;
  itemCount: () => number;
  subtotalCents: () => number;
};

function snapshot(state: Pick<CartState, "lines" | "merchantId" | "merchantName" | "guestCartId" | "revision">): PersistedCart {
  return {
    lines: state.lines,
    merchantId: state.merchantId,
    merchantName: state.merchantName,
    guestCartId: state.guestCartId,
    revision: state.revision
  };
}

function sessionAuth(): { userId: string; token: string } | null {
  const session = useSessionStore.getState().session;
  if (!session?.token || !session.user.id) return null;
  return { userId: session.user.id, token: session.token };
}

function serverCartActive(): boolean {
  return Boolean(authenticatedCartEnabled() && sessionAuth());
}

function cartLinesFromServer(cart: AuthenticatedCart, fallbackName: string | null): PersistedCart {
  const lines: CartLine[] = cart.items.map((item) => ({
    productId: item.productId ?? item.identityKey,
    catalogProductId: item.catalogProductId,
    name: item.name ?? "Item",
    imageUrl: item.imageUrl ?? null,
    sizeLabel: item.sizeLabel ?? null,
    unitPriceCents: item.unitPriceCents ?? 0,
    quantity: item.quantity,
    merchantId: item.merchantId ?? item.shopId,
    merchantName: fallbackName ?? "Shop",
    sellerOfferId: item.sellerId,
    flavorOptionId: item.variantId,
    serverItemId: item.id
  }));
  return {
    lines,
    merchantId: lines[0]?.merchantId ?? cart.shopId,
    merchantName: lines[0]?.merchantName ?? fallbackName,
    guestCartId: useCommerceCartStore.getState().guestCartId,
    revision: cart.revision
  };
}

function stillSameSession(expectedToken: string): boolean {
  return sessionAuth()?.token === expectedToken;
}

function applyServerCart(cart: AuthenticatedCart, expectedToken?: string): void {
  const auth = sessionAuth();
  if (!auth) return;
  if (expectedToken && !stillSameSession(expectedToken)) return;
  const current = useCommerceCartStore.getState();
  const next = cartLinesFromServer(cart, current.merchantName);
  useCommerceCartStore.setState({
    lines: next.lines,
    merchantId: next.merchantId,
    merchantName: next.merchantName,
    revision: cart.revision
  });
}

function lineToServerInput(line: CartLine, quantity: number) {
  return {
    catalogProductId: line.catalogProductId ?? "",
    productId: line.productId,
    variantId: line.flavorOptionId ?? null,
    sellerId: line.sellerOfferId ?? null,
    merchantId: line.merchantId,
    shopId: line.sellerOfferId ? `seller:${line.sellerOfferId}` : line.merchantId,
    quantity,
    name: line.name,
    imageUrl: line.imageUrl,
    sizeLabel: line.sizeLabel,
    unitPriceCents: line.unitPriceCents
  };
}

async function pushServerAdd(line: CartLine, quantity: number, previous: PersistedCart): Promise<void> {
  const auth = sessionAuth();
  if (!serverCartActive() || !auth || !line.catalogProductId) return;
  try {
    const result = await api.addAuthenticatedCartItem(
      { ...lineToServerInput(line, quantity), operationId: newDurableGuestCartId() },
      auth.token
    );
    applyServerCart(result.cart, auth.token);
  } catch {
    if (!sessionAuth() || sessionAuth()?.token !== auth.token) return;
    useCommerceCartStore.setState({
      lines: previous.lines,
      merchantId: previous.merchantId,
      merchantName: previous.merchantName,
      revision: previous.revision ?? 0,
      notice: "Your basket didn't update. Try again."
    });
  }
}

export async function refreshAuthenticatedCart(): Promise<void> {
  const auth = sessionAuth();
  if (!auth) return;
  try {
    const result = await api.getAuthenticatedCart(auth.token);
    if (sessionAuth()?.token !== auth.token) return;
    if (!result.cart?.id && !authenticatedCartEnabled()) return;
    const local = snapshot(useCommerceCartStore.getState());
    if (
      authenticatedCartEnabled() &&
      result.cart.items.length === 0 &&
      local.lines.length > 0 &&
      local.lines.every((line) => line.catalogProductId)
    ) {
      const payloadHash = await guestBasketPayloadHash(local.lines);
      const guestCartId = local.guestCartId || newDurableGuestCartId();
      const claimed = await api.claimGuestCartDurable(
        {
          guestCartId,
          payloadHash,
          lines: toClaimPayloadLines(local.lines),
          idempotencyKey: `import:${guestCartId}`
        },
        auth.token
      );
      if (sessionAuth()?.token !== auth.token) return;
      if (claimed.cart) applyServerCart(claimed.cart, auth.token);
      return;
    }
    applyServerCart(result.cart, auth.token);
  } catch {
    /* Keep the local cache. Do not overwrite a newer server cart with a failed read. */
  }
}

/**
 * Drop the in-memory working basket after session invalidation.
 * Does not delete the server cart. Does not merge another origin's guest basket.
 */
export async function releaseWorkingCartAfterInvalidation(): Promise<void> {
  const userId = useSessionStore.getState().session?.user.id;
  if (userId && !authenticatedCartEnabled()) {
    await saveAccountCartSnapshot(userId);
  }
  const guestCartId = newDurableGuestCartId();
  useCommerceCartStore.setState({
    lines: [],
    merchantId: null,
    merchantName: null,
    guestCartId,
    revision: 0
  });
  await persistWorking(snapshot(useCommerceCartStore.getState()));
}

function withClaimedIds(cart: PersistedCart, claimedGuestIds?: string[]): PersistedCart {
  return { ...cart, claimedGuestIds: claimedGuestIds ?? cart.claimedGuestIds };
}

async function persistWorking(cart: PersistedCart): Promise<void> {
  try {
    await AsyncStorage.setItem(WORKING_KEY, JSON.stringify(cart));
  } catch {
    /* ignore */
  }
}

function parseCart(raw: string | null): PersistedCart | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersistedCart;
    if (!Array.isArray(parsed?.lines)) return null;
    return {
      lines: parsed.lines.filter(
        (l) => l && typeof l.productId === "string" && typeof l.quantity === "number" && l.quantity > 0
      ),
      merchantId: parsed.merchantId ?? parsed.lines[0]?.merchantId ?? null,
      merchantName: parsed.merchantName ?? parsed.lines[0]?.merchantName ?? null,
      claimedGuestIds: Array.isArray(parsed.claimedGuestIds)
        ? parsed.claimedGuestIds.filter((id): id is string => typeof id === "string")
        : undefined,
      guestCartId:
        typeof parsed.guestCartId === "string" && parsed.guestCartId.length > 0
          ? parsed.guestCartId
          : undefined,
      revision: typeof parsed.revision === "number" ? parsed.revision : undefined
    };
  } catch {
    return null;
  }
}

export const useCommerceCartStore = create<CartState>((set, get) => ({
  lines: [],
  merchantId: null,
  merchantName: null,
  hydrated: false,
  pendingCheckout: false,
  guestCartId: "",
  revision: 0,
  notice: null,

  clearNotice: () => set({ notice: null }),

  addOffer: (input, options) => {
    if (merchantCartBlockedBySellerPilot(get().lines)) {
      set({ notice: "Finish your current order before adding this item." });
      return false;
    }
    if (!input.productId || !input.merchantId) return false;
    const state = get();
    if (state.merchantId && state.merchantId !== input.merchantId && !options?.allowMulti) {
      if (options?.replaceConfirmed) {
        set({
          merchantId: input.merchantId,
          merchantName: input.merchantName,
          lines: [{ ...input, quantity: input.quantity ?? 1 }],
          notice: null
        });
        return true;
      }
      Alert.alert(
        "Different shop",
        "This item is from another shop. Starting a new basket will replace your current basket.",
        [
          { text: "Keep current basket", style: "cancel" },
          {
            text: "Continue",
            style: "destructive",
            onPress: () => {
              set({
                merchantId: input.merchantId,
                merchantName: input.merchantName,
                lines: [{ ...input, quantity: input.quantity ?? 1 }],
                notice: null
              });
            }
          }
        ]
      );
      return false;
    }

    if (options?.allowMulti && state.merchantId && state.merchantId !== input.merchantId) {
      const notice = "Added ✓";
      const qty = input.quantity ?? 1;
      const key = cartLineKey(input);
      const existing = state.lines.find((l) => cartLineKey(l) === key);
      if (existing) {
        set({
          lines: state.lines.map((l) =>
            cartLineKey(l) === key
              ? { ...l, quantity: Math.min(99, l.quantity + qty), unitPriceCents: input.unitPriceCents }
              : l
          ),
          notice
        });
        void pushServerAdd({ ...input, quantity: qty }, qty, snapshot(state));
        return true;
      }
      set({
        lines: [...state.lines, { ...input, quantity: qty }],
        notice
      });
      void pushServerAdd({ ...input, quantity: qty }, qty, snapshot(state));
      return true;
    }

    const qty = input.quantity ?? 1;
    const key = cartLineKey(input);
    const existing = state.lines.find((l) => cartLineKey(l) === key);
    if (existing) {
      set({
        lines: state.lines.map((l) =>
          cartLineKey(l) === key
            ? { ...l, quantity: Math.min(99, l.quantity + qty), unitPriceCents: input.unitPriceCents }
            : l
        ),
        merchantId: input.merchantId,
        merchantName: input.merchantName
      });
      void pushServerAdd({ ...input, quantity: qty }, qty, snapshot(state));
      return true;
    }

    set({
      merchantId: input.merchantId,
      merchantName: input.merchantName,
      lines: [...state.lines, { ...input, quantity: qty }]
    });
    void pushServerAdd({ ...input, quantity: qty }, qty, snapshot(state));
    return true;
  },

  addSellerPilot: (input) => {
    const decision = planSellerPilotCartAdd<CartLine>(get().lines, {
      ...input,
      quantity: input.quantity && input.quantity > 0 ? input.quantity : 1
    });
    if (!decision.ok) {
      set({ notice: decision.message });
      return false;
    }
    const previous = snapshot(get());
    const nextQty = input.quantity && input.quantity > 0 ? input.quantity : 1;
    set({
      lines: decision.lines,
      merchantId: null,
      merchantName: null,
      notice: "Added ✓"
    });
    const added = decision.lines.find((line) => cartLineKey(line) === cartLineKey(input)) ?? decision.lines[decision.lines.length - 1];
    if (added && nextQty > 0) void pushServerAdd(added, nextQty, previous);
    return true;
  },

  setQuantity: (lineKey, quantity) => {
    if (quantity <= 0) {
      get().remove(lineKey);
      return;
    }
    const current = get().lines.find((line) => cartLineKey(line) === lineKey);
    const cap = current?.sellerOfferId && current.sellableQuantity && current.sellableQuantity > 0
      ? current.sellableQuantity
      : 99;
    const nextQty = Math.min(cap, quantity);
    const previous = snapshot(get());
    set({
      lines: get().lines.map((l) =>
        cartLineKey(l) === lineKey ? { ...l, quantity: nextQty } : l
      )
    });
    const auth = sessionAuth();
    if (serverCartActive() && auth && current?.serverItemId) {
      void api
        .patchAuthenticatedCartItem(current.serverItemId, nextQty, get().revision, auth.token)
        .then((result) => applyServerCart(result.cart, auth.token))
        .catch(() => {
          if (!stillSameSession(auth.token)) return;
          useCommerceCartStore.setState({
            lines: previous.lines,
            merchantId: previous.merchantId,
            merchantName: previous.merchantName,
            revision: previous.revision ?? 0,
            notice: "Your basket didn't update. Try again."
          });
        });
    }
  },

  remove: (lineKey) => {
    const current = get().lines.find((l) => cartLineKey(l) === lineKey);
    const previous = snapshot(get());
    const lines = get().lines.filter((l) => cartLineKey(l) !== lineKey);
    set({
      lines,
      merchantId: lines[0]?.merchantId ?? null,
      merchantName: lines[0]?.merchantName ?? null
    });
    const auth = sessionAuth();
    if (serverCartActive() && auth && current?.serverItemId) {
      void api
        .removeAuthenticatedCartItem(current.serverItemId, previous.revision ?? get().revision, auth.token)
        .then((result) => applyServerCart(result.cart, auth.token))
        .catch(() => {
          if (!stillSameSession(auth.token)) return;
          useCommerceCartStore.setState({
            lines: previous.lines,
            merchantId: previous.merchantId,
            merchantName: previous.merchantName,
            revision: previous.revision ?? 0,
            notice: "Your basket didn't update. Try again."
          });
        });
    }
  },

  clear: () => {
    const previous = snapshot(get());
    set({ lines: [], merchantId: null, merchantName: null });
    const auth = sessionAuth();
    if (serverCartActive() && auth && (previous.revision ?? 0) > 0) {
      void api
        .clearAuthenticatedCart(previous.revision ?? 1, auth.token)
        .then((result) => applyServerCart(result.cart, auth.token))
        .catch(() => {
          if (!stillSameSession(auth.token)) return;
          useCommerceCartStore.setState({
            lines: previous.lines,
            merchantId: previous.merchantId,
            merchantName: previous.merchantName,
            revision: previous.revision ?? 0,
            notice: "Your basket didn't update. Try again."
          });
        });
    }
  },

  replaceCart: (cart) =>
    set({
      lines: cart.lines,
      merchantId: cart.merchantId,
      merchantName: cart.merchantName,
      guestCartId: cart.guestCartId ?? get().guestCartId,
      revision: cart.revision ?? get().revision
    }),

  setPendingCheckout: (pendingCheckout) => set({ pendingCheckout }),

  itemCount: () => get().lines.reduce((s, l) => s + l.quantity, 0),
  subtotalCents: () => get().lines.reduce((s, l) => s + l.unitPriceCents * l.quantity, 0)
}));

useCommerceCartStore.subscribe((state) => {
  if (!state.hydrated) return;
  void persistWorking(snapshot(state));
});

export async function hydrateCommerceCart(): Promise<void> {
  if (useCommerceCartStore.getState().hydrated) return;
  await refreshAuthenticatedCartFlag();
  const parsed = parseCart(await AsyncStorage.getItem(WORKING_KEY));
  const guestCartId = parsed?.guestCartId || newDurableGuestCartId();
  useCommerceCartStore.setState({
    ...(parsed ?? { lines: [], merchantId: null, merchantName: null }),
    guestCartId,
    revision: parsed?.revision ?? 0,
    hydrated: true
  });
  if (sessionAuth()) await refreshAuthenticatedCart();
}

export async function saveAccountCartSnapshot(userId: string): Promise<void> {
  if (!userId) return;
  try {
    if (authenticatedCartEnabled()) {
      const guestCartId = newDurableGuestCartId();
      useCommerceCartStore.setState({
        lines: [],
        merchantId: null,
        merchantName: null,
        guestCartId,
        revision: 0
      });
      await persistWorking(snapshot(useCommerceCartStore.getState()));
      return;
    }
    const next = snapshot(useCommerceCartStore.getState());
    const saved = parseCart(await AsyncStorage.getItem(ACCOUNT_KEY(userId)));
    if (saved && cartsConflict(saved, next)) return;
    await AsyncStorage.setItem(
      ACCOUNT_KEY(userId),
      JSON.stringify({ ...next, claimedGuestIds: saved?.claimedGuestIds ?? next.claimedGuestIds })
    );
  } catch {
    /* ignore */
  }
}

type ShopCartChoice = "guest" | "saved";

/**
 * Different-shop login. Website Alert.alert does nothing, so the website uses
 * the mounted cart confirm. Dismiss or a missing host keeps the on-screen cart.
 * Native keeps the two-choice basket prompt.
 */
function chooseDifferentShopCart(guest: PersistedCart, saved: PersistedCart): Promise<ShopCartChoice | null> {
  if (Platform.OS === "web") {
    return requestNewCartConfirm().then((confirmed) => (confirmed ? "saved" : null));
  }
  return new Promise((resolve) => {
    let settled = false;
    const settle = (choice: ShopCartChoice | null) => {
      if (settled) return;
      settled = true;
      resolve(choice);
    };
    Alert.alert(
      "Which basket should we keep?",
      `Your account already has items from ${saved.merchantName ?? "another shop"}. You just added items from ${guest.merchantName ?? "a different shop"}.`,
      [
        { text: "Keep the basket I just made", onPress: () => settle("guest") },
        { text: "Keep my saved basket", onPress: () => settle("saved") }
      ],
      { cancelable: true, onDismiss: () => settle(null) }
    );
  });
}

async function claimDurableCartAfterLogin(userId: string, token: string): Promise<void> {
  const frozen = snapshot(useCommerceCartStore.getState());
  const guestCartId = frozen.guestCartId || newDurableGuestCartId();

  if (frozen.lines.length && frozen.lines.every((line) => line.catalogProductId)) {
    try {
      const payloadHash = await guestBasketPayloadHash(frozen.lines);
      const result = await api.claimGuestCartDurable(
        {
          guestCartId,
          payloadHash,
          lines: toClaimPayloadLines(frozen.lines),
          idempotencyKey: `claim:${guestCartId}`
        },
        token
      );
      if (sessionAuth()?.token !== token) return;
      if (result.cart) applyServerCart(result.cart, token);
      else await refreshAuthenticatedCart();
      useCommerceCartStore.setState({ guestCartId: newDurableGuestCartId() });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "CART_SHOP_CONFLICT") {
        useCommerceCartStore.setState({
          notice: "Your account already has items from another shop. Choose which basket to keep."
        });
        return;
      }
      return;
    }
  } else {
    await refreshAuthenticatedCart();
  }
  void userId;
}

export async function claimCartAfterLogin(userId: string, token?: string): Promise<void> {
  if (!userId) return;
  await refreshAuthenticatedCartFlag();
  if (authenticatedCartEnabled() && token) {
    await claimDurableCartAfterLogin(userId, token);
    return;
  }
  if (token) {
    try {
      const migrated = await api.getAuthenticatedCart(token);
      if (migrated.cart?.id) {
        applyServerCart(migrated.cart, token);
        return;
      }
    } catch {
      /* Flag-off and no migrated cart: keep the local merge path. */
    }
  }
  const guest = snapshot(useCommerceCartStore.getState());
  const saved = parseCart(await AsyncStorage.getItem(ACCOUNT_KEY(userId)));
  const accountHasItems = Boolean(saved?.lines.length);
  const guestHasItems = Boolean(guest.lines.length);
  const guestCartId = guestHasItems ? guestCartClaimIdentity(guest) : "";
  const claimedIds = saved?.claimedGuestIds ?? [];

  const finish = async (keep: PersistedCart) => {
    useCommerceCartStore.getState().replaceCart(keep);
    try {
      await AsyncStorage.setItem(ACCOUNT_KEY(userId), JSON.stringify(keep));
    } catch {
      /* ignore */
    }
    await persistWorking(keep);
  };

  /**
   * Merge policy (I8.1):
   * - First successful claim of a given guest-basket identity is the only one
   *   that applies those lines.
   * - Independently added account lines stay.
   * - Same product independently in both baskets may sum once (existing merge).
   * - A second claim of the same guest snapshot is a no-op.
   * Guest cart is not cleared before a successful claim.
   */
  if (guestHasItems && cartAlreadyClaimed(claimedIds, guestCartId)) {
    if (saved?.lines.length) await finish(withClaimedIds(saved, claimedIds));
    return;
  }

  if (guestHasItems && token) {
    try {
      const ledger = await api.claimGuestCart(guestCartId, token);
      if (ledger.alreadyClaimed && cartAlreadyClaimed(claimedIds, guestCartId)) {
        if (saved?.lines.length) await finish(withClaimedIds(saved, claimedIds));
        return;
      }
      if (!ledger.applied && !ledger.alreadyClaimed) return;
      // alreadyClaimed without a local receipt: this device never finished apply.
      // Continue once, then stamp. Identical snapshots on another device remain
      // a Redis-only reconciliation hole (J1 audit; DB receipt proposed, not added).
    } catch {
      // Failed reservation: do not stamp claimed ids and do not merge.
      return;
    }
  }

  const plan = planCartClaim({
    guestHasItems,
    savedHasItems: accountHasItems,
    guestShopKey: cartShopKey(guest),
    savedShopKey: saved ? cartShopKey(saved) : null
  });
  const stamp = (cart: PersistedCart) =>
    withClaimedIds(cart, guestHasItems ? rememberClaimedIdentity(claimedIds, guestCartId) : claimedIds);

  if (plan === "guest") {
    if (guestHasItems) {
      await finish(stamp(guest));
    }
    return;
  }
  if (plan === "saved") {
    if (saved) await finish(saved);
    return;
  }
  if (plan === "merge" && saved) {
    await finish(stamp(mergeSameShopCart(saved, guest)));
    return;
  }
  if (!saved) return;

  const choice = await chooseDifferentShopCart(guest, saved);
  if (choice === "saved") await finish(saved);
  else if (choice === "guest") await finish(stamp(guest));
}
