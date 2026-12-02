import { insertSceneSchema } from '#lib/db/app/schema.js'; // Use or create a schema for scene creation
import { apiFactory } from '#lib/factories/index.js';
import { createScene, requireGameSessionInParty, requirePartyRole } from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  partyId: z.string(),
  // Scene order uses fractional indexing in the session doc (see orderBetween), so a
  // duplicated/inserted scene can carry a non-integer order. Relax the schema's int
  // constraint on this one field; SQLite's integer affinity stores the real value fine.
  sceneData: insertSceneSchema.extend({ order: z.number().optional() })
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    const { partyId, sceneData } = body;

    await requirePartyRole(locals.user?.id, partyId);
    await requireGameSessionInParty(sceneData.gameSessionId, partyId);

    const scene = await createScene(sceneData);

    return { success: true, scene };
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to create scenes for this party.',
    unexpectedErrorMessage: 'An unexpected error occurred while creating the scene.'
  }
);
