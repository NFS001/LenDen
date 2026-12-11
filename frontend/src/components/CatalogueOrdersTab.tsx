import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api';

interface Props {
  token: string;
  role: string;
}

interface CartItem {
  product_id?: number;
  recommendation_id?: number;
  label: string;
  quantity: number;
}

export function CatalogueOrdersTab({ token, role }: Props) {
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);

  const [recommendations, setRecommendations] = useState<any[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);

  const [orders, setOrders] = useState<any[]>([]);
  const [orderGroup, setOrderGroup] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [deliveryInfo, setDeliveryInfo] = useState<any>(null);
  const [editQty, setEditQty] = useState<Record<number, number>>({});

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadCatalogue(overrides?: { search?: string; category?: string; availableOnly?: boolean }) {
    setErr(null);
    try {
      const s = overrides?.search ?? search;
      const c = overrides?.category ?? category;
      const a = overrides?.availableOnly ?? availableOnly;
      const params = new URLSearchParams();
      if (s.trim()) params.set('search', s.trim());
      if (c) params.set('category', c);
      if (a) params.set('available', 'true');
      params.set('page_size', '50');
      const res = await apiRequest<any>(`/catalogue/products?${params.toString()}`, { token });
      const items = res.items || [];
      setProducts(items);
      if (!s && !c && !a) {
        const cats = Array.from(new Set(items.map((p: any) => p.category).filter(Boolean))) as string[];
        setCategories(cats.sort());
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function loadRetailerData() {
    if (role !== 'retailer') return;
    try {
      const q = orderGroup ? `?group=${orderGroup}&page_size=50` : '?page_size=50';
      const [recs, ords] = await Promise.all([
        apiRequest<any>('/retailer/recommendations', { token }).catch(() => []),
        apiRequest<any>(`/retailer/orders${q}`, { token }),
      ]);
      setRecommendations(Array.isArray(recs) ? recs : recs.items || []);
      setOrders(ords.items || []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadCatalogue();
    loadRetailerData();
  }, [token, role, orderGroup]);

  function addProductToCart(p: any) {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product_id === p.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [
        ...prev,
        {
          product_id: p.id,
          label: `${p.name} (${p.pack_label})`,
          quantity: p.minimum_packs || 1,
        },
      ];
    });
  }

  function addRecToCart(r: any) {
    setCart((prev) => [
      ...prev,
      {
        recommendation_id: r.id,
        label: `Rec #${r.id}: ${r.product_name || 'Product #' + r.product_id}`,
        quantity: r.suggested_packs || 1,
      },
    ]);
  }

  const checkout = useRef({ items: '', id: '' });
  async function placeOrder() {
    if (cart.length === 0) return;
    setErr(null);
    setMsg(null);
    try {
      const items = cart.map((c) =>
        c.recommendation_id
          ? { recommendation_id: c.recommendation_id, quantity: c.quantity }
          : { product_id: c.product_id, quantity: c.quantity }
      );
      const key = JSON.stringify(items);
      if (checkout.current.items !== key) checkout.current = { items: key, id: crypto.randomUUID() };
      const res = await apiRequest<any>('/retailer/orders', {
        method: 'POST',
        token,
        body: JSON.stringify({
          request_id: checkout.current.id,
          items,
        }),
      });
      const created = Array.isArray(res) ? res : res.orders || [res];
      setMsg(`Created ${created.length} order(s): ${created.map((o: any) => '#' + o.id).join(', ')}`);
      checkout.current = { items: '', id: '' };
      setCart([]);
      loadCatalogue();
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function openOrder(id: number) {
    setErr(null);
    setDeliveryInfo(null);
    try {
      const o = await apiRequest<any>(`/retailer/orders/${id}`, { token });
      setSelectedOrder(o);
      const qtyMap: Record<number, number> = {};
      (o.items || []).forEach((it: any) => {
        qtyMap[it.id] = it.quantity;
      });
      setEditQty(qtyMap);
      const d = await apiRequest<any>(`/retailer/orders/${id}/delivery`, { token }).catch(() => null);
      setDeliveryInfo(d);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function saveOrderEdit() {
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const items = Object.entries(editQty).map(([item_id, quantity]) => ({
        item_id: Number(item_id),
        quantity: Number(quantity),
      }));
      const updated = await apiRequest(`/retailer/orders/${selectedOrder.id}`, {
        method: 'PATCH',
        token,
        body: JSON.stringify({ items }),
      });
      setSelectedOrder(updated);
      setMsg(`Order #${selectedOrder.id} updated.`);
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function cancelOrder() {
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const updated = await apiRequest(`/retailer/orders/${selectedOrder.id}/cancel`, {
        method: 'POST',
        token,
      });
      setSelectedOrder(updated);
      setMsg(`Order #${selectedOrder.id} cancelled.`);
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function decideReplacement(replacementId: number, decision: 'approve' | 'reject') {
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const updated = await apiRequest(
        `/retailer/orders/${selectedOrder.id}/replacements/${replacementId}/decision`,
        {
          method: 'POST',
          token,
          body: JSON.stringify({ decision }),
        }
      );
      setSelectedOrder(updated);
      setMsg(`Replacement #${replacementId} ${decision}d.`);
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold text-slate-900">
        Features 3 & 4: Unified Catalogue & Retailer Order Management
      </h2>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {/* Catalogue */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <h3 className="font-medium text-slate-800">Catalogue Products ({products.length})</h3>
          <div className="flex flex-wrap gap-2 items-center">
            <input
              value={search}
              onChange={(e) => {
                const val = e.target.value;
                setSearch(val);
                loadCatalogue({ search: val });
              }}
              placeholder="Search name/SKU..."
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
            />
            <select
              value={category}
              onChange={(e) => {
                const val = e.target.value;
                setCategory(val);
                loadCatalogue({ category: val });
              }}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={availableOnly}
                onChange={(e) => {
                  const val = e.target.checked;
                  setAvailableOnly(val);
                  loadCatalogue({ availableOnly: val });
                }}
              />
              Available only
            </label>
            {(search || category || availableOnly) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategory('');
                  setAvailableOnly(false);
                  loadCatalogue({ search: '', category: '', availableOnly: false });
                }}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-96 overflow-auto">
          {products.map((p) => (
            <div key={p.id} className="p-3 rounded-lg border border-slate-200 flex flex-col justify-between gap-2">
              <div>
                <div className="flex justify-between items-start">
                  <span className="font-medium text-sm text-slate-900">{p.name}</span>
                  <span className="text-xs font-mono text-slate-500">#{p.id}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {p.brand} • {p.supplier} • {p.category}
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  {p.pack_label} ({p.units_per_pack} units) • ৳{p.price_per_pack}/pack
                </div>
                <div className="text-xs text-slate-500">
                  Stock: {p.available_packs} packs • Min: {p.minimum_packs} • Area: {p.service_area}
                </div>
                {p.offers?.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {p.offers.map((o: any) => (
                      <span key={o.code} className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                        {o.label} ({o.percent_off}% off, min {o.minimum_packs})
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {role === 'retailer' && (
                <button
                  onClick={() => addProductToCart(p)}
                  className="w-full py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded"
                >
                  Add to Cart
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {role === 'retailer' && (
        <div className="grid lg:grid-cols-2 gap-6">
          {/* Cart & Recommendations */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">Order Cart ({cart.length})</h3>
            {cart.length === 0 ? (
              <p className="text-sm text-slate-500">Add products from the catalogue or recommendations below.</p>
            ) : (
              <div className="space-y-2">
                {cart.map((c, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 p-2 bg-slate-50 rounded border border-slate-200">
                    <span className="text-xs font-medium flex-1">{c.label}</span>
                    <input
                      type="number"
                      min={1}
                      value={c.quantity}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value));
                        setCart((prev) => prev.map((x, j) => (j === i ? { ...x, quantity: val } : x)));
                      }}
                      className="w-20 px-2 py-1 border border-slate-300 rounded text-xs"
                    />
                    <button
                      onClick={() => setCart((prev) => prev.filter((_, j) => j !== i))}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <button
                  onClick={placeOrder}
                  className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-lg"
                >
                  Place Order(s)
                </button>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100">
              <h4 className="text-xs font-semibold text-slate-700 mb-2">
                Reorder Recommendations ({recommendations.length})
              </h4>
              <div className="space-y-1.5 max-h-40 overflow-auto">
                {recommendations.map((r) => (
                  <div key={r.id} className="flex justify-between items-center text-xs p-2 bg-slate-50 rounded">
                    <span>
                      #{r.id} • Product #{r.product_id} • Suggested: {r.suggested_packs} packs
                    </span>
                    <button
                      onClick={() => addRecToCart(r)}
                      className="px-2 py-1 bg-slate-800 text-white rounded"
                    >
                      Add
                    </button>
                  </div>
                ))}
                {recommendations.length === 0 && <p className="text-xs text-slate-400">No published recommendations.</p>}
              </div>
            </div>
          </div>

          {/* Retailer Orders */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="font-medium text-slate-800">My Orders ({orders.length})</h3>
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
            <div className="space-y-2 max-h-60 overflow-auto">
              {orders.map((o) => (
                <div
                  key={o.id}
                  onClick={() => openOrder(o.id)}
                  className="p-2.5 rounded border border-slate-200 hover:bg-slate-50 cursor-pointer flex justify-between items-center text-xs"
                >
                  <div>
                    <span className="font-semibold">Order #{o.id}</span> • {o.supplier || `Supplier #${o.supplier_id}`}
                    <div className="text-slate-500">
                      Requested: ৳{o.requested_total} | Confirmed: ৳{o.confirmed_total}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-100 font-medium">{o.status}</span>
                </div>
              ))}
            </div>

            {selectedOrder && (
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-semibold">
                    Order #{selectedOrder.id} ({selectedOrder.status})
                  </span>
                  {selectedOrder.status === 'pending' && (
                    <div className="flex gap-2">
                      <button
                        onClick={saveOrderEdit}
                        className="px-2.5 py-1 bg-slate-800 text-white text-xs rounded"
                      >
                        Save Qty Edit
                      </button>
                      <button
                        onClick={cancelOrder}
                        className="px-2.5 py-1 bg-red-600 text-white text-xs rounded"
                      >
                        Cancel Order
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {(selectedOrder.items || []).map((it: any) => (
                    <div key={it.id} className="p-2 bg-slate-50 rounded border border-slate-200 text-xs space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="font-medium">
                          Line #{it.id}: {it.product_name} (Product #{it.product_id}, {it.pack_label})
                        </span>
                        {selectedOrder.status === 'pending' ? (
                          <input
                            type="number"
                            min={1}
                            value={editQty[it.id] ?? it.quantity}
                            onChange={(e) =>
                              setEditQty({ ...editQty, [it.id]: Number(e.target.value) })
                            }
                            className="w-16 px-1.5 py-0.5 border border-slate-300 rounded"
                          />
                        ) : (
                          <span>
                            Req: {it.quantity} | Conf: {it.confirmed_packs}
                          </span>
                        )}
                      </div>
                      {it.replacement && (
                        <div className="p-2 bg-amber-50 border border-amber-200 rounded flex justify-between items-center">
                          <span>
                            Replacement #{it.replacement.id}: {it.replacement.product_name} × {it.replacement.quantity} @ ৳
                            {it.replacement.unit_price} ({it.replacement.status})
                          </span>
                          {it.replacement.status === 'pending' && (
                            <div className="flex gap-1.5">
                              <button
                                onClick={() => decideReplacement(it.replacement.id, 'approve')}
                                className="px-2 py-0.5 bg-emerald-600 text-white rounded"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => decideReplacement(it.replacement.id, 'reject')}
                                className="px-2 py-0.5 bg-red-600 text-white rounded"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {deliveryInfo && (
                  <div className="text-xs bg-slate-50 p-2.5 rounded border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-800">Delivery Tracking (F8)</div>
                    <div className="text-slate-600">
                      Stage: <span className="font-medium">{deliveryInfo.stage || 'not_dispatched'}</span>
                      {deliveryInfo.proof?.driver_reference ? ` • Driver: ${deliveryInfo.proof.driver_reference}` : ''}
                      {deliveryInfo.proof?.delivered_at ? ` • Delivered: ${new Date(deliveryInfo.proof.delivered_at).toLocaleString()}` : ''}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
