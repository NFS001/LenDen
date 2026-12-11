import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api';

type Item = { item_id: number; name: string | null };

export function StockEntry({ token, items, refresh }: {
  token: string; items: Item[]; refresh: () => Promise<void>;
}) {
  const [item, setItem] = useState('');
  const [name, setName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [units, setUnits] = useState(1);
  const [camera, setCamera] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!camera || !video.current) return;
    let closed = false;
    let stop: (() => void) | undefined;
    const preview = video.current;
    async function start() {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (closed) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromVideoDevice(undefined, preview, result => {
          if (result && !closed) {
            setBarcode(result.getText());
            setCamera(false);
            setMessage('Barcode captured. Look it up or assign it to an item.');
          }
        });
        stop = () => controls.stop();
        if (closed) stop();
      } catch {
        if (!closed) { setCamera(false); setMessage('Camera unavailable. Enter the barcode below.'); }
      }
    }
    void start();
    return () => { closed = true; stop?.(); };
  }, [camera]);

  async function act(action: string) {
    setBusy(true);
    setMessage('');
    try {
      const options = { token, method: 'POST' };
      if (action === 'create') {
        const created = await apiRequest<Item>('/inventory/items', { ...options, body: JSON.stringify({ name }) });
        setItem(String(created.item_id));
        setName('');
      } else if (action === 'lookup') {
        const pack = await apiRequest<{ item_id: number; units: number }>('/inventory/barcode?barcode=' + encodeURIComponent(barcode), { token });
        setItem(String(pack.item_id)); setUnits(pack.units);
        setMessage('Item selected. Confirm the quantity and stock action.');
        return;
      } else if (action === 'assign') {
        await apiRequest('/inventory/items/' + item + '/barcodes', { token, method: 'PUT', body: JSON.stringify({ barcode, units }) });
      } else {
        await apiRequest('/inventory/items/' + item + '/' + action, { ...options, body: JSON.stringify({ quantity: units }) });
      }
      await refresh();
      setMessage('Saved.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save.'); }
    finally { setBusy(false); }
  }

  return <section className="bg-white p-4 rounded-xl border space-y-3">
    <h3>Stock entry</h3>
    <div className="flex flex-wrap gap-2"><input aria-label="New store product name" placeholder="New store product name" value={name} onChange={e => setName(e.target.value)} />
      <button disabled={busy || !name.trim()} onClick={() => act('create')}>Add product</button></div>
    <div className="flex flex-wrap gap-2">
      <input aria-label="Barcode" placeholder="Barcode" value={barcode} onChange={e => setBarcode(e.target.value)} />
      <button onClick={() => setCamera(!camera)}>{camera ? 'Close camera' : 'Scan with camera'}</button>
      <button disabled={busy || !barcode.trim()} onClick={() => act('lookup')}>Look up barcode</button>
    </div>
    {camera && <video className="w-full max-w-sm" ref={video} muted playsInline />}
    <label>Stock item <select value={item} onChange={e => setItem(e.target.value)}>
      <option value="">Select item</option>{items.map(i => <option key={i.item_id} value={i.item_id}>{i.name || i.item_id}</option>)}
    </select></label>
    <label> Units <input type="number" min="1" value={units} onChange={e => setUnits(Number(e.target.value))} /></label>
    <fieldset disabled={busy || !item || !Number.isInteger(units) || units < 1} className="flex flex-wrap gap-2">
      <button disabled={!barcode.trim()} onClick={() => act('assign')}>Assign pack barcode</button>
      <button onClick={() => act('external-purchases')}>Receive external purchase</button>
      <button onClick={() => act('sales')}>Record sale</button>
      <button onClick={() => act('damage')}>Record damage</button>
    </fieldset>
    {message && <p role="status">{message}</p>}
  </section>;
}
