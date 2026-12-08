import { suggestScanRotation } from '@/lib/cropFeedback';
import { ScanFaceAssignment } from '@/components/ScanFaceAssignment';
import { associatedScanFaces, scanNeedsFaces } from '@/lib/scanFaces';
import { orientationQuarter } from '@/lib/scanOrientation';
import { checkOrientation } from '@/lib/scanOrientationQueue';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BookOpen, FoldVertical, Image as Images, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScanFromDevice } from '@/components/ScanFromDevice';
import { supabase } from '@/lib/supabase';
import { createBlankCard, fetchCardDetail, uploadScansToCard, type CardDetailData, type ScanInfo } from '@/lib/safetyCardService';
import { analyzeIntakeFaces, intakeFaces } from '@/lib/intakeAnalysis';
import { writeDraft } from '@/lib/intakeDraft';
import { SafetyCardWizard } from './SafetyCardWizard';
import { IntakeOg, IntakeSocial } from './IntakeImages';
import { InvoiceReview } from './InvoiceReview';
import { MetadataReview } from './MetadataReview';

const titles = ['Card format', 'Scan, crop & align', 'Cover & folds', 'OG image', 'Social images', 'Review metadata',
  'Provenance & pricing', 'Confirm addition'];
const formats = [
  { value: 'card', label: 'Sheet or fold-out', icon: FoldVertical },
  { value: 'booklet', label: 'Booklet', icon: BookOpen },
  { value: 'unstructured', label: 'Nonstandard', icon: Images },
] as const;
type Format = typeof formats[number]['value'];
type Analysis = Awaited<ReturnType<typeof analyzeIntakeFaces>>;

function GalleryScanPreview({ id, url, label }: { id: string; url: string; label: string }) {
  const [angle, setAngle] = useState(0);
  useEffect(() => {
    let active = true;
    void checkOrientation(id, url).then(result => {
      if (!active) return;
      const raw = orientationQuarter(result, 0) - (result.tilt ?? 0);
      setAngle(result.dimensions ? suggestScanRotation(id, result.dimensions, raw).rotation : raw);
    }).catch(() => {});
    return () => { active = false; };
  }, [id, url]);
  return <img src={url} alt={label} className="h-32 w-32 object-contain" style={{ transform: `rotate(${angle}deg)` }} />;
}

export function CardIntake() {
  const { id } = useParams();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const scanUrls = useRef(new Set<string>());
  const [importedScans, setImportedScans] = useState<ScanInfo[]>([]);
  const upload = useRef<HTMLInputElement>(null);
  const [card, setCard] = useState<CardDetailData | null>(null);
  const [format, setFormat] = useState<Format>('card');
  const [count, setCount] = useState('3');
  const [busy, setBusy] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState<Analysis>();
  const [analysisError, setAnalysisError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const step = card?.wizard_step || 1;
  const gallery = card?.card_mode === 'unstructured';
  const panelCount = card?.panel_count ?? 1;
  const unassigned = !gallery && card ? card.scans.filter(scan => scanNeedsFaces(scan, panelCount)) : [];
  const full = step === 2 || step === 3;
  const faces = useMemo(() => card ? intakeFaces(card) : [], [card]);
  const fingerprint = JSON.stringify(faces.map(f => [f.id, f.url?.split('?')[0]]));
  const analysisKey = `intake-ai-${id}`;
  const latestFaces = useRef(faces);
  latestFaces.current = faces;
  const shouldAnalyze = !!card && !unassigned.length && step >= 3 && faces.length > 0 &&
    (gallery || faces.length === 2 * (card.panel_count || 0));
  const cover = useMemo(() => {
    const panel = card?.panels.find(p => p.id === analysis?.coverId);
    return panel ? { spreadIndex: panel.panel_index, side: panel.side } : null;
  }, [card, analysis]);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const load = useCallback(async () => {
    if (!id) return;
    const data = await fetchCardDetail(id);
    if (!data) throw new Error('Could not open this card draft.');
    if (!data.wizard_step) { navigate(`/admin/cards/${id}`, { replace: true }); return; }
    setCard(data);
    setFormat(data.card_mode === 'unstructured' ? 'unstructured' : data.is_booklet ? 'booklet' : 'card');
    setCount(String(data.panel_count || 1));
  }, [id, navigate]);
  useEffect(() => { load().catch(e => setError(e.message)); }, [load]);

  useEffect(() => {
    setAnalysis(undefined); setAnalysisError(''); setAnalyzing(false);
    if (!shouldAnalyze) return;
    const saved = sessionStorage.getItem(analysisKey);
    if (saved) {
      const cached = JSON.parse(saved);
      if (cached.fingerprint === fingerprint) { setAnalysis(cached.result); return; }
    }
    let active = true;
    const timer = setTimeout(async () => {
      setAnalyzing(true);
      try {
        const result = await analyzeIntakeFaces(latestFaces.current);
        if (active) {
          setAnalysis(result);
          sessionStorage.setItem(analysisKey, JSON.stringify({ fingerprint, result }));
        }
      } catch (e) { if (active) setAnalysisError(e instanceof Error ? e.message : 'Could not analyze card images.'); }
      finally { if (active) setAnalyzing(false); }
    }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [fingerprint, shouldAnalyze, attempt, analysisKey]);

  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save this step. Try again.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function advance(to: number | null, extra = {}) {
    if (!id || !card) return;
    const result = await supabase.from('safety_cards').update({ ...extra, wizard_step: to })
      .eq('id', id).eq('wizard_step', step).select('id').single();
    if (result.error) throw new Error('Could not save this step. Reopen the draft if it changed in another window.');
    if (to === null) {
      sessionStorage.removeItem(analysisKey);
      sessionStorage.removeItem(`intake-og-${id}`);
      sessionStorage.removeItem(`invoice-${id}`);
      sessionStorage.removeItem(`intake-metadata-${id}`);
      sessionStorage.removeItem(`intake-folds-${id}`);
      void writeDraft(`intake-crops-${id}`).catch(() => {});
      void writeDraft(`invoice-${id}`).catch(() => {});
      navigate(`/admin/cards/${id}/label?added=1`, { replace: true });
    } else { setImportedScans([]); await load(); }
  }
  function go(to: number) { void run(() => advance(to)); }
  async function configure() {
    const panelCount = format === 'unstructured' ? 1 : Number(count);
    if (!Number.isInteger(panelCount) || panelCount < 1 || panelCount > 128) throw new Error('Choose 1–128 panels per side.');
    const mode = format === 'unstructured' ? 'unstructured' : 'structured';
    const booklet = format === 'booklet';
    if (id && card) {
      if (card.panels.some(p => p.panel_index >= panelCount) || (card.panels.length && mode === 'unstructured')) {
        throw new Error('This format would remove saved faces. Keep the existing faces in the layout.');
      }
      await advance(2, { panel_count: panelCount, card_mode: mode, is_booklet: booklet });
    } else {
      const result = await createBlankCard({ panelCount, mode, booklet });
      if (!result.cardId) throw new Error(result.error || 'Could not create card draft.');
      navigate(`/admin/cards/${result.cardId}/intake`, { replace: true });
    }
  }
  useEffect(() => {
    const urls = scanUrls.current;
    return () => { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); };
  }, [id]);
  async function add(files: FileList) {
    if (!id) return;
    const images = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (!images.length) throw new Error('Choose an image file to add a scan.');
    const batch: ScanInfo[] = [];
    try {
      const result = await uploadScansToCard(id, images, (scan, file) => {
        const url = URL.createObjectURL(file);
        scanUrls.current.add(url);
        batch.push({ ...scan, url, thumbnailUrl: url, sort_order: (card?.scans.length ?? 0) + batch.length });
      });
      if (!result.success) throw new Error(result.error);
    } finally {
      if (batch.length) {
        setCard(current => current && current.id === id ? { ...current, scans: [...current.scans, ...batch] } : current);
        setImportedScans(batch);
      }
    }
  }
  function back() { go(gallery && step === 4 ? 2 : step - 1); }
  const heading = titles[step - 1];
  return <dialog ref={dialog} aria-labelledby="intake-title" onCancel={e => e.preventDefault()}
    className={`m-auto flex max-h-[100dvh] flex-col overflow-hidden bg-background p-0 text-foreground shadow-xl backdrop:bg-black/35
    ${full ? 'h-dvh w-screen max-w-none' : 'max-h-[94dvh] w-[min(52rem,96vw)] rounded-xl border'}`}>
    <header className="flex items-center gap-4 border-b px-5 py-3">
      <div className="flex-1"><p className="text-xs text-muted-foreground">Add card · Step {step} of 8</p>
        <h1 id="intake-title" className="text-xl font-semibold">{heading}</h1></div>
      {step > 1 && (!full || unassigned.length > 0) && <Button variant="ghost" disabled={busy} onClick={back}>Back</Button>}
      <Button variant="ghost" disabled={busy || editorBusy} aria-label={id ? 'Close and resume draft later' : 'Close'} onClick={() => navigate('/admin')}>
        <X size={18} /></Button>
    </header>
    {error && <p role="alert" className="border-b px-5 py-3 text-sm text-destructive">{error}
      {id && !card && <button className="ml-3 underline" onClick={() => run(load)}>Retry</button>}</p>}
    {!unassigned.length && (step === 3 || step === 6) && <div role="status" className="px-5 pt-2 text-sm text-muted-foreground">
      {analyzing ? 'Analyzing card faces…' : analysisError ? <>{analysisError} <button className="underline" onClick={() => setAttempt(a => a + 1)}>Retry AI analysis</button></> :
        step === 3 && analysis ? (cover ? 'Review the suggested cover and folding order.' : 'Choose the cover and review the folding order.') :
        step === 6 && analysis ? <span>Review the fields filled from the card faces. <button className="underline" onClick={() => {
          sessionStorage.removeItem(analysisKey); setAttempt(a => a + 1);
        }}>Analyze again</button></span> : ''}
    </div>}
    <main className={full ? 'flex min-h-0 flex-1 flex-col overflow-auto' : 'overflow-auto p-5 text-sm'}>
      {id && !card ? <p className="p-3">Opening draft…</p> : step === 1 ? <form className="space-y-6 text-base" onSubmit={e => { e.preventDefault(); run(configure); }}>
        <fieldset className="grid gap-3 sm:grid-cols-3"><legend className="mb-2 font-medium">Physical format</legend>
          {formats.map(({ value, label, icon: Icon }) => <label key={value} className={`flex min-h-[72px] cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 ${format === value ? 'border-primary bg-muted' : ''}`}>
            <input className="h-5 w-5 shrink-0" type="radio" name="format" checked={format === value} onChange={() => setFormat(value)} /><Icon className="shrink-0" size={24}/>{label}</label>)}
        </fieldset>
        {format !== 'unstructured' && <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="intake-panel-count" className="font-medium">{format === 'booklet' ? 'Leaves (front and back)' : 'Panels per side'}</label>
          <div className="inline-flex items-center rounded-md border bg-background">
            <Button type="button" variant="ghost" className="h-12 w-12 p-0 text-2xl" aria-label="Decrease count"
              disabled={Number(count) <= 1} onClick={() => setCount(String(Math.min(128, Math.max(1, Math.ceil(Number(count)) - 1))))}>−</Button>
            <input id="intake-panel-count" type="number" min="1" max="128" required value={count} onChange={e => setCount(e.target.value)}
              className="h-12 w-16 border-x bg-background text-center text-xl tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
            <Button type="button" variant="ghost" className="h-12 w-12 p-0 text-2xl" aria-label="Increase count"
              disabled={Number(count) >= 128} onClick={() => setCount(String(Math.max(1, Math.min(128, Math.floor(Number(count)) + 1))))}>+</Button>
          </div>
        </div>}
        <Button size="lg" className="h-12 text-base">Open crop workspace</Button>
      </form> : card && id && unassigned.length ? <ScanFaceAssignment key={unassigned[0].id} scans={unassigned}
        cardId={id} panelCount={panelCount} booklet={card.is_booklet} onAssigned={(scanId, filename) => {
          const rename = (s: ScanInfo) => s.id === scanId ? { ...s, original_filename: filename } : s;
          setCard(current => current && { ...current, scans: current.scans.map(rename) });
          setImportedScans(current => current.map(rename));
        }} /> : card && id && <>
        {step === 2 && <>
          <div className="flex flex-wrap items-center gap-3 border-b bg-muted/30 px-4 py-2">
            <input hidden ref={upload} type="file" accept="image/*" multiple onChange={e => {
              if (e.target.files?.length) { const files = e.target.files; run(() => add(files)); } e.target.value = '';
            }} />
            <Button size="sm" variant="outline" disabled={busy || editorBusy} onClick={() => upload.current?.click()}>Upload scans</Button>
            <ScanFromDevice associatedFaces={associatedScanFaces(card.scans.map(s => s.original_filename), card.panels)} panelCount={gallery ? 0 : panelCount} booklet={card.is_booklet} onScans={files => run(() => add(files))} disabled={busy || editorBusy} />
            <span className="text-sm">{card.scans.length} {card.scans.length === 1 ? 'scan' : 'scans'}</span>
          </div>
          {gallery ? <div className="space-y-4 p-5"><div className="flex flex-wrap gap-2">{faces.map(f => f.url && <GalleryScanPreview key={f.id} id={f.id} url={f.url} label={f.label} />)}</div>
            <Button variant="outline" onClick={back}>Back</Button> <Button disabled={!faces.length} onClick={() => go(4)}>Continue to OG image</Button></div>
            : <div className="min-h-0 flex-1"><SafetyCardWizard key={id+'-crop'} intake onBusyChange={setEditorBusy} editCardId={id} initialStep={3} importedScans={importedScans}
              onBackToLibrary={back} onSaveComplete={() => go(3)} /></div>}
        </>}
        {step === 3 && <SafetyCardWizard key={id+'-folds'} intake onBusyChange={setEditorBusy} editCardId={id} initialStep={4} suggestedCover={cover}
          onBackToLibrary={back} onSaveComplete={() => go(4)} />}
        {step === 4 && <IntakeOg card={card} suggested={analysis?.coverId} next={() => advance(5)} run={run} />}
        {step === 5 && <IntakeSocial card={card} next={() => go(6)} run={run} />}
        {step === 6 && <MetadataReview card={card} suggestions={analysis?.metadata} save={work => run(async () => { await work(); await advance(7); })} />}
        {step === 7 && <InvoiceReview card={card} save={work => run(async () => { await work(); await advance(8); })} skip={() => go(8)} />}
        {step === 8 && <div className="space-y-4"><h2 className="text-lg font-medium">{card.title || card.airline_name || 'Untitled card'}</h2>
          <p>{formats.find(f => f.value === format)?.label} · {faces.length} {gallery ? 'scans' : 'faces'} · {card.provenance.length ? 'Purchase details recorded' : 'No purchase details'}</p>
          <Button onClick={() => run(() => advance(null))}>Add card and open print label</Button></div>}
      </>}
    </main>
    {busy && <div role="status" className="absolute inset-0 z-[100] flex items-center justify-center gap-2 bg-background/80"><Loader2 className="animate-spin" size={18}/>Saving…</div>}
  </dialog>;
}
