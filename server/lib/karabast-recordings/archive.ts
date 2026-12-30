import { createHash } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { maxRecordingBytes, type Replay } from '../../../shared/karabast/recording.ts';

// A known missing or damaged recording is distinct from a transport error.
export class RecordingUnavailable extends Error {}

export interface Archive {
  get(id: string, signal?: AbortSignal): Promise<Buffer>;
  put(id: string, payload: Buffer, signal?: AbortSignal): Promise<void>;
  remove(id: string): Promise<void>;
}
export function archiveClient(client: S3Client, bucket: string): Archive {
  const path = (id: string) => ({ Bucket: bucket, Key: 'karabast/' + id + '.json.gz' });
  const options = (signal?: AbortSignal) => ({ abortSignal: signal ?? AbortSignal.timeout(15000) });
  return {
    async put(id, payload, signal) {
      await client.send(
        new PutObjectCommand({
          ...path(id),
          Body: payload,
          ContentType: 'application/gzip',
          CacheControl: 'private, no-store',
        }),
        options(signal),
      );
    },
    async get(id, signal) {
      const response = await client
        .send(new GetObjectCommand(path(id)), options(signal))
        .catch(error => {
          if (error instanceof Error && error.name === 'NoSuchKey')
            throw new RecordingUnavailable('Missing replay object');
          throw error;
        });
      if (!response.Body) throw new RecordingUnavailable('Missing replay object');
      return Buffer.from(await response.Body.transformToByteArray());
    },
    async remove(id) {
      await client.send(new DeleteObjectCommand(path(id)), options());
    },
  };
}

let storage: Archive | undefined;
export function privateArchive() {
  if (storage) return storage;
  const {
    KARABAST_REPLAY_R2_ACCOUNT_ID: account,
    KARABAST_REPLAY_R2_BUCKET: bucket,
    KARABAST_REPLAY_R2_ACCESS_KEY_ID: accessKeyId,
    KARABAST_REPLAY_R2_SECRET_ACCESS_KEY: secretAccessKey,
  } = process.env;
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !bucket || !accessKeyId || !secretAccessKey)
    throw Error('Private Karabast archive is not configured');
  // No fallback to a public asset bucket or the SDK default credentials.
  storage = archiveClient(
    new S3Client({
      region: 'auto',
      endpoint: 'https://' + account + '.r2.cloudflarestorage.com',
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
      maxAttempts: 2,
    }),
    bucket,
  );
  return storage;
}

export const digest = (payload: Buffer) => createHash('sha256').update(payload).digest('hex');
export async function uploadVerified(
  archive: Archive,
  key: string,
  payload: Buffer,
  sha: string,
  signal?: AbortSignal,
) {
  await archive.put(key, payload, signal);
  signal?.throwIfAborted();
  if (digest(await archive.get(key, signal)) !== sha) throw Error('R2 verification failed');
}

export async function decodePayload(
  row: { payload: Buffer | null; objectId: string | null; digest: string | null },
  archive?: Archive,
) {
  const payload =
    row.payload ??
    (row.objectId && row.digest ? await (archive ?? privateArchive()).get(row.objectId) : null);
  if (!payload || (row.digest && digest(payload) !== row.digest))
    throw new RecordingUnavailable('Replay integrity check failed');
  // Stored data also includes the server's UID map.
  try {
    const text = await promisify(gunzip)(payload, { maxOutputLength: 3 * maxRecordingBytes });
    return { replay: JSON.parse(text.toString()) as Replay, payload };
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      (error instanceof Error &&
        'code' in error &&
        ['Z_DATA_ERROR', 'Z_BUF_ERROR', 'ERR_BUFFER_TOO_LARGE'].includes(String(error.code)))
    )
      throw new RecordingUnavailable('Unreadable replay payload');
    throw error;
  }
}
