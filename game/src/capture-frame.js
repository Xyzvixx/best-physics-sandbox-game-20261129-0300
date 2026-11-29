// SCRAPFORGE — capture-frame.js
// Turns the live 1280x800 game canvas into a submission JPEG inside the
// 256 KiB cap, exactly as the flight entry did: copy the canvas onto a
// fresh snapshot canvas first (so the capture never depends on the
// game's own canvas staying put), then step the JPEG quality down until
// the bytes fit. The game only calls this from the S key and the shot
// flow; screenshots/ ships the staged captures, not live downloads.

const CAPTURE_WIDTH = 1280;
const CAPTURE_HEIGHT = 800;
const JPEG_PREFIX = 'data:image/jpeg;base64,';
const DEFAULT_CAP_BYTES = 262144;
const FIRST_QUALITY = 88;
const LAST_QUALITY = 4;
const QUALITY_STEP = 4;

export function captureCurrentCanvas(canvas) {
  if (!canvas || canvas.width !== CAPTURE_WIDTH || canvas.height !== CAPTURE_HEIGHT) {
    throw new Error('Capture requires a 1280x800 game canvas.');
  }
  const snapshot = document.createElement('canvas');
  snapshot.width = CAPTURE_WIDTH;
  snapshot.height = CAPTURE_HEIGHT;
  const snapshotCtx = snapshot.getContext('2d');
  if (!snapshotCtx) throw new Error('Could not create capture canvas.');
  snapshotCtx.drawImage(canvas, 0, 0);
  return snapshot;
}

// Byte size of a base64 JPEG data URL, accounting for the '=' padding
// the encoder appends (each padding char removes one byte).
function jpegBytes(dataUrl) {
  if (!dataUrl.startsWith(JPEG_PREFIX)) {
    throw new Error('This browser did not produce a JPEG.');
  }
  const base64 = dataUrl.slice(JPEG_PREFIX.length);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
}

export function encodeSubmissionJpeg(canvas, maxBytes = DEFAULT_CAP_BYTES) {
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError('Capture byte limit must be a positive integer.');
  }
  const snapshot = captureCurrentCanvas(canvas);
  for (
    let qualityPercent = FIRST_QUALITY;
    qualityPercent >= LAST_QUALITY;
    qualityPercent -= QUALITY_STEP
  ) {
    const quality = qualityPercent / 100;
    const dataUrl = snapshot.toDataURL('image/jpeg', quality);
    const bytes = jpegBytes(dataUrl);
    if (bytes <= maxBytes) {
      return { dataUrl, quality, bytes, approxBytes: bytes };
    }
  }
  throw new Error('This frame cannot fit the screenshot cap without changing dimensions.');
}

export function downloadCapture(canvas, filename = 'scrapforge-capture.jpg') {
  const capture = encodeSubmissionJpeg(canvas);
  const anchor = document.createElement('a');
  anchor.href = capture.dataUrl;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
  }
  return { bytes: capture.bytes, quality: capture.quality };
}
