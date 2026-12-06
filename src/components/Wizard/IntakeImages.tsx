import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SocialCropper } from '@/components/Admin/SocialCropper';
import { OgScanCropper } from '@/components/Library/OgScanCropper';
import { OgBuilder } from '@/components/Library/OgBuilder';
import { generateAndUploadOgFromScan, generateAndUploadOgImage } from '@/lib/ogImageGenerator';
import { deleteSocialCrop, fetchCropsForCard, type SocialCrop } from '@/lib/socialCropService';
import { supabase } from '@/lib/supabase';
import { updateOgScan, type CardDetailData } from '@/lib/safetyCardService';
import { trifoldSecondPanel, type SecondPanel } from '@/lib/trifoldOg';
import { intakeFaces } from '@/lib/intakeAnalysis';

interface Props {
  card: CardDetailData;
  next: () => void | Promise<void>;
  run: (work: () => Promise<void>) => void;
}

export function IntakeOg({ card, next, run, suggested }: Props & { suggested?: string | null }) {
  const faces = intakeFaces(card);
  const cover = card.panels.find(p => p.panel_index === card.cover.spreadIndex && p.side === card.cover.side);
  const detected = trifoldSecondPanel(card);
  const key = `intake-og-${card.id}`;
  const sourceKey = JSON.stringify([cover?.id, ...faces.map(f => [f.id, f.url?.split('?')[0]])]);
  const [saved] = useState(() => {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null');
    return stored?.sourceKey === sourceKey && (stored.layoutKey === undefined || stored.layoutKey === JSON.stringify(detected ?? null)) ? stored : null;
  });
  const [selected, setSelected] = useState<string | undefined>(saved?.id);
  const face = faces.find(f => f.id === (selected ?? cover?.id ?? suggested)) || faces[0];
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState<string>(saved?.url || '');
  const [composition, setComposition] = useState<SecondPanel | null | undefined>(saved ? saved.secondPanel ?? null : detected);
  async function generate(cropped?: string, secondPanel = !cropped && face?.id === cover?.id ? composition : null) {
    if (!face?.url) throw new Error('Choose a face with an available image.');
    try {
      const result = secondPanel && cover ? await generateAndUploadOgImage(card.id, {
        ...card, cover: card.cover, pivotIndex: card.pivotIndex ?? undefined, secondPanel,
      }) : await generateAndUploadOgFromScan(card.id, cropped || face.url);
      if (!result.success) throw new Error(result.error);
      if (card.card_mode === 'unstructured') {
        const saved = await updateOgScan(card.id, face.id);
        if (!saved.success) throw new Error(saved.error);
      }
      if (result.localUrl) URL.revokeObjectURL(result.localUrl);
      const url = result.url + '?draft=' + Date.now();
      sessionStorage.setItem(key, JSON.stringify({ sourceKey, layoutKey: JSON.stringify(detected ?? null), secondPanel, id: face.id, url }));
      setComposition(secondPanel);
      setSelected(face.id); setPreview(url); setEditing(false);
    } finally { if (cropped) URL.revokeObjectURL(cropped); }
  }
  return <div className="space-y-4">
    <label>Image source<select className="ml-3 rounded border p-2" value={face?.id || ''} onChange={e => { setSelected(e.target.value); setPreview(''); setComposition(detected); }}>
      {faces.map(f => <option value={f.id} key={f.id}>{f.label}</option>)}</select></label>
    {cover && face?.id === cover.id ? <OgBuilder composition={composition} panels={card.panels} cover={card.cover} displayUrls={card.displayUrls}
      sourcePreview={face?.url} defaultOpen ogImageUrl={preview || face?.url || null} ogExists={!!preview} generatingOg={false}
      onGenerate={second => run(() => generate(undefined, second))} />
      : face?.url && <img className="max-h-72 object-contain" src={preview || face.url} alt="Selected OG image" />}
    <div className="flex gap-2"><Button variant="outline" disabled={!face?.url} onClick={() => setEditing(true)}>Adjust crop</Button>
      <Button disabled={!face?.url} onClick={() => run(async () => { if (!preview) await generate(); await next(); })}>Continue to social images</Button></div>
    {editing && face?.url && <OgScanCropper scanUrl={face.url} scanLabel={face.label} generating={false}
      onGenerate={url => run(() => generate(url))} onCancel={() => setEditing(false)} />}
  </div>;
}

export function IntakeSocial({ card, next, run }: Props) {
  const [crops, setCrops] = useState<SocialCrop[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [scanId, setScanId] = useState(card.scans[0]?.id);
  const scan = card.scans.find(s => s.id === scanId);
  useEffect(() => {
    let active = true;
    fetchCropsForCard(card.id).then(result => { if (active) {
      if (result.error) setError(result.error); else setCrops(result.crops || []);
    } });
    return () => { active = false; };
  }, [card.id]);
  const common = { cardId: card.id, onClose: () => setEditing(false),
    onCropSaved: (crop: SocialCrop) => { setCrops(prev => [...prev, crop]); setEditing(false); } };
  return <div className="space-y-4">
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-3">{crops.map((crop, i) => <figure key={crop.id}>
      <img className="h-28 w-28 object-cover" src={supabase.storage.from('derivatives').getPublicUrl(crop.crop_image_path).data.publicUrl} alt={`Social crop ${i + 1}`} />
      <button className="text-sm underline" onClick={() => run(async () => {
        const result = await deleteSocialCrop(crop.id); if (result.error) throw new Error(result.error);
        setCrops(prev => prev.filter(c => c.id !== crop.id));
      })}>Remove</button></figure>)}</div>
    {card.card_mode === 'unstructured' && <select aria-label="Source scan" value={scanId} onChange={e => setScanId(e.target.value)}>
      {card.scans.map(s => <option key={s.id} value={s.id}>{s.original_filename}</option>)}</select>}
    <div className="flex gap-2"><Button variant="outline" onClick={() => setEditing(true)}>Choose social crop</Button>
      <Button onClick={next}>{crops.length ? 'Continue to metadata' : 'Skip social images'}</Button></div>
    {editing && (card.card_mode !== 'unstructured' ? <SocialCropper {...common} mode="panels" cardDetail={card} />
      : scan?.url && <SocialCropper {...common} mode="scan" scanId={scan.id} scanUrl={scan.url} />)}
  </div>;
}
