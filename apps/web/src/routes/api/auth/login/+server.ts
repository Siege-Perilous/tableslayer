import { apiFactory } from '#lib/factories/index.js';
import {
  createSession,
  generateSessionToken,
  getUserCredentialsByEmail,
  setSessionTokenCookie
} from '#lib/server/index.js';
import { verifyArgonHash } from '#lib/utils/hash.js';
import { z } from 'zod';

const validationSchema = z.object({
  email: z.email(),
  password: z.string().min(8)
});

export const POST = apiFactory(
  async (event) => {
    try {
      if (event.locals.user) {
        throw new Error('Already logged in');
      }
      const { email, password } = event.body;

      const existingUser = await getUserCredentialsByEmail(email);
      if (!existingUser) {
        throw new Error('Incorrect email or password');
      }

      // Check if user has a password (Google-only users won't have one)
      if (!existingUser.passwordHash) {
        throw new Error('Please use Google sign-in or reset your password');
      }

      const validPassword = await verifyArgonHash(existingUser.passwordHash, password);
      if (!validPassword) {
        throw new Error('Incorrect email or password');
      }

      const token = generateSessionToken();
      await createSession(token, existingUser.id);
      setSessionTokenCookie(event, token);

      return { success: true };
    } catch (e) {
      console.error('Login error:', e);
      throw new Error('Incorrect email or password');
    }
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized',
    unexpectedErrorMessage: 'An unexpected error occurred'
  }
);
