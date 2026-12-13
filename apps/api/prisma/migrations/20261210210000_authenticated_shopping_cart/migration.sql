-- Checkpoint J1.2. Additive authenticated shopping cart.
-- Does not rewrite BigieOffer_one_confirmed_per_task, BigieSupportReview_one_open_per_task_reason,
-- or DeliveryRecovery_one_open_per_gig. Does not drop or alter GuestCommerceHandoff or CommerceCheckout.
-- Uniqueness for nullable variant/seller/merchant ids uses a non-null identityKey
-- (COALESCE sentinels applied in application code). PostgreSQL UNIQUE would not
-- collide NULLs, so (cartId, catalogProductId, variantId, ...) is not used.
-- No PII, payment credentials, wallets, commissions, or settlement columns.

CREATE TABLE "ShoppingCart" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "shopId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShoppingCart_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShoppingCart_userId_key" ON "ShoppingCart"("userId");

CREATE TABLE "ShoppingCartItem" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "catalogProductId" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "sellerId" TEXT,
    "merchantId" TEXT,
    "shopId" TEXT NOT NULL,
    "identityKey" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "name" TEXT,
    "imageUrl" TEXT,
    "sizeLabel" TEXT,
    "unitPriceCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShoppingCartItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShoppingCartItem_quantity_positive" CHECK ("quantity" > 0 AND "quantity" <= 99)
);

CREATE UNIQUE INDEX "ShoppingCartItem_cartId_identityKey_key" ON "ShoppingCartItem"("cartId", "identityKey");
CREATE INDEX "ShoppingCartItem_cartId_idx" ON "ShoppingCartItem"("cartId");

CREATE TABLE "CartClaimReceipt" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "guestCartId" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "appliedRevision" INTEGER NOT NULL,
    "applied" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CartClaimReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CartClaimReceipt_userId_guestCartId_key" ON "CartClaimReceipt"("userId", "guestCartId");
CREATE INDEX "CartClaimReceipt_cartId_idx" ON "CartClaimReceipt"("cartId");

CREATE TABLE "ShoppingCartOperation" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "operationId" TEXT NOT NULL,
    "appliedRevision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShoppingCartOperation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShoppingCartOperation_cartId_operationId_key" ON "ShoppingCartOperation"("cartId", "operationId");

ALTER TABLE "ShoppingCart"
  ADD CONSTRAINT "ShoppingCart_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ShoppingCartItem"
  ADD CONSTRAINT "ShoppingCartItem_cartId_fkey"
  FOREIGN KEY ("cartId") REFERENCES "ShoppingCart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CartClaimReceipt"
  ADD CONSTRAINT "CartClaimReceipt_cartId_fkey"
  FOREIGN KEY ("cartId") REFERENCES "ShoppingCart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ShoppingCartOperation"
  ADD CONSTRAINT "ShoppingCartOperation_cartId_fkey"
  FOREIGN KEY ("cartId") REFERENCES "ShoppingCart"("id") ON DELETE CASCADE ON UPDATE CASCADE;
