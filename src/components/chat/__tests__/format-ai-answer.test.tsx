import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Citation } from '@/types';
import { renderFormattedAiAnswer } from '../format-ai-answer';

const SAMPLE_CITATIONS: Citation[] = [
  {
    sourceId: 'src-1',
    sourceTitle: 'catatan-keuangan.txt',
    snippet: 'PAD 2024 sebesar Rp 450 miliar',
    chunkIndex: 0,
  },
  {
    sourceId: 'src-2',
    sourceTitle: 'otonomi-daerah.pdf',
    snippet: 'Desentralisasi menyerahkan wewenang',
    chunkIndex: 1,
  },
];

describe('renderFormattedAiAnswer', () => {
  it('renders bold, italic, headings, lists, hr, and code cleanly without raw asterisks', () => {
    const md = [
      '### 1. Ringkasan *Good Governance*',
      '',
      '---',
      '',
      '*   **Desentralisasi:** Penyerahan wewenang dan `kode` utama [2].',
      '*   **Istilah:** *Medebewind* [1].',
      '*   **Asas *Good Governance*:** Transparansi dan akuntabilitas [2].',
    ].join('\n');

    const html = renderToStaticMarkup(
      <div>{renderFormattedAiAnswer(md, SAMPLE_CITATIONS, vi.fn())}</div>,
    );

    expect(html).toContain('<h3');
    expect(html).toContain('<em class="italic">Good Governance</em>');
    expect(html).toContain('<hr');
    expect(html).toContain('<ul');
    expect(html).toContain('<li');
    expect(html).toContain('<strong class="font-semibold text-foreground">Desentralisasi:</strong>');
    expect(html).toContain('<code');
    expect(html).toContain('<em class="italic">Medebewind</em>');
    expect(html).toContain('Asas <em class="italic">Good Governance</em>:');
    expect(html).not.toContain('**');
    expect(html).not.toContain('*Medebewind*');
    expect(html).not.toContain('### 1.');
  });

  it('never turns out-of-range bracketed numbers like [2024] into fake citation buttons', () => {
    const text = 'Data tahun [2024] dan pasal [99] mencatat rasio 45% [1].';
    const html = renderToStaticMarkup(
      <div>{renderFormattedAiAnswer(text, SAMPLE_CITATIONS, vi.fn())}</div>,
    );

    const buttonMatches = html.match(/<button\b/g) ?? [];
    expect(buttonMatches).toHaveLength(1);
    expect(html).toContain('[2024]');
    expect(html).toContain('[99]');
    expect(html).not.toContain('title="Lihat sumber: catatan-keuangan.txt">[2024]</button>');
  });

  it('renders LaTeX blocks and inline expressions into readable Unicode math without raw TeX', () => {
    const math = [
      'Rumus [1]:',
      '$$\\text{Rasio Kemandirian (\\%)} = \\left(\\frac{\\text{PAD}}{\\text{Total Pendapatan}}\\right) \\times 100\\%$$',
      'Target mandiri adalah $\\ge 50\\%$.',
    ].join('\n');

    const html = renderToStaticMarkup(
      <div>{renderFormattedAiAnswer(math, SAMPLE_CITATIONS, vi.fn())}</div>,
    );

    expect(html).not.toContain('$$');
    expect(html).not.toContain('\\frac');
    expect(html).not.toContain('\\text');
    expect(html).not.toContain('\\ge');
    expect(html).toContain('Rasio Kemandirian (%)');
    expect(html).toContain('× 100%');
    expect(html).toContain('≥ 50%');
  });

  it('escapes raw HTML/script tags safely', () => {
    const xss = '**Aman** <script>alert(1)</script> [1]';
    const html = renderToStaticMarkup(
      <div>{renderFormattedAiAnswer(xss, SAMPLE_CITATIONS, vi.fn())}</div>,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('preserves currency pairs like $100 = $200, keeps ordered numbering across sub-bullets, and links multi-citations [1, 2]', () => {
    const edge = [
      'Biaya rata-rata $100 = $200 per unit pada sumber [1, 2] tahun [2023, 2024].',
      '1. Evaluasi pendapatan [1]',
      '   * Sub-poin transparansi',
      '2. Pelaporan realisasi [2]',
    ].join('\n');

    const html = renderToStaticMarkup(
      <div>{renderFormattedAiAnswer(edge, SAMPLE_CITATIONS, vi.fn())}</div>,
    );

    expect(html).toContain('$100 = $200');
    expect(html).not.toContain('<code');
    expect(html.match(/<ol\b/g)).toHaveLength(1);
    expect(html).toContain('Sub-poin transparansi');
    expect(html).toContain('>[1]</button>, <button');
    expect(html).toContain('>[2]</button>');
    expect(html).toContain('[2023, 2024]');
    expect(html).not.toContain('>[2023]</button>');
  });
});
