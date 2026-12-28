export type Role = 'PLAYER' | 'ORGANIZER' | 'ADMIN';

export type TournamentStatus =
  | 'DRAFT'
  | 'PUBLISHED'
  | 'REGISTRATION_CLOSED'
  | 'ONGOING'
  | 'COMPLETED'
  | 'CANCELLED';

export type RegistrationType = 'INDIVIDUAL' | 'TEAM';

export type RegistrationStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'WAITLISTED'
  | 'REJECTED'
  | 'CANCELLED';

export type InvitationStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  isSuspended?: boolean;
  suspendedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Tournament {
  id: string;
  name: string;
  description: string;
  sport: string;
  format: string;
  registrationType: RegistrationType;
  maxParticipants: number;
  minTeamSize?: number | null;
  maxTeamSize?: number | null;
  leaderboardWinPoints?: number;
  leaderboardDrawPoints?: number;
  leaderboardLossPoints?: number;
  groupCount?: number | null;
  qualifiersPerGroup?: number | null;
  activeRegistrationsCount: number;
  registrationStartDate: string;
  registrationEndDate: string;
  startDate: string;
  endDate: string;
  venue: string;
  status: TournamentStatus;
  organizerId: string;
  organizer: {
    id: string;
    name: string;
    email: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface TeamMember {
  id: string;
  teamId: string;
  playerId: string;
  createdAt: string;
  player: {
    id: string;
    name: string;
    email: string;
    role: Role;
  };
}

export interface Team {
  id: string;
  name: string;
  description: string | null;
  maxSize: number;
  captainId: string;
  captain: {
    id: string;
    name: string;
    email: string;
    role: Role;
  };
  members: TeamMember[];
  _count?: {
    members: number;
    registrations: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface TeamInvitation {
  id: string;
  teamId: string;
  invitedById: string;
  invitedPlayerId: string;
  token: string;
  status: InvitationStatus;
  expiresAt: string;
  respondedAt: string | null;
  createdAt: string;
  updatedAt: string;
  shareUrl: string;
  whatsappShareUrl: string;
  team: {
    id: string;
    name: string;
    description: string | null;
    maxSize: number;
    captainId: string;
    captain: {
      id: string;
      name: string;
      email: string;
    };
    _count: {
      members: number;
    };
  };
  invitedBy: {
    id: string;
    name: string;
    email: string;
  };
  invitedPlayer: {
    id: string;
    name: string;
    email: string;
    role: Role;
  };
}

export interface Registration {
  id: string;
  tournamentId: string;
  playerId: string | null;
  teamId: string | null;
  registrationType: RegistrationType;
  status: RegistrationStatus;
  createdAt: string;
  updatedAt: string;
  tournament: {
    id: string;
    name: string;
    sport: string;
    format: string;
    registrationType: RegistrationType;
    maxParticipants: number;
    registrationStartDate: string;
    registrationEndDate: string;
    startDate: string;
    endDate: string;
    venue: string;
    status: TournamentStatus;
    organizerId: string;
  };
  player: {
    id: string;
    name: string;
    email: string;
    role: Role;
  } | null;
  team: {
    id: string;
    name: string;
    description: string | null;
    captainId: string;
    captain: {
      id: string;
      name: string;
      email: string;
    };
    members: Array<{
      id: string;
      player: {
        id: string;
        name: string;
        email: string;
      };
    }>;
  } | null;
}

export type FixtureStatus = 'DRAFT' | 'PUBLISHED';
export type MatchStatus = 'SCHEDULED' | 'LIVE' | 'IN_PROGRESS' | 'COMPLETED' | 'POSTPONED' | 'CANCELLED' | 'BYE';

export interface FixtureMatch {
  id: string;
  matchNumber: number;
  participantAId: string | null;
  participantBId: string | null;
  participantAName: string | null;
  participantBName: string | null;
  scheduledDate: string | null;
  startTime: string | null;
  venue: string | null;
  status: MatchStatus;
  participantAScore: number | null;
  participantBScore: number | null;
  isDraw: boolean;
  bracketType?: 'MAIN' | 'WINNERS' | 'LOSERS' | 'GRAND_FINAL';
  groupName?: string | null;
  resultRecordedAt: string | null;
  isBye: boolean;
  winnerRegistrationId: string | null;
  nextMatchId: string | null;
  nextMatchSlot: 'A' | 'B' | number | null;
}

export interface FixtureRound {
  id: string;
  roundNumber: number;
  name: string;
  bracketType?: 'MAIN' | 'WINNERS' | 'LOSERS' | 'GRAND_FINAL';
  groupName?: string | null;
  matches: FixtureMatch[];
}

export interface Fixture {
  id: string;
  tournamentId: string;
  format: 'ROUND_ROBIN' | 'KNOCKOUT';
  status: FixtureStatus;
  publishedAt: string | null;
  rounds: FixtureRound[];
}

export interface AuditEvent {
  id: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown> | null;
  createdAt: string;
  actor: { id: string; name: string; email: string; role: Role };
}

export interface AiSummary {
  configured: boolean;
  generated: boolean;
  label: 'AI-generated summary' | 'Summary unavailable';
  summary: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  deliveryStatus?: string;
  deliveryAttemptCount?: number;
  deliveryError?: string | null;
  relatedEntityId: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface ParticipantStatistics {
  tournamentsParticipated: number;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  scoresFor: number;
  scoresAgainst: number;
}

export interface TeamStatistics extends ParticipantStatistics {
  teamId: string;
  teamName: string;
  rankingHistory: Array<{ tournamentId: string; tournamentName: string; rank: number | null }>;
}

export interface TournamentReport {
  tournamentId: string;
  tournamentName: string;
  sport: string;
  status: TournamentStatus;
  totalRegistrations: number;
  confirmedRegistrations: number;
  participatingPlayers: number;
  participatingTeams: number;
  completedMatches: number;
  scheduledMatches: number;
  postponedMatches: number;
  cancelledMatches: number;
  byeMatches: number;
}

export interface OrganizerAnalytics {
  tournamentId: string;
  name: string;
  sport: string;
  status: TournamentStatus;
  startDate: string;
  endDate: string;
  registrations: number;
  confirmedRegistrations: number;
  completedMatches: number;
  scheduledMatches: number;
  cancelledMatches: number;
}

export interface LeaderboardEntry {
  rank: number;
  participantId: string;
  participantName: string;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  scoresFor: number;
  scoresAgainst: number;
  scoreDifference: number;
}

export interface AdminOverview {
  totalUsers: number;
  totalTournaments: number;
  totalTeams: number;
  totalActiveRegistrations: number;
  usersByRole: Record<string, number>;
  tournamentsByStatus: Record<string, number>;
}

