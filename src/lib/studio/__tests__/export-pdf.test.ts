import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioSummaryContent } from '@/types';

const saveMock = vi.fn();
const textMock = vi.fn();
const setFontMock = vi.fn();
const setFontSizeMock = vi.fn();
const setTextColorMock = vi.fn();
const setDrawColorMock = vi.fn();
const lineMock = vi.fn();
const addPageMock = vi.fn();
const getNumberOfPagesMock = vi.fn(() => 1);
const setPageMock = vi.fn();

const jsPdfInstance = {
  internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } },
  splitTextToSize: (str: string) => [str],
  text: textMock,
  setFont: setFontMock,
  setFontSize: setFontSizeMock,
  setTextColor: setTextColorMock,
  setDrawColor: setDrawColorMock,
  line: lineMock,
  addPage: addPageMock,
  getNumberOfPages: getNumberOfPagesMock,
  setPage: setPageMock,
  save: saveMock,
};

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(() => jsPdfInstance),
}));

const SAMPLE_SUMMARY: StudioSummaryContent = {
  title: 'Pengantar Graf & Pencarian',
  overview: 'Graf memodelkan relasi antar node dengan vertex dan edge [1].',
  keyPoints: ['BFS memakai struktur queue.', 'DFS menelusuri sedalam mungkin.'],
  glossary: [{ term: 'Vertex', definition: 'Titik atau simpul dalam graf.' }],
  quiz: [{ question: 'Apa kepanjangan BFS?', answer: 'Breadth-First Search.' }],
};

describe('studio PDF & Markdown export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('formats summary content as structured Indonesian Markdown', async () => {
    const { formatSummaryAsMarkdown } = await import('../export-pdf');
    const md = formatSummaryAsMarkdown(SAMPLE_SUMMARY, {
      notebookTitle: 'Struktur Data',
      sourceTitles: ['Modul Graf.pdf'],
    });

    expect(md).toContain('# Pengantar Graf & Pencarian');
    expect(md).toContain('## Gambaran Umum');
    expect(md).toContain('- BFS memakai struktur queue.');
    expect(md).toContain('**Vertex**: Titik atau simpul dalam graf.');
    expect(md).toContain('Modul Graf.pdf');
  });

  it('generates and saves vector A4 PDF via dynamic jsPDF import', async () => {
    const { exportSummaryToPdf } = await import('../export-pdf');
    await exportSummaryToPdf(SAMPLE_SUMMARY, {
      notebookTitle: 'Struktur Data',
      sourceTitles: ['Modul Graf.pdf'],
    });

    expect(saveMock).toHaveBeenCalledWith('pengantar-graf-pencarian.pdf');
    expect(textMock).toHaveBeenCalled();
  });
});
