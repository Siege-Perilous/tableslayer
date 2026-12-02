import { updateGameSessionSchema } from '#lib/db/app/schema.js';
import { apiFactory } from '#lib/factories/index.js';
import {
  requireGameSessionInParty,
  requirePartyRole,
  SlugConflictError,
  updateGameSession
} from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  partyId: z.string(),
  gameSessionId: z.string(),
  gameSessionData: updateGameSessionSchema.partial().extend({
    lastUpdated: z.coerce.date().optional()
  })
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    try {
      const { partyId, gameSessionId, gameSessionData } = body;

      await requirePartyRole(locals.user?.id, partyId, 'admin');
      await requireGameSessionInParty(gameSessionId, partyId);

      const gameSession = await updateGameSession(gameSessionId, gameSessionData);

      return { success: true, gameSession };
    } catch (error) {
      if (error instanceof SlugConflictError) {
        throw new z.ZodError([
          {
            path: ['gameSessionData', 'name'],
            message: error.message,
            code: 'custom',
            input: body.gameSessionData.name
          }
        ]);
      }
      throw error;
    }
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to update this session.',
    unexpectedErrorMessage: 'An unexpected error occurred while updating the session.'
  }
);
