import { apiFactory } from '#lib/factories/index.js';
import { deleteParty, requirePartyRole } from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  partyId: z.string()
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    const { partyId } = body;

    await requirePartyRole(locals.user?.id, partyId, 'admin');

    await deleteParty(partyId);

    return { success: true };
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You aren not authorized to delete this party',
    unexpectedErrorMessage: 'An unexpected error occurred while deleting the party'
  }
);
