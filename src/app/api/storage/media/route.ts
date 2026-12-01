import { NextResponse } from 'next/server';
import {
  downloadStorageObject,
  SupabaseStorageError,
  verifyMediaPathSignature,
} from '@/lib/supabase/storage';

export async function GET(req: Request): Promise<NextResponse> {
  const { searchParams } = new URL(req.url);
  const path = searchParams.get('path')?.trim() ?? '';
  const sig = searchParams.get('sig')?.trim() ?? '';

  if (!verifyMediaPathSignature(path, sig)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const cacheControl = path.startsWith('studio-audio/')
    ? 'private, max-age=3600'
    : 'public, max-age=31536000, immutable';

  const rangeHeader = req.headers.get('range');
  const requestedRange =
    rangeHeader && /^bytes=(\d*)-(\d*)$/.test(rangeHeader.split(',')[0]?.trim() ?? '')
      ? rangeHeader.split(',')[0].trim()
      : undefined;

  try {
    const obj = await downloadStorageObject(path, undefined, requestedRange);

    if (obj.status === 206 && obj.contentRange) {
      return new NextResponse(new Uint8Array(obj.buffer), {
        status: 206,
        headers: {
          'Content-Type': obj.contentType,
          'Content-Length': String(obj.buffer.byteLength),
          'Content-Range': obj.contentRange,
          'Accept-Ranges': 'bytes',
          'Cache-Control': cacheControl,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const total = obj.buffer.byteLength;
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const spec = rangeHeader.slice('bytes='.length).split(',')[0]?.trim() ?? '';
      const match = /^(\d*)-(\d*)$/.exec(spec);
      if (!match || (!match[1] && !match[2])) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
        });
      }

      let start: number;
      let end: number;
      if (!match[1]) {
        const suffix = Number(match[2]);
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      }

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
        });
      }

      const slice = obj.buffer.subarray(start, end + 1);
      return new NextResponse(new Uint8Array(slice), {
        status: 206,
        headers: {
          'Content-Type': obj.contentType,
          'Content-Length': String(slice.byteLength),
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': cacheControl,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return new NextResponse(new Uint8Array(obj.buffer), {
      status: 200,
      headers: {
        'Content-Type': obj.contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    const status = err instanceof SupabaseStorageError ? err.status : 404;
    return NextResponse.json(
      { error: 'Media tidak ditemukan.' },
      { status: status === 404 ? 404 : status === 416 ? 416 : 502 },
    );
  }
}
