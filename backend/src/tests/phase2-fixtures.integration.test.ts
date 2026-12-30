import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://postgres:test@localhost:5432/playarena_test';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-jwt-secret-key-at-least-32-characters';

import {
  generateKnockoutRounds,
  generateRoundRobinRounds,
  FixtureParticipant,
  generateDoubleEliminationRounds,
  generateGroupStageRounds,
} from '../services/fixture-generator';
import { intervalsOverlap } from '../services/fixture.service';

function participants(count: number): FixtureParticipant[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `participant-${index + 1}`,
    name: `Participant ${index + 1}`,
  }));
}

function nonByePairings(rounds: ReturnType<typeof generateRoundRobinRounds>) {
  const pairings = new Set<string>();
  for (const round of rounds) {
    for (const match of round.matches) {
      if (match.isBye) continue;
      pairings.add([match.participantAId!, match.participantBId!].sort().join(':'));
    }
  }
  return pairings;
}

test('round robin 4 participants produces 3 rounds and 6 unique pairings', () => {
  const rounds = generateRoundRobinRounds(participants(4));
  assert.equal(rounds.length, 3);
  assert.equal(nonByePairings(rounds).size, 6);
});

test('round robin 5 participants produces 5 rounds and 10 unique pairings', () => {
  const rounds = generateRoundRobinRounds(participants(5));
  assert.equal(rounds.length, 5);
  assert.equal(nonByePairings(rounds).size, 10);
  assert.ok(rounds.every((round) => round.matches.some((match) => match.isBye)));
});

test('knockout 4 participants produces 2 rounds and a final', () => {
  const rounds = generateKnockoutRounds(participants(4));
  assert.equal(rounds.length, 2);
  assert.equal(rounds.at(-1)?.name, 'Final');
  assert.equal(rounds.at(-1)?.matches.length, 1);
});

test('knockout 5 participants produces 3 rounds and three first-round BYEs', () => {
  const rounds = generateKnockoutRounds(participants(5));
  assert.equal(rounds.length, 3);
  assert.equal(rounds[0].matches.filter((match) => match.isBye).length, 3);
  assert.equal(rounds.at(-1)?.name, 'Final');
});

test('knockout 8 participants produces 3 rounds without BYEs', () => {
  const rounds = generateKnockoutRounds(participants(8));
  assert.equal(rounds.length, 3);
  assert.equal(rounds[0].matches.length, 4);
  assert.ok(rounds.every((round) => round.matches.every((match) => !match.isBye)));
});

test('double elimination 8 participants includes winners, losers and grand final', () => {
  const rounds = generateDoubleEliminationRounds(participants(8));
  assert.ok(rounds.some((round) => round.bracketType === 'WINNERS'));
  assert.ok(rounds.some((round) => round.bracketType === 'LOSERS'));
  assert.ok(rounds.some((round) => round.bracketType === 'GRAND_FINAL'));
});

test('group stage 8 participants creates groups and knockout placeholder rounds', () => {
  const rounds = generateGroupStageRounds(participants(8), 2, 2);
  assert.ok(rounds.some((round) => round.groupName === 'Group A'));
  assert.ok(rounds.some((round) => round.groupName === 'Group B'));
  assert.ok(rounds.some((round) => round.bracketType === 'WINNERS' && round.name === 'Semifinals'));
});

test('generation algorithms reject fewer than two participants', () => {
  assert.throws(() => generateRoundRobinRounds(participants(1)), /at least two/i);
  assert.throws(() => generateKnockoutRounds(participants(1)), /at least two/i);
});

test('group stage rejects singleton groups and qualifiers exceeding smallest group size', () => {
  assert.throws(() => generateGroupStageRounds(participants(5), 3, 1), /at least two/i);
  assert.throws(() => generateGroupStageRounds(participants(5), 2, 3), /smallest group size/i);
});

test('intervalsOverlap detects overlapping intervals while allowing adjacent slots', () => {
  const ten = Date.UTC(2027, 0, 1, 10, 0);
  const tenThirty = Date.UTC(2027, 0, 1, 10, 30);
  const eleven = Date.UTC(2027, 0, 1, 11, 0);
  const elevenThirty = Date.UTC(2027, 0, 1, 11, 30);
  const twelve = Date.UTC(2027, 0, 1, 12, 0);

  assert.equal(intervalsOverlap(ten, eleven, tenThirty, elevenThirty), true);
  assert.equal(intervalsOverlap(ten, eleven, eleven, twelve), false);
});
