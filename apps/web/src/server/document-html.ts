import { DOMParser } from '@xmldom/xmldom';

/** Convert Mammoth's semantic HTML to plain text, preserving numbered lists, table cells, and images.
 * Never render uploaded HTML in the browser and never load external resources.
 */
export function documentHtmlToText(html: string): { text: string; hasImages: boolean; imageCount: number; mediaMap: Record<number, string> } {
  if (html.length > 8_000_000) throw new Error('Document HTML too large');
  const document = new DOMParser({ errorHandler: { warning() {}, error() {}, fatalError() { throw new Error('Invalid document structure'); } } }).parseFromString(`<html><body>${html}</body></html>`, 'text/html');
  let hasImages = false;
  let imageCount = 0;
  const mediaMap: Record<number, string> = {};

  function walk(node: Node, depth = 0): string {
    if (node.nodeType === 3) return node.nodeValue ?? '';
    if (node.nodeType !== 1 && node.nodeType !== 9) return '';
    const element = node as Element, tag = element.tagName?.toLowerCase();
    const children = () => Array.from(node.childNodes).map(child => walk(child, depth)).join('');
    if (tag === 'script' || tag === 'style') return '';
    if (tag === 'img') {
      hasImages = true;
      imageCount++;
      const alt = element.getAttribute('alt') || '';
      const src = element.getAttribute('src') || '';
      if (src && src.startsWith('data:')) {
        mediaMap[imageCount] = src;
      }
      return alt ? ` [Hình ${imageCount}: ${alt}] ` : ` [Hình ${imageCount}] `;
    }
    if (tag === 'br') return '\n';
    if (tag === 'sup') return `^(${children()})`;
    if (tag === 'sub') return `_(${children()})`;
    if (tag === 'ol' || tag === 'ul') {
      const items = Array.from(node.childNodes).filter(child => child.nodeType === 1 && (child as Element).tagName.toLowerCase() === 'li');
      const start = Number(element.getAttribute('start')) || 1;
      return '\n' + items.map((item, index) => {
        const value = Array.from(item.childNodes).map(child => walk(child, depth + 1)).join('').trim();
        const explicit = /^(?:Câu\s*\d+|[A-Fa-f][.)]|\d+[.)])/iu.test(value);
        const prefix = depth === 0 ? `Câu ${start + index}. ` : `${String.fromCharCode(65 + index)}. `;
        return (explicit ? '' : prefix) + value;
      }).join('\n') + '\n';
    }
    if (tag === 'tr') {
      // Empty verdict cells retain their column positions: false-only X must not shift to true.
      const cells = Array.from(node.childNodes).filter(child => child.nodeType === 1 && /^(td|th)$/i.test((child as Element).tagName)).map(child => walk(child, depth).trim());
      const opt = cells.filter(c => /^[A-Fa-f][.)]\s+/u.test(c));
      const joiner = cells.length >= 2 && opt.length >= 2 ? '\n' : '\t';
      return '\n' + cells.join(joiner) + '\n';
    }
    if (tag === 'table') {
      const rows = Array.from(node.childNodes).flatMap(child => {
        if (child.nodeType !== 1) return [];
        const childTag = (child as Element).tagName.toLowerCase();
        if (childTag === 'tr') return [walk(child, depth).replace(/^\n+|\n+$/g, '').replace(/^ +| +$/g, '')];
        if (/^(thead|tbody|tfoot)$/.test(childTag)) return Array.from(child.childNodes)
          .filter(row => row.nodeType === 1 && (row as Element).tagName.toLowerCase() === 'tr')
          .map(row => walk(row, depth).replace(/^\n+|\n+$/g, '').replace(/^ +| +$/g, ''));
        return [];
      }).filter(Boolean);
      return `\n[[SF_TABLE]]\n${rows.join('\n')}\n[[/SF_TABLE]]\n`;
    }
    if (tag === 'td' || tag === 'th') return children().trim();
    const value = children();
    return /^(p|h[1-6]|div|blockquote)$/.test(tag ?? '') ? `\n${value}\n` : value;
  }
  const raw = walk(document).replace(/ +\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^[ \n]+|[ \n]+$/g, '');
  const lines = raw.split('\n');
  const out: string[] = [];
  for (const ln of lines) {
    if (/^[A-Fa-f][.)]\s+/u.test(ln) && /\t\s*[A-Fa-f][.)]\s+/u.test(ln)) out.push(...ln.split(/\t+/));
    else out.push(ln);
  }
  return { text: out.join('\n'), hasImages, imageCount, mediaMap };
}

