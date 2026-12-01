/** MathType MTEF v3/v5 decoder for Word OLE Equation Native streams. */
const RT = { END: 0, LINE: 1, CHAR: 2, TMPL: 3, PILE: 4, MATRIX: 5, SIZE: 9, FUTURE: 100 } as const;
const OPT = { NUDGE: 0x08, EMBELL: 0x01, CHAR8: 0x04, CHAR16: 0x10, NO_MTCODE: 0x20, LSPACE: 0x04 } as const;
const SYMBOLS: Record<number, string> = { 32:' ',42:' \\times ',43:' + ',45:' - ',47:'/',60:' < ',61:' = ',62:' > ',177:' \\pm ',215:' \\times ',247:' \\div ',8730:' \\sqrt ',8734:' \\infty ',8776:' \\approx ',8800:' \\ne ',8804:' \\le ',8805:' \\ge ',8592:' \\leftarrow ',8594:' \\to ',8652:' \\rightleftharpoons ',945:' \\alpha ',946:' \\beta ',947:' \\gamma ',948:' \\delta ',949:' \\varepsilon ',955:' \\lambda ',956:' \\mu ',960:' \\pi ',961:' \\rho ',963:' \\sigma ',969:' \\omega ',916:' \\Delta ',937:' \\Omega ' };

const MAX_MTEF_DEPTH = 64;
const MAX_MTEF_STEPS = 50_000;
const MAX_CFBF_SECTORS = 16_384;
const MAX_CFBF_STREAM_BYTES = 16 * 1024 * 1024;
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;

export function decodeMtefStream(bytes: Buffer, start: number): string {
  let pos = start; if (pos + 8 >= bytes.length) return '';
  const version = bytes[pos++]; pos += 4;
  if (version === 3) pos += 3; else { while (pos < bytes.length && bytes[pos] !== 0) pos++; pos += 2; }
  let totalSteps = 0;
  const parseLine = (depth = 0): string => {
    if (depth > MAX_MTEF_DEPTH || pos >= bytes.length) return '';
    const options = bytes[pos++]; if (options & OPT.NUDGE) pos += 4; if (options & OPT.LSPACE) pos++;
    let out = '';
    while (pos < bytes.length && ++totalSteps <= MAX_MTEF_STEPS) {
      const tag = bytes[pos++]; if (tag === RT.END) break;
      if (tag >= RT.FUTURE) { if (pos < bytes.length) pos += Math.max(1, bytes[pos++]); continue; }
      if (tag === RT.LINE) { out += parseLine(depth + 1); continue; }
      if (tag === RT.CHAR) {
        if (pos >= bytes.length) break;
        const charOptions = bytes[pos++]; if (charOptions & OPT.NUDGE) pos += 4; pos++;
        let mtcode = 0, glyph = 0;
        if (!(charOptions & OPT.NO_MTCODE) && pos + 2 <= bytes.length) { mtcode = bytes.readUInt16LE(pos); pos += 2; }
        if (charOptions & OPT.CHAR8 && pos < bytes.length) glyph = bytes[pos++];
        if (charOptions & OPT.CHAR16 && pos + 2 <= bytes.length) { glyph = bytes.readUInt16LE(pos); pos += 2; }
        if (charOptions & OPT.EMBELL) { while (pos < bytes.length && bytes[pos] !== 0 && ++totalSteps <= MAX_MTEF_STEPS) pos++; pos++; }
        const code = mtcode || glyph;
        out += code === 0x2113 ? 'l' : SYMBOLS[code] ?? (code >= 32 && code <= 126 ? String.fromCharCode(code) : code >= 0x0370 && code <= 0x03ff ? String.fromCharCode(code) : '');
        continue;
      }
      if (tag === RT.TMPL) {
        if (pos + 3 >= bytes.length) break;
        const templateOptions = bytes[pos++]; if (templateOptions & OPT.NUDGE) pos += 4;
        const selector = bytes[pos++], variation = bytes.readUInt16LE(pos); pos += 2;
        const nextTag = bytes[pos];
        if (pos < bytes.length && nextTag !== RT.LINE && nextTag !== RT.CHAR && nextTag !== RT.TMPL && nextTag !== RT.END) pos++;
        const slot = (): string => { if (pos >= bytes.length || bytes[pos] !== RT.LINE) return ''; pos++; return parseLine(depth + 1).trim(); };
        if (selector === 29) { const sub = slot(), sup = slot(); out += variation & 1 ? `{}^{${sup}}_{${sub}}` : `_{${sub}}^{${sup}}`; }
        else if (selector === 27) out += `_{${slot()}}`;
        else if (selector === 28) out += `^{${slot()}}`;
        else if (selector === 0 || selector === 6) out += `\\frac{${slot()}}{${slot()}}`;
        else if (selector === 4) out += `\\sqrt{${slot()}}`;
        else if (selector === 5) out += `\\sqrt[${slot()}]{${slot()}}`;
        else if (selector === 31) out += `\\vec{${slot()}}`;
        else if (selector === 16) out += '\\sum ';
        else if (selector === 21) out += '\\int ';
        else out += slot();
        if (pos < bytes.length && bytes[pos] === RT.END) pos++;
        continue;
      }
      if (tag === RT.SIZE) { pos += 2; continue; }
      if (tag === RT.PILE || tag === RT.MATRIX) out += parseLine(depth + 1);
    }
    return out;
  };
  let result = '';
  while (pos < bytes.length && ++totalSteps <= MAX_MTEF_STEPS) { const tag = bytes[pos++]; if (tag === RT.END) break; if (tag === RT.LINE) result += parseLine(0); else if (tag >= RT.FUTURE && pos < bytes.length) pos += Math.max(1, bytes[pos++]); }
  return result.replace(/\s+/g, ' ').trim();
}

function cfbf(buffer: Buffer, name: string): Buffer | null {
  if (buffer.length < 512 || buffer.readUInt32LE(0) !== 0xe011cfd0 || buffer.readUInt32LE(4) !== 0xe11ab1a1) return null;
  const sectorShift = buffer.readUInt16LE(30);
  const miniShift = buffer.readUInt16LE(32);
  if (sectorShift < 9 || sectorShift > 12 || miniShift < 3 || miniShift > sectorShift) return null;

  const ss = 1 << sectorShift;
  const ms = 1 << miniShift;
  const maxFileSectors = Math.min(MAX_CFBF_SECTORS, Math.ceil(buffer.length / ss) + 1);

  const sliceSector = (sec: number): Buffer | null => {
    if (!Number.isSafeInteger(sec) || sec < 0 || sec >= maxFileSectors) return null;
    const start = (sec + 1) * ss;
    if (start < 0 || start >= buffer.length) return null;
    return buffer.subarray(start, Math.min(buffer.length, start + ss));
  };

  const numFatSectors = Math.min(109, Math.max(1, buffer.readUInt32LE(44) || 1));
  const dirStart = buffer.readUInt32LE(48);
  const miniFatStart = buffer.readUInt32LE(60);

  const fat: number[] = [];
  for (let slot = 0; slot < numFatSectors && fat.length < MAX_CFBF_SECTORS * 4; slot++) {
    const fatSec = buffer.readUInt32LE(76 + slot * 4);
    if (fatSec === FREESECT || fatSec === ENDOFCHAIN) break;
    const fatBuf = sliceSector(fatSec);
    if (!fatBuf) return null;
    for (let i = 0; i + 4 <= fatBuf.length; i += 4) {
      fat.push(fatBuf.readUInt32LE(i));
    }
  }
  if (!fat.length) return null;

  const readChain = (startSec: number, table: number[], sectorBytes: number, maxBytes: number): Buffer | null => {
    const parts: Buffer[] = [];
    const seen = new Set<number>();
    let cur = startSec;
    let remaining = maxBytes;
    while (cur < DIFSECT && cur < table.length && remaining > 0) {
      if (seen.has(cur) || seen.size >= MAX_CFBF_SECTORS) return null;
      seen.add(cur);
      const secBuf = sliceSector(cur);
      if (!secBuf) return null;
      const take = Math.min(remaining, sectorBytes, secBuf.length);
      if (take > 0) {
        parts.push(secBuf.subarray(0, take));
        remaining -= take;
      }
      const next = table[cur];
      if (next === cur || next === FATSECT || next === DIFSECT || next === FREESECT) return null;
      cur = next;
    }
    if (cur !== ENDOFCHAIN && remaining > 0 && cur < FREESECT) return null;
    return Buffer.concat(parts);
  };

  const dir = readChain(dirStart, fat, ss, MAX_CFBF_STREAM_BYTES);
  if (!dir || dir.length < 128) return null;
  const root = dir.subarray(0, 128);

  const rootMiniStart = root.readUInt32LE(116);
  const rootMiniSize = Math.min(root.readUInt32LE(120), MAX_CFBF_STREAM_BYTES);
  const mini =
    rootMiniStart < DIFSECT && rootMiniSize > 0
      ? readChain(rootMiniStart, fat, ss, rootMiniSize)
      : Buffer.alloc(0);
  if (mini === null) return null;

  const mf: number[] = [];
  if (miniFatStart < DIFSECT) {
    const mfBuf = readChain(miniFatStart, fat, ss, MAX_CFBF_STREAM_BYTES);
    if (!mfBuf) return null;
    for (let i = 0; i + 4 <= mfBuf.length; i += 4) {
      mf.push(mfBuf.readUInt32LE(i));
    }
  }

  const target = Buffer.from(name, 'utf16le');
  let entry: Buffer | null = null;
  for (let i = 0; i + 128 <= dir.length; i += 128) {
    const e = dir.subarray(i, i + 128);
    const nameByteLen = e.readUInt16LE(64);
    if (nameByteLen >= target.length && nameByteLen <= 64 && e.subarray(0, target.length).equals(target)) {
      entry = e;
      break;
    }
  }
  if (!entry) return null;

  const start = entry.readUInt32LE(116);
  const rawSize = entry.readUInt32LE(120);
  const size = Math.min(rawSize, MAX_CFBF_STREAM_BYTES);
  if (size === 0) return Buffer.alloc(0);

  if (size < 4096 && mini.length > 0 && mf.length > 0) {
    const out: Buffer[] = [];
    const seen = new Set<number>();
    let s = start;
    let rem = size;
    while (s < DIFSECT && s < mf.length && rem > 0) {
      if (seen.has(s) || seen.size >= MAX_CFBF_SECTORS) return null;
      seen.add(s);
      const offset = s * ms;
      if (offset >= mini.length) break;
      const n = Math.min(rem, ms, mini.length - offset);
      out.push(mini.subarray(offset, offset + n));
      rem -= n;
      const next = mf[s];
      if (next === s) return null;
      s = next;
    }
    return Buffer.concat(out);
  }

  return readChain(start, fat, ss, size);
}
export function readCfbfStream(buffer: Buffer, name: string): Buffer|null { return cfbf(buffer,name); }
export function decodeMtefFromOleBuffer(buffer: Buffer): string|null { const stream=cfbf(buffer,'Equation Native'); if(!stream)return null; for(let i=0;i<stream.length-4;i++){if((stream[i]===3&&stream[i+1]===0&&stream[i+2]===1&&stream[i+3]===0)||(stream[i]===5&&stream[i+1]===1&&stream[i+2]===1)){const out=decodeMtefStream(stream,i);if(out)return out;}}return null; }
