/**
 * Optional color/size options on a merchant listing.
 * Omitting variationId keeps the listing price so older apps and WhatsApp orders still work.
 * Sending variationId checks that option and uses its price when one is set.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { browserAccessibleMediaUrl } from "../../lib/catalog-media.js";

type VariationDb = Prisma.TransactionClient | PrismaClient;

export type ListingVariationInput = {
  color?: string | null;
  size?: string | null;
  priceCents?: number | null;
  quantity?: number | null;
  available?: boolean;
  imageUrl?: string | null;
  sortOrder?: number;
};

export type ListingVariationView = {
  id: string;
  color: string | null;
  size: string | null;
  label: string;
  priceCents: number | null;
  quantity: number | null;
  available: boolean;
  imageUrl: string | null;
  sortOrder: number;
};

export function variationLabel(input: { color?: string | null; size?: string | null }): string | null {
  const parts = [input.color, input.size].map((part) => part?.trim()).filter(Boolean) as string[];
  return parts.length ? parts.join(" / ") : null;
}

export function presentListingVariations(
  rows: Array<{
    id: string;
    color: string | null;
    size: string | null;
    priceCents: number | null;
    quantity: number | null;
    available: boolean;
    imageUrl: string | null;
    sortOrder: number;
  }>
): ListingVariationView[] {
  return [...rows]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((row, index) => {
      const label = variationLabel(row) ?? "Option";
      const imageUrl = browserAccessibleMediaUrl(row.imageUrl) ?? row.imageUrl;
      const inStock = row.quantity == null || row.quantity > 0;
      return {
        id: row.id,
        color: row.color?.trim() || null,
        size: row.size?.trim() || null,
        label,
        priceCents: row.priceCents,
        quantity: row.quantity,
        available: row.available && inStock,
        imageUrl,
        sortOrder: index
      };
    });
}

export async function replaceListingVariations(productId: string, rows: ListingVariationInput[]) {
  if (rows.length > 40) {
    throw new AppError("A product can have up to 40 options.", 400, "TOO_MANY_VARIATIONS");
  }
  const prepared = rows.map((row, index) => {
    const color = row.color?.trim() || null;
    const size = row.size?.trim() || null;
    if (!color && !size) {
      throw new AppError("Add a color or a size.", 400, "VARIATION_INCOMPLETE");
    }
    return {
      productId,
      color,
      size,
      priceCents: row.priceCents ?? null,
      quantity: row.quantity ?? null,
      available: row.available ?? true,
      imageUrl: row.imageUrl?.trim() || null,
      sortOrder: row.sortOrder ?? index
    };
  });
  await prisma.$transaction([
    prisma.productVariation.deleteMany({ where: { productId } }),
    ...(prepared.length ? [prisma.productVariation.createMany({ data: prepared })] : [])
  ]);
}

export async function priceListingLine(
  db: VariationDb,
  product: { id: string; priceCents: number },
  line: { variationId?: string | null; quantity: number }
): Promise<{ unitPriceCents: number; variationId: string | null; variationLabel: string | null }> {
  const variationId = line.variationId?.trim() || null;
  if (!variationId) {
    return { unitPriceCents: product.priceCents, variationId: null, variationLabel: null };
  }
  const row = await db.productVariation.findFirst({
    where: { id: variationId, productId: product.id }
  });
  const label = row ? variationLabel(row) : null;
  const inStock = row != null && (row.quantity == null || row.quantity >= line.quantity);
  if (!row || !row.available || !inStock || !label) {
    throw new AppError("That option is unavailable.", 409, "VARIATION_UNAVAILABLE");
  }
  return {
    unitPriceCents: row.priceCents ?? product.priceCents,
    variationId: row.id,
    variationLabel: label
  };
}
