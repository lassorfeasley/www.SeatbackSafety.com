import { analyzeScan } from './autoStraighten';
import type { ScanOrientation as Result } from './scanOrientation';
const inFlight = new Map<string, Promise<Result>>();
const results = new Map<string, Result>();
const fileIds = new WeakMap<File, string>();
let tail: Promise<unknown> = Promise.resolve();

export function fileOrientationId(file: File) {
  const existing = fileIds.get(file);
  if (existing) return existing;
  const id = crypto.randomUUID();
  fileIds.set(file, id);
  return id;
}

// v2 could contain OCR from a native display thumbnail under the original scan ID.
const cachePrefix = 'scan-orientation-v3-';

export function cachedOrientation(id: string): Result | undefined {
  if (results.has(id)) return results.get(id);
  try {
    const saved = JSON.parse(sessionStorage.getItem(cachePrefix + id) || 'null');
    if (saved?.dimensions?.width > 0 && saved?.dimensions?.height > 0 && [null,0,90].includes(saved.creaseQuarter) &&
        ([0,90,180,270].includes(saved.upright) || (saved.upright === null && saved.creaseQuarter !== null)) &&
        (saved.tilt === null || Number.isFinite(saved.tilt))) return saved;
  } catch { /* Session storage is optional. */ }
}

function remember(id: string, result: Result) {
  if (results.size >= 256) results.delete(results.keys().next().value!);
  results.set(id, result);
  if (result.upright !== null || result.creaseQuarter !== null) {
    try { sessionStorage.setItem(cachePrefix + id, JSON.stringify(result)); } catch { /* Optional cache. */ }
  }
}

// Uploads get independent archive IDs even when a file is retried or reused.
export function startUploadOrientation(scanId: string, file: File) {
  const pending = checkOrientation(fileOrientationId(file), file).then(result => {
    remember(scanId, result);
    return result;
  }).finally(() => inFlight.delete(scanId));
  inFlight.set(scanId, pending);
  void pending.catch(() => {});
}

// Serialize OCR workers across a batch. Selecting a scan joins the same job,
// whether the original is supplied as an uploaded file or a signed archive URL.
export function checkOrientation(id: string, source: string | File | HTMLImageElement, retry = false) {
  const pending = inFlight.get(id);
  if (pending) return pending;
  const cached = cachedOrientation(id);
  if (cached && (!retry || cached.upright !== null)) return Promise.resolve(cached);
  const job = tail.then(async () => {
    let url: string | undefined;
    try {
      const image = source instanceof HTMLImageElement ? source : new Image();
      if (!(source instanceof HTMLImageElement)) {
        image.crossOrigin = 'anonymous';
        image.src = typeof source === 'string' ? source : (url = URL.createObjectURL(source));
        await image.decode();
      }
      const result = { ...await analyzeScan(image, new AbortController().signal),
        dimensions: { width: image.naturalWidth, height: image.naturalHeight } };
      remember(id, result);
      return result;
    } finally {
      if (url) URL.revokeObjectURL(url);
      inFlight.delete(id);
    }
  });
  inFlight.set(id, job);
  tail = job.catch(() => {});
  return job;
}
