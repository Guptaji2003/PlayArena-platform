CREATE UNIQUE INDEX IF NOT EXISTS "registrations_unique_active_individual_idx"
ON "registrations"("tournament_id", "player_id")
WHERE "registration_type" = 'INDIVIDUAL' AND "status" IN ('CONFIRMED', 'PENDING', 'WAITLISTED');

CREATE UNIQUE INDEX IF NOT EXISTS "registrations_unique_active_team_idx"
ON "registrations"("tournament_id", "team_id")
WHERE "registration_type" = 'TEAM' AND "status" IN ('CONFIRMED', 'PENDING', 'WAITLISTED');
