'use client';

import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/config';
import type { FriendEntry, Friendship, UserProfile } from '@/types';

export interface PendingFriendRequest extends Friendship {
  senderName: string;
  senderEmail: string | null;
  senderAvatarUrl: string | null;
}

export interface UseFriendsResult {
  friends: FriendEntry[];
  pendingRequests: PendingFriendRequest[];
  loading: boolean;
  error: string | null;
}

export function useFriends(uid: string | null | undefined): UseFriendsResult {
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [pendingRequests, setPendingRequests] = useState<PendingFriendRequest[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(uid));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) {
      setFriends([]);
      setPendingRequests([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    let friendsReady = false;
    let requestsReady = false;

    const markReady = () => {
      if (!cancelled && friendsReady && requestsReady) {
        setLoading(false);
      }
    };

    setLoading(true);
    setError(null);

    const friendsRef = collection(db, 'users', uid, 'friends');
    const unsubscribeFriends = onSnapshot(
      friendsRef,
      (snapshot) => {
        if (cancelled) return;
        const nextFriends: FriendEntry[] = snapshot.docs
          .map((d) => {
            const data = d.data() as Omit<FriendEntry, 'uid'>;
            return {
              uid: d.id,
              displayName: data.displayName || 'Pengguna',
              avatarUrl: data.avatarUrl ?? null,
              addedAt: data.addedAt,
            };
          })
          .sort((a, b) => a.displayName.localeCompare(b.displayName, 'id'));

        setFriends(nextFriends);
        friendsReady = true;
        markReady();
      },
      () => {
        if (cancelled) return;
        setError('Gagal memuat daftar teman.');
        friendsReady = true;
        markReady();
      },
    );

    const requestsQuery = query(
      collection(db, 'friendships'),
      where('toUid', '==', uid),
      where('status', '==', 'pending'),
    );

    const unsubscribeRequests = onSnapshot(
      requestsQuery,
      async (snapshot) => {
        if (cancelled) return;
        const baseRequests: Friendship[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<Friendship, 'id'>),
          id: d.id,
        }));

        try {
          const enriched = await Promise.all(
            baseRequests.map(async (req): Promise<PendingFriendRequest> => {
              try {
                const userSnap = await getDoc(doc(db, 'users', req.fromUid));
                if (userSnap.exists()) {
                  const profile = userSnap.data() as Partial<UserProfile>;
                  return {
                    ...req,
                    senderName:
                      profile.displayName ||
                      profile.email?.split('@')[0] ||
                      'Pengguna',
                    senderEmail: profile.email ?? null,
                    senderAvatarUrl: profile.avatarUrl ?? profile.photoURL ?? null,
                  };
                }
              } catch {
                // Fallback to basic display when sender profile is unreadable
              }
              return {
                ...req,
                senderName: 'Pengguna',
                senderEmail: null,
                senderAvatarUrl: null,
              };
            }),
          );

          if (!cancelled) {
            setPendingRequests(enriched);
          }
        } finally {
          if (!cancelled) {
            requestsReady = true;
            markReady();
          }
        }
      },
      () => {
        if (cancelled) return;
        setError('Gagal memuat permintaan pertemanan.');
        requestsReady = true;
        markReady();
      },
    );

    return () => {
      cancelled = true;
      unsubscribeFriends();
      unsubscribeRequests();
    };
  }, [uid]);

  return { friends, pendingRequests, loading, error };
}
