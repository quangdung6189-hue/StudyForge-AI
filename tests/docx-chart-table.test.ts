import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { extractDocxMediaAndMath } from '../apps/web/src/server/document-media';

describe('DOCX chart data reconstruction', () => {
  it('converts chart series categories and values to one structured table', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Câu 1</w:t></w:r></w:p></w:body></w:document>');
    zip.file('word/charts/chart1.xml', '<c:chartSpace xmlns:c="c"><c:chart><c:plotArea><c:barChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Điểm</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>A</c:v></c:pt><c:pt idx="1"><c:v>B</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>8</c:v></c:pt><c:pt idx="1"><c:v>9</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>');
    const result = await extractDocxMediaAndMath(await zip.generateAsync({ type: 'nodebuffer' }));
    expect(result.structuredBlocks?.[0]).toContain('A\t8');
    expect(result.structuredBlocks?.[0]).toContain('B\t9');
    expect(result.structuredBlocks).toHaveLength(1);
  });
});