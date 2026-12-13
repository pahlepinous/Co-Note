import { beforeEach, describe, expect, it, vi } from 'vitest';

const verifyAuthTokenMock = vi.fn();
const reservePointsMock = vi.fn();
const refundReservedPointsMock = vi.fn();
const settleReservedPointsMock = vi.fn();
const generateStructuredSummaryMock = vi.fn();
const generateAudioOverviewMock = vi.fn();
const uploadStorageObjectMock = vi.fn();
const deleteStorageObjectsMock = vi.fn();
const buildSignedMediaUrlMock = vi.fn();

interface MockOutputDoc {
  id: string;
  data: Record<string, unknown>;
}

interface MockState {
  notebookData: Record<string, unknown> | null;
  sources: Array<{ id: string; data: Record<string, unknown> }>;
  outputs: MockOutputDoc[];
  deletedOutputIds: string[];
}

const state: MockState = {
  notebookData: { memberIds: ['user-1'], ownerId: 'user-1', title: 'Kuliah AI', studioLock: null },
  sources: [],
  outputs: [],
  deletedOutputIds: [],
};

const adminDbMock = {
  collection: vi.fn((colName: string) => {
    if (colName === 'notebooks') {
      return {
        doc: vi.fn(() => {
          const docRef = {
            get: vi.fn(async () => ({
              exists: state.notebookData !== null,
              data: () => state.notebookData,
            })),
            update: vi.fn(async (patch: Record<string, unknown>) => {
              if (state.notebookData) {
                state.notebookData = { ...state.notebookData, ...patch };
              }
            }),
            collection: vi.fn((sub: string) => {
              if (sub === 'members') {
                return {
                  doc: vi.fn(() => ({
                    get: vi.fn(async () => ({
                      exists: true,
                      data: () => ({ displayName: 'Budi' }),
                    })),
                  })),
                };
              }
              if (sub === 'sources') {
                return {
                  get: vi.fn(async () => ({
                    docs: state.sources.map((s) => ({ id: s.id, data: () => s.data })),
                  })),
                };
              }
              if (sub === 'studioOutputs') {
                return {
                  get: vi.fn(async () => ({
                    docs: state.outputs.map((o) => ({ id: o.id, data: () => o.data })),
                  })),
                  doc: vi.fn((id?: string) => {
                    const docId = id || `out-${state.outputs.length + 1}`;
                    return {
                      id: docId,
                      get: vi.fn(async () => {
                        const found = state.outputs.find((o) => o.id === docId);
                        return { exists: Boolean(found), data: () => found?.data };
                      }),
                      set: vi.fn(async (data: Record<string, unknown>) => {
                        const idx = state.outputs.findIndex((o) => o.id === docId);
                        if (idx >= 0) state.outputs[idx] = { id: docId, data };
                        else state.outputs.push({ id: docId, data });
                      }),
                      delete: vi.fn(async () => {
                        state.deletedOutputIds.push(docId);
                        state.outputs = state.outputs.filter((o) => o.id !== docId);
                      }),
                    };
                  }),
                };
              }
              return { doc: vi.fn(() => ({ get: vi.fn(async () => ({ exists: false })) })) };
            }),
          };
          return docRef;
        }),
      };
    }
    return {
      doc: vi.fn(() => ({
        get: vi.fn(async () => ({ exists: true, data: () => ({ displayName: 'Budi' }) })),
      })),
    };
  }),
  runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      get: vi.fn(async (ref: { get: () => Promise<unknown> }) => ref.get()),
      update: vi.fn(async (ref: { update: (p: Record<string, unknown>) => Promise<void> }, patch: Record<string, unknown>) =>
        ref.update(patch),
      ),
    };
    return fn(tx);
  }),
};

vi.mock('@/lib/firebase/admin', () => ({ adminDb: adminDbMock }));
vi.mock('@/lib/firebase/verify-token', () => ({ verifyAuthToken: verifyAuthTokenMock }));
vi.mock('@/lib/firebase/admin-points', () => ({
  reservePoints: reservePointsMock,
  refundReservedPoints: refundReservedPointsMock,
  settleReservedPoints: settleReservedPointsMock,
}));
vi.mock('@/lib/ai/studio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/studio')>();
  return {
    ...actual,
    generateStructuredSummary: generateStructuredSummaryMock,
    generateAudioOverview: generateAudioOverviewMock,
  };
});
vi.mock('@/lib/supabase/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/storage')>();
  return {
    ...actual,
    uploadStorageObject: uploadStorageObjectMock,
    deleteStorageObjects: deleteStorageObjectsMock,
    buildSignedMediaUrl: buildSignedMediaUrlMock,
  };
});

describe('/api/studio routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.notebookData = {
      memberIds: ['user-1'],
      ownerId: 'user-1',
      title: 'Kuliah AI',
      studioLock: null,
    };
    state.sources = [
      {
        id: 'src-1',
        data: {
          id: 'src-1',
          title: 'Slide Pertemuan 1',
          type: 'pdf',
          status: 'ready',
          isSelected: true,
          content: 'Pembelajaran mesin adalah cabang kecerdasan buatan.',
          contentChunks: ['Pembelajaran mesin adalah cabang kecerdasan buatan.'],
        },
      },
    ];
    state.outputs = [];
    state.deletedOutputIds = [];

    verifyAuthTokenMock.mockResolvedValue({ uid: 'user-1' });
    reservePointsMock.mockResolvedValue({
      ok: true,
      reservation: { amount: 1, spentDaily: 1, spentBonus: 0, balance: { totalPoints: 29 } },
    });
    settleReservedPointsMock.mockResolvedValue({
      deducted: 1,
      balance: { totalPoints: 29 },
    });
    refundReservedPointsMock.mockResolvedValue(undefined);
    uploadStorageObjectMock.mockResolvedValue(undefined);
    deleteStorageObjectsMock.mockResolvedValue(undefined);
    buildSignedMediaUrlMock.mockImplementation(
      (path: string) => `/api/storage/media?path=${encodeURIComponent(path)}&sig=signed`,
    );
    generateStructuredSummaryMock.mockResolvedValue({
      title: 'Rangkuman Kuliah AI',
      overview: 'Ringkasan inti pembelajaran mesin [1].',
      keyPoints: ['ML bagian dari AI [1].'],
      glossary: [],
      quiz: [],
    });
    generateAudioOverviewMock.mockResolvedValue({
      title: 'Audio Kuliah AI',
      dialogue: [{ speaker: 'Raka', text: 'Halo.', startRatio: 0, endRatio: 1 }],
      audioBuffer: Buffer.from('RIFFwav'),
      mimeType: 'audio/wav',
    });
  });

  it('exports maxDuration = 60 for Vercel serverless TTS execution and skips studioLock on empty sources or cacheHit', async () => {
    const mod = await import('../generate/route');
    expect(mod.maxDuration).toBe(60);

    // 400 NO_ACTIVE_SOURCES must happen BEFORE studioLock transaction
    state.sources = [];
    adminDbMock.runTransaction.mockClear();
    const rEmpty = await mod.POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(rEmpty.status).toBe(400);
    expect(adminDbMock.runTransaction).not.toHaveBeenCalled();

    // Generate summary once to populate cache
    state.sources = [
      {
        id: 'src-1',
        data: {
          id: 'src-1',
          title: 'Slide Pertemuan 1',
          type: 'pdf',
          status: 'ready',
          isSelected: true,
          content: 'Pembelajaran mesin adalah cabang kecerdasan buatan.',
          contentChunks: ['Pembelajaran mesin adalah cabang kecerdasan buatan.'],
        },
      },
    ];
    await mod.POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );

    // 2nd call cacheHit must return 200 BEFORE acquiring studioLock
    adminDbMock.runTransaction.mockClear();
    const rCache = await mod.POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(rCache.status).toBe(200);
    expect((await rCache.json()).cacheHit).toBe(true);
    expect(adminDbMock.runTransaction).not.toHaveBeenCalled();
  }, 15_000);

  it('rejects unauthenticated (401), non-member (403), missing active sources (400), and busy studioLock (409)', async () => {
    const { POST } = await import('../generate/route');

    verifyAuthTokenMock.mockResolvedValueOnce(null);
    const r401 = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(r401.status).toBe(401);

    state.notebookData = { memberIds: ['someone-else'], studioLock: null };
    const r403 = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(r403.status).toBe(403);

    state.notebookData = {
      memberIds: ['user-1'],
      studioLock: {
        lockId: 'lock-other',
        uid: 'user-2',
        displayName: 'Sari',
        expiresAtMs: Date.now() + 60_000,
      },
    };
    const r409 = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'audio' }),
      }),
    );
    expect(r409.status).toBe(409);

    state.notebookData = { memberIds: ['user-1'], studioLock: null };
    state.sources = [];
    const r400 = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(r400.status).toBe(400);
    expect(state.notebookData.studioLock).toBeNull();
  });

  it('generates summary (1 pt) and hits 0-pt cache on identical active sourceSignature', async () => {
    const { POST } = await import('../generate/route');

    const r1 = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    expect(b1.cacheHit).toBe(false);
    expect(b1.pointsUsed).toBe(1);
    expect(reservePointsMock).toHaveBeenCalledWith('user-1', 1);
    expect(b1.output.summary.title).toBe('Rangkuman Kuliah AI');

    // Second identical call should hit existing output with 0 points and no AI call
    generateStructuredSummaryMock.mockClear();
    reservePointsMock.mockClear();
    const r2 = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'summary' }),
      }),
    );
    expect(r2.status).toBe(200);
    const b2 = await r2.json();
    expect(b2.cacheHit).toBe(true);
    expect(b2.pointsUsed).toBe(0);
    expect(reservePointsMock).not.toHaveBeenCalled();
    expect(generateStructuredSummaryMock).not.toHaveBeenCalled();
  });

  it('reserves 3 points for audio overview, uploads WAV to studio-audio, and refunds points if TTS fails', async () => {
    const { POST } = await import('../generate/route');
    reservePointsMock.mockResolvedValueOnce({
      ok: true,
      reservation: { amount: 3, spentDaily: 3, spentBonus: 0, balance: { totalPoints: 27 } },
    });
    settleReservedPointsMock.mockResolvedValueOnce({
      deducted: 3,
      balance: { totalPoints: 27 },
    });

    const rOk = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'audio' }),
      }),
    );
    expect(rOk.status).toBe(200);
    const bOk = await rOk.json();
    expect(reservePointsMock).toHaveBeenCalledWith('user-1', 3);
    expect(uploadStorageObjectMock).toHaveBeenCalledWith(
      expect.stringMatching(/^studio-audio\/nb-1\/out-1\.wav$/),
      expect.any(Buffer),
      'audio/wav',
    );
    expect(bOk.output.audioUrl).toContain('studio-audio');

    // Now force error after reservation with forceRegenerate
    generateAudioOverviewMock.mockRejectedValueOnce(new Error('TTS timeout'));
    reservePointsMock.mockResolvedValueOnce({
      ok: true,
      reservation: { amount: 3, spentDaily: 3, spentBonus: 0, balance: { totalPoints: 27 } },
    });

    const rFail = await POST(
      new Request('http://localhost/api/studio/generate', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: 'nb-1', type: 'audio', forceRegenerate: true }),
      }),
    );
    expect(rFail.status).toBe(500);
    expect(refundReservedPointsMock).toHaveBeenCalledWith('user-1', expect.objectContaining({ amount: 3 }));
    expect(state.notebookData?.studioLock).toBeNull();
  });

  it('lists studio outputs via GET with signed audio URL refresh', async () => {
    state.outputs = [
      {
        id: 'out-audio',
        data: {
          id: 'out-audio',
          type: 'audio',
          title: 'Podcast Graf',
          sourceIds: ['src-1'],
          sourceTitles: ['Slide Pertemuan 1'],
          sourceSignature: 'sig-1',
          dialogue: [{ speaker: 'Raka', text: 'Halo', startRatio: 0, endRatio: 1 }],
          audioPath: 'studio-audio/nb-1/out-audio.wav',
          pointsUsed: 3,
          createdBy: 'user-1',
          createdByName: 'Budi',
          createdAt: { toMillis: () => 1700000000000 },
        },
      },
    ];

    const { GET } = await import('../generate/route');
    verifyAuthTokenMock.mockResolvedValueOnce(null);
    const r401 = await GET(new Request('http://localhost/api/studio/generate?notebookId=nb-1'));
    expect(r401.status).toBe(401);

    const rOk = await GET(
      new Request('http://localhost/api/studio/generate?notebookId=nb-1', {
        headers: { Authorization: 'Bearer tok' },
      }),
    );
    expect(rOk.status).toBe(200);
    const body = await rOk.json();
    expect(body.outputs).toHaveLength(1);
    expect(body.outputs[0].audioUrl).toContain('studio-audio');
  });

  it('deletes studio output and cleans up studio-audio WAV object', async () => {
    state.outputs = [
      {
        id: 'out-del',
        data: {
          id: 'out-del',
          type: 'audio',
          createdBy: 'user-1',
          audioPath: 'studio-audio/nb-1/out-del.wav',
        },
      },
    ];

    const { DELETE } = await import('../[outputId]/route');
    const rDel = await DELETE(
      new Request('http://localhost/api/studio/out-del?notebookId=nb-1', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer tok' },
      }),
      { params: Promise.resolve({ outputId: 'out-del' }) },
    );

    expect(rDel.status).toBe(200);
    expect(state.deletedOutputIds).toEqual(['out-del']);
    expect(deleteStorageObjectsMock).toHaveBeenCalledWith(['studio-audio/nb-1/out-del.wav']);
  });
});
