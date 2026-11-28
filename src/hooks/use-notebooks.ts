'use client';

import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import type { Notebook, NotebookMember } from '@/types';

export interface UseNotebooksResult {
  notebooks: Notebook[];
  loading: boolean;
  error: string | null;
}

export interface UseNotebookWorkspaceResult {
  notebook: Notebook | null;
  members: NotebookMember[];
  loading: boolean;
  notFound: boolean;
  error: string | null;
}

function toMillis(ts: Timestamp | null | undefined): number {
  if (!ts || typeof ts.toMillis !== 'function') return 0;
  return ts.toMillis();
}

export function useNotebooks(uid: string | null | undefined): UseNotebooksResult {
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(uid));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) {
      setNotebooks([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    const q = query(
      collection(db, 'notebooks'),
      where('memberIds', 'array-contains', uid),
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const next = snapshot.docs
          .map((d) => ({
            ...(d.data() as Omit<Notebook, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));

        setNotebooks(next);
        setLoading(false);
      },
      () => {
        setError('Gagal memuat daftar notebook.');
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, [uid]);

  return { notebooks, loading, error };
}

export function useNotebookWorkspace(
  notebookId: string | null | undefined,
): UseNotebookWorkspaceResult {
  const [notebook, setNotebook] = useState<Notebook | null>(null);
  const [members, setMembers] = useState<NotebookMember[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(notebookId));
  const [notFound, setNotFound] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!notebookId) {
      setNotebook(null);
      setMembers([]);
      setLoading(false);
      setNotFound(false);
      setError(null);
      return;
    }

    let cancelled = false;
    let docReady = false;
    let membersReady = false;

    const markReady = () => {
      if (!cancelled && docReady && membersReady) {
        setLoading(false);
      }
    };

    setLoading(true);
    setNotFound(false);
    setError(null);

    const unsubDoc = onSnapshot(
      doc(db, 'notebooks', notebookId),
      (snap) => {
        if (cancelled) return;
        if (!snap.exists()) {
          setNotebook(null);
          setNotFound(true);
        } else {
          setNotebook({
            ...(snap.data() as Omit<Notebook, 'id'>),
            id: snap.id,
          });
          setNotFound(false);
        }
        docReady = true;
        markReady();
      },
      () => {
        if (cancelled) return;
        setNotebook(null);
        setError('Gagal memuat notebook atau Anda tidak memiliki akses.');
        docReady = true;
        markReady();
      },
    );

    const unsubMembers = onSnapshot(
      collection(db, 'notebooks', notebookId, 'members'),
      (snap) => {
        if (cancelled) return;
        const nextMembers = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<NotebookMember, 'uid'>),
            uid: d.id,
          }))
          .sort((a, b) => {
            if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
            return a.displayName.localeCompare(b.displayName, 'id');
          });
        setMembers(nextMembers);
        membersReady = true;
        markReady();
      },
      () => {
        if (cancelled) return;
        membersReady = true;
        markReady();
      },
    );

    return () => {
      cancelled = true;
      unsubDoc();
      unsubMembers();
    };
  }, [notebookId]);

  return { notebook, members, loading, notFound, error };
}
