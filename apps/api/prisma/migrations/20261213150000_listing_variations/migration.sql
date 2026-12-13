-- Optional listing variations. Existing products and orders stay unchanged.
-- A quote that omits variationId still uses Product.priceCents.

CREATE TABLE "ProductVariation" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "color" TEXT,
    "size" TEXT,
    "priceCents" INTEGER,
    "quantity" INTEGER,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "imageUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductVariation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProductVariation_productId_sortOrder_idx" ON "ProductVariation"("productId", "sortOrder");

ALTER TABLE "ProductVariation" ADD CONSTRAINT "ProductVariation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CommerceOrderItem" ADD COLUMN "variationId" TEXT;
ALTER TABLE "CommerceOrderItem" ADD COLUMN "variationLabelSnapshot" TEXT;

ALTER TABLE "CommerceOrderItem" ADD CONSTRAINT "CommerceOrderItem_variationId_fkey" FOREIGN KEY ("variationId") REFERENCES "ProductVariation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
