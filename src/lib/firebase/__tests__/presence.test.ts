import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  refMock,
  setMock,
  onValueMock,
  unsubscribeConnectedMock,
  onDisconnectSetMock,
  onDisconnectCancelMock,
  onDisconnectMock,
  serverTimestampMock,
  mockRtdb,
  mockStatusRef,
  mockTimestamp,
  connectedCallbacks,
} = vi.hoisted(() => {
  const mockRtdbObj = { type: 'database' };
  const mockStatusRefObj = { key: 'status/uid-123' };
  const mockConnectedRefObj = { key: '.info/connected' };
  const mockTimestampObj = { '.sv': 'timestamp' };
  const onDisconnectSet = vi.fn().mockResolvedValue(undefined);
  const onDisconnectCancel = vi.fn().mockResolvedValue(undefined);
  const unsub = vi.fn();
  const cbs: Array<(snap: { val: () => unknown }) => void> = [];

  return {
    mockRtdb: mockRtdbObj,
    mockStatusRef: mockStatusRefObj,
    mockTimestamp: mockTimestampObj,
    connectedCallbacks: cbs,
    unsubscribeConnectedMock: unsub,
    refMock: vi.fn((_db: unknown, path: string) =>
      path === '.info/connected' ? mockConnectedRefObj : mockStatusRefObj,
    ),
    setMock: vi.fn().mockResolvedValue(undefined),
    onValueMock: vi.fn((_ref: unknown, cb: (snap: { val: () => unknown }) => void) => {
      cbs.push(cb);
      return unsub;
    }),
    onDisconnectSetMock: onDisconnectSet,
    onDisconnectCancelMock: onDisconnectCancel,
    onDisconnectMock: vi.fn(() => ({
      set: onDisconnectSet,
      cancel: onDisconnectCancel,
    })),
    serverTimestampMock: vi.fn(() => mockTimestampObj),
  };
});

vi.mock('firebase/database', () => ({
  ref: refMock,
  set: setMock,
  onValue: onValueMock,
  onDisconnect: onDisconnectMock,
  serverTimestamp: serverTimestampMock,
}));

vi.mock('../config', () => ({
  rtdb: mockRtdb,
}));

import { bindUserPresence, markUserOffline } from '../presence';

describe('bindUserPresence and markUserOffline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    connectedCallbacks.length = 0;
  });

  it('subscribes to .info/connected and re-arms onDisconnect before setting online=true across reconnects', async () => {
    const cleanup = bindUserPresence('uid-123');

    expect(refMock).toHaveBeenCalledWith(mockRtdb, 'status/uid-123');
    expect(refMock).toHaveBeenCalledWith(mockRtdb, '.info/connected');
    expect(onValueMock).toHaveBeenCalledTimes(1);

    connectedCallbacks[0]({ val: () => false });
    expect(onDisconnectSetMock).not.toHaveBeenCalled();

    connectedCallbacks[0]({ val: () => true });
    await Promise.resolve();
    expect(onDisconnectSetMock).toHaveBeenCalledWith({
      online: false,
      lastSeenAt: mockTimestamp,
    });
    expect(setMock).toHaveBeenCalledWith(mockStatusRef, {
      online: true,
      lastSeenAt: mockTimestamp,
    });

    connectedCallbacks[0]({ val: () => true });
    await Promise.resolve();
    expect(onDisconnectSetMock).toHaveBeenCalledTimes(2);
    expect(setMock).toHaveBeenCalledTimes(2);
    expect(typeof cleanup).toBe('function');
  });

  it('ignores in-flight connect completions after cleanup and sets offline via markUserOffline', async () => {
    let resolveArm: (() => void) | undefined;
    onDisconnectSetMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveArm = resolve;
        }),
    );

    const cleanup = bindUserPresence('uid-123');
    connectedCallbacks[0]({ val: () => true });

    vi.clearAllMocks();
    cleanup();
    expect(unsubscribeConnectedMock).toHaveBeenCalledTimes(1);
    expect(onDisconnectCancelMock).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith(mockStatusRef, {
      online: false,
      lastSeenAt: mockTimestamp,
    });

    vi.clearAllMocks();
    resolveArm?.();
    await Promise.resolve();
    expect(setMock).not.toHaveBeenCalled();

    await markUserOffline('uid-123');
    expect(setMock).toHaveBeenCalledWith(mockStatusRef, {
      online: false,
      lastSeenAt: mockTimestamp,
    });
  });

  it('returns a no-op cleanup when uid is empty', () => {
    const cleanup = bindUserPresence('');

    expect(refMock).not.toHaveBeenCalled();
    expect(onValueMock).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();

    cleanup();
    expect(setMock).not.toHaveBeenCalled();
  });
});
