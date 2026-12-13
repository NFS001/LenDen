import { StockUnitSelect } from './StockAmount';
import { useLocale } from '../locale';
import { useEffect, useState } from 'react';
import { Tag, Pencil, PackagePlus, CheckCircle2 } from 'lucide-react';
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
  unit: 'piece',
  units_per_pack: '12',
  price_per_pack: '240.00',
  available_packs: '50',
  minimum_packs: '2',
  lead_time_days: '2',
  service_area: 'Dhaka',
  active: true,
};

export function SupplierTab({ token, draftOnly = false }: Props) {
  const { lang, t } = useLocale();
  const [products, setProducts] = useState<any[]>([]);
  const [brands, setBrands] = useState<{ id: number; name: string }[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [orderGroup, setOrderGroup] = useState('pending');
  const [selectedOrder, setSelectedOrder] = useState<any>(null);

  // Fulfilment form state per item
  const [expectedDelivery, setExpectedDelivery] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 10)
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
  const [editingOffer, setEditingOffer] = useState<number | null>(null);
  const [promoProductId, setPromoProductId] = useState('');
  const [promoForm, setPromoForm] = useState({
    code: 'PROMO10',
    label: '10% Off Bulk',
    percent_off: '10',
    minimum_packs: '4',
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  });

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    setErr(null);
    try {
      const q = orderGroup ? `?group=${orderGroup}&page_size=50` : '?page_size=50';
      const [prods, ords, brds, pending] = await Promise.all([
        apiRequest<any>('/supplier/products?page_size=50', { token }),
        draftOnly ? Promise.resolve({ items: [] }) : apiRequest<any>(`/supplier/orders${q}`, { token }),
        apiRequest<{ id: number; name: string }[]>('/supplier/brands', { token }).catch(() => []),
        draftOnly || orderGroup === 'pending' ? null : apiRequest<{total:number}>('/supplier/orders?group=pending&page_size=1', { token }),
      ]);
      setProducts(Array.isArray(prods) ? prods : prods.items || []);
      setOrders(ords.items || []);
      setPendingCount(pending?.total ?? ords.total ?? 0);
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

  useEffect(() => {
    if (draftOnly) return;
    apiRequest('/supplier/order-policy', {token}).then(setPolicy).catch(error => setErr(error.message));
  }, [draftOnly, token]);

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

  async function removeOffer(offerId: number) {
    if (!window.confirm(t('Remove this offer?'))) return;
    try {
      await apiRequest('/supplier/products/' + promoProductId + '/promotions/' + offerId, {token,method:'DELETE'});
      setEditingOffer(null);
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
    setEditingOffer(null);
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

  async function createPromo(e: React.FormEvent) {
    e.preventDefault();
    if (!promoProductId) {
      setErr(t("Select Product..."));
      return;
    }
    setErr(null);
    setMsg(null);
    const expiresIso = promoForm.expires_at.includes('T')
      ? promoForm.expires_at
      : `${promoForm.expires_at}T23:59:59Z`;
    try {
      const suffix = editingOffer === null ? '' : '/' + editingOffer;
      const res = await apiRequest<any>(`/supplier/products/${promoProductId}/promotions` + suffix, {
        method: editingOffer === null ? 'POST' : 'PUT',
        token,
        body: JSON.stringify({
          code: promoForm.code,
          label: promoForm.label,
          percent_off: promoForm.percent_off,
          minimum_packs: Number(promoForm.minimum_packs),
          expires_at: expiresIso,
        }),
      });
      setEditingOffer(null);
      setMsg(editingOffer ? t("Saved.") :
        t("Added promotion {} ({}% off, min {} packs) to product #{}.", res.code, res.percent_off, res.minimum_packs, promoProductId)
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
        t("Order #{} fulfilment submitted. If accepted, assign it to a driver under Deliveries.", selectedOrder.id)
      );
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold text-slate-900">{t("Products & fulfilment")}</h2>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {!draftOnly && policy && <details className="bg-white p-4 rounded-xl border text-sm">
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
      <div className={draftOnly ? "" : "grid lg:grid-cols-2 items-start gap-6"}>
        {/* Supplier Orders & Fulfilment */}
        {!draftOnly && <div className="incoming-orders bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap gap-2 items-center">
            <h3 className="font-semibold">{t("Incoming Orders")}</h3>
            {!!pendingCount && <span className="waiting-chip">{t('{} pending',pendingCount)}</span>}
            <select
              value={orderGroup}
              aria-label={t("Incoming Orders")}
              onChange={(e) => {setSelectedOrder(null); setOrderGroup(e.target.value);}}
              className="ml-auto px-2 py-1 border border-slate-300 rounded text-xs"
            >
              <option value="">{t("All")}</option>
              <option value="pending">{t("pending")}</option>
              <option value="processing">{t("processing")}</option>
              <option value="delivered">{t("delivered")}</option>
              <option value="closed">{t("closed")}</option>
            </select>
          </div>

          <div className="space-y-2 max-h-56 overflow-auto">
            {pendingCount !== null && !orders.length && <p className="queue-empty">{t(orderGroup === 'pending' ? 'No pending orders' : 'No orders in this group')}</p>}
            {orders.map((o) => (
              <button key={o.id} type="button" onClick={() => openOrder(o.id)}
                aria-expanded={selectedOrder?.id === o.id}
                className="order-review-row">
                <span>
                  <strong>{t("Order #")}{o.id}</strong> {t("• Retailer #")}{o.retailer_id}
                  <span className="block text-slate-500">{t("Requested: ৳")}{o.requested_total} {t("| Confirmed: ৳")}{o.confirmed_total}</span>
                </span>
                {o.status === 'pending' ? <span className="review-action">{t('Review order')}</span>
                  : <span className="px-2 py-0.5 rounded bg-slate-100 font-medium">{t(o.status)}</span>}
              </button>
            ))}
          </div>

          {selectedOrder && (
            <form onSubmit={submitFulfilment} className="pt-3 border-t border-slate-200 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-sm font-semibold"> {t("Order #")}{selectedOrder.id} ({t(selectedOrder.status)})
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
                      <div className="font-medium"> {t("Line #")}{it.id}: {it.product_name} {t("(Req:")} {it.quantity} {t("packs)")} </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-500">{t("Confirmed Packs")}</label>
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
                          <label className="block text-[11px] text-slate-500">{t("Replacement Product")}</label>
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
                          <label className="block text-[11px] text-slate-500">{t("Repl. Qty")}</label>
                          <input
                            type="number"
                            min={1}
                            placeholder={t("Optional")}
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
                > {t("Submit Fulfilment Decision")} </button>
              )}
            </form>
          )}
        </div>}

        {/* Supplier Products */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <h3 className="font-medium text-slate-800">{t("My Products (")}{products.length})</h3>
          <div className="space-y-2 max-h-64 overflow-auto">
            {products.map((p) => {
              const isEditing = editingProductId === p.id && catalogPanel === 'product';
              const isPromoTarget = promoProductId === String(p.id) && catalogPanel === 'promo';
              return (
                <div
                  key={p.id}
                  className={`p-3 rounded-xl border flex justify-between items-center gap-3 text-xs transition ${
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
                        {p.image_path && <img src={p.image_path} alt="" loading="lazy" />}
                        <strong>{lang === "bn" ? p.name_bn || p.name : p.name}</strong>
                      </span>
                      <span className="text-slate-500 font-mono">({p.sku})</span>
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
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditProduct(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg font-medium"
                    >
                      <Pencil size={12} />
                      {t("Edit")}
                    </button>
                    <button
                      type="button"
                      onClick={() => startPromoForProduct(p)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-medium"
                    >
                      <Tag size={12} />
                      {t("Promo")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 flex gap-2 text-xs">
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
            <button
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
            </button>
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
            <form id="supplier-promo-form" onSubmit={createPromo} className="grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Product")}</label>
                <select
                  required
                  value={promoProductId}
                  onChange={(e) => {setEditingOffer(null);setPromoProductId(e.target.value);}}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t("Select Product...")}</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      #{p.id}: {lang === "bn" ? p.name_bn || p.name : p.name}
                    </option>
                  ))}
                </select>
              </div>
              {products.find(p => String(p.id) === promoProductId)?.offers?.map((offer:any) =>
                <div key={offer.id} className="col-span-2 flex gap-3 items-center">
                  <span>{offer.label} · {offer.percent_off}%</span>
                  <button type="button" className="underline" onClick={()=>{
                    setEditingOffer(offer.id);
                    setPromoForm({code:offer.code,label:offer.label,percent_off:String(offer.percent_off),minimum_packs:String(offer.minimum_packs),expires_at:offer.expires_at});
                  }}>{t('Edit')}</button>
                  <button type="button" className="underline" onClick={()=>removeOffer(offer.id)}>{t('Remove')}</button>
                </div>)}
              {editingOffer !== null && <button type="button" onClick={()=>setEditingOffer(null)}>{t('Cancel Edit')}</button>}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Code")}</label>
                <input required placeholder={t("Code")} value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Label")}</label>
                <input required placeholder={t("Label")} value={promoForm.label} onChange={(e) => setPromoForm({ ...promoForm, label: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("% Off")}</label>
                <input required type="number" min={1} max={90} placeholder={t("% Off")} value={promoForm.percent_off} onChange={(e) => setPromoForm({ ...promoForm, percent_off: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Min Packs")}</label>
                <input required type="number" min={1} placeholder={t("Min Packs")} value={promoForm.minimum_packs} onChange={(e) => setPromoForm({ ...promoForm, minimum_packs: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Expires")}</label>
                <input required type="date" value={promoForm.expires_at.slice(0, 10)} onChange={(e) => setPromoForm({ ...promoForm, expires_at: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              </div>
              <button
                type="submit"
                className="col-span-2 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5"
              >
                <Tag size={15} />
                {editingOffer ? t("Save offer") : t("Add Promotion")}
              </button>
            </form>
          )}
        </div>


      </div>
    </div>
  );
}
