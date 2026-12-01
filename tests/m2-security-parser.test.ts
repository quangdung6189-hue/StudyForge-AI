import { describe, expect, it } from 'vitest';
import { decodeMtefFromOleBuffer, decodeMtefStream, readCfbfStream } from '../apps/web/src/lib/mtef-decoder';
import {
  escapeHtml,
  validateAudioMagicBytes,
  validateDocumentMagicBytes,
} from '../apps/web/src/lib/file-signatures';
import { detectImageRefs } from '../apps/web/src/lib/code-exam-parser';

describe('M2 Binary Parser Hardening & Media Security', () => {
  it('rejects CFBF with out-of-range sectorShift (shift >= 13 or < 9) without OOM', () => {
    const buf = Buffer.alloc(1024, 0xff);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
    buf.writeUInt16LE(31, 0x1e); // invalid shift -> would overflow 1 << 31
    buf.writeUInt16LE(6, 0x20);
    expect(readCfbfStream(buf, 'Equation Native')).toBeNull();
    expect(decodeMtefFromOleBuffer(buf)).toBeNull();
  });

  it('rejects cyclic FAT chain in CFBF binary cleanly', () => {
    const ss = 512;
    const buf = Buffer.alloc(ss * 3, 0xff);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
    buf.writeUInt16LE(9, 0x1e);
    buf.writeUInt16LE(6, 0x20);
    buf.writeUInt32LE(1, 0x2c);
    buf.writeUInt32LE(1, 0x30);
    buf.writeUInt32LE(0xfffffffe, 0x3c);
    buf.writeUInt32LE(0, 0x4c);
    buf.writeUInt32LE(0xfffffffd, ss + 0);
    buf.writeUInt32LE(2, ss + 4);
    buf.writeUInt32LE(1, ss + 8); // cycle 1 <-> 2
    expect(readCfbfStream(buf, 'Equation Native')).toBeNull();
  });

  it('caps deeply nested MTEF LINE recursion safely without stack overflow', () => {
    const header = Buffer.from([5, 1, 1, 0, 0, ...Buffer.from('DSMT4\0', 'ascii'), 0]);
    const nestedLines = Buffer.alloc(300);
    for (let i = 0; i < 240; i += 2) {
      nestedLines[i] = 1; // RT.LINE
      nestedLines[i + 1] = 0;
    }
    const payload = Buffer.concat([header, nestedLines]);
    expect(() => decodeMtefStream(payload, 0)).not.toThrow();
  });

  it('validates document magic bytes and blocks disguised executables', () => {
    const exe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00fake', 'latin1');
    expect(validateDocumentMagicBytes(exe, 'application/pdf').valid).toBe(false);
    expect(
      validateDocumentMagicBytes(
        exe,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ).valid,
    ).toBe(false);
    expect(validateDocumentMagicBytes(exe, 'image/png').valid).toBe(false);
    expect(validateDocumentMagicBytes(exe, 'image/jpeg').valid).toBe(false);
    expect(validateDocumentMagicBytes(exe, 'text/plain').valid).toBe(false);

    expect(validateDocumentMagicBytes(Buffer.from('%PDF-1.7\n'), 'application/pdf').valid).toBe(true);
    expect(
      validateDocumentMagicBytes(
        Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ).valid,
    ).toBe(true);
    expect(
      validateDocumentMagicBytes(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
      ).valid,
    ).toBe(true);
    expect(validateDocumentMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg').valid).toBe(
      true,
    );
    expect(validateDocumentMagicBytes(Buffer.from('Câu 1: Xin chào', 'utf8'), 'text/plain').valid).toBe(
      true,
    );
  });

  it('validates audio magic bytes across supported formats', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(validateAudioMagicBytes(png, 'audio/mpeg').valid).toBe(false);
    expect(validateAudioMagicBytes(png, 'audio/wav').valid).toBe(false);

    const wav = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1');
    expect(validateAudioMagicBytes(wav, 'audio/wav').valid).toBe(true);
    expect(validateAudioMagicBytes(Buffer.from('ID3\x03\x00\x00', 'latin1'), 'audio/mpeg').valid).toBe(true);
    expect(validateAudioMagicBytes(Buffer.from('OggS\x00\x02', 'latin1'), 'audio/ogg').valid).toBe(true);
  });

  it('escapes HTML error text and extracts image descriptions', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;',
    );
    const refs = detectImageRefs('Quan sát [Hình 1: Đồ thị hàm số bậc 2]', [], '');
    expect(refs.imageRefs[0]?.description).toBe('Đồ thị hàm số bậc 2');
  });
});
