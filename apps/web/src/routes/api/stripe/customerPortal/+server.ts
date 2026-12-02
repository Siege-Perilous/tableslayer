import { apiFactory } from '#lib/factories/index.js';
import { getParty, isStripeEnabled, requirePartyRole } from '#lib/server/index.js';
import Stripe from 'stripe';
import { z } from 'zod';

const stripe = process.env.STRIPE_API_KEY ? new Stripe(process.env.STRIPE_API_KEY) : null;

const validationSchema = z.object({
  partyId: z.string()
});

export const POST = apiFactory(
  async (event) => {
    try {
      if (!isStripeEnabled()) {
        throw new Error('Stripe is not configured on this server');
      }

      if (!stripe) {
        throw new Error('Stripe is not initialized');
      }

      const { partyId } = event.body;

      if (!partyId) {
        throw new Error('Missing required fields');
      }

      await requirePartyRole(event.locals.user?.id, partyId, 'admin');

      const party = await getParty(partyId);
      if (!party || !party.stripeCustomerId) {
        throw new Error('Party not found or missing Stripe customer ID');
      }

      // Create a customer portal session
      const session = await stripe.billingPortal.sessions.create({
        customer: party.stripeCustomerId,
        return_url: `${process.env.BASE_URL}/${party.slug}`
      });

      if (!session.url) {
        throw new Error('Failed to create Stripe Customer Portal session');
      }

      return { url: session.url };
    } catch (error) {
      console.error('Error creating Stripe Customer Portal session:', error);
      throw error;
    }
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized',
    unexpectedErrorMessage: 'An unexpected error occurred'
  }
);
