import { allPages } from './workspaceTools';
import { AreaMap } from './AreaMap';
import { useEffect, useState } from 'react';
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

interface Props {
  token: string;
  role: string;
}

export function AnalyticsHeatmapTab({ token, role }: Props) {
  return (
    <div className="module-three space-y-6">
      <h2 className="text-lg font-semibold text-slate-900">
        {role==='supplier'?'Sales heatmap':'Analytics privacy'}
      </h2>
      {role === 'supplier' ? (
        <SupplierDemand token={token} />
      ) : (
        <RetailerPermissions token={token} />
      )}
    </div>
  );
}

function Filters({
  products,brands,
  filters,
  onChange,
  onApply,
  loading,
}: {
  products:{id:number;name:string}[];brands:{id:number;name:string}[];
  filters: DemandFilterOptions;
  onChange: (next: DemandFilterOptions) => void;
  onApply: (nextFilters: DemandFilterOptions) => void;
  loading: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <label className="flex flex-col gap-1">
        <span className="text-slate-600">Start date</span>
        <input
          type="date"
          value={filters.start_date || ''}
          onChange={(e) => onChange({ ...filters, start_date: e.target.value })}
          className="px-2 py-1.5 border border-slate-300 rounded-lg"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-slate-600">End date</span>
        <input
          type="date"
          value={filters.end_date || ''}
          onChange={(e) => onChange({ ...filters, end_date: e.target.value })}
          className="px-2 py-1.5 border border-slate-300 rounded-lg"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-slate-600">Category</span>
        <input
          type="text"
          value={filters.category || ''}
          onChange={(e) => onChange({ ...filters, category: e.target.value })}
          placeholder="e.g. rice"
          className="px-2 py-1.5 border border-slate-300 rounded-lg"
        />
      </label>
      <label className="grid gap-1">Product<select className="border p-2" value={filters.product_id||''} onChange={e=>onChange({...filters,product_id:e.target.value})}>
        <option value="">All products</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="grid gap-1">Brand<select className="border p-2" value={filters.brand_id||''} onChange={e=>onChange({...filters,brand_id:e.target.value})}>
        <option value="">All brands</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <button
        onClick={() => onApply(filters)}
        disabled={loading}
        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg disabled:opacity-50"
      >
        {loading ? 'Loading...' : 'Apply filters'}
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
  const [filters, setFilters] = useState<DemandFilterOptions>({});
  const [applied, setApplied] = useState<DemandFilterOptions>({});
  const [products,setProducts]=useState<{id:number;name:string}[]>([]);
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
  const [err, setErr] = useState<string | null>(null);

  async function loadHeatmap(options: DemandFilterOptions) {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetchDemandHeatmap(token, options);
      setAreas(res.areas);
      setThreshold(res.min_shops_threshold);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function loadShops() {
    try {
      setShops(await fetchPermittedShops(token));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadHeatmap({});
    loadShops();
  }, [token]);

  async function openArea(area: AreaDemandBucket) {
    setErr(null);
    setAreaProducts(null);
    setAreaLoading(true);
    try {
      setAreaProducts(await fetchAreaProductDemand(token, area.area, applied));
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setAreaLoading(false);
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

  const maxUnits = Math.max(
    1,
    ...areas.filter((a) => !a.suppressed).map((a) => a.total_units_sold || 0)
  );

  return (
    <div className="space-y-6">
      {err && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>
      )}

      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-medium text-slate-800">Area demand heatmap</h3>
            <p className="text-xs text-slate-500">
              Units sold by retailers. Areas with fewer than {threshold} shops are
              suppressed.
            </p>
          </div>
          <Filters products={products} brands={brands}
            filters={filters}
            onChange={setFilters}
            onApply={(nextFilters) => {
              setApplied(nextFilters);
              setAreaProducts(null);
              loadHeatmap(nextFilters);
            }}
            loading={loading}
          />
        </div>

        <AreaMap areas={areas}/>
        {areas.length === 0 ? (
          <p className="text-sm text-slate-500">
            {loading ? 'Loading demand...' : 'No sales have been recorded for your products yet.'}
          </p>
        ) : (
          <div className="space-y-2">
            {areas.map((area) => (
              <div
                key={area.area}
                className={`p-3 rounded-lg border text-xs ${
                  area.suppressed
                    ? 'border-slate-200 bg-slate-50'
                    : 'border-emerald-200 bg-white hover:bg-emerald-50/40 cursor-pointer'
                }`}
                onClick={() => {
                  if (!area.suppressed) openArea(area);
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-sm text-slate-900">{area.area}</span>
                  {area.suppressed ? (
                    <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-600 font-medium">
                      Suppressed
                    </span>
                  ) : (
                    <span className="text-slate-600">
                      {area.total_units_sold} units • {area.distinct_shop_count} shops •{' '}
                      {area.movement_count} sales
                    </span>
                  )}
                </div>
                {area.suppressed ? (
                  <p className="text-slate-500 mt-1">{area.suppression_reason}</p>
                ) : (
                  <div className="mt-2 h-2 rounded bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500"
                      style={{
                        width: `${Math.round(
                          ((area.intensity ?? (area.total_units_sold || 0) / maxUnits) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {areaLoading && <p className="text-xs text-slate-500">Loading area products...</p>}
        {areaProducts && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium text-slate-800">
                Products in {areaProducts.area}
              </h4>
              <button
                onClick={() => setAreaProducts(null)}
                className="text-xs px-2 py-1 bg-slate-100 rounded-lg"
              >
                Close
              </button>
            </div>
            {areaProducts.suppressed ? (
              <p className="text-xs text-slate-500">{areaProducts.suppression_reason}</p>
            ) : areaProducts.products.length === 0 ? (
              <p className="text-xs text-slate-500">
                No product has at least two reporting shops in this area.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3">SKU</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Shops</th>
                    <th className="py-2 text-right">Units sold</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {areaProducts.products.map((product) => (
                    <tr key={product.product_id}>
                      <td className="py-2 pr-3 font-medium text-slate-900">{product.product_name}</td>
                      <td className="py-2 pr-3 text-slate-500">{product.sku}</td>
                      <td className="py-2 pr-3 text-slate-500">{product.category}</td>
                      <td className="py-2 pr-3">{product.distinct_shop_count}</td>
                      <td className="py-2 text-right font-semibold">{product.total_units_sold}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium text-slate-800">Shops sharing their sales ({shops.length})</h3>
            <p className="text-xs text-slate-500">
              Only shops that explicitly granted access to your business appear here.
            </p>
          </div>
          <button
            onClick={loadShops}
            className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            Refresh
          </button>
        </div>
        {shops.length === 0 ? (
          <p className="text-sm text-slate-500">No shop has granted analytics access yet.</p>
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
                    {entry.total_units_sold} units
                  </span>
                </div>
                <div className="text-slate-500 mt-1">
                  {entry.area} • {entry.movement_count} sales
                </div>
              </button>
            ))}
          </div>
        )}

        {shop && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium text-slate-800">
                {shop.retailer_name} — {shop.area} ({shop.total_units_sold} units)
              </h4>
              <button
                onClick={() => setShop(null)}
                className="text-xs px-2 py-1 bg-slate-100 rounded-lg"
              >
                Close
              </button>
            </div>
            {shop.products.length === 0 ? (
              <p className="text-xs text-slate-500">No sales of your products in this shop yet.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3">SKU</th>
                    <th className="py-2 pr-3">Sales</th>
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

function RetailerPermissions({ token }: { token: string }) {
  const [permissions, setPermissions] = useState<AnalyticsPermissionView[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    setErr(null);
    try {
      setPermissions(await fetchAnalyticsPermissions(token));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    load();
  }, [token]);

  async function change(supplier: number, granted: boolean) {
    setErr(null);
    setMsg(null);
    setBusy(supplier);
    try {
      await updateAnalyticsPermission(token, supplier, granted);
      setMsg(
        granted
          ? `Supplier #${supplier} can now see your sales analytics.`
          : `Supplier #${supplier} can no longer see your sales analytics.`
      );
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function grant(e: React.FormEvent) {
    e.preventDefault();
    const id = Number(supplierId);
    if (!id) return;
    await change(id, true);
    setSupplierId('');
  }

  return (
    <div className="space-y-6">
      {err && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>
      )}
      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">
          {msg}
        </div>
      )}

      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div>
          <h3 className="font-medium text-slate-800">Sales visibility permissions</h3>
          <p className="text-xs text-slate-500">
            Suppliers cannot see your sales by default. Grant access to one supplier at a time. Your
            area never exposes your shop name in supplier heatmaps.
          </p>
        </div>

        <form onSubmit={grant} className="flex flex-wrap items-end gap-2 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-slate-600">Supplier ID</span>
            <input
              type="number"
              min={1}
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              placeholder="e.g. 4"
              className="px-2 py-1.5 border border-slate-300 rounded-lg"
            />
          </label>
          <button
            type="submit"
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg"
          >
            Grant access
          </button>
        </form>

        {permissions.length === 0 ? (
          <p className="text-sm text-slate-500">No supplier permissions recorded yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Supplier</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Last change</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {permissions.map((permission) => (
                <tr key={permission.supplier_id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-900">{permission.supplier_name}</div>
                    <div className="text-slate-500">Supplier #{permission.supplier_id}</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`px-2 py-0.5 rounded font-medium ${
                        permission.granted
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {permission.granted ? 'Granted' : 'Revoked'}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-500">
                    {new Date(permission.updated_at).toLocaleString()}
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      disabled={busy === permission.supplier_id}
                      onClick={() => change(permission.supplier_id, !permission.granted)}
                      className={`px-3 py-1 rounded text-white disabled:opacity-50 ${
                        permission.granted
                          ? 'bg-red-600 hover:bg-red-700'
                          : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
                    >
                      {permission.granted ? 'Revoke' : 'Grant'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
