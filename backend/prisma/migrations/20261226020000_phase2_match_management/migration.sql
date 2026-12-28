ALTER TYPE "MatchStatus" ADD VALUE IF NOT EXISTS 'LIVE';
ALTER TYPE "MatchStatus" ADD VALUE IF NOT EXISTS 'POSTPONED';

ALTER TABLE "matches"
  ADD COLUMN "participant_a_score" INTEGER,
  ADD COLUMN "participant_b_score" INTEGER,
  ADD COLUMN "is_draw" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "result_recorded_at" TIMESTAMP(3);

ALTER TABLE "tournaments"
  ADD COLUMN "leaderboard_win_points" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "leaderboard_draw_points" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "leaderboard_loss_points" INTEGER NOT NULL DEFAULT 0;
