import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockApp = { name: '[DEFAULT]' };
const mockAuth = { type: 'auth' };
const mockDb = { type: 'firestore' };
const mockRtdb = { type: 'database' };

const mockAdminApp = { name: '[DEFAULT-ADMIN]' };
const mockAdminAuth = { type: 'adminAuth' };
const mockAdminDb = { type: 'adminFirestore' };

const initializeAppMock = vi.fn(() => mockApp);
const getAppsMock = vi.fn<() => Array<{ name: string }>>(() => []);

vi.mock('firebase/app', () => ({
  initializeApp: initializeAppMock,
  getApps: getAppsMock,
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => mockAuth),
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => mockDb),
}));

vi.mock('firebase/database', () => ({
  getDatabase: vi.fn(() => mockRtdb),
}));

const adminInitializeAppMock = vi.fn(() => mockAdminApp);
const adminGetAppsMock = vi.fn<() => Array<{ name: string }>>(() => []);
const certMock = vi.fn((creds) => ({ cert: creds }));

vi.mock('firebase-admin/app', () => ({
  initializeApp: adminInitializeAppMock,
  getApps: adminGetAppsMock,
  cert: certMock,
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: vi.fn(() => mockAdminAuth),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: vi.fn(() => mockAdminDb),
}));

describe('Firebase client & admin singletons', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('exports auth, db, rtdb and initializes app when none exists', async () => {
    getAppsMock.mockReturnValueOnce([]);
    const config = await import('../config');

    expect(initializeAppMock).toHaveBeenCalledTimes(1);
    expect(config.auth).toBe(mockAuth);
    expect(config.db).toBe(mockDb);
    expect(config.rtdb).toBe(mockRtdb);
  });

  it('reuses existing client app from getApps() when already initialized', async () => {
    getAppsMock.mockReturnValueOnce([mockApp]);
    const config = await import('../config');

    expect(initializeAppMock).not.toHaveBeenCalled();
    expect(config.auth).toBe(mockAuth);
    expect(config.db).toBe(mockDb);
    expect(config.rtdb).toBe(mockRtdb);
  });

  it('exports adminAuth, adminDb and initializes admin app when none exists', async () => {
    adminGetAppsMock.mockReturnValueOnce([]);
    process.env.FIREBASE_ADMIN_PROJECT_ID = 'test-project';
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL = 'test@test-project.iam.gserviceaccount.com';
    process.env.FIREBASE_ADMIN_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----';

    const admin = await import('../admin');

    expect(adminInitializeAppMock).toHaveBeenCalledTimes(1);
    expect(certMock).toHaveBeenCalledWith({
      projectId: 'test-project',
      clientEmail: 'test@test-project.iam.gserviceaccount.com',
      privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
    });
    expect(admin.adminAuth).toBe(mockAdminAuth);
    expect(admin.adminDb).toBe(mockAdminDb);
  });

  it('reuses existing admin app from getApps() when already initialized', async () => {
    adminGetAppsMock.mockReturnValueOnce([mockAdminApp]);
    const admin = await import('../admin');

    expect(adminInitializeAppMock).not.toHaveBeenCalled();
    expect(admin.adminAuth).toBe(mockAdminAuth);
    expect(admin.adminDb).toBe(mockAdminDb);
  });
});
