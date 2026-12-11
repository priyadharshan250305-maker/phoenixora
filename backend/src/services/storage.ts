import crypto from 'crypto';
import fs from 'fs/promises';
import { createReadStream, existsSync } from 'fs';
import path from 'path';
import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env, isCloudStorageConfigured, isR2Configured, isS3Configured } from '../config/env';
import { PhotoFileType } from '../models';
import { AppError } from '../middleware/errorHandler';
import { ensureStorageUsage, verifyActiveSubscriptionForStorage } from './storageUsage';

export const STANDARD_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png']);
export const RAW_EXTS = new Set(['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2']);
export const ALLOWED_EXTENSIONS = new Set([...STANDARD_IMAGE_EXTS, ...RAW_EXTS]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/x-canon-cr2',
  'image/x-canon-cr3',
  'image/x-nikon-nef',
  'image/x-sony-arw',
  'image/x-adobe-dng',
  'image/x-fuji-raf',
  'image/x-olympus-orf',
  'image/x-panasonic-rw2',
  'application/octet-stream',
  '',
]);

function hasR2Config(): boolean {
  return (
    isCloudStorageConfigured ||
    isR2Configured ||
    Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME)
  );
}

function getBucketName(): string {
  return isS3Configured ? env.AWS_S3_BUCKET : env.R2_BUCKET_NAME;
}

let r2Client: S3Client | null = null;
let r2ClientKey = '';

function getR2Client(): S3Client {
  if (isS3Configured) {
    const key = `s3:${env.AWS_REGION}:${env.AWS_ACCESS_KEY_ID}`;
    if (!r2Client || r2ClientKey !== key) {
      r2ClientKey = key;
      r2Client = new S3Client({
        region: env.AWS_REGION || 'ap-south-1',
        credentials: {
          accessKeyId: env.AWS_ACCESS_KEY_ID,
          secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
        },
      });
    }
    return r2Client;
  }

  const key = `r2:${env.R2_ACCOUNT_ID}:${env.R2_ACCESS_KEY_ID}`;
  if (!r2Client || r2ClientKey !== key) {
    r2ClientKey = key;
    r2Client = new S3Client({
      region: 'auto',
      endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return r2Client;
}

export function validatePhotoFile(filename: string, mimeType: string, sizeBytes: number): {
  extension: string;
  fileType: PhotoFileType;
  normalizedMime: string;
} {
  const ext = path.extname(filename).replace('.', '').toLowerCase();
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    throw new AppError(
      `Unsupported file extension ".${ext}". Allowed: JPG, JPEG, PNG, CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2.`,
      400,
      'INVALID_FILE_TYPE'
    );
  }

  const normalizedMime = (mimeType || '').toLowerCase().trim();
  const isRaw = RAW_EXTS.has(ext);

  if (!isRaw && normalizedMime && !['image/jpeg', 'image/jpg', 'image/png'].includes(normalizedMime)) {
    throw new AppError(`Invalid MIME type "${mimeType}" for .${ext} image.`, 400, 'INVALID_MIME_TYPE');
  }
  if (isRaw && normalizedMime && !ALLOWED_IMAGE_MIMES.has(normalizedMime) && !normalizedMime.startsWith('image/')) {
    throw new AppError(`Invalid MIME type "${mimeType}" for RAW file.`, 400, 'INVALID_MIME_TYPE');
  }

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new AppError('File sizeBytes must be a positive integer.', 400, 'INVALID_FILE_SIZE');
  }
  if (sizeBytes > env.MAX_FILE_SIZE_BYTES) {
    throw new AppError(
      `File size exceeds maximum allowed (${Math.round(env.MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB).`,
      413,
      'FILE_TOO_LARGE'
    );
  }

  const fallbackMime = ext === 'png' ? 'image/png' : isRaw ? 'application/octet-stream' : 'image/jpeg';
  return {
    extension: ext,
    fileType: isRaw ? 'raw' : 'image',
    normalizedMime: normalizedMime || fallbackMime,
  };
}

export async function enforceStudioStorageQuota(studioId: string, incomingBytes: number): Promise<void> {
  await verifyActiveSubscriptionForStorage(studioId);
  const usage = await ensureStorageUsage(studioId);

  if (usage.usedStorage + usage.reservedStorage + incomingBytes > usage.totalQuota) {
    throw new AppError(
      `Storage quota exceeded (${usage.usedStorage + usage.reservedStorage + incomingBytes} > ${usage.totalQuota} bytes). Upgrade your plan or free up space.`,
      413,
      'STORAGE_QUOTA_EXCEEDED'
    );
  }
}

export function signLocalAccessToken(photoId: string, expiresInSec = 900): string {
  const exp = Math.floor(Date.now() / 1000) + expiresInSec;
  const sig = crypto
    .createHmac('sha256', env.LOCAL_SIGNING_SECRET)
    .update(`${photoId}:${exp}`)
    .digest('hex');
  return `${exp}.${sig}`;
}

export function verifyLocalAccessToken(photoId: string, token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', env.LOCAL_SIGNING_SECRET)
    .update(`${photoId}:${expStr}`)
    .digest('hex');
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

export async function createSingleUploadTarget(params: {
  photoId: string;
  storageKey: string;
  mimeType: string;
}): Promise<{ provider: 'r2' | 'local'; uploadUrl: string; method: 'PUT'; headers: Record<string, string> }> {
  if (hasR2Config()) {
    const client = getR2Client();
    const cmd = new PutObjectCommand({
      Bucket: getBucketName(),
      Key: params.storageKey,
      ContentType: params.mimeType,
    });
    const uploadUrl = await getSignedUrl(client, cmd, { expiresIn: 900 });
    return {
      provider: 'r2',
      uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': params.mimeType },
    };
  }

  const sig = signLocalAccessToken(params.photoId, 1800);
  return {
    provider: 'local',
    uploadUrl: `${env.APP_URL}/api/photos/local-upload/${params.photoId}?token=${encodeURIComponent(sig)}`,
    method: 'PUT',
    headers: { 'Content-Type': params.mimeType },
  };
}

export async function createMultipartUploadTarget(params: {
  photoId: string;
  storageKey: string;
  mimeType: string;
  partCount: number;
}): Promise<{
  provider: 'r2' | 'local';
  uploadId: string;
  parts: Array<{ partNumber: number; uploadUrl: string }>;
}> {
  const count = Math.max(1, Math.min(params.partCount || 1, 100));

  if (hasR2Config()) {
    const client = getR2Client();
    const created = await client.send(
      new CreateMultipartUploadCommand({
        Bucket: getBucketName(),
        Key: params.storageKey,
        ContentType: params.mimeType,
      })
    );
    const uploadId = created.UploadId || crypto.randomUUID();
    const parts: Array<{ partNumber: number; uploadUrl: string }> = [];
    for (let p = 1; p <= count; p++) {
      const url = await getSignedUrl(
        client,
        new UploadPartCommand({
          Bucket: getBucketName(),
          Key: params.storageKey,
          UploadId: uploadId,
          PartNumber: p,
        }),
        { expiresIn: 3600 }
      );
      parts.push({ partNumber: p, uploadUrl: url });
    }
    return { provider: 'r2', uploadId, parts };
  }

  const uploadId = `local-mp-${crypto.randomUUID()}`;
  const sig = signLocalAccessToken(params.photoId, 3600);
  const parts: Array<{ partNumber: number; uploadUrl: string }> = [];
  for (let p = 1; p <= count; p++) {
    parts.push({
      partNumber: p,
      uploadUrl: `${env.APP_URL}/api/photos/local-upload/${params.photoId}?token=${encodeURIComponent(
        sig
      )}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${p}`,
    });
  }
  return { provider: 'local', uploadId, parts };
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function completeStorageUpload(params: {
  provider: 'r2' | 'local';
  storageKey: string;
  thumbnailKey: string;
  uploadId?: string;
  parts?: Array<{ partNumber: number; etag?: string }>;
  isStandardImage: boolean;
}): Promise<{ actualSizeBytes?: number; width?: number; height?: number; thumbnailGenerated: boolean }> {
  if (params.provider === 'r2' && hasR2Config()) {
    const client = getR2Client();
    if (params.uploadId && params.parts && params.parts.length > 0) {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: getBucketName(),
          Key: params.storageKey,
          UploadId: params.uploadId,
          MultipartUpload: {
            Parts: params.parts.map((p) => ({
              PartNumber: p.partNumber,
              ETag: p.etag,
            })),
          },
        })
      );
    }

    let head;
    try {
      head = await client.send(
        new HeadObjectCommand({
          Bucket: getBucketName(),
          Key: params.storageKey,
        })
      );
    } catch {
      throw new AppError('Uploaded file was not found in Cloudflare R2.', 400, 'UPLOAD_INCOMPLETE');
    }

    const actualSizeBytes = Number(head.ContentLength || 0);
    if (actualSizeBytes <= 0) {
      throw new AppError('Uploaded R2 object is empty.', 400, 'EMPTY_UPLOAD');
    }

    let width: number | undefined;
    let height: number | undefined;
    let thumbnailGenerated = false;

    if (params.isStandardImage && actualSizeBytes <= 60 * 1024 * 1024) {
      try {
        const obj = await client.send(
          new GetObjectCommand({
            Bucket: getBucketName(),
            Key: params.storageKey,
          })
        );
        if (obj.Body) {
          const buf = await streamToBuffer(obj.Body as NodeJS.ReadableStream);
          const sharp = (await import('sharp')).default;
          const meta = await sharp(buf).metadata();
          width = meta.width;
          height = meta.height;

          const thumbBuffer = await sharp(buf)
            .rotate()
            .resize(480, 320, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 80 })
            .toBuffer();

          await client.send(
            new PutObjectCommand({
              Bucket: getBucketName(),
              Key: params.thumbnailKey,
              Body: thumbBuffer,
              ContentType: 'image/jpeg',
            })
          );
          thumbnailGenerated = true;
        }
      } catch {
        thumbnailGenerated = false;
      }
    }

    return {
      actualSizeBytes,
      width,
      height,
      thumbnailGenerated,
    };
  }

  // Local disk assembly & thumbnail generation
  const fullPath = getLocalFilePath(params.storageKey);

  if (params.uploadId) {
    const partDir = path.join(env.LOCAL_STORAGE_DIR, '.parts', params.uploadId);
    if (existsSync(partDir)) {
      const files = (await fs.readdir(partDir)).sort((a, b) => Number(a) - Number(b));
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      const buffers: Buffer[] = [];
      for (const f of files) {
        buffers.push(await fs.readFile(path.join(partDir, f)));
      }
      await fs.writeFile(fullPath, Buffer.concat(buffers));
      await fs.rm(partDir, { recursive: true, force: true });
    }
  }

  if (!existsSync(fullPath)) {
    throw new AppError('Uploaded file was not found in local storage.', 400, 'UPLOAD_INCOMPLETE');
  }

  const stat = await fs.stat(fullPath);
  let width: number | undefined;
  let height: number | undefined;
  let thumbnailGenerated = false;

  if (params.isStandardImage) {
    try {
      const sharp = (await import('sharp')).default;
      const meta = await sharp(fullPath).metadata();
      width = meta.width;
      height = meta.height;

      const thumbPath = getLocalFilePath(params.thumbnailKey);
      await fs.mkdir(path.dirname(thumbPath), { recursive: true });
      await sharp(fullPath).rotate().resize(480, 320, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toFile(thumbPath);
      thumbnailGenerated = true;
    } catch {
      // Graceful fallback for non-decodable images or environments where sharp fails
      thumbnailGenerated = false;
    }
  }

  return {
    actualSizeBytes: stat.size,
    width,
    height,
    thumbnailGenerated,
  };
}

export function getLocalFilePath(storageKey: string): string {
  const safeKey = storageKey.replace(/^\/+/, '').replace(/\.\./g, '');
  return path.join(env.LOCAL_STORAGE_DIR, safeKey);
}

export async function saveLocalUploadChunk(params: {
  storageKey: string;
  buffer: Buffer;
  uploadId?: string;
  partNumber?: number;
}): Promise<string> {
  if (params.uploadId && params.partNumber) {
    const partDir = path.join(env.LOCAL_STORAGE_DIR, '.parts', params.uploadId);
    await fs.mkdir(partDir, { recursive: true });
    const partPath = path.join(partDir, String(params.partNumber).padStart(6, '0'));
    await fs.writeFile(partPath, params.buffer);
    return crypto.createHash('md5').update(params.buffer).digest('hex');
  }

  const fullPath = getLocalFilePath(params.storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, params.buffer);
  return crypto.createHash('md5').update(params.buffer).digest('hex');
}

export async function getPresignedReadUrl(params: {
  photoId: string;
  provider: 'r2' | 'local';
  storageKey: string;
  variant?: 'original' | 'thumb';
  downloadFilename?: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const expiresIn = Math.max(60, Math.min(params.expiresInSeconds ?? 900, 3600));
  if (params.provider === 'r2' && hasR2Config()) {
    const client = getR2Client();
    const cmd = new GetObjectCommand({
      Bucket: getBucketName(),
      Key: params.storageKey,
      ...(params.downloadFilename
        ? { ResponseContentDisposition: `attachment; filename="${params.downloadFilename}"` }
        : {}),
    });
    return getSignedUrl(client, cmd, { expiresIn });
  }

  const token = signLocalAccessToken(params.photoId, expiresIn);
  const variantQuery = params.variant === 'thumb' ? '&variant=thumb' : '';
  const dlQuery = params.downloadFilename ? `&download=1` : '';
  return `${env.APP_URL}/api/photos/${params.photoId}/file?token=${encodeURIComponent(token)}${variantQuery}${dlQuery}`;
}

export async function getObjectBufferForZip(provider: 'r2' | 'local', storageKey: string): Promise<NodeJS.ReadableStream | null> {
  if (provider === 'r2' && hasR2Config()) {
    const client = getR2Client();
    const resp = await client.send(new GetObjectCommand({ Bucket: getBucketName(), Key: storageKey }));
    return (resp.Body as NodeJS.ReadableStream) || null;
  }

  const fullPath = getLocalFilePath(storageKey);
  if (!existsSync(fullPath)) return null;
  return createReadStream(fullPath);
}

export async function deleteStorageObject(provider: 'r2' | 'local', storageKey?: string): Promise<void> {
  if (!storageKey) return;
  if (provider === 'r2' && hasR2Config()) {
    try {
      await getR2Client().send(new DeleteObjectCommand({ Bucket: getBucketName(), Key: storageKey }));
    } catch (err) {
      console.error('[R2] Delete error:', err);
    }
    return;
  }

  const fullPath = getLocalFilePath(storageKey);
  if (existsSync(fullPath)) {
    await fs.unlink(fullPath).catch(() => {});
  }
}

export const TRANSFER_PART_SIZE_BYTES = 16 * 1024 * 1024; // 16 MB per multipart chunk (10 GB = 640 parts)

export function createTransferStorageKey(studioId: string, transferId: string, filename: string): string {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'transfer.bin';
  return `studios/${studioId}/transfers/${transferId}/${safeName}`;
}

export async function createTransferUploadTargets(params: {
  transferId: string;
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
}): Promise<{
  provider: 'r2' | 'local';
  multipart: boolean;
  uploadId?: string;
  partSizeBytes: number;
  uploadUrl?: string;
  parts?: Array<{ partNumber: number; uploadUrl: string }>;
}> {
  const partSizeBytes = TRANSFER_PART_SIZE_BYTES;
  const multipart = params.fileSizeBytes > partSizeBytes;

  if (!multipart) {
    if (hasR2Config()) {
      const client = getR2Client();
      const cmd = new PutObjectCommand({
        Bucket: getBucketName(),
        Key: params.storageKey,
        ContentType: params.mimeType,
      });
      const uploadUrl = await getSignedUrl(client, cmd, { expiresIn: 3600 });
      return { provider: 'r2', multipart: false, partSizeBytes, uploadUrl };
    }

    const sig = signLocalAccessToken(`transfer:${params.transferId}`, 3600);
    return {
      provider: 'local',
      multipart: false,
      partSizeBytes,
      uploadUrl: `${env.APP_URL}/api/transfers/local-upload/${params.transferId}?token=${encodeURIComponent(sig)}`,
    };
  }

  const partCount = Math.max(1, Math.min(Math.ceil(params.fileSizeBytes / partSizeBytes), 10000));

  if (hasR2Config()) {
    const client = getR2Client();
    const created = await client.send(
      new CreateMultipartUploadCommand({
        Bucket: getBucketName(),
        Key: params.storageKey,
        ContentType: params.mimeType,
      })
    );
    const uploadId = created.UploadId || crypto.randomUUID();
    const parts: Array<{ partNumber: number; uploadUrl: string }> = [];
    for (let p = 1; p <= partCount; p++) {
      const url = await getSignedUrl(
        client,
        new UploadPartCommand({
          Bucket: getBucketName(),
          Key: params.storageKey,
          UploadId: uploadId,
          PartNumber: p,
        }),
        { expiresIn: 7200 }
      );
      parts.push({ partNumber: p, uploadUrl: url });
    }
    return { provider: 'r2', multipart: true, uploadId, partSizeBytes, parts };
  }

  const uploadId = `local-tr-${crypto.randomUUID()}`;
  const sig = signLocalAccessToken(`transfer:${params.transferId}`, 7200);
  const parts: Array<{ partNumber: number; uploadUrl: string }> = [];
  for (let p = 1; p <= partCount; p++) {
    parts.push({
      partNumber: p,
      uploadUrl: `${env.APP_URL}/api/transfers/local-upload/${params.transferId}?token=${encodeURIComponent(
        sig
      )}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${p}`,
    });
  }
  return { provider: 'local', multipart: true, uploadId, partSizeBytes, parts };
}

export async function completeTransferStorageUpload(params: {
  provider: 'r2' | 'local';
  storageKey: string;
  uploadId?: string;
  parts?: Array<{ partNumber: number; etag?: string }>;
}): Promise<number> {
  if (params.provider === 'r2' && hasR2Config()) {
    const client = getR2Client();
    if (params.uploadId && params.parts && params.parts.length > 0) {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: getBucketName(),
          Key: params.storageKey,
          UploadId: params.uploadId,
          MultipartUpload: {
            Parts: params.parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
          },
        })
      );
    }
    const head = await client
      .send(new HeadObjectCommand({ Bucket: getBucketName(), Key: params.storageKey }))
      .catch(() => null);
    const actualSize = Number(head?.ContentLength || 0);
    if (actualSize <= 0) {
      throw new AppError('Uploaded transfer file was not found in Cloudflare R2.', 400, 'UPLOAD_INCOMPLETE');
    }
    return actualSize;
  }

  const fullPath = getLocalFilePath(params.storageKey);
  if (params.uploadId) {
    const partDir = path.join(env.LOCAL_STORAGE_DIR, '.parts', params.uploadId);
    if (existsSync(partDir)) {
      const files = (await fs.readdir(partDir)).sort((a, b) => Number(a) - Number(b));
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, Buffer.alloc(0));
      for (const f of files) {
        const chunk = await fs.readFile(path.join(partDir, f));
        await fs.appendFile(fullPath, chunk);
      }
      await fs.rm(partDir, { recursive: true, force: true });
    }
  }

  if (!existsSync(fullPath)) {
    throw new AppError('Uploaded transfer file was not found in local storage.', 400, 'UPLOAD_INCOMPLETE');
  }
  const stat = await fs.stat(fullPath);
  return stat.size;
}

export async function getTransferDownloadUrl(params: {
  transferId: string;
  shareToken: string;
  provider: 'r2' | 'local';
  storageKey: string;
  downloadFilename: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const expiresIn = Math.max(60, Math.min(params.expiresInSeconds ?? 3600, 3600));
  if (params.provider === 'r2' && hasR2Config()) {
    const client = getR2Client();
    const safeName = params.downloadFilename.replace(/"/g, '');
    const cmd = new GetObjectCommand({
      Bucket: getBucketName(),
      Key: params.storageKey,
      ResponseContentDisposition: `attachment; filename="${safeName}"`,
    });
    return getSignedUrl(client, cmd, { expiresIn });
  }

  const token = signLocalAccessToken(`transfer-dl:${params.transferId}`, expiresIn);
  return `${env.APP_URL}/api/public/transfers/${params.shareToken}/file?token=${encodeURIComponent(token)}`;
}
