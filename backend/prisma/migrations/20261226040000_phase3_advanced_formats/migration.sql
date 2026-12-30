ALTER TABLE "tournaments"
  ADD COLUMN "group_count" INTEGER,
  ADD COLUMN "qualifiers_per_group" INTEGER;

ALTER TABLE "fixtures"
  ADD COLUMN "group_count" INTEGER,
  ADD COLUMN "qualifiers_per_group" INTEGER;

ALTER TABLE "rounds"
  ADD COLUMN IF NOT EXISTS "bracket_type" TEXT NOT NULL DEFAULT 'MAIN',
  ADD COLUMN IF NOT EXISTS "group_name" TEXT;

ALTER TABLE "matches"
  ADD COLUMN IF NOT EXISTS "bracket_type" TEXT NOT NULL DEFAULT 'MAIN',
  ADD COLUMN IF NOT EXISTS "group_name" TEXT,
  ADD COLUMN IF NOT EXISTS "participant_losses" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "loser_next_match_id" TEXT,
  ADD COLUMN IF NOT EXISTS "loser_next_match_slot" TEXT,
  ADD COLUMN IF NOT EXISTS "participant_a_name" TEXT,
  ADD COLUMN IF NOT EXISTS "participant_b_name" TEXT,
  ADD COLUMN IF NOT EXISTS "winner_registration_id" TEXT;

CREATE INDEX IF NOT EXISTS "rounds_fixture_id_bracket_type_idx" ON "rounds"("fixture_id", "bracket_type");
CREATE INDEX "matches_fixture_id_bracket_type_idx" ON "matches"("fixture_id", "bracket_type");
CREATE INDEX "matches_group_name_idx" ON "matches"("group_name");

ALTER TABLE "matches" ADD CONSTRAINT "matches_loser_next_match_id_fkey"
  FOREIGN KEY ("loser_next_match_id") REFERENCES "matches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
