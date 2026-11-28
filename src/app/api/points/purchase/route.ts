import { NextResponse } from 'next/server';
import { applyPointPackage } from '@/lib/firebase/admin-points';
import { verifyAuthToken } from '@/lib/firebase/verify-token';
import { POINT_PACKAGES } from '@/lib/points';
import type { PointPackageId } from '@/types';

function isPointPackageId(value: unknown): value is PointPackageId {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(POINT_PACKAGES, value)
  );
}

export async function POST(req: Request): Promise<NextResponse> {
  const auth = await verifyAuthToken(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: 'Body JSON tidak valid.' },
      { status: 400 }
    );
  }

  const packageId =
    typeof body === 'object' && body !== null && 'packageId' in body
      ? (body as { packageId: unknown }).packageId
      : undefined;

  if (!isPointPackageId(packageId)) {
    return NextResponse.json(
      { error: 'Paket poin tidak valid.' },
      { status: 400 }
    );
  }

  try {
    const balance = await applyPointPackage(auth.uid, packageId);
    return NextResponse.json(
      {
        ok: true,
        simulated: true,
        packageId,
        balance,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('tidak ditemukan')) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    console.error('[POST /api/points/purchase]', error);
    return NextResponse.json(
      { error: 'Gagal memproses simulasi pembelian paket.' },
      { status: 500 }
    );
  }
}
