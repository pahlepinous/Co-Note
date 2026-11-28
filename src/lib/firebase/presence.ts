import { onDisconnect, ref, serverTimestamp, set } from 'firebase/database';
import { rtdb } from './config';

export function bindUserPresence(uid: string): () => void {
  if (!uid) {
    return () => {};
  }

  const statusRef = ref(rtdb, `status/${uid}`);
  const disconnectRef = onDisconnect(statusRef);

  void disconnectRef
    .set({
      online: false,
      lastSeenAt: serverTimestamp(),
    })
    .catch(() => {});

  void set(statusRef, {
    online: true,
    lastSeenAt: serverTimestamp(),
  }).catch(() => {});

  return () => {
    void disconnectRef.cancel().catch(() => {});
    void set(statusRef, {
      online: false,
      lastSeenAt: serverTimestamp(),
    }).catch(() => {});
  };
}
