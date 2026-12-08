import { sameCropSize, matchCropSize } from '@/lib/pairedCropSize';
import React, { useState, useCallback, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  X,
  Scissors,
  RotateCcw,
  RotateCw,
  Lock,
  Unlock,
  Ruler,
} from 'lucide-react';
import { suggestCrop, rememberCrop, savedCropExamples, type CropExample, type RefineCrop } from '@/lib/cropFeedback';
import { nextUncroppedFace, outerPanelSide } from './cropOrder';
import { WholeCardFit } from './WholeCardFit';
import { associatedScanFaces, facesInScanName } from '@/lib/scanFaces';
import { AutoStraighten } from './AutoStraighten';
import { needsPlacementCheck } from '@/lib/placementVerdict';
import { PanelSnapControls } from './PanelSnapControls';
import { CropCanvas } from '@/components/PanelCropper/CropCanvas';
import type { CropStepProps, PanelSlot, LibraryImage } from './types';
import type { CropRegion, ImageDimensions } from '@/components/PanelCropper/types';

export const CropStep: React.FC<CropStepProps> = ({
  cover,
  panelCount,
  slots,
  images,
  cropWidth,
  cropHeight,
  activeSlot,
  selectedImageId,
  isBooklet,
  onSelectSlot,
  onSelectImage,
  onCancelCrop,
  onConfirmCrop,
  onClearSlot,
  onResetWidthLock,
  onSetCropDimensions,
  onRotationChange: _onRotationChange,
  onBack,
  onContinue,
  continueLabel,
  requireAll,
  checkingLayout,
  onSwap,
}) => {
  const filledCount = slots.filter((s) => s.cropRegion !== null).length;
  const totalCount = slots.length;
  const sizeConflicts = slots.filter(s => s.sizeCandidate);
  const allFilled = filledCount === totalCount;

  // Carry-over rotation: persists across Save & Next navigations (only for same scan)
  const carryRotationRef = React.useRef<{ rotation: number; imageId: string } | null>(null);

  // If we're in a crop session, show the crop UI
  if (activeSlot) {
    const oppositeSide = activeSlot.side === 'front' ? 'back' : 'front';
    const oppositeSlot = slots.find(
      (s) => s.panelIndex === activeSlot.panelIndex && s.side === oppositeSide
    );

    const existingSlot = slots.find(
      (s) => s.panelIndex === activeSlot.panelIndex && s.side === activeSlot.side
    );
    const selectedImg = images.find((i) => i.id === selectedImageId);

    // Priority: slot's own rotation > carry (only if same scan) > image default > 0
    let rotation: number;
    if (existingSlot?.imageId === selectedImageId && (existingSlot?.cropRegion || existingSlot?.sizeCandidate) && existingSlot.rotation !== undefined) {
      rotation = existingSlot.rotation;
    } else if (carryRotationRef.current && carryRotationRef.current.imageId === selectedImageId) {
      rotation = carryRotationRef.current.rotation;
    } else {
      rotation = selectedImg?.rotation ?? 0;
    }

    return (
      <CropSession
        cover={cover}
        activeSlot={activeSlot}
        panelCount={panelCount}
        slots={slots}
        images={images}
        selectedImageId={selectedImageId}
        cropWidth={cropWidth}
        cropHeight={cropHeight}
        existingSlot={existingSlot}
        oppositeSlot={oppositeSlot}
        initialRotation={rotation}
        onSelectImage={onSelectImage}
        onCancelCrop={() => { carryRotationRef.current = null; onCancelCrop(); }}
        onConfirmCrop={(pi, s, iid, r, tu, rot, adv) => {
          carryRotationRef.current = adv ? { rotation: rot, imageId: iid } : null;
          onConfirmCrop(pi, s, iid, r, tu, rot, adv);
        }}
        onResetWidthLock={onResetWidthLock}
        onSetCropDimensions={onSetCropDimensions}
        onSelectSlot={onSelectSlot}
        isBooklet={isBooklet}
      />
    );
  }

  const frontSlots = Array.from({ length: panelCount }, (_, i) =>
    slots.find((s) => s.panelIndex === i && s.side === 'front') || null
  );
  const backSlots = Array.from({ length: panelCount }, (_, i) =>
    slots.find((s) => s.panelIndex === i && s.side === 'back') || null
  );

  const frontFilled = frontSlots.filter((s) => !!s?.cropRegion).length;
  const backFilled = backSlots.filter((s) => !!s?.cropRegion).length;

  const getAspectRatio = (index: number, side: 'front' | 'back') => {
    const preferred = side === 'front' ? frontSlots : backSlots;
    const region = preferred[index]?.cropRegion ?? frontSlots[index]?.cropRegion ?? backSlots[index]?.cropRegion;
    return region ? region.width / region.height : 3 / 4;
  };
  const unused = images.filter(img => !slots.some(s => s.imageId === img.id)).length;

  return (
    <div className="flex flex-col h-full p-3 gap-2">
      {/* Compact toolbar: nav + title + progress + lock info */}
      <div className="flex items-center gap-3 flex-shrink-0">
        <Button variant="outline" size="sm" onClick={onBack} className="h-8 gap-1.5 px-2.5">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </Button>

        <div className="flex items-center gap-3 flex-1 min-w-0">
          <span className="text-sm font-semibold whitespace-nowrap">{onSwap ? 'Review panels' : 'Crop panels'}</span>
          <div className="flex-1 max-w-[200px] bg-muted rounded-full h-1.5">
            <div
              className="bg-primary rounded-full h-1.5 transition-all duration-300"
              style={{ width: `${totalCount > 0 ? (filledCount / totalCount) * 100 : 0}%` }}
            />
          </div>
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {filledCount}/{totalCount}
          </span>
          {cropWidth != null && cropHeight != null && (
            <span className="text-xs text-muted-foreground whitespace-nowrap flex items-center gap-1">
              <Lock className="h-3 w-3" />
              <span className="font-mono">{cropWidth}&times;{cropHeight}</span>
            </span>
          )}
        </div>

        <Button size="sm" onClick={onContinue} disabled={checkingLayout || filledCount === 0 || sizeConflicts.length > 0 || (requireAll && !allFilled)} className="h-8 gap-1.5 px-2.5">
          {continueLabel ?? (allFilled ? 'Continue' : 'Save Progress')}
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      {sizeConflicts.length > 0 && <div role="status" className="max-h-32 overflow-y-auto border-l-2 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        <strong>Place the remaining faces at their panel’s locked size.</strong>
        {sizeConflicts.map(slot => <div key={slot.panelIndex}>
          <button className="underline" onClick={() => onSelectSlot(slot.panelIndex, slot.side)}>
            Place panel {slot.panelIndex + 1} {slot.side}
          </button>
        </div>)}
      </div>}
      {onSwap && (
        <p className="text-xs text-muted-foreground">
          Select a panel to adjust its crop or rotation. Use Move to change its position.
          {unused > 0 && ` ${unused} scan${unused === 1 ? ' is' : 's are'} unused.`}
        </p>
      )}
      {/* Front side — fills half the remaining space */}
      <div className="flex-1 min-h-0 flex flex-col gap-1">
        <div className="flex items-center justify-between px-1 flex-shrink-0">
          <span className="text-xs font-medium flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-blue-500" />
            {isBooklet ? 'Page Fronts' : 'Front Side'}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {frontFilled}/{panelCount}
          </span>
        </div>
        <div className="flex-1 min-h-0 flex items-stretch overflow-x-auto [justify-content:safe_center]">
          {frontSlots.map((slot, panelIdx) => (
            <PanelPlaceholder
              key={panelIdx}
              panelIndex={panelIdx}
              side="front"
              slot={slot}
              source={images.find(img => img.id === slot?.imageId)}
              totalPanels={panelCount}
              aspectRatio={getAspectRatio(panelIdx, 'front')}
              slots={slots} onSwap={onSwap}
              onClick={() => onSelectSlot(panelIdx, 'front')}
              onClear={() => onClearSlot(panelIdx, 'front')}
            />
          ))}
        </div>
      </div>

      {/* Back side — reversed for fold-outs, sequential for booklets */}
      <div className="flex-1 min-h-0 flex flex-col gap-1">
        <div className="flex items-center justify-between px-1 flex-shrink-0">
          <span className="text-xs font-medium flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            {isBooklet ? 'Page Backs' : 'Back Side'}
            {!isBooklet && <span className="text-[10px] text-muted-foreground font-normal ml-1">flipped</span>}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {backFilled}/{panelCount}
          </span>
        </div>
        <div className="flex-1 min-h-0 flex items-stretch overflow-x-auto [justify-content:safe_center]">
          {Array.from({ length: panelCount }, (_, rawI) => {
            const panelIdx = isBooklet ? rawI : panelCount - 1 - rawI;
            return (
              <PanelPlaceholder
                key={panelIdx}
                panelIndex={panelIdx}
                side="back"
                slot={backSlots[panelIdx]}
                source={images.find(img => img.id === backSlots[panelIdx]?.imageId)}
                totalPanels={panelCount}
                aspectRatio={getAspectRatio(panelIdx, 'back')}
              slots={slots} onSwap={onSwap}
                onClick={() => onSelectSlot(panelIdx, 'back')}
                onClear={() => onClearSlot(panelIdx, 'back')}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};

// ─── PanelPlaceholder ─────────────────────────────────────────────

interface PanelPlaceholderProps {
  panelIndex: number;
  side: 'front' | 'back';
  slot: PanelSlot | null;
  source?: LibraryImage;
  slots: PanelSlot[];
  onSwap?: CropStepProps['onSwap'];
  totalPanels: number;
  aspectRatio: number;
  onClick: () => void;
  onClear: () => void;
}

const PanelPlaceholder: React.FC<PanelPlaceholderProps> = ({
  panelIndex,
  side,
  slot,
  totalPanels,
  source, slots, onSwap,
  aspectRatio,
  onClick,
  onClear,
}) => {
  const isFilled = !!slot?.cropRegion;
  const isFirst = side === 'front' ? panelIndex === 0 : panelIndex === totalPanels - 1;
  const isLast = side === 'front' ? panelIndex === totalPanels - 1 : panelIndex === 0;

  const roundedClass = [
    isFirst ? 'rounded-l-lg' : '',
    isLast ? 'rounded-r-lg' : '',
  ].join(' ');

  return (
    <div
      className={`
        relative group cursor-pointer transition-all h-full flex-shrink-0
        ${isFilled ? '' : 'hover:bg-muted/40'}
        ${roundedClass}
      `}
      style={{ overflow: 'hidden', aspectRatio: `${aspectRatio}` }}
      tabIndex={0}
      aria-label={`Edit crop for ${side} panel ${panelIndex + 1}`}
      onKeyDown={e => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      onClick={onClick}
    >
      <div
        className={`
          relative w-full h-full flex flex-col items-center justify-center
          border-y-2 transition-colors
          ${isFirst ? 'border-l-2' : 'border-l'}
          ${isLast ? 'border-r-2' : 'border-r'}
          ${isFilled
            ? 'border-muted bg-muted/10'
            : 'border-dashed border-muted-foreground/20 bg-muted/5'
          }
          ${roundedClass}
        `}
      >
        {isFilled && slot?.thumbnailUrl ? (
          <>
            <img
              src={slot.thumbnailUrl}
              alt={`Panel ${panelIndex + 1} ${side}`}
              className={`w-full h-full object-contain ${roundedClass}`}
            />
            <div className={`pointer-events-none absolute inset-0 bg-black/50 flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity ${roundedClass}`}>
              <Scissors className="h-4 w-4 text-white" />
              <span className="text-white text-xs font-medium">Re-crop</span>
            </div>
            {onSwap && slot && (
              <select aria-label={`Move panel ${panelIndex + 1} ${side}`} value=""
                className="absolute bottom-7 left-1 z-10 max-w-[95%] rounded bg-background text-xs opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
                onClick={e => e.stopPropagation()} onChange={e => {
                  const target = slots[Number(e.target.value)];
                  if (target) onSwap(slot, target);
                }}>
                <option value="" disabled>Move…</option>
                {slots.map((target, index) => target !== slot && (
                  <option key={index} value={index}>{target.side} {target.panelIndex + 1}</option>
                ))}
              </select>
            )}
            {slot && needsPlacementCheck(slot) && <span className="absolute left-1 top-1 rounded bg-amber-100 px-1 text-xs text-amber-950">Check placement</span>}
            <button
              className="absolute top-1.5 right-1.5 p-1 bg-destructive/90 hover:bg-destructive text-destructive-foreground rounded-full opacity-0 group-hover:opacity-100 transition-opacity z-10"
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              title="Clear crop"
            >
              <X className="w-3 h-3" />
            </button>
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/60 to-transparent px-1.5 py-1">
              <div className="flex items-center gap-1">
                <Check className="h-3 w-3 text-green-400" />
                <span className="text-[10px] font-medium text-white/90">
                  Panel {panelIndex + 1}
                </span>
              </div>
            </div>
          </>
        ) : source ? (
          <>
            <img src={source.thumbnailUrl || source.imageUrl} alt={source.label}
              className="h-full w-full object-contain opacity-60" style={{ transform: `rotate(${source.rotation}deg)` }} />
            <span className="absolute bottom-1 rounded bg-background px-2 py-1 text-xs">Panel {panelIndex + 1} · Assigned scan</span>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 p-2">
            <div className="w-8 h-8 rounded-full border-2 border-dashed border-muted-foreground/20 flex items-center justify-center">
              <Scissors className="h-3.5 w-3.5 text-muted-foreground/30" />
            </div>
            <div className="text-center">
              <p className="text-[11px] font-medium text-muted-foreground/60">
                Panel {panelIndex + 1}
              </p>
              <p className="text-[10px] text-muted-foreground/40">
                Click to crop
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ─── CropSession ─────────────────────────────────────────────────

interface CropSessionProps {
  cover: CropStepProps['cover'];
  activeSlot: { panelIndex: number; side: 'front' | 'back' };
  panelCount: number;
  slots: PanelSlot[];
  images: LibraryImage[];
  selectedImageId: string | null;
  cropWidth: number | null;
  cropHeight: number | null;
  existingSlot: PanelSlot | undefined;
  oppositeSlot: { imageId: string | null; cropRegion: CropRegion | null; widthPx?: number; heightPx?: number } | undefined;
  initialRotation: number;
  isBooklet?: boolean;
  onSelectImage: (imageId: string) => void;
  onCancelCrop: () => void;
  onConfirmCrop: (
    panelIndex: number,
    side: 'front' | 'back',
    imageId: string,
    region: CropRegion,
    thumbnailUrl: string,
    rotation: number,
    advanceTo?: { panelIndex: number; side: 'front' | 'back' }
  ) => void;
  onResetWidthLock: (panelIndex: number, side: 'front' | 'back') => void;
  onSetCropDimensions: (width: number, height: number) => void;
  onSelectSlot: (panelIndex: number, side: 'front' | 'back') => void;
}

const CropSession: React.FC<CropSessionProps> = ({
  cover,
  activeSlot,
  panelCount,
  slots: allSlots,
  images,
  selectedImageId,
  cropWidth: _cropWidth,
  cropHeight: sharedCropHeight,
  existingSlot,
  oppositeSlot,
  isBooklet,
  onSelectImage,
  onCancelCrop,
  onConfirmCrop,
  onResetWidthLock,
  onSetCropDimensions,
  onSelectSlot,
  initialRotation,
}) => {
  // Local state for the crop region being drawn
  const [proposedRegion, setRegion] = useState<CropRegion | null>(
    existingSlot?.imageId === selectedImageId ? existingSlot?.cropRegion ?? null : null
  );
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);

  const selectedImage = images.find((i) => i.id === selectedImageId);

  const sourceImage = loadedImage && loadedImage.getAttribute('src') === selectedImage?.imageUrl ? loadedImage : null;

  // Rotation controls — initialized from prop, synced on manual scan switch
  const [localRotation, setLocalRotation] = useState(initialRotation);

  const opposite = oppositeSlot?.cropRegion;
  const region = proposedRegion && opposite && !sameCropSize(proposedRegion, opposite)
    ? (sourceImage ? matchCropSize(proposedRegion, opposite, sourceImage, localRotation) : null) : proposedRegion;
  const candidate = existingSlot?.imageId === selectedImageId ? existingSlot?.sizeCandidate : null;

  // Straighten tool
  const [straightenMode, setStraightenMode] = useState(false);

  // Reset local state when navigating to a different panel
  const slotKey = `${activeSlot.panelIndex}-${activeSlot.side}`;
  const visitKey = slotKey + selectedImageId;
  const [editingVisit, setEditingVisit] = useState<string | null>(null);
  React.useLayoutEffect(() => setEditingVisit(null), [visitKey]);
  const applyAlignment = useCallback((angle: number, crop: CropRegion | null) => {
    setLocalRotation(angle);
    setRegion(crop);
    setStraightenMode(false);
  }, []);
  const previousVisit = React.useRef(visitKey);
  React.useLayoutEffect(() => {
    if (previousVisit.current !== visitKey) {
      previousVisit.current = visitKey;
      setRegion(existingSlot?.imageId === selectedImageId ? existingSlot?.cropRegion ?? null : null);
      setStraightenMode(false);
      setLocalRotation(initialRotation);
    }
  }, [visitKey, existingSlot, initialRotation, selectedImageId]);
  // A batch proposal can arrive while its assigned face is already open.
  const incomingCrop = existingSlot?.imageId === selectedImageId ? existingSlot?.cropRegion : null;
  const previousCrop = React.useRef(incomingCrop);
  React.useLayoutEffect(() => {
    if (incomingCrop && !previousCrop.current && !region && editingVisit !== visitKey) {
      setRegion(incomingCrop);
      setLocalRotation(initialRotation);
    }
    previousCrop.current = incomingCrop;
  }, [incomingCrop, initialRotation, region, editingVisit, visitKey]);
  const handleStraighten = useCallback((angleDelta: number) => {
    setLocalRotation((r) => r + angleDelta);
    setStraightenMode(false);
  }, []);

  // ── Constraint logic ──
  // Height from the first crop is shared by all panels.
  // Width is shared between opposite faces of the same panel index.
  const wholeCard = panelCount === 1 && !isBooklet;
  const cropHeight = opposite?.height ?? (wholeCard ? null : sharedCropHeight);
  const matchedRegion = candidate && opposite && sourceImage && !region
    ? matchCropSize(candidate, opposite, sourceImage, localRotation) : null;
  const hasReferenceHeight = cropHeight != null;
  const oppositeWidth = oppositeSlot?.cropRegion?.width ?? null;

  // Both dimensions locked: opposite face already has a crop (we know both W and H)
  const dimensionsLocked = hasReferenceHeight && oppositeWidth != null;
  // Height-only constraint: reference height exists but no opposite face width yet
  const heightConstrained = hasReferenceHeight && oppositeWidth == null;
  // Fully free: first crop ever (no reference height)
  // hasReferenceHeight used in dimensionsLocked/heightConstrained above

  const toolExamples = React.useRef(new Map<string, CropExample>());
  React.useLayoutEffect(() => { toolExamples.current.clear(); }, [visitKey]);
  const refine: RefineCrop = useCallback((tool, crop, angle) => {
    if (!sourceImage || !selectedImageId) return { region: crop, rotation: angle };
    const result = suggestCrop(tool, selectedImageId, activeSlot, panelCount, !!isBooklet, sourceImage,
      crop, angle, dimensionsLocked ? oppositeWidth : null, cropHeight);
    toolExamples.current.set(tool, result.example);
    return result;
  }, [sourceImage, selectedImageId, activeSlot, panelCount, isBooklet, dimensionsLocked, oppositeWidth, cropHeight]);

  const placedFaces = React.useRef(new Set<string>());
  const [firstPlacement, setFirstPlacement] = useState<CropRegion | null>(null);
  const autoSnap = region !== null && region === firstPlacement;
  const handleRegionAdd = useCallback(
    (newRegion: CropRegion) => {
      if (!existingSlot?.cropRegion && !placedFaces.current.has(visitKey)) {
        placedFaces.current.add(visitKey);
        setFirstPlacement(newRegion);
      }
      setRegion(newRegion);
    },
    [existingSlot?.cropRegion, visitKey]
  );

  const handleRegionUpdate = useCallback((updated: CropRegion) => {
    setRegion(updated);
  }, []);

  const handleRegionSelect = useCallback(() => {}, []);

  const handleRegionDelete = useCallback(() => {
    setRegion(null);
  }, []);

  const handleImageLoad = useCallback((_dims: ImageDimensions, image: HTMLImageElement) => {
    setLoadedImage(image);
  }, []);

  // Generate thumbnail and confirm — uses a single small canvas
  // instead of creating a huge full-resolution rotated intermediate.
  const handleConfirm = useCallback((advanceTo?: { panelIndex: number; side: 'front' | 'back' }) => {
    if (!region || !selectedImageId || !sourceImage) return;
    const img = sourceImage;

    const radians = (localRotation * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const boundsW = img.width * cos + img.height * sin;
    const boundsH = img.width * sin + img.height * cos;

    const thumbCanvas = document.createElement('canvas');
    const maxW = 300;
    const drawScale = Math.min(1, maxW / region.width);
    thumbCanvas.width = Math.round(region.width * drawScale);
    thumbCanvas.height = Math.round(region.height * drawScale);
    const thumbCtx = thumbCanvas.getContext('2d');
    if (thumbCtx) {
      thumbCtx.scale(drawScale, drawScale);
      thumbCtx.translate(-region.x, -region.y);
      thumbCtx.translate(boundsW / 2, boundsH / 2);
      thumbCtx.rotate(radians);
      thumbCtx.drawImage(img, -img.width / 2, -img.height / 2);
    }

    const thumbnailUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);

    const examples = new Map<string, CropExample>();
    if (existingSlot?.imageId === selectedImageId && existingSlot.cropRegion) {
      for (const previous of savedCropExamples(selectedImageId, activeSlot, panelCount, !!isBooklet,
        existingSlot.cropRegion, existingSlot.rotation, img)) examples.set(previous.group, previous);
      if (existingSlot.suggestion) {
        const original = existingSlot.cropExample ?? suggestCrop('layout', selectedImageId, activeSlot, panelCount,
          !!isBooklet, img, existingSlot.cropRegion, existingSlot.rotation).example;
        examples.set(original.group, original);
      }
    }
    for (const example of toolExamples.current.values()) examples.set(example.group, example);
    for (const example of examples.values()) rememberCrop(example, region, localRotation, img);
    onSetCropDimensions(region.width, region.height);

    onConfirmCrop(
      activeSlot.panelIndex,
      activeSlot.side,
      selectedImageId,
      region,
      thumbnailUrl,
      localRotation,
      advanceTo
    );
  }, [region, selectedImageId, sourceImage, localRotation, activeSlot, onSetCropDimensions, onConfirmCrop, existingSlot, panelCount, isBooklet]);

  const nextUnfilledSlot = useMemo(
    () => nextUncroppedFace(panelCount, !!isBooklet, allSlots, activeSlot),
    [panelCount, isBooklet, allSlots, activeSlot]
  );

  return (
    <div className="flex h-full">
      {/* Canvas — fills viewport */}
      <div className="flex-1 min-w-0 min-h-0 relative" onPointerDownCapture={() => setEditingVisit(visitKey)}>
        {selectedImage ? (
          <CropCanvas
            imageUrl={selectedImage.imageUrl}
            imageDimensions={sourceImage}
            regions={region ? [region] : []}
            selectedRegionId={region?.id || null}
            lockDimensions={dimensionsLocked}
            lockedWidth={dimensionsLocked ? oppositeWidth : null}
            lockedHeight={dimensionsLocked ? cropHeight : null}
            constrainHeight={heightConstrained ? cropHeight : null}
            rotation={localRotation}
            singleCropMode={true}
            straightenMode={straightenMode}
            panelSide={activeSlot.side}
            onRegionAdd={handleRegionAdd}
            onRegionUpdate={handleRegionUpdate}
            onRegionSelect={handleRegionSelect}
            onRegionDelete={handleRegionDelete}
            onImageLoad={handleImageLoad}
            onStraighten={handleStraighten}
          />
        ) : (
          <div className="h-full flex items-center justify-center bg-neutral-900 text-muted-foreground text-sm">
            Select a scan image to begin cropping
          </div>
        )}
      </div>

      {/* Right sidebar — controls */}
      <div className="w-64 flex-shrink-0 border-l bg-card flex flex-col overflow-y-auto">
        {/* Scan picker */}
        <div className="p-4 border-b flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Source Scan</span>
          <div className="flex gap-2 flex-wrap">
            {images.map((img) => (
              <button
                key={img.id}
                className={`
                  flex-shrink-0 w-16 self-start rounded-md overflow-hidden border-2 transition-all
                  ${selectedImageId === img.id
                    ? 'border-primary ring-2 ring-primary/20'
                    : 'border-muted hover:border-primary/50'
                  }
                `}
                aria-label={img.label}
                title={img.label}
                aria-pressed={selectedImageId === img.id}
                onClick={() => onSelectImage(img.id)}
              >
                <img
                  crossOrigin="anonymous"
                  src={img.thumbnailUrl ?? img.imageUrl}
                  alt={img.label}
                  className="w-full h-14 object-cover"
                  style={{ transform: `rotate(${img.rotation}deg)` }}
                  onError={(e) => {
                    const el = e.currentTarget;
                    if (img.imageUrl && el.src !== img.imageUrl) el.src = img.imageUrl;
                  }}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth === 0 && img.imageUrl && el.src !== img.imageUrl) el.src = img.imageUrl;
                  }}
                />
                {facesInScanName(img.label) && <span className="block bg-background px-1 py-0.5 text-[10px] leading-tight break-words">{facesInScanName(img.label)}</span>}
              </button>
            ))}
          </div>
        </div>

        {selectedImage && (wholeCard ?
          <WholeCardFit refine={refine} autoSnap={autoSnap} key={slotKey + selectedImage.id} image={sourceImage} region={region} rotation={localRotation}
            width={dimensionsLocked ? oppositeWidth : null} height={cropHeight}
            onChange={(adjusted, angle) => { setRegion(adjusted); setLocalRotation(angle); setStraightenMode(false); }} /> :
          <PanelSnapControls refine={refine} context={{ panelCount, isCover: cover.side === activeSlot.side && cover.spreadIndex === activeSlot.panelIndex, isBooklet: !!isBooklet, face: activeSlot, slots: allSlots,
            imageId: selectedImage.id, scanFaces: associatedScanFaces([selectedImage.label], []) }} outerSide={outerPanelSide(panelCount, !!isBooklet, activeSlot)} autoSnap={autoSnap} key={slotKey + selectedImage.id} image={sourceImage}
          region={region} rotation={localRotation} width={dimensionsLocked ? oppositeWidth : null} height={cropHeight}
          onChange={(adjusted, rotation) => { setRegion(adjusted); setLocalRotation(rotation); setStraightenMode(false); }} />)}

        {/* Rotation + Straighten */}
        {selectedImage && (
          <div className="p-4 border-b flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Rotation</span>
            <div className="flex items-center gap-1.5">
              <button
                className="flex items-center gap-1 px-2 py-1 bg-background hover:bg-accent border border-border rounded-md text-xs font-medium transition-colors"
                onClick={() => setLocalRotation((r) => {
                  const base = Math.round(r / 90) * 90;
                  const f = r - base;
                  return ((base - 90 + 360) % 360) + f;
                })}
                title="Rotate 90° counter-clockwise"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
              <button
                className="flex items-center gap-1 px-2 py-1 bg-background hover:bg-accent border border-border rounded-md text-xs font-medium transition-colors"
                onClick={() => setLocalRotation((r) => {
                  const base = Math.round(r / 90) * 90;
                  const f = r - base;
                  return ((base + 90) % 360) + f;
                })}
                title="Rotate 90° clockwise"
              >
                <RotateCw className="h-3 w-3" />
              </button>
              <button
                className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 border rounded-md text-xs font-medium transition-colors ${
                  straightenMode
                    ? 'bg-cyan-600 border-cyan-600 text-white hover:bg-cyan-700'
                    : 'bg-background hover:bg-accent border-border'
                }`}
                onClick={() => setStraightenMode((m) => !m)}
                title="Click two points on a straight edge to auto-straighten"
              >
                <Ruler className="h-3 w-3" />
                Straighten
              </button>
            </div>
            <AutoStraighten pairedAngle={existingSlot?.inferredOrientation && existingSlot.imageId === selectedImage.id ? existingSlot.rotation : undefined} refine={refine} scanId={selectedImage.id} key={visitKey} autoEnabled={selectedImage.rotationSource !== 'edited' && !existingSlot?.cropRegion && editingVisit !== visitKey && !straightenMode} image={sourceImage} region={region} rotation={localRotation}
              lockedWidth={dimensionsLocked ? oppositeWidth : null} lockedHeight={cropHeight}
              onChange={applyAlignment} />
            {straightenMode && (
              <p className="text-[11px] text-muted-foreground leading-tight">
                Click two points on a straight edge to auto-align.
              </p>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="p-4 flex flex-col gap-3 mt-auto">
          {/* Panel map */}
          {isBooklet ? (
            <BookletPanelMap
              panelCount={panelCount}
              activeSlot={activeSlot}
              allSlots={allSlots}
              region={region}
              selectedImageId={selectedImageId}
              onNavigate={(panelIndex, side) => {
                if (region && selectedImageId) {
                  handleConfirm({ panelIndex, side });
                } else {
                  onSelectSlot(panelIndex, side);
                }
              }}
            />
          ) : (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2 mb-0.5">
                <span className="text-[10px] text-muted-foreground w-7">Front</span>
                <div className="flex gap-0.5">
                  {Array.from({ length: panelCount }, (_, i) => {
                    const isActive = activeSlot.panelIndex === i && activeSlot.side === 'front';
                    const slot = allSlots.find((s) => s.panelIndex === i && s.side === 'front');
                    const isFilled = !isActive && !!slot?.cropRegion;
                    return (
                      <button
                        key={`front-${i}`}
                        type="button"
                        onClick={() => {
                          if (isActive) return;
                          if (region && selectedImageId) {
                            handleConfirm({ panelIndex: i, side: 'front' });
                          } else {
                            onSelectSlot(i, 'front');
                          }
                        }}
                        style={{
                          width: 14,
                          height: 22,
                          flexShrink: 0,
                          border: `1px solid ${isActive ? '#ef4444' : isFilled ? '#999' : '#000'}`,
                          background: isActive ? '#ef4444' : isFilled ? '#d4d4d4' : '#fff',
                          cursor: isActive ? 'default' : 'pointer',
                        }}
                      />
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-muted-foreground w-7">Back</span>
                <div className="flex gap-0.5">
                  {Array.from({ length: panelCount }, (_, rawI) => {
                    const i = panelCount - 1 - rawI;
                    const isActive = activeSlot.panelIndex === i && activeSlot.side === 'back';
                    const slot = allSlots.find((s) => s.panelIndex === i && s.side === 'back');
                    const isFilled = !isActive && !!slot?.cropRegion;
                    return (
                      <button
                        key={`back-${i}`}
                        type="button"
                        onClick={() => {
                          if (isActive) return;
                          if (region && selectedImageId) {
                            handleConfirm({ panelIndex: i, side: 'back' });
                          } else {
                            onSelectSlot(i, 'back');
                          }
                        }}
                        style={{
                          width: 14,
                          height: 22,
                          flexShrink: 0,
                          border: `1px solid ${isActive ? '#ef4444' : isFilled ? '#999' : '#000'}`,
                          background: isActive ? '#ef4444' : isFilled ? '#d4d4d4' : '#fff',
                          cursor: isActive ? 'default' : 'pointer',
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          {!region && opposite && (candidate || proposedRegion) && <div role="status" className="space-y-1 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950">
            <p>The other face is {Math.round(opposite.width)} × {Math.round(opposite.height)} px.</p>
            {matchedRegion ? <button className="font-medium underline" onClick={() => {
              setEditingVisit(visitKey);
              setRegion(matchedRegion);
            }}>Place at locked size</button> : <p>Redraw a crop that fits this scan, or review the other face.</p>}
          </div>}
          {(region || dimensionsLocked) && (
            <div className="flex gap-1.5">
              {region && (
                <button
                  onClick={() => setRegion(null)}
                  className="flex-1 flex items-center justify-center gap-1 text-[11px] text-muted-foreground hover:text-foreground py-1 rounded-md hover:bg-muted transition-colors"
                >
                  <RotateCcw className="h-3 w-3" />
                  Redraw
                </button>
              )}
              {dimensionsLocked && (
                <button
                  onClick={() => {
                    onResetWidthLock(activeSlot.panelIndex, activeSlot.side);
                    setRegion(null);
                  }}
                  className="flex-1 flex items-center justify-center gap-1 text-[11px] text-destructive/70 hover:text-destructive py-1 rounded-md hover:bg-muted transition-colors"
                >
                  <Unlock className="h-3 w-3" />
                  Reset lock
                </button>
              )}
            </div>
          )}
          {nextUnfilledSlot && (
            <Button size="sm" onClick={() => handleConfirm(nextUnfilledSlot)} disabled={!region || !sourceImage} className="w-full gap-1.5">
              <ArrowRight className="h-3.5 w-3.5" />
              Save &amp; next
            </Button>
          )}
          <div className="flex gap-1.5">
            <Button variant="outline" size="sm" onClick={() => handleConfirm()} disabled={!region || !sourceImage} className="flex-1 gap-1.5">
              <Check className="h-3.5 w-3.5" />
              Save
            </Button>
            <Button variant="outline" size="sm" onClick={onCancelCrop} className="flex-1 gap-1.5">
              <X className="h-3.5 w-3.5" />
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ─── BookletPanelMap ──────────────────────────────────────────────

interface BookletPanelMapProps {
  panelCount: number;
  activeSlot: { panelIndex: number; side: 'front' | 'back' };
  allSlots: { panelIndex: number; side: 'front' | 'back'; cropRegion: CropRegion | null }[];
  region: CropRegion | null;
  selectedImageId: string | null;
  onNavigate: (panelIndex: number, side: 'front' | 'back') => void;
}

const BookletPanelMap: React.FC<BookletPanelMapProps> = ({
  panelCount,
  activeSlot,
  allSlots,
  onNavigate,
}) => {
  const getButtonStyle = (panelIndex: number, side: 'front' | 'back') => {
    const isActive = activeSlot.panelIndex === panelIndex && activeSlot.side === side;
    const slot = allSlots.find((s) => s.panelIndex === panelIndex && s.side === side);
    const isFilled = !isActive && !!slot?.cropRegion;
    return {
      border: `1px solid ${isActive ? '#ef4444' : isFilled ? '#999' : '#000'}`,
      background: isActive ? '#ef4444' : isFilled ? '#d4d4d4' : '#fff',
      cursor: isActive ? 'default' as const : 'pointer' as const,
    };
  };

  const isActiveSlot = (panelIndex: number, side: 'front' | 'back') =>
    activeSlot.panelIndex === panelIndex && activeSlot.side === side;

  // Spread layout for a booklet with N panels (leaves):
  //   Front cover = panel 0 front (single)
  //   Spread 1 = panel 0 back (left) | panel 1 front (right)
  //   ...
  //   Spread N-1 = panel (N-2) back (left) | panel (N-1) front (right)
  //   Back cover = panel (N-1) back (single)
  const spreads: { left?: { pi: number; side: 'front' | 'back' }; right?: { pi: number; side: 'front' | 'back' } }[] = [];

  spreads.push({ left: { pi: 0, side: 'front' }, right: undefined });

  for (let i = 0; i < panelCount - 1; i++) {
    spreads.push({
      left: { pi: i, side: 'back' },
      right: { pi: i + 1, side: 'front' },
    });
  }

  spreads.push({ left: undefined, right: { pi: panelCount - 1, side: 'back' } });

  return (
    <div className="flex flex-col gap-0.5">
      {spreads.map((spread, idx) => (
        <div key={idx} className="flex items-center gap-0.5">
          {spread.left ? (
            <button
              type="button"
              onClick={() => {
                if (!isActiveSlot(spread.left!.pi, spread.left!.side))
                  onNavigate(spread.left!.pi, spread.left!.side);
              }}
              style={{
                width: 14,
                height: 22,
                flexShrink: 0,
                ...getButtonStyle(spread.left.pi, spread.left.side),
              }}
            />
          ) : (
            <div style={{ width: 14, height: 22, flexShrink: 0 }} />
          )}
          {spread.right ? (
            <button
              type="button"
              onClick={() => {
                if (!isActiveSlot(spread.right!.pi, spread.right!.side))
                  onNavigate(spread.right!.pi, spread.right!.side);
              }}
              style={{
                width: 14,
                height: 22,
                flexShrink: 0,
                ...getButtonStyle(spread.right.pi, spread.right.side),
              }}
            />
          ) : (
            <div style={{ width: 14, height: 22, flexShrink: 0 }} />
          )}
        </div>
      ))}
    </div>
  );
};
