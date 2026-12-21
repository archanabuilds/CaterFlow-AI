-- Phase 13: Customer Menu Customization & Live Pricing Engine
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "packageId" UUID,
  ADD COLUMN IF NOT EXISTS "packageName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "pricingSnapshot" JSONB;

ALTER TABLE "menu_items"
  ADD COLUMN IF NOT EXISTS "packagePriceOverrides" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "catering_packages"
  ADD COLUMN IF NOT EXISTS "minSelectableItems" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxSelectableItems" INTEGER,
  ADD COLUMN IF NOT EXISTS "categoryRules" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "catering_package_items"
  ADD COLUMN IF NOT EXISTS "isMandatory" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "removalCreditPerPlate" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "replaceableGroup" TEXT NOT NULL DEFAULT '';
