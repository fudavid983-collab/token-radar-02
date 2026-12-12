import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { PLAIN_NAME } from '../vendor/makefun-board.ts';

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maxPixels = 16_777_216;

function validateRgbPng(bytes: Buffer, channels: number): void {
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > maxPixels || bytes[26] !== 0 || bytes[27] !== 0) {
    throw new Error('invalid PNG dimensions, compression or filter method');
  }

  const chunks: Buffer[] = [];
  let hasPalette = false;
  let endedData = false;
  let endedImage = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) || end + 4 > bytes.length
        || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) {
      throw new Error('invalid PNG chunk or checksum');
    }
    if (type === 'IHDR') {
      if (offset !== 8 || length !== 13) throw new Error('invalid PNG header');
    } else if (type === 'IDAT') {
      if (endedData) throw new Error('nonconsecutive PNG image data');
      chunks.push(bytes.subarray(offset + 8, end));
    } else if (type === 'PLTE') {
      if (hasPalette || chunks.length || !length || length > 768 || length % 3) throw new Error('invalid PNG palette');
      hasPalette = true;
    } else if (type === 'IEND') {
      if (length !== 0 || end + 4 !== bytes.length) throw new Error('invalid PNG end marker');
      endedImage = true;
      break;
    } else {
      if (/^[A-Z]/.test(type)) throw new Error('unsupported critical PNG chunk');
      if (chunks.length) endedData = true;
    }
    offset = end + 4;
  }
  if (!endedImage || !chunks.length) throw new Error('missing PNG image data or end marker');
  // Every byte sequence with valid scanline length and filter tags can be reconstructed.
  const stride = width * channels + 1;
  const expectedLength = stride * height;
  const compressed = Buffer.concat(chunks);
  const decoded = inflateSync(compressed, { maxOutputLength: expectedLength, info: true });
  if (decoded.buffer.length !== expectedLength || decoded.engine.bytesWritten !== compressed.length) {
    throw new Error('invalid PNG image data length');
  }
  for (let line = 0; line < expectedLength; line += stride) {
    if (decoded.buffer[line] > 4) throw new Error('invalid PNG scanline filter');
  }
}

function decodeWithPillow(bytes: Buffer, format: 'PNG' | 'JPEG'): void {
  const code = [
    'import io, sys',
    'from PIL import Image',
    'data = sys.stdin.buffer.read()',
    'with Image.open(io.BytesIO(data), formats=[sys.argv[1]]) as image:',
    '    if image.width * image.height > int(sys.argv[2]): raise ValueError("image is too large to decode")',
    '    image.verify()',
    'with Image.open(io.BytesIO(data), formats=[sys.argv[1]]) as image:',
    '    image.load()',
  ].join('\n');
  const result = spawnSync(process.env.TOKEN_RADAR_PYTHON || 'python', ['-I', '-c', code, format, String(maxPixels)], {
    input: bytes, encoding: 'utf8', windowsHide: true, timeout: 15_000,
  });
  if (result.error || result.status !== 0) {
    const reason = result.error?.message ?? result.stderr.trim().split(/\r?\n/).at(-1);
    throw new Error(`${format} could not be decoded using Python with Pillow: ${reason}`);
  }
}

function validateImage(bytes: Buffer): void {
  if (bytes.subarray(0, 8).equals(pngSignature)) {
    if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') {
      throw new Error('missing PNG image header');
    }
    if (bytes[24] === 8 && bytes[28] === 0 && (bytes[25] === 2 || bytes[25] === 6)) {
      validateRgbPng(bytes, bytes[25] === 2 ? 3 : 4);
    } else {
      decodeWithPillow(bytes, 'PNG');
    }
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    if (bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) < 3) throw new Error('missing JPEG end marker');
    decodeWithPillow(bytes, 'JPEG');
  } else {
    throw new Error('unsupported image signature');
  }
}

export function validateScreenshots(directory: string, caps: { max: number; max_bytes: number }) {
  const names = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map((entry) => entry.name).sort();
  if (!names.length || names.length > caps.max) throw new Error(`expected 1 to ${caps.max} screenshots; found ${names.length}`);
  return names.map((name) => {
    try {
      if (!PLAIN_NAME.test(name)) throw new Error('invalid screenshot filename');
      const path = join(directory, name);
      if (statSync(path).size > caps.max_bytes) throw new Error(`exceeds ${caps.max_bytes} bytes`);
      const bytes = readFileSync(path);
      validateImage(bytes);
      return { name, sha256: createHash('sha256').update(bytes).digest('hex') };
    } catch (error) {
      throw new Error(`screenshots/${name}: ${error instanceof Error ? error.message : error}`);
    }
  });
}
