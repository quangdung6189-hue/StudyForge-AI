import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { extractDocumentContent } from '../apps/web/src/server/document-extractor';
import { decodeMtefFromOleBuffer } from '../apps/web/src/lib/mtef-decoder';

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;

function buildMtefV5NucleusU235(): Buffer {
  // MTEF v5 header: version=5, platform=1, product=1, pver=0, psub=0, app="DSMT4\0", eqOpts=0
  const header = Buffer.from([5, 1, 1, 0, 0, ...Buffer.from('DSMT4\0', 'ascii'), 0]);
  const ch = (code: number) => Buffer.from([2, 0, 1, code & 0xff, (code >> 8) & 0xff]);
  // LINE(0), TMPL(opt=0, sel=29, var=1), slot1=LINE("92"), slot2=LINE("235"), END(tmpl), CHAR('U'), END(line), END(stream)
  const body = Buffer.concat([
    Buffer.from([1, 0]),
    Buffer.from([3, 0, 29, 1, 0]),
    Buffer.from([1, 0]), ch(0x39), ch(0x32), Buffer.from([0]),
    Buffer.from([1, 0]), ch(0x32), ch(0x33), ch(0x35), Buffer.from([0]),
    Buffer.from([0]),
    ch(0x55),
    Buffer.from([0, 0]),
  ]);
  return Buffer.concat([header, body]);
}

function buildMtefV5Length10m(): Buffer {
  const header = Buffer.from([5, 1, 1, 0, 0, ...Buffer.from('DSMT4\0', 'ascii'), 0]);
  const ch = (code: number) => Buffer.from([2, 0, 1, code & 0xff, (code >> 8) & 0xff]);
  // LINE(0): 0x2113 ('l'), '=', '1', '0', 'm', END(line), END(stream)
  const body = Buffer.concat([
    Buffer.from([1, 0]),
    ch(0x2113),
    ch(0x3d),
    ch(0x31),
    ch(0x30),
    ch(0x6d),
    Buffer.from([0, 0]),
  ]);
  return Buffer.concat([header, body]);
}

function buildCfbfOleBuffer(streamName: string, streamData: Buffer, useMiniFat: boolean): Buffer {
  const ss = 512;
  const ms = 64;
  // Sector 0: FAT
  // Sector 1: Directory
  const fat = new Array<number>(ss / 4).fill(FREESECT);
  fat[0] = FATSECT;
  fat[1] = ENDOFCHAIN;

  const dataSectors: Buffer[] = [];
  let miniFatSector: Buffer | null = null;
  let rootStart = ENDOFCHAIN;
  let rootSize = 0;
  let streamStart = 0;
  let miniFatStart = ENDOFCHAIN;

  if (useMiniFat) {
    // Sector 2: MiniFAT, Sector 3..N: MiniStream holding streamData
    miniFatStart = 2;
    fat[2] = ENDOFCHAIN;
    const miniCount = Math.max(1, Math.ceil(streamData.length / ms));
    const mf = new Array<number>(ss / 4).fill(FREESECT);
    for (let i = 0; i < miniCount; i++) {
      mf[i] = i + 1 < miniCount ? i + 1 : ENDOFCHAIN;
    }
    miniFatSector = Buffer.alloc(ss);
    mf.forEach((v, idx) => miniFatSector!.writeUInt32LE(v >>> 0, idx * 4));

    const miniStreamLen = miniCount * ms;
    const miniStreamSectors = Math.max(1, Math.ceil(miniStreamLen / ss));
    rootStart = 3;
    rootSize = miniStreamLen;
    streamStart = 0;

    for (let i = 0; i < miniStreamSectors; i++) {
      const secIdx = 3 + i;
      fat[secIdx] = i + 1 < miniStreamSectors ? secIdx + 1 : ENDOFCHAIN;
      const chunk = Buffer.alloc(ss);
      streamData.copy(chunk, 0, i * ss, Math.min(streamData.length, (i + 1) * ss));
      dataSectors.push(chunk);
    }
  } else {
    // Regular FAT stream starting at Sector 2
    const sectorCount = Math.max(1, Math.ceil(streamData.length / ss));
    streamStart = 2;
    for (let i = 0; i < sectorCount; i++) {
      const secIdx = 2 + i;
      fat[secIdx] = i + 1 < sectorCount ? secIdx + 1 : ENDOFCHAIN;
      const chunk = Buffer.alloc(ss);
      streamData.copy(chunk, 0, i * ss, Math.min(streamData.length, (i + 1) * ss));
      dataSectors.push(chunk);
    }
  }

  const header = Buffer.alloc(ss);
  header.writeUInt32LE(0xe011cfd0, 0);
  header.writeUInt32LE(0xe11ab1a1, 4);
  header.writeUInt16LE(0x003e, 24);
  header.writeUInt16LE(0x0003, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30); // sector size = 512
  header.writeUInt16LE(6, 32); // mini sector size = 64
  header.writeUInt32LE(1, 44); // 1 FAT sector
  header.writeUInt32LE(1, 48); // Directory sector = 1
  header.writeUInt32LE(4096, 56); // mini stream cutoff
  header.writeUInt32LE(miniFatStart >>> 0, 60);
  header.writeUInt32LE(useMiniFat ? 1 : 0, 64);
  header.writeUInt32LE(ENDOFCHAIN >>> 0, 68);
  header.writeUInt32LE(0, 72);
  header.writeUInt32LE(0, 76); // FAT[0] at sector 0
  for (let i = 1; i < 109; i++) header.writeUInt32LE(FREESECT >>> 0, 76 + i * 4);

  const fatSector = Buffer.alloc(ss);
  fat.forEach((v, idx) => fatSector.writeUInt32LE(v >>> 0, idx * 4));

  const dirSector = Buffer.alloc(ss);
  const writeDirEntry = (index: number, name: string, type: number, startSec: number, size: number) => {
    const base = index * 128;
    const nameBuf = Buffer.from(`${name}\0`, 'utf16le');
    nameBuf.copy(dirSector, base);
    dirSector.writeUInt16LE(nameBuf.length, base + 64);
    dirSector[base + 66] = type;
    dirSector.writeUInt32LE(startSec >>> 0, base + 116);
    dirSector.writeUInt32LE(size >>> 0, base + 120);
  };
  writeDirEntry(0, 'Root Entry', 5, rootStart, rootSize);
  writeDirEntry(1, streamName, 2, streamStart, streamData.length);

  return Buffer.concat([
    header,
    fatSector,
    dirSector,
    ...(miniFatSector ? [miniFatSector] : []),
    ...dataSectors,
  ]);
}

async function buildDocxWithOleEquations(): Promise<Buffer> {
  const zip = new JSZip();
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT1sAAAAASUVORK5CYII=',
    'base64'
  );

  // Small MiniFAT OLE (<4096 bytes)
  const ole1 = buildCfbfOleBuffer('Equation Native', buildMtefV5NucleusU235(), true);
  // Larger regular FAT OLE (>=4096 bytes)
  const mtef2 = buildMtefV5Length10m();
  const paddedMtef2 = Buffer.concat([mtef2, Buffer.alloc(4200 - mtef2.length)]);
  const ole2 = buildCfbfOleBuffer('Equation Native', paddedMtef2, false);

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdOle1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject1.bin"/>
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rIdOle2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="embeddings/oleObject2.bin"/>
  <Relationship Id="rIdImg2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>
</Relationships>`
  );

  zip.file('word/embeddings/oleObject1.bin', ole1);
  zip.file('word/embeddings/oleObject2.bin', ole2);
  zip.file('word/media/image1.png', tinyPng);
  zip.file('word/media/image2.png', tinyPng);

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:v="urn:schemas-microsoft-com:vml"
  xmlns:o="urn:schemas-microsoft-com:office:office">
  <w:body>
    <w:p>
      <w:r><w:t xml:space="preserve">Câu 9: Hạt nhân </w:t></w:r>
      <w:object>
        <v:shape id="_x0000_i1025" o:ole=""><v:imagedata r:id="rIdImg1" o:title=""/></v:shape>
        <o:OLEObject Type="Embed" ProgID="Equation.DSMT4" r:id="rIdOle1"/>
      </w:object>
      <w:r><w:t xml:space="preserve"> có bao nhiêu nơtron?</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>Câu 10: Chọn đáp án đúng về nguyên tử.</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t xml:space="preserve">Câu 16: Một dây dẫn có chiều dài </w:t></w:r>
      <w:object>
        <v:shape id="_x0000_i1026" o:ole=""><v:imagedata r:id="rIdImg2" o:title=""/></v:shape>
        <o:OLEObject Type="Embed" ProgID="Equation.DSMT4" r:id="rIdOle2"/>
      </w:object>
      <w:r><w:t xml:space="preserve"> đặt trong từ trường đều.</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`
  );

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

describe('MathType OLE MTEF decoding through real extractor', () => {
  it('decodes both MiniFAT and regular FAT CFBF OLE Equation Native streams', () => {
    const miniOle = buildCfbfOleBuffer('Equation Native', buildMtefV5NucleusU235(), true);
    expect(decodeMtefFromOleBuffer(miniOle)).toBe('{}^{235}_{92}U');

    const mtef2 = buildMtefV5Length10m();
    const padded = Buffer.concat([mtef2, Buffer.alloc(4200 - mtef2.length)]);
    const fatOle = buildCfbfOleBuffer('Equation Native', padded, false);
    expect(decodeMtefFromOleBuffer(fatOle)).toBe('l = 10m');
  });

  it('extracts complete exam with equations and no fake fallback images', async () => {
    const docxBuffer = await buildDocxWithOleEquations();
    const result = await extractDocumentContent(
      docxBuffer,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Ma_de_0213.docx'
    );
    const text = result.rawText;
    const c9 = text.slice(text.indexOf('Câu 9:'), text.indexOf('Câu 10:'));
    const c16 = text.slice(text.indexOf('Câu 16:'));

    expect(c9).toContain('{}^{235}_{92}U');
    expect(c9).not.toContain('[Hình 1]');
    expect(c16).toContain('l = 10m');
    expect(c16).not.toContain('[Hình 2]');
  });
});
