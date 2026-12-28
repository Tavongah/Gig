-- Correct tombstones that were marked SUSPENDED solely because the owner deleted the account.
-- Live suspensions are left unchanged. Deleted personal information is not restored.
UPDATE "User"
SET "accountStatus" = 'DELETED'
WHERE "accountStatus" = 'SUSPENDED'
  AND "email" = ('deleted+' || "id" || '@deleted.local')
  AND "fullName" = 'Deleted User'
  AND "passwordHash" IS NULL;

CREATE TABLE "AccountRestriction" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "valueHash" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sourceUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountRestriction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AccountRestriction_kind_valueHash_key" ON "AccountRestriction"("kind", "valueHash");
CREATE INDEX "AccountRestriction_sourceUserId_idx" ON "AccountRestriction"("sourceUserId");
