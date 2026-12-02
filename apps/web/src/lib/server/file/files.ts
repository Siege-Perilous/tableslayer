import { db } from '#lib/db/app/index.js';
import {
  filesTable,
  gameSessionTable,
  markerTable,
  partyMemberTable,
  sceneTable,
  userFilesTable
} from '#lib/db/app/schema.js';
import { CopyObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { and, eq, like, or } from 'drizzle-orm';
import type { Readable } from 'stream';

// Setup R2 Client
export const r2 = new S3Client({
  endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.CLOUDFLARE_R2_ACCESS_KEY!,
    secretAccessKey: process.env.CLOUDFLARE_R2_SECRET_KEY!
  },
  region: 'auto',
  forcePathStyle: true
});

const CLOUDFLARE_BUCKET_NAME = process.env.CLOUDFLARE_R2_BUCKET_NAME!;

const generateRandomFileName = (originalName: string) => {
  const extensionMatch = originalName.match(/\.([a-zA-Z0-9]+)$/);
  const extension = extensionMatch ? `.${extensionMatch[1]}` : '';
  return `${randomUUID()}${extension}`;
};

const uploadToR2 = async (
  fileStream: Readable | Buffer,
  fileName: string,
  contentType: string,
  destinationFolder?: string,
  contentLength?: number,
  caching: boolean = true // Default to true
) => {
  // Normalize the destination folder
  const normalizedFolder = destinationFolder?.replace(/^\/+|\/+$/g, '') || '';
  let key = fileName;

  // If there's a destination folder, include it in the key
  if (normalizedFolder) {
    key = `${normalizedFolder}/${fileName}`;
  }

  const putObjectParams = {
    Bucket: CLOUDFLARE_BUCKET_NAME,
    Key: key,
    Body: fileStream,
    ContentType: contentType,
    ...(contentLength && { ContentLength: contentLength }),
    ...(caching === false && { CacheControl: 'no-cache, no-store, must-revalidate' }) // Apply no-cache headers if caching is false
  };

  try {
    await r2.send(new PutObjectCommand(putObjectParams));
    return key;
  } catch (error) {
    console.error('Error uploading to R2:', error);
    throw error;
  }
};

/**
 * Function to upload a file from a URL.
 */
export const uploadFileFromUrl = async (imageUrl: string, userId: string, destinationFolder?: string) => {
  try {
    // Get the image as a buffer
    const response = await fetch(imageUrl);

    if (!response.ok) {
      throw new Error(`Failed to download image from ${imageUrl}: ${response.status} ${response.statusText}`);
    }

    const originalFileName = imageUrl.split('/').pop() || 'unknown_file';
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const fileBuffer = Buffer.from(await response.arrayBuffer());
    const contentLength = fileBuffer.byteLength;

    // Generate a random file name with the original extension
    const fileName = generateRandomFileName(originalFileName);

    // Upload to R2 using the helper function
    const fullPath = await uploadToR2(fileBuffer, fileName, contentType, destinationFolder, contentLength);

    // Insert file details into your database with the correct full path
    const fileRow = await db.insert(filesTable).values({ location: fullPath }).returning().get();
    const fileToUserRow = await db.insert(userFilesTable).values({ userId, fileId: fileRow.id }).returning().get();

    return fileToUserRow;
  } catch (error) {
    console.error('Error uploading from URL:', error);
    throw error;
  }
};

/**
 * Function to upload a file from a local file input (in the browser).
 */
export const uploadFileFromInput = async (file: File, userId: string, destinationFolder?: string) => {
  try {
    const originalFileName = file.name;
    const contentType = file.type || 'application/octet-stream';
    const fileBuffer = await file.arrayBuffer(); // Convert the file to a buffer
    const contentLength = fileBuffer.byteLength;

    // Generate a random file name with the original extension
    const fileName = generateRandomFileName(originalFileName);

    // Upload to R2 using the helper function
    const fullPath = await uploadToR2(Buffer.from(fileBuffer), fileName, contentType, destinationFolder, contentLength);

    // Insert file details into your database with the correct full path
    const fileRow = await db.insert(filesTable).values({ location: fullPath }).returning().get();
    const fileToUserRow = await db.insert(userFilesTable).values({ userId, fileId: fileRow.id }).returning().get();

    return {
      userId: fileToUserRow.userId,
      fileId: fileToUserRow.fileId,
      location: fileRow.location
    };
  } catch (error) {
    console.error('Error uploading from file input:', error);
    throw error;
  }
};

export const uploadFileFromBlob = async (blob: Blob, userId: string, destinationFolder?: string) => {
  const file = new File([blob], 'fog', { type: blob.type });
  return await uploadFileFromInput(file, userId, destinationFolder);
};

// We don't bother storing any user db records for the fog of war files
export const uploadFogFromBlob = async (sceneId: string, blob: Blob) => {
  try {
    const file = new File([blob], 'fog', { type: blob.type });
    const fileType = 'image/png';
    const fileName = `${sceneId}.png`;
    const fileBuffer = await file.arrayBuffer();
    const contentLength = fileBuffer.byteLength;

    const fullPath = await uploadToR2(Buffer.from(fileBuffer), fileName, fileType, 'fog', contentLength, false);
    return fullPath;
  } catch (error) {
    console.error('Error uploading fog from blob:', error);
    throw error;
  }
};

// Upload scene thumbnail with sceneId naming
export const uploadSceneThumbnailFromBlob = async (sceneId: string, blob: Blob) => {
  try {
    const file = new File([blob], 'thumbnail', { type: blob.type });
    const fileType = 'image/jpeg';
    const fileName = `${sceneId}.jpg`;
    const fileBuffer = await file.arrayBuffer();
    const contentLength = fileBuffer.byteLength;

    const fullPath = await uploadToR2(Buffer.from(fileBuffer), fileName, fileType, 'thumbnail', contentLength, false);
    return fullPath;
  } catch (error) {
    console.error('Error uploading scene thumbnail from blob:', error);
    throw error;
  }
};

// Upload scene map with sceneId naming
export const uploadSceneMapFromFile = async (sceneId: string, file: File, userId: string) => {
  try {
    const originalFileName = file.name;
    const extensionMatch = originalFileName.match(/\.([a-zA-Z0-9]+)$/);
    const extension = extensionMatch ? extensionMatch[1] : 'jpg';
    const fileName = `${sceneId}.${extension}`;
    const contentType = file.type || 'application/octet-stream';
    const fileBuffer = await file.arrayBuffer();
    const contentLength = fileBuffer.byteLength;

    const fullPath = await uploadToR2(Buffer.from(fileBuffer), fileName, contentType, 'map', contentLength);

    // Insert file details into database
    const fileRow = await db.insert(filesTable).values({ location: fullPath }).returning().get();
    const fileToUserRow = await db.insert(userFilesTable).values({ userId, fileId: fileRow.id }).returning().get();

    return {
      userId: fileToUserRow.userId,
      fileId: fileToUserRow.fileId,
      location: fileRow.location
    };
  } catch (error) {
    console.error('Error uploading scene map from file:', error);
    throw error;
  }
};

// Upload marker image with markerId naming
export const uploadMarkerImageFromFile = async (markerId: string, file: File, userId: string) => {
  try {
    const originalFileName = file.name;
    const extensionMatch = originalFileName.match(/\.([a-zA-Z0-9]+)$/);
    const extension = extensionMatch ? extensionMatch[1] : 'jpg';
    const fileName = `${markerId}.${extension}`;
    const contentType = file.type || 'application/octet-stream';
    const fileBuffer = await file.arrayBuffer();
    const contentLength = fileBuffer.byteLength;

    const fullPath = await uploadToR2(Buffer.from(fileBuffer), fileName, contentType, 'marker', contentLength);

    // Insert file details into database
    const fileRow = await db.insert(filesTable).values({ location: fullPath }).returning().get();
    const fileToUserRow = await db.insert(userFilesTable).values({ userId, fileId: fileRow.id }).returning().get();

    return {
      userId: fileToUserRow.userId,
      fileId: fileToUserRow.fileId,
      location: fileRow.location
    };
  } catch (error) {
    console.error('Error uploading marker image from file:', error);
    throw error;
  }
};

export const getFile = async (fileId: number) => {
  try {
    const fileRow = await db.select().from(filesTable).where(eq(filesTable.id, fileId)).get();
    if (!fileRow) {
      throw new Error(`File with ID ${fileId} found`);
    }
    return fileRow;
  } catch (error) {
    console.log('Error getting file from table', error);
    throw error;
  }
};

export const getR2FileInfo = async (fileName: string) => {
  try {
    const getObjectParams = {
      Bucket: CLOUDFLARE_BUCKET_NAME,
      Key: fileName
    };

    const result = await r2.send(new GetObjectCommand(getObjectParams));

    return {
      ContentType: result.ContentType,
      ContentLength: result.ContentLength,
      LastModified: result.LastModified
    };
  } catch (error) {
    console.error('Error fetching asset info from R2:', error);
    throw error;
  }
};

export const generatePresignedReadUrl = async (fileName: string): Promise<string> => {
  const command = new GetObjectCommand({
    Bucket: process.env.CLOUDFLARE_R2_BUCKET_NAME!,
    Key: fileName
  });

  const signedUrl = await getSignedUrl(r2, command, { expiresIn: 3600 });
  return signedUrl;
};

const MB = 1024 * 1024;

// Mirrors the client-side limits in queries/file.ts: 100MB for video and GIF maps, 15MB for everything else
export const getMaxUploadBytes = (contentType: string): number =>
  contentType.startsWith('video/') || contentType === 'image/gif' ? 100 * MB : 15 * MB;

// The content length and type are part of the signature, so the URL only accepts an upload of exactly
// the size and type that were checked. The expiry only limits when the upload may start.
export const generatePresignedWriteUrl = async (
  fileName: string,
  contentType: string,
  contentLength: number
): Promise<string> => {
  const command = new PutObjectCommand({
    Bucket: process.env.CLOUDFLARE_R2_BUCKET_NAME!,
    Key: fileName,
    ContentType: contentType,
    ContentLength: contentLength
  });

  const signedUrl = await getSignedUrl(r2, command, {
    expiresIn: 15 * 60,
    signableHeaders: new Set(['content-length', 'content-type'])
  });
  return signedUrl;
};

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UPLOAD_KEY_PATTERN = new RegExp(`^([a-z-]+)/(${UUID})(?:/${UUID})?\\.[a-z0-9]+$`, 'i');
const SCENE_ASSET_FOLDERS = ['fog', 'thumbnail', 'annotations', 'map'];

/**
 * Decides whether a user may get a presigned write URL for an R2 key.
 * Keys must look like `folder/<uuid>.<ext>` (or `folder/<uuid>/<uuid>.<ext>`), which keeps shared
 * static assets out of reach. A key that belongs to an existing scene or marker needs membership
 * of its party (viewers included, since they edit scenes from the play route). Any other key that already has a file row can only be rewritten by a user who owns it.
 */
export const canUserWriteFileKey = async (userId: string, key: string): Promise<boolean> => {
  const match = UPLOAD_KEY_PATTERN.exec(key);
  if (!match) return false;
  const [, folder, id] = match;

  const sceneId =
    folder === 'marker'
      ? (await db.select({ sceneId: markerTable.sceneId }).from(markerTable).where(eq(markerTable.id, id)).get())
          ?.sceneId
      : SCENE_ASSET_FOLDERS.includes(folder)
        ? id
        : undefined;

  if (sceneId) {
    const owner = await db
      .select({ partyId: gameSessionTable.partyId })
      .from(sceneTable)
      .innerJoin(gameSessionTable, eq(sceneTable.gameSessionId, gameSessionTable.id))
      .where(eq(sceneTable.id, sceneId))
      .get();

    if (owner) {
      const member = await db
        .select({ role: partyMemberTable.role })
        .from(partyMemberTable)
        .where(and(eq(partyMemberTable.userId, userId), eq(partyMemberTable.partyId, owner.partyId)))
        .get();
      return !!member;
    }
  }

  const existingFiles = await db
    .select({ ownerId: userFilesTable.userId })
    .from(filesTable)
    .leftJoin(userFilesTable, eq(userFilesTable.fileId, filesTable.id))
    .where(or(eq(filesTable.location, key), like(filesTable.location, `${key}?%`)))
    .all();

  return existingFiles.length === 0 || existingFiles.some((file) => file.ownerId === userId);
};

export const createUserFileFromLocation = async (location: string, userId: string) => {
  try {
    const fileRow = await db.insert(filesTable).values({ location }).returning().get();
    const fileToUserRow = await db.insert(userFilesTable).values({ userId, fileId: fileRow.id }).returning().get();
    return {
      userId: fileToUserRow.userId,
      fileId: fileToUserRow.fileId,
      location: fileRow.location
    };
  } catch (error) {
    console.error('Error creating file from location:', error);
    throw error;
  }
};

/**
 * Copy a file in R2 storage to a new location
 * @param sourceKey - The source file path in R2
 * @param destinationKey - The destination file path in R2
 * @returns The destination key if successful
 */
export const copyR2File = async (sourceKey: string, destinationKey: string): Promise<string> => {
  try {
    const copyObjectParams = {
      Bucket: CLOUDFLARE_BUCKET_NAME,
      CopySource: `${CLOUDFLARE_BUCKET_NAME}/${sourceKey}`,
      Key: destinationKey
    };

    await r2.send(new CopyObjectCommand(copyObjectParams));
    return destinationKey;
  } catch (error) {
    console.error('Error copying file in R2:', error);
    throw error;
  }
};

/**
 * Copy a scene's map file to a new scene
 * @param sourceLocation - The source file location (may include ?v=X versioning)
 * @param newSceneId - The new scene ID to use for the filename
 * @param folder - The folder to copy to (e.g., 'map', 'thumbnail')
 * @returns The new file location with ?v=1
 */
export const copySceneFile = async (
  sourceLocation: string,
  newSceneId: string,
  folder: 'map' | 'thumbnail'
): Promise<string> => {
  try {
    // Strip any query parameters (like ?v=1) from the source location
    const sourceKey = sourceLocation.split('?')[0];

    // Extract the file extension from the source
    const extensionMatch = sourceKey.match(/\.([a-zA-Z0-9]+)$/);
    const extension = extensionMatch ? extensionMatch[1] : 'jpg';

    // Create the new file key with the new scene ID
    const destinationKey = `${folder}/${newSceneId}.${extension}`;

    // Copy the file in R2
    await copyR2File(sourceKey, destinationKey);

    // Return the new location with version 1
    return `${destinationKey}?v=1`;
  } catch (error) {
    console.error(`Error copying scene ${folder} file:`, error);
    throw error;
  }
};
