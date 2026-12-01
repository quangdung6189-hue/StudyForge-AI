/** Pure magic-byte signature validation for uploaded documents and audio media, plus HTML escaping. */

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function startsWithBytes(buf: Uint8Array, sig: number[], offset = 0): boolean {
  if (buf.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

export function validateDocumentMagicBytes(bytes: Uint8Array, fileType: string): { valid: boolean; message?: string } {
  if (!bytes || bytes.length === 0) {
    return { valid: false, message: 'Tệp tải lên trống.' };
  }

  switch (fileType) {
    case 'application/pdf': {
      // Allow optional UTF-8 BOM + leading ASCII whitespace before %PDF- within first 1024 bytes.
      const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 1024)))
        .toString('latin1')
        .replace(/^\xef\xbb\xbf/, '')
        .trimStart();
      if (!head.startsWith('%PDF-')) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng PDF hợp lệ.' };
      }
      return { valid: true };
    }

    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
      const isZip =
        startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
        startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
        startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08]);
      if (!isZip) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng DOCX (ZIP) hợp lệ.' };
      }
      return { valid: true };
    }

    case 'image/png': {
      if (!startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng ảnh PNG hợp lệ.' };
      }
      return { valid: true };
    }

    case 'image/jpeg': {
      if (!startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng ảnh JPG/JPEG hợp lệ.' };
      }
      return { valid: true };
    }

    case 'text/plain': {
      // Allow UTF-16 LE/BE BOM or valid UTF-8 text without binary executable headers or NUL bytes.
      const isUtf16Bom =
        startsWithBytes(bytes, [0xff, 0xfe]) ||
        startsWithBytes(bytes, [0xfe, 0xff]);
      if (isUtf16Bom) return { valid: true };

      // Reject common binary executables / archives masquerading as .txt
      if (
        startsWithBytes(bytes, [0x4d, 0x5a]) || // MZ (PE/EXE)
        startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]) // ELF
      ) {
        return { valid: false, message: 'Tệp văn bản chứa dữ liệu nhị phân không hợp lệ.' };
      }
      for (let i = 0; i < Math.min(bytes.length, 8192); i++) {
        if (bytes[i] === 0) {
          return { valid: false, message: 'Tệp văn bản chứa byte nhị phân không hợp lệ.' };
        }
      }
      return { valid: true };
    }

    default:
      return { valid: false, message: 'Định dạng tài liệu không được hỗ trợ.' };
  }
}

export function validateAudioMagicBytes(bytes: Uint8Array, mimeType: string): { valid: boolean; message?: string } {
  if (!bytes || bytes.length < 4) {
    return { valid: false, message: 'Tệp âm thanh trống hoặc không hợp lệ.' };
  }

  switch (mimeType) {
    case 'audio/mpeg':
    case 'audio/mp3': {
      const isId3 = startsWithBytes(bytes, [0x49, 0x44, 0x33]); // ID3
      const isMp3Frame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
      if (!isId3 && !isMp3Frame) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng âm thanh MP3.' };
      }
      return { valid: true };
    }

    case 'audio/wav':
    case 'audio/x-wav': {
      const isRiff = startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]); // RIFF
      const isWave = bytes.length >= 12 && startsWithBytes(bytes, [0x57, 0x41, 0x56, 0x45], 8); // WAVE
      if (!isRiff || !isWave) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng âm thanh WAV.' };
      }
      return { valid: true };
    }

    case 'audio/ogg': {
      if (!startsWithBytes(bytes, [0x4f, 0x67, 0x67, 0x53])) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng âm thanh OGG.' };
      }
      return { valid: true };
    }

    case 'audio/webm': {
      if (!startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng âm thanh WEBM.' };
      }
      return { valid: true };
    }

    case 'audio/mp4':
    case 'audio/x-m4a':
    case 'audio/aac': {
      const isFtyp = bytes.length >= 8 && startsWithBytes(bytes, [0x66, 0x74, 0x79, 0x70], 4);
      const isAdts = bytes[0] === 0xff && (bytes[1] === 0xf1 || bytes[1] === 0xf9);
      const isAdif = startsWithBytes(bytes, [0x41, 0x44, 0x49, 0x46]); // ADIF
      if (!isFtyp && !isAdts && !isAdif) {
        return { valid: false, message: 'Nội dung tệp không khớp định dạng âm thanh M4A/MP4/AAC.' };
      }
      return { valid: true };
    }

    default:
      return { valid: false, message: 'Định dạng âm thanh không được hỗ trợ.' };
  }
}
