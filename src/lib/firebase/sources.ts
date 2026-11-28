import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from 'firebase/firestore';
import { deleteObject, ref, uploadBytes } from 'firebase/storage';
import {
  MAX_SOURCE_FILE_SIZE_BYTES,
  type Source,
  type SourceType,
} from '@/types';
import { db, storage } from './config';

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

function sanitizeFileName(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+/, '');
  return clean.slice(0, 80) || 'materi';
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
): Promise<ProcessSourceResult> {
  const res = await fetch('/api/sources/process', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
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
}

/**
 * Validates the 50 MB cap, uploads temporarily to Firebase Storage, triggers server-side
 * text-only transcription + automatic Storage file deletion, and returns the saved source info.
 */
export async function uploadAndProcessSource(params: {
  notebookId: string;
  uid: string;
  file: File;
  idToken: string;
  onStage?: (stage: SourceUploadStage) => void;
}): Promise<ProcessSourceResult> {
  const { notebookId, uid, file, idToken, onStage } = params;
  if (file.size <= 0) {
    throw new SourceProcessError('File sumber kosong dan tidak dapat diunggah.', 400);
  }
  if (file.size > MAX_SOURCE_FILE_SIZE_BYTES) {
    throw new SourceProcessError('Ukuran file melebihi batas maksimal 50 MB.', 400);
  }

  onStage?.('uploading');
  const durationSeconds = await detectMediaDurationSeconds(file);
  const sourceId = doc(collection(db, 'notebooks', notebookId, 'sources')).id;
  const safeName = sanitizeFileName(file.name);
  const storagePath = `sources-temp/${notebookId}/${uid}/${sourceId}/${safeName}`;
  const storageRef = ref(storage, storagePath);

  await uploadBytes(storageRef, file, {
    contentType: file.type || 'application/octet-stream',
  });

  try {
    onStage?.('transcribing');
    const result = await postProcessSource(idToken, {
      notebookId,
      sourceId,
      title: file.name,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      storagePath,
      durationSeconds,
    });
    onStage?.('cleaning');
    onStage?.('done');
    return result;
  } catch (err) {
    // Clean up temporary file if request failed before reaching server finally block
    await deleteObject(storageRef).catch(() => undefined);
    throw err;
  }
}

/** Extracts text-only content from a public HTTP/HTTPS URL into the notebook sources. */
export async function addUrlSource(params: {
  notebookId: string;
  url: string;
  title?: string;
  idToken: string;
}): Promise<ProcessSourceResult> {
  const sourceId = doc(collection(db, 'notebooks', params.notebookId, 'sources')).id;
  return postProcessSource(params.idToken, {
    notebookId: params.notebookId,
    sourceId,
    url: params.url.trim(),
    title: params.title?.trim() || undefined,
  });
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
