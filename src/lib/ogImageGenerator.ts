import { foldedOgLayout } from './trifoldOg';
import { supabase } from './supabase';
import type { Panel, Crease, CoverDesignation } from '@/components/FoldEditor/types';

const OG_SIZE = 1200;
const BG_COLOR = '#ebeaef';
const SHADOW_COLOR = '#a8a7b2';
const SHADOW_OFFSET_X = 100;
const SHADOW_OFFSET_Y = 100;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!url.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export interface OgImageInput {
  panels: Panel[];
  creases: Crease[];
  cover: CoverDesignation;
  pivotIndex?: number;
  displayUrls: Record<string, string>;
  secondPanel?: {
    panelId: string;
    offsetX: number; // normalised -1..1 (0 = centered behind cover)
  };
}

/**
 * Generate a 1200x1200 OG image as a JPEG Blob.
 *
 * If secondPanel is provided, two panels are composited: the second panel
 * is drawn first (behind), offset horizontally, then the cover panel is
 * drawn on top. Otherwise only the cover panel is rendered.
 */
export async function generateOgImage(
  input: OgImageInput
): Promise<Blob> {
  const { panels, cover, displayUrls, secondPanel } = input;

  const coverSidePanels = panels
    .filter((p) => p.side === cover.side)
    .sort((a, b) => a.panel_index - b.panel_index);

  if (coverSidePanels.length === 0) throw new Error('No panels on cover side');

  const coverPanelDef = coverSidePanels.find((p) => p.panel_index === cover.spreadIndex)
    ?? coverSidePanels[0];

  const coverUrl = displayUrls[coverPanelDef.id] || coverPanelDef.thumbnail_url;
  if (!coverUrl) throw new Error('No image URL for cover panel');

  const coverImg = await loadImage(coverUrl);

  const canvas = document.createElement('canvas');
  canvas.width = OG_SIZE;
  canvas.height = OG_SIZE;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = BG_COLOR;
  ctx.fillRect(0, 0, OG_SIZE, OG_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const targetH = 900;

  if (secondPanel) {
    const secondDef = panels.find((p) => p.id === secondPanel.panelId);
    const secondUrl = secondDef
      ? (displayUrls[secondDef.id] || secondDef.thumbnail_url)
      : null;

    if (secondDef && secondUrl) {
      const secondImg = await loadImage(secondUrl);

      const g = foldedOgLayout(coverImg.naturalWidth / coverImg.naturalHeight,
        secondImg.naturalWidth / secondImg.naturalHeight, secondPanel.offsetX);
      ctx.scale(OG_SIZE, OG_SIZE);
      ctx.fillStyle = SHADOW_COLOR;
      ctx.fillRect(g.left + g.shadow, g.top + g.shadow, g.width, g.height);
      ctx.drawImage(secondImg, g.secondX, g.top, g.secondW, g.height);
      ctx.drawImage(coverImg, g.coverX, g.top, g.coverW, g.height);
    } else {
      drawSinglePanel(ctx, coverImg, targetH);
    }
  } else {
    drawSinglePanel(ctx, coverImg, targetH);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to create OG image blob'));
      },
      'image/jpeg',
      0.92
    );
  });
}

function drawSinglePanel(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetH: number,
) {
  const w = img.naturalWidth * (targetH / img.naturalHeight);
  const maxW = OG_SIZE - 2 * SHADOW_OFFSET_X;
  const scale = Math.min(1, maxW / w);
  const dw = w * scale;
  const dh = targetH * scale;

  const combinedH = SHADOW_OFFSET_Y + dh;
  const originX = OG_SIZE / 2 - dw / 2;
  const originY = OG_SIZE / 2 - combinedH / 2;

  ctx.fillStyle = SHADOW_COLOR;
  ctx.fillRect(originX + SHADOW_OFFSET_X, originY + SHADOW_OFFSET_Y, dw, dh);
  ctx.drawImage(img, originX, originY, dw, dh);
}

/**
 * Generate the OG image and upload it to the derivatives bucket.
 */
export async function generateAndUploadOgImage(
  cardId: string,
  input: OgImageInput
): Promise<{ success: boolean; url?: string; localUrl?: string; error?: string }> {
  try {
    const blob = await generateOgImage(input);
    const localUrl = URL.createObjectURL(blob);
    const path = `${cardId}/og.jpg`;

    const { error } = await supabase.storage.from('derivatives').upload(path, blob, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '0',
    });

    if (error) {
      URL.revokeObjectURL(localUrl);
      return { success: false, error: error.message };
    }

    const { data } = supabase.storage.from('derivatives').getPublicUrl(path);
    return { success: true, url: data.publicUrl, localUrl };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Generate a 1200x1200 OG image from a single scan URL (or blob: URL) and upload it.
 * Returns the generated blob as a local object URL for immediate display,
 * avoiding CDN cache delay.
 */
export async function generateAndUploadOgFromScan(
  cardId: string,
  scanUrl: string
): Promise<{ success: boolean; url?: string; localUrl?: string; error?: string }> {
  try {
    const img = await loadImage(scanUrl);

    const canvas = document.createElement('canvas');
    canvas.width = OG_SIZE;
    canvas.height = OG_SIZE;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, OG_SIZE, OG_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    drawSinglePanel(ctx, img, 900);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to create OG blob'))),
        'image/jpeg',
        0.92
      );
    });

    const localUrl = URL.createObjectURL(blob);

    const path = `${cardId}/og.jpg`;
    const { error } = await supabase.storage.from('derivatives').upload(path, blob, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '0',
    });

    if (error) {
      URL.revokeObjectURL(localUrl);
      return { success: false, error: error.message };
    }

    const { data } = supabase.storage.from('derivatives').getPublicUrl(path);
    return { success: true, url: data.publicUrl, localUrl };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
