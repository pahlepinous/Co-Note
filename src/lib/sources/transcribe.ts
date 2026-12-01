import { lookup } from 'node:dns/promises';
import FirecrawlApp from '@mendable/firecrawl-js';
import { GoogleGenAI } from '@google/genai';
import { callGeminiWithFallback } from '@/lib/ai/gemini-client';
import {
  MAX_SOURCE_FILE_SIZE_BYTES,
  MAX_SOURCE_FILE_SIZE_MB,
  type SourceType,
} from '../../types';

const MAX_HTML_DOWNLOAD_BYTES = 2 * 1024 * 1024;
const FIRECRAWL_TIMEOUT_MS = 20_000;
// Keep content + overlapping contentChunks safely under Firestore's 1 MiB doc limit (< 450 KB total).
const MAX_STORED_TEXT_BYTES = 200_000;
const DEFAULT_TRANSCRIBE_MODEL = 'gemini-4-hydrogen';
const DEFAULT_TRANSCRIBE_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export interface ExtractFileInput {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}

export interface ExtractedSourcePayload {
  sourceType: SourceType;
  content: string;
  contentChunks: string[];
  metadata: {
    fileSize: number;
    mimeType?: string;
    pageCount?: number;
    duration?: number;
    domain?: string;
  };
}

export interface TranscribeDeps {
  parsePdf?: (buffer: Buffer) => Promise<{ text: string; numpages?: number }>;
  parseDocx?: (buffer: Buffer) => Promise<string>;
  transcribeBinary?: (params: {
    buffer: Buffer;
    mimeType: string;
    prompt: string;
  }) => Promise<string>;
  scrapeUrl?: (url: string) => Promise<string>;
  fetchHtml?: (url: string) => Promise<string>;
}

const PLAIN_TEXT_MIME_PREFIXES = ['text/'];
const PLAIN_TEXT_MIMES = new Set([
  'application/json',
  'application/xml',
  'application/csv',
]);
const PLAIN_TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'csv', 'json', 'log']);
const AUDIO_EXTS = new Set(['wav', 'm4a', 'ogg', 'flac', 'aac', 'opus']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'mkv', 'avi', 'webm']);

function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase().trim() : '';
}

/** Validates that uploaded source payload stays within the configured upload cap. */
export function assertWithinSourceSizeLimit(fileSize: number): void {
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    throw new Error('File sumber kosong dan tidak memiliki isi.');
  }
  if (fileSize > MAX_SOURCE_FILE_SIZE_BYTES) {
    throw new Error(
      `Ukuran file melebihi batas maksimal ${MAX_SOURCE_FILE_SIZE_MB} MB.`,
    );
  }
}

/** Detects CoNote's canonical SourceType from MIME type, filename, or URL. */
export function detectSourceType(
  mimeType?: string,
  fileName?: string,
  originalUrl?: string | null,
): SourceType {
  if (originalUrl && originalUrl.trim().length > 0) {
    return 'url';
  }

  const mime = (mimeType ?? '').toLowerCase().split(';')[0].trim();
  const ext = getFileExtension(fileName ?? '');

  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (
    mime ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mime === 'application/msword' ||
    ext === 'docx'
  ) {
    return 'docx';
  }
  if (mime === 'audio/mpeg' || mime === 'audio/mp3' || ext === 'mp3') {
    return 'mp3';
  }
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';

  return 'text';
}

function isPlainTextSource(mimeType: string, fileName: string): boolean {
  const mime = mimeType.toLowerCase().split(';')[0].trim();
  const ext = getFileExtension(fileName);
  return (
    PLAIN_TEXT_MIMES.has(mime) ||
    PLAIN_TEXT_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) ||
    PLAIN_TEXT_EXTS.has(ext)
  );
}

/** Normalizes extracted/transcribed text into clean UTF-8 paragraphs. */
export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Splits normalized text into overlapping chunks for grounded AI context. */
export function chunkExtractedText(
  text: string,
  maxChars = 1500,
  overlap = 150,
): string[] {
  const clean = normalizeExtractedText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const safeOverlap = Math.min(Math.max(0, overlap), Math.floor(maxChars / 2));
  const chunks: string[] = [];
  let start = 0;

  while (start < clean.length) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      const paragraphBreak = clean.lastIndexOf('\n\n', end);
      const lineBreak = clean.lastIndexOf('\n', end);
      const spaceBreak = clean.lastIndexOf(' ', end);
      const boundary = Math.max(paragraphBreak, lineBreak, spaceBreak);
      if (boundary > start + Math.floor(maxChars * 0.4)) {
        end = boundary;
      }
    }

    const slice = clean.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push(slice);
    }

    if (end >= clean.length) break;
    const nextStart = end - safeOverlap;
    start = nextStart > start ? nextStart : end;
  }

  return chunks;
}

function truncateUtf8ToBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const suffix = '\n\n[...teks dipotong agar sesuai kapasitas catatan...]';
  const budget = Math.max(256, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  let sliced = Buffer.from(text, 'utf8').subarray(0, budget).toString('utf8');
  sliced = sliced.replace(/\uFFFD+$/, '');
  const breakIdx = Math.max(sliced.lastIndexOf('\n\n'), sliced.lastIndexOf(' '));
  if (breakIdx > sliced.length * 0.6) {
    sliced = sliced.slice(0, breakIdx);
  }
  return `${sliced.trimEnd()}${suffix}`;
}

function buildBoundedTextPayload(rawContent: string): {
  content: string;
  contentChunks: string[];
} {
  const content = truncateUtf8ToBytes(rawContent, MAX_STORED_TEXT_BYTES);
  return {
    content,
    contentChunks: chunkExtractedText(content),
  };
}

const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_RATES_V1 = [44100, 48000, 32000, 0];

/**
 * Estimates container duration in seconds from WAV/MP4/OGG/MP3 headers so
 * clients cannot bypass >50m audio/video billing by sending durationSeconds: 0.
 */
export function estimateMediaDurationSeconds(
  buffer: Buffer,
  mimeType: string,
  fileName: string,
): number | null {
  const sourceType = detectSourceType(mimeType, fileName, null);
  if (sourceType !== 'audio' && sourceType !== 'video' && sourceType !== 'mp3') {
    return null;
  }
  if (buffer.byteLength < 16) return null;

  // WAV (RIFF....WAVE)
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') {
    let offset = 12;
    let byteRate = 0;
    let dataSize = 0;
    while (offset + 8 <= buffer.byteLength) {
      const id = buffer.toString('ascii', offset, offset + 4);
      const size = buffer.readUInt32LE(offset + 4);
      if (id === 'fmt ' && offset + 20 <= buffer.byteLength) {
        byteRate = buffer.readUInt32LE(offset + 16);
      } else if (id === 'data') {
        dataSize = size;
      }
      offset += 8 + size + (size % 2);
    }
    if (byteRate > 0 && dataSize > 0) {
      return Math.ceil(dataSize / byteRate);
    }
  }

  // ISO-BMFF MP4/M4A/MOV mvhd atom
  const mvhdIdx = buffer.indexOf('mvhd');
  if (mvhdIdx >= 4 && mvhdIdx + 24 <= buffer.byteLength) {
    const version = buffer.readUInt8(mvhdIdx + 4);
    if (version === 0) {
      const timescale = buffer.readUInt32BE(mvhdIdx + 16);
      const duration = buffer.readUInt32BE(mvhdIdx + 20);
      if (timescale > 0 && duration > 0) {
        return Math.ceil(duration / timescale);
      }
    }
  }

  // OGG Opus: last OggS page granule position at 48kHz
  if (buffer.toString('ascii', 0, 4) === 'OggS' && buffer.includes('OpusHead')) {
    const lastPage = buffer.lastIndexOf('OggS');
    if (lastPage >= 0 && lastPage + 14 <= buffer.byteLength) {
      const granuleLo = buffer.readUInt32LE(lastPage + 6);
      const granuleHi = buffer.readUInt32LE(lastPage + 10);
      const totalSamples = granuleHi * 0x1_0000_0000 + granuleLo;
      if (Number.isFinite(totalSamples) && totalSamples > 0) {
        return Math.ceil(totalSamples / 48_000);
      }
    }
  }

  // MP3 MPEG-1 Layer III frame bitrate fallback (CBR / header bitrate)
  if (sourceType === 'mp3') {
    let start = 0;
    if (buffer.toString('ascii', 0, 3) === 'ID3' && buffer.byteLength >= 10) {
      const tagSize =
        ((buffer[6] & 0x7f) << 21) |
        ((buffer[7] & 0x7f) << 14) |
        ((buffer[8] & 0x7f) << 7) |
        (buffer[9] & 0x7f);
      start = Math.min(buffer.byteLength, 10 + tagSize);
    }
    const scanLimit = Math.min(buffer.byteLength - 4, start + 4096);
    for (let i = start; i <= scanLimit; i++) {
      if (buffer[i] === 0xff && (buffer[i + 1] & 0xe0) === 0xe0) {
        const versionBits = (buffer[i + 1] >> 3) & 0x03;
        const layerBits = (buffer[i + 1] >> 1) & 0x03;
        const bitrateIdx = (buffer[i + 2] >> 4) & 0x0f;
        const rateIdx = (buffer[i + 2] >> 2) & 0x03;
        if (versionBits === 3 && layerBits === 1 && bitrateIdx > 0 && bitrateIdx < 15 && rateIdx < 3) {
          const kbps = MP3_BITRATES_V1_L3[bitrateIdx];
          if (kbps > 0 && MP3_RATES_V1[rateIdx] > 0) {
            return Math.ceil(((buffer.byteLength - start) * 8) / (kbps * 1000));
          }
        }
      }
    }
  }

  return null;
}

function resolveTranscribePrompt(
  sourceType: SourceType,
  mimeType: string,
): string {
  if (sourceType === 'mp3' || sourceType === 'audio' || sourceType === 'video') {
    return (
      'Transkripsikan seluruh isi percakapan atau materi perkuliahan pada file audio/video ini menjadi teks saja secara akurat dalam bahasa aslinya. ' +
      'Rapikan tanda baca dan pisahkan paragraf per topik penting tanpa menambahkan komentar atau opini di luar isi materi.'
    );
  }
  if (mimeType.startsWith('image/') || sourceType === 'pdf') {
    return (
      'Ekstrak seluruh teks, catatan, rumus, dan poin penting yang terlihat pada dokumen atau gambar ini menjadi teks terstruktur (Markdown polos). ' +
      'Jangan mengarang informasi di luar isi dokumen.'
    );
  }
  return 'Ekstrak seluruh isi teks yang dapat dibaca dari file ini secara lengkap dan akurat tanpa komentar tambahan.';
}

async function defaultParsePdf(
  buffer: Buffer,
): Promise<{ text: string; numpages?: number }> {
  const pdfMod = await import('pdf-parse');
  const parser = (
    (pdfMod as unknown as { default?: (b: Buffer) => Promise<{ text: string; numpages?: number }> })
      .default ?? (pdfMod as unknown as (b: Buffer) => Promise<{ text: string; numpages?: number }>)
  );
  return parser(buffer);
}

async function defaultParseDocx(buffer: Buffer): Promise<string> {
  const mammothMod = (await import('mammoth')) as unknown as {
    extractRawText: (input: { buffer: Buffer }) => Promise<{ value: string }>;
    default?: {
      extractRawText: (input: { buffer: Buffer }) => Promise<{ value: string }>;
    };
  };
  const extractor = mammothMod.extractRawText ?? mammothMod.default?.extractRawText;
  if (!extractor) {
    throw new Error('Parser DOCX tidak tersedia.');
  }
  const result = await extractor({ buffer });
  return result.value ?? '';
}

async function defaultTranscribeBinary(params: {
  buffer: Buffer;
  mimeType: string;
  prompt: string;
}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi di server.');
  }

  const ai = new GoogleGenAI({ apiKey });
  const primaryModel = process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL;
  const fallbackModel =
    process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL?.trim() || DEFAULT_TRANSCRIBE_FALLBACK_MODEL;
  const effectiveMime = params.mimeType.trim() || 'application/octet-stream';

  const response = await callGeminiWithFallback(
    [primaryModel, fallbackModel],
    (model, abortSignal) =>
      ai.models.generateContent({
        model,
        config: { abortSignal },
        contents: [
          {
            inlineData: {
              data: params.buffer.toString('base64'),
              mimeType: effectiveMime,
            },
          },
          params.prompt,
        ],
      }),
  );
  return response.text ?? '';
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|section|article|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

async function defaultScrapeUrl(url: string): Promise<string> {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) return '';
  const app = new FirecrawlApp({ apiKey });
  const result = await Promise.race([
    app.scrapeUrl(url, { formats: ['markdown'], timeout: FIRECRAWL_TIMEOUT_MS }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Firecrawl timeout')), FIRECRAWL_TIMEOUT_MS + 1000),
    ),
  ]);
  if ('success' in result && result.success && typeof result.markdown === 'string') {
    return result.markdown;
  }
  return '';
}

async function defaultFetchHtml(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'CoNote-StudyBot/1.0' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new Error(`Halaman gagal diakses (HTTP ${response.status}).`);
  }
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_HTML_DOWNLOAD_BYTES) {
    throw new Error('Ukuran halaman web melebihi batas maksimal 2 MB.');
  }

  let raw = '';
  if (!response.body) {
    raw = await response.text();
  } else {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_HTML_DOWNLOAD_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new Error('Ukuran halaman web melebihi batas maksimal 2 MB.');
        }
        chunks.push(value);
      }
    }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  return stripHtmlToText(raw);
}

function isDisallowedIpOrHost(hostOrIp: string): boolean {
  const raw = hostOrIp.toLowerCase().replace(/^\[|\]$/g, '');
  const host = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.startsWith('0.') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('192.0.0.') ||
    host.startsWith('169.254.') ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^198\.1[89]\./.test(host) ||
    /^(22[4-9]|23\d|24\d|25[0-5])\./.test(host) ||
    /^f[cd][0-9a-f]{0,2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]{0,2}:/i.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  );
}

async function assertPublicDestination(hostname: string): Promise<void> {
  if (isDisallowedIpOrHost(hostname)) {
    throw new Error('Alamat URL internal atau lokal tidak diizinkan.');
  }
  try {
    const records = await lookup(hostname, { all: true });
    for (const record of records) {
      if (isDisallowedIpOrHost(record.address)) {
        throw new Error('Alamat IP tujuan mengarah ke jaringan privat atau lokal.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('jaringan privat')) {
      throw err;
    }
    throw new Error('Domain URL tidak dapat diresolusi.');
  }
}

/**
 * Extracts text-only study content from any uploaded file up to the upload cap.
 * Falls back to AI transcription for scanned PDFs, audio, video, and images.
 */
export async function extractSourceFromFile(
  input: ExtractFileInput,
  deps: TranscribeDeps = {},
): Promise<ExtractedSourcePayload> {
  const fileSize = input.buffer.byteLength;
  assertWithinSourceSizeLimit(fileSize);

  const sourceType = detectSourceType(input.mimeType, input.fileName, null);
  const effectiveMime =
    input.mimeType.trim() ||
    (sourceType === 'pdf' ? 'application/pdf' : 'application/octet-stream');

  let rawText = '';
  let pageCount: number | undefined;

  if (sourceType === 'pdf') {
    const parsePdf = deps.parsePdf ?? defaultParsePdf;
    const parsed = await parsePdf(input.buffer);
    pageCount = parsed.numpages;
    rawText = normalizeExtractedText(parsed.text ?? '');

    if (!rawText) {
      const transcribeBinary = deps.transcribeBinary ?? defaultTranscribeBinary;
      rawText = await transcribeBinary({
        buffer: input.buffer,
        mimeType: 'application/pdf',
        prompt: resolveTranscribePrompt('pdf', 'application/pdf'),
      });
    }
  } else if (sourceType === 'docx') {
    const parseDocx = deps.parseDocx ?? defaultParseDocx;
    rawText = await parseDocx(input.buffer);
  } else if (isPlainTextSource(effectiveMime, input.fileName)) {
    rawText = input.buffer.toString('utf8');
  } else {
    const transcribeBinary = deps.transcribeBinary ?? defaultTranscribeBinary;
    rawText = await transcribeBinary({
      buffer: input.buffer,
      mimeType: effectiveMime,
      prompt: resolveTranscribePrompt(sourceType, effectiveMime),
    });
  }

  const normalized = normalizeExtractedText(rawText);
  if (!normalized) {
    throw new Error('Tidak ada teks yang dapat diekstrak dari file ini.');
  }

  const { content, contentChunks } = buildBoundedTextPayload(normalized);
  const metadata: ExtractedSourcePayload['metadata'] = {
    fileSize,
    mimeType: effectiveMime,
  };
  if (typeof pageCount === 'number' && pageCount > 0) {
    metadata.pageCount = pageCount;
  }

  return { sourceType, content, contentChunks, metadata };
}

/** Extracts text-only study content from a public HTTP/HTTPS web URL. */
export async function extractSourceFromUrl(
  rawUrl: string,
  deps: TranscribeDeps = {},
): Promise<ExtractedSourcePayload> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Format URL tidak valid.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL harus menggunakan protokol http atau https.');
  }
  if (isDisallowedIpOrHost(parsed.hostname)) {
    throw new Error('Alamat URL internal atau lokal tidak diizinkan.');
  }

  const hasInjectedTransport = Boolean(deps.scrapeUrl || deps.fetchHtml);
  if (!hasInjectedTransport) {
    await assertPublicDestination(parsed.hostname);
  }

  const scrapeUrl = deps.scrapeUrl ?? defaultScrapeUrl;
  const fetchHtml = deps.fetchHtml ?? defaultFetchHtml;

  let rawText = '';
  try {
    rawText = await scrapeUrl(parsed.toString());
  } catch {
    rawText = '';
  }

  if (!normalizeExtractedText(rawText)) {
    rawText = await fetchHtml(parsed.toString());
  }

  const normalized = normalizeExtractedText(rawText);
  if (!normalized) {
    throw new Error('Konten teks tidak ditemukan pada URL tersebut.');
  }

  const { content, contentChunks } = buildBoundedTextPayload(normalized);

  return {
    sourceType: 'url',
    content,
    contentChunks,
    metadata: {
      fileSize: Buffer.byteLength(content, 'utf8'),
      domain: parsed.hostname,
    },
  };
}
