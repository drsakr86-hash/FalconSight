import { type DicomInfo, isDicom, readDicom } from '../core/dicom';

const MAX = 1600;

/** Redraws the picture, which limits its size and drops camera metadata. */
async function toJpeg(src: ImageBitmap | HTMLCanvasElement, max = MAX): Promise<string> {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}

export async function readImage(file: File): Promise<{ dataUrl: string; dicom?: DicomInfo }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isDicom(bytes)) {
    try { return { dataUrl: await toJpeg(await createImageBitmap(file)) }; } catch { throw new Error(`${file.name}: this is not a picture or DICOM file the app can read.`); }
  }
  const d = readDicom(bytes);
  if (d.jpeg) return { dataUrl: await toJpeg(await createImageBitmap(new Blob([d.jpeg as BlobPart], { type: 'image/jpeg' }))), dicom: d.info };
  const c = document.createElement('canvas');
  c.width = d.pixels!.width; c.height = d.pixels!.height;
  c.getContext('2d')!.putImageData(new ImageData(d.pixels!.rgba as Uint8ClampedArray<ArrayBuffer>, c.width, c.height), 0, 0);
  return { dataUrl: await toJpeg(c), dicom: d.info };
}

/** Logos and signatures: kept as PNG so a transparent background survives. */
export async function readLogo(file: File): Promise<string> {
  const b = await createImageBitmap(file);
  const k = Math.min(1, 500 / Math.max(b.width, b.height));
  const c = document.createElement('canvas');
  c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
