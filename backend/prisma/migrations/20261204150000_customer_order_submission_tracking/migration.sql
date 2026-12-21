-- Phase 15: Customer Portal Order Submission, Idempotency & Secure Tracking
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "email" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "orderSource" TEXT NOT NULL DEFAULT 'ADMIN',
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT,
  ADD COLUMN IF NOT EXISTS "trackingToken" TEXT,
  ADD COLUMN IF NOT EXISTS "trackingTokenExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "enquiryStatus" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "customerUpdates" JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS "orders_businessId_idempotencyKey_key"
  ON "orders"("businessId", "idempotencyKey");

CREATE INDEX IF NOT EXISTS "orders_trackingToken_idx"
  ON "orders"("trackingToken");
