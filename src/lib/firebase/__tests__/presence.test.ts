import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  refMock,
  setMock,
  onDisconnectSetMock,
  onDisconnectCancelMock,
  onDisconnectMock,
  serverTimestampMock,
  mockRtdb,
  mockStatusRef,
  mockTimestamp,
} = vi.hoisted(() => {
  const mockRtdbObj = { type: 'database' };
  const mockStatusRefObj = { key: 'uid-123' };
  const mockTimestampObj = { '.sv': 'timestamp' };
  const onDisconnectSet = vi.fn().mockResolvedValue(undefined);
  const onDisconnectCancel = vi.fn().mockResolvedValue(undefined);

  return {
    mockRtdb: mockRtdbObj,
    mockStatusRef: mockStatusRefObj,
    mockTimestamp: mockTimestampObj,
    refMock: vi.fn(() => mockStatusRefObj),
    setMock: vi.fn().mockResolvedValue(undefined),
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
  onDisconnect: onDisconnectMock,
  serverTimestamp: serverTimestampMock,
}));

vi.mock('../config', () => ({
  rtdb: mockRtdb,
}));

import { bindUserPresence } from '../presence';

describe('bindUserPresence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('writes online=true to status/{uid} and registers onDisconnect offline handler', () => {
    const cleanup = bindUserPresence('uid-123');

    expect(refMock).toHaveBeenCalledWith(mockRtdb, 'status/uid-123');
    expect(onDisconnectMock).toHaveBeenCalledWith(mockStatusRef);
    expect(onDisconnectSetMock).toHaveBeenCalledWith({
      online: false,
      lastSeenAt: mockTimestamp,
    });
    expect(setMock).toHaveBeenCalledWith(mockStatusRef, {
      online: true,
      lastSeenAt: mockTimestamp,
    });
    expect(typeof cleanup).toBe('function');
  });

  it('writes online=false and cancels onDisconnect when cleanup is called', () => {
    const cleanup = bindUserPresence('uid-123');
    vi.clearAllMocks();

    cleanup();

    expect(onDisconnectCancelMock).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith(mockStatusRef, {
      online: false,
      lastSeenAt: mockTimestamp,
    });
  });

  it('returns a no-op cleanup when uid is empty', () => {
    const cleanup = bindUserPresence('');

    expect(refMock).not.toHaveBeenCalled();
    expect(onDisconnectMock).not.toHaveBeenCalled();
    expect(setMock).not.toHaveBeenCalled();

    cleanup();
    expect(setMock).not.toHaveBeenCalled();
  });
});
