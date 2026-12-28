-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- AlterTable: tournaments team size limits
ALTER TABLE "tournaments"
  ADD COLUMN "min_team_size" INTEGER,
  ADD COLUMN "max_team_size" INTEGER,
  ADD CONSTRAINT "tournaments_min_team_size_check" CHECK ("min_team_size" IS NULL OR "min_team_size" >= 1),
  ADD CONSTRAINT "tournaments_max_team_size_check" CHECK ("max_team_size" IS NULL OR "max_team_size" >= 1),
  ADD CONSTRAINT "tournaments_team_size_range_check" CHECK ("min_team_size" IS NULL OR "max_team_size" IS NULL OR "min_team_size" <= "max_team_size");

-- AlterTable: teams configured max size
ALTER TABLE "teams"
  ADD COLUMN "max_size" INTEGER NOT NULL DEFAULT 15,
  ADD CONSTRAINT "teams_max_size_check" CHECK ("max_size" >= 2 AND "max_size" <= 100);

-- CreateTable: team_invitations
CREATE TABLE "team_invitations" (
    "id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "invited_by_id" TEXT NOT NULL,
    "invited_player_id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "responded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "team_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "team_invitations_token_key" ON "team_invitations"("token");

-- CreateIndex
CREATE INDEX "team_invitations_team_id_status_idx" ON "team_invitations"("team_id", "status");

-- CreateIndex
CREATE INDEX "team_invitations_invited_player_id_status_idx" ON "team_invitations"("invited_player_id", "status");

-- CreateIndex
CREATE INDEX "team_invitations_expires_at_idx" ON "team_invitations"("expires_at");

-- Partial unique index: prevent duplicate PENDING invitations for same team and player
CREATE UNIQUE INDEX "team_invitations_unique_pending_idx"
ON "team_invitations"("team_id", "invited_player_id")
WHERE "status" = 'PENDING';

-- AddForeignKey
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_player_id_fkey" FOREIGN KEY ("invited_player_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

