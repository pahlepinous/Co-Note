import { createHash } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type { Citation, SourceType } from '@/types';

const DEFAULT_CHAT_MODEL = 'gemini-4-hydrogen';

export interface SourceContextItem {
  id: string;
  title: string;
  type: SourceType;
  content: string;
  contentChunks: string[];
}

export interface RankedContextSnippet {
  citationNumber: number;
  sourceId: string;
  sourceTitle: string;
  chunkIndex: number;
  text: string;
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface GroundedChatResult {
  answer: string;
  citations: Citation[];
  totalTokens: number;
}

const STOPWORDS = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'pada',
  'dengan',
  'adalah',
  'itu',
  'ini',
  'apa',
  'bagaimana',
  'kenapa',
  'mengapa',
  'siapa',
  'kapan',
  'the',
  'and',
  'for',
  'with',
  'what',
  'how',
  'why',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/i)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

/** Builds a deterministic SHA-256 key scoped by question and selected source IDs. */
export function buildChatCacheKey(
  question: string,
  selectedSources: ReadonlyArray<Pick<SourceContextItem, 'id'>>,
): string {
  const normalizedQuestion = question.trim().toLowerCase().replace(/\s+/g, ' ');
  const sortedIds = selectedSources
    .map((s) => s.id)
    .sort()
    .join(',');
  return createHash('sha256')
    .update(`${sortedIds}::${normalizedQuestion}`)
    .digest('hex');
}

/**
 * Selects the top relevant chunks across checked notebook sources while ensuring
 * balanced coverage across active sources.
 */
export function selectRelevantSnippets(
  question: string,
  sources: ReadonlyArray<SourceContextItem>,
  maxSnippets = 8,
): RankedContextSnippet[] {
  const queryTerms = new Set(tokenize(question));

  interface ScoredCandidate {
    sourceId: string;
    sourceTitle: string;
    chunkIndex: number;
    text: string;
    score: number;
  }

  const allCandidates: ScoredCandidate[] = [];
  const bestPerSource = new Map<string, ScoredCandidate>();

  for (const source of sources) {
    const chunks =
      source.contentChunks.length > 0
        ? source.contentChunks
        : source.content.trim()
          ? [source.content.trim().slice(0, 1500)]
          : [];

    chunks.forEach((chunkText, chunkIndex) => {
      const text = chunkText.trim();
      if (!text) return;
      const lower = text.toLowerCase();
      let score = 0;
      for (const term of queryTerms) {
        if (lower.includes(term)) score += 1;
      }

      const candidate: ScoredCandidate = {
        sourceId: source.id,
        sourceTitle: source.title,
        chunkIndex,
        text,
        score,
      };
      allCandidates.push(candidate);

      const existing = bestPerSource.get(source.id);
      if (!existing || candidate.score > existing.score) {
        bestPerSource.set(source.id, candidate);
      }
    });
  }

  if (allCandidates.length === 0) return [];

  const chosen: ScoredCandidate[] = [];
  const seenKey = new Set<string>();
  const keyOf = (c: ScoredCandidate) => `${c.sourceId}:${c.chunkIndex}`;

  for (const best of bestPerSource.values()) {
    if (chosen.length >= maxSnippets) break;
    chosen.push(best);
    seenKey.add(keyOf(best));
  }

  const sortedAll = [...allCandidates].sort((a, b) => b.score - a.score);
  for (const candidate of sortedAll) {
    if (chosen.length >= maxSnippets) break;
    const key = keyOf(candidate);
    if (!seenKey.has(key)) {
      chosen.push(candidate);
      seenKey.add(key);
    }
  }

  return chosen.map((item, idx) => ({
    citationNumber: idx + 1,
    sourceId: item.sourceId,
    sourceTitle: item.sourceTitle,
    chunkIndex: item.chunkIndex,
    text: item.text,
  }));
}

/** Builds grounded system instructions without exposing internal model names or costs. */
export function buildGroundedSystemInstruction(
  snippets: ReadonlyArray<RankedContextSnippet>,
): string {
  const sourceBlock = snippets
    .map(
      (s) =>
        `[${s.citationNumber}] Sumber: "${s.sourceTitle}"\n${s.text}`,
    )
    .join('\n\n---\n\n');

  return [
    'Anda adalah asisten belajar CoNote yang menjawab pertanyaan secara ringkas, akurat, dan terstruktur dalam bahasa yang sesuai dengan pertanyaan pengguna.',
    'ATURAN KETAT:',
    '1. Jawab HANYA berdasarkan kutipan sumber bernomor [1], [2], dst. di bawah ini.',
    '2. Cantumkan sitasi angka dalam tanda kurung siku seperti [1] atau [2] tepat di klaim yang berasal dari sumber tersebut.',
    '3. Jika jawaban tidak tersedia dalam kutipan sumber, nyatakan secara jujur bahwa materi pada sumber terpilih belum membahas hal tersebut—jangan mengarang.',
    '4. Dilarang menyebut nama model AI, vendor teknologi, atau informasi biaya poin di dalam jawaban.',
    '',
    'KUTIPAN SUMBER TERPILIH:',
    sourceBlock,
  ].join('\n');
}

/**
 * Extracts cited snippets and renumbers inline `[n]` markers sequentially (`[1]..[k]`)
 * so rendered inline pills always match the ordered `citations` array.
 */
export function normalizeAnswerCitations(
  answerText: string,
  snippets: ReadonlyArray<RankedContextSnippet>,
): { answer: string; citations: Citation[] } {
  const byNumber = new Map<number, RankedContextSnippet>();
  for (const s of snippets) {
    byNumber.set(s.citationNumber, s);
  }

  const renumberMap = new Map<number, number>();
  const citations: Citation[] = [];

  const answer = answerText.replace(/\[(\d+)\]/g, (fullMatch, numStr: string) => {
    const num = Number(numStr);
    const target = byNumber.get(num);
    if (!target) {
      return fullMatch;
    }

    let mappedNumber = renumberMap.get(num);
    if (mappedNumber === undefined) {
      mappedNumber = citations.length + 1;
      renumberMap.set(num, mappedNumber);
      citations.push({
        sourceId: target.sourceId,
        sourceTitle: target.sourceTitle,
        snippet: target.text.slice(0, 220),
        chunkIndex: target.chunkIndex,
      });
    }

    return `[${mappedNumber}]`;
  });

  return { answer, citations };
}

/** Maps `[1]`, `[2]` markers found in the AI answer back to Citation metadata. */
export function extractUsedCitations(
  answerText: string,
  snippets: ReadonlyArray<RankedContextSnippet>,
): Citation[] {
  return normalizeAnswerCitations(answerText, snippets).citations;
}

/** Generates a grounded answer from checked notebook sources using @google/genai. */
export async function generateGroundedAnswer(params: {
  question: string;
  sources: ReadonlyArray<SourceContextItem>;
  history?: ReadonlyArray<ChatHistoryTurn>;
}): Promise<GroundedChatResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Layanan AI belum dikonfigurasi di server.');
  }

  const snippets = selectRelevantSnippets(params.question, params.sources);
  if (snippets.length === 0) {
    throw new Error('Sumber terpilih tidak memiliki konten teks yang siap dibaca.');
  }

  const systemInstruction = buildGroundedSystemInstruction(snippets);
  const historyContext = (params.history ?? [])
    .slice(-6)
    .map((turn) =>
      `${turn.role === 'user' ? 'Pengguna' : 'Asisten'}: ${turn.content.slice(0, 600)}`,
    )
    .join('\n');

  const userContent = historyContext
    ? `Riwayat percakapan singkat:\n${historyContext}\n\nPertanyaan terbaru:\n${params.question}`
    : params.question;

  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL;

  const response = await ai.models.generateContent({
    model,
    config: {
      systemInstruction,
      temperature: 0.2,
    },
    contents: userContent,
  });

  const answer = (response.text ?? '').trim();
  if (!answer) {
    throw new Error('Asisten AI tidak mengembalikan jawaban.');
  }

  const reportedTokens = response.usageMetadata?.totalTokenCount;
  const fallbackTokens = Math.ceil(
    (systemInstruction.length + userContent.length + answer.length) / 4,
  );
  const totalTokens =
    typeof reportedTokens === 'number' && reportedTokens > 0
      ? reportedTokens
      : fallbackTokens;

  const normalized = normalizeAnswerCitations(answer, snippets);

  return {
    answer: normalized.answer,
    citations: normalized.citations,
    totalTokens,
  };
}
