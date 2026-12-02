import { apiFactory } from '#lib/factories/index.js';
import { canUserWriteFileKey, generatePresignedWriteUrl, getMaxUploadBytes } from '#lib/server/index.js';
import { z } from 'zod';

const validationSchema = z.object({
  fileName: z
    .string()
    .min(1, 'File name cannot be empty')
    .regex(/^[a-zA-Z0-9-_/.]+$/, 'Invalid file name format')
    .refine((name) => !name.includes('//') && !name.endsWith('/'), {
      message: 'Invalid file name structure'
    }),
  contentType: z
    .string()
    .min(1, 'Content type cannot be empty')
    .regex(/^[-\w]+\/[-\w]+$/, 'Invalid content type format'),
  contentLength: z.number().int().positive('File cannot be empty')
});

export const POST = apiFactory(
  async ({ body, locals }) => {
    const { fileName, contentType, contentLength } = body;

    if (!locals.user?.id || !(await canUserWriteFileKey(locals.user.id, fileName))) {
      throw new Error('Unauthorized');
    }

    const maxBytes = getMaxUploadBytes(contentType);
    if (contentLength > maxBytes) {
      throw new Error(`File size exceeds the ${maxBytes / (1024 * 1024)}MB limit`);
    }

    const signedUrl = await generatePresignedWriteUrl(fileName, contentType, contentLength);
    return { signedUrl };
  },
  {
    validationSchema,
    validationErrorMessage: 'Check your form for errors',
    unauthorizedMessage: 'You are not authorized to create presigned URLs',
    unexpectedErrorMessage: 'An unexpected error occurred while creating the presigned URL.'
  }
);
