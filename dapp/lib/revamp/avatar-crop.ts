const FORMAT_ERROR = "Choose a JPG, PNG or WebP photo up to 5 MB.";
const DIMENSION_ERROR = "Choose a photo up to 8192 pixels per side and 24 megapixels.";
const DECODE_ERROR = "This photo could not be opened. Try another image.";
const EXPORT_ERROR = "This photo could not be saved. Try another image.";
const JPEG_PREFIX = "data:image/jpeg;base64,";

function isSupportedPhoto(type: string, header: DataView) {
  switch (type) {
    case "image/jpeg": return header.getUint16(0) === 0xffd8 && header.getUint8(2) === 0xff;
    case "image/png": return header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a;
    case "image/webp": return header.getUint32(0) === 0x52494646 && header.getUint32(8) === 0x57454250;
    default: return false;
  }
}

export async function decodeAvatar(file: File) {
  if (file.size < 12 || file.size > 5 * 1024 * 1024) throw new Error(FORMAT_ERROR);
  const header = await file.slice(0, 12).arrayBuffer().catch(() => { throw new Error(DECODE_ERROR); });
  if (!isSupportedPhoto(file.type, new DataView(header))) throw new Error(FORMAT_ERROR);
  if (typeof createImageBitmap !== "function") throw new Error("Please use a browser that supports photo editing.");
  const image = await createImageBitmap(file, { imageOrientation: "from-image" })
    .catch(() => { throw new Error(DECODE_ERROR); });
  const { width, height } = image;
  if (!width || !height || Math.max(width, height) > 8192 || width * height > 24_000_000) {
    image.close();
    throw new Error(DIMENSION_ERROR);
  }
  return image;
}

export type AvatarFrame = { image: ImageBitmap; x: number; y: number; size: number; zoom: number };

// Keep the crop in source pixels, independent of screen size and pixel density.
export function avatarFrame(image: ImageBitmap, zoom = 125, centerX = image.width / 2, centerY = image.height / 2): AvatarFrame {
  // At 100% expose the entire shorter side. The design's 125% starting
  // position fills the 470×320 stage around a 272px circle, even on mobile.
  const side = Math.min(image.width, image.height);
  const cover = Math.max(470 / image.width, 320 / image.height) * side / 272;
  const initial = Math.max(1.25, cover);
  const scale = zoom <= 125 ? 1 + (initial - 1) * (zoom - 100) / 25 : initial * zoom / 125;
  const size = side / scale;
  const x = Math.max(0, Math.min(image.width - size, centerX - size / 2));
  const y = Math.max(0, Math.min(image.height - size, centerY - size / 2));
  return { image, x, y, size, zoom };
}

export function drawAvatar(canvas: HTMLCanvasElement, { image, x, y, size }: AvatarFrame, diameter: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(EXPORT_ERROR);
  const scale = diameter / size;
  const left = (canvas.width - diameter) / 2 - x * scale;
  const top = (canvas.height - diameter) / 2 - y * scale;
  const width = image.width * scale, height = image.height * scale;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  ctx.fillRect(left, top, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, left, top, width, height);
}

// Chrome can add an ICC profile even to a fresh sRGB canvas. Remove optional
// metadata before preview, hashing and publication. Keep the JFIF header and
// stop at the first scan so the compressed pixels are never reinterpreted.
function canvasJpeg(url: string) {
  const data = atob(url.slice(JPEG_PREFIX.length));
  if (!data.startsWith("\xff\xd8") || !data.endsWith("\xff\xd9")) throw new Error(EXPORT_ERROR);
  let kept = "", start = 0;
  for (let at = 2; at < data.length - 2;) {
    if (data.charCodeAt(at) !== 0xff) throw new Error(EXPORT_ERROR);
    const marker = data.charCodeAt(at + 1);
    if (marker === 0xda) break;
    const size = data.charCodeAt(at + 2) * 256 + data.charCodeAt(at + 3);
    const end = at + 2 + size;
    if (!(size >= 2 && end <= data.length - 2)) throw new Error(EXPORT_ERROR);
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      kept += data.slice(start, at);
      start = end;
    }
    at = end;
  }
  return start ? JPEG_PREFIX + btoa(kept + data.slice(start)) : url;
}

export function exportAvatar(frame: AvatarFrame) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  drawAvatar(canvas, frame, 256);
  // Re-encode pixels only. Never persist the original file or its EXIF metadata.
  for (const quality of [0.9, 0.8, 0.7, 0.6, 0.5]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (!url.startsWith(JPEG_PREFIX)) break;
    const bytes = Math.floor(url.slice(JPEG_PREFIX.length).replace(/=+$/, "").length * 3 / 4);
    if (bytes > 0 && bytes <= 64 * 1024) return canvasJpeg(url);
  }
  throw new Error(EXPORT_ERROR);
}
