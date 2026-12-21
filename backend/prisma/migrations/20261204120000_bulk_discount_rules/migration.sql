-- Phase 14: Configurable Bulk Order Discounts & Historical Order Discount Snapshots
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "originalSubtotal" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "discountAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "appliedDiscountRuleId" UUID,
  ADD COLUMN IF NOT EXISTS "appliedDiscountSnapshot" JSONB;

CREATE TABLE IF NOT EXISTS "bulk_discount_rules" (
  "id" UUID NOT NULL,
  "businessId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "minGuests" INTEGER NOT NULL,
  "maxGuests" INTEGER,
  "discountType" TEXT NOT NULL DEFAULT 'percentage',
  "discountValue" DOUBLE PRECISION NOT NULL,
  "eligiblePackageTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "eligibleEventTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "startDate" TEXT,
  "endDate" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "priority" INTEGER NOT NULL DEFAULT 0,
  "createdBy" UUID,
  "updatedBy" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "bulk_discount_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bulk_discount_rules_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "bulk_discount_rules_businessId_isActive_minGuests_idx"
  ON "bulk_discount_rules"("businessId", "isActive", "minGuests");
