import { createHmac, timingSafeEqual } from 'node:crypto';

const DEFAULT_STORAGE_TIMEOUT_MS = 30_000;
const ALLOWED_PUBLIC_MEDIA_PREFIXES = ['avatars/', 'notebook-covers/', 'studio-audio/'] as const;

export class SupabaseStorageError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'SupabaseStorageError';
    this.status = status;
  }
}

interface SupabaseConfig {
  url: string;
  serviceKey: string;
  bucket: string;
}

function getSupabaseConfig(): SupabaseConfig {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'CoNote';

  if (!url) {
    throw new SupabaseStorageError('SUPABASE_URL belum dikonfigurasi.', 500);
  }
  if (!serviceKey) {
    throw new SupabaseStorageError(
      'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi.',
      500,
    );
  }
  return { url, serviceKey, bucket };
}

function authHeaders(serviceKey: string): Record<string, string> {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };
}

function encodeObjectPath(path: string): string {
  const clean = path.replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\0')) {
    throw new SupabaseStorageError('Path objek storage tidak valid.', 400);
  }
  return clean
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/** Validates safe Firestore document/collection segment IDs (no slashes, dots, or path traversal). */
export function isValidFirestoreDocId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

/** Validates scoped temporary upload path under sources-temp/{notebookId}/{uid}/. */
export function isSafeUserTempPath(
  storagePath: string,
  notebookId: string,
  uid: string,
): boolean {
  const expectedPrefix = `sources-temp/${notebookId}/${uid}/`;
  return (
    storagePath.startsWith(expectedPrefix) &&
    !storagePath.includes('..') &&
    !storagePath.includes('\0') &&
    storagePath.length > expectedPrefix.length
  );
}

function isAllowedPublicMediaPath(path: string): boolean {
  if (!path || path.includes('..') || path.includes('\0')) return false;
  return ALLOWED_PUBLIC_MEDIA_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function computePathSignature(path: string, secret: string): string {
  return createHmac('sha256', secret).update(path).digest('base64url');
}

function getMediaSigningSecret(): string {
  return process.env.MEDIA_SIGNING_SECRET?.trim() || getSupabaseConfig().serviceKey;
}

/** Extracts a safe `notebook-covers/...` storage path from a signed cover proxy URL. */
export function extractNotebookCoverStoragePath(coverValue: unknown): string | null {
  if (typeof coverValue !== 'string' || !coverValue.includes('/api/storage/media')) {
    return null;
  }
  try {
    const parsed = new URL(coverValue, 'http://localhost');
    const path = parsed.searchParams.get('path')?.trim() ?? '';
    if (path.startsWith('notebook-covers/') && !path.includes('..') && !path.includes('\0')) {
      return path;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

/** Mints a non-expiring HMAC-signed proxy URL for private avatar/cover media. */
export function buildSignedMediaUrl(path: string, version?: string): string {
  if (!isAllowedPublicMediaPath(path)) {
    throw new SupabaseStorageError(
      'Prefix media publik tidak diizinkan.',
      400,
    );
  }
  const secret = getMediaSigningSecret();
  const sig = computePathSignature(path, secret);
  const params = new URLSearchParams({ path });
  if (version) params.set('v', version);
  params.set('sig', sig);
  return `/api/storage/media?${params.toString()}`;
}

/** Verifies HMAC signature and allowlisted prefix for /api/storage/media. */
export function verifyMediaPathSignature(path: string, sig: string): boolean {
  if (!isAllowedPublicMediaPath(path) || !sig) {
    return false;
  }
  try {
    const secret = getMediaSigningSecret();
    const expected = computePathSignature(path, secret);
    const actualBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expected);
    if (actualBuf.length !== expectedBuf.length) {
      return false;
    }
    return timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

/** Creates a short-lived Supabase signed upload URL for direct browser FormData PUT. */
export async function createSignedUploadUrl(
  path: string,
  options?: { upsert?: boolean; signal?: AbortSignal },
): Promise<{ signedUploadUrl: string; storagePath: string }> {
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const encodedPath = encodeObjectPath(path);
  const endpoint = `${url}/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${encodedPath}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...authHeaders(serviceKey),
      'Content-Type': 'application/json',
      'x-upsert': options?.upsert === false ? 'false' : 'true',
    },
    body: '{}',
    signal: options?.signal ?? AbortSignal.timeout(DEFAULT_STORAGE_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new SupabaseStorageError(
      errText || `Gagal membuat URL upload Supabase (HTTP ${res.status}).`,
      res.status,
    );
  }

  const data = (await res.json()) as { url?: string };
  if (!data.url) {
    throw new SupabaseStorageError('Respons signed URL Supabase tidak valid.', 502);
  }

  const signedUploadUrl = data.url.startsWith('http')
    ? data.url
    : `${url}/storage/v1${data.url.startsWith('/') ? '' : '/'}${data.url}`;

  return { signedUploadUrl, storagePath: path };
}

/** Uploads an object buffer to private Supabase Storage from Next.js server. */
export async function uploadStorageObject(
  path: string,
  body: Buffer | Uint8Array,
  contentType: string,
  cacheControl = '31536000',
  signal?: AbortSignal,
): Promise<void> {
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const encodedPath = encodeObjectPath(path);
  const endpoint = `${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...authHeaders(serviceKey),
      'Content-Type': contentType,
      'x-upsert': 'true',
      'cache-control': cacheControl,
    },
    body: new Uint8Array(body),
    signal: signal ?? AbortSignal.timeout(DEFAULT_STORAGE_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const mappedStatus =
      res.status === 413 ||
      errText.includes('"statusCode":"413"') ||
      errText.includes('EntityTooLarge')
        ? 413
        : res.status;
    throw new SupabaseStorageError(
      errText || `Gagal mengunggah objek ke Supabase (HTTP ${res.status}).`,
      mappedStatus,
    );
  }
}

/** Downloads an object (or byte range) from private Supabase Storage using service authentication. */
export async function downloadStorageObject(
  path: string,
  signal?: AbortSignal,
  range?: string,
): Promise<{
  buffer: Buffer;
  contentType: string;
  size: number;
  status: number;
  contentRange?: string;
}> {
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const encodedPath = encodeObjectPath(path);
  const endpoint = `${url}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodedPath}`;

  const headers: Record<string, string> = {
    ...authHeaders(serviceKey),
  };
  if (range) {
    headers.Range = range;
  }

  const res = await fetch(endpoint, {
    method: 'GET',
    headers,
    signal: signal ?? AbortSignal.timeout(DEFAULT_STORAGE_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new SupabaseStorageError(
      errText || `Gagal mengunduh file dari Supabase (HTTP ${res.status}).`,
      res.status,
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const headerLen = Number(res.headers.get('content-length'));
  const size = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : buffer.byteLength;

  return {
    buffer,
    contentType: res.headers.get('content-type') || 'application/octet-stream',
    size,
    status: res.status,
    contentRange: res.headers.get('content-range') ?? undefined,
  };
}

/** Deletes one or more objects from private Supabase Storage. */
export async function deleteStorageObjects(
  paths: string[],
  signal?: AbortSignal,
): Promise<void> {
  if (paths.length === 0) return;
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const endpoint = `${url}/storage/v1/object/${encodeURIComponent(bucket)}`;

  const res = await fetch(endpoint, {
    method: 'DELETE',
    headers: {
      ...authHeaders(serviceKey),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefixes: paths }),
    signal: signal ?? AbortSignal.timeout(DEFAULT_STORAGE_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new SupabaseStorageError(
      errText || `Gagal menghapus file sementara di Supabase (HTTP ${res.status}).`,
      res.status,
    );
  }
}

/** Lists file object paths directly under a storage folder prefix. */
export async function listStoragePaths(
  prefix: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const cleanPrefix = prefix.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleanPrefix || cleanPrefix.includes('..') || cleanPrefix.includes('\0')) {
    throw new SupabaseStorageError('Prefix storage tidak valid.', 400);
  }
  const normalizedPrefix = `${cleanPrefix}/`;
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const endpoint = `${url}/storage/v1/object/list/${encodeURIComponent(bucket)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...authHeaders(serviceKey),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefix: normalizedPrefix, limit: 100 }),
    signal: signal ?? AbortSignal.timeout(DEFAULT_STORAGE_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new SupabaseStorageError(
      errText || `Gagal membaca daftar objek di Supabase (HTTP ${res.status}).`,
      res.status,
    );
  }

  const entries = (await res.json()) as Array<{ name?: string | null; id?: string | null }>;
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => typeof entry?.id === 'string' && entry.id.length > 0 && typeof entry?.name === 'string' && entry.name.length > 0)
    .map((entry) => `${normalizedPrefix}${entry.name}`);
}
