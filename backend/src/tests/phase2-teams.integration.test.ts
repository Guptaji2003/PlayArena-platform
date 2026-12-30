import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { InvitationStatus, Role } from '@prisma/client';

import '../config/env';
process.env.NODE_ENV = 'test';

import { createApp } from '../app';
import { prisma } from '../lib/prisma';

const TEST_EMAIL_DOMAIN = '@p2test.playarena.local';

async function cleanupTestData() {
  const testUsers = await prisma.user.findMany({
    where: { email: { endsWith: TEST_EMAIL_DOMAIN } },
    select: { id: true },
  });
  const userIds = testUsers.map((u) => u.id);
  if (userIds.length === 0) return;

  await prisma.registration.deleteMany({
    where: {
      OR: [
        { playerId: { in: userIds } },
        { team: { captainId: { in: userIds } } },
        { tournament: { organizerId: { in: userIds } } },
      ],
    },
  });

  await prisma.teamInvitation.deleteMany({
    where: {
      OR: [
        { invitedById: { in: userIds } },
        { invitedPlayerId: { in: userIds } },
      ],
    },
  });

  await prisma.team.deleteMany({
    where: { captainId: { in: userIds } },
  });

  await prisma.tournament.deleteMany({
    where: { organizerId: { in: userIds } },
  });

  await prisma.auditEvent.deleteMany({
    where: { actorId: { in: userIds } },
  });

  await prisma.user.deleteMany({
    where: { id: { in: userIds } },
  });
}

async function apiCall(
  server: http.Server,
  method: string,
  path: string,
  token?: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, any> }> {
  return new Promise((resolve, reject) => {
    const address = server.address();
    if (!address || typeof address === 'string') {
      reject(new Error('Server address unavailable'));
      return;
    }

    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: address.port,
        path,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode || 500,
            json: text ? JSON.parse(text) : {},
          });
        });
      }
    );

    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function registerUser(
  server: http.Server,
  name: string,
  emailPrefix: string,
  role: 'PLAYER' | 'ORGANIZER'
) {
  const email = `${emailPrefix}${Date.now()}${Math.floor(Math.random() * 1000)}${TEST_EMAIL_DOMAIN}`;
  const res = await apiCall(server, 'POST', '/api/auth/register', undefined, {
    name,
    email,
    password: 'Password123',
    role,
  });
  assert.equal(res.status, 201, `Failed to register ${name}: ${JSON.stringify(res.json)}`);
  return {
    user: res.json.data.user as { id: string; name: string; email: string; role: Role },
    token: res.json.data.token as string,
  };
}

let server: http.Server;

before(async () => {
  await cleanupTestData();
  const app = createApp();
  server = app.listen(0);
});

after(async () => {
  await cleanupTestData();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

test('Phase 2 Team Invitations, Membership Management, WhatsApp Links, and Tournament Eligibility', async () => {
  const captain = await registerUser(server, 'Captain One', 'cap1_', 'PLAYER');
  const player2 = await registerUser(server, 'Player Two', 'p2_', 'PLAYER');
  const player3 = await registerUser(server, 'Player Three', 'p3_', 'PLAYER');
  const player4 = await registerUser(server, 'Player Four', 'p4_', 'PLAYER');
  const organizer = await registerUser(server, 'Organizer One', 'org1_', 'ORGANIZER');

  // 1. Create a team with maxSize = 2
  const createTeamRes = await apiCall(server, 'POST', '/api/teams', captain.token, {
    name: 'Apex Strikers',
    description: 'Competitive squad',
    maxSize: 2,
  });
  assert.equal(createTeamRes.status, 201);
  const teamId = createTeamRes.json.data.team.id as string;
  assert.equal(createTeamRes.json.data.team.captainId, captain.user.id);
  assert.equal(createTeamRes.json.data.team.maxSize, 2);
  assert.equal(createTeamRes.json.data.team.members.length, 1);

  // Validation: cannot invite self
  const selfInvite = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: captain.user.email }
  );
  assert.equal(selfInvite.status, 400);

  // Validation: cannot invite ORGANIZER
  const orgInvite = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: organizer.user.email }
  );
  assert.equal(orgInvite.status, 400);

  // Validation: non-captain cannot invite
  const nonCapInvite = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    player2.token,
    { email: player3.user.email }
  );
  assert.equal(nonCapInvite.status, 403);

  // 2. Captain sends invitation to player2
  const inviteRes = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player2.user.email, expiresInHours: 48 }
  );
  assert.equal(inviteRes.status, 201);
  const invitation1 = inviteRes.json.data.invitation;
  assert.equal(invitation1.status, 'PENDING');
  assert.ok(
    String(invitation1.whatsappShareUrl).startsWith('https://wa.me/?text='),
    'WhatsApp share link must use wa.me format'
  );
  assert.ok(
    decodeURIComponent(invitation1.whatsappShareUrl).includes('Apex Strikers'),
    'WhatsApp message must contain team name'
  );

  // Duplicate pending invitation is rejected
  const dupInviteRes = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player2.user.email }
  );
  assert.equal(dupInviteRes.status, 409);

  // 3. Verify invitation appears for invited player, token is hashed at rest, and list/detail omit token
  const storedInvite = await prisma.teamInvitation.findUniqueOrThrow({
    where: { id: invitation1.id },
  });
  assert.notEqual(storedInvite.token, invitation1.token);

  const receivedRes = await apiCall(server, 'GET', '/api/invitations/received', player2.token);
  assert.equal(receivedRes.status, 200);
  assert.equal(receivedRes.json.data.invitations.length, 1);
  assert.equal(receivedRes.json.data.invitations[0].id, invitation1.id);
  assert.equal(receivedRes.json.data.invitations[0].token, undefined);

  const tokenRes = await apiCall(
    server,
    'GET',
    `/api/invitations/token/${invitation1.token}`,
    player2.token
  );
  assert.equal(tokenRes.status, 200);
  assert.equal(tokenRes.json.data.invitation.team.name, 'Apex Strikers');
  assert.equal(tokenRes.json.data.invitation.token, undefined);

  // Team detail hides emails from non-members and reveals emails to members
  const nonMemberTeamRes = await apiCall(server, 'GET', `/api/teams/${teamId}`, player4.token);
  assert.equal(nonMemberTeamRes.status, 200);
  assert.equal(nonMemberTeamRes.json.data.team.captain.email, undefined);
  assert.equal(nonMemberTeamRes.json.data.team.members[0].player.email, undefined);

  const captainTeamRes = await apiCall(server, 'GET', `/api/teams/${teamId}`, captain.token);
  assert.equal(captainTeamRes.status, 200);
  assert.equal(captainTeamRes.json.data.team.captain.email, captain.user.email);

  // Unauthorized player cannot accept someone else's invitation
  const unauthAccept = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${invitation1.id}/accept`,
    player3.token
  );
  assert.equal(unauthAccept.status, 403);

  // 4. Invited player accepts invitation
  const acceptRes = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${invitation1.id}/accept`,
    player2.token
  );
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.json.data.invitation.status, 'ACCEPTED');

  // 5. Verify membership in PostgreSQL
  const membershipRow = await prisma.teamMember.findUnique({
    where: { teamId_playerId: { teamId, playerId: player2.user.id } },
  });
  assert.ok(membershipRow, 'TeamMember record must exist in PostgreSQL');

  // Inviting existing member is rejected
  const alreadyMemberInvite = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player2.user.email }
  );
  assert.equal(alreadyMemberInvite.status, 409);

  // 6. Team size limit: maxSize is 2 and team now has 2 members -> invite blocked
  const fullTeamInvite = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player3.user.email }
  );
  assert.equal(fullTeamInvite.status, 409);

  // Increase team maxSize to 3 so we can test reject & expiry
  const resizeRes = await apiCall(server, 'PATCH', `/api/teams/${teamId}`, captain.token, {
    maxSize: 3,
  });
  assert.equal(resizeRes.status, 200);
  assert.equal(resizeRes.json.data.team.maxSize, 3);

  // 7. Send another invitation and reject it
  const invite2Res = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player3.user.email }
  );
  assert.equal(invite2Res.status, 201);
  const invitation2Id = invite2Res.json.data.invitation.id as string;

  const rejectRes = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${invitation2Id}/reject`,
    player3.token
  );
  assert.equal(rejectRes.status, 200);
  assert.equal(rejectRes.json.data.invitation.status, 'REJECTED');

  const p3Membership = await prisma.teamMember.findUnique({
    where: { teamId_playerId: { teamId, playerId: player3.user.id } },
  });
  assert.equal(p3Membership, null);

  // 8. Test expired invitation cannot be accepted
  const invite3Res = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player4.user.email }
  );
  assert.equal(invite3Res.status, 201);
  const invitation3Id = invite3Res.json.data.invitation.id as string;

  // Backdate expiresAt in PostgreSQL to simulate expiration
  await prisma.teamInvitation.update({
    where: { id: invitation3Id },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });

  const acceptExpiredRes = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${invitation3Id}/accept`,
    player4.token
  );
  assert.equal(acceptExpiredRes.status, 409);

  const expiredDbRow = await prisma.teamInvitation.findUniqueOrThrow({
    where: { id: invitation3Id },
  });
  assert.equal(expiredDbRow.status, InvitationStatus.EXPIRED);

  // 9. Membership management: captain cannot leave without transfer, captain CAN leave with transfer
  const captainLeaveWithoutTransfer = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/leave`,
    captain.token,
    {}
  );
  assert.equal(captainLeaveWithoutTransfer.status, 400);

  // Non-captain cannot remove member
  const nonCapRemove = await apiCall(
    server,
    'DELETE',
    `/api/teams/${teamId}/members/${captain.user.id}`,
    player2.token
  );
  assert.equal(nonCapRemove.status, 403);

  // Captain cannot remove self directly
  const capRemoveSelf = await apiCall(
    server,
    'DELETE',
    `/api/teams/${teamId}/members/${captain.user.id}`,
    captain.token
  );
  assert.equal(capRemoveSelf.status, 400);

  // Adding a player directly without an accepted invitation is rejected
  const uninvitedAddRes = await apiCall(server, 'POST', `/api/teams/${teamId}/members`, captain.token, {
    email: player3.user.email,
  });
  assert.equal(uninvitedAddRes.status, 403);

  // Invite player3, accept invitation, then let player3 leave
  const p3InviteRes = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player3.user.email }
  );
  assert.equal(p3InviteRes.status, 201);
  const p3AcceptRes = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${p3InviteRes.json.data.invitation.id}/accept`,
    player3.token
  );
  assert.equal(p3AcceptRes.status, 200);

  const p3LeaveRes = await apiCall(server, 'POST', `/api/teams/${teamId}/leave`, player3.token);
  assert.equal(p3LeaveRes.status, 200);
  assert.equal(p3LeaveRes.json.data.team.members.length, 2);

  // 10. Tournament-specific team eligibility
  const now = Date.now();
  const createTourRes = await apiCall(server, 'POST', '/api/tournaments', organizer.token, {
    name: 'Phase 2 Championship',
    description: 'Team tournament verifying min and max team size rules',
    sport: 'Football',
    format: 'Knockout',
    registrationType: 'TEAM',
    maxParticipants: 4,
    minTeamSize: 2,
    maxTeamSize: 2,
    registrationStartDate: new Date(now - 3600_000).toISOString(),
    registrationEndDate: new Date(now + 24 * 3600_000).toISOString(),
    startDate: new Date(now + 48 * 3600_000).toISOString(),
    endDate: new Date(now + 72 * 3600_000).toISOString(),
    venue: 'National Arena',
  });
  assert.equal(createTourRes.status, 201);
  const tournamentId = createTourRes.json.data.tournament.id as string;

  // Publish tournament
  const pubRes = await apiCall(
    server,
    'PATCH',
    `/api/tournaments/${tournamentId}/publish`,
    organizer.token
  );
  assert.equal(pubRes.status, 200);

  // Solo team (1 member) fails minTeamSize=2 check
  const soloTeamRes = await apiCall(server, 'POST', '/api/teams', player3.token, {
    name: 'Solo Squad',
    maxSize: 5,
  });
  assert.equal(soloTeamRes.status, 201);
  const soloTeamId = soloTeamRes.json.data.team.id as string;

  const soloRegRes = await apiCall(
    server,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    player3.token,
    { teamId: soloTeamId, registrationType: 'TEAM' }
  );
  assert.equal(soloRegRes.status, 400);

  // Apex Strikers (2 members) succeeds!
  const validTeamReg = await apiCall(
    server,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    captain.token,
    { teamId, registrationType: 'TEAM' }
  );
  assert.equal(validTeamReg.status, 201);
  const registrationId = validTeamReg.json.data.registration.id as string;

  // Non-captain (player2) cannot register the team
  const nonCapReg = await apiCall(
    server,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    player2.token,
    { teamId, registrationType: 'TEAM' }
  );
  assert.equal(nonCapReg.status, 403);

  // Duplicate team registration is rejected
  const dupTeamReg = await apiCall(
    server,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    captain.token,
    { teamId, registrationType: 'TEAM' }
  );
  assert.equal(dupTeamReg.status, 409);

  // Adding a 3rd member to Apex Strikers while registered in a maxTeamSize=2 tournament is blocked
  const p4InviteRes = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/invitations`,
    captain.token,
    { email: player4.user.email }
  );
  assert.equal(p4InviteRes.status, 201);
  const exceedTourSizeAccept = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${p4InviteRes.json.data.invitation.id}/accept`,
    player4.token
  );
  assert.equal(exceedTourSizeAccept.status, 409);

  // Player2 cannot join another team and represent two different teams in the same tournament
  const teamBRes = await apiCall(server, 'POST', '/api/teams', player3.token, {
    name: 'Beta United',
    maxSize: 5,
  });
  const teamBId = teamBRes.json.data.team.id as string;
  const teamBInvite = await apiCall(
    server,
    'POST',
    `/api/teams/${teamBId}/invitations`,
    player3.token,
    { email: player2.user.email }
  );
  assert.equal(teamBInvite.status, 201);
  const teamBAccept = await apiCall(
    server,
    'PATCH',
    `/api/invitations/${teamBInvite.json.data.invitation.id}/accept`,
    player2.token
  );
  assert.equal(teamBAccept.status, 200);

  const conflictReg = await apiCall(
    server,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    player3.token,
    { teamId: teamBId, registrationType: 'TEAM' }
  );
  assert.equal(conflictReg.status, 409);

  // Removing player2 while team is registered in minTeamSize=2 tournament is blocked
  const removeBelowMin = await apiCall(
    server,
    'DELETE',
    `/api/teams/${teamId}/members/${player2.user.id}`,
    captain.token
  );
  assert.equal(removeBelowMin.status, 409);

  // Cancel registration -> now Beta United (with player2 & player3) can register!
  const cancelRegRes = await apiCall(
    server,
    'PATCH',
    `/api/registrations/${registrationId}/cancel`,
    captain.token
  );
  assert.equal(cancelRegRes.status, 200);

  const betaRegAfterCancel = await apiCall(
    server,
    'POST',
    `/api/tournaments/${tournamentId}/register`,
    player3.token,
    { teamId: teamBId, registrationType: 'TEAM' }
  );
  assert.equal(betaRegAfterCancel.status, 201);

  // Now captain can leave Apex Strikers by transferring captaincy to player2
  const transferAndLeave = await apiCall(
    server,
    'POST',
    `/api/teams/${teamId}/leave`,
    captain.token,
    { newCaptainId: player2.user.id }
  );
  assert.equal(transferAndLeave.status, 200);
  assert.equal(transferAndLeave.json.data.team.captainId, player2.user.id);
  assert.equal(transferAndLeave.json.data.team.members.length, 1);
});

