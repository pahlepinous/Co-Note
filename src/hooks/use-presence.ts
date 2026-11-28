'use client';

import { useEffect, useState } from 'react';
import { onValue, ref } from 'firebase/database';
import { rtdb } from '@/lib/firebase/config';

export interface PresenceState {
  online: boolean;
  lastSeenAt: number | null;
}

const OFFLINE_STATE: PresenceState = {
  online: false,
  lastSeenAt: null,
};

export function usePresence(uid: string | null | undefined): PresenceState {
  const [presence, setPresence] = useState<PresenceState>(OFFLINE_STATE);

  useEffect(() => {
    if (!uid) {
      setPresence(OFFLINE_STATE);
      return;
    }

    const statusRef = ref(rtdb, `status/${uid}`);
    const unsubscribe = onValue(
      statusRef,
      (snapshot) => {
        const value = snapshot.val() as
          | { online?: unknown; lastSeenAt?: unknown }
          | null;

        if (!value || typeof value !== 'object') {
          setPresence(OFFLINE_STATE);
          return;
        }

        setPresence({
          online: value.online === true,
          lastSeenAt: typeof value.lastSeenAt === 'number' ? value.lastSeenAt : null,
        });
      },
      () => {
        setPresence(OFFLINE_STATE);
      },
    );

    return () => unsubscribe();
  }, [uid]);

  return presence;
}
