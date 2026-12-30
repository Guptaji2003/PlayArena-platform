import {
  FixtureParticipant,
  GeneratedRound,
  generateDoubleEliminationRounds,
  generateGroupStageRounds,
  generateKnockoutRounds,
  generateRoundRobinRounds,
} from './fixture-generator';

export type FixtureFormat = 'ROUND_ROBIN' | 'KNOCKOUT' | 'DOUBLE_ELIMINATION' | 'GROUP_KNOCKOUT';

export interface FixtureGenerationOptions {
  groupCount?: number | null;
  qualifiersPerGroup?: number | null;
}

export interface IFixtureGenerator {
  readonly format: FixtureFormat;
  generate(participants: FixtureParticipant[], options?: FixtureGenerationOptions): GeneratedRound[];
}

export class RoundRobinFixtureGenerator implements IFixtureGenerator {
  readonly format: FixtureFormat = 'ROUND_ROBIN';
  generate(participants: FixtureParticipant[]): GeneratedRound[] {
    return generateRoundRobinRounds(participants);
  }
}

export class SingleEliminationFixtureGenerator implements IFixtureGenerator {
  readonly format: FixtureFormat = 'KNOCKOUT';
  generate(participants: FixtureParticipant[]): GeneratedRound[] {
    return generateKnockoutRounds(participants);
  }
}

export class DoubleEliminationFixtureGenerator implements IFixtureGenerator {
  readonly format: FixtureFormat = 'DOUBLE_ELIMINATION';
  generate(participants: FixtureParticipant[]): GeneratedRound[] {
    return generateDoubleEliminationRounds(participants);
  }
}

export class GroupKnockoutFixtureGenerator implements IFixtureGenerator {
  readonly format: FixtureFormat = 'GROUP_KNOCKOUT';
  generate(participants: FixtureParticipant[], options: FixtureGenerationOptions = {}): GeneratedRound[] {
    if (!options.groupCount || !options.qualifiersPerGroup) {
      throw new Error('Group count and qualifiers per group are required.');
    }
    return generateGroupStageRounds(participants, options.groupCount, options.qualifiersPerGroup);
  }
}

export function normalizeFixtureFormat(format: string): FixtureFormat {
  const normalized = format
    .trim()
    .toUpperCase()
    .replace(/[_\s+\-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (normalized === 'ROUND_ROBIN' || normalized === 'ROUNDROBIN') return 'ROUND_ROBIN';
  if (normalized === 'KNOCKOUT' || normalized === 'SINGLE_ELIMINATION') return 'KNOCKOUT';
  if (normalized === 'DOUBLE_ELIMINATION') return 'DOUBLE_ELIMINATION';
  if (normalized === 'GROUP_KNOCKOUT' || normalized === 'GROUP_STAGE_KNOCKOUT') return 'GROUP_KNOCKOUT';
  throw new Error(`Unsupported tournament format: ${format}`);
}

const fixtureGenerators: Record<FixtureFormat, IFixtureGenerator> = {
  ROUND_ROBIN: new RoundRobinFixtureGenerator(),
  KNOCKOUT: new SingleEliminationFixtureGenerator(),
  DOUBLE_ELIMINATION: new DoubleEliminationFixtureGenerator(),
  GROUP_KNOCKOUT: new GroupKnockoutFixtureGenerator(),
};

export function getFixtureGenerator(format: string): IFixtureGenerator {
  return fixtureGenerators[normalizeFixtureFormat(format)];
}
