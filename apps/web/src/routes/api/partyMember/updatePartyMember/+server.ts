import { apiFactory } from '#lib/factories/index.js';
import { requirePartyRole, updatePartyMember } from '#lib/server/index.js';
import { z } from 'zod';

const updatePartyMemberSchema = z.object({
  partyId: z.string(),
  userId: z.string(),
  role: z.enum(['admin', 'editor', 'viewer'])
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    await requirePartyRole(locals.user?.id, body.partyId, 'admin');

    const partyMember = await updatePartyMember(body);

    return { success: true, partyMember };
  },
  {
    validationSchema: updatePartyMemberSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to update party members',
    unexpectedErrorMessage: 'An unexpected error occurred while updating a party member'
  }
);
