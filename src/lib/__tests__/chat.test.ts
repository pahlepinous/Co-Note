import { describe, expect, it } from 'vitest';
import {
  buildChatCacheKey,
  buildGroundedSystemInstruction,
  extractUsedCitations,
  normalizeAnswerCitations,
  selectRelevantSnippets,
  type SourceContextItem,
} from '../ai/chat';

const SAMPLE_SOURCES: SourceContextItem[] = [
  {
    id: 'src-a',
    title: 'Modul-Glikolisis.pdf',
    type: 'pdf',
    content: 'Glikolisis mengubah glukosa menjadi piruvat dengan bantuan enzim heksokinase.',
    contentChunks: [
      'Pengantar metabolisme sel secara umum.',
      'Glikolisis mengubah glukosa menjadi piruvat dengan bantuan enzim heksokinase dan ATP.',
    ],
  },
  {
    id: 'src-b',
    title: 'Kuliah-Biokimia.mp3',
    type: 'mp3',
    content: 'Fosforilasi glukosa mencegah molekul keluar melewati membran sel.',
    contentChunks: [
      'Fosforilasi glukosa membentuk glukosa-6-fosfat yang bermuatan negatif sehingga tertahan di dalam sel.',
    ],
  },
];

describe('grounded AI chat helpers', () => {
  it('builds deterministic cache keys regardless of source array ordering and spacing', () => {
    const key1 = buildChatCacheKey('  Apa   peran Heksokinase? ', [
      { id: 'src-b' },
      { id: 'src-a' },
    ]);
    const key2 = buildChatCacheKey('apa peran heksokinase?', [
      { id: 'src-a' },
      { id: 'src-b' },
    ]);
    const keyDifferentSource = buildChatCacheKey('apa peran heksokinase?', [
      { id: 'src-a' },
    ]);

    expect(key1).toBe(key2);
    expect(key1).not.toBe(keyDifferentSource);
    expect(key1).toMatch(/^[a-f0-9]{64}$/);
  });

  it('selects balanced relevant snippets across checked sources', () => {
    const snippets = selectRelevantSnippets(
      'Bagaimana peran heksokinase pada fosforilasi glukosa?',
      SAMPLE_SOURCES,
      4,
    );

    expect(snippets.length).toBeGreaterThanOrEqual(2);
    const sourceIds = new Set(snippets.map((s) => s.sourceId));
    expect(sourceIds.has('src-a')).toBe(true);
    expect(sourceIds.has('src-b')).toBe(true);
    expect(snippets[0].citationNumber).toBe(1);
  });

  it('builds grounded instructions without exposing model names or point costs', () => {
    const snippets = selectRelevantSnippets('heksokinase', SAMPLE_SOURCES, 2);
    const prompt = buildGroundedSystemInstruction(snippets);

    expect(prompt).toContain('[1]');
    expect(prompt).toContain('Modul-Glikolisis.pdf');
    expect(prompt).toContain('Dilarang menyebut nama model AI');
    expect(prompt.toLowerCase()).not.toContain('gemini');
  });

  it('extracts deduplicated citations and renumbers out-of-order inline markers sequentially', () => {
    const snippets = selectRelevantSnippets('glukosa', SAMPLE_SOURCES, 3);
    expect(snippets.length).toBeGreaterThanOrEqual(3);

    const { answer, citations } = normalizeAnswerCitations(
      'Senyawa terjebak [3], diawali heksokinase [1], lalu diulang [3] dan diabaikan [99].',
      snippets,
    );

    expect(answer).toBe(
      'Senyawa terjebak [1], diawali heksokinase [2], lalu diulang [1] dan diabaikan [99].',
    );
    expect(citations).toHaveLength(2);
    expect(citations[0].chunkIndex).toBe(snippets[2].chunkIndex);
    expect(citations[1].chunkIndex).toBe(snippets[0].chunkIndex);

    const legacy = extractUsedCitations('Info [1] dan [2].', snippets);
    expect(legacy).toHaveLength(2);
  });
});
