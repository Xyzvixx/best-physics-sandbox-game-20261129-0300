// SCRAPFORGE — capture-frame.js
// Frame capture for the screenshot tooling: turn the game canvas into
// a JPEG data URL that fits the entry's screenshot budget. The kit
// caps each screenshot at 256 KiB; this module aims lower (245,760
// bytes) and walks a quality ladder from 0.94 down to 0.42, returning
// the first encoding that fits. Nothing in here is imported by the
// game itself — the capture scripts call it with the live canvas —
// so the module stays dependency-free and safe to import anywhere,
// including Node (it only touches a canvas when asked to encode one).
//
// A data URL carries base64, so its byte size is estimated from its
// length: every 4 base64 characters hold 3 bytes, minus padding.

export const MAX_FRAME_BYTES = 245760;

// The JPEG quality ladder, best first. The top step is near-lossless
// for a flat-colour canvas; the bottom step is the floor the tooling
// accepts before giving up and returning the smallest encoding anyway.
export const JPEG_QUALITY_LADDER = [0.94, 0.88, 0.8, 0.72, 0.64, 0.56, 0.48, 0.42];

export function dataUrlByteSize(dataUrl) {
  if (typeof dataUrl !== 'string') return 0;
  const comma = dataUrl.indexOf(',');
  const body = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  let padding = 0;
  if (body.endsWith('==')) padding = 2;
  else if (body.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
}

function encodeWithToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('canvas.toBlob produced no image'));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve({
          dataUrl: String(reader.result),
          bytes: blob.size,
        });
        reader.onerror = () => reject(new Error('could not read the encoded frame'));
        reader.readAsDataURL(blob);
      }, 'image/jpeg', quality);
    } catch (err) {
      reject(err);
    }
  });
}

function encodeWithDataUrl(canvas, quality) {
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, bytes: dataUrlByteSize(dataUrl) };
}

// Encode the canvas as a JPEG data URL within maxBytes (default
// MAX_FRAME_BYTES). Resolves to { dataUrl, bytes, quality, width,
// height }: the first ladder step that fits, or the smallest step when
// nothing fits. Rejects only when the canvas cannot be encoded at all.
export async function captureFrame(canvas, options) {
  const opts = options || {};
  if (!canvas || !(canvas.width > 0) || !(canvas.height > 0)) {
    throw new Error('captureFrame needs a canvas with a non-zero size');
  }
  const maxBytes = opts.maxBytes || MAX_FRAME_BYTES;
  const ladder = opts.qualities || JPEG_QUALITY_LADDER;
  const useBlob = typeof canvas.toBlob === 'function';
  let smallest = null;
  for (const quality of ladder) {
    const encoded = useBlob
      ? await encodeWithToBlob(canvas, quality)
      : encodeWithDataUrl(canvas, quality);
    const result = {
      dataUrl: encoded.dataUrl,
      bytes: encoded.bytes,
      quality,
      width: canvas.width,
      height: canvas.height,
    };
    if (!smallest || result.bytes < smallest.bytes) smallest = result;
    if (result.bytes <= maxBytes) return result;
  }
  return smallest;
}
