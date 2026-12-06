import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { analyzeDocument, type DocumentExtraction } from '@/lib/aiService';
import { addProvenanceEntry, type CardDetailData } from '@/lib/safetyCardService';
import { readDraft, writeDraft } from '@/lib/intakeDraft';
import { inputClass } from './MetadataReview';

const fieldList = [
  ['source', 'Item description'], ['seller', 'Seller'], ['platform', 'Platform'], ['url', 'Listing URL'],
  ['invoice', 'Invoice number'], ['order', 'Order number'], ['date', 'Purchase date', 'date'], ['delivered', 'Delivery date', 'date'],
  ['currency', 'Invoice currency'], ['original', 'Original item price', 'number'], ['price', 'Item price (USD)', 'number'],
  ['shipping', 'Shipping allocated to this card (USD)', 'number'], ['tax', 'Tax allocated to this card (USD)', 'number'],
  ['lot', 'Cards in this item or lot', 'number'], ['condition', 'Condition'], ['notes', 'Notes'],
] as const;
type Field = typeof fieldList[number][0];
type Fields = Partial<Record<Field, string>>;
interface Draft {
  id: string; file?: File; docId?: string; extraction?: DocumentExtraction;
  fields: Fields; edits: Fields; line?: number;
}

export function invoiceFields(extraction?: DocumentExtraction, line?: number): Fields {
  if (!extraction) return {};
  const items = extraction.line_items || [];
  const item = line === undefined ? undefined : items[line];
  const shared = items.length > 1 || (extraction.lot_size ?? 1) > 1;
  const raw = {
    seller: extraction.seller_name, platform: extraction.platform, url: extraction.listing_url,
    invoice: extraction.invoice_number, condition: extraction.condition, order: extraction.order_number, date: extraction.transaction_date, delivered: extraction.delivery_date,
    currency: extraction.currency, notes: extraction.condition_notes,
    source: item?.description ?? (!shared ? extraction.item_description : null),
    price: item?.price_usd ?? (!shared ? extraction.price_paid_usd : null),
    original: item?.price_original ?? (!shared ? extraction.price_original : null),
    lot: item?.quantity ?? (items.length < 2 ? extraction.lot_size : null),
    shipping: shared ? null : extraction.shipping_cost_usd, tax: shared ? null : extraction.tax_usd,
  };
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
}

export function InvoiceReview({ card, save, skip }: {
  card: CardDetailData; save: (action: () => Promise<void>) => void; skip: () => void;
}) {
  const existing = card.provenance[0];
  const key = `invoice-${card.id}`;
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  const [selected, setSelected] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    readDraft<Draft>(key).then(stored => {
      if (!active) return;
      const recent = JSON.parse(sessionStorage.getItem(key) || 'null') as Draft | null;
      if (recent && (!recent.docId || recent.docId === stored?.docId)) {
        stored = { ...recent, file: stored?.file };
      }
      const fields = existing ? {
        source: existing.source, seller: existing.seller_name, platform: existing.platform, url: existing.platform_listing_url,
        invoice: existing.invoice_number, order: existing.order_number, date: existing.order_date, delivered: existing.acquired_date,
        currency: existing.currency, original: existing.price_original, price: existing.price_paid_usd,
        shipping: existing.shipping_cost_usd, tax: existing.tax_usd, lot: existing.lot_size,
        condition: existing.condition_at_acquisition, notes: existing.notes,
      } : {};
      setDraft(stored ?? { id: existing?.id || crypto.randomUUID(), edits: {},
        fields: Object.fromEntries(Object.entries(fields).filter(([,v]) => v != null).map(([k,v]) => [k, String(v)])) });
      setSelected(String(stored?.line ?? ''));
    }).catch(() => setError('Could not open invoice draft storage.'));
    return () => { active = false; generation.current++; };
  }, [key, card.id]); // Resume the same draft when returning from confirmation.
  useLayoutEffect(() => {
    if (draft) {
      const { file: _file, ...review } = draft;
      sessionStorage.setItem(key, JSON.stringify(review));
    }
  }, [draft, key]);
  useEffect(() => {
    if (draft) writeDraft(key, draft).catch(() => setError('Invoice changes could not be saved on this device.'));
  }, [draft, key]);
  useEffect(() => {
    const url = draft?.file ? URL.createObjectURL(draft.file) : '';
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [draft?.file]);

  async function extract(file: File) {
    if (!draft) return;
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') { setError('Choose a PDF or invoice image.'); return; }
    const request = ++generation.current;
    setBusy(true); setError(''); setSelected('');
    setDraft(prev => prev && ({ ...prev, file, docId: prev.file === file ? prev.docId : crypto.randomUUID(),
      fields: {}, extraction: undefined, line: undefined }));
    const description = [card.title, card.airline_name, card.aircraft_label, card.revision, card.published_year].filter(Boolean).join(', ');
    const result = await analyzeDocument(file, description);
    if (request !== generation.current) return;
    setBusy(false);
    const ext = result.extraction;
    if (!ext) { setError(result.error || 'Invoice analysis failed. Retry or enter the details below.'); return; }
    const single = ext.line_items?.length === 1 ? 0 : undefined;
    setDraft(prev => prev && ({ ...prev, extraction: ext, line: single, fields: invoiceFields(ext, single) }));
    const suggestion = Number(ext.suggested_line) - 1;
    if (ext.line_items?.[suggestion]) setSelected(String(suggestion));
  }
  if (!draft) return <p role="status">{error || 'Opening invoice draft…'}</p>;
  const ext = draft.extraction;
  const items = ext?.line_items || [];
  const fields = { ...draft.fields, ...draft.edits };
  const numeric = (key: Field) => fields[key]?.trim() ? Number(fields[key]) : null;
  const confirmLine = items.length > 1 && draft.line === undefined;
  const shared = items.length > 1 || (ext?.lot_size ?? 1) > 1;
  async function persist() {
    if (!draft) return;
    const file = draft.file;
    const result = await addProvenanceEntry(card.id, {
      source: fields.source || null, acquiredDate: fields.delivered || null, notes: fields.notes || null,
      sellerName: fields.seller, platform: fields.platform, platformListingUrl: fields.url, pricePaidUsd: numeric('price'),
      shippingCostUsd: numeric('shipping'), taxUsd: numeric('tax'), lotSize: numeric('lot'),
      conditionAtAcquisition: fields.condition, invoiceNumber: fields.invoice, orderNumber: fields.order, orderDate: fields.date,
      currency: fields.currency?.toUpperCase(), priceOriginal: numeric('original'),
    }, file ? [{ id: draft.docId, file, originalFilename: file.name, mimeType: file.type, fileSizeBytes: file.size,
      aiAnalysis: ext ? { ...ext, confirmed_line: draft.line === undefined ? null : draft.line + 1 } : null }] : [], draft.id);
    if (!result.success) throw new Error(result.error);
  }
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); save(persist); }}>
    <button type="button" className="w-full rounded-lg border-2 border-dashed p-5 text-left hover:bg-muted"
      onDrop={e => { e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) void extract(file); }}
      onDragOver={e => e.preventDefault()} onClick={() => picker.current?.click()}>
      <strong>Drop an invoice</strong><span className="block text-sm text-muted-foreground">Or choose a PDF or image to fill the purchase details.</span>
    </button>
    <input ref={picker} hidden type="file" accept="application/pdf,image/*" onChange={e => {
      const file = e.target.files?.[0]; if (file) void extract(file); e.target.value = '';
    }} />
    {busy && <p role="status">Reading invoice…</p>}
    {error && <p role="alert">{error}</p>}
    {draft.file && !busy && !ext && <Button type="button" variant="outline" onClick={() => extract(draft.file!)}>Analyze invoice again</Button>}
    {!preview && existing?.documents.map(doc => <a className="block underline" key={doc.id} href={doc.url} target="_blank" rel="noreferrer">{doc.original_filename}</a>)}
    <div className={preview ? 'grid items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''}>
    {preview && <details open className="md:sticky md:top-0"><summary>{draft.file?.name}</summary>
      {draft.file?.type === 'application/pdf' ? <object type="application/pdf" data={preview} className="mt-2 h-72 w-full md:h-[55vh]"><a href={preview} target="_blank" rel="noreferrer">View invoice</a></object>
        : <img alt="Invoice for review" src={preview} className="mt-2 max-h-72 object-contain" />}</details>}
    <div className="space-y-4">
    {items.length > 1 && <fieldset className="rounded-md border p-3"><legend>Match this card to an invoice item</legend>
      <select aria-label="Invoice line item" value={selected} className={inputClass} onChange={e => {
        setSelected(e.target.value); setDraft({ ...draft, line: undefined, fields: invoiceFields(ext) });
      }}>
        <option value="">Choose an item</option>{items.map((item, i) => <option value={i} key={i}>{item.description}{i + 1 === ext?.suggested_line ? ' (suggested)' : ''}</option>)}
        <option value="-1">Enter item details manually</option>
      </select>
      <Button type="button" disabled={selected === ''} variant="outline" onClick={() =>
        setDraft({ ...draft, line: Number(selected), fields: invoiceFields(ext, Number(selected)) })}>{confirmLine ? 'Confirm item' : 'Item confirmed'}</Button>
    </fieldset>}
    {shared && <p className="text-sm">Order shipping {ext?.order_shipping != null ? `${ext.order_shipping} ${ext.currency || ''}` : 'unknown'} · Order tax {ext?.order_tax != null ? `${ext.order_tax} ${ext.currency || ''}` : 'unknown'}. Enter the share for this card below.</p>}
    <div className="grid gap-3 sm:grid-cols-2">{fieldList.map(row => {
      const [key, label] = row;
      const options = key === 'platform' ? ['ebay','etsy','dealer','in_person','trade','gift','airline','other'] :
        key === 'condition' ? ['mint','near_mint','excellent','good','fair','poor'] : null;
      const change = (value: string) => setDraft(prev => prev && ({ ...prev, edits: { ...prev.edits, [key]: value } }));
      return <label key={key}>{label}{options ? <select className={inputClass} value={fields[key] || ''} onChange={e => change(e.target.value)}>
        <option value="">Unknown</option>{options.map(o => <option key={o} value={o}>{o.replace('_', ' ')}</option>)}</select>
        : <input className={inputClass} value={fields[key] || ''} type={row.length === 3 ? row[2] : 'text'}
          min={key === 'lot' ? 1 : 0} step={key === 'lot' ? 1 : 'any'} onChange={e => change(e.target.value)} />}</label>;
    })}</div></div></div>
    <div className="flex gap-2"><Button disabled={busy || confirmLine || (!draft.file && !Object.values(fields).some(Boolean))}>Save purchase details</Button>
      <Button variant="outline" type="button" onClick={skip}>Skip</Button></div>
  </form>;
}
