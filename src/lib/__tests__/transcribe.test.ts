import { describe, expect, it, vi } from 'vitest';
import { MAX_SOURCE_FILE_SIZE_BYTES } from '../../types';
import {
  assertWithinSourceSizeLimit,
  chunkExtractedText,
  detectSourceType,
  estimateMediaDurationSeconds,
  extractSourceFromFile,
  extractSourceFromUrl,
  normalizeExtractedText,
} from '../sources/transcribe';

describe('source transcription & extraction helpers', () => {
  it('enforces the 10 MB upload cap and rejects empty buffers', () => {
    expect(MAX_SOURCE_FILE_SIZE_BYTES).toBe(10 * 1024 * 1024);
    expect(() => assertWithinSourceSizeLimit(0)).toThrow(/kosong/i);
    expect(() =>
      assertWithinSourceSizeLimit(MAX_SOURCE_FILE_SIZE_BYTES),
    ).not.toThrow();
    expect(() =>
      assertWithinSourceSizeLimit(MAX_SOURCE_FILE_SIZE_BYTES + 1),
    ).toThrow(/10 MB/);
  });

  it('detects canonical SourceType across formats', () => {
    expect(detectSourceType('application/pdf', 'bab1.pdf')).toBe('pdf');
    expect(
      detectSourceType(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'catatan.docx',
      ),
    ).toBe('docx');
    expect(detectSourceType('audio/mpeg', 'kuliah.mp3')).toBe('mp3');
    expect(detectSourceType('audio/wav', 'rekaman.wav')).toBe('audio');
    expect(detectSourceType('video/mp4', 'demo.mp4')).toBe('video');
    expect(detectSourceType('image/png', 'slide.png')).toBe('text');
    expect(detectSourceType('text/plain', 'ringkasan.txt')).toBe('text');
    expect(detectSourceType('', '', 'https://example.com/artikel')).toBe('url');
  });

  it('normalizes whitespace and chunks long extracted text cleanly', () => {
    const normalized = normalizeExtractedText('Baris 1   \r\n\r\n\r\n\r\nBaris 2  ');
    expect(normalized).toBe('Baris 1\n\nBaris 2');

    const longText = Array.from({ length: 30 }, (_, idx) => `Paragraf ${idx}: `.padEnd(100, 'a')).join('\n\n');
    const chunks = chunkExtractedText(longText, 500, 50);
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(500);
    }
  });

  it('extracts plain UTF-8 text files without external calls', async () => {
    const result = await extractSourceFromFile({
      buffer: Buffer.from('# Catatan Kuliah\n\nIni materi penting.\n', 'utf8'),
      mimeType: 'text/markdown',
      fileName: 'catatan.md',
    });

    expect(result.sourceType).toBe('text');
    expect(result.content).toBe('# Catatan Kuliah\n\nIni materi penting.');
    expect(result.contentChunks).toHaveLength(1);
    expect(result.metadata.fileSize).toBeGreaterThan(0);
  });

  it('uses pdf-parse text when present without calling AI transcription', async () => {
    const transcribeBinary = vi.fn();
    const result = await extractSourceFromFile(
      {
        buffer: Buffer.from('%PDF-mock'),
        mimeType: 'application/pdf',
        fileName: 'modul.pdf',
      },
      {
        parsePdf: async () => ({ text: 'Materi PDF Bab 1', numpages: 12 }),
        transcribeBinary,
      },
    );

    expect(result.sourceType).toBe('pdf');
    expect(result.content).toBe('Materi PDF Bab 1');
    expect(result.metadata.pageCount).toBe(12);
    expect(transcribeBinary).not.toHaveBeenCalled();
  });

  it('falls back to AI text extraction on scanned PDFs with empty text layer', async () => {
    const transcribeBinary = vi.fn(async () => 'Hasil OCR Slide Scan');
    const result = await extractSourceFromFile(
      {
        buffer: Buffer.from('%PDF-scanned'),
        mimeType: 'application/pdf',
        fileName: 'scan.pdf',
      },
      {
        parsePdf: async () => ({ text: '   \n\n ', numpages: 5 }),
        transcribeBinary,
      },
    );

    expect(transcribeBinary).toHaveBeenCalledOnce();
    expect(result.sourceType).toBe('pdf');
    expect(result.content).toBe('Hasil OCR Slide Scan');
    expect(result.metadata.pageCount).toBe(5);
  });

  it('extracts DOCX, audio, and image uploads to text-only output', async () => {
    const docxResult = await extractSourceFromFile(
      {
        buffer: Buffer.from('mock-docx'),
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileName: 'resume.docx',
      },
      { parseDocx: async () => 'Ringkasan DOCX lengkap' },
    );
    expect(docxResult.sourceType).toBe('docx');
    expect(docxResult.content).toBe('Ringkasan DOCX lengkap');

    const audioResult = await extractSourceFromFile(
      {
        buffer: Buffer.from('mock-mp3'),
        mimeType: 'audio/mpeg',
        fileName: 'rekaman.mp3',
      },
      { transcribeBinary: async () => 'Transkrip kuliah pertemuan 3' },
    );
    expect(audioResult.sourceType).toBe('mp3');
    expect(audioResult.content).toBe('Transkrip kuliah pertemuan 3');

    const imgResult = await extractSourceFromFile(
      {
        buffer: Buffer.from('mock-png'),
        mimeType: 'image/png',
        fileName: 'papan-tulis.png',
      },
      { transcribeBinary: async () => 'Rumus E = mc^2' },
    );
    expect(imgResult.sourceType).toBe('text');
    expect(imgResult.content).toBe('Rumus E = mc^2');
  });

  it('rejects extraction when resulting text is empty', async () => {
    await expect(
      extractSourceFromFile(
        {
          buffer: Buffer.from('   \n  ', 'utf8'),
          mimeType: 'text/plain',
          fileName: 'kosong.txt',
        },
      ),
    ).rejects.toThrow(/Tidak ada teks/i);
  });

  it('validates URLs against local SSRF hosts and supports Firecrawl + HTML fallback', async () => {
    await expect(
      extractSourceFromUrl('http://localhost:3000/secret'),
    ).rejects.toThrow(/lokal tidak diizinkan/i);
    await expect(
      extractSourceFromUrl('http://127.0.0.1/admin'),
    ).rejects.toThrow(/lokal tidak diizinkan/i);

    const scraped = await extractSourceFromUrl('https://kampus.ac.id/materi', {
      scrapeUrl: async () => '# Judul Artikel\n\nIsi artikel kuliah.',
    });
    expect(scraped.sourceType).toBe('url');
    expect(scraped.metadata.domain).toBe('kampus.ac.id');
    expect(scraped.content).toContain('Isi artikel kuliah.');

    const fallback = await extractSourceFromUrl('https://kampus.ac.id/html', {
      scrapeUrl: async () => '',
      fetchHtml: async () => 'Paragraf hasil fetch HTML',
    });
    expect(fallback.content).toBe('Paragraf hasil fetch HTML');

    await expect(
      extractSourceFromUrl('http://100.64.0.1/internal'),
    ).rejects.toThrow(/tidak diizinkan/i);
    await expect(
      extractSourceFromUrl('http://[fd::1]/'),
    ).rejects.toThrow(/tidak diizinkan/i);
    await expect(
      extractSourceFromUrl('http://metadata.google.internal/computeMetadata/v1/'),
    ).rejects.toThrow(/tidak diizinkan/i);
  });

  it('bounds large 600 KB plain text sources cleanly under Firestore limits and reads WAV duration', async () => {
    const bigText = 'Materi kuliah penting untuk ujian akhir. '.repeat(15_000);
    const out = await extractSourceFromFile({
      buffer: Buffer.from(bigText, 'utf8'),
      mimeType: 'text/plain',
      fileName: 'besar.txt',
    });
    const combinedBytes =
      Buffer.byteLength(out.content, 'utf8') +
      out.contentChunks.reduce((sum, c) => sum + Buffer.byteLength(c, 'utf8'), 0);
    expect(combinedBytes).toBeLessThan(450 * 1024);

    // Minimal valid RIFF/WAVE header: byteRate = 16000 B/s, data size = 320000 B => 20s
    const wav = Buffer.alloc(44);
    wav.write('RIFF', 0, 'ascii');
    wav.writeUInt32LE(320036, 4);
    wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii');
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(320000, 40);
    expect(estimateMediaDurationSeconds(wav, 'audio/wav', 'test.wav')).toBe(20);
  });
});
