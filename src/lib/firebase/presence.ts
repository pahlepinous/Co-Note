import {
  onDisconnect,
  onValue,
  ref,
  serverTimestamp,
  set,
} from 'firebase/database';
import { rtdb } from './config';

/** Marks a user's RTDB presence status offline (call before revoking Firebase Auth on sign-out). */
export async function markUserOffline(uid: string): Promise<void> {
  if (!uid || !rtdb) return;
  try {
    await set(ref(rtdb, `status/${uid}`), {
      online: false,
      lastSeenAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient RTDB errors during teardown or sign-out
  }
}

/** Subscribes to `.info/connected` so presence re-arms onDisconnect and online state across reconnects. */
export function bindUserPresence(uid: string): () => void {
  if (!uid || !rtdb) {
    return () => {};
  }

  let disposed = false;
  const statusRef = ref(rtdb, `status/${uid}`);
  const connectedRef = ref(rtdb, '.info/connected');
  const disconnectRef = onDisconnect(statusRef);

  const unsubscribeConnected = onValue(connectedRef, (snapshot) => {
    if (disposed || snapshot.val() !== true) return;
    void disconnectRef
      .set({
        online: false,
        lastSeenAt: serverTimestamp(),
      })
      .then(() => {
        if (disposed) return;
        return set(statusRef, {
          online: true,
          lastSeenAt: serverTimestamp(),
        });
      })
      .catch(() => {});
  });

  return () => {
    disposed = true;
    unsubscribeConnected();
    void disconnectRef.cancel().catch(() => {});
    void markUserOffline(uid);
  };
}
