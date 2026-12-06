import { createHash } from 'node:crypto';

export const captureLimit = 1024 * 1024;
const prefix = 'paper-capture:';
export const isCaptureRef = ref => typeof ref === 'string' && /^paper-capture:[a-f0-9]{64}$/.test(ref);
const invalid = () => { throw new Error('截图格式或尺寸无效，请重新框选。'); };

function dimensions(bytes,mimeType) {
  if (mimeType === 'image/png' && bytes.length >= 45 &&
      bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
      bytes.readUInt32BE(8) === 13 && bytes.toString('ascii',12,16) === 'IHDR' &&
      bytes.toString('ascii',bytes.length-8,bytes.length-4) === 'IEND')
    return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  if (mimeType !== 'image/jpeg' || bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length-2) !== 0xffd9) return invalid();
  let i = 2;
  while (i+4 < bytes.length) {
    if (bytes[i++] !== 0xff) return invalid();
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xda || marker === 0xd9 || i+2 > bytes.length) break;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = bytes.readUInt16BE(i);
    if (length < 2 || i+length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker) && length >= 8)
      return [bytes.readUInt16BE(i+5),bytes.readUInt16BE(i+3)];
    i+=length;
  }
  return invalid();
}

export function captureList(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length>3) throw new Error('每条问题最多可附 3 张截图。');
  return value;
}

export function captureMeta(value) {
  if (!value || !Number.isInteger(value.page) || value.page<1 || value.page>100000 ||
      ![value.width,value.height].every(n=>Number.isInteger(n) && n>=1 && n<=2048) ||
      !['image/png','image/jpeg'].includes(value.mimeType) ||
      !Number.isInteger(value.size) || value.size<1 || value.size>captureLimit ||
      !isCaptureRef(value.ref) || value.ref!==prefix+value.digest) return invalid();
  const {page,width,height,mimeType,size,ref,digest}=value;
  return {page,width,height,mimeType,size,ref,digest};
}

export function captureFromBytes(value,bytes) {
  if (!bytes.length || bytes.length>captureLimit) throw new Error('每张截图的图像大小最多为 1 MiB。');
  const [width,height]=dimensions(bytes,value.mimeType);
  if (width!==value.width || height!==value.height) return invalid();
  const digest=createHash('sha256').update(bytes).digest('hex');
  if (value.ref!=null && value.ref!==prefix+digest) return invalid();
  return {meta:captureMeta({...value,digest,ref:prefix+digest,size:bytes.length}),bytes};
}

export function captureFromBase64(value) {
  const encoded=value?.data;
  if (typeof encoded!=='string' || !encoded.length || encoded.length>4*Math.ceil(captureLimit/3))
    throw new Error('截图数据为空或超过 1 MiB，请重新框选。');
  const bytes=Buffer.from(encoded,'base64');
  if (bytes.toString('base64')!==encoded) return invalid();
  return captureFromBytes(value,bytes);
}
