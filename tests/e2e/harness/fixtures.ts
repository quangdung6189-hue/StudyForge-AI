import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import type { FixturesHelper, HttpClient, RegisteredUser } from './types';

function png1x1Buffer(): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function chunk(type: string, data: Buffer): Buffer {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(zlib.crc32(crcInput) >>> 0, 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); // width
  ihdr.writeUInt32BE(1, 4); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Scanline: filter byte 0 + RGB (255, 0, 0)
  const rawPixel = Buffer.from([0, 255, 0, 0]);
  const idat = zlib.deflateSync(rawPixel);

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function createFixtures(): FixturesHelper {
  return {
    txtExam(opts) {
      const title = opts?.title ?? 'ĐỀ KIỂM TRA HỌC KỲ I - TOÁN & KHOA HỌC';
      const mathLine = opts?.includeMath !== false ? ' Biết $x^2 + 2x + 1 = 0$ có nghiệm kép $x = -1$.' : '';
      const lines = [
        title,
        '',
        'PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN',
        '',
        `Câu 1: Giá trị nào sau đây là nghiệm của phương trình $x^2 - 4 = 0$?${mathLine}`,
        'A. $x = 2$ hoặc $x = -2$',
        'B. $x = 4$',
        'C. $x = 0$',
        'D. Vô nghiệm',
        'Đáp án: A',
        'Lời giải: Phân tích $x^2 - 4 = (x - 2)(x + 2) = 0$ suy ra $x = 2$ hoặc $x = -2$ là hai nghiệm thực của phương trình.',
        '',
        'Câu 2: Thủ đô của nước Cộng hòa Xã hội Chủ nghĩa Việt Nam là thành phố nào?',
        'A. Hà Nội',
        'B. Đà Nẵng',
        'C. Thành phố Hồ Chí Minh',
        'D. Hải Phòng',
        'Đáp án: A',
        'Lời giải: Hà Nội là thủ đô của nước Cộng hòa Xã hội Chủ nghĩa Việt Nam theo Hiến pháp hiện hành.',
        '',
      ];

      if (opts?.includeAllTypes !== false) {
        lines.push(
          'PHẦN II. TRẮC NGHIỆM ĐÚNG SAI',
          '',
          'Câu 3: Xét tính đúng sai của nhận định: Nước tinh khiết sôi ở nhiệt độ $100^\\circ C$ tại áp suất khí quyển chuẩn 1 atm.',
          'a) Đúng',
          'b) Sai',
          'Đáp án: Đúng',
          'Lời giải: Ở áp suất chuẩn 1 atm, nhiệt độ sôi của nước tinh khiết là 100 độ C theo thang đo Celsius.',
          '',
          'PHẦN III. TRẢ LỜI NGẮN',
          '',
          'Câu 4: Tính giá trị của $2^3 + 4$?',
          'Đáp án: 12',
          'Lời giải: Ta có $2^3 = 8$, cộng thêm 4 được $8 + 4 = 12$ là kết quả chính xác cuối cùng.',
          '',
          'Câu 5: Nguyên tố hóa học có ký hiệu O là gì?',
          'Đáp án: Oxy',
          'Lời giải: Ký hiệu hóa học O tương ứng với nguyên tố Oxy (Oxygen) có số hiệu nguyên tử là 8.',
        );
      }

      return Buffer.from(lines.join('\n'), 'utf8');
    },

    async docxBuffer(opts) {
      const zip = new JSZip();
      const title = opts?.title ?? 'Tài liệu kiểm tra DOCX';
      const defaultParagraphs = [
        title,
        'PHẦN I. CÂU HỎI TRẮC NGHIỆM',
        'Câu 1: Kết quả của phép tính 3 + 5 bằng bao nhiêu?',
        'A. 8',
        'B. 7',
        'C. 9',
        'D. 6',
        'Đáp án: A',
        'Lời giải: Cộng hai số tự nhiên 3 và 5 ta thu được tổng bằng 8 là đáp án đúng duy nhất.',
      ];

      const paragraphs = opts?.paragraphs ?? defaultParagraphs;

      const xmlParagraphs = paragraphs
        .map(line => {
          const isMarkedOption =
            opts?.markCorrectColor && /^A\.\s+/.test(line.trim());
          if (isMarkedOption) {
            return `<w:p><w:r><w:rPr><w:color w:val="FF0000"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`;
          }
          return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`;
        })
        .join('');

      const mathBlock =
        opts?.includeMath === true
          ? `<w:p><w:r><w:t>Công thức: x</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r><w:r><w:t> + y</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="subscript"/></w:rPr><w:t>0</w:t></w:r><w:r><w:t> = 1</w:t></w:r></w:p>`
          : '';

      const imageBlock = opts?.includeImage
        ? `<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
        : '';

      const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${xmlParagraphs}
    ${mathBlock}
    ${imageBlock}
    <w:sectPr/>
  </w:body>
</w:document>`;

      const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

      const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

      const docRels = opts?.includeImage
        ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`
        : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;

      zip.file('[Content_Types].xml', contentTypes);
      zip.file('_rels/.rels', rootRels);
      zip.file('word/_rels/document.xml.rels', docRels);
      zip.file('word/document.xml', documentXml);
      if (opts?.includeImage) {
        zip.file('word/media/image1.png', png1x1Buffer());
      }

      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      return buf;
    },

    pdfBuffer(text) {
      const lines = (
        text ??
        'StudyForge AI Sample Exam Document\nCau 1: What is 2 + 2?\nA. 4\nB. 3\nC. 5\nD. 6\nDap an: A\nLoi giai: 2 + 2 = 4.'
      )
        .split(/\r?\n/)
        .filter(Boolean);

      const escapedLines = lines.map((line, i) => {
        const safe = line
          .replaceAll('\\', '\\\\')
          .replaceAll('(', '\\(')
          .replaceAll(')', '\\)');
        const dy = i === 0 ? '0' : '-18';
        return `0 ${dy} Td (${safe}) Tj`;
      });

      const streamContent = `BT\n/F1 12 Tf\n72 740 Td\n${escapedLines.join('\n')}\nET\n`;
      const objs = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
        `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}endstream\nendobj\n`,
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      ];

      let pdf = '%PDF-1.4\n';
      const offsets: number[] = [0];
      for (const obj of objs) {
        offsets.push(Buffer.byteLength(pdf, 'latin1'));
        pdf += obj;
      }

      const xrefOffset = Buffer.byteLength(pdf, 'latin1');
      pdf += `xref\n0 ${objs.length + 1}\n`;
      pdf += '0000000000 65535 f \n';
      for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
      }
      pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

      return Buffer.from(pdf, 'latin1');
    },

    pngBuffer() {
      return png1x1Buffer();
    },

    wavBuffer(durationMs = 100) {
      const sampleRate = 8000;
      const numChannels = 1;
      const bitsPerSample = 16;
      const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
      const dataSize = numSamples * numChannels * (bitsPerSample / 8);
      const buffer = Buffer.alloc(44 + dataSize);

      buffer.write('RIFF', 0, 'ascii');
      buffer.writeUInt32LE(36 + dataSize, 4);
      buffer.write('WAVE', 8, 'ascii');
      buffer.write('fmt ', 12, 'ascii');
      buffer.writeUInt32LE(16, 16); // PCM chunk size
      buffer.writeUInt16LE(1, 20); // PCM format
      buffer.writeUInt16LE(numChannels, 22);
      buffer.writeUInt32LE(sampleRate, 24);
      buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
      buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
      buffer.writeUInt16LE(bitsPerSample, 34);
      buffer.write('data', 36, 'ascii');
      buffer.writeUInt32LE(dataSize, 40);
      return buffer;
    },

    malformedCfbf() {
      // Craft an OLE/CFBF binary with valid signature + cyclic FAT sector chain (0 -> 1 -> 0)
      const sectorSize = 512;
      const buf = Buffer.alloc(sectorSize * 3, 0xff);
      // CFBF magic: D0 CF 11 E0 A1 B1 1A E1
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
      buf.writeUInt16LE(0x003e, 0x18); // minor version
      buf.writeUInt16LE(0x0003, 0x1a); // major version 3
      buf.writeUInt16LE(0xfffe, 0x1c); // little-endian
      buf.writeUInt16LE(0x0009, 0x1e); // sector shift 9 -> 512 bytes
      buf.writeUInt16LE(0x0006, 0x20); // mini sector shift
      buf.writeUInt32LE(1, 0x2c); // number of FAT sectors = 1
      buf.writeUInt32LE(1, 0x30); // first directory sector = 1
      buf.writeUInt32LE(0x1000, 0x38); // mini stream cutoff
      buf.writeUInt32LE(0xfffffffe, 0x3c); // first mini FAT sector = ENDOFCHAIN
      buf.writeUInt32LE(0, 0x40); // number of mini FAT sectors
      buf.writeUInt32LE(0xfffffffe, 0x44); // first DIFAT sector = ENDOFCHAIN
      buf.writeUInt32LE(0, 0x48); // number of DIFAT sectors
      buf.writeUInt32LE(0, 0x4c); // DIFAT[0] = sector 0

      // Sector 0 (offset 512): FAT pointing 0 -> 1 -> 0 (cycle!)
      const fatOffset = sectorSize;
      buf.writeUInt32LE(0xfffffffd, fatOffset + 0); // FATSECT
      buf.writeUInt32LE(2, fatOffset + 4); // sector 1 -> sector 2
      buf.writeUInt32LE(1, fatOffset + 8); // sector 2 -> sector 1 (cyclic!)

      return buf;
    },

    fakePdfExe() {
      const mz = Buffer.from('MZ\x90\x00\x03\x00\x00\x00This program cannot be run in DOS mode.', 'latin1');
      return Buffer.concat([mz, Buffer.alloc(128, 0)]);
    },

    zipBombDocx() {
      // Craft a minimal valid stored ZIP containing word/document.xml whose Central Directory
      // and Local File Header declare uncompressedSize = 100_000_000 (100 MB), triggering
      // validateDocxArchive's size guard immediately without consuming memory.
      const nameBuf = Buffer.from('word/document.xml', 'utf8');
      const payload = zlib.deflateRawSync(Buffer.from('<w:document/>', 'utf8'));
      const crc = zlib.crc32(Buffer.from('<w:document/>', 'utf8')) >>> 0;
      const fakeUncompressedSize = 100_000_000;

      const lfh = Buffer.alloc(30 + nameBuf.length);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4); // version needed
      lfh.writeUInt16LE(0, 6); // flags
      lfh.writeUInt16LE(8, 8); // deflate
      lfh.writeUInt16LE(0, 10);
      lfh.writeUInt16LE(0, 12);
      lfh.writeUInt32LE(crc, 14);
      lfh.writeUInt32LE(payload.length, 18);
      lfh.writeUInt32LE(fakeUncompressedSize, 22);
      lfh.writeUInt16LE(nameBuf.length, 26);
      lfh.writeUInt16LE(0, 28);
      nameBuf.copy(lfh, 30);

      const cdOffset = lfh.length + payload.length;
      const cd = Buffer.alloc(46 + nameBuf.length);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0, 8);
      cd.writeUInt16LE(8, 10); // deflate
      cd.writeUInt16LE(0, 12);
      cd.writeUInt16LE(0, 14);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(payload.length, 20);
      cd.writeUInt32LE(fakeUncompressedSize, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt16LE(0, 34);
      cd.writeUInt16LE(0, 36);
      cd.writeUInt32LE(0, 38);
      cd.writeUInt32LE(0, 42);
      nameBuf.copy(cd, 46);

      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(1, 8);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(cd.length, 12);
      eocd.writeUInt32LE(cdOffset, 16);
      eocd.writeUInt16LE(0, 20);

      return Buffer.concat([lfh, payload, cd, eocd]);
    },
  };
}

let userSeq = 0;

export async function registerUser(
  createClient: () => HttpClient,
  opts?: {
    role?: 'student' | 'teacher';
    name?: string;
    email?: string;
    password?: string;
  },
): Promise<RegisteredUser> {
  userSeq += 1;
  const role = opts?.role ?? 'student';
  const email =
    opts?.email ?? `e2e-${Date.now()}-${userSeq}@studyforge.test`;
  const password = opts?.password ?? 'E2eStrongPass!2026';
  const name =
    opts?.name ??
    (role === 'teacher' ? `Giao Vien E2E ${userSeq}` : `Hoc Sinh E2E ${userSeq}`);

  const client = createClient();
  const res = await client.post<{
    success: boolean;
    user: { id: string; email: string; name: string; role: string };
  }>('/api/auth/register', { email, password, name, role });

  const body = client.expectJson(res, 200);
  assert.ok(body.user?.id, 'Register response missing user.id');

  return {
    client,
    user: body.user,
    password,
  };
}

export function createSharedUserResolver(
  registerFn: (opts?: {
    role?: 'student' | 'teacher';
    name?: string;
    email?: string;
    password?: string;
  }) => Promise<RegisteredUser>,
): (
  slot: string,
  opts?: {
    role?: 'student' | 'teacher';
    name?: string;
    password?: string;
  },
) => Promise<RegisteredUser> {
  const pool = new Map<string, Promise<RegisteredUser>>();

  return (slot, opts) => {
    const key = slot.trim();
    assert.ok(key.length > 0, 'sharedUser slot must be a non-empty string');

    const existing = pool.get(key);
    if (existing) {
      if (opts?.role) {
        return existing.then(user => {
          assert.equal(
            user.user.role,
            opts.role,
            `sharedUser slot "${key}" already registered with role "${user.user.role}", cannot reuse as "${opts.role}"`,
          );
          return user;
        });
      }
      return existing;
    }

    const pending = registerFn({
      role: opts?.role,
      name: opts?.name,
      password: opts?.password,
    }).catch(err => {
      pool.delete(key);
      throw err;
    });

    pool.set(key, pending);
    return pending;
  };
}
