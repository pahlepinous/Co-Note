import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from 'firebase/firestore';
import { createBoundedSignal } from '@/lib/http-signal';
import {
  MAX_SOURCE_FILE_SIZE_BYTES,
  MAX_SOURCE_FILE_SIZE_MB,
  type Source,
  type SourceType,
} from '@/types';
import { sanitizeFileName } from '@/lib/text';
import { db } from './config';

const UPLOAD_URL_TIMEOUT_MS = 30_000;
const STORAGE_PUT_TIMEOUT_MS = 120_000;
const PROCESS_TIMEOUT_MS = 120_000;

export type SourceUploadStage =
  | 'uploading'
  | 'transcribing'
  | 'cleaning'
  | 'done';

export interface ProcessSourceResult {
  ok: true;
  sourceId: string;
  sourceType: SourceType;
  storageDeleted: boolean;
  pointsUsed: number;
  chunkCount: number;
}

export class SourceProcessError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'SourceProcessError';
    this.status = status;
    this.code = code;
  }
}

/** Reads audio/video duration in seconds using browser media metadata when available. */
export function detectMediaDurationSeconds(file: File): Promise<number> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.resolve(0);
  }

  const lowerName = file.name.toLowerCase();
  const isVideo =
    file.type.startsWith('video/') ||
    /\.(mp4|mov|mkv|avi|webm)$/.test(lowerName);
  const isAudio =
    file.type.startsWith('audio/') ||
    /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(lowerName);

  if (!isAudio && !isVideo) {
    return Promise.resolve(0);
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.preload = 'metadata';

    let settled = false;
    const finish = (seconds: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0);
    };

    const timer = setTimeout(() => finish(0), 4000);
    el.onloadedmetadata = () => finish(el.duration);
    el.onerror = () => finish(0);
    el.src = objectUrl;
  });
}

async function postProcessSource(
  idToken: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ProcessSourceResult> {
  const { signal: boundedSignal, cleanup } = createBoundedSignal(
    PROCESS_TIMEOUT_MS,
    signal,
  );
  try {
    const res = await fetch('/api/sources/process', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
      signal: boundedSignal,
    });

    const data = (await res.json().catch(() => ({}))) as Partial<ProcessSourceResult> & {
      error?: string;
      code?: string;
    };

    if (!res.ok || !data.ok || !data.sourceId || !data.sourceType) {
      throw new SourceProcessError(
        data.error ?? 'Gagal memproses sumber belajar.',
        res.status,
        data.code,
      );
    }

    if ((data.pointsUsed ?? 0) > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('conote:points-updated'));
    }

    return {
      ok: true,
      sourceId: data.sourceId,
      sourceType: data.sourceType,
      storageDeleted: Boolean(data.storageDeleted),
      pointsUsed: data.pointsUsed ?? 0,
      chunkCount: data.chunkCount ?? 1,
    };
  } finally {
    cleanup();
  }
}

async function cleanupTempObject(
  idToken: string,
  notebookId: string,
  storagePath: string,
): Promise<void> {
  await fetch('/api/storage/upload-url', {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ notebookId, storagePath }),
  }).catch(() => undefined);
}

/**
 * Validates the configured upload cap, uploads temporarily to private Supabase Storage via
 * a server-signed upload URL, triggers text-only extraction, and removes temp
 * objects on completion, failure, or caller abort.
 */
export async function uploadAndProcessSource(params: {
  notebookId: string;
  uid: string;
  file: File;
  idToken: string;
  signal?: AbortSignal;
  onStage?: (stage: SourceUploadStage) => void;
}): Promise<ProcessSourceResult> {
  const { notebookId, file, idToken, signal, onStage } = params;
  if (file.size <= 0) {
    throw new SourceProcessError('File sumber kosong dan tidak dapat diunggah.', 400);
  }
  if (file.size > MAX_SOURCE_FILE_SIZE_BYTES) {
    throw new SourceProcessError(
      `Ukuran file melebihi batas maksimal ${MAX_SOURCE_FILE_SIZE_MB} MB.`,
      400,
    );
  }

  onStage?.('uploading');
  const durationSeconds = await detectMediaDurationSeconds(file);
  if (signal?.aborted) {
    throw new DOMException('Upload dibatalkan.', 'AbortError');
  }

  const sourceId = doc(collection(db, 'notebooks', notebookId, 'sources')).id;
  const safeName = sanitizeFileName(file.name);

  const signSignal = createBoundedSignal(UPLOAD_URL_TIMEOUT_MS, signal);
  let signedUploadUrl: string;
  let storagePath: string;
  try {
    const signRes = await fetch('/api/storage/upload-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        notebookId,
        sourceId,
        fileName: safeName,
        fileSize: file.size,
      }),
      signal: signSignal.signal,
    });
    const signData = (await signRes.json().catch(() => ({}))) as {
      signedUploadUrl?: string;
      storagePath?: string;
      error?: string;
    };
    if (!signRes.ok || !signData.signedUploadUrl || !signData.storagePath) {
      throw new SourceProcessError(
        signData.error || 'Gagal menyiapkan URL unggahan.',
        signRes.status,
      );
    }
    signedUploadUrl = signData.signedUploadUrl;
    storagePath = signData.storagePath;
  } finally {
    signSignal.cleanup();
  }

  const putFormData = new FormData();
  putFormData.append('', file, safeName);
  const putSignal = createBoundedSignal(STORAGE_PUT_TIMEOUT_MS, signal);
  try {
    const putRes = await fetch(signedUploadUrl, {
      method: 'PUT',
      body: putFormData,
      signal: putSignal.signal,
    });
    if (!putRes.ok) {
      const errBody = (await putRes.json().catch(() => ({}))) as {
        statusCode?: string | number;
        code?: string;
      };
      const isTooLarge =
        putRes.status === 413 ||
        String(errBody.statusCode) === '413' ||
        errBody.code === 'EntityTooLarge';
      if (isTooLarge) {
        throw new SourceProcessError(
          `Ukuran file melebihi batas maksimal ${MAX_SOURCE_FILE_SIZE_MB} MB.`,
          413,
          errBody.code || 'EntityTooLarge',
        );
      }
      throw new SourceProcessError(
        `Gagal mengunggah file sementara ke penyimpanan (HTTP ${putRes.status}).`,
        putRes.status,
        errBody.code,
      );
    }
  } finally {
    putSignal.cleanup();
  }

  try {
    onStage?.('transcribing');
    const result = await postProcessSource(
      idToken,
      {
        notebookId,
        sourceId,
        title: file.name,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        storagePath,
        durationSeconds,
      },
      signal,
    );
    onStage?.('cleaning');
    onStage?.('done');
    return result;
  } catch (err) {
    // Clean up temporary file if request failed or aborted before server cleanup ran
    await cleanupTempObject(idToken, notebookId, storagePath);
    throw err;
  }
}

/** Extracts text-only content from a public HTTP/HTTPS URL into the notebook sources. */
export async function addUrlSource(params: {
  notebookId: string;
  url: string;
  title?: string;
  idToken: string;
  signal?: AbortSignal;
}): Promise<ProcessSourceResult> {
  const sourceId = doc(collection(db, 'notebooks', params.notebookId, 'sources')).id;
  return postProcessSource(
    params.idToken,
    {
      notebookId: params.notebookId,
      sourceId,
      url: params.url.trim(),
      title: params.title?.trim() || undefined,
    },
    params.signal,
  );
}

export async function toggleSourceSelection(
  notebookId: string,
  sourceId: string,
  isSelected: boolean,
): Promise<void> {
  await updateDoc(doc(db, 'notebooks', notebookId, 'sources', sourceId), {
    isSelected,
  });
}

export async function deleteSource(
  notebookId: string,
  sourceId: string,
): Promise<void> {
  await deleteDoc(doc(db, 'notebooks', notebookId, 'sources', sourceId));
}

export function subscribeNotebookSources(
  notebookId: string,
  onData: (sources: Source[]) => void,
  onError?: (error: Error) => void,
): () => void {
  const q = query(
    collection(db, 'notebooks', notebookId, 'sources'),
    orderBy('createdAt', 'desc'),
  );

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        ...(d.data() as Omit<Source, 'id'>),
        id: d.id,
      }));
      onData(list);
    },
    (err) => {
      onError?.(err);
    },
  );
}
