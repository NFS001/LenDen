import {useLocale} from '../locale';
import {LaunchOffer,CampaignReport,type CampaignProduct} from './Campaigns';
import {SalesTrends,Presets} from './SalesTrends';
import {range} from './salesDates';
import { allPages } from './workspaceTools';
import { AreaMap } from './AreaMap';
import { useEffectEvent, useEffect, useState, useRef } from 'react';
import type {
  AreaDemandBucket,
  AreaProductsResponse,
  AnalyticsPermissionView,
  DemandFilterOptions,
  PermittedShopDetail,
  PermittedShopSummary,
} from '../api';
import {
  apiRequest,
  fetchAnalyticsPermissions,
  fetchAreaProductDemand,
  fetchDemandHeatmap,
  fetchPermittedShopDetail,
  fetchPermittedShops,
  updateAnalyticsPermission,
} from '../api';

export function AnalyticsHeatmapTab({token,role}:{token:string;role:string}){
  return role==='supplier'?<SupplierDemand token={token}/>:null;
}

function Filters({
  products,brands,
  filters,
  onChange,
  onApply,
  loading,
}: {
  products:{id:number;name:string;category:string;brand_id:number}[];brands:{id:number;name:string}[];
  filters: DemandFilterOptions;
  onChange: (next: DemandFilterOptions) => void;
  onApply: (nextFilters: DemandFilterOptions) => void;
  loading: boolean;
}) {
  const {t}=useLocale();
  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <label className="flex flex-col gap-1">
        <span className="text-slate-600">{t('Start date')}</span>
        <input
          type="date"
          value={filters.start_date || ''}
          onChange={(e) => onChange({ ...filters, start_date: e.target.value })}
          className="px-2 py-1.5 border border-slate-300 rounded-lg"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-slate-600">{t('End date')}</span>
        <input
          type="date"
          value={filters.end_date || ''}
          onChange={(e) => onChange({ ...filters, end_date: e.target.value })}
          className="px-2 py-1.5 border border-slate-300 rounded-lg"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-slate-600">{t('Category')}</span>
        <select aria-label={t('Category')} value={filters.category||''} onChange={e=>onChange({...filters,category:e.target.value})}>
          <option value="">{t('All categories')}</option>
          {[...new Set(products.map(p=>p.category))].sort().map(v=><option key={v}>{v}</option>)}
        </select>
      </label>
      <label className="grid gap-1">{t('Product')}<select aria-label={t('Product')} className="border p-2" value={filters.product_id||''} onChange={e=>onChange({...filters,product_id:e.target.value})}>
        <option value="">{t('All products')}</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="grid gap-1">{t('Brand')}<select aria-label={t('Brand')} className="border p-2" value={filters.brand_id||''} onChange={e=>onChange({...filters,brand_id:e.target.value})}>
        <option value="">{t('All brands')}</option>{brands.filter(b=>products.some(p=>p.brand_id===b.id)).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <button
        onClick={() => onApply(filters)}
        disabled={loading}
        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg disabled:opacity-50"
      >
        {t(loading ? 'Loading...' : 'Apply filters')}
      </button>
      <button
        onClick={() => {
          onChange({});
          onApply({});
        }}
        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
      >
        Clear
      </button>
    </div>
  );
}

function SupplierDemand({ token }: { token: string }) {
  const [err, setErr] = useState<string | null>(null);
  const {t}=useLocale();
  const [advanced,setAdvanced]=useState(false);
  const sheet=useRef<HTMLDialogElement>(null);
  const [filters, setFilters] = useState<DemandFilterOptions>(()=>range(30));
  const [applied, setApplied] = useState<DemandFilterOptions>(()=>range(30));
  const [products,setProducts]=useState<CampaignProduct[]>([]);
  const [brands,setBrands]=useState<{id:number;name:string}[]>([]);
  useEffect(()=>{
    allPages('/supplier/products',token).then(setProducts).catch(e=>setErr(e.message));
    apiRequest('/supplier/brands',{token}).then(setBrands).catch(e=>setErr(e.message));
  },[token]);
  const [areas, setAreas] = useState<AreaDemandBucket[]>([]);
  const [threshold, setThreshold] = useState(2);
  const [loading, setLoading] = useState(false);
  const [areaProducts, setAreaProducts] = useState<AreaProductsResponse | null>(null);
  const [areaLoading, setAreaLoading] = useState(false);
  const [shops, setShops] = useState<PermittedShopSummary[]>([]);
  const [shop, setShop] = useState<PermittedShopDetail | null>(null);

  const [heat,setHeat]=useState(true);
  const [selected,setSelected]=useState('');
  const [search,setSearch]=useState('');
  const request=useRef(0);
  const detail=useRef(0);
  async function loadHeatmap(options: DemandFilterOptions) {
    const key=++request.current;
    detail.current++;
    setLoading(true);
    setAreas([]);setSelected('');setSearch('');setAreaProducts(null);
    setErr(null);
    try {
      const res = await fetchDemandHeatmap(token, options);
      if(key!==request.current)return;
      setAreas(res.areas);
      const first=res.areas.find(a=>!a.suppressed && a.area===selected) || res.areas.find(a=>!a.suppressed);
      if(first)void openArea(first,options);
      setThreshold(res.min_shops_threshold);
    } catch (e: any) {
      if(key===request.current)setErr(e.message);
    } finally {
      if(key===request.current)setLoading(false);
    }
  }

  async function loadShops() {
    setShop(null);
    try {
      setShops(await fetchPermittedShops(token));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const loadDemand = useEffectEvent(() => {
    loadHeatmap(range(30));
    loadShops();
  });
  useEffect(() => {
    const initial = window.setTimeout(loadDemand, 0);
    return () => clearTimeout(initial);
  }, [token]);

  async function openArea(area: AreaDemandBucket, options=applied) {
    const key=++detail.current;
    setSelected(area.area);
    setErr(null);
    setAreaProducts(null);
    setAreaLoading(true);
    try {
      const result=await fetchAreaProductDemand(token,area.area,options);
      if(key===detail.current)setAreaProducts(result);
    } catch (e: any) {
      if(key===detail.current)setErr(e.message);
    } finally {
      if(key===detail.current)setAreaLoading(false);
    }
  }

  async function openShop(retailerId: number) {
    setErr(null);
    try {
      setShop(await fetchPermittedShopDetail(token, retailerId));
    } catch (e: any) {
      setShop(null);
      setErr(e.message);
    }
  }

  const visible=areas.filter(a=>!a.suppressed);
  const units=visible.reduce((n,a)=>n+(a.total_units_sold||0),0);
  const reporting=visible.reduce((n,a)=>n+(a.distinct_shop_count||0),0);
  const [sheetOpen,setSheetOpen]=useState(false);
  const active=visible.find(a=>a.area===selected);
  const matches=areas.filter(a=>a.area.toLowerCase().includes(search.trim().toLowerCase()));
  const fmt=(n:number|null)=>n?.toLocaleString('en-BD')??'—';
  const areaDetails=(
          <aside aria-live="polite">
            <small>{t('Selected neighbourhood')}</small>
            {!active?<p>{t('Select an area to see sales.')}</p>:<>
              <h3>{active.area}</h3>
              <strong>{fmt(active.total_units_sold)} {t('Units sold')}</strong>
              {!!active.previous_units&&active.total_units_sold!=null && <p className="sales-change">{t('{}% vs previous period', ((active.total_units_sold/active.previous_units-1)*100).toFixed(1))}</p>}
              <dl>
                <div><dt>{t('Reporting shops')}</dt><dd>{active.distinct_shop_count}</dd></div>
                <div><dt>{t('Units per shop')}</dt><dd>{((active.total_units_sold||0)/(active.distinct_shop_count||1)).toFixed(1)}</dd></div>
                <div><dt>{t('Sales recorded')}</dt><dd>{fmt(active.movement_count)}</dd></div>
                <div><dt>{t('Share of visible sales')}</dt><dd>{units?((active.total_units_sold||0)*100/units).toFixed(1)+'%':'—'}</dd></div>
              </dl>
              <LaunchOffer area={active.area} initial={applied.product_id} token={token} products={products}
                refresh={async()=>setProducts(await allPages('/supplier/products',token))}/>
              <h4>{t('Products by units sold')}</h4>
              {areaLoading?<p role="status">{t('Loading products…')}</p>:areaProducts?.products.length?
                <ol>{areaProducts.products.map(p=><li key={p.product_id}><span>{p.product_name}</span><b>{fmt(p.total_units_sold)}</b></li>)}</ol>
                :<p>{t('No product with enough reporting shops.')}</p>}
            </>}
          </aside>
  );
  return (
    <div className="area-sales space-y-5">
      <header><h2>{t('Sales heatmap')}</h2><p>{t('Retail sales of your products by neighbourhood · Bangladesh time')}</p></header>
      <Presets onChange={dates=>{const next={...filters,...dates};setFilters(next);setApplied(next);void loadHeatmap(next)}}/>
      <button className="language mobile-filter" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}>{t('Filters')} · {applied.start_date} – {applied.end_date}</button>
      <div className="advanced-filter" data-open={advanced}><Filters products={products} brands={brands} filters={filters} onChange={setFilters}
        onApply={next=>{setAdvanced(false);setApplied(next);void loadHeatmap(next)}} loading={loading}/></div>
      {err && <p role="alert">{err}</p>}
      <div className="sales-overview">
        <div>{t('Units sold')}<b>{visible.length?fmt(units):'—'}</b></div>
        <div>{t('Top area')}<b>{visible[0]?.area||'—'}</b></div>
        <div>{t('Reporting shops')}<b>{visible.length?reporting:'—'}</b></div>
        <div>{t('Visible areas')}<b>{visible.length}</b></div>
      </div>
      {loading?<p role="status">{t('Loading sales…')}</p>:areas.length===0?<p>{t('No recorded sales match these filters.')}</p>:<>
        <div className="demand-frame">
          <AreaMap heat={heat} setHeat={setHeat} areas={areas} selected={selected} onSelect={area=>{
            void openArea(area);
            if(!area.suppressed&&matchMedia('(max-width:850px)').matches){setSheetOpen(true);sheet.current?.showModal()}
          }}/>
          <div className="inline-area">{!sheetOpen&&areaDetails}</div>
          <dialog ref={sheet} className="area-sheet" onClose={()=>setSheetOpen(false)}>
            <form method="dialog"><button className="language">{t('Close')}</button></form>
            {sheetOpen&&areaDetails}
          </dialog>
        </div>
        {active&&<SalesTrends products={products} active={active} areas={visible} filters={applied}/>}
        <section className="sales-ranks">
          <header><h3>{t('Area performance')}</h3><input type="search" aria-label={t('Find area')} placeholder={t('Find area')} value={search} onChange={e=>setSearch(e.target.value)}/></header>
          <p>{t('Only totals with at least {} reporting shops are shown. Unmapped areas appear here.',threshold)}</p>
          {!matches.length&&<p>{t('No matching area.')}</p>}
          {matches.map(a=><button key={a.area} aria-pressed={a.area===selected} disabled={a.suppressed} onClick={()=>openArea(a)}>
            <span>{a.area}</span><span className="area-bar"><i style={{width:(a.intensity||0)*100+'%'}}/></span>
            <b>{a.suppressed?t('Insufficient data'):fmt(a.total_units_sold)+' '+t('units')}</b>
          </button>)}
        </section>
      </>}
      <CampaignReport products={products} token={token}/>
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium text-slate-800">{t('Shops sharing their sales')} ({shops.length})</h3>
            <p className="text-xs text-slate-500">
              {t('Only shops that explicitly granted access to your business appear here.')}
            </p>
          </div>
          <button
            onClick={loadShops}
            className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            {t('Refresh')}
          </button>
        </div>
        {shops.length === 0 ? (
          <p className="text-sm text-slate-500">{t('No shop has granted analytics access yet.')}</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-2">
            {shops.map((entry) => (
              <button
                key={entry.retailer_id}
                onClick={() => openShop(entry.retailer_id)}
                className="text-left p-3 rounded-lg border border-slate-200 hover:border-emerald-300 text-xs"
              >
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900">{entry.retailer_name}</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">
                    {entry.total_units_sold} {t('units')}
                  </span>
                </div>
                <div className="text-slate-500 mt-1">
                  {entry.area} • {entry.movement_count} {t('Sales')}
                </div>
              </button>
            ))}
          </div>
        )}

        {shop && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium text-slate-800">
                {shop.retailer_name} — {shop.area} ({shop.total_units_sold} {t('units')})
              </h4>
              <button
                onClick={() => setShop(null)}
                className="text-xs px-2 py-1 bg-slate-100 rounded-lg"
              >
                {t('Close')}
              </button>
            </div>
            {shop.products.length === 0 ? (
              <p className="text-xs text-slate-500">{t('No sales of your products in this shop yet.')}</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">{t('Product')}</th>
                    <th className="py-2 pr-3">SKU</th>
                    <th className="py-2 pr-3">{t('Sales')}</th>
                    <th className="py-2 text-right">Units sold</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shop.products.map((product) => (
                    <tr key={product.product_id}>
                      <td className="py-2 pr-3 font-medium text-slate-900">{product.product_name}</td>
                      <td className="py-2 pr-3 text-slate-500">{product.sku}</td>
                      <td className="py-2 pr-3">{product.movement_count}</td>
                      <td className="py-2 text-right font-semibold">{product.units_sold}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function RetailerPermissions({token}:{token:string}){
  const {t}=useLocale();
  const [permissions,setPermissions]=useState<AnalyticsPermissionView[]>([]);
  const [suppliers,setSuppliers]=useState<{id:number;name:string}[]>([]);
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    Promise.all([fetchAnalyticsPermissions(token),apiRequest('/catalogue/filters',{token})]).then(([rows,data])=>{
      if(!active)return;
      setPermissions(rows);
      const names=new Map<number,string>();
      for(const entry of data.suppliers)names.set(entry.id,entry.name);
      for(const entry of rows)names.set(entry.supplier_id,entry.supplier_name);
      setSuppliers(Array.from(names,([id,name])=>({id,name})));
    }).catch(e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[token]);
  async function change(id:number,granted:boolean){
    setBusy(true);setError('');
    try{
      const row=await updateAnalyticsPermission(token,id,granted);
      setPermissions(old=>[...old.filter(p=>p.supplier_id!==id),row]);
    }catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  const shown=suppliers.filter(s=>s.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="privacy-list">
    <p>{t('Allow a supplier to see your shop’s sales history for its own products. Turning this off keeps your sales in anonymous area totals.')}</p>
    <input type="search" aria-label={t('Find supplier')} placeholder={t('Find supplier')} value={query} onChange={e=>setQuery(e.target.value)}/>
    {error&&<p role="alert">{error}</p>}
    {!shown.length&&query&&<p>{t('No matching supplier.')}</p>}
    <div>{shown.map(s=>{
      const granted=permissions.some(p=>p.supplier_id===s.id&&p.granted);
      return <button key={s.id} role="switch" aria-checked={granted} disabled={busy} onClick={()=>change(s.id,!granted)}>
        {s.name}<i/>
      </button>
    })}</div>
  </div>
}
