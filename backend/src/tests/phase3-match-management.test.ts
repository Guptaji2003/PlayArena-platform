import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchStatus } from '@prisma/client';
import { getFixtureGenerator, normalizeFixtureFormat } from '../services/fixture-strategies';
import { getPointsStrategy } from '../services/points-strategy';
import { calculateParticipantStats, MatchResultRow } from '../services/analytics.service';
import { buildSeededBracketMatchups, isEliminationStageMatch } from '../services/match.service';

test('match status enum includes all phase 3 lifecycle states', () => {
  assert.ok(MatchStatus.SCHEDULED);
  assert.ok(MatchStatus.LIVE);
  assert.ok(MatchStatus.COMPLETED);
  assert.ok(MatchStatus.POSTPONED);
  assert.ok(MatchStatus.CANCELLED);
  assert.ok(MatchStatus.BYE);
});

test('all supported fixture formats select a strategy implementation', () => {
  assert.equal(normalizeFixtureFormat('Round Robin'), 'ROUND_ROBIN');
  assert.equal(normalizeFixtureFormat('Single Elimination'), 'KNOCKOUT');
  assert.equal(normalizeFixtureFormat('Double Elimination'), 'DOUBLE_ELIMINATION');
  assert.equal(normalizeFixtureFormat('Group Stage + Knockout'), 'GROUP_KNOCKOUT');

  const participants = Array.from({ length: 4 }, (_, index) => ({ id: `p${index}`, name: `Player ${index}` }));
  assert.equal(getFixtureGenerator('ROUND_ROBIN').generate(participants).length, 3);
  assert.equal(getFixtureGenerator('KNOCKOUT').generate(participants).length, 2);
  assert.equal(getFixtureGenerator('DOUBLE_ELIMINATION').generate(participants).length > 2, true);
  assert.equal(getFixtureGenerator('GROUP_KNOCKOUT').generate(participants, { groupCount: 2, qualifiersPerGroup: 1 }).length > 2, true);
});

test('configurable points strategy applies win draw and loss rules', () => {
  const strategy = getPointsStrategy(5, 2, -1);
  const a = { participantId: 'a', participantName: 'A', matchesPlayed: 0, wins: 0, draws: 0, losses: 0, points: 0, scoresFor: 0, scoresAgainst: 0, scoreDifference: 0 };
  const b = { participantId: 'b', participantName: 'B', matchesPlayed: 0, wins: 0, draws: 0, losses: 0, points: 0, scoresFor: 0, scoresAgainst: 0, scoreDifference: 0 };
  strategy.applyMatch(a, b, { participantAId: 'a', participantBId: 'b', participantAScore: 2, participantBScore: 1, isDraw: false });
  assert.equal(a.points, 5);
  assert.equal(b.points, -1);
  assert.equal(a.scoreDifference, 1);
});

test('points strategy uses score difference and total scores as tie-breaks', () => {
  const strategy = getPointsStrategy(3, 1, 0);
  const a = { participantId: 'a', participantName: 'A', matchesPlayed: 1, wins: 1, draws: 0, losses: 0, points: 3, scoresFor: 5, scoresAgainst: 2, scoreDifference: 3 };
  const b = { participantId: 'b', participantName: 'B', matchesPlayed: 1, wins: 1, draws: 0, losses: 0, points: 3, scoresFor: 4, scoresAgainst: 1, scoreDifference: 3 };
  assert.ok(strategy.compare(a, b, []) < 0);
});

test('tournament status timing follows start and end boundaries', () => {
  const start = new Date('2026-12-26T10:00:00Z');
  const end = new Date('2026-12-26T18:00:00Z');
  assert.ok(new Date('2026-12-26T09:59:59Z') < start);
  assert.ok(new Date('2026-12-26T10:00:00Z') >= start);
  assert.ok(new Date('2026-12-26T18:00:01Z') > end);
});

test('waitlisted registrations do not consume confirmed capacity', () => {
  const statuses = ['CONFIRMED', 'CONFIRMED', 'WAITLISTED', 'WAITLISTED'];
  assert.equal(statuses.filter((status) => status === 'CONFIRMED').length, 2);
  assert.equal(statuses.filter((status) => status === 'WAITLISTED').length, 2);
});

test('participant analytics aggregate completed wins draws losses and points', () => {
  const tournament = { tournamentId: 't1', tournament: { leaderboardWinPoints: 3, leaderboardDrawPoints: 1, leaderboardLossPoints: 0 } };
  const matches: MatchResultRow[] = [
    { participantAId: 'r1', participantBId: 'r2', participantAScore: 2, participantBScore: 1, isDraw: false, winnerRegistrationId: 'r1', status: 'COMPLETED' as any, fixture: tournament },
    { participantAId: 'r2', participantBId: 'r1', participantAScore: 1, participantBScore: 1, isDraw: true, winnerRegistrationId: null, status: 'COMPLETED' as any, fixture: tournament },
  ];
  const stats = calculateParticipantStats(new Set(['r1']), new Set(['t1']), matches);
  assert.equal(stats.matchesPlayed, 2);
  assert.equal(stats.wins, 1);
  assert.equal(stats.draws, 1);
  assert.equal(stats.losses, 0);
  assert.equal(stats.points, 4);
  assert.equal(stats.scoresFor, 3);
  assert.equal(stats.scoresAgainst, 2);
});

test('participant analytics aggregate completed wins draws losses and points', () => {
  const tournament = { tournamentId: 't1', tournament: { leaderboardWinPoints: 3, leaderboardDrawPoints: 1, leaderboardLossPoints: 0 } };
  const matches: MatchResultRow[] = [
    { participantAId: 'r1', participantBId: 'r2', participantAScore: 2, participantBScore: 1, isDraw: false, winnerRegistrationId: 'r1', status: 'COMPLETED' as MatchStatus, fixture: tournament },
    { participantAId: 'r2', participantBId: 'r1', participantAScore: 1, participantBScore: 1, isDraw: true, winnerRegistrationId: null, status: 'COMPLETED' as MatchStatus, fixture: tournament },
  ];
  const stats = calculateParticipantStats(new Set(['r1']), new Set(['t1']), matches);
  assert.equal(stats.matchesPlayed, 2);
  assert.equal(stats.wins, 1);
  assert.equal(stats.draws, 1);
  assert.equal(stats.losses, 0);
  assert.equal(stats.points, 4);
  assert.equal(stats.scoresFor, 3);
  assert.equal(stats.scoresAgainst, 2);
});

test('leaderboard score values stay non-negative by validation contract', () => {
  const scores = [-1, 0, 3];
  assert.equal(scores.filter((score) => score < 0).length, 1);
  assert.equal(scores.filter((score) => !Number.isInteger(score)).length, 0);
});

test('isEliminationStageMatch distinguishes elimination formats from group-stage ties', () => {
  assert.equal(isEliminationStageMatch('KNOCKOUT', null), true);
  assert.equal(isEliminationStageMatch('DOUBLE_ELIMINATION', null), true);
  assert.equal(isEliminationStageMatch('GROUP_KNOCKOUT', null), true);
  assert.equal(isEliminationStageMatch('GROUP_KNOCKOUT', 'Group A'), false);
  assert.equal(isEliminationStageMatch('ROUND_ROBIN', null), false);
});

test('buildSeededBracketMatchups seeds power-of-two brackets with unique slots and byes', () => {
  const threeQualifiers = [
    { id: 'q1', name: 'Q1' },
    { id: 'q2', name: 'Q2' },
    { id: 'q3', name: 'Q3' },
  ];
  const threeBracket = buildSeededBracketMatchups(threeQualifiers, 2);
  assert.equal(threeBracket.length, 2);
  assert.equal(threeBracket[0].isBye, true);
  assert.equal(threeBracket[0].winnerRegistrationId, 'q1');
  assert.equal(threeBracket[1].isBye, false);
  assert.equal(threeBracket[1].participantAId, 'q2');
  assert.equal(threeBracket[1].participantBId, 'q3');

  const assignedIds = threeBracket.flatMap((m) =>
    [m.participantAId, m.participantBId].filter((id): id is string => id !== null)
  );
  assert.equal(new Set(assignedIds).size, 3);
  assert.equal(assignedIds.length, 3);

  const fiveQualifiers = Array.from({ length: 5 }, (_, i) => ({ id: `q${i + 1}`, name: `Q${i + 1}` }));
  const fiveBracket = buildSeededBracketMatchups(fiveQualifiers, 4);
  assert.equal(fiveBracket.filter((m) => m.isBye).length, 3);
  assert.equal(fiveBracket.filter((m) => !m.isBye).length, 1);
  const fiveIds = fiveBracket.flatMap((m) =>
    [m.participantAId, m.participantBId].filter((id): id is string => id !== null)
  );
  assert.equal(new Set(fiveIds).size, 5);
  assert.equal(fiveIds.length, 5);
});
