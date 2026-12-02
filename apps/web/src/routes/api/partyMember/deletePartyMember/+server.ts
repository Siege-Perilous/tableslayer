import { apiFactory } from '#lib/factories/index.js';
import { deletePartyMember, requirePartyRole } from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  userId: z.string(),
  partyId: z.string()
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    const { userId, partyId } = body;

    // Members may remove themselves (leave the party); removing anyone else needs an admin
    await requirePartyRole(locals.user?.id, partyId, locals.user?.id === userId ? 'viewer' : 'admin');

    await deletePartyMember(userId, partyId);

    return { success: true };
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to delete party members',
    unexpectedErrorMessage: 'An unexpected error occurred while deleting a party member'
  }
);
