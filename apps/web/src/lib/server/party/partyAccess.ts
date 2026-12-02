import { db } from '#lib/db/app/index.js';
import { gameSessionTable, partyMemberTable, type PartyRole } from '#lib/db/app/schema.js';
import { and, eq } from 'drizzle-orm';

const PARTY_ROLE_RANK: Record<PartyRole, number> = { viewer: 0, editor: 1, admin: 2 };

// Throws the 'Unauthorized' error that apiFactory maps to a 401, and resolves to the user id.
// MUST be awaited: an un-awaited call checks nothing.
export const requirePartyRole = async (
  userId: string | undefined,
  partyId: string,
  minimumRole: PartyRole = 'viewer'
): Promise<string> => {
  if (!userId) {
    throw new Error('Unauthorized');
  }

  const member = await db
    .select({ role: partyMemberTable.role })
    .from(partyMemberTable)
    .where(and(eq(partyMemberTable.userId, userId), eq(partyMemberTable.partyId, partyId)))
    .get();

  if (!member || PARTY_ROLE_RANK[member.role] < PARTY_ROLE_RANK[minimumRole]) {
    throw new Error('Unauthorized');
  }

  return userId;
};

// Guards against passing your own partyId alongside another party's game session id. MUST be awaited.
export const requireGameSessionInParty = async (gameSessionId: string, partyId: string): Promise<void> => {
  const gameSession = await db
    .select({ partyId: gameSessionTable.partyId })
    .from(gameSessionTable)
    .where(eq(gameSessionTable.id, gameSessionId))
    .get();

  if (gameSession?.partyId !== partyId) {
    throw new Error('Unauthorized');
  }
};
