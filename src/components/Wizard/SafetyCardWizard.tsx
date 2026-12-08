import { suggestScanRotation } from '@/lib/cropFeedback';
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { orientationQuarter } from '@/lib/scanOrientation';
import { checkOrientation, fileOrientationId } from '@/lib/scanOrientationQueue';
import { assignedFaceScans, associatedScanFaces, facesInScanName, placeTaggedScans, taggedScanForFace } from '@/lib/scanFaces';
import { readDraft, writeDraft } from '@/lib/intakeDraft';
import { reconcilePanelSizes, type PanelDraft } from '@/lib/autoPanels';
import { foldoutLayoutKey, foldoutSources } from '@/lib/foldoutCrop';
import { enforcePanelSizes } from '@/lib/pairedCropSize';
import { StepIndicator } from './StepIndicator';
import { CardInfoStep } from './CardInfoStep';
import { ImageLibraryStep } from './ImageLibraryStep';
import { nextUncroppedFace } from './cropOrder';
import { CropStep } from './CropStep';
import { AssignedPanelCrops } from './AssignedPanelCrops';
import { folderPreset, isTrifold, matchesFolder } from './foldPresets';
import { FoldStep } from './FoldStep';
import { GalleryStep } from './GalleryStep';
import { extractCropWithRotation } from '@/components/PanelCropper/utils';
import {
  saveCardToLibrary,
  fetchCardDetail,
  fetchCardForCropEditing,
  saveReviewedPanels,
  type CropEditData,
  type ScanInfo,
  updateCardFolds,
  updateCardPanels,
} from '@/lib/safetyCardService';
import type { WizardState, PanelSlot, PanelSide, LibraryImage, CardMetadata, CardMode } from './types';
import { EMPTY_METADATA } from './types';
import type { CropRegion } from '@/components/PanelCropper/types';
import type { Crease, Side, FoldDirection } from '@/components/FoldEditor/types';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { Loader2 } from 'lucide-react';


// Generate default creases for a given panel count
function generateDefaultCreases(panelCount: number): Crease[] {
  const creases: Crease[] = [];
  for (let i = 0; i < panelCount - 1; i++) {
    creases.push({
      side: 'front',
      between_panel: i,
      fold_direction: i % 2 === 0 ? 'forward' : 'backward',
      unfold_sequence: i,
    });
    creases.push({
      side: 'back',
      between_panel: i,
      fold_direction: i % 2 === 0 ? 'backward' : 'forward',
      unfold_sequence: i,
    });
  }
  return creases;
}

// Generate empty slots for a given panel count
function generateSlots(panelCount: number): PanelSlot[] {
  const slots: PanelSlot[] = [];
  for (let i = 0; i < panelCount; i++) {
    slots.push({ panelIndex: i, side: 'front', imageId: null, cropRegion: null, thumbnailUrl: null, rotation: 0, dirty: false });
    slots.push({ panelIndex: i, side: 'back', imageId: null, cropRegion: null, thumbnailUrl: null, rotation: 0, dirty: false });
  }
  return slots;
}

interface SafetyCardWizardProps {
  intake?: boolean;
  onBusyChange?: (busy: boolean) => void;
  importedScans?: ScanInfo[];
  suggestedCover?: { spreadIndex: number; side: Side } | null;
  onSaveComplete?: (cardId: string) => void;
  onBackToLibrary?: (savingSlot?: { panelIndex: number; side: string }) => void;
  editCardId?: string;
  initialStep?: 3 | 4;
  panelDraft?: PanelDraft;
  initialSlot?: { panelIndex: number; side: 'front' | 'back' };
}

export const SafetyCardWizard: React.FC<SafetyCardWizardProps> = ({
  intake, importedScans, suggestedCover, onBusyChange,
  onSaveComplete,
  onBackToLibrary,
  editCardId,
  initialStep,
  initialSlot,
  panelDraft,
}) => {
  const isEditMode = !!editCardId;

  const [state, commitState] = useState<WizardState>({
    currentStep: initialStep ?? 1,
    metadata: { ...EMPTY_METADATA },
    cardMode: 'structured',
    panelCount: 0,
    images: [],
    slots: [],
    cropWidth: null,
    cropHeight: null,
    creases: [],
    cover: { spreadIndex: 0, side: 'front' },
    pivotIndex: null,
    isBooklet: false,
    ogImageIndex: null,
    activeSlot: null,
    selectedImageId: null,
  });

  const setState = useCallback((update: (prev: WizardState) => WizardState) => {
    commitState(prev => {
      const next = update(prev);
      if (next.slots === prev.slots) return next;
      const slots = enforcePanelSizes(next.slots, prev.slots);
      return slots === next.slots ? next : { ...next, slots };
    });
  }, []);

  const [editLoading, setEditLoading] = useState(isEditMode);
  const foldKey = `intake-folds-${editCardId}`;
  const coverReviewed = useRef(false);
  const baseline = useRef<CropEditData | null>(null);
  const [minimumPanels, setMinimumPanels] = useState(1);
  const [draftWarning, setDraftWarning] = useState('');
  const [loadError, setLoadError] = useState('');
  const [editSideIds, setEditSideIds] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  useEffect(() => { onBusyChange?.(isSaving); return () => onBusyChange?.(false); }, [isSaving, onBusyChange]);
  const [saveProgress, setSaveProgress] = useState('');


  // ─── Load existing card data for edit mode ─────────────────────

  useEffect(() => {
    if (!editCardId) return;
    let cancelled = false;

    const load = async () => {
      if (initialStep === 4) {
        const card = await fetchCardDetail(editCardId);
        if (cancelled) return;
        if (!card) { setLoadError('Could not open the fold editor. Reopen the draft to retry.'); setEditLoading(false); return; }

        const panelCount = card.panel_count ?? 0;
        const slots: PanelSlot[] = [];
        for (let i = 0; i < panelCount; i++) {
          const fp = card.panels.find((p) => p.side === 'front' && p.panel_index === i);
          const bp = card.panels.find((p) => p.side === 'back' && p.panel_index === i);
          slots.push({ panelIndex: i, side: 'front', imageId: null, cropRegion: null, thumbnailUrl: fp?.thumbnail_url ?? null, rotation: 0, dirty: false, widthPx: fp?.width_px, heightPx: fp?.height_px });
          slots.push({ panelIndex: i, side: 'back', imageId: null, cropRegion: null, thumbnailUrl: bp?.thumbnail_url ?? null, rotation: 0, dirty: false, widthPx: bp?.width_px, heightPx: bp?.height_px });
        }

        const saved = intake ? JSON.parse(sessionStorage.getItem(foldKey) || 'null') : null;
        const restored = saved?.panelCount === panelCount && saved.format === card.is_booklet ? saved : null;
        const folder = isTrifold(panelCount, card.is_booklet) && !card.creases.length;
        const freshFolder = folder && intake && card.pivotIndex === null && card.cover.side === 'front' && card.cover.spreadIndex === 0;
        coverReviewed.current = !!restored?.coverReviewed || card.creases.length > 0;
        setState((prev) => ({
          ...prev,
          currentStep: 4,
          panelCount,
          slots,
          creases: restored?.creases ?? (card.creases.length > 0 ? card.creases : folder ? folderPreset.creases : generateDefaultCreases(panelCount)),
          cover: restored?.cover ?? (freshFolder ? folderPreset.cover : card.cover),
          pivotIndex: restored ? restored.pivotIndex : freshFolder ? folderPreset.pivotIndex : card.pivotIndex,
          isBooklet: restored?.isBooklet ?? card.is_booklet === true,
        }));
      } else if (initialStep === 3) {
        const editData = await fetchCardForCropEditing(editCardId);
        if (cancelled) return;
        if (!editData || (panelDraft && (!editData.sideIds.front || !editData.sideIds.back ||
            panelDraft.slots.some(s => !editData.scans.some(scan => scan.id === s.imageId && scan.downloadUrl))))) {
          setLoadError('Could not load the scans for review. Return to the card and try again.');
          setEditLoading(false);
          return;
        }

        baseline.current = editData;
        setEditSideIds(editData.sideIds);

        const images: LibraryImage[] = editData.scans.map((scan) => ({
          id: scan.id,
          imageFile: null,
          imageUrl: scan.downloadUrl,
          thumbnailUrl: scan.thumbnailUrl,
          imageDimensions: null,
          label: scan.originalFilename,
          rotation: 0,
        }));

        setMinimumPanels(Math.max(1, ...editData.panels.map(p => p.panelIndex + 1)));
        const keepLayout = editData.panels.length > 0;
        const panelCount = panelDraft ? (keepLayout ? Math.max(editData.panelCount, panelDraft.count) : panelDraft.count) : editData.panelCount;
        const slots: PanelSlot[] = [];
        for (let i = 0; i < panelCount; i++) {
          for (const side of ['front', 'back'] as PanelSide[]) {
            const panelData = editData.panels.find((p) => p.panelIndex === i && p.side === side);
            if (panelData) {
              const img = images.find((im) => im.id === panelData.scanId);
              if (img) {
                img.rotation = panelData.rotationDeg;
                img.rotationSource = 'edited';
              }
              slots.push({
                panelIndex: i,
                side,
                imageId: panelData.scanId,
                cropRegion: { id: `crop-${i}-${side}`, x: panelData.cropX, y: panelData.cropY, width: panelData.cropWidth, height: panelData.cropHeight },
                thumbnailUrl: panelData.thumbnailUrl,
                rotation: panelData.rotationDeg,
                dirty: false,
              });
            } else {
              const proposal = panelDraft?.slots.find(s => s.panelIndex === i && s.side === side);
              slots.push(proposal ?? { panelIndex: i, side, imageId: null, cropRegion: null, thumbnailUrl: null, rotation: 0, dirty: false });
            }
          }
        }

        if (intake) {
          const draft = await readDraft<{ dirty: PanelSlot[]; baseline: CropEditData['savedSlots'] }>(`intake-crops-${editCardId}`);
          if (cancelled) return;
          if (draft) {
            for (const [i, slot] of slots.entries()) {
              const key = `${slot.side}:${slot.panelIndex}`;
              const pending = draft.dirty.find(d => d.panelIndex === slot.panelIndex && d.side === slot.side);
              if (pending && JSON.stringify(draft.baseline[key]) === JSON.stringify(editData.savedSlots[key]) &&
                  (!pending.imageId || images.some(image => image.id === pending.imageId))) slots[i] = pending;
            }
          }
        }
        setState((prev) => {
          const base = {
            ...prev,
            currentStep: 3 as const,
            panelCount,
            images,
            slots: intake ? placeTaggedScans(images, slots) : slots,
            cropWidth: editData.cropWidth,
            cropHeight: editData.cropHeight,
            isBooklet: keepLayout || !panelDraft ? editData.isBooklet : panelDraft.booklet,
            cover: keepLayout || !panelDraft?.cover ? editData.cover : panelDraft.cover,
          };

          if (intake && !initialSlot && !keepLayout && images.length && !assignedFaceScans(images, slots)) {
            const slot = nextUncroppedFace(panelCount, base.isBooklet, slots);
            if (slot) {
              base.activeSlot = { panelIndex: slot.panelIndex, side: slot.side };
              base.selectedImageId = slots.find(s => s.side === slot.side && s.panelIndex === slot.panelIndex)?.imageId ?? taggedScanForFace(images, slot);
            }
          }
          if (initialSlot) {
            const existing = slots.find(
              (s) => s.panelIndex === initialSlot.panelIndex && s.side === initialSlot.side
            );
            base.activeSlot = { panelIndex: initialSlot.panelIndex, side: initialSlot.side };

            base.selectedImageId = existing?.imageId ?? taggedScanForFace(images, initialSlot);
          }

          return base;
        });
      }

      setEditLoading(false);
    };

    load().catch(() => {
      if (!cancelled) { setLoadError('Could not load the card for editing.'); setEditLoading(false); }
    });
    return () => { cancelled = true; };
  }, [editCardId, initialStep, initialSlot, panelDraft, intake]);

  useEffect(() => {
    if (editLoading || !importedScans?.length || initialStep !== 3) return;
    setState(prev => {
      const added = importedScans.filter(scan => !prev.images.some(img => img.id === scan.id));
      if (!added.length) return prev;
      const images = added.map(scan => ({ id: scan.id, imageFile: null, imageUrl: scan.url!,
        thumbnailUrl: scan.thumbnailUrl ?? undefined, label: scan.original_filename || 'Scan', rotation: 0,
        imageDimensions: { width: scan.width_px, height: scan.height_px } }));
      const slot = prev.activeSlot ?? nextUncroppedFace(prev.panelCount, prev.isBooklet, prev.slots) ?? prev.slots[0];
      const allImages = [...prev.images, ...images];
      if (images.some(image => facesInScanName(image.label))) {
        return { ...prev, images: allImages, slots: placeTaggedScans(allImages, prev.slots), activeSlot: null, selectedImageId: null };
      }
      const single = importedScans.length === 1 ? importedScans[0] : null;
      const selected = prev.selectedImageId ?? (slot && taggedScanForFace(allImages, slot))
        ?? (single && !facesInScanName(single.original_filename ?? '') ? single.id : null);
      return { ...prev, images: allImages,
        activeSlot: slot ? { panelIndex: slot.panelIndex, side: slot.side } : null,
        selectedImageId: selected };
    });
  }, [importedScans, editLoading, initialStep]);

  useEffect(() => {
    if (!editLoading && suggestedCover && !isTrifold(state.panelCount, state.isBooklet) && !coverReviewed.current) {
      setState(prev => ({ ...prev, cover: suggestedCover }));
    }
  }, [suggestedCover, editLoading, state.panelCount, state.isBooklet]);

  useEffect(() => {
    if (!intake || initialStep !== 3 || editLoading || !baseline.current) return;
    const dirty = state.slots.filter(slot => slot.dirty || (slot.imageId && !slot.cropRegion));
    if (dirty.length) {
      writeDraft(`intake-crops-${editCardId}`, { dirty, baseline: baseline.current.savedSlots })
        .catch(() => setDraftWarning('Browser storage is full. Finish cropping before closing the wizard.'));
    }
  }, [state.slots, intake, editCardId, initialStep, editLoading]);

  useEffect(() => {
    if (intake && !editLoading && initialStep === 4) {
      sessionStorage.setItem(foldKey, JSON.stringify({ panelCount: state.panelCount, format: state.isBooklet,
        coverReviewed: coverReviewed.current, cover: state.cover, pivotIndex: state.pivotIndex,
        creases: state.creases, isBooklet: state.isBooklet }));
    }
  }, [intake, editLoading, initialStep, foldKey, state]);

  useEffect(() => {
    let active = true;
    for (const image of state.images) {
      if (!image.imageUrl || image.rotationSource) continue;
      void checkOrientation(image.id, image.imageFile ?? image.imageUrl).then(result => {
        if (!active) return;
        const angle = orientationQuarter(result, image.rotation) - (result.tilt ?? 0);
        const size = result.dimensions ?? image.imageDimensions;
        const suggestion = size && suggestScanRotation(image.id, size, angle);
        setState(prev => ({ ...prev, images: prev.images.map(img =>
          img.id === image.id && !img.rotationSource ? { ...img, imageDimensions: size,
            rotation: suggestion?.rotation ?? angle, orientationExample: suggestion?.example, rotationSource: 'automatic' } : img
        ) }));
      }).catch(() => {});
    }
    return () => { active = false; };
  }, [state.images]);

  // ─── Derived data ──────────────────────────────────────────────

  const filledSlots = useMemo(
    () => state.slots.filter((s) => s.cropRegion !== null).length,
    [state.slots]
  );

  const totalSlots = state.slots.length;

  // ─── Step navigation ──────────────────────────────────────────

  const goToStep = useCallback((step: 1 | 2 | 3 | 4) => {
    setState((prev) => ({ ...prev, currentStep: step, activeSlot: null, selectedImageId: null }));
  }, []);

  function swapPanels(from: PanelSlot, to: PanelSlot) {
    setState(prev => ({ ...prev, slots: prev.slots.map(s => {
      const other = s === from ? to : s === to ? from : null;
      return other ? { ...other, side: s.side, panelIndex: s.panelIndex, dirty: true, cropExample: undefined, placementReview: undefined, suggestion: other.cropRegion ? 'draft' : undefined } : s;
    }), cover: prev.cover.side === from.side && prev.cover.spreadIndex === from.panelIndex
      ? { side: to.side, spreadIndex: to.panelIndex }
      : prev.cover.side === to.side && prev.cover.spreadIndex === to.panelIndex
        ? { side: from.side, spreadIndex: from.panelIndex } : prev.cover }));
  }

  // ─── Step 1: Card Info ──────────────────────────────────────────

  const handleMetadataChange = useCallback((metadata: CardMetadata) => {
    setState((prev) => ({ ...prev, metadata }));
  }, []);

  const handlePanelCountChange = useCallback((count: number) => {
    setState((prev) => {
      if (count === prev.panelCount) return { ...prev, panelCount: count };

      const newSlots = generateSlots(count);
      const folder = !isEditMode && isTrifold(count, prev.isBooklet);
      const leavingFolder = isTrifold(prev.panelCount, prev.isBooklet) && matchesFolder(prev);
      const newCreases = generateDefaultCreases(count);

      for (const newSlot of newSlots) {
        const existing = prev.slots.find(
          (s) => s.panelIndex === newSlot.panelIndex && s.side === newSlot.side
        );
        if (existing) {
          newSlot.imageId = existing.imageId;
          newSlot.cropRegion = existing.cropRegion;
          newSlot.thumbnailUrl = existing.thumbnailUrl;
          newSlot.rotation = existing.rotation;
          newSlot.dirty = existing.dirty;
          newSlot.suggestion = existing.suggestion;
          newSlot.placementReview = existing.placementReview;
        }
      }

      for (let i = 0; i < newCreases.length; i++) {
        const nc = newCreases[i];
        const existing = prev.creases.find(
          (c) => c.side === nc.side && c.between_panel === nc.between_panel
        );
        if (existing && !leavingFolder) {
          newCreases[i] = { ...existing };
        }
      }

      if (folder) return { ...prev, ...folderPreset, panelCount: count, slots: newSlots };
      return { ...prev, panelCount: count, slots: newSlots, creases: newCreases,
        cover: prev.cover.spreadIndex < count ? prev.cover : { spreadIndex: 0, side: 'front' } };
    });
  }, [isEditMode]);

  // ─── Step 2: Image Library ────────────────────────────────────

  const handleAddImages = useCallback((files: FileList) => {
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;

    setState((prev) => {
      const newImages: LibraryImage[] = imageFiles.map((file, i) => ({
        id: fileOrientationId(file),
        imageFile: file,
        imageUrl: URL.createObjectURL(file),
        imageDimensions: null,
        label: facesInScanName(file.name) ? file.name : `Image ${prev.images.length + i + 1}`,
        rotation: 0,
      }));
      return { ...prev, images: [...prev.images, ...newImages] };
    });
  }, []);

  const handleDeleteImage = useCallback((imageId: string) => {
    setState((prev) => {
      const img = prev.images.find((i) => i.id === imageId);
      if (img) URL.revokeObjectURL(img.imageUrl);

      // Also clear any slots that reference this image
      const updatedSlots = prev.slots.map((slot) =>
        slot.imageId === imageId
          ? { ...slot, sizeCandidate: undefined, imageId: null, cropRegion: null, thumbnailUrl: null, rotation: 0, dirty: true, placementReview: undefined, suggestion: undefined }
          : slot
      );

      return {
        ...prev,
        images: prev.images.filter((i) => i.id !== imageId),
        slots: updatedSlots,
      };
    });
  }, []);

  const handleRotationChange = useCallback((imageId: string, rotation: number) => {
    setState((prev) => ({
      ...prev,
      images: prev.images.map((img) =>
        img.id === imageId ? { ...img, rotation, rotationSource: 'edited' } : img
      ),
    }));
  }, []);

  // ─── Step 3: Crop Panels ─────────────────────────────────────

  const handleSelectSlot = useCallback((panelIndex: number, side: PanelSide) => {
    setState((prev) => {
      const existingSlot = prev.slots.find(
        (s) => s.panelIndex === panelIndex && s.side === side
      );
      return {
        ...prev,
        activeSlot: { panelIndex, side },
        selectedImageId: existingSlot?.imageId ?? taggedScanForFace(prev.images, { panelIndex, side }),
      };
    });
  }, []);

  const handleSelectImage = useCallback((imageId: string) => {
    setState(prev => {
      if ((!intake && isEditMode) || !prev.activeSlot) return { ...prev, selectedImageId: imageId };
      const slots = prev.slots.map(slot => !slot.cropRegion && slot.side === prev.activeSlot?.side &&
        slot.panelIndex === prev.activeSlot.panelIndex && slot.imageId !== imageId ? { ...slot, sizeCandidate: undefined, imageId } : slot);
      return { ...prev, slots, selectedImageId: imageId };
    });
  }, [intake, isEditMode]);

  const handleCancelCrop = useCallback(() => {
    if (initialSlot) {
      onBackToLibrary?.();
    } else {
      setState((prev) => ({ ...prev, activeSlot: null, selectedImageId: null }));
    }
  }, [initialSlot, onBackToLibrary]);

  const handleConfirmCrop = useCallback(
    (
      panelIndex: number,
      side: PanelSide,
      imageId: string,
      region: CropRegion,
      thumbnailUrl: string,
      rotation: number,
      advanceTo?: { panelIndex: number; side: PanelSide }
    ) => {
      setState((prev) => {
        const updatedSlots = prev.slots.map((slot) =>
          slot.panelIndex === panelIndex && slot.side === side
            ? { ...slot, imageId, sizeCandidate: undefined, cropRegion: region, thumbnailUrl, rotation, dirty: true, placementReview: undefined, suggestion: undefined }
            : slot
        );

        const updatedImages = prev.images.map<LibraryImage>((img) =>
          img.id === imageId ? { ...img, rotation, rotationSource: 'edited' } : img
        );

        const nextSlot = advanceTo && updatedSlots.find(
          slot => slot.panelIndex === advanceTo.panelIndex && slot.side === advanceTo.side
        );

        return {
          ...prev,
          slots: updatedSlots,
          images: updatedImages,
          cropWidth: region.width,
          cropHeight: prev.cropHeight ?? region.height,
          ...(initialSlot && !advanceTo
            ? {}
            : { activeSlot: advanceTo ?? null, selectedImageId: nextSlot?.imageId ?? (advanceTo && taggedScanForFace(updatedImages, advanceTo)) ?? null }),
        };
      });

      if (initialSlot && editCardId && !advanceTo) {
        onBackToLibrary?.({ panelIndex, side });
      }
    },
    [initialSlot, editCardId, onBackToLibrary]
  );

  // Background save: process dirty slots whenever they appear
  const savingRef = useRef(false);
  useEffect(() => {
    if (!editCardId || panelDraft || intake) return;
    const dirtySlots = state.slots.filter((s) => s.dirty);
    if (dirtySlots.length === 0 || savingRef.current || state.slots.some(s => s.sizeCandidate)) return;

    savingRef.current = true;
    const snapshot: WizardState = { ...state };

    updateCardPanels(editCardId, snapshot, editSideIds)
      .then(result => {
        if (!result.success) { setDraftWarning(result.error ?? 'Could not save the crop.'); return; }
        setState((prev) => ({
          ...prev,
          slots: prev.slots.map((s) =>
            dirtySlots.includes(s)
              ? { ...s, dirty: false }
              : s
          ),
        }));
      })
      .catch((err) => {
        console.error('Background crop save failed:', err);
      })
      .finally(() => {
        savingRef.current = false;
      });
  }, [editCardId, state, editSideIds, panelDraft, intake]);

  const handleClearSlot = useCallback((panelIndex: number, side: PanelSide) => {
    setState((prev) => ({
      ...prev,
      slots: prev.slots.map((slot) =>
        slot.panelIndex === panelIndex && slot.side === side
          ? { ...slot, sizeCandidate: undefined, imageId: null, cropRegion: null, thumbnailUrl: null, rotation: 0, dirty: true, placementReview: undefined, suggestion: undefined }
          : slot
      ),
    }));
  }, []);

  const handleResetWidthLock = useCallback((panelIndex: number, side: PanelSide) => {
    const oppositeSide: PanelSide = side === 'front' ? 'back' : 'front';
    setState((prev) => ({
      ...prev,
      slots: prev.slots.map((slot) =>
        slot.panelIndex === panelIndex && slot.side === oppositeSide
          ? { ...slot, sizeCandidate: undefined, imageId: null, cropRegion: null, thumbnailUrl: null, rotation: 0, dirty: true, placementReview: undefined, suggestion: undefined }
          : slot
      ),
    }));
  }, []);

  const handleSetCropDimensions = useCallback((width: number, height: number) => {
    setState((prev) => ({
      ...prev,
      cropWidth: width,
      cropHeight: prev.panelCount === 1 && !prev.isBooklet ? height : prev.cropHeight ?? height,
    }));
  }, []);

  // ─── Step 4: Fold Structure ───────────────────────────────────

  const handleCreaseChange = useCallback(
    (betweenPanel: number, direction: FoldDirection, side: Side) => {
      setState((prev) => {
        const oppositeDirection: FoldDirection =
          direction === 'forward' ? 'backward' : 'forward';
        const oppositeSide: Side = side === 'front' ? 'back' : 'front';

        return {
          ...prev,
          creases: prev.creases.map((c) => {
            if (c.between_panel === betweenPanel && c.side === side) {
              return { ...c, fold_direction: direction };
            }
            if (c.between_panel === betweenPanel && c.side === oppositeSide) {
              return { ...c, fold_direction: oppositeDirection };
            }
            return c;
          }),
        };
      });
    },
    []
  );

  const handleSequenceChange = useCallback(
    (betweenPanel: number, newSequence: number, _side: Side) => {
      setState((prev) => {
        const currentCrease = prev.creases.find(
          (c) => c.side === 'front' && c.between_panel === betweenPanel
        );
        const oldSequence = currentCrease?.unfold_sequence ?? betweenPanel;

        const swapCrease = prev.creases.find(
          (c) =>
            c.side === 'front' &&
            c.unfold_sequence === newSequence &&
            c.between_panel !== betweenPanel
        );

        return {
          ...prev,
          creases: prev.creases.map((c) => {
            if (c.between_panel === betweenPanel) {
              return { ...c, unfold_sequence: newSequence };
            }
            if (swapCrease && c.between_panel === swapCrease.between_panel) {
              return { ...c, unfold_sequence: oldSequence };
            }
            return c;
          }),
        };
      });
    },
    []
  );

  const handleCoverChange = useCallback((spreadIndex: number, side: Side) => {
    coverReviewed.current = true;
    setState((prev) => {
      const next = { ...prev, cover: { spreadIndex, side } };
      if (prev.pivotIndex === spreadIndex) next.pivotIndex = null;
      return next;
    });
  }, []);

  const handlePivotChange = useCallback((spreadIndex: number) => {
    setState((prev) => ({ ...prev, pivotIndex: spreadIndex }));
  }, []);

  const handleBookletChange = useCallback((isBooklet: boolean) => {
    setState(prev => !isEditMode && prev.isBooklet && isTrifold(prev.panelCount, isBooklet)
      ? { ...prev, ...folderPreset, isBooklet } : { ...prev, isBooklet });
  }, [isEditMode]);

  const handleCardModeChange = useCallback((cardMode: CardMode) => {
    setState((prev) => ({ ...prev, cardMode }));
  }, []);

  const handleOgSelect = useCallback((index: number) => {
    setState((prev) => ({ ...prev, ogImageIndex: index }));
  }, []);

  const handleGalleryReorder = useCallback((fromIndex: number, toIndex: number) => {
    setState((prev) => {
      const images = [...prev.images];
      const [moved] = images.splice(fromIndex, 1);
      images.splice(toIndex, 0, moved);
      let ogImageIndex = prev.ogImageIndex;
      if (ogImageIndex !== null) {
        if (ogImageIndex === fromIndex) {
          ogImageIndex = toIndex;
        } else if (fromIndex < ogImageIndex && toIndex >= ogImageIndex) {
          ogImageIndex--;
        } else if (fromIndex > ogImageIndex && toIndex <= ogImageIndex) {
          ogImageIndex++;
        }
      }
      return { ...prev, images, ogImageIndex };
    });
  }, []);

  // ─── Export ────────────────────────────────────────────────────

  const handleExport = useCallback(async () => {
    const zip = new JSZip();
    const fullFolder = zip.folder('full');
    const thumbFolder = zip.folder('thumbnails');
    if (!fullFolder || !thumbFolder) return;

    for (const slot of state.slots) {
      if (!slot.cropRegion || !slot.imageId) continue;

      const img = state.images.find((i) => i.id === slot.imageId);
      if (!img) continue;

      const image = new Image();
      image.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = reject;
        image.src = img.imageUrl;
      });

      const label = `Panel_${slot.panelIndex + 1}_${slot.side}`;
      const region = { ...slot.cropRegion, label };
      const slotRotation = slot.rotation ?? img.rotation;

      const fullBlob = await extractCropWithRotation(image, region, slotRotation, {
        format: 'jpeg',
        quality: 0.9,
      });
      fullFolder.file(`${label}.jpg`, fullBlob);

      const thumbBlob = await extractCropWithRotation(image, region, slotRotation, {
        targetWidth: 400,
        format: 'jpeg',
        quality: 0.8,
      });
      thumbFolder.file(`${label}.jpg`, thumbBlob);
    }

    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const timestamp = new Date().toISOString().slice(0, 10);
    saveAs(zipBlob, `safety_card_panels_${timestamp}.zip`);
  }, [state.slots, state.images]);

  // ─── Save to Library ──────────────────────────────────────────

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    setSaveProgress('Starting...');

    if (editCardId && initialStep === 4) {
      const result = await updateCardFolds(editCardId, state.creases, state.cover, state.pivotIndex, state.isBooklet);
      setIsSaving(false);
      setSaveProgress('');
      if (result.success) {
        onSaveComplete?.(editCardId);
      } else {
        alert(`Save failed: ${result.error}`);
      }
      return;
    }

    if (editCardId && initialStep === 3) {
      const progress = (p: { stage: string; current: number; total: number }) =>
        setSaveProgress(`${p.stage} (${p.current}/${p.total})`);
      const result = (panelDraft || intake) && baseline.current
        ? await saveReviewedPanels(editCardId, state, baseline.current, progress)
        : await updateCardPanels(editCardId, state, editSideIds, progress);
      setIsSaving(false);
      setSaveProgress('');
      if (result.success) {
        if (intake && initialStep === 3) void writeDraft(`intake-crops-${editCardId}`).catch(() => {});
        onSaveComplete?.(editCardId);
      } else {
        alert(`Save failed: ${result.error}`);
      }
      return;
    }

    const result = await saveCardToLibrary(state, (p) => {
      setSaveProgress(`${p.stage} (${p.current}/${p.total})`);
    });

    setIsSaving(false);
    setSaveProgress('');

    if (result.success) {
      if (onSaveComplete) {
        onSaveComplete(result.cardId);
      } else {
        alert(`Card saved! ID: ${result.cardId}`);
      }
    } else {
      alert(`Save failed: ${result.error}`);
    }
  }, [state, editCardId, initialStep, editSideIds, onSaveComplete, panelDraft, intake]);


  const assignments = useMemo(() => !editLoading && (!isEditMode || intake) &&
    state.currentStep === 3 && state.cardMode === 'structured' && state.slots.length === 2 * state.panelCount
    ? assignedFaceScans(state.images, state.slots) : null,
    [editLoading, isEditMode, intake, state.currentStep, state.cardMode, state.images, state.slots, state.panelCount]);
  const foldout = assignments && foldoutSources(state.images, assignments, state.isBooklet);
  const layoutKey = foldout && foldoutLayoutKey(foldout, state.slots);
  const checkingLayout = !!layoutKey && state.slots.some(s => s.suggestion && s.foldoutLayout !== layoutKey);

  const acceptCropDrafts = useCallback((proposals: PanelSlot[], originals: PanelSlot[]) => {
    setState(prev => {
      const layout = proposals[0]?.foldoutLayout;
      if (layout) {
        // Restoring a draft can replace slot objects during measurement. Check
        // the actual assignments and confirmed geometry before applying a batch.
        if (prev.activeSlot) return prev;
        const assignments = assignedFaceScans(prev.images, prev.slots);
        const sources = assignments && foldoutSources(prev.images, assignments, prev.isBooklet);
        if (!sources || foldoutLayoutKey(sources, prev.slots) !== layout) return prev;
        const slots = prev.slots.map(slot => {
          if (!slot.suggestion && (slot.cropRegion || slot.dirty)) return slot;
          return proposals.find(p => p.panelIndex === slot.panelIndex && p.side === slot.side &&
            (!slot.imageId || p.imageId === slot.imageId)) ?? slot;
        });
        return { ...prev, slots };
      }
      const slots = prev.slots.map(slot => {
        if (!originals.includes(slot)) return slot;
        if (slot.cropRegion || slot.dirty) {
          const paired = proposals.find(p => p.panelIndex === slot.panelIndex && p.side === slot.side && p.imageId === slot.imageId);
          if (!slot.suggestion || !paired?.orientationPeer || slot.orientationPeer === paired.orientationPeer) return slot;
          // Keep the open editor's selection and every hand-confirmed crop.
          if (prev.activeSlot?.panelIndex === slot.panelIndex && prev.activeSlot.side === slot.side) return slot;
          if (!paired.inferredOrientation) return { ...slot, orientationPeer: paired.orientationPeer };
          return paired;
        }
        const assigned = slot.imageId ?? taggedScanForFace(prev.images, slot);
        return proposals.find(p => p.side === slot.side && p.panelIndex === slot.panelIndex &&
          (!assigned || p.imageId === assigned) && prev.images.some(image => image.id === p.imageId)) ?? slot;
      });
      return { ...prev, slots };
    });
  }, []);

  const [matchingSizes, setMatchingSizes] = useState(false);
  const activePanelIndex = state.activeSlot?.panelIndex;
  useEffect(() => {
    if (editLoading || state.currentStep !== 3 || checkingLayout ||
        (isEditMode && !intake && !panelDraft) ||
        !state.slots.some(s => s.panelIndex !== activePanelIndex && s.sizeCandidate && s.suggestion)) {
      setMatchingSizes(false);
      return;
    }
    setMatchingSizes(true);
    const controller = new AbortController();
    void reconcilePanelSizes(state.slots, state.images, activePanelIndex, controller.signal).then(updates => {
      if (!controller.signal.aborted && updates.size) setState(prev =>
        prev.slots !== state.slots || prev.activeSlot?.panelIndex !== activePanelIndex ? prev
        : { ...prev, slots: prev.slots.map(s => updates.get(s) ?? s) });
    }).catch(() => { /* Unresolved pairs stay visible in review. */ })
      .finally(() => { if (!controller.signal.aborted) setMatchingSizes(false); });
    return () => controller.abort();
  }, [editLoading, state.currentStep, state.slots, state.images, activePanelIndex, intake, panelDraft, isEditMode, checkingLayout]);

  // ─── Render ────────────────────────────────────────────────────

  if (loadError) return <div role="alert" className="p-6">{loadError} <button onClick={() => onBackToLibrary?.()}>Back to card</button></div>;
  if (editLoading) {
    return (
      <div className="h-dvh flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Loading card data...</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${intake ? "h-full" : "h-dvh"} flex flex-col bg-background overflow-hidden relative`}>
      {assignments && <AssignedPanelCrops
        key={JSON.stringify([editCardId, state.panelCount, state.isBooklet, assignments])}
        matchingSizes={matchingSizes} assignments={assignments} images={state.images} slots={state.slots} panelCount={state.panelCount}
        layoutKey={layoutKey} isBooklet={state.isBooklet} onCrops={acceptCropDrafts}
        onReview={state.activeSlot ? handleCancelCrop : undefined} />}
      {draftWarning && <p role="alert">{draftWarning}</p>}
      {isSaving && (intake || initialSlot || panelDraft) && (
        <div className="absolute inset-0 z-50 bg-background/80 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Saving crops…</p>
            {saveProgress && <p className="text-xs text-muted-foreground">{saveProgress}</p>}
          </div>
        </div>
      )}
      {!initialSlot && !intake && (
      <div className="border-b flex-shrink-0">
        <div className="max-w-7xl mx-auto flex items-center">
          {onBackToLibrary && (
            <button
              onClick={() => onBackToLibrary?.()}
              className="px-4 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              &larr; {isEditMode ? 'Back to Card' : 'Library'}
            </button>
          )}
          {!isEditMode && (
            <StepIndicator
              currentStep={state.currentStep}
              panelCount={state.panelCount}
              imageCount={state.images.length}
              filledSlots={filledSlots}
              totalSlots={totalSlots}
              cardMode={state.cardMode}
              onStepClick={goToStep}
            />
          )}
          {isEditMode && (
            <div className="flex-1 flex items-center justify-center py-2">
              <span className="text-sm font-medium text-muted-foreground">
                {panelDraft ? 'Review suggested layout' : initialStep === 3 ? 'Editing Crops' : 'Editing Folds'}
              </span>
              {panelDraft && (
                <div className="ml-4 flex flex-wrap items-center gap-2 text-xs">
                  <select aria-label="Card format" value={state.isBooklet ? 'booklet' : 'card'}
                    onChange={e => handleBookletChange(e.target.value === 'booklet')}>
                    <option value="card">Fold-out / sheet</option><option value="booklet">Booklet</option>
                  </select>
                  <label>{state.isBooklet ? 'Leaves' : 'Panels per side'} <input type="number" min={minimumPanels} max={128}
                    className="w-14 rounded border px-1" value={state.panelCount}
                    onChange={e => { const n = e.target.valueAsNumber;
                      if (Number.isInteger(n) && n >= minimumPanels && n <= 128) handlePanelCountChange(n); }} /></label>
                  <label>Cover <select value={`${state.cover.side}:${state.cover.spreadIndex}`}
                    onChange={e => {
                      const [side, index] = e.target.value.split(':');
                      handleCoverChange(Number(index), side as Side);
                    }}>
                    {state.slots.map(s => <option key={`${s.side}:${s.panelIndex}`} value={`${s.side}:${s.panelIndex}`}>
                      {s.side} {s.panelIndex + 1}
                    </option>)}
                  </select></label>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      )}

      {intake && initialStep === 4 && state.isBooklet && <label className="px-6 pt-3 text-sm">Booklet cover
        <select className="ml-3 rounded border p-1" value={`${state.cover.side}:${state.cover.spreadIndex}`}
          onChange={e => { const [side, index] = e.target.value.split(':'); handleCoverChange(Number(index), side as Side); }}>
          {state.slots.map(s => <option key={`${s.side}:${s.panelIndex}`} value={`${s.side}:${s.panelIndex}`}>Leaf {s.panelIndex + 1} {s.side}</option>)}
        </select></label>}
      {/* Step content — fills remaining height */}
      <div className="flex-1 min-h-0 w-full" style={{ maxWidth: state.currentStep === 3 ? 'none' : '80rem', margin: '0 auto' }}>
        {state.currentStep === 1 && !isEditMode && (
          <ImageLibraryStep associatedFaces={associatedScanFaces(state.images.map(i => i.imageFile?.name ?? i.label),
            state.slots.filter(s => s.imageId || s.thumbnailUrl).map(s => ({ side: s.side, panel_index: s.panelIndex })))} panelCount={state.panelCount || 1} booklet={state.isBooklet}
            images={state.images}
            onAddImages={handleAddImages}
            onDeleteImage={handleDeleteImage}
            onRotationChange={handleRotationChange}
            onContinue={() => goToStep(2)}
          />
        )}

        {state.currentStep === 2 && !isEditMode && (
          <CardInfoStep
            metadata={state.metadata}
            panelCount={state.panelCount}
            images={state.images}
            isBooklet={state.isBooklet}
            cardMode={state.cardMode}
            onMetadataChange={handleMetadataChange}
            onPanelCountChange={handlePanelCountChange}
            onBookletChange={handleBookletChange}
            onCardModeChange={handleCardModeChange}
            onBack={() => goToStep(1)}
            onContinue={() => goToStep(3)}
          />
        )}

        {state.currentStep === 3 && state.cardMode === 'unstructured' && !isEditMode && (
          <GalleryStep
            images={state.images}
            ogImageIndex={state.ogImageIndex}
            onReorder={handleGalleryReorder}
            onSelectOg={handleOgSelect}
            onBack={() => goToStep(2)}
            onSave={handleSave}
            isSaving={isSaving}
            saveProgress={saveProgress}
          />
        )}

        {state.currentStep === 3 && state.cardMode !== 'unstructured' && (
          <CropStep
            cover={state.cover}
            panelCount={state.panelCount}
            slots={state.slots}
            images={state.images}
            cropWidth={state.cropWidth}
            cropHeight={state.cropHeight}
            activeSlot={state.activeSlot}
            selectedImageId={state.selectedImageId}
            isBooklet={state.isBooklet}
            onSelectSlot={handleSelectSlot}
            onSelectImage={handleSelectImage}
            onCancelCrop={handleCancelCrop}
            onConfirmCrop={handleConfirmCrop}
            onClearSlot={handleClearSlot}
            onResetWidthLock={handleResetWidthLock}
            onSetCropDimensions={handleSetCropDimensions}
            onRotationChange={handleRotationChange}
            onBack={isEditMode ? (onBackToLibrary ?? (() => {})) : () => goToStep(2)}
            onContinue={isEditMode ? handleSave : () => goToStep(4)}
            onSwap={panelDraft || intake ? swapPanels : undefined}
            requireAll={intake}
            checkingLayout={checkingLayout}
            continueLabel={intake ? "Continue to folds" : panelDraft ? 'Save reviewed panels' : isEditMode ? (isSaving ? 'Saving...' : 'Save Changes') : undefined}
          />
        )}

        {state.currentStep === 4 && (
          <FoldStep
            onApplyFolder={() => { coverReviewed.current = true; setState(prev => ({ ...prev, ...folderPreset })); }}
            suggestedCover={suggestedCover}
            panelCount={state.panelCount}
            slots={state.slots}
            creases={state.creases}
            cover={state.cover}
            pivotIndex={state.pivotIndex}
            isBooklet={state.isBooklet}
            onBookletChange={handleBookletChange}
            onCreaseChange={handleCreaseChange}
            onSequenceChange={handleSequenceChange}
            onCoverChange={handleCoverChange}
            onPivotChange={handlePivotChange}
            onBack={isEditMode ? (onBackToLibrary ?? (() => {})) : () => goToStep(3)}
            onExport={handleExport}
            onSave={handleSave}
            isSaving={isSaving}
            saveProgress={saveProgress}
            saveLabel={intake ? 'Continue to OG image' : isEditMode ? 'Save Changes' : undefined}
            hideExport={isEditMode}
          />
        )}
      </div>
    </div>
  );
};
