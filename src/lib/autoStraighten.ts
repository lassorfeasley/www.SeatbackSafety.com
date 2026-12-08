import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import languageUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import { confidentReading, readingLineScore, visualOrientation, type Reading, type ScanOrientation } from './scanOrientation';
import { supabase } from './supabase';
import { scanCrease } from './panelEdges';
import { scanPaperTilt, scanPaperCorners } from './scanAlignment';

function preview(source: HTMLImageElement | HTMLCanvasElement, rotation: number, limit: number) {
  const angle = rotation * Math.PI / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const width = source.width * c + source.height * s, height = source.width * s + source.height * c;
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

// Panels from the same source share the same measured orientation.
const recentResults = new Map<string, ScanOrientation>();

async function recognizeDirection(source: HTMLCanvasElement, signal: AbortSignal, creaseQuarter: number | null) {
  const langPath = new URL('.', new URL(languageUrl, document.baseURI)).href;
  signal.throwIfAborted();
  // Worker initialization errors can arrive through the callback before a worker is returned.
  const worker = await new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    createWorker('eng', OEM.LSTM_ONLY, {
      workerPath, corePath, langPath,
      errorHandler: () => reject(new Error('Could not load text recognition. Try again or use the rotation arrows.')),
    }).then(resolve, reject);
  });
  const abort = () => { void worker.terminate(); };
  signal.addEventListener('abort', abort, {once: true});
  try {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const results: Reading[] = [];
    for (const degrees of [0, 90, 180, 270]) {
      if (creaseQuarter !== null && degrees % 180 !== creaseQuarter) continue;
      signal.throwIfAborted();
      const {data: page} = await worker.recognize(degrees ? preview(source, degrees, 1600) : source, {}, { blocks: true });
      const reading = { degrees, score: 0, lines: 0 };
      for (const block of page.blocks ?? []) for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          const score = readingLineScore(line.words);
          reading.score += score;
          if (score > 0) reading.lines++;
        }
      }
      results.push(reading);
    }
    return confidentReading(results, creaseQuarter);
  } finally {
    signal.removeEventListener('abort', abort);
    await worker.terminate();
  }
}

// The paper outline fixes the axis. Use the original scan at the OCR scale so
// small captions and numbered illustrations survive the rotation comparison.
export function readAlongPaperAxis(image: HTMLImageElement, tilt: number, quarter: number, signal: AbortSignal) {
  const axis = Math.abs(Math.round(quarter / 90) % 2) * 90;
  return recognizeDirection(preview(image, -tilt, 1600), signal, axis);
}

export async function analyzeScan(image: HTMLImageElement, signal: AbortSignal) {
  signal.throwIfAborted();
  const key = image.currentSrc || image.src;
  const previous = recentResults.get(key);
  if (previous) return previous;
  const small = preview(image, 0, 1100);
  const edgeTilt = scanPaperTilt(image);
  const level = edgeTilt ? preview(image, -edgeTilt, 1100) : small;
  const crease = scanCrease(level.getContext('2d')!.getImageData(0, 0, level.width, level.height));
  const creaseQuarter = crease?.quarter ?? null;
  const tilt = edgeTilt ?? crease?.tilt ?? null;
  const source = preview(image, -(tilt ?? 0), 1600);
  let upright = await recognizeDirection(source, signal, creaseQuarter).catch(() => null);
  signal.throwIfAborted();
  const directionSource = upright === null ? 'vision' : 'text';
  if (upright === null) {
    // The layout service reads diagrams and scripts outside our local OCR language.
    const jpeg = source.toDataURL('image/jpeg', .82).split(',')[1];
    const { data, error } = await supabase.functions.invoke('plan-card-panels', { body: { previews: [jpeg] }, signal });
    signal.throwIfAborted();
    if (!error) {
      const proposal = visualOrientation(data?.panels, source.width, source.height);
      if (proposal !== null && (creaseQuarter === null || proposal % 180 === creaseQuarter)) upright = proposal;
    }
  }
  const corners = scanPaperCorners(image);
  const length = (a: number[], b: number[]) => Math.hypot((b[0]-a[0])*image.width, (b[1]-a[1])*image.height);
  const paperAspect = corners ? length(corners[0], corners[1]) / length(corners[0], corners[3]) : undefined;
  const result: ScanOrientation = { upright, tilt, creaseQuarter, directionSource, paperAspect };
  if (key && !key.startsWith('data:') && upright !== null) {
    if (recentResults.size >= 24) recentResults.delete(recentResults.keys().next().value!);
    recentResults.set(key, result);
  }
  return result;
}
