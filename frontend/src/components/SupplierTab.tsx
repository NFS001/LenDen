import { useEffect, useState } from 'react';
import { apiRequest } from '../api';

interface Props {
  token: string;
  draftOnly?: boolean;
}

const EMPTY_PROD = {
  brand_id: '1',
  sku: '',
  name: '',
  category: 'Beverages',
  pack_label: '12 x 250ml',
  units_per_pack: '12',
  price_per_pack: '240.00',
  available_packs: '50',
  minimum_packs: '2',
  lead_time_days: '2',
  service_area: 'Dhaka',
  active: true,
};

export function SupplierTab({ token, draftOnly = false }: Props) {
  const [products, setProducts] = useState<any[]>([]);
  const [brands, setBrands] = useState<{ id: number; name: string }[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [orderGroup, setOrderGroup] = useState('pending');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);

  // Fulfilment form state per item
  const [expectedDelivery, setExpectedDelivery] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );
  const [fulfilLines, setFulfilLines] = useState<
    Record<number, { confirmed_packs: number; rep_product_id: string; rep_qty: string }>
  >({});

  // Create / Edit product form
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [prodForm, setProdForm] = useState(EMPTY_PROD);

  // Promotion form
  const [promoProductId, setPromoProductId] = useState('');
  const [promoForm, setPromoForm] = useState({
    code: 'PROMO10',
    label: '10% Off Bulk',
    percent_off: '10',
    minimum_packs: '4',
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 19) + 'Z',
  });

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    setErr(null);
    try {
      const q = orderGroup ? `?group=${orderGroup}&page_size=50` : '?page_size=50';
      const [prods, ords, brds] = await Promise.all([
        apiRequest<any>('/supplier/products?page_size=50', { token }),
        draftOnly ? Promise.resolve({ items: [] }) : apiRequest<any>(`/supplier/orders${q}`, { token }),
        apiRequest<{ id: number; name: string }[]>('/supplier/brands', { token }).catch(() => []),
      ]);
      setProducts(Array.isArray(prods) ? prods : prods.items || []);
      setOrders(ords.items || []);
      if (Array.isArray(brds) && brds.length > 0) {
        setBrands(brds);
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadAll();
  }, [token, orderGroup]);

  function startEditProduct(p: any) {
    setEditingProductId(p.id);
    setProdForm({
      brand_id: String(p.brand_id),
      sku: p.sku,
      name: p.name,
      category: p.category,
      pack_label: p.pack_label,
      units_per_pack: String(p.units_per_pack),
      price_per_pack: String(p.price_per_pack),
      available_packs: String(p.available_packs),
      minimum_packs: String(p.minimum_packs),
      lead_time_days: String(p.lead_time_days),
      service_area: p.service_area,
      active: p.active ?? true,
    });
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
        const res = await apiRequest<any>(`/supplier/products/${editingProductId}`, {
          method: 'PUT',
          token,
          body: JSON.stringify(payload),
        });
        setMsg(`Updated product #${res.id}: ${res.name}`);
        setEditingProductId(null);
      } else {
        const res = await apiRequest<any>('/supplier/products', {
          method: 'POST',
          token,
          body: JSON.stringify(payload),
        });
        setMsg(`Created product #${res.id}: ${res.name}`);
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

  async function createPromo(e: React.FormEvent) {
    e.preventDefault();
    if (!promoProductId) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/products/${promoProductId}/promotions`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          code: promoForm.code,
          label: promoForm.label,
          percent_off: promoForm.percent_off,
          minimum_packs: Number(promoForm.minimum_packs),
          expires_at: promoForm.expires_at,
        }),
      });
      setMsg(
        `Added promotion ${res.code} (${res.percent_off}% off, min ${res.minimum_packs} packs) to product #${promoProductId}.`
      );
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
      const map: Record<number, { confirmed_packs: number; rep_product_id: string; rep_qty: string }> = {};
      (o.items || []).forEach((it: any) => {
        map[it.id] = { confirmed_packs: it.quantity, rep_product_id: '', rep_qty: '' };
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
      setMsg(
        `Order #${selectedOrder.id} fulfilment submitted. If accepted, assign it to a driver under F7–F8 Delivery & Driver.`
      );
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold text-slate-900">
        Features 5 &amp; 6: Supplier Catalogue, Promotions &amp; Order Fulfilment
      </h2>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Supplier Products */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <h3 className="font-medium text-slate-800">My Products ({products.length})</h3>
          <div className="space-y-2 max-h-60 overflow-auto">
            {products.map((p) => (
              <div key={p.id} className="p-2.5 rounded border border-slate-200 flex justify-between items-center text-xs">
                <div>
                  <span className="font-semibold">#{p.id} {p.name}</span> ({p.sku})
                  {!p.active && <span className="ml-1.5 text-red-600 font-medium">[Inactive]</span>}
                  <div className="text-slate-500">
                    ৳{p.price_per_pack} • {p.pack_label} • Stock: {p.available_packs} packs • Min: {p.minimum_packs} • {p.service_area}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => startEditProduct(p)}
                    className="px-2 py-1 bg-slate-800 text-white rounded"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => setPromoProductId(String(p.id))}
                    className="px-2 py-1 bg-amber-600 text-white rounded"
                  >
                    Promo
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={saveProduct} className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
            <div className="col-span-2 flex justify-between items-center">
              <span className="font-semibold text-slate-700">
                {editingProductId ? `Edit Product #${editingProductId} (F5)` : 'Create New Product (F5)'}
              </span>
              {editingProductId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingProductId(null);
                    setProdForm(EMPTY_PROD);
                  }}
                  className="text-slate-500 hover:underline"
                >
                  Cancel Edit
                </button>
              )}
            </div>
            <select
              required
              value={prodForm.brand_id}
              onChange={(e) => setProdForm({ ...prodForm, brand_id: e.target.value })}
              className="px-2 py-1.5 border rounded"
            >
              {brands.length > 0 ? (
                brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    Brand #{b.id}: {b.name}
                  </option>
                ))
              ) : (
                <option value="1">Brand #1</option>
              )}
            </select>
            <input required placeholder="SKU" value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Product Name" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Category" value={prodForm.category} onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Pack Label" value={prodForm.pack_label} onChange={(e) => setProdForm({ ...prodForm, pack_label: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required type="number" min={1} placeholder="Units/Pack" value={prodForm.units_per_pack} onChange={(e) => setProdForm({ ...prodForm, units_per_pack: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Price/Pack" value={prodForm.price_per_pack} onChange={(e) => setProdForm({ ...prodForm, price_per_pack: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required type="number" min={0} placeholder="Available Packs" value={prodForm.available_packs} onChange={(e) => setProdForm({ ...prodForm, available_packs: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required type="number" min={1} placeholder="Min Packs" value={prodForm.minimum_packs} onChange={(e) => setProdForm({ ...prodForm, minimum_packs: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required type="number" min={0} placeholder="Lead Time (days)" value={prodForm.lead_time_days} onChange={(e) => setProdForm({ ...prodForm, lead_time_days: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Service Area" value={prodForm.service_area} onChange={(e) => setProdForm({ ...prodForm, service_area: e.target.value })} className="px-2 py-1.5 border rounded" />
            <label className="flex items-center gap-1.5 text-slate-600 px-1">
              <input
                type="checkbox"
                disabled={draftOnly} checked={!draftOnly && prodForm.active}
                onChange={(e) => setProdForm({ ...prodForm, active: e.target.checked })}
              />
              Active in Catalogue
            </label>
            <button type="submit" className="col-span-2 py-1.5 bg-emerald-600 text-white rounded font-medium">
              {editingProductId ? 'Save Product Changes' : 'Create Product'}
            </button>
          </form>

          <form onSubmit={createPromo} className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
            <div className="col-span-2 font-semibold text-slate-700">Add Promotion (F5)</div>
            <select
              required
              value={promoProductId}
              onChange={(e) => setPromoProductId(e.target.value)}
              className="px-2 py-1.5 border rounded"
            >
              <option value="">Select Product...</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  #{p.id}: {p.name}
                </option>
              ))}
            </select>
            <input required placeholder="Code" value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Label" value={promoForm.label} onChange={(e) => setPromoForm({ ...promoForm, label: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="% Off" value={promoForm.percent_off} onChange={(e) => setPromoForm({ ...promoForm, percent_off: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required type="number" min={1} placeholder="Min Packs" value={promoForm.minimum_packs} onChange={(e) => setPromoForm({ ...promoForm, minimum_packs: e.target.value })} className="px-2 py-1.5 border rounded" />
            <input required placeholder="Expires At ISO" value={promoForm.expires_at} onChange={(e) => setPromoForm({ ...promoForm, expires_at: e.target.value })} className="px-2 py-1.5 border rounded" />
            <button type="submit" className="col-span-2 py-1.5 bg-amber-600 text-white rounded font-medium">
              Add Promotion
            </button>
          </form>
        </div>

        {/* Supplier Orders & Fulfilment */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-medium text-slate-800">Incoming Orders ({orders.length})</h3>
            <select
              value={orderGroup}
              onChange={(e) => setOrderGroup(e.target.value)}
              className="px-2 py-1 border border-slate-300 rounded text-xs"
            >
              <option value="">All</option>
              <option value="pending">pending</option>
              <option value="processing">processing</option>
              <option value="delivered">delivered</option>
              <option value="closed">closed</option>
            </select>
          </div>

          <div className="space-y-2 max-h-56 overflow-auto">
            {orders.map((o) => (
              <div
                key={o.id}
                onClick={() => openOrder(o.id)}
                className={`p-2.5 rounded border cursor-pointer flex justify-between items-center text-xs ${
                  selectedOrder?.id === o.id
                    ? 'border-emerald-500 bg-emerald-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div>
                  <span className="font-semibold">Order #{o.id}</span> • Retailer #{o.retailer_id}
                  <div className="text-slate-500">
                    Requested: ৳{o.requested_total} | Confirmed: ৳{o.confirmed_total}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-slate-100 font-medium">{o.status}</span>
              </div>
            ))}
          </div>

          {selectedOrder && (
            <form onSubmit={submitFulfilment} className="pt-3 border-t border-slate-200 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-sm font-semibold">
                  Order #{selectedOrder.id} ({selectedOrder.status})
                </span>
                <input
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
                      <div className="font-medium">
                        Line #{it.id}: {it.product_name} (Req: {it.quantity} packs)
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-500">Confirmed Packs</label>
                          <input
                            type="number"
                            min={0}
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
                          <label className="block text-[11px] text-slate-500">Replacement Product</label>
                          <select
                            value={fl.rep_product_id}
                            onChange={(e) =>
                              setFulfilLines({
                                ...fulfilLines,
                                [it.id]: { ...fl, rep_product_id: e.target.value },
                              })
                            }
                            className="w-full px-2 py-1 border rounded"
                          >
                            <option value="">None</option>
                            {products
                              .filter((p) => p.id !== it.product_id && p.active)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  #{p.id}: {p.name} ({p.available_packs}p)
                                </option>
                              ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500">Repl. Qty</label>
                          <input
                            type="number"
                            min={1}
                            placeholder="Optional"
                            value={fl.rep_qty}
                            onChange={(e) =>
                              setFulfilLines({
                                ...fulfilLines,
                                [it.id]: { ...fl, rep_qty: e.target.value },
                              })
                            }
                            className="w-full px-2 py-1 border rounded"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedOrder.status === 'pending' && (
                <button
                  type="submit"
                  className="w-full py-2 bg-emerald-600 text-white text-sm font-medium rounded-lg"
                >
                  Submit Fulfilment Decision (F6)
                </button>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
