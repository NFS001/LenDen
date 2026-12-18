import {asset} from '../asset';
import { StockAmount } from './StockAmount';
import { one, unitLabel, baseAmount, type Amount } from './stockUnits';

import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useState } from 'react';
import { Package, Search, RotateCw, ShoppingBag, Plus, Minus, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../api';
import { code, methods,openSummary } from './orderTools';
import { StockEntry } from './StockEntry';
import { DeliveryReceipts } from './DeliveryReceipts';
import { AisleFilterStrip } from './AisleFilterStrip';

interface Props {
  focus?:string;
  token: string;
}

export function InventoryTab({ focus, token }: Props) {
  const { t, lang } = useLocale();
  const [items, setItems] = useState<any[]>([]);
  useEffect(()=>{
    if(focus)document.getElementById('stock-'+focus)?.scrollIntoView({block:'center'});
  },[focus,items.length]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [qtyByItem, setQtyByItem] = useState<Record<number, Amount>>({});
  const [terms,setTerms]=useState<Record<number,string>>({});
  const [search, setSearch] = useState('');
  const [busyItem, setBusyItem] = useState<number | null>(null);
  const [notice, setNotice] = useState<{id:number; text:string; error?:boolean} | null>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [alertPacks, setAlertPacks] = useState<Record<number, number>>({});
  const [orderingId, setOrderingId] = useState<number | null>(null);
  const [invCategory, setInvCategory] = useState('');
  const [invBrand, setInvBrand] = useState('');
  const [deliveryRefresh, setDeliveryRefresh] = useState(0);
  const catalogBrands = Array.from(new Map<number, string>(
    items.filter(i=>i.brand_id && i.brand).map(i=>[i.brand_id, i.brand])
  ), ([id,name])=>({id,name}));

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadInventory() {
    setLoadingItems(true);
    setErr(null);
    try {
      const [inv, alts] = await Promise.all([
        apiRequest<any[]>('/inventory/items', { token }),
        apiRequest<any[]>('/inventory/reorder-alerts', { token }).catch(() => []),
      ]);
      setItems(inv.map(item => ({...item, quantity:Number(item.quantity),
        displayName: lang === 'bn' && item.name_bn ? item.name_bn : item.name
      })));
      setAlerts(Array.isArray(alts) ? alts : []);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoadingItems(false);
    }
  }

  const reload = useEffectEvent(() => {
    loadInventory();
  });
  useEffect(() => {
    const initial = window.setTimeout(reload, 0);
    window.addEventListener('lenden-stock', reload);
    window.addEventListener('focus',reload);
    return () => {clearTimeout(initial); window.removeEventListener('lenden-stock', reload);window.removeEventListener('focus',reload);};
  }, [token, lang]);

  async function recordMovement(item: any, amount: Amount, kind: 'sales' | 'damage') {
    const id = item.item_id;
    const qty = baseAmount(amount, item.unit);
    if (!qty || qty > item.quantity || busyItem !== null) return;
    setBusyItem(id);
    setNotice(null);
    try {
      const res = await apiRequest('/inventory/items/' + id + '/' + kind, {
        method:'POST', token, body:JSON.stringify({quantity:qty,unit_price:kind==='sales'?(document.getElementById('price-'+id) as HTMLInputElement)?.value||undefined:undefined})
      });
      setQtyByItem(prev=>{ const next = {...prev}; delete next[id]; return next; });
      setNotice({id, text:t(kind === 'sales' ? 'Sold {} {}' : 'Damaged {} {}', qty, t(unitLabel(item.unit))) +
        ' · ' + t('{} {} remaining', res.quantity_remaining, t(unitLabel(item.unit)))});
      await loadInventory();
    } catch (error) {
      setNotice({id, error:true, text:error instanceof Error ? error.message : t('Could not save.')});
    } finally { setBusyItem(null); }
  }

  async function orderSuggested(alert: any, productName: string) {
    const chosenPacks = alertPacks[alert.item_id] ?? alert.suggested_packs;
    const restockTerms=terms[alert.item_id];
    if (!restockTerms || !chosenPacks || chosenPacks <= 0) return;
    setOrderingId(alert.item_id);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>('/retailer/orders', {
        method: 'POST',
        token,
        body: JSON.stringify({
          request_id: crypto.randomUUID(), payment_method:restockTerms,
          items: [{ product_id: alert.product_id, quantity: chosenPacks }],
        }),
      });
      const created = Array.isArray(res) ? res : res.orders || [res];
      setTerms(prev=>({...prev,[alert.item_id]:''}));
      openSummary(created[0].id);
      const orderIds = created.map((o: any) => code(o.id)).join(', ');
      setMsg(t("Placed order {} for {} pack(s) of {}.", orderIds, chosenPacks, productName));
      loadInventory();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setOrderingId(null);
    }
  }

  const alertByItemId = new Map(alerts.map((a) => [a.item_id, a]));
  const invCategories = Array.from(
    new Set(items.map((it) => it.category).filter((c): c is string => Boolean(c)))
  );
  const filteredItems = items.filter((it) => {
    if (![it.name,it.name_bn,it.displayName,it.sku,it.brand].join(' ').toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (invCategory && it.category !== invCategory) return false;
    if (invBrand) return String(it.brand_id) === invBrand;
    return true;
  });

  return (
    <div className="stock-room space-y-3">
      <div className="stock-heading">
        <div>
          <h2>{t('Inventory & receipts')}</h2>
          <p>{t('{} products',items.length)} · {t('{} need restocking',alerts.length)}</p>
        </div>
        <div className="flex gap-2">
          <button className="stock-refresh" aria-label={t('Refresh Inventory')} disabled={loadingItems} onClick={()=>{void loadInventory(); setDeliveryRefresh(r=>r+1)}}>
            <RotateCw size={17} className={loadingItems ? 'animate-spin' : ''}/>
          </button>

        </div>
      </div>
      {err && <p role="alert" className="text-red-800">{err}</p>}
      {msg && <p role="status" className="text-emerald-800">{msg}</p>}
      <div id="stock-entry">
        <details open className="fold entry-fold" onToggle={e=>{if(e.currentTarget.open)e.currentTarget.querySelector('input')?.focus({preventScroll:true})}}>
        <summary>{t('Stock entry')}</summary>
        <StockEntry token={token} items={items} refresh={loadInventory}/>
      </details>
      </div>

      <div className="stock-sheet bg-white border border-slate-200">
        <div className="stock-tools">
          <label><Search size={17}/><input type="search" value={search} onChange={e=>setSearch(e.target.value)}
            placeholder={t('Search products or SKU')} aria-label={t('Search products or SKU')}/></label>
          <span>{t('{} shown',filteredItems.length)}</span>
        </div>
        <details className="stock-filter">
          <summary>{t('Filter by category or brand')} {invCategory || invBrand ? ' · '+(invCategory || catalogBrands.find(b=>String(b.id)===invBrand)?.name || invBrand) : ''}</summary>
        <AisleFilterStrip
          categories={invCategories}
          brands={catalogBrands}
          selectedCategory={invCategory}
          selectedBrand={invBrand}
          hasOtherFilters={Boolean(search)}
          onSelectCategory={(cat) => {
            setInvBrand('');
            setInvCategory(cat);
          }}
          onSelectBrand={(brandKey) => {
            setInvCategory('');
            setInvBrand(brandKey);
          }}
          onClear={(jumpToResults) => {
            if (jumpToResults) document.querySelector<HTMLDetailsElement>('.stock-filter')?.removeAttribute('open');
            setSearch('');
            setInvCategory('');
            setInvBrand('');
          }}
        />
        </details>
      <details className="stock-restock">
        <summary>
          {alerts.length ? <AlertTriangle size={18}/> : <CheckCircle2 size={18}/>}
          <strong>{t('Restock suggestions')} ({alerts.length})</strong>
          <span>{alerts.slice(0,3).map(a=>items.find(i=>i.item_id===a.item_id)?.displayName).join(' · ')}</span>
        </summary>
        {alerts.length === 0 ? (
          <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 font-medium">
            {t("All inventory items have enough stock to cover supplier lead times.")}
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {alerts.map((a) => {
              const matched = items.find((it) => it.item_id === a.item_id);
              const productName = matched?.displayName || t("Product #{}", a.product_id);
              if (a.local) return <form key={a.item_id} id={'restock-'+a.item_id} tabIndex={-1}
                className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 text-sm space-y-2"
                onSubmit={async e=>{
                  e.preventDefault();
                  if(busyItem!==null)return;
                  setBusyItem(a.item_id);
                  try{
                    await apiRequest('/inventory/items/'+a.item_id+'/external-purchases',{method:'POST',token,
                      body:JSON.stringify({quantity:Number(new FormData(e.currentTarget).get('qty')),unit_price:new FormData(e.currentTarget).get('price')||undefined})});
                    await loadInventory();
                  }catch(error:any){setErr(error.message)}finally{setBusyItem(null)}
                }}>
                <strong>{productName}</strong>
                <p>{t('Sold')} {Number(a.sales_units)} · {t('On hand')} {Number(a.stock_units)} {t(unitLabel(a.unit))}</p>
                <p>{t('Suggested for 7 days')} · <b>{Number(a.suggested_units)} {t(unitLabel(a.unit))}</b></p>
                <label>{t('Unit cost (optional)')} <input type="number" min="0" step=".01" name="price" className="w-24 border rounded p-2"/></label>
                <label>{t('Quantity received')} <input key={a.suggested_units} required name="qty" className="w-24 border rounded p-2"
                  type="number" step={a.unit==='piece'?1:.001} min={a.unit==='piece'?1:.001} defaultValue={Number(a.suggested_units)}/></label>
                <button className="rounded-lg bg-emerald-900 text-white p-2" disabled={busyItem!==null}>{t('Add to stock')}</button>
              </form>
              const chosenPacks = alertPacks[a.item_id] ?? a.suggested_packs ?? 1;
              const unitCost = a.suggested_packs > 0 ? Number(a.estimated_cost || 0) / a.suggested_packs : 0;
              const estTotal = Math.round(unitCost * chosenPacks * 100) / 100;
              const symbol = t(unitLabel(a.unit));
              return (
                <div
                  key={a.item_id} id={"restock-"+a.item_id} tabIndex={-1}
                  className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 text-xs flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex justify-between items-start gap-2">
                      <span className="font-semibold text-sm text-slate-900 inline-flex items-center gap-1.5">
                        <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                        {productName}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold whitespace-nowrap">
                        ৳{estTotal}
                      </span>
                    </div>
                    <div className="text-slate-700 flex flex-wrap gap-x-2">
                      <span>{t("On hand:")} <strong>{a.stock_units}</strong> {symbol}</span>
                      <span>• {t("Sold:")} <strong>{a.sales_units}</strong> {symbol}</span>
                      <span>• {t("Lead time:")} {a.lead_days}d</span>
                    </div>
                    <div className="text-slate-600">{t('{} {} per supplier pack',a.units_per_pack,symbol)} · {t('Minimum {} packs',a.minimum_packs)}</div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-amber-200/60">
                    <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                      <button
                        type="button"
                        disabled={chosenPacks <= a.minimum_packs}
                        onClick={() => setAlertPacks({ ...alertPacks, [a.item_id]: Math.max(a.minimum_packs, chosenPacks - 1) })}
                        className="px-2 py-1.5 hover:bg-slate-100 text-slate-700"
                        aria-label="Decrease packs"
                      >
                        <Minus size={13} />
                      </button>
                      <span className="px-2.5 py-1 text-xs font-semibold text-slate-900">{chosenPacks} {t("packs")}</span>
                      <button
                        type="button"
                        disabled={chosenPacks >= a.available_packs || !a.suggested_packs}
                        onClick={() => setAlertPacks({ ...alertPacks, [a.item_id]: chosenPacks + 1 })}
                        className="px-2 py-1.5 hover:bg-slate-100 text-slate-700"
                        aria-label="Increase packs"
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                    <label className="grid w-full gap-1">{t('Payment terms')}
                      <select className="w-full bg-white border rounded-lg p-2" value={terms[a.item_id]||''}
                        onChange={e=>setTerms({...terms,[a.item_id]:e.target.value})}>
                        <option value="">{t('Choose payment terms')}</option>
                        {Object.entries(methods).filter(([key])=>key!=='flex').map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}
                      </select>
                    </label>
                    <button
                      disabled={!terms[a.item_id] || !chosenPacks || orderingId === a.item_id}
                      onClick={() => orderSuggested(a, productName)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg disabled:opacity-50"
                    >
                      <ShoppingBag size={14} />
                      {orderingId === a.item_id
                        ? t("Placing Order...")
                        : t("Order {} Packs Now", chosenPacks)}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </details>
        <div className="stock-columns" aria-hidden="true">
          <span>{t('Product')}</span><span>{t('On Hand')}</span><span>{t('Quantity')}</span><span>{t('Record movement')}</span>
        </div>
        {filteredItems.map(it=>{
          const id = it.item_id;
          const amount = qtyByItem[id] ?? (it.quantity > 0 && it.quantity < 1
            ? {input:String(it.quantity),small:false} : one);
          const qty = baseAmount(amount,it.unit);
          const alert=alertByItemId.get(id);
          const low = !!alert;
          const days=it.days_remaining ?? null;
          const disabled = !qty || qty > it.quantity || busyItem !== null;
          const issue = !qty ? t(it.unit==='piece' || amount.small ? 'Enter a positive whole number.' : 'Enter a positive amount with up to 3 decimals.')
            : qty>it.quantity && it.quantity>0 ? t('Not enough stock.') : '';
          return <div key={id} id={'stock-'+id} data-focus={String(id)===focus} className="stock-line" data-low={low||!it.quantity} >
            <div className="stock-product">
              {it.image_path ? <img alt="" {...asset(it.image_path)}/> : <Package size={26}/>}
              <div><strong>{it.displayName}</strong><small>{it.sku || it.brand || t('Store product')} {it.pack_label && ' · '+it.pack_label}</small></div>
            </div>
            <div className="stock-count">
              <strong>{it.quantity} {t(it.selling_label || unitLabel(it.unit))}</strong>
              {(!it.quantity || low) && <small>{t(it.quantity ? 'Restock needed' : 'Out of stock')}</small>}
              {days!==null&&it.quantity>0&&<span>{t('About {} days left',Number(days).toLocaleString(lang==='bn'?'bn-BD':'en-GB',{maximumFractionDigits:1}))}</span>}
              {(alert?.local||alert?.suggested_packs>0)&&<button className="reorder-link" onClick={()=>{
                const panel=document.querySelector<HTMLDetailsElement>('.stock-restock');
                if(panel)panel.open=true;
                const target=document.getElementById('restock-'+id);
                target?.focus();target?.scrollIntoView({block:'center'});
              }}>{t(alert.local?'Add stock':'Reorder')} →</button>}
            </div>
            <div><StockAmount amount={amount} unit={it.unit} label={t('Quantity')+' · '+it.displayName}
              onChange={value=>{setQtyByItem(prev=>({...prev,[id]:value})); setNotice(null);}}/>
              <input className="stock-price" id={'price-'+id} type="number" step=".01" min="0" aria-label={t('Sale price per unit')+' '+it.displayName} placeholder={t('Sale price per unit')}/></div>
            <div className="stock-buttons">
              <button className="stock-primary" disabled={disabled} onClick={()=>recordMovement(it,amount,'sales')}>{t('Sell')}</button>
              <button disabled={disabled} onClick={()=>recordMovement(it,amount,'damage')}>{t('Damage')}</button>
            </div>
            {(issue || notice?.id===id) && <p role="status" className={issue || notice?.error ? 'text-red-800' : 'text-emerald-800'}>{issue || notice?.text}</p>}
          </div>;
        })}
        {!filteredItems.length && <p className="p-5 text-sm" role="status">{loadingItems ? t('Loading...') : items.length ? t('No matching products. Clear your search or filters.') : t('No inventory items yet. Receive a delivered order line below to add stock to your store.')}</p>}
      </div>
      <DeliveryReceipts token={token} refresh={loadInventory} revision={deliveryRefresh}/>
    </div>
  );
}
