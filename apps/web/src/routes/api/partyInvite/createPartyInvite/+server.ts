import { VALID_PARTY_ROLES } from '#lib/db/app/schema.js';
import { apiFactory } from '#lib/factories/index.js';
import {
  createPartyInvite,
  requirePartyRole,
  UserAlreadyInPartyError,
  UserAlreadyInvitedError
} from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  email: z.email(),
  partyId: z.string(),
  role: z.enum(VALID_PARTY_ROLES)
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    try {
      const { email, partyId, role } = body;

      const invitedBy = await requirePartyRole(locals.user?.id, partyId, 'admin');

      const partyInvite = await createPartyInvite(email, partyId, invitedBy, role);

      return { success: true, partyInvite };
    } catch (error) {
      if (error instanceof UserAlreadyInvitedError || error instanceof UserAlreadyInPartyError) {
        throw new z.ZodError([
          {
            path: ['email'],
            message: error.message,
            code: 'custom',
            input: body.email
          }
        ]);
      }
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
