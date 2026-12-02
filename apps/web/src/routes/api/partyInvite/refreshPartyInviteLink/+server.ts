import { apiFactory } from '#lib/factories/index.js';
import { refreshPartyInviteLink, requirePartyRole } from '#lib/server/index.js';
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

      const { inviteUrl } = await refreshPartyInviteLink(partyId, email);

      return { success: true, inviteUrl };
    } catch (error) {
      console.error('Error refreshing party invite link', error);
      throw error;
    }
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to refresh invite links for this party.',
    unexpectedErrorMessage: 'An unexpected error occurred while refreshing the invite link.'
  }
);
