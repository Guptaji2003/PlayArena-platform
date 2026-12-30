export interface FixtureParticipant {
  id: string;
  name: string;
}

export interface GeneratedMatch {
  participantAId: string | null;
  participantBId: string | null;
  participantAName: string | null;
  participantBName: string | null;
  isBye: boolean;
}

export interface GeneratedRound {
  roundNumber: number;
  name: string;
  bracketType?: 'WINNERS' | 'LOSERS' | 'GRAND_FINAL' | 'MAIN';
  groupName?: string;
  matches: GeneratedMatch[];
}

export function generateRoundRobinRounds(participants: FixtureParticipant[]): GeneratedRound[] {
  if (participants.length < 2) {
    throw new Error('Round robin requires at least two participants.');
  }

  const rotation = [...participants];
  if (rotation.length % 2 !== 0) {
    rotation.push({ id: '__BYE__', name: 'BYE' });
  }

  const rounds: GeneratedRound[] = [];
  const totalRounds = rotation.length - 1;

  for (let roundIndex = 0; roundIndex < totalRounds; roundIndex += 1) {
    const matches: GeneratedMatch[] = [];

    for (let matchIndex = 0; matchIndex < rotation.length / 2; matchIndex += 1) {
      const a = rotation[matchIndex];
      const b = rotation[rotation.length - 1 - matchIndex];
      const isBye = a.id === '__BYE__' || b.id === '__BYE__';
      const participantA = a.id === '__BYE__' ? null : a;
      const participantB = b.id === '__BYE__' ? null : b;

      matches.push({
        participantAId: participantA?.id ?? null,
        participantBId: participantB?.id ?? null,
        participantAName: participantA?.name ?? null,
        participantBName: participantB?.name ?? null,
        isBye,
      });
    }

    rounds.push({ roundNumber: roundIndex + 1, name: `Round ${roundIndex + 1}`, matches });

    const fixed = rotation[0];
    const rest = rotation.slice(1);
    rotation.splice(0, rotation.length, fixed, rest.pop()!, ...rest);
  }

  const pairings = new Set<string>();
  for (const round of rounds) {
    for (const match of round.matches) {
      if (match.isBye) continue;
      const ids = [match.participantAId!, match.participantBId!].sort();
      const key = ids.join(':');
      if (pairings.has(key)) {
        throw new Error('Duplicate pairing detected in round robin generation.');
      }
      pairings.add(key);
    }
  }

  if (pairings.size !== (participants.length * (participants.length - 1)) / 2) {
    throw new Error('Round robin generation did not produce every unique pairing.');
  }

  return rounds;
}

export function generateKnockoutRounds(participants: FixtureParticipant[]): GeneratedRound[] {
  if (participants.length < 2) {
    throw new Error('Knockout tournament requires at least two participants.');
  }

  let bracketSize = 2;
  while (bracketSize < participants.length) {
    bracketSize *= 2;
  }

  const slots: Array<FixtureParticipant | null> = [
    ...participants,
    ...Array.from({ length: bracketSize - participants.length }, () => null),
  ];
  const roundCount = Math.log2(bracketSize);
  const rounds: GeneratedRound[] = [];

  for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
    const matchCount = bracketSize / Math.pow(2, roundIndex + 1);
    const matches: GeneratedMatch[] = [];

    if (roundIndex === 0) {
      const realMatchCount = participants.length - (bracketSize - participants.length);
      const pairedParticipants = participants.slice(0, realMatchCount);
      const byeParticipants = participants.slice(realMatchCount);

      for (let matchIndex = 0; matchIndex < matchCount; matchIndex += 1) {
        let a: FixtureParticipant | null = null;
        let b: FixtureParticipant | null = null;

        if (matchIndex < realMatchCount / 2) {
          a = pairedParticipants[matchIndex * 2] ?? null;
          b = pairedParticipants[matchIndex * 2 + 1] ?? null;
        } else {
          a = byeParticipants[matchIndex - realMatchCount / 2] ?? null;
        }

        const isBye = a !== null || b !== null ? a === null || b === null : false;
        matches.push({
          participantAId: a?.id ?? null,
          participantBId: b?.id ?? null,
          participantAName: a?.name ?? null,
          participantBName: b?.name ?? null,
          isBye,
        });
      }
    } else {
      for (let matchIndex = 0; matchIndex < matchCount; matchIndex += 1) {
        matches.push({
          participantAId: null,
          participantBId: null,
          participantAName: null,
          participantBName: null,
          isBye: false,
        });
      }
    }

    let name: string;
    if (matchCount === 1) {
      name = 'Final';
    } else if (matchCount === 2) {
      name = 'Semifinals';
    } else if (matchCount === 4) {
      name = 'Quarterfinals';
    } else {
      name = `Round of ${bracketSize / Math.pow(2, roundIndex)}`;
    }

    rounds.push({ roundNumber: roundIndex + 1, name, matches });
  }

  return rounds;
}

export function generateDoubleEliminationRounds(participants: FixtureParticipant[]): GeneratedRound[] {
  if (participants.length < 2) throw new Error('Double elimination requires at least two participants.');
  const winners = generateKnockoutRounds(participants).map((round) => ({ ...round, bracketType: 'WINNERS' as const }));
  let bracketSize = 2;
  while (bracketSize < participants.length) bracketSize *= 2;
  const k = Math.log2(bracketSize);
  const losers: GeneratedRound[] = [];

  if (k === 1) {
    losers.push({
      roundNumber: winners.length + 1,
      name: 'Losers Bracket Round 1',
      bracketType: 'LOSERS',
      matches: [{ participantAId: null, participantBId: null, participantAName: null, participantBName: null, isBye: false }],
    });
  } else {
    const loserRoundCount = 2 * (k - 1);
    for (let index = 0; index < loserRoundCount; index += 1) {
      const stage = Math.floor(index / 2);
      const matchCount = Math.max(1, bracketSize / Math.pow(2, stage + 2));
      losers.push({
        roundNumber: winners.length + index + 1,
        name: `Losers Bracket Round ${index + 1}`,
        bracketType: 'LOSERS',
        matches: Array.from({ length: matchCount }, () => ({
          participantAId: null,
          participantBId: null,
          participantAName: null,
          participantBName: null,
          isBye: false,
        })),
      });
    }
  }

  const grandFinalRoundNumber = winners.length + losers.length + 1;
  return [...winners, ...losers, {
    roundNumber: grandFinalRoundNumber,
    name: 'Grand Final',
    bracketType: 'GRAND_FINAL',
    matches: [{ participantAId: null, participantBId: null, participantAName: null, participantBName: null, isBye: false }],
  }];
}

export function generateGroupStageRounds(participants: FixtureParticipant[], groupCount: number, qualifiersPerGroup: number): GeneratedRound[] {
  if (participants.length < 2) throw new Error('Group stage requires at least two participants.');
  if (!Number.isInteger(groupCount) || groupCount < 1) throw new Error('Group count must be a positive integer.');
  if (!Number.isInteger(qualifiersPerGroup) || qualifiersPerGroup < 1) throw new Error('Qualifiers per group must be a positive integer.');
  if (groupCount > participants.length) throw new Error('Group count cannot exceed participant count.');
  const smallestGroupSize = Math.floor(participants.length / groupCount);
  if (smallestGroupSize < 2) {
    throw new Error('Each group must have at least two participants.');
  }
  if (qualifiersPerGroup > smallestGroupSize) {
    throw new Error('Qualifiers per group cannot exceed the smallest group size.');
  }
  const groups: FixtureParticipant[][] = Array.from({ length: groupCount }, () => []);
  participants.forEach((participant, index) => groups[index % groupCount].push(participant));

  const rounds: GeneratedRound[] = [];
  let roundNumber = 1;
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const groupName = `Group ${String.fromCharCode(65 + groupIndex)}`;
    for (const groupRound of generateRoundRobinRounds(groups[groupIndex])) {
      rounds.push({ roundNumber, name: `${groupName} - ${groupRound.name}`, bracketType: 'MAIN', groupName, matches: groupRound.matches });
      roundNumber += 1;
    }
  }

  const qualifiedCount = groups.length * qualifiersPerGroup;
  let bracketSize = 2;
  while (bracketSize < qualifiedCount) bracketSize *= 2;
  for (let roundIndex = 0; roundIndex < Math.log2(bracketSize); roundIndex += 1) {
    const matchCount = bracketSize / Math.pow(2, roundIndex + 1);
    rounds.push({
      roundNumber,
      name: matchCount === 1 ? 'Final' : matchCount === 2 ? 'Semifinals' : `Knockout Round of ${bracketSize / Math.pow(2, roundIndex)}`,
      bracketType: 'WINNERS',
      matches: Array.from({ length: matchCount }, () => ({ participantAId: null, participantBId: null, participantAName: 'TBD', participantBName: 'TBD', isBye: false })),
    });
    roundNumber += 1;
  }
  return rounds;
}
