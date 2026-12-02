import { apiFactory } from '#lib/factories/index.js';
import { requirePartyRole, resendPartyInvite } from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  partyId: z.string(),
  email: z.email()
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    try {
      const { email, partyId } = body;

      await requirePartyRole(locals.user?.id, partyId, 'admin');

      const partyInvite = await resendPartyInvite(partyId, email);

      return { success: true, partyInvite };
    } catch (error) {
      console.error('Error deleting party invite', error);
      throw error;
    }
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to create scenes for this party.',
    unexpectedErrorMessage: 'An unexpected error occurred while creating the scene.'
  }
);
