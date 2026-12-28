ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "is_suspended" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "suspended_at" TIMESTAMP(3);

ALTER TABLE "notifications"
  ADD COLUMN IF NOT EXISTS "delivery_status" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "delivery_attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "delivery_error" TEXT;

CREATE INDEX IF NOT EXISTS "notifications_delivery_status_idx" ON "notifications"("delivery_status");
