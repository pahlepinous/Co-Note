import { lookup } from 'node:dns/promises';
import FirecrawlApp from '@mendable/firecrawl-js';
import {
  GoogleGenAI,
  createPartFromUri,
  createUserContent,
} from '@google/genai';
import { MAX_SOURCE_FILE_SIZE_BYTES, type SourceType } from '../../types';

const INLINE_MEDIA_LIMIT_BYTES = 10 * 1024 * 1024;
const DEFAULT_TRANSCRIBE_MODEL = 'gemini-4-hydrogen';
const FILE_POLL_DELAY_MS = 1500;
const MAX_FILE_POLL_ATTEMPTS = 20;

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

/** Validates that uploaded source payload stays within the 50 MB hard cap. */
export function assertWithinSourceSizeLimit(fileSize: number): void {
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    throw new Error('File sumber kosong dan tidak memiliki isi.');
  }
  if (fileSize > MAX_SOURCE_FILE_SIZE_BYTES) {
    throw new Error('Ukuran file melebihi batas maksimal 50 MB.');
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
  const model = process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL;
  const effectiveMime = params.mimeType.trim() || 'application/octet-stream';

  if (params.buffer.byteLength <= INLINE_MEDIA_LIMIT_BYTES) {
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          inlineData: {
            data: params.buffer.toString('base64'),
            mimeType: effectiveMime,
          },
        },
        params.prompt,
      ],
    });
    return response.text ?? '';
  }

  const uploaded = await ai.files.upload({
    file: new Blob([new Uint8Array(params.buffer)], { type: effectiveMime }),
    config: { mimeType: effectiveMime },
  });

  try {
    let activeFile = uploaded;
    let attempts = 0;
    while (
      activeFile.state === 'PROCESSING' &&
      activeFile.name &&
      attempts < MAX_FILE_POLL_ATTEMPTS
    ) {
      await new Promise((resolve) => setTimeout(resolve, FILE_POLL_DELAY_MS));
      activeFile = await ai.files.get({ name: activeFile.name });
      attempts += 1;
    }

    if (activeFile.state === 'FAILED' || !activeFile.uri) {
      throw new Error('Gagal memproses file media untuk transkripsi.');
    }

    const response = await ai.models.generateContent({
      model,
      contents: createUserContent([
        createPartFromUri(activeFile.uri, activeFile.mimeType ?? effectiveMime),
        params.prompt,
      ]),
    });
    return response.text ?? '';
  } finally {
    if (uploaded.name) {
      await ai.files.delete({ name: uploaded.name }).catch(() => undefined);
    }
  }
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
  const result = await app.scrapeUrl(url, { formats: ['markdown'] });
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
  const raw = await response.text();
  return stripHtmlToText(raw);
}

function isDisallowedIpOrHost(hostOrIp: string): boolean {
  const raw = hostOrIp.toLowerCase().replace(/^\[|\]$/g, '');
  const host = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host) ||
    host.endsWith('.local')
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
 * Extracts text-only study content from any uploaded file up to 50 MB.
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

  const content = normalizeExtractedText(rawText);
  if (!content) {
    throw new Error('Tidak ada teks yang dapat diekstrak dari file ini.');
  }

  const contentChunks = chunkExtractedText(content);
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

  const content = normalizeExtractedText(rawText);
  if (!content) {
    throw new Error('Konten teks tidak ditemukan pada URL tersebut.');
  }

  return {
    sourceType: 'url',
    content,
    contentChunks: chunkExtractedText(content),
    metadata: {
      fileSize: Buffer.byteLength(content, 'utf8'),
      domain: parsed.hostname,
    },
  };
}
