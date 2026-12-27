import dicomParser from 'dicom-parser';

export interface DicomInfo { patientName: string; patientId: string; date: string; eye: 'OD' | 'OS' | ''; modality: string; frames: number }
export interface Pixels { width: number; height: number; rgba: Uint8ClampedArray }
export interface DicomImage { info: DicomInfo; pixels?: Pixels; jpeg?: Uint8Array }

const UNCOMPRESSED = new Set(['1.2.840.10008.1.2', '1.2.840.10008.1.2.1']);
const JPEG = '1.2.840.10008.1.2.4.50';

export const isDicom = (b: Uint8Array) => b.length > 132 && String.fromCharCode(b[128], b[129], b[130], b[131]) === 'DICM';

/** Reads the first (or middle, for a volume) frame of common ophthalmic files:
 *  uncompressed or JPEG baseline. Other compressions are refused, not guessed. */
export function readDicom(bytes: Uint8Array): DicomImage {
  const ds = dicomParser.parseDicom(bytes);
  const lat = (ds.string('x00200062') || ds.string('x00200060') || '').toUpperCase();
  const frames = Number(ds.string('x00280008') || 1) || 1;
  const info: DicomInfo = {
    patientName: utf8(ds, 'x00100010').replace(/\^+/g, ' ').trim(), patientId: utf8(ds, 'x00100020'),
    date: (ds.string('x00080020') || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
    eye: lat === 'R' ? 'OD' : lat === 'L' ? 'OS' : '', modality: ds.string('x00080060') || '', frames,
  };
  const px = ds.elements.x7fe00010;
  if (!px) throw new Error('This DICOM file has no image (it may be a report or raw data).');
  const syntax = ds.string('x00020010') || '';
  const frame = Math.floor((frames - 1) / 2);
  if (syntax === JPEG) {
    const bot = px.basicOffsetTable?.length ? px.basicOffsetTable : dicomParser.createJPEGBasicOffsetTable(ds, px);
    return { info, jpeg: dicomParser.readEncapsulatedImageFrame(ds, px, frame, bot) as Uint8Array };
  }
  if (!UNCOMPRESSED.has(syntax)) throw new Error('This DICOM compression is not supported. Export the image as JPEG or PNG from the device.');

  const height = ds.uint16('x00280010') ?? 0, width = ds.uint16('x00280011') ?? 0;
  const spp = ds.uint16('x00280002') ?? 1, bits = ds.uint16('x00280100') ?? 8;
  const photometric = ds.string('x00280004') || 'MONOCHROME2';
  const signed = ds.uint16('x00280103') === 1, planar = ds.uint16('x00280006') === 1;
  const size = width * height * spp * (bits / 8);
  const start = px.dataOffset + frame * size;
  if (!width || !height || ![8, 16].includes(bits) || start + size > px.dataOffset + px.length) throw new Error('This DICOM image is incomplete or uses an unsupported format.');
  if (!(spp === 1 && /^MONOCHROME[12]$/.test(photometric)) && !(spp === 3 && photometric === 'RGB' && bits === 8)) throw new Error(`This DICOM colour format (${photometric}) is not supported. Export it as JPEG or PNG.`);

  const rgba = new Uint8ClampedArray(width * height * 4);
  const count = width * height;
  if (spp === 3) {
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = bytes[start + (planar ? c * count + i : i * 3 + c)];
      rgba[i * 4 + 3] = 255;
    }
    return { info, pixels: { width, height, rgba } };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const at = bits === 8 ? (i: number) => (signed ? view.getInt8(start + i) : bytes[start + i]) : (i: number) => (signed ? view.getInt16(start + i * 2, true) : view.getUint16(start + i * 2, true));
  const slope = Number(ds.string('x00281053') || 1), intercept = Number(ds.string('x00281052') || 0);
  let centre = Number((ds.string('x00281050') || '').split('\\')[0] || NaN), width_ = Number((ds.string('x00281051') || '').split('\\')[0] || NaN);
  if (!(width_ > 0) || Number.isNaN(centre)) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < count; i++) { const v = at(i) * slope + intercept; if (v < lo) lo = v; if (v > hi) hi = v; }
    centre = (lo + hi) / 2; width_ = Math.max(hi - lo, 1);
  }
  const invert = photometric === 'MONOCHROME1';
  for (let i = 0; i < count; i++) {
    let g = ((at(i) * slope + intercept - centre) / width_ + 0.5) * 255;
    if (invert) g = 255 - g;
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g;
    rgba[i * 4 + 3] = 255;
  }
  return { info, pixels: { width, height, rgba } };
}

function utf8(ds: ReturnType<typeof dicomParser.parseDicom>, tag: string): string {
  const e = ds.elements[tag];
  if (!e) return '';
  const b = ds.byteArray.slice(e.dataOffset, e.dataOffset + e.length) as Uint8Array;
  const cs = ds.string('x00080005') || '';
  const enc = /192/.test(cs) ? 'utf-8' : /127/.test(cs) ? 'iso-8859-6' : 'latin1';
  return new TextDecoder(enc).decode(b).replace(/\0/g, '').trim();
}
