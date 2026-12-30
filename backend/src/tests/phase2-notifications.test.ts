import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchStatus } from '@prisma/client';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://postgres:test@localhost:5432/playarena_test';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-jwt-secret-key-at-least-32-characters';

import {
  escapeHtml,
  WhatsAppNotificationService,
} from '../services/notification.service';
import { calculateParticipantStats } from '../services/analytics.service';

test('WhatsApp share links encode Unicode and URL content safely', () => {
  const url = WhatsAppNotificationService.createShareUrl('Match: Café vs Team & Score');
  assert.ok(url.startsWith('https://wa.me/?text='));
  assert.ok(url.includes('Caf%C3%A9'));
  assert.ok(url.includes('%26'));
});

test('escapeHtml escapes HTML special characters in email content', () => {
  const escaped = escapeHtml('<script>alert("xss" & \'test\')</script>');
  assert.equal(
    escaped,
    '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;test&#39;)&lt;/script&gt;'
  );
});

test('calculateParticipantStats credits knockout equal-score wins via winnerRegistrationId', () => {
  const stats = calculateParticipantStats(
    new Set(['reg-a']),
    new Set(['tour-1']),
    [
      {
        participantAId: 'reg-a',
        participantBId: 'reg-b',
        participantAScore: 2,
        participantBScore: 2,
        isDraw: false,
        winnerRegistrationId: 'reg-a',
        status: MatchStatus.COMPLETED,
        fixture: {
          tournamentId: 'tour-1',
          tournament: {
            leaderboardWinPoints: 3,
            leaderboardDrawPoints: 1,
            leaderboardLossPoints: 0,
          },
        },
      },
      {
        participantAId: 'reg-c',
        participantBId: 'reg-a',
        participantAScore: 1,
        participantBScore: 1,
        isDraw: false,
        winnerRegistrationId: 'reg-c',
        status: MatchStatus.COMPLETED,
        fixture: {
          tournamentId: 'tour-1',
          tournament: {
            leaderboardWinPoints: 3,
            leaderboardDrawPoints: 1,
            leaderboardLossPoints: 0,
          },
        },
      },
      {
        participantAId: 'reg-a',
        participantBId: 'reg-d',
        participantAScore: 1,
        participantBScore: 1,
        isDraw: true,
        winnerRegistrationId: null,
        status: MatchStatus.COMPLETED,
        fixture: {
          tournamentId: 'tour-1',
          tournament: {
            leaderboardWinPoints: 3,
            leaderboardDrawPoints: 1,
            leaderboardLossPoints: 0,
          },
        },
      },
    ]
  );

  assert.equal(stats.matchesPlayed, 3);
  assert.equal(stats.wins, 1);
  assert.equal(stats.losses, 1);
  assert.equal(stats.draws, 1);
  assert.equal(stats.points, 4);
});
