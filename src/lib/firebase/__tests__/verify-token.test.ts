import { describe, it, expect, vi, beforeEach } from 'vitest';

const { verifyIdTokenMock } = vi.hoisted(() => ({
  verifyIdTokenMock: vi.fn(),
}));

vi.mock('../admin', () => ({
  adminAuth: {
    verifyIdToken: verifyIdTokenMock,
  },
}));

import { verifyAuthToken } from '../verify-token';

function makeRequest(authHeader?: string): Request {
  const headers = new Headers();
  if (authHeader !== undefined) {
    headers.set('Authorization', authHeader);
  }
  return new Request('https://conote.local/api/test', { headers });
}

describe('verifyAuthToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns null when Authorization header is missing', async () => {
    const result = await verifyAuthToken(makeRequest());
    expect(result).toBeNull();
    expect(verifyIdTokenMock).not.toHaveBeenCalled();
  });

  it('returns null when Authorization header does not start with Bearer', async () => {
    const result = await verifyAuthToken(makeRequest('Basic abc123'));
    expect(result).toBeNull();
    expect(verifyIdTokenMock).not.toHaveBeenCalled();
  });

  it('returns null when Bearer token is empty or whitespace', async () => {
    expect(await verifyAuthToken(makeRequest('Bearer'))).toBeNull();
    expect(await verifyAuthToken(makeRequest('Bearer   '))).toBeNull();
    expect(verifyIdTokenMock).not.toHaveBeenCalled();
  });

  it('returns null when adminAuth.verifyIdToken throws', async () => {
    verifyIdTokenMock.mockRejectedValueOnce(new Error('Token expired'));
    const result = await verifyAuthToken(makeRequest('Bearer invalid-token'));
    expect(result).toBeNull();
    expect(verifyIdTokenMock).toHaveBeenCalledWith('invalid-token');
  });

  it('returns { uid } when Bearer token is valid', async () => {
    verifyIdTokenMock.mockResolvedValueOnce({ uid: 'user-123' });
    const result = await verifyAuthToken(makeRequest('Bearer valid-token-abc'));
    expect(result).toEqual({ uid: 'user-123' });
    expect(verifyIdTokenMock).toHaveBeenCalledWith('valid-token-abc');
  });
});
