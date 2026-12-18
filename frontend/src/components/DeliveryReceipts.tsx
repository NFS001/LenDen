import {asset} from '../asset';
import {OrderLink} from './OrderSheet';
import {code} from './orderTools';
import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, ClipboardCheck, Package, PackageCheck, Truck } from 'lucide-react';
import { apiRequest } from '../api';
import { useLocale } from '../locale';
import { type StockUnit, unitLabel } from './stockUnits';

type Line = {
  order_id: number; line_id: number; product_id: number; supplier: string;
  name: string; name_bn: string | null; image_path: string | null; unit: StockUnit;
  delivered: number | null; limit: number; received: number | null; receipt_id: number | null;
};

function lineKey(line: Line) {
  return line.line_id + '-' + line.product_id;
}

export function DeliveryReceipts({token, refresh, revision}: {
  token: string; refresh: () => Promise<void>; revision: number;
}) {
  const {t, lang} = useLocale();
  const [rows, setRows] = useState<Line[] | null>(null);
  const [counts, setCounts] = useState<Record<string,string>>({});
  const [order, setOrder] = useState('');
  const [saving, setSaving] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Line[]>('/inventory/deliveries', {token, signal:controller.signal})
      .then(data=>{ if (!controller.signal.aborted) {setRows(data);setError('');} })
      .catch(e=>{ if (!controller.signal.aborted) setError(e.message); });
    return ()=>controller.abort();
  }, [token, revision, reload]);

  const pending = rows?.filter(row=>row.receipt_id === null) ?? [];
  const history = rows?.filter(row=>row.receipt_id !== null) ?? [];
  const orderIds = [...new Set(history.map(row=>row.order_id))];
  const name = (row: Line) => lang === 'bn' && row.name_bn ? row.name_bn : row.name;

  async function receive(event: FormEvent, row: Line) {
    event.preventDefault();
    const key = lineKey(row);
    const units = Number(counts[key]);
    if (saving || !Number.isInteger(units) || units < 1 || units > row.limit) return;
    const label = t(unitLabel(row.unit));
    if (!window.confirm(t('Add {} {} of {} to stock? This count is final.', units, label, name(row)))) return;
    setSaving(key);
    setNotice('');
    setError('');
    try {
      const saved = await apiRequest<{receipt_id:number}>('/retailer/order-lines/'+row.line_id+'/receipt', {
        token, method:'POST', body:JSON.stringify({product_id:row.product_id,units})
      });
      setOrder('');
      setNotice(t('Receipt #{} saved · {} {} of {}', saved.receipt_id, units, label, name(row)));
      setRows(prev=>prev?.map(item=>lineKey(item)===key ? {...item,receipt_id:saved.receipt_id,received:units} : item) ?? null);
      setReload(n=>n+1);
      await refresh();
    } catch(e) {
      setError(e instanceof Error ? e.message : t('Could not save.'));
    } finally { setSaving(''); }
  }

  function product(row: Line) {
    return <div className="receipt-product">
      {row.image_path ? <img {...asset(row.image_path)} alt=""/> : <Package size={30}/>}
      <div><strong>{name(row)}</strong>
        <small><OrderLink id={row.order_id}/> · {row.supplier}</small>
      </div>
    </div>;
  }

  return <section className="delivery-receipts bg-white border border-slate-200">
    <header><Truck size={23}/><h3>{t('Receive deliveries')}</h3></header>
    {error && <p role="alert" className="text-red-800">{error} <button onClick={()=>setReload(n=>n+1)}>{t('Try again')}</button></p>}
    {notice && <p role="status" className="text-emerald-800">{notice}</p>}
    {!rows && !error && <p>{t('Loading…')}</p>}
    {rows && !pending.length && <div className="receipt-empty">
      <PackageCheck size={28}/>
      <div><strong>{t('No deliveries waiting')}</strong>
      <small>{t('Items appear here when the driver records a delivery.')}</small></div>
    </div>}
    {pending.map(row=>{
      const key = lineKey(row);
      const count = counts[key] ?? '';
      const valid = Number.isInteger(Number(count)) && Number(count)>0 && Number(count)<=row.limit;
      const unit = t(unitLabel(row.unit));
      return <form key={key} onSubmit={e=>receive(e,row)} className="receipt-line">
        <div>{product(row)}
          <p>{t(row.delivered === null ? 'Allocated' : 'Driver reported')} <strong>{row.limit} {unit}</strong></p>
        </div>
        <label>{t('Count received')}
          <span><input type="number" inputMode="numeric" required step={1} min={1} max={row.limit}
            aria-label={t('Count received')+' · '+name(row)} value={count} placeholder="0"
            onChange={e=>setCounts({...counts,[key]:e.target.value})}/>{unit}</span>
        </label>
        <button className="stock-primary" disabled={!valid || !!saving}>
          <ClipboardCheck size={16}/>{saving===key ? t('Saving…') : t('Add to stock')}
        </button>
        {count && !valid && <small role="alert">{t('Enter a whole number from 1 to {}.',row.limit)}</small>}
        {valid && Number(count)<row.limit && <small role="status">{t('Short by {} {}. Report missing goods in Complaints.',row.limit-Number(count),unit)}</small>}
      </form>;
    })}
    {rows && <div className="receipt-history">
      <header><h4>{t('Receipt history')} ({history.length})</h4>
        {orderIds.length>0 && <select aria-label={t('Filter receipts by order')} value={order} onChange={e=>setOrder(e.target.value)}>
          <option value="">{t('All orders')}</option>
          {orderIds.map(id=><option key={id} value={id}>{code(id)}</option>)}
        </select>}
      </header>
      {!history.length && <small>{t('No receipts yet.')}</small>}
      <div className="receipt-scroll">
        {history.filter(row=>!order || String(row.order_id)===order).map(row=>
          <div key={row.receipt_id} className="receipt-record">
            {product(row)}
            <span>{t('Receipt #')}{row.receipt_id}</span>
            <strong><CheckCircle2 size={16}/>{row.received} {t(unitLabel(row.unit))}</strong>
          </div>)}
      </div>
    </div>}
  </section>;
}
