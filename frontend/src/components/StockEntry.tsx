import {asset} from '../asset';
import { StockAmount, StockUnitSelect } from './StockAmount';
import { unitLabel, one, baseAmount, type StockUnit } from './stockUnits';
import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useRef, useState } from 'react';
import {
  ScanLine,
  Search,
  ShoppingBag,
  PackagePlus,
  AlertTriangle,
  Plus,
  Link2,
  X,
} from 'lucide-react';
import { apiRequest } from '../api';

export type Item = { brand?:string; name_bn?:string; image_path?: string; selling_label?:string; units_per_pack?:number; item_id: number; name: string | null; displayName?: string; quantity: number; unit: StockUnit };

export function StockEntry({ token, items, refresh, quick=false }: { quick?: boolean;
  token: string; items: Item[]; refresh: () => Promise<void>;
}) {
  const { t } = useLocale();
  const [entryMode, setEntryMode] = useState<'update' | 'setup'>('update');
  const [item, setItem] = useState('');
  const [brand,setBrand]=useState('');
  const [brands,setBrands]=useState<string[]>([]);
  const [price,setPrice]=useState('');
  const [opening,setOpening]=useState('');
  const [perCode,setPerCode]=useState('1');
  useEffect(()=>{
    if(entryMode==='setup')void apiRequest<string[]>('/inventory/brands',{token}).then(setBrands).catch(()=>setBrands([]));
  },[entryMode,token]);
  const [name, setName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [amount, setAmount] = useState(one);
  const [newUnit, setNewUnit] = useState<StockUnit>('piece');
  const selected = items.find(i=>String(i.item_id) === item);
  const unit = selected?.unit ?? 'piece';
  const units = baseAmount(amount, unit);
  const over = selected && units > selected.quantity;
  function selectItem(id: string) {
    setItem(id);
    setAmount(one);
    setMessage('');
  }
  const [unknown, setUnknown] = useState(false);
  const [camera, setCamera] = useState(quick);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [packList, setPackList] = useState<{item: string; rows: {barcode: string; units: number}[]}>();
  const barcodes = !busy && packList?.item === item ? packList.rows : [];
  useEffect(() => {
    let active = true;
    if (item && entryMode === 'setup' && !busy) {
      apiRequest('/inventory/items/' + item + '/barcodes', {token}).then(rows => {
        if (active) setPackList({item, rows});
      }).catch(error => {if (active) {setIsError(true); setMessage(error.message);}});
    }
    return () => { active = false; };
  }, [item, entryMode, token, busy]);

  async function removeBarcode(code: string) {
    if (!window.confirm(t('Remove this barcode?'))) return;
    setPackList(undefined);
    setBusy(true);
    try {
      await apiRequest('/inventory/items/' + item + '/barcodes/' + encodeURIComponent(code), {token, method:'DELETE'});
      setIsError(false);
      setMessage(t('Saved.'));
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : t('Could not save.'));
    } finally {setBusy(false);}
  }

  const translateScan = useEffectEvent((label: string) => t(label));
  const lookupScan = useEffectEvent((value: string) => void act("lookup", value));
  const stopScan=useRef<()=>void>(()=>{});
  async function capture(){
    const frame=video.current;
    if(!frame || !frame.videoWidth)return;
    const canvas=document.createElement('canvas');
    canvas.width=frame.videoWidth;canvas.height=frame.videoHeight;
    canvas.getContext('2d')?.drawImage(frame,0,0);
    try{
      const {BrowserMultiFormatReader}=await import('@zxing/browser');
      const value=new BrowserMultiFormatReader().decodeFromCanvas(canvas).getText();
      if(video.current!==frame)return;
      stopScan.current();setBarcode(value);setCamera(false);setIsError(false);
      if(entryMode==='update')void act('lookup',value);
      else setMessage(t('Barcode captured. Add the product below.'));
    }catch{
      if(video.current===frame)setMessage(t('Move closer or enter the digits under the barcode.'));
    }
  }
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
        stopScan.current=()=>{closed=true;stop?.()};
        const controls = await reader.decodeFromConstraints({video:{facingMode:{ideal:"environment"},width:{ideal:1280}}}, preview, (result) => {
          if (result && !closed) {
            closed=true;
            stop?.();setIsError(false);setBarcode(result.getText());
            setCamera(false);
            if (entryMode === 'update') lookupScan(result.getText());
            else setMessage(translateScan("Barcode captured. Look it up or assign it to an item."));
          }
        });
        stop = () => controls.stop();
        if (closed) stop();
      } catch {
        if (!closed) {
          setCamera(false);
          setIsError(true);
          setMessage(translateScan("Camera unavailable. Enter the barcode below."));
        }
      }
    }
    void start();
    return () => { closed = true; stop?.(); };
  }, [camera,entryMode]);

  async function act(action: string, scanned = barcode.trim()) {
    if(busy)return;
    setUnknown(false);
    setPackList(undefined);
    setBusy(true);
    setMessage('');
    setIsError(false);
    try {
      setPrice('');
      const options = { token, method: 'POST' };
      if (action === 'create') {
        const created = await apiRequest<Item>('/inventory/items', { ...options, body: JSON.stringify({
          name, unit:newUnit,brand:brand.trim()||undefined,barcode:barcode.trim()||undefined,
          unit_price:price||undefined,opening:Number(opening||0),units:barcode.trim()?Number(perCode):1
        }) });
        selectItem(String(created.item_id));
        setPrice('');setName('');
        setBrand('');setOpening('');setPerCode('1');setEntryMode('update');
        setAmount({input:barcode.trim()?perCode:'1',small:false});
      } else if (action === 'lookup') {
        const pack = await apiRequest<{ item_id: number; units: number; name: string; quantity: number; unit: StockUnit }>(
          '/inventory/barcode?barcode=' + encodeURIComponent(scanned),
          { token }
        );
        setItem(String(pack.item_id));
        setAmount({input:String(pack.units),small:false});
        setEntryMode('update');
        setMessage(t('{} · {} {} in stock · {} {} per barcode', pack.name, pack.quantity, t(unitLabel(pack.unit)), pack.units, t(unitLabel(pack.unit))));
        return;
      } else if (action === 'assign') {
        await apiRequest('/inventory/items/' + item + '/barcodes', {
          token,
          method: 'PUT',
          body: JSON.stringify({ barcode:barcode.trim(), units }),
        });
        if(quick) setEntryMode("update");
      } else {
        const result = await apiRequest('/inventory/items/' + item + '/' + action, {
          ...options,
          body: JSON.stringify({ quantity: units,unit_price:action==='damage'?undefined:price||undefined }),
        });
        setMessage(t('{} · {} {} remaining', selected?.displayName, result.quantity_remaining, t(unitLabel(unit))));
        setAmount(one);
        await refresh();
        return;
      }
      await refresh();
      setMessage(t("Saved."));
    } catch (error) {
      setIsError(true);
      if(action==='lookup'){
        selectItem('');
        setUnknown((error as {status?:number}).status===404);
      }
      setMessage(error instanceof Error ? error.message : t("Could not save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stock-entry">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {quick&&<h3 className="font-semibold text-slate-900">{t("Stock entry")}</h3>}
        <div className="inline-flex flex-wrap rounded-lg bg-slate-100 p-1 text-xs">
          <button
            type="button"
            onClick={() => setEntryMode('update')}
            className={`px-3 py-1.5 rounded-md font-medium transition ${
              entryMode === 'update' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-700 hover:bg-white/60'
            }`}
          >
            {t("Record movement")}
          </button>
          <button
            type="button"
            onClick={() => {setEntryMode('setup');setUnknown(false);setMessage('')}}
            className={`px-3 py-1.5 rounded-md font-medium transition ${
              entryMode === 'setup' ? 'bg-emerald-700 text-white shadow-xs' : 'text-slate-700 hover:bg-white/60'
            }`}
          >
            {t("New product / barcode")}
          </button>
        </div>
      </div>

      {/* Quick Barcode Scanner & Lookup Bar */}
      <div className="scan-row">
        <button
          type="button"
          disabled={busy} onClick={() => {setMessage("");setUnknown(false);if(entryMode==="update")selectItem("");setCamera(!camera)}}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white shadow-xs ${
            camera ? 'bg-slate-700 hover:bg-slate-800' : 'bg-amber-600 hover:bg-amber-700'
          }`}
        >
          {camera ? <X size={15} /> : <ScanLine size={15} />}
          {camera ? t("Close camera") : t("Scan with camera")}
        </button>
        <input
          autoFocus={quick || window.matchMedia('(pointer:fine)').matches}
          aria-label={t("Barcode")}
          placeholder={t("Barcode")}
          value={barcode}
          disabled={busy || camera}
          onKeyDown={e=>{if(e.key==='Enter' && barcode.trim() && !busy && !camera){e.preventDefault();void act('lookup')}}}
          onChange={(e) => {setBarcode(e.target.value);if(entryMode==="update")selectItem("");setUnknown(false);setMessage('')}}
          className="flex-1 min-w-44 px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
        />
        <button
          type="button"
          disabled={busy || camera || !barcode.trim()}
          onClick={() => act('lookup')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
        >
          <Search size={14} />
          {t("Look up barcode")}
        </button>
      </div>

      {camera && (
        <div className="scan-preview">
          <video className="w-full" ref={video} autoPlay muted playsInline />
          <div className="p-2 text-sm text-white text-center">{t('Centre the barcode. It scans automatically.')}
            <button type="button" className="block mx-auto mt-2 bg-white text-emerald-900 px-4 py-2 rounded-lg" onClick={capture}>{t('Scan now')}</button>
          </div>
        </div>
      )}

      {entryMode === 'update' ? (
        <div className="entry-movement">
          {quick && selected && <div className="quick-product">
            {selected.image_path && <img {...asset(selected.image_path)} alt=""/>}
            <strong>{selected.displayName}</strong>
          </div>}
          {quick && Number(selected?.units_per_pack)>1 && <div className="quick-units">
            <button type="button" onClick={()=>setAmount(one)}>{t('Single unit')}</button>
            <button type="button" onClick={()=>setAmount({input:String(selected?.units_per_pack),small:false})}>{t('Full pack')} × {selected?.units_per_pack}</button>
          </div>}
          <div className="entry-fields">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">{t("Stock item")}</label>
              <select
                value={item}
                aria-label={t("Stock item")} onChange={(e) => selectItem(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs font-medium"
              >
                <option value="">{t("Select item")}</option>
                {items.map((i) => (
                  <option key={i.item_id} value={i.item_id}>
                    {i.displayName || i.name || `#${i.item_id}`}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="block text-xs font-medium mb-1">{t('Quantity')}</span>
              <StockAmount amount={amount} label={t('Quantity')} unit={unit} onChange={setAmount}/>
            </div>
            <label className="entry-price">{t('Unit price (optional)')}
              <input type="number" step=".01" min="0" value={price} onChange={e=>setPrice(e.target.value)} className="border rounded p-2 w-full" placeholder={t('Unit price (optional)')} aria-label={t('Unit price (optional)')}/>
            </label>
          </div>
          {selected && <p className="text-sm tabular-nums">
            {t('On hand:')} <strong>{selected.quantity} {t(selected.selling_label || unitLabel(unit))}</strong>
            {quick && units>0 && <span> · {t("After refill")} <strong>{Number((selected.quantity+units).toFixed(3))}</strong></span>}
            {over ? <span className="text-amber-800"> · {t('Not enough stock to sell or damage.')}</span>
              : units > 0 && <span> · {t('After sale')} <strong>{Number((selected.quantity-units).toFixed(3))} {t(selected.selling_label||unitLabel(unit))}</strong></span>}
          </p>}
          <fieldset
            disabled={camera || busy || !selected || !units}
            className="stock-actions flex flex-wrap gap-2.5 pt-1"
          >
            <button
              type="button"
              disabled={Boolean(over)} onClick={() => act('sales')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs"
            >
              <ShoppingBag size={14} />
              {t("Record sale")}
            </button>
            <button
              type="button"
              onClick={() => act('external-purchases')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold shadow-xs"
            >
              <PackagePlus size={14} />
              {quick?t("Add stock"):t("Receive external purchase")}
            </button>
            <button
              type="button"
              disabled={Boolean(over)} onClick={() => act('damage')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs"
            >
              <AlertTriangle size={14} />
              {t("Record damage")}
            </button>
          </fieldset>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              aria-label={t("New store product name")}
              placeholder={t("New store product name")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 min-w-52 px-3 py-2 border border-slate-300 rounded-lg text-xs"
            />
            <label>{t('Brand (optional)')}
              <input className="block border p-2 rounded-lg" maxLength={100} list="shop-brand-options" value={brand} placeholder={t('Choose or type a brand')} onChange={e=>setBrand(e.target.value)}/>
              <datalist id="shop-brand-options">{Array.from(new Set([...brands,...items.map(i=>i.brand).filter(Boolean)])).map(b=><option key={b} value={b}/>)}</datalist>
            </label>
            <StockUnitSelect value={newUnit} onChange={setNewUnit}/>
            <label>{t('Opening stock')} ({t(unitLabel(newUnit))})
              <input className="block border p-2 w-28 rounded-lg" type="number" min="0" step={newUnit==='piece'?1:0.001} placeholder="0" value={opening} onChange={e=>setOpening(e.target.value)}/>
            </label>
            <label>{t('Unit cost (optional)')}
              <input type="number" step=".01" min="0" value={price} onChange={e=>setPrice(e.target.value)} className="border rounded p-2 w-full" placeholder={t('Unit cost (optional)')} aria-label={t('Unit cost (optional)')}/>
            </label>
            {barcode.trim() && <label>{t('Units per new pack')}
              <input className="block border p-2 w-24 rounded-lg" type="number" min={newUnit==='piece'?1:0.001} step={newUnit==='piece'?1:0.001} value={perCode} onChange={e=>setPerCode(e.target.value)}/>
            </label>}
            <button
              type="button"
              disabled={busy || camera || !name.trim() || Number(opening)<0 || (!!barcode.trim() && !(Number(perCode)>0))}
              onClick={() => act('create')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Plus size={14} />
              {t("Add product")}
            </button>
          </div>
          <p className="text-sm">{t('Already in stock? Link a barcode to an existing item instead.')}</p>
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <select
              value={item}
              aria-label={t("Stock item")} onChange={(e) => selectItem(e.target.value)}
              className="flex-1 min-w-44 px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
            >
              <option value="">{t("Select item")}</option>
              {items.map((i) => (
                <option key={i.item_id} value={i.item_id}>
                  {i.displayName || i.name || `#${i.item_id}`}
                </option>
              ))}
            </select>
            <div>
              <span className="text-xs">{t('Units per barcode')}</span>
              <StockAmount amount={amount} unit={unit} label={t('Units per barcode')} onChange={setAmount}/>
            </div>
            <button
              type="button"
              disabled={busy || camera || !item || !barcode.trim() || !units}
              onClick={() => act('assign')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
            >
              <Link2 size={14} />
              {t("Assign pack barcode")}
            </button>
          </div>
          {barcodes.map(pack => <div className="flex items-center justify-between text-sm" key={pack.barcode}>
            <span>{pack.barcode} · {pack.units} {t(unitLabel(unit))}</span>
            <button type="button" disabled={busy} onClick={() => removeBarcode(pack.barcode)}>{t('Remove')}</button>
          </div>)}
        </div>
      )}

      {selected && !units && <p role="alert" className="text-sm text-red-700">{t(unit === 'piece' || amount.small ? 'Enter a positive whole number.' : 'Enter a positive amount with up to 3 decimals.')}</p>}
      {unknown && entryMode==='update' && <button type="button" className="link-code" onClick={()=>{setEntryMode("setup");setMessage("");setUnknown(false)}}>{t("Link this barcode to a product")}</button>}
      {message && (
        <p
          role="status"
          className={`text-xs font-medium px-3 py-2 rounded-lg border ${
            isError
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {message}
        </p>
      )}
    </section>
  );
}
