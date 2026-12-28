-- CreateEnum
CREATE TYPE "TournamentFormat" AS ENUM ('ROUND_ROBIN', 'SINGLE_ELIMINATION');

-- CreateEnum
CREATE TYPE "FixtureStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('SCHEDULED', 'BYE', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "fixtures" (
    "id" TEXT NOT NULL,
    "tournament_id" TEXT NOT NULL,
    "format" "TournamentFormat" NOT NULL,
    "status" "FixtureStatus" NOT NULL DEFAULT 'DRAFT',
    "total_rounds" INTEGER NOT NULL,
    "participant_count" INTEGER NOT NULL,
    "generated_by_id" TEXT NOT NULL,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fixtures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "fixtures_total_rounds_check" CHECK ("total_rounds" >= 1),
    CONSTRAINT "fixtures_participant_count_check" CHECK ("participant_count" >= 2)
);

-- CreateTable
CREATE TABLE "rounds" (
    "id" TEXT NOT NULL,
    "fixture_id" TEXT NOT NULL,
    "tournament_id" TEXT NOT NULL,
    "round_number" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rounds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rounds_round_number_check" CHECK ("round_number" >= 1)
);

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "fixture_id" TEXT NOT NULL,
    "round_id" TEXT NOT NULL,
    "tournament_id" TEXT NOT NULL,
    "round_number" INTEGER NOT NULL,
    "match_number" INTEGER NOT NULL,
    "participant_a_registration_id" TEXT,
    "participant_b_registration_id" TEXT,
    "winner_registration_id" TEXT,
    "is_bye" BOOLEAN NOT NULL DEFAULT false,
    "scheduled_date" TIMESTAMP(3),
    "start_time" TEXT,
    "scheduled_at" TIMESTAMP(3),
    "venue" TEXT,
    "status" "MatchStatus" NOT NULL DEFAULT 'SCHEDULED',
    "next_match_id" TEXT,
    "next_match_slot" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "matches_round_number_check" CHECK ("round_number" >= 1),
    CONSTRAINT "matches_match_number_check" CHECK ("match_number" >= 1),
    CONSTRAINT "matches_next_match_slot_check" CHECK ("next_match_slot" IS NULL OR "next_match_slot" IN ('A', 'B')),
    CONSTRAINT "matches_distinct_participants_check" CHECK (
        "participant_a_registration_id" IS NULL
        OR "participant_b_registration_id" IS NULL
        OR "participant_a_registration_id" <> "participant_b_registration_id"
    ),
    CONSTRAINT "matches_bye_integrity_check" CHECK (
        ("is_bye" = false)
        OR ("is_bye" = true AND "status" = 'BYE' AND "participant_b_registration_id" IS NULL AND "scheduled_at" IS NULL AND "venue" IS NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "fixtures_tournament_id_key" ON "fixtures"("tournament_id");

-- CreateIndex
CREATE INDEX "fixtures_status_idx" ON "fixtures"("status");

-- CreateIndex
CREATE INDEX "rounds_tournament_id_round_number_idx" ON "rounds"("tournament_id", "round_number");

-- CreateIndex
CREATE UNIQUE INDEX "rounds_fixture_id_round_number_key" ON "rounds"("fixture_id", "round_number");

-- CreateIndex
CREATE INDEX "matches_tournament_id_round_number_idx" ON "matches"("tournament_id", "round_number");

-- CreateIndex
CREATE INDEX "matches_scheduled_at_idx" ON "matches"("scheduled_at");

-- CreateIndex
CREATE INDEX "matches_venue_scheduled_at_idx" ON "matches"("venue", "scheduled_at");

-- CreateIndex
CREATE INDEX "matches_participant_a_registration_id_idx" ON "matches"("participant_a_registration_id");

-- CreateIndex
CREATE INDEX "matches_participant_b_registration_id_idx" ON "matches"("participant_b_registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "matches_fixture_id_round_number_match_number_key" ON "matches"("fixture_id", "round_number", "match_number");

-- AddForeignKey
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixtures" ADD CONSTRAINT "fixtures_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rounds" ADD CONSTRAINT "rounds_fixture_id_fkey" FOREIGN KEY ("fixture_id") REFERENCES "fixtures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rounds" ADD CONSTRAINT "rounds_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_fixture_id_fkey" FOREIGN KEY ("fixture_id") REFERENCES "fixtures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_participant_a_registration_id_fkey" FOREIGN KEY ("participant_a_registration_id") REFERENCES "registrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_participant_b_registration_id_fkey" FOREIGN KEY ("participant_b_registration_id") REFERENCES "registrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_winner_registration_id_fkey" FOREIGN KEY ("winner_registration_id") REFERENCES "registrations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "matches" ADD CONSTRAINT "matches_next_match_id_fkey" FOREIGN KEY ("next_match_id") REFERENCES "matches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
