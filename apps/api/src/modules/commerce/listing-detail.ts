/**
 * Seller-specific product listings.
 *
 * Plan (before later phases change schema):
 * Product.id is already the merchant listing. Browse and search return one card
 * per listing. Detail opened with productId shows only that merchant's price,
 * photo, description, and stock. Other merchants of the same canonical product
 * are Similar Products. Other products in the category are Related Products.
 * WhatsApp keeps searchProductsNear / CatalogProduct matching. Cart and checkout
 * already store Product.id; they must keep doing so.
 *
 * Migration risks: later phases add nullable image, variation, and estimate
 * columns only. Do not rewrite Product ids, merchant rows, prices, imageUrl, or
 * orders. Existing listings with no fulfillment fields stay unknown — never a
 * guessed delivery window. Apply SQL only to 127.0.0.1:55432/duts_gig_dev.
 * Old clients may omit new fields. Quote still accepts productId + quantity.
 */
import type { StorefrontProductCard } from "@gigflow/shared";
import {
  canPurchaseStorefrontCategory,
  isPublicStorefrontCatalogProduct,
  parseAlcoholCommerceEnabled
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { browserAccessibleMediaUrl } from "../../lib/catalog-media.js";
import { presentListingImages } from "./listing-images.js";
import { presentListingVariations } from "./listing-variations.js";
import { listingDeliveryFromRow } from "@gigflow/shared";
import { presentStorefrontCard, type StorefrontAcc } from "./storefront-catalog.js";

export type ListingRecommendRow = {
  id: string;
  catalogProductId: string | null;
  normalizedName: string;
  category: string | null;
};

export function sameCanonicalListing(a: ListingRecommendRow, b: ListingRecommendRow): boolean {
  if (a.catalogProductId && b.catalogProductId) return a.catalogProductId === b.catalogProductId;
  if (!a.catalogProductId && !b.catalogProductId) return a.normalizedName === b.normalizedName && Boolean(a.normalizedName);
  return false;
}

/** Similar = other listings of the same product. Related = same category, different product. Current id is excluded. */
export function partitionListingRecommendations<T extends ListingRecommendRow>(
  current: ListingRecommendRow,
  candidates: readonly T[]
): { similar: T[]; related: T[] } {
  const similar: T[] = [];
  const related: T[] = [];
  const currentCategory = (current.category ?? "").trim().toLowerCase();
  for (const row of candidates) {
    if (row.id === current.id) continue;
    if (sameCanonicalListing(current, row)) {
      similar.push(row);
      continue;
    }
    const category = (row.category ?? "").trim().toLowerCase();
    if (currentCategory && category === currentCategory) related.push(row);
  }
  return { similar, related };
}

type BrowseGeo = { areaId: string } | { lat: number; lng: number };

function listingAcc(input: {
  id: string;
  catalogProductId: string | null;
  name: string;
  brand: string | null;
  sizeLabel: string | null;
  category: string | null;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  currency: string;
  merchantId: string;
  merchantName: string;
  flavorCount: number;
  deliveryEstimateLabel?: string | null;
}): StorefrontProductCard {
  const acc: StorefrontAcc = {
    catalogProductId: input.catalogProductId,
    productId: input.id,
    merchantId: input.merchantId,
    merchantName: input.merchantName,
    name: input.name,
    brand: input.brand,
    sizeLabel: input.sizeLabel,
    category: input.category,
    description: input.description,
    imageUrl: input.imageUrl,
    fromPriceCents: input.priceCents,
    currency: input.currency,
    merchantOfferCount: 1,
    purchasable: true,
    score: 1,
    flavorCount: input.flavorCount,
    deliveryEstimateLabel: input.deliveryEstimateLabel ?? null
  };
  return presentStorefrontCard(acc);
}

export async function getMerchantListingDetail(input: {
  areaId?: string;
  lat?: number;
  lng?: number;
  productId: string;
  catalogProductId?: string;
}) {
  const { offerEligible, merchantsForBrowse } = await import("./customer-commerce.service.js");
  const product = await prisma.product.findUnique({
    where: { id: input.productId },
    include: {
      merchant: true,
      images: { orderBy: { sortOrder: "asc" } },
      variations: { orderBy: { sortOrder: "asc" } },
      catalogProduct: { include: { flavorOptions: { where: { active: true }, orderBy: { sortOrder: "asc" } } } }
    }
  });
  if (!product || product.archived) {
    throw new AppError("Product not found.", 404, "PRODUCT_NOT_FOUND");
  }
  const { isListingHidden } = await import("../safety/safety.service.js");
  if (await isListingHidden(product.id)) {
    throw new AppError("Product not found.", 404, "PRODUCT_NOT_FOUND");
  }
  const catalog = product.catalogProduct;
  if (catalog && !isPublicStorefrontCatalogProduct(catalog) && !offerEligible(product)) {
    throw new AppError("Product not found.", 404, "PRODUCT_NOT_FOUND");
  }

  const geo: BrowseGeo | undefined = input.areaId
    ? { areaId: input.areaId }
    : input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : undefined;
  const nearby = geo ? await merchantsForBrowse(geo) : [];
  const nearbyHit = nearby.find((row) => row.merchant.id === product.merchantId) ?? null;
  const geoOk = !geo || Boolean(nearbyHit);
  const merchantOpen = product.merchant.isActive && product.merchant.acceptsOrders;
  const category = catalog?.category ?? product.category ?? null;
  const alcoholOk = canPurchaseStorefrontCategory(category, parseAlcoholCommerceEnabled(process.env.ALCOHOL_COMMERCE_ENABLED));
  const eligible = offerEligible(product) && merchantOpen;
  const purchasable = Boolean(alcoholOk && eligible && geoOk);
  const name = product.name?.trim() || catalog?.name || "Product";
  const description = product.description?.trim() ? product.description : catalog?.description ?? null;
  const images = presentListingImages(product.images, product.imageUrl ?? catalog?.primaryImageUrl ?? null);
  const delivery = listingDeliveryFromRow(product);
  const imageUrl = images.find((image) => image.isPrimary)?.url ?? images[0]?.url ?? null;
  const { flavorOptionsEnabled, listFlavorOptions, presentFlavorOption } = await import("./flavor.service.js");
  const flavorRows =
    flavorOptionsEnabled() && catalog?.id ? await listFlavorOptions(catalog.id, true) : [];

  const nearbyIds = geo ? new Set(nearby.map((row) => row.merchant.id)) : null;
  const categoryName = category?.trim() || null;
  const orFilters = [
    ...(product.catalogProductId ? [{ catalogProductId: product.catalogProductId }] : []),
    ...(product.normalizedName ? [{ normalizedName: product.normalizedName }] : []),
    ...(categoryName ? [{ category: categoryName }, { catalogProduct: { category: categoryName } }] : [])
  ];
  const candidates = orFilters.length
    ? await prisma.product.findMany({
    where: {
      id: { not: product.id },
      archived: false,
      available: true,
      merchant: { isActive: true, acceptsOrders: true },
      ...(nearbyIds ? { merchantId: { in: [...nearbyIds] } } : {}),
      OR: orFilters
    },
    include: {
      merchant: { select: { id: true, name: true, isActive: true, acceptsOrders: true } },
      catalogProduct: { include: { flavorOptions: { where: { active: true }, select: { id: true } } } }
    },
    take: 80
  })
    : [];

  const { hiddenListingIds } = await import("../safety/safety.service.js");
  const hiddenListings = await hiddenListingIds();
  const visible = candidates.filter((row) => {
    if (hiddenListings.has(row.id)) return false;
    if (!offerEligible(row)) return false;
    const cat = row.catalogProduct;
    if (cat && !isPublicStorefrontCatalogProduct(cat)) return false;
    return true;
  });

  const currentRow: ListingRecommendRow = {
    id: product.id,
    catalogProductId: product.catalogProductId,
    normalizedName: product.normalizedName,
    category
  };
  const partitioned = partitionListingRecommendations(
    currentRow,
    visible.map((row) => ({
      ...row,
      category: row.catalogProduct?.category ?? row.category ?? null
    }))
  );

  const toCard = (row: (typeof visible)[number]) =>
    listingAcc({
      id: row.id,
      catalogProductId: row.catalogProductId,
      name: row.name?.trim() || row.catalogProduct?.name || "Product",
      brand: row.catalogProduct?.brand ?? null,
      sizeLabel: row.catalogProduct?.sizeLabel ?? row.unit ?? null,
      category: row.catalogProduct?.category ?? row.category ?? null,
      description: row.description?.trim() ? row.description : row.catalogProduct?.description ?? null,
      imageUrl: browserAccessibleMediaUrl(row.imageUrl ?? row.catalogProduct?.primaryImageUrl ?? null),
      priceCents: row.priceCents,
      currency: row.currency,
      merchantId: row.merchantId,
      merchantName: row.merchant.name,
      flavorCount: row.catalogProduct?.flavorOptions?.length ?? 0,
      deliveryEstimateLabel: listingDeliveryFromRow(row).label
    });

  const offer = purchasable
    ? {
        productId: product.id,
        merchantId: product.merchantId,
        merchantName: product.merchant.name,
        distanceKm: nearbyHit ? Math.round(nearbyHit.distanceKm * 10) / 10 : 0,
        priceCents: product.priceCents,
        currency: product.currency,
        available: product.available
      }
    : null;

  return {
    listingScoped: true as const,
    product: {
      catalogProductId: catalog?.id ?? null,
      productId: product.id,
      merchantId: product.merchantId,
      merchantName: product.merchant.name,
      name,
      brand: catalog?.brand ?? null,
      sizeLabel: catalog?.sizeLabel ?? product.unit ?? null,
      category,
      description,
      imageUrl,
      images,
      variations: presentListingVariations(product.variations),
      priceCents: product.priceCents,
      currency: product.currency,
      available: product.available && merchantOpen,
      quantityApprox: product.quantityApprox,
      deliveryEstimateLabel: delivery.label,
      fulfillmentType: delivery.fulfillmentType,
      flavors: flavorRows.map(presentFlavorOption)
    },
    offers: offer ? [offer] : [],
    purchasable,
    fromPriceCents: purchasable ? product.priceCents : null,
    similarProducts: partitioned.similar.slice(0, 8).map(toCard),
    relatedProducts: partitioned.related.slice(0, 8).map(toCard)
  };
}
