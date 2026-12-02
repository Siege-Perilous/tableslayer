import { apiFactory } from '#lib/factories/index.js';
import { deleteGameSession, requireGameSessionInParty, requirePartyRole } from '#lib/server/index.js';
import { requestPartyRoomResync } from '#lib/server/realtime/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  partyId: z.string(),
  gameSessionId: z.string()
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    const { partyId, gameSessionId } = body;

    await requirePartyRole(locals.user?.id, partyId, 'admin');
    await requireGameSessionInParty(gameSessionId, partyId);

    await deleteGameSession(gameSessionId);

    // Deleting a session may reassign party.activeSceneId directly in the DB;
    // tell the live party room to re-read so it doesn't persist a stale value back.
    await requestPartyRoomResync(partyId);

    return { success: true };
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to update this game.',
    unexpectedErrorMessage: 'An unexpected error occurred while updating the party.'
  }
);
