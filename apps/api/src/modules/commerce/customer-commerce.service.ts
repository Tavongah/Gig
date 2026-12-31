import {
  CATALOG_PRODUCT_SCAN_LIMIT,
  STOREFRONT_SHOW_APPROVED_CATALOG_WITHOUT_OFFERS,
  UNRESOLVED_LEGACY_CATALOG_PRODUCT_IDS,
  canPurchaseStorefrontCategory,
  catalogSearchHaystack,
  commerceShopUiStatusLabel,
  customerFulfillmentHint,
  formatFlavorCustomerLine,
  formatListingDeliveryEstimate,
  listingDeliveryFromRow,
  expandSearchTerms,
  isPublicStorefrontCatalogProduct,
  normalizeProductSearchName,
  parseAlcoholCommerceEnabled,
  formatSourcePriceConfirmation,
  sourceRequestCustomerStatusLabel,
  type CommerceOrderStatus
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import {
  assertCartCoversCheckoutLines,
  checkoutLinesFromAuthenticatedCart,
  getAuthenticatedCart,
  isAuthenticatedCartEnabled,
  reconcilePurchasedCartItems
} from "./authenticated-cart.service.js";
import {
  buildOneStoreBasket,
  findNearbyMerchants,
  listMerchantProducts,
  type BasketLine
} from "./merchant.service.js";
import { findMerchantsInShoppingArea } from "./shopping-areas.js";
import { createConfirmedCommerceOrder, quoteBasketTotals } from "./order.service.js";
import { priceChangeErrorFields } from "./presented-total.js";
import { appCheckoutDecision } from "./displayed-delivery-quote.js";
import {
  readDisplayedDeliveryQuote,
  rememberDisplayedDeliveryQuote
} from "./displayed-delivery-quote-store.js";
import { initiateMobileMoneyPaymentForOrder, cancelPendingPaymentAttempts } from "./payments/payment.service.js";
import { ensureAppCommerceCustomer } from "./commerce-customer.service.js";
import type { CommercePaymentMethod, OrderSource } from "@prisma/client";
import { browserAccessibleMediaUrl } from "../../lib/catalog-media.js";
import { isMultiShopCheckoutEnabled } from "./payment-mode.js";
import {
  createMultiShopCheckout,
  getMultiShopRuntimeConfig,
  presentCustomerCheckout,
  quoteCombinedCart
} from "./multi-shop-checkout.service.js";
import {
  acceptUnresolvedCatalogRequest,
  acceptUnresolvedProductRequest,
  assertCheckoutPayable,
  isAcceptedUnresolvedRequest,
  type AcceptedUnresolvedRequest
} from "./unresolved-checkout.service.js";
import { isManualRequest, manualOrderStatusLabel, presentManualListItem, presentManualRequest } from "./manual-delivery.service.js";
import { formatUnresolvedRequestAccepted } from "../whatsapp/copy.js";
import { fulfillmentBlock, throwCoverageBlock } from "../bigie/coverage.service.js";
import { getMerchantListingDetail } from "./listing-detail.js";
import {
  catalogOnlyAcc,
  clampStorefrontPage,
  matchesStorefrontCategory,
  paginateStorefront,
  presentStorefrontCard,
  scoreStorefrontSearch,
  storefrontCategoryNeedle,
  storefrontSearchTerms,
  type StorefrontAcc
} from "./storefront-catalog.js";

export type BrowseGeo = { areaId: string } | { lat: number; lng: number };

const unresolvedLegacyIds = [...UNRESOLVED_LEGACY_CATALOG_PRODUCT_IDS];

export async function merchantsForBrowse(geo?: BrowseGeo | null) {
  if (!geo) return [];
  if ("areaId" in geo) {
    return findMerchantsInShoppingArea(geo.areaId);
  }
  return findNearbyMerchants(geo.lat, geo.lng);
}

export function offerEligible(product: {
  available: boolean;
  archived: boolean;
  catalogProduct?: { status: string; submittedByMerchantId: string | null } | null;
  merchantId: string;
}) {
  if (!product.available || product.archived) return false;
  const cat = product.catalogProduct;
  if (!cat) return true;
  if (cat.status === "ARCHIVED" || cat.status === "REJECTED") return false;
  if (cat.status === "PENDING" && cat.submittedByMerchantId !== product.merchantId) return false;
  return true;
}

export async function browseNearbyShops(geo: BrowseGeo) {
  const nearby = await merchantsForBrowse(geo);
  return {
    shops: nearby.map(({ merchant, distanceKm }) => ({
      id: merchant.id,
      name: merchant.name,
      category: merchant.category,
      locationLabel: merchant.locationLabel,
      distanceKm: Math.round(distanceKm * 10) / 10,
      logoUrl: merchant.logoUrl,
      openingHours: merchant.openingHours
    }))
  };
}

async function collectNearbyOffers(input: {
  geo?: BrowseGeo | null;
  terms: string[];
  categoryFilter?: string;
}) {
  const nearby = await merchantsForBrowse(input.geo);
  const listings: StorefrontAcc[] = [];
  if (nearby.length === 0) return { nearby, listings };

  const merchantIds = nearby.map((n) => n.merchant.id);
  const products = await prisma.product.findMany({
    where: {
      merchantId: { in: merchantIds },
      archived: false,
      available: true
    },
    include: {
      catalogProduct: { include: { flavorOptions: { where: { active: true } } } },
      merchant: { select: { id: true, name: true, isActive: true, acceptsOrders: true } }
    },
    take: 500
  });

  const { hiddenListingIds } = await import("../safety/safety.service.js");
  const hiddenListings = await hiddenListingIds();
  for (const product of products) {
    if (hiddenListings.has(product.id)) continue;
    if (!product.merchant.isActive || !product.merchant.acceptsOrders) continue;
    if (!offerEligible(product)) continue;

    const cat = product.catalogProduct;
    if (cat && !isPublicStorefrontCatalogProduct(cat)) continue;

    const name = product.name?.trim() || cat?.name || "Product";
    const brand = cat?.brand ?? null;
    const sizeLabel = cat?.sizeLabel ?? product.unit ?? null;
    const category = cat?.category ?? product.category ?? null;
    const description = product.description?.trim() ? product.description : cat?.description ?? null;
    const imageUrl = browserAccessibleMediaUrl(product.imageUrl ?? cat?.primaryImageUrl ?? null);

    if (!matchesStorefrontCategory(category, input.categoryFilter)) continue;

    const score = scoreStorefrontSearch({
      name,
      brand,
      sizeLabel,
      category,
      barcode: cat?.barcode,
      flavorNames: cat?.flavorOptions?.map((f) => f.name),
      terms: input.terms
    });
    if (input.terms.length && score <= 0) continue;

    listings.push({
      catalogProductId: cat?.id ?? null,
      productId: product.id,
      merchantId: product.merchantId,
      merchantName: product.merchant.name,
      name,
      brand,
      sizeLabel,
      category,
      description,
      imageUrl,
      fromPriceCents: product.priceCents,
      currency: product.currency,
      merchantOfferCount: 1,
      deliveryEstimateLabel: listingDeliveryFromRow(product).label,
      purchasable: true,
      score,
      flavorCount: cat?.flavorOptions?.length ?? 0
    });
  }

  return { nearby, listings };
}

export async function browseNearbyProducts(input: {
  areaId?: string;
  lat?: number;
  lng?: number;
  q?: string;
  category?: string;
  limit?: number;
  offset?: number;
}) {
  const { limit, offset } = clampStorefrontPage(input.limit, input.offset);
  const geo: BrowseGeo | undefined = input.areaId
    ? { areaId: input.areaId }
    : input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : undefined;
  const terms = storefrontSearchTerms(input.q);
  const categoryFilter = storefrontCategoryNeedle(input.category);
  const { nearby, listings } = await collectNearbyOffers({ geo, terms, categoryFilter });

  if (!STOREFRONT_SHOW_APPROVED_CATALOG_WITHOUT_OFFERS) {
    return { ...paginateStorefront(listings, limit, offset), shopsNearby: nearby.length };
  }

  const coveredCatalogIds = new Set(
    listings.map((row) => row.catalogProductId).filter((id): id is string => Boolean(id))
  );
  const catalogRows = await prisma.catalogProduct.findMany({
    where: {
      status: "APPROVED",
      id: { notIn: unresolvedLegacyIds }
    },
    include: { flavorOptions: { where: { active: true }, select: { name: true } } },
    take: CATALOG_PRODUCT_SCAN_LIMIT
  });

  const rows: StorefrontAcc[] = [...listings];
  for (const cat of catalogRows) {
    if (coveredCatalogIds.has(cat.id)) continue;
    if (!matchesStorefrontCategory(cat.category, categoryFilter)) continue;
    const catalogAcc = catalogOnlyAcc({
      id: cat.id,
      name: cat.name,
      brand: cat.brand,
      sizeLabel: cat.sizeLabel,
      category: cat.category,
      description: cat.description,
      primaryImageUrl: cat.primaryImageUrl,
      barcode: cat.barcode,
      flavorNames: cat.flavorOptions.map((f) => f.name),
      terms
    });
    if (!catalogAcc) continue;
    rows.push(catalogAcc);
  }

  return { ...paginateStorefront(rows, limit, offset), shopsNearby: nearby.length };
}

export async function listBrowseCategories(_geo?: BrowseGeo | null) {
  if (!STOREFRONT_SHOW_APPROVED_CATALOG_WITHOUT_OFFERS) {
    const browseInput = _geo
      ? "areaId" in _geo
        ? { areaId: _geo.areaId }
        : { lat: _geo.lat, lng: _geo.lng }
      : {};
    const { products } = await browseNearbyProducts({ ...browseInput, limit: 48, offset: 0 });
    const counts = new Map<string, number>();
    for (const p of products) {
      const cat = (p.category || "Other").trim() || "Other";
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    const categories = [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { categories };
  }

  const groups = await prisma.catalogProduct.groupBy({
    by: ["category"],
    where: { status: "APPROVED", id: { notIn: unresolvedLegacyIds } },
    _count: { _all: true }
  });
  const categories = groups
    .map((g) => ({ name: (g.category || "Other").trim() || "Other", count: g._count._all }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { categories };
}

export async function getProductDetailNear(input: {
  areaId?: string;
  lat?: number;
  lng?: number;
  catalogProductId?: string;
  productId?: string;
}) {
  if (input.productId) {
    return getMerchantListingDetail({ ...input, productId: input.productId });
  }
  const geo: BrowseGeo | undefined = input.areaId
    ? { areaId: input.areaId }
    : input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : undefined;
  const nearby = await merchantsForBrowse(geo);
  const merchantById = new Map(nearby.map((n) => [n.merchant.id, n]));

  let catalogId = input.catalogProductId ?? null;
  let seedProduct = null as Awaited<ReturnType<typeof prisma.product.findUnique>>;

  if (input.productId) {
    seedProduct = await prisma.product.findUnique({
      where: { id: input.productId },
      include: { catalogProduct: true }
    });
    if (!seedProduct) throw new AppError("Product not found.", 404, "PRODUCT_NOT_FOUND");
    catalogId = seedProduct.catalogProductId ?? catalogId;
  }

  const catalog = catalogId
    ? await prisma.catalogProduct.findUnique({ where: { id: catalogId } })
    : null;

  if (catalog && !isPublicStorefrontCatalogProduct(catalog)) {
    const shopOfferOk = Boolean(seedProduct && offerEligible(seedProduct));
    if (!shopOfferOk) {
      throw new AppError("Product not found.", 404, "PRODUCT_NOT_FOUND");
    }
  }
  if (!catalog && !seedProduct) {
    throw new AppError("Product not found.", 404, "PRODUCT_NOT_FOUND");
  }

  const merchantIds = [...merchantById.keys()];
  const offers =
    merchantIds.length === 0
      ? []
      : await prisma.product.findMany({
          where: catalogId
            ? {
                catalogProductId: catalogId,
                merchantId: { in: merchantIds },
                archived: false,
                available: true
              }
            : {
                id: input.productId,
                archived: false,
                available: true
              },
          include: {
            merchant: true,
            catalogProduct: true
          },
          orderBy: { priceCents: "asc" }
        });

  const eligibleOffers = offers
    .filter((o) => offerEligible(o) && merchantById.has(o.merchantId))
    .filter((o) => !o.catalogProduct || isPublicStorefrontCatalogProduct(o.catalogProduct) || Boolean(input.productId))
    .map((o) => {
      const dist = merchantById.get(o.merchantId)!;
      return {
        productId: o.id,
        merchantId: o.merchantId,
        merchantName: o.merchant.name,
        distanceKm: Math.round(dist.distanceKm * 10) / 10,
        priceCents: o.priceCents,
        currency: o.currency,
        available: o.available
      };
    })
    .sort((a, b) => a.priceCents - b.priceCents || a.distanceKm - b.distanceKm);

  const publicCatalog = catalog && isPublicStorefrontCatalogProduct(catalog) ? catalog : null;
  const { flavorOptionsEnabled, listFlavorOptions, presentFlavorOption } = await import("./flavor.service.js");
  const flavorRows =
    flavorOptionsEnabled() && (publicCatalog?.id || catalog?.id)
      ? await listFlavorOptions(publicCatalog?.id ?? catalog!.id, true)
      : [];
  const name = publicCatalog?.name ?? seedProduct?.name ?? "Product";
  const imageUrl = browserAccessibleMediaUrl(publicCatalog?.primaryImageUrl ?? seedProduct?.imageUrl ?? null);
  const category = publicCatalog?.category ?? seedProduct?.category ?? null;
  const alcoholOk = canPurchaseStorefrontCategory(
    category,
    parseAlcoholCommerceEnabled(process.env.ALCOHOL_COMMERCE_ENABLED)
  );
  const purchasable = alcoholOk && eligibleOffers.length > 0;

  return {
    product: {
      catalogProductId: publicCatalog?.id ?? catalog?.id ?? null,
      name,
      brand: publicCatalog?.brand ?? null,
      sizeLabel: publicCatalog?.sizeLabel ?? seedProduct?.unit ?? null,
      category,
      description: publicCatalog?.description ?? seedProduct?.description ?? null,
      imageUrl,
      flavors: flavorRows.map(presentFlavorOption)
    },
    offers: purchasable ? eligibleOffers : [],
    purchasable,
    fromPriceCents: purchasable ? eligibleOffers[0]?.priceCents ?? null : null,
    listingScoped: false,
    similarProducts: [],
    relatedProducts: []
  };
}

export async function getShopCatalog(input: BrowseGeo & {
  merchantId: string;
  q?: string;
}) {
  const nearby = await merchantsForBrowse(input);
  const hit = nearby.find((n) => n.merchant.id === input.merchantId);
  if (!hit) {
    throw new AppError("This shop is not available near your location.", 404, "SHOP_NOT_NEARBY");
  }

  const products = await listMerchantProducts(input.merchantId, false);
  const withCatalog = await prisma.product.findMany({
    where: { id: { in: products.map((p) => p.id) } },
    include: { catalogProduct: true }
  });

  const q = normalizeProductSearchName(input.q ?? "");
  const terms = q ? expandSearchTerms(q) : [];

  const items = withCatalog
    .filter((p) => offerEligible(p))
    .map((p) => {
      const cat = p.catalogProduct;
      const name = cat?.name ?? p.name;
      const brand = cat?.brand ?? null;
      const sizeLabel = cat?.sizeLabel ?? p.unit ?? null;
      const category = cat?.category ?? p.category ?? null;
      let score = 1;
      if (terms.length) {
        const hay = catalogSearchHaystack({
          name,
          brand,
          sizeLabel,
          category,
          barcode: cat?.barcode
        });
        score = 0;
        for (const t of terms) {
          if (!t) continue;
          if (hay.includes(t)) score += 40;
          if (normalizeProductSearchName(name) === t) score += 100;
        }
      }
      return {
        score,
        card: presentStorefrontCard({
          catalogProductId: cat?.id ?? null,
          productId: p.id,
          name,
          brand,
          sizeLabel,
          category,
          description: p.description?.trim() ? p.description : cat?.description ?? null,
          imageUrl: browserAccessibleMediaUrl(p.imageUrl ?? cat?.primaryImageUrl ?? null),
          fromPriceCents: p.priceCents,
          currency: p.currency,
          merchantOfferCount: 1,
          merchantId: p.merchantId,
          merchantName: hit.merchant.name,
          deliveryEstimateLabel: listingDeliveryFromRow(p).label,
          purchasable: true,
          score
        })
      };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.card.name.localeCompare(b.card.name))
    .map((row) => row.card);

  return {
    shop: {
      id: hit.merchant.id,
      name: hit.merchant.name,
      category: hit.merchant.category,
      locationLabel: hit.merchant.locationLabel,
      distanceKm: Math.round(hit.distanceKm * 10) / 10,
      openingHours: hit.merchant.openingHours,
      logoUrl: hit.merchant.logoUrl
    },
    products: items
  };
}

export async function quoteCart(input: {
  lat?: number;
  lng?: number;
  deferDelivery?: boolean;
  lines: Array<{
    productId: string;
    quantity: number;
    flavorOptionId?: string | null;
    flavorPreference?: string | null;
    variationId?: string | null;
  }>;
  preferredMerchantId?: string;
  locationMode?: string | null;
  deliveryPrecision?: string | null;
  deliveryLabel?: string | null;
}) {
  if (!input.lines.length) throw new AppError("Basket is empty.", 400, "EMPTY_BASKET");

  const products = await prisma.product.findMany({
    where: { id: { in: input.lines.map((l) => l.productId) } },
    include: { merchant: true, catalogProduct: true }
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  const merchantIds = new Set<string>();
  const basketLines: BasketLine[] = [];
  const unavailable: string[] = [];
  const alcoholEnabled = parseAlcoholCommerceEnabled(process.env.ALCOHOL_COMMERCE_ENABLED);
  for (const line of input.lines) {
    const product = byId.get(line.productId);
    if (!product || !offerEligible(product)) {
      unavailable.push(product?.catalogProduct?.name ?? product?.name ?? "An item");
      continue;
    }
    const category = product.catalogProduct?.category ?? product.category;
    if (!canPurchaseStorefrontCategory(category, alcoholEnabled)) {
      throw new AppError("Alcohol ordering isn't available yet.", 409, "ALCOHOL_DISABLED");
    }
    merchantIds.add(product.merchantId);
    const qty = Math.max(1, Math.min(99, Math.floor(line.quantity)));
    const { resolveLineFlavor } = await import("./flavor.service.js");
    const { priceListingLine } = await import("./listing-variations.js");
    const flavor = await resolveLineFlavor({
      catalogProductId: product.catalogProductId,
      productId: product.id,
      flavorOptionId: line.flavorOptionId,
      flavorPreference: line.flavorPreference
    });
    const priced = await priceListingLine(prisma, product, { variationId: line.variationId, quantity: qty });
    const delivery = listingDeliveryFromRow(product);
    basketLines.push({
      productId: product.id,
      productName: product.catalogProduct?.name ?? product.name,
      quantity: qty,
      unitPriceCents: priced.unitPriceCents,
      lineTotalCents: priced.unitPriceCents * qty,
      merchantId: product.merchantId,
      flavorOptionId: flavor.flavorOptionId,
      flavorName: flavor.flavorName,
      flavorPreference: flavor.flavorPreference,
      variationId: priced.variationId,
      variationLabel: priced.variationLabel,
      deliveryEstimateMin: delivery.min,
      deliveryEstimateMax: delivery.max,
      deliveryEstimateUnit: delivery.unit,
      fulfillmentType: delivery.fulfillmentType,
      deliveryEstimateLabel: delivery.label
    });
  }

  if (unavailable.length) {
    const names = [...new Set(unavailable)];
    throw new AppError(
      names.length === 1 ? `${names[0]} is unavailable.` : `${names.join(", ")} are unavailable.`,
      409,
      "PRODUCT_UNAVAILABLE",
      { unavailable: names.join(", ") }
    );
  }

  if (merchantIds.size > 1) {
    if (!isMultiShopCheckoutEnabled()) {
      throw new AppError(
        "Your basket has items from more than one shop. Keep one shop per order.",
        409,
        "MULTI_STORE_BASKET"
      );
    }
    const cfg = getMultiShopRuntimeConfig();
    if (merchantIds.size > cfg.maxShops) {
      throw new AppError(
        "Your delivery already includes 3 shops. Remove a shop before adding this item.",
        409,
        "SHOP_LIMIT_REACHED"
      );
    }
    if (input.deferDelivery) {
      const subtotalCents = basketLines.reduce((sum, line) => sum + line.lineTotalCents, 0);
      const shops = [...merchantIds].map((id) => {
        const merchant = products.find((p) => p.merchantId === id)?.merchant;
        const shopLines = basketLines.filter((l) => l.merchantId === id);
        return {
          id,
          name: merchant?.name ?? "Shop",
          distanceKm: null as number | null,
          itemsSubtotalCents: shopLines.reduce((s, l) => s + l.lineTotalCents, 0),
          itemCount: shopLines.reduce((s, l) => s + l.quantity, 0)
        };
      });
      return {
        merchant: {
          id: shops[0]!.id,
          name: `${shops.length} shops`,
          distanceKm: null as number | null
        },
        merchants: shops,
        shopCount: shops.length,
        lines: basketLines,
        subtotalCents,
        deliveryFeeCents: 0,
        serviceFeeCents: 0,
        totalCents: subtotalCents,
        currency: "usd" as const,
        deliveryQuoteStatus: "deferred" as const
      };
    }
    if (input.lat == null || input.lng == null) {
      throw new AppError("Delivery location is required to calculate delivery.", 400, "LOCATION_REQUIRED");
    }
    return quoteCombinedCart({
      lat: input.lat,
      lng: input.lng,
      lines: basketLines,
      merchantIds: [...merchantIds],
      locationMode: input.locationMode,
      deliveryPrecision: input.deliveryPrecision,
      deliveryLabel: input.deliveryLabel
    });
  }

  const merchantId = [...merchantIds][0]!;
  const merchant = products.find((p) => p.merchantId === merchantId)?.merchant;
  if (!merchant || !merchant.isActive || !merchant.acceptsOrders) {
    throw new AppError("This shop is not available right now.", 409, "MERCHANT_CLOSED");
  }

  if (input.deferDelivery) {
    const subtotalCents = basketLines.reduce((sum, line) => sum + line.lineTotalCents, 0);
    return {
      merchant: {
        id: merchant.id,
        name: merchant.name,
        distanceKm: null as number | null
      },
      lines: basketLines,
      subtotalCents,
      deliveryFeeCents: 0,
      serviceFeeCents: 0,
      totalCents: subtotalCents,
      currency: "usd" as const,
      deliveryQuoteStatus: "deferred" as const,
      shopCount: 1
    };
  }

  if (input.lat == null || input.lng == null) {
    throw new AppError("Delivery location is required to calculate delivery.", 400, "LOCATION_REQUIRED");
  }

  const nearby = await findNearbyMerchants(input.lat, input.lng);
  const dist = nearby.find((n) => n.merchant.id === merchantId);
  if (!dist) {
    throw new AppError("We can't deliver this order to this location yet.", 409, "SHOP_NOT_NEARBY");
  }

  const totals = await quoteBasketTotals({
    merchantLat: Number(merchant.latitude),
    merchantLng: Number(merchant.longitude),
    customerLat: input.lat,
    customerLng: input.lng,
    lines: basketLines,
    locationMode: input.locationMode,
    deliveryPrecision: input.deliveryPrecision,
    deliveryLabel: input.deliveryLabel
  });

  return {
    merchant: {
      id: merchant.id,
      name: merchant.name,
      distanceKm: Math.round(dist.distanceKm * 10) / 10
    },
    lines: basketLines,
    ...totals,
    deliveryQuoteStatus: "final" as const,
    shopCount: 1
  };
}

/** Quote, then remember a final fee so a later checkout can prove what was shown. */
export async function quoteAndRememberCart(
  input: Parameters<typeof quoteCart>[0] & { userId?: string | null }
) {
  const quote = await quoteCart(input);
  if (input.userId && input.lat != null && input.lng != null) {
    await rememberDisplayedDeliveryQuote(
      {
        userId: input.userId,
        lat: input.lat,
        lng: input.lng,
        deliveryLabel: input.deliveryLabel,
        locationMode: input.locationMode,
        deliveryPrecision: input.deliveryPrecision,
        lines: input.lines,
        quote
      },
      { replaceShown: true }
    );
  }
  return quote;
}

const CHECKOUT_PREP_COPY: Record<string, string> = {
  LOCATION_REQUIRED: "Tell us where to deliver.",
  PRODUCT_UNAVAILABLE: "Some items are no longer available.",
  MERCHANT_CLOSED: "This shop isn't taking orders right now.",
  SHOP_NOT_NEARBY: "We can't deliver this order to this location yet.",
  SHOP_LIMIT_REACHED: "Your delivery already includes 3 shops.",
  TOO_MANY_ITEMS: "That's too many items for one order.",
  EMPTY_BASKET: "Your cart is empty.",
  MULTI_STORE_BASKET: "Your basket has items from more than one shop. Keep one shop per order.",
  ROUTE_NOT_ELIGIBLE:
    "This shop is too far from the shops already in your delivery. You can place it as a separate order.",
  ALCOHOL_DISABLED: "Alcohol ordering isn't available yet.",
  VARIATION_UNAVAILABLE: "That option is unavailable."
};

function throwCheckoutPrepError(error: unknown): never {
  if (error instanceof AppError) {
    const message = CHECKOUT_PREP_COPY[error.code ?? ""] ?? error.message;
    throw new AppError(message, error.statusCode, error.code, error.errors);
  }
  throw error;
}

async function assertDeliveryJourney(input: {
  lat: number;
  lng: number;
  deliveryLabel?: string | null;
  userId?: string | null;
  merchantIds?: string[];
}) {
  const ids = [...new Set((input.merchantIds ?? []).filter(Boolean))];
  const merchants = ids.length
    ? await prisma.merchant.findMany({
        where: { id: { in: ids } },
        select: { latitude: true, longitude: true }
      })
    : [];
  const stops = [
    ...merchants.map((merchant) => ({
      latitude: Number(merchant.latitude),
      longitude: Number(merchant.longitude)
    })),
    { latitude: input.lat, longitude: input.lng }
  ];
  throwCoverageBlock(
    await fulfillmentBlock({
      deliveryLabel: input.deliveryLabel,
      stops,
      excludeUserId: input.userId,
      pool: "either"
    })
  );
}

/** One checkout-prep call: location, products, route, and quote — or a human error. */
export async function prepareCheckout(input: {
  lat: number;
  lng: number;
  lines: Array<{
    productId: string;
    quantity: number;
    flavorOptionId?: string | null;
    flavorPreference?: string | null;
    variationId?: string | null;
  }>;
  locationMode?: string | null;
  deliveryPrecision?: string | null;
  deliveryLabel?: string | null;
  userId?: string | null;
  /** False for checkout. Checkout must compare the fee already shown, not replace it. */
  rememberShown?: boolean;
}): Promise<Awaited<ReturnType<typeof quoteCart>> | AcceptedUnresolvedRequest> {
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) {
    throw new AppError("Tell us where to deliver.", 400, "LOCATION_REQUIRED");
  }
  let lines = input.lines;
  if (isAuthenticatedCartEnabled() && input.userId) {
    const cart = await getAuthenticatedCart(input.userId);
    if (!lines.length) {
      lines = await checkoutLinesFromAuthenticatedCart(input.userId);
    } else {
      assertCartCoversCheckoutLines(cart, lines);
    }
  }
  if (!lines.length) {
    throw new AppError("Your cart is empty.", 400, "EMPTY_BASKET");
  }
  if (lines.length > 40) {
    throw new AppError("That's too many items for one order.", 400, "TOO_MANY_ITEMS");
  }
  try {
    const quoteInput = {
      lat: input.lat,
      lng: input.lng,
      lines,
      locationMode: input.locationMode,
      deliveryPrecision: input.deliveryPrecision,
      deliveryLabel: input.deliveryLabel,
      userId: input.userId
    };
    const quoted =
      input.rememberShown === false ? await quoteCart(quoteInput) : await quoteAndRememberCart(quoteInput);
    if (quoted.deliveryQuoteStatus !== "deferred") {
      const merchantIds = [
        ...new Set(
          quoted.lines
            .map((line) => line.merchantId)
            .filter((id): id is string => Boolean(id))
        )
      ];
      await assertDeliveryJourney({
        lat: input.lat,
        lng: input.lng,
        deliveryLabel: input.deliveryLabel,
        userId: input.userId,
        merchantIds: merchantIds.length ? merchantIds : quoted.merchant?.id ? [quoted.merchant.id] : []
      });
    }
    return quoted;
  } catch (error) {
    if (error instanceof AppError && error.code === "SHOP_NOT_NEARBY" && input.userId) {
      await assertDeliveryJourney({
        lat: input.lat,
        lng: input.lng,
        deliveryLabel: input.deliveryLabel,
        userId: input.userId
      });
      const accepted = await acceptUnresolvedProductRequest({
        userId: input.userId,
        lat: input.lat,
        lng: input.lng,
        deliveryLabel: input.deliveryLabel?.trim() || "Delivery location",
        lines: lines.map((line) => ({ productId: line.productId, quantity: line.quantity }))
      });
      if (accepted) return accepted;
    }
    throwCheckoutPrepError(error);
  }
}

/** Both cents, or neither. A partial confirmation is not a presented quote. */
function presentedCheckoutTotals(input: {
  confirmFeeCents?: number;
  confirmTotalCents?: number;
}): { deliveryFeeCents: number; totalCents: number } | null {
  if (input.confirmFeeCents == null && input.confirmTotalCents == null) return null;
  if (
    !Number.isInteger(input.confirmFeeCents) ||
    !Number.isInteger(input.confirmTotalCents) ||
    input.confirmFeeCents! < 0 ||
    input.confirmTotalCents! < 0
  ) {
    throw new AppError("Confirm the delivery fee and total together.", 400, "CONFIRM_TOTAL_REQUIRED");
  }
  return { deliveryFeeCents: input.confirmFeeCents!, totalCents: input.confirmTotalCents! };
}

export async function checkoutCart(input: {
  userId: string;
  lat: number;
  lng: number;
  deliveryLabel: string;
  lines: Array<{
    productId: string;
    quantity: number;
    flavorOptionId?: string | null;
    flavorPreference?: string | null;
    variationId?: string | null;
  }>;
  paymentMethod?: string;
  customerPhone?: string;
  locationMode?: string | null;
  deliveryPrecision?: string | null;
  /** Exact delivery fee the customer is confirming. Server still quotes. */
  confirmFeeCents?: number;
  /** Exact order total the customer is confirming. */
  confirmTotalCents?: number;
  /** Customer-confirmed delivery fee. It is not the calculated quote. */
  proposedDeliveryFeeCents?: number | null;
  idempotencyKey?: string | null;
}) {
  const { explicitProposedDeliveryFee, findMarketplaceReplay } = await import("./marketplace-delivery.service.js");
  const proposedDeliveryFeeCents = explicitProposedDeliveryFee(input.proposedDeliveryFeeCents);
  if (input.idempotencyKey) {
    const replay = await findMarketplaceReplay(input.userId, input.idempotencyKey);
    if (replay?.commerceOrderId) {
      const existing = await prisma.commerceOrder.findUnique({ where: { id: replay.commerceOrderId } });
      if (existing) {
        return {
          order: {
            id: existing.id,
            orderNumber: existing.orderNumber,
            status: existing.status,
            statusLabel: "Order confirmed",
            totalCents: existing.totalCents,
            currency: existing.currency,
            paymentStatus: existing.paymentStatus,
            paymentMethod: existing.paymentMethod,
            bigieTaskId: replay.id
          }
        };
      }
    }
    if (replay?.commerceCheckoutId) {
      const existing = await prisma.commerceCheckout.findUnique({ where: { id: replay.commerceCheckoutId } });
      if (existing) {
        return {
          order: {
            id: existing.id,
            orderNumber: existing.checkoutNumber,
            status: existing.status,
            statusLabel: "Order confirmed",
            totalCents: existing.totalCents,
            currency: existing.currency,
            paymentStatus: existing.paymentStatus,
            paymentMethod: existing.paymentMethod,
            bigieTaskId: replay.id
          }
        };
      }
    }
  }
  const checkoutLines = input.lines;
  if (isAuthenticatedCartEnabled()) {
    const cart = await getAuthenticatedCart(input.userId);
    if (!checkoutLines.length) {
      throw new AppError("Your cart is empty.", 400, "EMPTY_BASKET");
    }
    assertCartCoversCheckoutLines(cart, checkoutLines);
  }
  const prepared = await prepareCheckout({
    lat: input.lat,
    lng: input.lng,
    lines: checkoutLines,
    locationMode: input.locationMode,
    deliveryPrecision: input.deliveryPrecision,
    deliveryLabel: input.deliveryLabel,
    userId: input.userId,
    rememberShown: false
  });
  if (isAcceptedUnresolvedRequest(prepared)) {
    return {
      acceptedRequest: true as const,
      payable: false as const,
      order: null,
      checkout: {
        id: prepared.checkoutId,
        orderNumber: prepared.checkoutNumber,
        status: prepared.status,
        payable: false as const,
        message: prepared.message
      }
    };
  }
  const quote = prepared;
  const clientPresented = presentedCheckoutTotals(input);
  const displayed = clientPresented
    ? null
    : await readDisplayedDeliveryQuote({
        userId: input.userId,
        lat: input.lat,
        lng: input.lng,
        deliveryLabel: input.deliveryLabel,
        locationMode: input.locationMode,
        deliveryPrecision: input.deliveryPrecision,
        lines: checkoutLines
      });
  const presented =
    clientPresented ??
    (displayed
      ? { deliveryFeeCents: displayed.deliveryFeeCents, totalCents: displayed.totalCents }
      : null);
  const unconfirmedDelivery = !clientPresented && !displayed;

  const commerceCustomer = await ensureAppCommerceCustomer(input.userId);

  const paymentMethod = (input.paymentMethod as CommercePaymentMethod | undefined) ?? "CASH";
  if (paymentMethod === "ONEMONEY") {
    throw new AppError(
      "EcoCash USD and cash on delivery are available.",
      400,
      "ZB_ECOCASH_USD_ONLY"
    );
  }

  const shopCount = quote.shopCount ?? 1;
  if (shopCount > 1) {
    const decision = appCheckoutDecision({
      clientPresented,
      displayed,
      fresh: {
        subtotalCents: quote.subtotalCents,
        deliveryFeeCents: quote.deliveryFeeCents,
        serviceFeeCents: quote.serviceFeeCents,
        totalCents: quote.totalCents
      }
    });
    if (decision.confirm) {
      throw new AppError(
        decision.message,
        409,
        "PRICE_CHANGED",
        priceChangeErrorFields({
          changeDetail: decision.changeDetail,
          fresh: decision.totals,
          presented
        })
      );
    }
    const { paymentStatusForMethod, resolveCommercePaymentMethod, assertCommercePaymentMethodAllowed } =
      await import("./payment-mode.js");
    const method = resolveCommercePaymentMethod(paymentMethod);
    assertCommercePaymentMethodAllowed(method);
    const multiQuote = quote as Awaited<ReturnType<typeof quoteCombinedCart>>;
    const checkout = await createMultiShopCheckout({
      userId: input.userId,
      lat: input.lat,
      lng: input.lng,
      deliveryLabel: input.deliveryLabel.trim() || "Delivery location",
      lines: quote.lines,
      paymentMethod: method,
      paymentStatus: paymentStatusForMethod(method),
      orderSource: "APP" as OrderSource,
      customerPhone: input.customerPhone,
      commerceCustomerId: commerceCustomer.id,
      quote:
        proposedDeliveryFeeCents == null
          ? multiQuote
          : {
              ...multiQuote,
              deliveryFeeCents: proposedDeliveryFeeCents,
              totalCents: multiQuote.subtotalCents + proposedDeliveryFeeCents + multiQuote.serviceFeeCents
            },
      proposedDeliveryFeeCents,
      marketplaceIdempotencyKey: input.idempotencyKey
    });

    if (paymentMethod !== "ECOCASH") {
      const children = await prisma.commerceOrder.findMany({
        where: { checkoutId: checkout.id },
        include: { merchant: true, items: true, customer: true, checkout: true }
      });
      const { notifyMerchantNewOrder } = await import("../whatsapp/merchant-handler.js");
      for (const child of children) {
        try {
          await notifyMerchantNewOrder(child);
        } catch {
          /* non-blocking */
        }
      }
    }

    if (paymentMethod === "ECOCASH") {
      if (!input.customerPhone) {
        throw new AppError("Enter the EcoCash number you want to pay with.", 400, "INVALID_PAYER_PHONE");
      }
      const firstChild = checkout.orders[0];
      if (!firstChild) {
        throw new AppError("Checkout is missing shop orders.", 500, "CHECKOUT_INCOMPLETE");
      }
      try {
        await initiateMobileMoneyPaymentForOrder({
          commerceOrderId: firstChild.id,
          payerPhoneRaw: input.customerPhone,
          paymentMethod: "ECOCASH",
          commerceCheckoutId: checkout.id
        });
      } catch (err) {
        await prisma.commerceCheckout.update({
          where: { id: checkout.id },
          data: { paymentStatus: "PAYMENT_FAILED", status: "PAYMENT_FAILED" }
        });
        await prisma.commerceOrder.updateMany({
          where: { checkoutId: checkout.id },
          data: { paymentStatus: "PAYMENT_FAILED" }
        });
        throw err;
      }
    }

    const fresh = await prisma.commerceCheckout.findUniqueOrThrow({
      where: { id: checkout.id },
      include: {
        orders: {
          include: {
            merchant: { select: { id: true, name: true, locationLabel: true } },
            items: true
          }
        },
        linkedDeliveryGig: {
          select: {
            status: true,
            assignedWorkerId: true,
            customerDeliveryEstimateStart: true,
            customerDeliveryEstimateEnd: true
          }
        },
        pickupStops: true
      }
    });
    const view = presentCustomerCheckout(fresh);
    await reconcilePurchasedCartItems(
      input.userId,
      quote.lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        flavorOptionId: line.flavorOptionId
      })),
      `checkout:${view.id}`
    );
    return {
      order: {
        id: view.id,
        orderNumber: view.orderNumber,
        status: view.status,
        statusLabel: view.statusLabel ?? "Order confirmed",
        totalCents: view.totalCents,
        currency: view.currency,
        merchantName: view.merchantName,
        paymentStatus: view.paymentStatus,
        paymentMethod: view.paymentMethod,
        shopCount: view.shopCount
      }
    };
  }

  const proposedTotals =
    proposedDeliveryFeeCents == null
      ? null
      : {
          subtotalCents: quote.subtotalCents,
          deliveryFeeCents: proposedDeliveryFeeCents,
          serviceFeeCents: quote.serviceFeeCents,
          totalCents: quote.subtotalCents + proposedDeliveryFeeCents + quote.serviceFeeCents,
          currency: "usd" as const
        };
  const order = await createConfirmedCommerceOrder({
    customerId: input.userId,
    commerceCustomerId: commerceCustomer.id,
    merchantId: quote.merchant.id,
    lines: quote.lines,
    deliveryLabel: input.deliveryLabel.trim() || "Delivery location",
    deliveryLatitude: input.lat,
    deliveryLongitude: input.lng,
    locationMode: input.locationMode,
    deliveryPrecision: input.deliveryPrecision,
    typedAddress: input.deliveryLabel,
    customerWhatsAppPhone: input.customerPhone,
    paymentMethod,
    orderSource: "APP" as OrderSource,
    totals: proposedTotals ?? undefined,
    presented: proposedTotals ? null : presented,
    unconfirmedDelivery: proposedTotals ? false : unconfirmedDelivery,
    legacyReview: proposedTotals ? false : !clientPresented,
    proposedDeliveryFeeCents,
    marketplaceIdempotencyKey: input.idempotencyKey
  });

  if (paymentMethod === "ECOCASH") {
    if (!input.customerPhone) {
      throw new AppError("Enter the EcoCash number you want to pay with.", 400, "INVALID_PAYER_PHONE");
    }
    try {
      await initiateMobileMoneyPaymentForOrder({
        commerceOrderId: order.id,
        payerPhoneRaw: input.customerPhone,
        paymentMethod: "ECOCASH"
      });
    } catch (err) {
      await prisma.commerceOrder.update({
        where: { id: order.id },
        data: { paymentStatus: "PAYMENT_FAILED" }
      });
      throw err;
    }
  }

  if (paymentMethod !== "ECOCASH") {
    try {
      const { notifyMerchantNewOrderSafe } = await import("./merchant-notification.service.js");
      await notifyMerchantNewOrderSafe(order);
    } catch {
      /* notification is not a persistence gate */
    }
  }

  const fresh = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: order.id } });
  await reconcilePurchasedCartItems(
    input.userId,
    quote.lines.map((line) => ({
      productId: line.productId,
      quantity: line.quantity,
      flavorOptionId: line.flavorOptionId
    })),
    `order:${fresh.id}`
  );

  return {
    order: {
      id: fresh.id,
      orderNumber: fresh.orderNumber,
      status: fresh.status,
      statusLabel: commerceShopUiStatusLabel(fresh.status as CommerceOrderStatus),
      totalCents: fresh.totalCents,
      currency: fresh.currency,
      merchantName: quote.merchant.name,
      paymentStatus: fresh.paymentStatus,
      paymentMethod: fresh.paymentMethod
    }
  };
}

/**
 * Signed-in catalog demand. A complete nearby shop keeps the existing priced
 * cart. Anything less becomes one unresolved checkout, in any Zimbabwe place.
 */
export async function checkoutCatalogDemand(input: {
  userId: string;
  lat: number;
  lng: number;
  deliveryLabel: string;
  items: Array<{
    catalogProductId: string;
    quantity: number;
    flavorOptionId?: string | null;
    flavorPreference?: "ANY" | "SPECIFIC" | null;
    flavorName?: string | null;
  }>;
}) {
  if (!input.userId) {
    throw new AppError("Sign in to request these products.", 401, "AUTH_REQUIRED");
  }
  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) {
    throw new AppError("Tell us where to deliver.", 400, "LOCATION_REQUIRED");
  }
  const { normalizeDesiredItems, matchSmartBasket, selectSmartBasket } = await import("./smart-basket.service.js");
  const items = normalizeDesiredItems(input.items);
  if (!items.length) throw new AppError("Your cart is empty.", 400, "EMPTY_BASKET");
  if (items.length > 40) throw new AppError("That's too many items for one order.", 400, "TOO_MANY_ITEMS");

  const catalogs = await prisma.catalogProduct.findMany({
    where: { id: { in: items.map((item) => item.catalogProductId) } }
  });
  const byId = new Map(catalogs.map((row) => [row.id, row]));
  const alcoholEnabled = parseAlcoholCommerceEnabled(process.env.ALCOHOL_COMMERCE_ENABLED);
  for (const item of items) {
    const catalog = byId.get(item.catalogProductId);
    if (!catalog || !isPublicStorefrontCatalogProduct(catalog)) {
      throw new AppError("I couldn't identify that product on DUTS.", 404, "PRODUCT_NOT_FOUND");
    }
    if (!canPurchaseStorefrontCategory(catalog.category, alcoholEnabled)) {
      throw new AppError("Alcohol ordering isn't available yet.", 409, "ALCOHOL_DISABLED");
    }
  }

  let complete: { merchantId: string; fulfilledLineCount: number } | null = null;
  try {
    const matched = await matchSmartBasket({ lat: input.lat, lng: input.lng, items });
    complete = matched.matches.find((row) => row.complete) ?? null;
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "FEATURE_DISABLED") throw error;
  }

  if (complete) {
    await assertDeliveryJourney({
      lat: input.lat,
      lng: input.lng,
      deliveryLabel: input.deliveryLabel,
      userId: input.userId,
      merchantIds: [complete.merchantId]
    });
    const selected = await selectSmartBasket({
      merchantId: complete.merchantId,
      items,
      lat: input.lat,
      lng: input.lng,
      acceptPartial: false,
      expectedFulfilledLines: complete.fulfilledLineCount,
      deferDelivery: false
    });
    const covered = new Set(selected.cartLines.map((line) => line.catalogProductId));
    const full = items.every((item) => covered.has(item.catalogProductId));
    if (!selected.changed && selected.quote && full) {
      return {
        fulfillment: "MERCHANT" as const,
        cartLines: selected.cartLines,
        quote: selected.quote
      };
    }
  }

  if (items.some((item) => item.flavorPreference === "SPECIFIC" || item.flavorOptionId)) {
    throw new AppError(
      "We can't confirm that flavor until a shop is selected. Choose Any flavor, or add a product a nearby shop can fill.",
      409,
      "FLAVOR_UNRESOLVED"
    );
  }

  await assertDeliveryJourney({
    lat: input.lat,
    lng: input.lng,
    deliveryLabel: input.deliveryLabel,
    userId: input.userId
  });
  const saved = await acceptUnresolvedCatalogRequest({
    userId: input.userId,
    lat: input.lat,
    lng: input.lng,
    deliveryLabel: input.deliveryLabel,
    lines: items.map((item) => ({ catalogProductId: item.catalogProductId, quantity: item.quantity }))
  });
  if (!saved) {
    throw new AppError("We couldn't save that request. Please try again.", 409, "REQUEST_NOT_SAVED");
  }

  if (saved.propose) {
    try {
      const { proposeMerchantPriceForCheckout } = await import("./quote-proposal.service.js");
      await proposeMerchantPriceForCheckout(saved.checkoutId);
    } catch (error) {
      const latest = await prisma.commerceCheckout.findUnique({ where: { id: saved.checkoutId } });
      if (!latest || latest.status === "AWAITING_FULFILLMENT") throw error;
    }
  }

  const row = await prisma.commerceCheckout.findUniqueOrThrow({
    where: { id: saved.checkoutId },
    include: { lines: true }
  });
  const priced = row.status === "PRICE_PROPOSED" || row.status === "CUSTOMER_APPROVED";
  return {
    fulfillment: "UNRESOLVED" as const,
    checkoutId: row.id,
    checkoutNumber: row.checkoutNumber,
    status: row.status,
    payable: false as const,
    merchandisePriced: priced,
    itemsSubtotalCents: priced ? row.itemsSubtotalCents : 0,
    deliveryFeeCents: row.deliveryFeeCents,
    totalCents: priced ? row.totalCents : 0,
    message:
      row.status === "CUSTOMER_APPROVED"
        ? "Total confirmed. Choose cash on delivery or EcoCash to continue."
        : row.status === "PRICE_PROPOSED"
          ? "Confirm this total?"
          : formatUnresolvedRequestAccepted(),
    lines: row.lines.map((line) => ({
      catalogProductId: line.catalogProductId,
      productName: line.productNameSnapshot,
      quantity: line.quantity,
      unitPriceCents: priced ? line.unitPriceCents : null
    }))
  };
}

export async function listCustomerCommerceOrders(userId: string) {
  const [orders, checkouts] = await Promise.all([
    prisma.commerceOrder.findMany({
      where: { customerId: userId, checkoutId: null },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: {
        merchant: { select: { id: true, name: true } },
        items: true,
        linkedDeliveryGig: {
          select: {
            id: true,
            status: true,
            assignedWorkerId: true,
            customerDeliveryEstimateStart: true,
            customerDeliveryEstimateEnd: true
          }
        }
      }
    }),
    prisma.commerceCheckout.findMany({
      where: { customerId: userId, validationFixture: false },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: {
        lines: { select: { quantity: true, productNameSnapshot: true } },
        orders: {
          include: {
            merchant: { select: { id: true, name: true, locationLabel: true } },
            items: true
          }
        },
        linkedDeliveryGig: {
          select: {
            id: true,
            status: true,
            assignedWorkerId: true,
            customerDeliveryEstimateStart: true,
            customerDeliveryEstimateEnd: true
          }
        },
        sourcePriceProposals: {
          where: { status: "PROPOSED" },
          orderBy: { createdAt: "desc" },
          take: 1
        },
        pickupStops: true
      }
    })
  ]);

  const singles = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    statusLabel: commerceShopUiStatusLabel(o.status as CommerceOrderStatus, o.linkedDeliveryGig?.status ?? null, {
      start: o.linkedDeliveryGig?.customerDeliveryEstimateStart,
      end: o.linkedDeliveryGig?.customerDeliveryEstimateEnd
    }),
    fulfillmentHint: customerFulfillmentHint({
      notes: o.notes,
      status: o.status,
      hasCourier: Boolean(o.linkedDeliveryGig?.assignedWorkerId)
    }),
    totalCents: o.totalCents,
    currency: o.currency,
    merchantName: o.merchant.name,
    itemCount: o.items.reduce((s, i) => s + i.quantity, 0),
    createdAt: o.createdAt,
    paymentStatus: o.paymentStatus,
    shopCount: 1
  }));

  const multi = checkouts.map((c) => {
    if (isManualRequest(c)) return presentManualListItem(c);
    if (c.status === "AWAITING_FULFILLMENT" || c.status === "PRICE_PROPOSED" || c.status === "CUSTOMER_APPROVED") {
      const awaiting = c.status === "AWAITING_FULFILLMENT";
      const sourceOwned = c.fulfillmentOwner === "COURIER_SOURCE";
      const sourceCancelled = sourceOwned && c.linkedDeliveryGig?.status === "CANCELLED";
      const sourceConfirmed = sourceOwned && c.status === "CUSTOMER_APPROVED";
      const proposal = c.sourcePriceProposals[0];
      return {
        id: c.id,
        orderNumber: c.checkoutNumber,
        status: c.status,
        statusLabel:
          c.status === "PRICE_PROPOSED"
            ? "Confirm this total"
            : sourceConfirmed
              ? sourceRequestCustomerStatusLabel({
                  gigStatus: c.linkedDeliveryGig?.status,
                  estimate: {
                    start: c.linkedDeliveryGig?.customerDeliveryEstimateStart,
                    end: c.linkedDeliveryGig?.customerDeliveryEstimateEnd
                  }
                })
              : c.status === "CUSTOMER_APPROVED"
                ? "Choose how to pay"
                : sourceOwned
                  ? sourceRequestCustomerStatusLabel({
                      gigStatus: c.linkedDeliveryGig?.status,
                      estimate: {
                        start: c.linkedDeliveryGig?.customerDeliveryEstimateStart,
                        end: c.linkedDeliveryGig?.customerDeliveryEstimateEnd
                      }
                    })
                  : "Checking availability",
        fulfillmentHint: sourceCancelled
          ? "Your order was cancelled."
          : sourceOwned && proposal
            ? formatSourcePriceConfirmation({
                merchandiseCents: proposal.merchandiseCents,
                deliveryFeeCents: c.deliveryFeeCents,
                serviceFeeCents: c.serviceFeeCents
              })
            : awaiting
              ? formatUnresolvedRequestAccepted()
              : null,
        totalCents: awaiting || (sourceOwned && !sourceConfirmed) ? 0 : c.totalCents,
        hideMerchandiseTotal: awaiting || (sourceOwned && !sourceConfirmed),
        currency: c.currency,
        merchantName: "DUTS",
        itemCount: c.lines.reduce((sum, line) => sum + line.quantity, 0),
        productSummary: c.lines.map((line) => `${line.productNameSnapshot} × ${line.quantity}`).join(", "),
        createdAt: c.createdAt,
        paymentStatus: c.paymentStatus,
        shopCount: 0
      };
    }
    const view = presentCustomerCheckout(c);
    return {
      id: view.id,
      orderNumber: view.orderNumber,
      status: view.status,
      statusLabel: c.manualDelivery ? manualOrderStatusLabel(c) : view.statusLabel ?? "Order confirmed",
      fulfillmentHint: view.fulfillmentHint,
      totalCents: view.totalCents,
      hideMerchandiseTotal: false,
      currency: view.currency,
      merchantName: view.merchantName,
      itemCount: view.items.reduce((s, i) => s + i.quantity, 0),
      productSummary: null as string | null,
      createdAt: c.createdAt,
      paymentStatus: view.paymentStatus,
      shopCount: view.shopCount
    };
  });

  return {
    orders: [...singles, ...multi]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 30)
  };
}

export async function getCustomerCommerceOrder(userId: string, orderId: string) {
  const checkout = await prisma.commerceCheckout.findFirst({
    where: { id: orderId, customerId: userId },
    include: {
      lines: true,
      orders: {
        include: {
          merchant: { select: { id: true, name: true, locationLabel: true } },
          items: true
        }
      },
      linkedDeliveryGig: {
        select: {
          id: true,
          status: true,
          assignedWorkerId: true,
          customerDeliveryEstimateStart: true,
          customerDeliveryEstimateEnd: true
        }
      },
      pickupStops: true
    }
  });
  if (checkout) {
    if (isManualRequest(checkout)) return presentManualRequest(checkout);
    if (
      checkout.status === "AWAITING_FULFILLMENT" ||
      checkout.status === "PRICE_PROPOSED" ||
      checkout.status === "CUSTOMER_APPROVED"
    ) {
      const expired =
        checkout.status === "PRICE_PROPOSED" &&
        checkout.quoteExpiresAt != null &&
        checkout.quoteExpiresAt.getTime() <= Date.now();
      const proposed = checkout.status === "PRICE_PROPOSED" || checkout.status === "CUSTOMER_APPROVED";
      const sourceOwned = checkout.fulfillmentOwner === "COURIER_SOURCE";
      if (sourceOwned && checkout.linkedDeliveryGig?.status === "CANCELLED") {
        return {
          acceptedRequest: false,
          priceProposed: false,
          customerApproved: false,
          sourceDelivery: true,
          gigId: checkout.linkedDeliveryGigId,
          payable: false as const,
          expired: false,
          message: "Your order was cancelled.",
          itemsSubtotalCents: checkout.itemsSubtotalCents,
          deliveryFeeCents: checkout.deliveryFeeCents,
          totalCents: checkout.totalCents,
          lines: checkout.lines.map((line) => ({
            name: line.productNameSnapshot,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            lineTotalCents: line.unitPriceCents == null ? null : line.unitPriceCents * line.quantity
          }))
        };
      }
      const openProposal =
        sourceOwned && checkout.status === "PRICE_PROPOSED" && checkout.approvalId
          ? await prisma.sourcePriceProposal.findFirst({
              where: { id: checkout.approvalId, checkoutId: checkout.id, status: "PROPOSED" }
            })
          : null;
      const displayItems = openProposal ? openProposal.merchandiseCents : proposed ? checkout.itemsSubtotalCents : 0;
      const displayTotal = openProposal
        ? openProposal.merchandiseCents + checkout.deliveryFeeCents + checkout.serviceFeeCents
        : proposed
          ? checkout.totalCents
          : 0;
      return {
        acceptedRequest: checkout.status === "AWAITING_FULFILLMENT",
        priceProposed: checkout.status === "PRICE_PROPOSED",
        customerApproved: checkout.status === "CUSTOMER_APPROVED",
        sourceDelivery: sourceOwned,
        gigId: checkout.linkedDeliveryGigId,
        payable: false as const,
        expired,
        approvalId: proposed ? checkout.approvalId : null,
        quoteVersion: proposed ? checkout.quoteVersion : 0,
        quoteExpiresAt: proposed ? checkout.quoteExpiresAt?.toISOString() ?? null : null,
        itemsSubtotalCents: displayItems,
        deliveryFeeCents: checkout.deliveryFeeCents,
        totalCents: displayTotal,
        lines:
          checkout.status === "AWAITING_FULFILLMENT"
            ? checkout.lines.map((line) => ({
                name: line.productNameSnapshot,
                quantity: line.quantity,
                unitPriceCents: null,
                lineTotalCents: null
              }))
            : proposed
              ? checkout.lines.map((line) => ({
                  name: line.productNameSnapshot,
                  quantity: line.quantity,
                  unitPriceCents: sourceOwned ? null : line.unitPriceCents,
                  lineTotalCents: sourceOwned ? null : (line.unitPriceCents ?? 0) * line.quantity
                }))
              : [],
        order: null,
        message:
          sourceOwned && checkout.status === "CUSTOMER_APPROVED"
            ? "Total confirmed. Cash is collected on delivery."
            : checkout.status === "CUSTOMER_APPROVED"
              ? "Total confirmed. Choose cash on delivery or EcoCash to continue."
              : checkout.status === "PRICE_PROPOSED"
                ? "Confirm this total?"
                : formatUnresolvedRequestAccepted()
      };
    }
    const view = presentCustomerCheckout(checkout);
    return {
      order: {
        ...view,
        statusLabel: checkout.manualDelivery ? manualOrderStatusLabel(checkout) : view.statusLabel ?? "Order confirmed"
      }
    };
  }

  const order = await prisma.commerceOrder.findFirst({
    where: { id: orderId, customerId: userId, checkoutId: null },
    include: {
      merchant: { select: { id: true, name: true, locationLabel: true } },
      items: true,
      linkedDeliveryGig: {
        select: {
          id: true,
          status: true,
          assignedWorkerId: true,
          customerDeliveryEstimateStart: true,
          customerDeliveryEstimateEnd: true
        }
      },
      bigieTask: { select: { id: true, status: true } }
    }
  });
  if (!order) throw new AppError("Order not found.", 404, "ORDER_NOT_FOUND");

  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      statusLabel: commerceShopUiStatusLabel(
        order.status as CommerceOrderStatus,
        order.linkedDeliveryGig?.status ?? null,
        {
          start: order.linkedDeliveryGig?.customerDeliveryEstimateStart,
          end: order.linkedDeliveryGig?.customerDeliveryEstimateEnd
        }
      ),
      fulfillmentHint: customerFulfillmentHint({
        notes: order.notes,
        status: order.status,
        hasCourier: Boolean(order.linkedDeliveryGig?.assignedWorkerId)
      }),
      totalCents: order.totalCents,
      subtotalCents: order.subtotalCents,
      deliveryFeeCents: order.deliveryFeeCents,
      serviceFeeCents: order.serviceFeeCents,
      currency: order.currency,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      merchant: order.merchant,
      deliveryLabel: order.deliveryLabel,
      items: order.items.map((i) => ({
        name: i.productNameSnapshot,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
        lineTotalCents: i.lineTotalCents,
        flavorLine: formatFlavorCustomerLine(i.flavorPreference, i.flavorNameSnapshot),
        variationLine: i.variationLabelSnapshot,
        deliveryEstimateLabel: formatListingDeliveryEstimate({
          min: i.deliveryEstimateMinSnapshot,
          max: i.deliveryEstimateMaxSnapshot,
          unit: i.deliveryEstimateUnitSnapshot,
          fulfillmentType: i.fulfillmentTypeSnapshot
        })
      })),
      deliveryStatus: order.linkedDeliveryGig?.status ?? order.bigieTask?.status ?? null,
      bigieTaskId: order.bigieTask?.id ?? null,
      proposedDeliveryFeeCents: order.proposedDeliveryFeeCents
    }
  };
}

export async function payCustomerEcoCash(userId: string, orderId: string, payerPhone: string) {
  const order = await prisma.commerceOrder.findFirst({
    where: { id: orderId, customerId: userId }
  });
  if (!order) throw new AppError("Order not found.", 404, "ORDER_NOT_FOUND");
  if (order.checkoutId) {
    const checkout = await prisma.commerceCheckout.findUnique({ where: { id: order.checkoutId } });
    assertCheckoutPayable(checkout?.status);
  }
  if (order.paymentStatus === "PAID") {
    throw new AppError("This order is already paid.", 409, "ALREADY_PAID");
  }
  if (order.paymentStatus === "DUE_ON_DELIVERY") {
    throw new AppError("This order is cash on delivery.", 409, "COD_ALREADY_SELECTED");
  }
  if (order.paymentStatus === "PAYMENT_PENDING") {
    const pending = await prisma.commercePaymentAttempt.findFirst({
      where: {
        commerceOrderId: order.id,
        status: { in: ["CREATED", "PENDING"] }
      }
    });
    if (pending?.providerPaymentId) {
      throw new AppError("Payment is still being confirmed.", 409, "PAYMENT_ALREADY_PENDING");
    }
  }
  await cancelPendingPaymentAttempts(order.id);
  return initiateMobileMoneyPaymentForOrder({
    commerceOrderId: order.id,
    payerPhoneRaw: payerPhone,
    paymentMethod: "ECOCASH"
  });
}

/** Text-query basket helper for WhatsApp-parity flows (optional). */
export async function quoteTextBasket(input: {
  lat: number;
  lng: number;
  items: Array<{ query: string; quantity: number }>;
  preferredMerchantId?: string;
  locationMode?: string | null;
  deliveryPrecision?: string | null;
  deliveryLabel?: string | null;
}) {
  const basket = await buildOneStoreBasket(input.lat, input.lng, input.items, {
    preferredMerchantId: input.preferredMerchantId
  });
  if (!basket.ok) {
    return { ok: false as const, missing: basket.missing };
  }
  const totals = await quoteBasketTotals({
    merchantLat: Number(basket.merchant.latitude),
    merchantLng: Number(basket.merchant.longitude),
    customerLat: input.lat,
    customerLng: input.lng,
    lines: basket.lines,
    locationMode: input.locationMode,
    deliveryPrecision: input.deliveryPrecision,
    deliveryLabel: input.deliveryLabel
  });
  return {
    ok: true as const,
    merchant: {
      id: basket.merchant.id,
      name: basket.merchant.name,
      distanceKm: Math.round(basket.distanceKm * 10) / 10
    },
    lines: basket.lines,
    ...totals,
    switchedFromPreferred: basket.switchedFromPreferred
  };
}
