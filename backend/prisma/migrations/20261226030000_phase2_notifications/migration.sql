CREATE TYPE "NotificationType" AS ENUM (
  'REGISTRATION_CONFIRMED', 'REGISTRATION_CANCELLED', 'REGISTRATION_STATUS_UPDATED',
  'TEAM_INVITATION_NEW', 'TEAM_INVITATION_ACCEPTED', 'TEAM_INVITATION_REJECTED',
  'TEAM_INVITATION_EXPIRED', 'MATCH_SCHEDULED', 'MATCH_RESCHEDULED', 'MATCH_POSTPONED',
  'MATCH_CANCELLED', 'MATCH_COMPLETED', 'MATCH_RESULT_UPDATED', 'WINNER_ANNOUNCED',
  'TOURNAMENT_COMPLETED', 'TOURNAMENT_CANCELLED', 'TOURNAMENT_UPDATED'
);

ALTER TABLE "registrations" ADD COLUMN "idempotency_key" TEXT;
CREATE UNIQUE INDEX "registrations_idempotency_key_key" ON "registrations"("idempotency_key");

CREATE UNIQUE INDEX "registrations_unique_active_individual_idx"
ON "registrations"("tournament_id", "player_id")
WHERE "registration_type" = 'INDIVIDUAL' AND "status" IN ('CONFIRMED', 'PENDING', 'WAITLISTED');

CREATE UNIQUE INDEX "registrations_unique_active_team_idx"
ON "registrations"("tournament_id", "team_id")
WHERE "registration_type" = 'TEAM' AND "status" IN ('CONFIRMED', 'PENDING', 'WAITLISTED');

CREATE TABLE "notifications" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "type" "NotificationType" NOT NULL,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "related_entity_id" TEXT,
  "dedupe_key" TEXT,
  "is_read" BOOLEAN NOT NULL DEFAULT false,
  "read_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");
CREATE INDEX "notifications_user_id_is_read_idx" ON "notifications"("user_id", "is_read");
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
