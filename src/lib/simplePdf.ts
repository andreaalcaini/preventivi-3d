/**
 * Generatore PDF minimale (A4, Helvetica, codifica WinAnsi con accenti italiani e simbolo €).
 * Sufficiente per preventivi e ricevute testuali, senza dipendenze esterne.
 */

export interface PdfText { x: number; y: number; text: string; size?: number; bold?: boolean; color?: [number, number, number]; align?: 'left' | 'right' }
export interface PdfLine { x1: number; y1: number; x2: number; y2: number; width?: number; gray?: number }

const WIN_ANSI: Record<string, number> = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

function encode(text: string): string {
  let out = '';
  for (const ch of text) {
    let code = WIN_ANSI[ch] ?? ch.charCodeAt(0);
    if (code > 255) code = 0x3f; // carattere non rappresentabile
    const c = String.fromCharCode(code);
    out += c === '(' || c === ')' || c === '\\' ? `\\${c}` : c;
  }
  return out;
}

/** Larghezza approssimata del testo in Helvetica (per l'allineamento a destra). */
export function textWidth(text: string, size: number, bold = false) {
  let w = 0;
  for (const ch of text) {
    if ('il.,:;|!\'ìí'.includes(ch)) w += 0.28;
    else if ('fjtr()[] '.includes(ch)) w += 0.33;
    else if ('mwMW'.includes(ch)) w += 0.83;
    else if (/[A-Z0-9€]/.test(ch)) w += 0.66;
    else w += 0.55;
  }
  return w * size * (bold ? 1.05 : 1);
}

export function buildPdf(pages: Array<{ texts: PdfText[]; lines?: PdfLine[] }>): Buffer {
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };

  const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pagesIndex = add('PAGES_PLACEHOLDER');
  const pageIds: number[] = [];

  for (const page of pages) {
    let content = '';
    for (const l of page.lines || []) {
      content += `${l.gray ?? 0.8} G ${l.width ?? 0.6} w ${l.x1.toFixed(1)} ${l.y1.toFixed(1)} m ${l.x2.toFixed(1)} ${l.y2.toFixed(1)} l S\n`;
    }
    for (const t of page.texts) {
      const size = t.size ?? 10;
      const x = t.align === 'right' ? t.x - textWidth(t.text, size, t.bold) : t.x;
      const [r, g, b] = t.color ?? [0.09, 0.09, 0.08];
      content += `BT /${t.bold ? 'F2' : 'F1'} ${size} Tf ${r} ${g} ${b} rg ${x.toFixed(1)} ${t.y.toFixed(1)} Td (${encode(t.text)}) Tj ET\n`;
    }
    const contentId = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesIndex} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[pagesIndex - 1] = `<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  const catalog = add(`<< /Type /Catalog /Pages ${pagesIndex} 0 R >>`);

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}
