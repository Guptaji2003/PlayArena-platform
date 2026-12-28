-- Sync fixtures.format from TournamentFormat enum to TEXT so all supported formats persist cleanly
ALTER TABLE "fixtures"
  ALTER COLUMN "format" TYPE TEXT USING "format"::TEXT;

DROP TYPE IF EXISTS "TournamentFormat";

-- Ensure loser_next_match_slot uses the same 'A'/'B' slot check if desired
ALTER TABLE "matches"
  DROP CONSTRAINT IF EXISTS "matches_loser_next_match_slot_check";

ALTER TABLE "matches"
  ADD CONSTRAINT "matches_loser_next_match_slot_check"
  CHECK ("loser_next_match_slot" IS NULL OR "loser_next_match_slot" IN ('A', 'B'));

