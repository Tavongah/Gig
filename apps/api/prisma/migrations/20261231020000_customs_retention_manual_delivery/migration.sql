-- Fail fast instead of queueing traffic behind a lock on a busy table.
SET lock_timeout = '10s';

-- Marketplace delivery arranged by DUTS operations. Existing rows keep their coordinates.
ALTER TABLE "CommerceOrder" ALTER COLUMN "deliveryLatitude" DROP NOT NULL,
ALTER COLUMN "deliveryLongitude" DROP NOT NULL;

ALTER TABLE "CommerceCheckout" ADD COLUMN "manualDelivery" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "manualDeliveryData" JSONB,
ALTER COLUMN "deliveryLatitude" DROP NOT NULL,
ALTER COLUMN "deliveryLongitude" DROP NOT NULL;

ALTER TABLE "CommerceCheckout" ADD CONSTRAINT "CommerceCheckout_coordinates_required" CHECK (
  ("deliveryLatitude" IS NOT NULL AND "deliveryLongitude" IS NOT NULL)
  OR ("manualDelivery" AND "deliveryLatitude" IS NULL AND "deliveryLongitude" IS NULL)
);
ALTER TABLE "CommerceOrder" ADD CONSTRAINT "CommerceOrder_coordinates_required" CHECK (
  ("deliveryLatitude" IS NOT NULL AND "deliveryLongitude" IS NOT NULL)
  OR ("checkoutId" IS NOT NULL AND "deliveryLatitude" IS NULL AND "deliveryLongitude" IS NULL)
);

-- Customs clearance and retention.
ALTER TABLE "BigieCustomsRequest" ADD COLUMN "deliveryRef" TEXT,
ADD COLUMN "clearedAt" TIMESTAMP(3),
ADD COLUMN "clearedById" TEXT,
ADD COLUMN "clearanceBasis" TEXT,
ADD COLUMN "clearanceNote" TEXT,
ADD COLUMN "detachedAt" TIMESTAMP(3),
ADD COLUMN "erasedParties" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "minimizedAt" TIMESTAMP(3),
ADD COLUMN "retainUntil" TIMESTAMP(3),
ALTER COLUMN "taskId" DROP NOT NULL;
UPDATE "BigieCustomsRequest" SET "deliveryRef" = "taskId";
ALTER TABLE "BigieCustomsRequest" ALTER COLUMN "deliveryRef" SET NOT NULL;
CREATE INDEX "BigieCustomsRequest_retainUntil_idx" ON "BigieCustomsRequest"("retainUntil");

ALTER TABLE "BigieCustomsDocument" ALTER COLUMN "taskId" DROP NOT NULL;

ALTER TABLE "BigieCustomsRequest" DROP CONSTRAINT "BigieCustomsRequest_taskId_fkey";
ALTER TABLE "BigieCustomsRequest" ADD CONSTRAINT "BigieCustomsRequest_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BigieCustomsDocument" DROP CONSTRAINT "BigieCustomsDocument_taskId_fkey";
ALTER TABLE "BigieCustomsDocument" ADD CONSTRAINT "BigieCustomsDocument_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BigieCustomsDocument" DROP CONSTRAINT "BigieCustomsDocument_requestId_fkey";
ALTER TABLE "BigieCustomsDocument" ADD CONSTRAINT "BigieCustomsDocument_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BigieCustomsRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BigieCustomsEvent" DROP CONSTRAINT "BigieCustomsEvent_requestId_fkey";
ALTER TABLE "BigieCustomsEvent" ADD CONSTRAINT "BigieCustomsEvent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BigieCustomsRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BigieCustomsSettlement" DROP CONSTRAINT "BigieCustomsSettlement_requestId_fkey";
ALTER TABLE "BigieCustomsSettlement" ADD CONSTRAINT "BigieCustomsSettlement_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BigieCustomsRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BigieCustomsRequest" ADD CONSTRAINT "BigieCustomsRequest_cleared_not_held" CHECK (
  "clearedAt" IS NULL OR ("blocksDelivery" = false AND "clearedById" IS NOT NULL AND "clearanceBasis" IS NOT NULL)
);

-- A hold ends only with a clearance confirmation. Deleting the delivery marks the record for retention.
CREATE FUNCTION "bigie_customs_request_guard"() RETURNS trigger AS $$
BEGIN
  IF OLD."blocksDelivery" AND NOT NEW."blocksDelivery" AND NEW."clearedAt" IS NULL THEN
    RAISE EXCEPTION 'CUSTOMS_CLEARANCE_REQUIRED: confirm customs clearance before removing the hold' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."taskId" IS NOT NULL AND NEW."taskId" IS NULL THEN
    NEW."detachedAt" := COALESCE(NEW."detachedAt", (now() AT TIME ZONE 'UTC'));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "bigie_customs_request_guard" BEFORE UPDATE ON "BigieCustomsRequest"
FOR EACH ROW EXECUTE FUNCTION "bigie_customs_request_guard"();

-- Enforced in the database so an API rollback cannot complete a held delivery.
CREATE FUNCTION "bigie_task_customs_hold_guard"() RETURNS trigger AS $$
BEGIN
  IF (
    (NEW."status" IS DISTINCT FROM OLD."status" AND NEW."status" IN ('AWAITING_CUSTOMER_CONFIRMATION', 'COMPLETED'))
    OR (OLD."deliveryConfirmedAt" IS NULL AND NEW."deliveryConfirmedAt" IS NOT NULL)
  ) AND EXISTS (SELECT 1 FROM "BigieCustomsRequest" r WHERE r."taskId" = NEW."id" AND r."blocksDelivery") THEN
    RAISE EXCEPTION 'CUSTOMS_HOLD: this delivery is on hold until customs clearance is confirmed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "bigie_task_customs_hold_guard" BEFORE UPDATE OF "status", "deliveryConfirmedAt" ON "BigieTask"
FOR EACH ROW EXECUTE FUNCTION "bigie_task_customs_hold_guard"();

RESET lock_timeout;
