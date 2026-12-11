import { useEffect, useState } from 'react';
import { apiRequest } from '../api';
import { StockEntry } from './StockEntry';

interface Props {
  token: string;
}

export function InventoryTab({ token }: Props) {
  const [items, setItems] = useState<any[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [qtyByItem, setQtyByItem] = useState<Record<number, number>>({});
  const [alerts, setAlerts] = useState<any[]>([]);
  const [orderingId, setOrderingId] = useState<number | null>(null);

  const [orders, setOrders] = useState<any[]>([]);
  const [deliveredOrderDetails, setDeliveredOrderDetails] = useState<any[]>([]);
  const [lineId, setLineId] = useState('');
  const [receiptProductId, setReceiptProductId] = useState('');
  const [receiptUnits, setReceiptUnits] = useState('');
  const [orderIdForReceipts, setOrderIdForReceipts] = useState('');
  const [receiptsList, setReceiptsList] = useState<any[] | null>(null);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadInventory() {
    setLoadingItems(true);
    setErr(null);
    try {
      const [inv, ords, alts] = await Promise.all([
        apiRequest<any[]>('/inventory/items', { token }),
        apiRequest<any>('/retailer/orders?page_size=50', { token }).catch(() => ({ items: [] })),
        apiRequest<any[]>('/inventory/reorder-alerts', { token }).catch(() => []),
      ]);
      setItems(Array.isArray(inv) ? inv : []);
      const ordItems = ords.items || [];
      setOrders(ordItems);
      setDeliveredOrderDetails(
        ordItems.filter((o: any) => o.delivery_stage === 'delivered_in_inspection')
      );
      setAlerts(Array.isArray(alts) ? alts : []);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoadingItems(false);
    }
  }

  useEffect(() => {
    loadInventory();
  }, [token]);

  async function recordMovement(itemId: number, kind: 'sales' | 'damage') {
    const qty = qtyByItem[itemId] || 1;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/inventory/items/${itemId}/${kind}`, {
        method: 'POST',
        token,
        body: JSON.stringify({ quantity: qty }),
      });
      setMsg(
        kind === 'sales'
          ? `Recorded sale of ${res.quantity_sold} unit(s) on Item #${itemId}. Remaining: ${res.quantity_remaining}.`
          : `Recorded damage of ${res.quantity_damaged} unit(s) on Item #${itemId}. Remaining: ${res.quantity_remaining}.`
      );
      loadInventory();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function orderSuggested(alert: any, productName: string) {
    if (!alert.suggested_packs || alert.suggested_packs <= 0) return;
    setOrderingId(alert.item_id);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>('/retailer/orders', {
        method: 'POST',
        token,
        body: JSON.stringify({
          request_id: crypto.randomUUID(),
          items: [{ product_id: alert.product_id, quantity: alert.suggested_packs }],
        }),
      });
      const created = Array.isArray(res) ? res : res.orders || [res];
      const orderIds = created.map((o: any) => `#${o.id}`).join(', ');
      setMsg(`Placed order ${orderIds} for ${alert.suggested_packs} pack(s) of ${productName}.`);
      loadInventory();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setOrderingId(null);
    }
  }

  async function submitReceipt(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/retailer/order-lines/${lineId}/receipt`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          product_id: Number(receiptProductId),
          units: Number(receiptUnits),
        }),
      });
      setMsg(`Physical receipt #${res.receipt_id || res.id} recorded (${receiptUnits} units).`);
      loadInventory();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function fetchOrderReceipts(oid?: string) {
    const target = oid || orderIdForReceipts;
    if (!target) return;
    setErr(null);
    try {
      const res = await apiRequest<any>(`/retailer/orders/${target}/receipts`, { token });
      setReceiptsList(Array.isArray(res) ? res : res.items || []);
    } catch (e: any) {
      setReceiptsList(null);
      setErr(e.message);
    }
  }

  const alertByItemId = new Map(alerts.map((a) => [a.item_id, a]));

  return (
    <div className="space-y-6">
      <StockEntry token={token} items={items} refresh={loadInventory} />
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          Feature 2: Store Inventory, Restock Suggestions & Physical Receipts
        </h2>
        <button
          onClick={loadInventory}
          className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
        >
          Refresh Inventory
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {/* Existing Inventory Table */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-medium text-slate-800">My Store Inventory ({items.length})</h3>
          {loadingItems && <span className="text-xs text-slate-500">Loading...</span>}
        </div>

        {items.length === 0 ? (
          <p className="text-sm text-slate-500">
            No inventory items yet. Receive a delivered order line below to add stock to your store.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Item ID</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">SKU / Pack</th>
                  <th className="py-2 pr-3">On Hand</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Record Movement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => {
                  const needsRestock = alertByItemId.has(it.item_id);
                  return (
                    <tr key={it.item_id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono text-slate-600">#{it.item_id}</td>
                      <td className="py-2.5 pr-3 font-medium text-slate-900">
                        {it.name || `Product #${it.product_id}`}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-500">
                        {it.sku || '-'} {it.pack_label ? `(${it.pack_label})` : ''}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            it.quantity === 0
                              ? 'bg-red-100 text-red-700'
                              : needsRestock
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {it.quantity} {it.unit}s
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        {needsRestock ? (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                            Restock Needed
                          </span>
                        ) : (
                          <span className="text-slate-400">Healthy</span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            value={qtyByItem[it.item_id] ?? 1}
                            onChange={(e) =>
                              setQtyByItem({
                                ...qtyByItem,
                                [it.item_id]: Math.max(1, Number(e.target.value)),
                              })
                            }
                            className="w-16 px-2 py-1 border border-slate-300 rounded text-xs"
                          />
                          <button
                            onClick={() => recordMovement(it.item_id, 'sales')}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded"
                          >
                            Sell
                          </button>
                          <button
                            onClick={() => recordMovement(it.item_id, 'damage')}
                            className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded"
                          >
                            Damage
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reorder Suggestions */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium text-slate-800">Restock Suggestions ({alerts.length})</h3>
            <p className="text-xs text-slate-500">
              Automatically checks your stock levels, recent sales, and supplier lead times.
            </p>
          </div>
        </div>

        {alerts.length === 0 ? (
          <p className="text-sm text-slate-500">
            All inventory items have enough stock to cover supplier lead times.
          </p>
        ) : (
          <div className="grid md:grid-cols-2 gap-3">
            {alerts.map((a) => {
              const matched = items.find((it) => it.item_id === a.item_id);
              const productName = matched?.name || `Product #${a.product_id}`;
              return (
                <div
                  key={a.item_id}
                  className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/50 text-xs flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex justify-between items-start gap-2">
                      <span className="font-semibold text-sm text-slate-900">{productName}</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold whitespace-nowrap">
                        Order {a.suggested_packs} packs (৳{a.estimated_cost})
                      </span>
                    </div>
                    <div className="text-slate-600">
                      On hand: <span className="font-medium">{a.stock_units} units</span> • Sold:{' '}
                      <span className="font-medium">{a.sales_units} units</span> in {a.observation_days}d • Lead time:{' '}
                      {a.lead_days}d
                    </div>
                    <div className="text-slate-500">{a.explanation}</div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      disabled={!a.suggested_packs || orderingId === a.item_id}
                      onClick={() => orderSuggested(a, productName)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg disabled:opacity-50"
                    >
                      {orderingId === a.item_id
                        ? 'Placing Order...'
                        : `Order ${a.suggested_packs} Packs Now`}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Physical Receipt */}
      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <h3 className="font-medium text-slate-800">Receive Delivered Order Line into Inventory</h3>
        <div className="grid md:grid-cols-2 gap-6">
          <form onSubmit={submitReceipt} className="space-y-3">
            {deliveredOrderDetails.length > 0 && (
              <div className="space-y-1.5 max-h-32 overflow-auto p-2 bg-slate-50 rounded-lg border border-slate-200">
                <div className="text-[11px] font-semibold text-slate-600">
                  Delivered Orders Ready for Receipt (click to fill):
                </div>
                {deliveredOrderDetails.flatMap((o) =>
                  (o.items || []).map((it: any) => {
                    const pid =
                      it.replacement?.status === 'approved'
                        ? it.replacement.product_id
                        : it.product_id;
                    const pname =
                      it.replacement?.status === 'approved'
                        ? it.replacement.product_name
                        : it.product_name;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setLineId(String(it.id));
                          setReceiptProductId(String(pid));
                        }}
                        className="w-full text-left text-xs px-2 py-1 bg-white hover:bg-emerald-50 rounded border border-slate-200 flex justify-between"
                      >
                        <span>
                          Order #{o.id} • Line #{it.id}: {pname}
                        </span>
                        <span className="text-slate-500">Product #{pid}</span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <input
                required
                type="number"
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                placeholder="Order Line ID"
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
              />
              <input
                required
                type="number"
                value={receiptProductId}
                onChange={(e) => setReceiptProductId(e.target.value)}
                placeholder="Product ID"
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
              />
              <input
                required
                type="number"
                min={0}
                value={receiptUnits}
                onChange={(e) => setReceiptUnits(e.target.value)}
                placeholder="Units"
                className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <button type="submit" className="px-4 py-1.5 bg-emerald-600 text-white text-sm rounded-lg">
              Submit Physical Receipt
            </button>
          </form>

          <div className="space-y-2">
            <div className="flex gap-2">
              <select
                value={orderIdForReceipts}
                onChange={(e) => {
                  setOrderIdForReceipts(e.target.value);
                  if (e.target.value) fetchOrderReceipts(e.target.value);
                }}
                className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
              >
                <option value="">Select an order to view receipts...</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    Order #{o.id} ({o.status})
                  </option>
                ))}
              </select>
              <button
                onClick={() => fetchOrderReceipts()}
                className="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg"
              >
                Load
              </button>
            </div>
            {receiptsList && (
              <div className="space-y-1.5 max-h-40 overflow-auto">
                {receiptsList.length === 0 ? (
                  <p className="text-xs text-slate-500">No receipts recorded for this order yet.</p>
                ) : (
                  receiptsList.map((r: any) => (
                    <div key={r.receipt_id || r.id} className="p-2 bg-slate-50 rounded border border-slate-200 text-xs flex justify-between">
                      <span>
                        Receipt #{r.receipt_id || r.id} • Line #{r.order_item_id || r.line_id} • Product #{r.product_id}
                      </span>
                      <span className="font-semibold">{r.received_units ?? r.units} units</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
