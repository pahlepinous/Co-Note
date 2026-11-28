import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { ensureFreshDailyPoints, timestampToMs } from '@/lib/firebase/admin-points';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import type { PointTransactionType } from '@/types';

interface PointTransactionDto {
  id: string;
  uid: string;
  type: PointTransactionType;
  amount: number;
  bucket: 'daily' | 'bonus' | 'mixed';
  description: string;
  notebookId?: string;
  createdAtMs: number;
}

const RECENT_TRANSACTION_LIMIT = 20;

function isValidTransactionType(value: unknown): value is PointTransactionType {
  return (
    value === 'daily_reset' ||
    value === 'deduct' ||
    value === 'topup' ||
    value === 'subscription'
  );
}

function isValidBucket(value: unknown): value is 'daily' | 'bonus' | 'mixed' {
  return value === 'daily' || value === 'bonus' || value === 'mixed';
}

export async function GET(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const balance = await ensureFreshDailyPoints(auth.uid);
    const snap = await adminDb
      .collection('pointTransactions')
      .where('uid', '==', auth.uid)
      .get();

    const transactions: PointTransactionDto[] = snap.docs
      .map((docSnap) => {
        const data = docSnap.data();
        const item: PointTransactionDto = {
          id: typeof data.id === 'string' ? data.id : docSnap.id,
          uid: typeof data.uid === 'string' ? data.uid : auth.uid,
          type: isValidTransactionType(data.type) ? data.type : 'deduct',
          amount: typeof data.amount === 'number' ? data.amount : 0,
          bucket: isValidBucket(data.bucket) ? data.bucket : 'daily',
          description:
            typeof data.description === 'string' ? data.description : '',
          createdAtMs: timestampToMs(data.createdAt) ?? 0,
        };
        if (typeof data.notebookId === 'string' && data.notebookId.length > 0) {
          item.notebookId = data.notebookId;
        }
        return item;
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, RECENT_TRANSACTION_LIMIT);

    return NextResponse.json(
      { balance, transactions },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('tidak ditemukan')) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    console.error('[GET /api/points]', error);
    return NextResponse.json(
      { error: 'Gagal memuat saldo poin.' },
      { status: 500 }
    );
  }
}
