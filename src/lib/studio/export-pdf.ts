import type { StudioSummaryContent } from '@/types';

export interface SummaryExportMeta {
  notebookTitle?: string;
  sourceTitles?: string[];
}

function toSafePdfText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');
}

function toPdfFileSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${slug || 'rangkuman-conote'}.pdf`;
}

/** Formats a structured Studio summary into clean Markdown for clipboard copying. */
export function formatSummaryAsMarkdown(
  summary: StudioSummaryContent,
  meta?: SummaryExportMeta,
): string {
  const lines: string[] = [`# ${summary.title}`, ''];

  if (meta?.notebookTitle) {
    lines.push(`**Notebook:** ${meta.notebookTitle}`);
  }
  if (meta?.sourceTitles && meta.sourceTitles.length > 0) {
    lines.push(`**Sumber:** ${meta.sourceTitles.join(', ')}`);
  }
  if (meta?.notebookTitle || (meta?.sourceTitles && meta.sourceTitles.length > 0)) {
    lines.push('');
  }

  lines.push('## Gambaran Umum', summary.overview, '');
  lines.push('## Poin Penting');
  for (const point of summary.keyPoints) {
    lines.push(`- ${point}`);
  }

  if (summary.glossary.length > 0) {
    lines.push('', '## Istilah Kunci');
    for (const item of summary.glossary) {
      lines.push(`- **${item.term}**: ${item.definition}`);
    }
  }

  if (summary.quiz.length > 0) {
    lines.push('', '## Kuis Singkat');
    summary.quiz.forEach((item, idx) => {
      lines.push(`${idx + 1}. **${item.question}**`);
      lines.push(`   Jawaban: ${item.answer}`);
    });
  }

  return lines.join('\n');
}

/** Generates and downloads a formatted vector A4 PDF document using lazy-loaded jsPDF. */
export async function exportSummaryToPdf(
  summary: StudioSummaryContent,
  meta?: SummaryExportMeta,
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 18;
  const maxWidth = pageWidth - margin * 2;
  let y = 20;

  function ensureSpace(requiredMm: number) {
    if (y + requiredMm > pageHeight - 18) {
      doc.addPage();
      y = 20;
    }
  }

  function writeWrapped(
    text: string,
    options: { fontSize: number; bold?: boolean; lineHeight?: number; color?: [number, number, number] },
  ) {
    const safe = toSafePdfText(text);
    const lineHeight = options.lineHeight ?? options.fontSize * 0.45;
    doc.setFont('helvetica', options.bold ? 'bold' : 'normal');
    doc.setFontSize(options.fontSize);
    if (options.color) {
      doc.setTextColor(...options.color);
    } else {
      doc.setTextColor(17, 24, 39);
    }

    const wrapped = doc.splitTextToSize(safe, maxWidth) as string[];
    for (const line of wrapped) {
      ensureSpace(lineHeight + 2);
      doc.text(line, margin, y);
      y += lineHeight;
    }
  }

  // Header brand stamp
  writeWrapped('CoNote Studio - Rangkuman Belajar', {
    fontSize: 9,
    bold: true,
    color: [29, 78, 216],
    lineHeight: 5,
  });
  y += 1;

  // Document title
  writeWrapped(summary.title, { fontSize: 17, bold: true, lineHeight: 7.5 });
  if (meta?.notebookTitle || (meta?.sourceTitles && meta.sourceTitles.length > 0)) {
    const subParts: string[] = [];
    if (meta.notebookTitle) subParts.push(`Notebook: ${meta.notebookTitle}`);
    if (meta.sourceTitles && meta.sourceTitles.length > 0) {
      subParts.push(`Sumber: ${meta.sourceTitles.join(', ')}`);
    }
    writeWrapped(subParts.join('  |  '), {
      fontSize: 9,
      color: [71, 85, 105],
      lineHeight: 4.5,
    });
  }

  y += 2;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Overview
  writeWrapped('Gambaran Umum', { fontSize: 12, bold: true, lineHeight: 6 });
  writeWrapped(summary.overview, { fontSize: 10.5, lineHeight: 5.2 });
  y += 4;

  // Key points
  writeWrapped('Poin Penting', { fontSize: 12, bold: true, lineHeight: 6 });
  for (const point of summary.keyPoints) {
    writeWrapped(`- ${point}`, { fontSize: 10.5, lineHeight: 5.2 });
    y += 1;
  }

  // Glossary
  if (summary.glossary.length > 0) {
    y += 3;
    writeWrapped('Istilah Kunci', { fontSize: 12, bold: true, lineHeight: 6 });
    for (const item of summary.glossary) {
      writeWrapped(`${item.term}: ${item.definition}`, { fontSize: 10.5, lineHeight: 5.2 });
      y += 1;
    }
  }

  // Quiz
  if (summary.quiz.length > 0) {
    y += 3;
    writeWrapped('Kuis Singkat', { fontSize: 12, bold: true, lineHeight: 6 });
    summary.quiz.forEach((item, idx) => {
      writeWrapped(`${idx + 1}. ${item.question}`, { fontSize: 10.5, bold: true, lineHeight: 5.2 });
      writeWrapped(`   Jawaban: ${item.answer}`, {
        fontSize: 10,
        color: [51, 65, 85],
        lineHeight: 5,
      });
      y += 1.5;
    });
  }

  // Footer page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `CoNote  |  Halaman ${p} / ${totalPages}`,
      margin,
      pageHeight - 10,
    );
  }

  doc.save(toPdfFileSlug(summary.title));
}
