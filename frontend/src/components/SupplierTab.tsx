import {asset} from '../asset';
import {OfferForm} from './Campaigns';
import {OrderLink} from './OrderSheet';
import {code, openSummary, methods} from './orderTools';
import { Worklist } from './Worklist';
import { allPages, matches } from './workspaceTools';
import { shopCode } from './shopCode';
import { StockUnitSelect } from './StockAmount';
import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useState } from 'react';
import { Tag, Pencil, PackagePlus, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../api';

interface Props {
  initialOrder?:string;
  token: string;
  draftOnly?: boolean;
  section:'incoming'|'products';
}

const EMPTY_PROD = {
  brand_id: '1',
  sku: '',
  name: '',
  category: 'Beverages',
  pack_label: '12 x 250ml',
  unit: 'piece',
  units_per_pack: '12',
  price_per_pack: '240.00',
  available_packs: '50',
  minimum_packs: '2',
  lead_time_days: '2',
  service_area: 'Dhaka',
  active: true,
};

export function SupplierTab({ initialOrder, token, section, draftOnly = false }: Props) {
  const { lang, t } = useLocale();
  const [products, setProducts] = useState<any[]>([]);
  const [brands, setBrands] = useState<{ id: number; name: string }[]>([]);
  const [dispatchable,setDispatchable]=useState<Set<number>>();
  const [orders, setOrders] = useState<any[]>([]);
  const incoming=section==='incoming';
  const [query,setQuery]=useState('');
  const [sort,setSort]=useState('new');
  const [stock,setStock]=useState('');
  const [category,setCategory]=useState('');
  const [ready,setReady]=useState(false);
  const [orderGroup, setOrderGroup] = useState('pending');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);

  // Fulfilment form state per item
  const [expectedDelivery, setExpectedDelivery] = useState(
    () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );
  const [fulfilLines, setFulfilLines] = useState<
    Record<number, { confirmed_packs: number; rep_product_id: string; rep_qty: string }>
  >({});

  // Create / Edit product form & Promo panel
  const [catalogPanel, setCatalogPanel] = useState<'product' | 'promo' | null>(null);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [prodForm, setProdForm] = useState(EMPTY_PROD);

  // Promotion form
  const [policy, setPolicy] = useState<{allows_pending_edits:boolean; allows_pending_cancellations:boolean} | null>(null);
  const [promoProductId, setPromoProductId] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    setErr(null);
    try {
      const [prods,ords,brds,eligible]=await Promise.all([
        allPages('/supplier/products',token),
        incoming && !draftOnly ? allPages('/supplier/orders',token) : [],
        incoming ? [] : apiRequest<{id:number;name:string}[]>('/supplier/brands',{token}),
        incoming&&!draftOnly?apiRequest<any[]>('/supplier/delivery-plans/eligible-orders',{token}).catch(()=>null):null,
      ]);
      setDispatchable(eligible?new Set(eligible.map(o=>o.order_id)):undefined);
      setProducts(prods);
      setOrders(ords);
      setReady(true);
      if (Array.isArray(brds) && brds.length > 0) {
        setBrands(brds);
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const review=useEffectEvent((id:number)=>{void openOrder(id)});
  useEffect(()=>{if(initialOrder)review(Number(initialOrder))},[initialOrder]);
  const loadPage = useEffectEvent(() => {
    loadAll();
  });
  useEffect(() => {
    const initial = window.setTimeout(loadPage, 0);
    const sync=()=>{if(!document.hidden&&!document.querySelector('form[data-unsaved]'))loadPage()};
    const timer=setInterval(sync,30000);
    window.addEventListener('section-read',sync);
    window.addEventListener('focus',sync);
    return () => {clearInterval(timer);clearTimeout(initial);window.removeEventListener('section-read',sync);window.removeEventListener('focus',sync)};
  }, [token, incoming, draftOnly]);

  useEffect(() => {
    if (draftOnly || !incoming) return;
    apiRequest('/supplier/order-policy', {token}).then(setPolicy).catch(error => setErr(error.message));
  }, [draftOnly, token, incoming]);

  async function savePolicy() {
    try {
      setPolicy(await apiRequest('/supplier/order-policy', {token,method:'PUT',body:JSON.stringify(policy)}));
      setErr(null);
      setMsg(t('Saved.'));
    } catch (error) { setErr(error instanceof Error ? error.message : t('Could not save.')); }
  }

  async function changeStock(productId: number, stock: number) {
    try {
      await apiRequest('/supplier/products/' + productId + '/stock', {
        token, method:'PATCH', body:JSON.stringify({available_packs:stock}),
      });
      await loadAll();
      setMsg(t('Saved.'));
    } catch (error) { setErr(error instanceof Error ? error.message : t('Could not save.')); }
  }

  function startEditProduct(p: any) {
    setEditingProductId(p.id);
    setCatalogPanel('product');
    setProdForm({
      brand_id: String(p.brand_id),
      sku: p.sku,
      name: p.name,
      category: p.category,
      pack_label: p.pack_label,
      unit: p.unit,
      units_per_pack: String(p.units_per_pack),
      price_per_pack: String(p.price_per_pack),
      available_packs: String(p.available_packs),
      minimum_packs: String(p.minimum_packs),
      lead_time_days: String(p.lead_time_days),
      service_area: p.service_area,
      active: p.active ?? true,
    });
    requestAnimationFrame(() => document.getElementById('supplier-product-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }

  function startPromoForProduct(p: any) {

    setPromoProductId(String(p.id));
    setCatalogPanel('promo');
    setErr(null);
    setMsg(null);
    requestAnimationFrame(() => document.getElementById('supplier-promo-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  }

  async function saveProduct(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const payload = {
      brand_id: Number(prodForm.brand_id),
      sku: prodForm.sku,
      name: prodForm.name,
      category: prodForm.category,
      pack_label: prodForm.pack_label,
      unit: prodForm.unit,
      units_per_pack: Number(prodForm.units_per_pack),
      price_per_pack: prodForm.price_per_pack,
      available_packs: Number(prodForm.available_packs),
      minimum_packs: Number(prodForm.minimum_packs),
      lead_time_days: Number(prodForm.lead_time_days),
      service_area: prodForm.service_area,
      active: !draftOnly && prodForm.active,
    };
    try {
      if (editingProductId !== null) {
        const existing=products.find(p=>p.id===editingProductId);
        if(existing?.originalName && existing.name===payload.name)payload.name=existing.originalName;
        if(existing?.originalSku && existing.sku===payload.sku)payload.sku=existing.originalSku;
        const res = await apiRequest<any>(`/supplier/products/${editingProductId}`, {
          method: 'PUT',
          token,
          body: JSON.stringify(payload),
        });
        setMsg(t("Updated product #{}: {}", res.id, res.name));
        setEditingProductId(null);
      } else {
        const res = await apiRequest<any>('/supplier/products', {
          method: 'POST',
          token,
          body: JSON.stringify(payload),
        });
        setMsg(t("Created product #{}: {}", res.id, res.name));
      }
      setProdForm({
        ...EMPTY_PROD,
        brand_id: brands[0] ? String(brands[0].id) : '1',
      });
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function openOrder(id: number) {
    setErr(null);
    try {
      const o = await apiRequest<any>(`/supplier/orders/${id}`, { token });
      setSelectedOrder(o);
      setExpectedDelivery(o.expected_delivery || new Date(Date.now()+86400000).toISOString().slice(0,10));
      requestAnimationFrame(()=>document.getElementById('order-detail')?.scrollIntoView({block:'nearest'}));
      const map: Record<number, { confirmed_packs: number; rep_product_id: string; rep_qty: string }> = {};
      (o.items || []).forEach((it: any) => {
        map[it.id] = { confirmed_packs: o.status==='pending'?it.quantity:it.confirmed_packs, rep_product_id: '', rep_qty: '' };
      });
      setFulfilLines(map);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function submitFulfilment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const items = (selectedOrder.items || []).map((it: any) => {
        const line = fulfilLines[it.id] || { confirmed_packs: 0, rep_product_id: '', rep_qty: '' };
        const obj: any = {
          item_id: it.id,
          confirmed_packs: Number(line.confirmed_packs),
        };
        if (line.rep_product_id && (!Number.isInteger(Number(line.rep_qty)) || Number(line.rep_qty)<1 || Number(line.rep_qty)+obj.confirmed_packs>it.quantity)) {
          throw new Error(t('Check the replacement quantity. Original and replacement packs cannot exceed the order.'));
        }
        if (line.rep_product_id && line.rep_qty) {
          obj.replacement = {
            product_id: Number(line.rep_product_id),
            quantity: Number(line.rep_qty),
          };
        }
        return obj;
      });
      const anyConfirmed = items.some((x: any) => x.confirmed_packs > 0 || x.replacement);
      const body: any = { items };
      if (anyConfirmed && expectedDelivery) {
        body.expected_delivery = expectedDelivery;
      }
      const res = await apiRequest(`/supplier/orders/${selectedOrder.id}/fulfilment`, {
        method: 'POST',
        token,
        body: JSON.stringify(body),
      });
      setSelectedOrder(res);
      openSummary(res.id);
      setMsg(
        t(["advance_cod","advance_credit","online"].includes(res.payment_method) && ["accepted","partially_fulfilled"].includes(res.status) ? "{} confirmed. Waiting for payment before dispatch." : "{} updated. Check delivery readiness under Deliveries.",code(selectedOrder.id))
      );
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const pendingCount=orders.filter(o=>o.status==='pending').length;
  const [today]=useState(()=>new Date(Date.now()+21600000).toISOString().slice(0,10));
  function inQueue(o:any,group:string){
    if(group==='ready')return dispatchable?.has(o.id)??false;
    if(group==='transit')return ['on_route','arrived'].includes(o.delivery_stage);
    if(group==='today')return o.history?.some((event:any)=>event.status==='delivered'&&new Date(Date.parse(event.at)+21600000).toISOString().slice(0,10)===today);
    return !group||o.group===group;
  }
  const visibleOrders=orders.filter(o=>inQueue(o,orderGroup) &&
    matches(query,'#'+o.id,shopCode(o.retailer_id),o.retailer_name,o.retailer_area,o.status,
      o.items.map((i:any)=>i.product_name).join(' ')))
    .sort((a,b)=>sort==='value'?Number(b.requested_total)-Number(a.requested_total):
      sort==='date'?(a.expected_delivery||'9999').localeCompare(b.expected_delivery||'9999'):
      sort==='old'?a.id-b.id:b.id-a.id);
  const brand=(p:any)=>brands.find(b=>b.id===p.brand_id)?.name || '';
  const liveOffer=(p:any)=>p.offers?.some((o:any)=>Date.parse(o.expires_at)>Date.now() && (!o.starts_at||Date.parse(o.starts_at)<=Date.now()));
  const stockMatch=(p:any,key:string)=>key==='sold'?p.available_packs===0:key==='low'?
    p.available_packs>0 && p.available_packs<p.minimum_packs:key==='inactive'?!p.active:key==='offers'?liveOffer(p):true;
  const visibleProducts=products.filter(p=>stockMatch(p,stock) && (!category || p.category===category) &&
    matches(query,p.name,p.name_bn,p.sku,p.category,p.service_area,brand(p)))
    .sort((a,b)=>sort==='stock'?a.available_packs-b.available_packs:sort==='price'?
      Number(a.price_per_pack)-Number(b.price_per_pack):sort==='name'?a.name.localeCompare(b.name):b.id-a.id);
  const total=visibleOrders.reduce((sum,o)=>sum+Number(o.requested_total),0);
  function fillAvailable(){
    const next={...fulfilLines};
    for(const item of selectedOrder.items){
      const product=products.find(p=>p.id===item.product_id);
      next[item.id]={confirmed_packs:Math.min(item.quantity,product?.available_packs??0),rep_product_id:'',rep_qty:''};
    }
    setFulfilLines(next);
  }
  return (
    <div className="desk space-y-4">
      {incoming ? <Worklist title="Incoming Orders" empty={ready&&!orders.length}
        summary={!!orders.length&&<div className="pulse queues">
          {[['pending','Pending orders','amber'],['ready','Ready to dispatch',''],['transit','In transit','blue'],['today','Completed today','green']].map(([key,label,tone])=>
            <button key={key} disabled={key==='ready'&&!dispatchable} data-tone={tone} aria-pressed={orderGroup===key} onClick={()=>{setOrderGroup(key);setSelectedOrder(null);setQuery('')}}>
              {t(label)}<strong>{key==='ready'&&!dispatchable?'—':orders.filter(o=>inQueue(o,key)).length}</strong>
            </button>)}
        </div>} hint="Search order, shop or product" query={query}
        search={value=>{setQuery(value);setSelectedOrder(null);}} refresh={loadAll}
        filter={orderGroup} choose={value=>{setOrderGroup(value);setSelectedOrder(null);}}
        filters={['','pending','processing','delivered','closed'].map(key=>[key,key||'All',orders.filter(o=>!key||o.group===key).length])}
        sort={sort} order={setSort} sorts={[['new','Newest first'],['old','Oldest first'],['value','Highest value'],['date','Delivery date']]}
        rows={visibleOrders.map(o=>({Order:o.id,Shop:shopCode(o.retailer_id),Retailer:o.retailer_name,Area:o.retailer_area,
          Status:o.status,Placed:o.created_at,Delivery:o.expected_delivery,Stage:o.delivery_stage,Requested_BDT:o.requested_total,
          Confirmed_BDT:o.confirmed_total,Products:o.items.map((i:any)=>i.product_name+' × '+i.quantity).join(' | ')}))}/>
        : <Worklist title="My Products" hint="Search product, SKU or brand" query={query} search={setQuery} refresh={loadAll}
          filter={stock} choose={setStock} sort={sort} order={setSort}
          filters={Object.entries({'':'All',low:'Below minimum',sold:'Out of stock',offers:'Live offers',inactive:'Inactive'}).map(([key,label])=>
            [key,label,products.filter(p=>stockMatch(p,key)).length])}
          sorts={[['new','Newest first'],['name','Name A–Z'],['stock','Lowest stock'],['price','Lowest price']]}
          rows={visibleProducts.map(p=>({SKU:p.sku,Product:p.name,Bangla:p.name_bn,Brand:brand(p),Category:p.category,Pack:p.pack_label,
            Price_BDT:p.price_per_pack,Stock_packs:p.available_packs,Minimum_packs:p.minimum_packs,Area:p.service_area,
            Active:p.active,Live_offer:Boolean(liveOffer(p))}))}>
          <select aria-label={t('Category')} value={category} onChange={e=>setCategory(e.target.value)}>
            <option value="">{t('All categories')}</option>
            {[...new Set(products.map(p=>p.category))].sort().map(c=><option key={c} value={c}>{t(c)}</option>)}
          </select>
        </Worklist>}
      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {incoming && !draftOnly && policy && <details className="bg-white p-4 rounded-xl border text-sm">
        <summary className="cursor-pointer font-semibold">
          {t('Pending order policy')}
          <span className="policy-summary">
            {t(policy.allows_pending_edits ? 'Edits allowed' : 'Edits off')} · {t(policy.allows_pending_cancellations ? 'Cancellations allowed' : 'Cancellations off')}
          </span>
        </summary>
        <div className="flex flex-wrap items-center gap-4 pt-3">
          <label><input type="checkbox" checked={policy.allows_pending_edits} onChange={e=>setPolicy({...policy,allows_pending_edits:e.target.checked})}/> {t('Allow edits')}</label>
          <label><input type="checkbox" checked={policy.allows_pending_cancellations} onChange={e=>setPolicy({...policy,allows_pending_cancellations:e.target.checked})}/> {t('Allow cancellations')}</label>
          <button className="language" onClick={savePolicy}>{t('Save policy')}</button>
        </div>
      </details>}
      <div>
        {/* Supplier Orders & Fulfilment */}
        {incoming && !draftOnly && <div className="incoming-orders bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap gap-2 items-center">
            {!!orders.length && <strong>{t('Requested value')} · ৳{total.toLocaleString('en-BD',{maximumFractionDigits:2})}</strong>}
            {!!pendingCount && <span className="waiting-chip">{t('{} pending',pendingCount)}</span>}
          </div>

          <div className="space-y-2 max-h-96 overflow-auto">
            {ready && !orders.length && <p className="queue-empty">{t('New orders will appear here for you to review and accept.')}</p>}
            {ready && !!orders.length && !visibleOrders.length && <p className="queue-empty">{t(query ? 'No matching orders' : orderGroup === 'pending' ? 'No pending orders' : 'No orders in this group')}</p>}
            {visibleOrders.map((o) => (
              <button key={o.id} type="button" onClick={() => {void openOrder(o.id); if(o.status!=="pending") openSummary(o.id)}}
                aria-expanded={selectedOrder?.id === o.id}
                className="order-review-row">
                <span>
                  <strong>{code(o.id)}</strong> · {o.retailer_name || shopCode(o.retailer_id)} <small>{shopCode(o.retailer_id)} · {t(methods[o.payment_method])}</small>
                  <span className="block">{o.items.map((i:any)=>i.product_name).join(", ")} · {o.expected_delivery || o.created_at?.slice(0,10)}</span>
                  <span className="block text-slate-500">{t("Requested: ৳")}{o.requested_total} {t("| Confirmed: ৳")}{o.confirmed_total}</span>
                </span>
                {o.status === 'pending' ? <span className="review-action">{t('Review order')}</span>
                  : <span className="px-2 py-0.5 rounded bg-slate-100 font-medium">{t(o.status==='replacement_pending'?'Waiting for retailer approval':o.status)}</span>}
              </button>
            ))}
          </div>

          {selectedOrder && (
            <form id="order-detail" onSubmit={submitFulfilment} className="pt-3 border-t border-slate-200 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-sm font-semibold"> <OrderLink id={selectedOrder.id}/> ({t(selectedOrder.status)})
                </span>
                {selectedOrder.status==='pending' && <button type="button" className="desk-secondary" onClick={fillAvailable}>{t('Fill from available stock')}</button>}
                <input disabled={selectedOrder.status!=='pending'} aria-label={t('Delivery date')}
                  type="date"
                  value={expectedDelivery}
                  onChange={(e) => setExpectedDelivery(e.target.value)}
                  className="px-2 py-1 border rounded text-xs"
                />
              </div>

              <div className="space-y-2">
                {(selectedOrder.items || []).map((it: any) => {
                  const fl = fulfilLines[it.id] || { confirmed_packs: 0, rep_product_id: '', rep_qty: '' };
                  return (
                    <div key={it.id} className="p-2 bg-slate-50 rounded border border-slate-200 text-xs space-y-1.5">
                      <div className="font-medium"> {t("Line #")}{it.id}: {it.product_name} {t("(Req:")} {it.quantity} {t("packs)")} </div>
                      {selectedOrder.status==='pending'? <><p>{t('Available packs')} · {products.find(p=>p.id===it.product_id)?.available_packs??0}</p>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-500">{t("Confirmed Packs")}</label>
                          <input
                            type="number"
                            min={0}
                            max={it.quantity} required aria-label={t("Confirmed Packs")+" "+it.product_name}
                            value={fl.confirmed_packs}
                            onChange={(e) =>
                              setFulfilLines({
                                ...fulfilLines,
                                [it.id]: { ...fl, confirmed_packs: Number(e.target.value) },
                              })
                            }
                            className="w-full px-2 py-1 border rounded"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500">{t("Replacement Product")}</label>
                          <select
                            value={fl.rep_product_id}
                            onChange={(e) =>
                              setFulfilLines({
                                ...fulfilLines,
                                [it.id]: { ...fl, rep_product_id: e.target.value,
                                  confirmed_packs:e.target.value && fl.confirmed_packs===it.quantity?0:fl.confirmed_packs,
                                  rep_qty:e.target.value?String(it.quantity-fl.confirmed_packs||it.quantity):'' },
                              })
                            }
                            className="w-full px-2 py-1 border rounded"
                          >
                            <option value="">{t("None")}</option>
                            {products
                              .filter((p) => p.id !== it.product_id && p.active)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  #{p.id}: {p.name} ({p.available_packs}{t("p)")} </option>
                              ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500">{t("Replacement packs")}</label>
                          <input
                            type="number"
                            min={1}
                            disabled={!fl.rep_product_id} max={it.quantity} placeholder={t("Replacement packs")}
                            value={fl.rep_qty}
                            onChange={(e) =>
                              setFulfilLines({
                                ...fulfilLines,
                                [it.id]: { ...fl, rep_qty: e.target.value, confirmed_packs:Math.min(fl.confirmed_packs,Math.max(0,it.quantity-Number(e.target.value))) },
                              })
                            }
                            className="w-full px-2 py-1 border rounded"
                          />
                        </div>
                      </div></> : <p>{t('Confirmed Packs')} · {it.confirmed_packs} · {it.replacement ? <strong>{it.replacement.product_name} × {it.replacement.quantity} · {t(it.replacement.status==='pending'?'Waiting for retailer approval':it.replacement.status)}</strong> : t(selectedOrder.delivery_stage)}</p>}
                    </div>
                  );
                })}
              </div>

              {selectedOrder.status === 'pending' && (
                <button
                  type="submit"
                  className="w-full py-2 bg-emerald-600 text-white text-sm font-medium rounded-lg"
                > {t("Submit Fulfilment Decision")} </button>
              )}
            </form>
          )}
        </div>}

        {!incoming && <div className="product-panel bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex gap-2 flex-wrap text-sm">
            <button
              type="button"
              aria-expanded={catalogPanel === 'product'} onClick={() => setCatalogPanel(catalogPanel === 'product' ? null : 'product')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold ${
                catalogPanel === 'product'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <PackagePlus size={14} />
              {editingProductId ? t("Edit Product #{}", editingProductId) : t("Create Product")}
            </button>
            {!draftOnly && <button
              type="button"
              aria-expanded={catalogPanel === 'promo'} onClick={() => setCatalogPanel(catalogPanel === 'promo' ? null : 'promo')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold ${
                catalogPanel === 'promo'
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Tag size={14} />
              {t("Add Promotion")}
            </button>}
          </div>

          {catalogPanel === 'product' && (
            <form id="supplier-product-form" onSubmit={saveProduct} className="grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2 flex justify-between items-center">
                <span className="font-semibold text-slate-800">
                  {editingProductId ? t("Edit Product #{}", editingProductId) : t("Create New Product")}
                </span>
                {editingProductId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProductId(null);
                      setProdForm(EMPTY_PROD);
                    }}
                    className="text-slate-500 hover:underline font-medium"
                  >
                    {t("Cancel Edit")}
                  </button>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Brand")}</label>
                <select
                  required
                  value={prodForm.brand_id}
                  onChange={(e) => setProdForm({ ...prodForm, brand_id: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  {brands.length > 0 ? (
                    brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))
                  ) : (
                    <option value="1">{t("Brand #1")}</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("SKU")}</label>
                <input required placeholder={t("SKU")} value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Product Name")}</label>
                <input required placeholder={t("Product Name")} value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Category")}</label>
                <input required placeholder={t("Category")} value={prodForm.category} onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Pack Label")}</label>
                <input required placeholder={t("Pack Label")} value={prodForm.pack_label} onChange={(e) => setProdForm({ ...prodForm, pack_label: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium mb-1">{t('Selling unit')}</label>
                <StockUnitSelect value={prodForm.unit} disabled={editingProductId != null}
                  onChange={unit=>setProdForm({...prodForm,unit})}/>
                <p className="text-xs mt-1">{t('Use pieces for sealed packets. For loose goods, enter whole kg or litres per supplier pack.')}</p>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Units/Pack")}</label>
                <input required type="number" min={1} placeholder={t("Units/Pack")} value={prodForm.units_per_pack} onChange={(e) => setProdForm({ ...prodForm, units_per_pack: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Price/Pack")}</label>
                <input required placeholder={t("Price/Pack")} value={prodForm.price_per_pack} onChange={(e) => setProdForm({ ...prodForm, price_per_pack: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Available Packs")}</label>
                <input required type="number" min={0} placeholder={t("Available Packs")} value={prodForm.available_packs} onChange={(e) => setProdForm({ ...prodForm, available_packs: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Min Packs")}</label>
                <input required type="number" min={1} placeholder={t("Min Packs")} value={prodForm.minimum_packs} onChange={(e) => setProdForm({ ...prodForm, minimum_packs: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Lead Time (days)")}</label>
                <input required type="number" min={0} placeholder={t("Lead Time (days)")} value={prodForm.lead_time_days} onChange={(e) => setProdForm({ ...prodForm, lead_time_days: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Service Area")}</label>
                <input required placeholder={t("Service Area")} value={prodForm.service_area} onChange={(e) => setProdForm({ ...prodForm, service_area: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <label className="flex items-center gap-2 text-slate-700 px-1 pt-4">
                <input
                  type="checkbox"
                  disabled={draftOnly}
                  checked={!draftOnly && prodForm.active}
                  onChange={(e) => setProdForm({ ...prodForm, active: e.target.checked })}
                />
                {t("Active in Catalogue")}
              </label>
              <button
                type="submit"
                className="col-span-2 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 size={15} />
                {editingProductId ? t("Save Product Changes") : t("Create Product")}
              </button>
            </form>
          )}
          {catalogPanel === 'promo' && (
            <OfferForm key={promoProductId} initial={promoProductId} token={token} products={products} refresh={loadAll}/>
          )}
          <div className="product-list">
            {ready && !visibleProducts.length && <p className="queue-empty">{t("No matching products")}</p>}
            {visibleProducts.map((p) => {
              const isEditing = editingProductId === p.id && catalogPanel === 'product';
              const isPromoTarget = promoProductId === String(p.id) && catalogPanel === 'promo';
              return (
                <div
                  key={p.id}
                  className={`product-row p-3 rounded-xl border flex justify-between items-center gap-3 text-xs transition ${
                    isEditing
                      ? 'border-emerald-600 bg-emerald-50/50'
                      : isPromoTarget
                        ? 'border-amber-500 bg-amber-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="supplier-product">
                        {p.image_path && <img {...asset(p.image_path)} alt="" loading="lazy" />}
                        <strong>{lang === "bn" ? p.name_bn || p.name : p.name}</strong>
                      </span>
                      <span className="text-slate-500 font-mono">({p.sku})</span>
                      {liveOffer(p) && <span className="desk-tag">{t('Live offer')}</span>}
                      {p.available_packs<p.minimum_packs && <span className="waiting-chip">{t(p.available_packs?'Below minimum':'Out of stock')}</span>}
                      {!p.active && <span className="text-red-600 font-medium">{t("[Inactive]")}</span>}
                    </div>
                    <div className="text-slate-500">
                      ৳{p.price_per_pack} • {p.pack_label} {t("• Stock:")} {p.available_packs} {t("packs • Min:")} {p.minimum_packs} • {p.service_area}
                    </div>
                    <form key={p.available_packs} className="flex flex-wrap gap-2 mt-2" onSubmit={e=>{
                      e.preventDefault();
                      void changeStock(p.id, Number(new FormData(e.currentTarget).get('packs')));
                    }}>
                      <input name="packs" type="number" aria-label={t('Available Packs') + ' ' + p.sku} required min={0} defaultValue={p.available_packs} className="w-20 border rounded px-2"/>
                      <button type="submit" className="underline">{t('Update stock')}</button>
                    </form>
                  </div>
                  <div className="flex gap-1.5 flex-wrap">
                    <details className="product-menu"><summary aria-label={t('More')+' · '+p.name}>•••</summary>
                    <button type="button" className="desk-secondary" onClick={()=>{
                      startEditProduct(p);setEditingProductId(null);setProdForm(prev=>({...prev,sku:'',available_packs:'0',active:false}));
                    }}>{t('Duplicate')}</button>
                    {!draftOnly && <button className="desk-secondary" onClick={()=>{startEditProduct(p);setProdForm(prev=>({...prev,active:!p.active}))}}>{t(p.active?'Deactivate':'Activate')}</button>}
                    </details>
                    <button
                      type="button"
                      onClick={() => startEditProduct(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg font-medium"
                    >
                      <Pencil size={12} />
                      {t("Edit")}
                    </button>
                    {!draftOnly && <button
                      type="button"
                      onClick={() => startPromoForProduct(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-medium"
                    >
                      <Tag size={12} />
                      {t("Promo")}
                    </button>}
                  </div>
                </div>
              );
            })}
          </div>

        </div>}



      </div>
    </div>
  );
}
