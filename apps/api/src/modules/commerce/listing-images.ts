/**
 * Seller photo gallery for one merchant listing.
 * Product.imageUrl stays in sync with the primary photo so older clients keep working.
 * Listings with no ProductImage rows keep showing Product.imageUrl.
 */
import { LISTING_IMAGE_LIMIT } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { browserAccessibleMediaUrl } from "../../lib/catalog-media.js";

export type ListingImageInput = {
  url: string;
  sortOrder?: number;
  isPrimary?: boolean;
};

export type ListingImageView = {
  url: string;
  sortOrder: number;
  isPrimary: boolean;
};

export function presentListingImages(
  rows: Array<{ url: string; sortOrder: number; isPrimary: boolean }>,
  imageUrl: string | null | undefined
): ListingImageView[] {
  const ordered = [...rows]
    .filter((row) => row.url?.trim())
    .sort((a, b) => a.sortOrder - b.sortOrder || Number(b.isPrimary) - Number(a.isPrimary))
    .slice(0, LISTING_IMAGE_LIMIT)
    .map((row, index) => ({
      url: browserAccessibleMediaUrl(row.url) ?? row.url,
      sortOrder: index,
      isPrimary: row.isPrimary
    }));
  if (ordered.length) {
    if (!ordered.some((row) => row.isPrimary)) ordered[0]!.isPrimary = true;
    let primarySeen = false;
    for (const row of ordered) {
      if (!row.isPrimary) continue;
      if (primarySeen) row.isPrimary = false;
      else primarySeen = true;
    }
    return ordered;
  }
  const fallback = browserAccessibleMediaUrl(imageUrl);
  return fallback ? [{ url: fallback, sortOrder: 0, isPrimary: true }] : [];
}

export async function replaceListingImages(productId: string, images: ListingImageInput[]) {
  if (images.length > LISTING_IMAGE_LIMIT) {
    throw new AppError(`A product can have up to ${LISTING_IMAGE_LIMIT} photos.`, 400, "TOO_MANY_IMAGES");
  }
  const ordered = images.map((image, index) => ({
    url: image.url.trim(),
    sortOrder: image.sortOrder ?? index,
    isPrimary: Boolean(image.isPrimary)
  }));
  ordered.sort((a, b) => a.sortOrder - b.sortOrder);
  if (ordered.length && !ordered.some((row) => row.isPrimary)) ordered[0]!.isPrimary = true;
  let primarySeen = false;
  for (const row of ordered) {
    if (!row.isPrimary) continue;
    if (primarySeen) row.isPrimary = false;
    else primarySeen = true;
  }
  const primary = ordered.find((row) => row.isPrimary)?.url ?? null;
  await prisma.$transaction([
    prisma.productImage.deleteMany({ where: { productId } }),
    ...ordered.map((row) =>
      prisma.productImage.create({
        data: {
          productId,
          url: row.url,
          sortOrder: row.sortOrder,
          isPrimary: row.isPrimary
        }
      })
    ),
    prisma.product.update({
      where: { id: productId },
      data: { imageUrl: primary }
    })
  ]);
}
