import {
  S3Client,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';

const bucket = 'swu-images';
const client = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
});

export async function priceFileExists(key: string): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)
      return false;
    throw error;
  }
}

export async function readPriceFile<T>(key: string): Promise<T | null> {
  try {
    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const body = await response.Body?.transformToString();
    // Empty JSON is a content error, like a truncated JSON object. Live imports
    // still fail; historical backfills can report it and continue to other days.
    if (!body) throw new SyntaxError(`Empty price file: ${key}`);
    return JSON.parse(body) as T;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)
      return null;
    throw error;
  }
}

export async function writePriceFile(key: string, value: unknown) {
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: JSON.stringify(value),
      ContentType: 'application/json',
    }),
  );
}

export const priceImportIO = {
  fetch: (input: string, init?: RequestInit) =>
    fetch(input, { ...init, signal: AbortSignal.timeout(60000) }),
  read: readPriceFile,
  exists: priceFileExists,
  write: writePriceFile,
};
