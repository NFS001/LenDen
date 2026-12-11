import { useEffect, useState } from 'react';
import { apiRequest } from '../api';

interface Props {
  token: string;
  role: string;
  onUseDriverToken?: (driverToken: string) => void;
}

interface StopConfig {
  selected: boolean;
  latitude: string;
  longitude: string;
  priority: boolean;
}

const DUMMY_TRACKING = {
  order_id: 999,
  stage: 'on_route',
  proof: {
    driver_reference: 'DRV-DHAKA-DEMO-01',
    recipient: 'Pending handover upon arrival',
    delivered_at: null,
    quantities: [{ line_id: 1, product_id: 9, units: 20 }],
  },
};

export function DeliveryRoutingTab({ token, role, onUseDriverToken }: Props) {
  // Supplier delivery planning (F7)
  const [plans, setPlans] = useState<any[]>([]);
  const [eligibleOrders, setEligibleOrders] = useState<any[]>([]);
  const [stopConfigs, setStopConfigs] = useState<Record<number, StopConfig>>({});
  const [selectedPlan, setSelectedPlan] = useState<any>(null);
  const [issuedOtp, setIssuedOtp] = useState<{
    plan_id: number;
    driver_reference: string;
    otp: string;
    expires_at: string;
  } | null>(null);
  const [newDriverRef, setNewDriverRef] = useState('');

  const [driverRef, setDriverRef] = useState('DRV-DHAKA-01');
  const [deliveryDate, setDeliveryDate] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );
  const [area, setArea] = useState('Dhaka');
  const [capacityPacks, setCapacityPacks] = useState('100');
  const [startLat, setStartLat] = useState('');
  const [startLng, setStartLng] = useState('');

  // Driver state (F8)
  const [driverData, setDriverData] = useState<any>(null);
  const [proofOrderId, setProofOrderId] = useState<number | null>(null);
  const [recipient, setRecipient] = useState('');
  const [deliveredUnits, setDeliveredUnits] = useState<Record<string, number>>({});

  // Order delivery tracking & discrepancy report (F8)
  const [orders, setOrders] = useState<any[]>([]);
  const [trackOrderId, setTrackOrderId] = useState('');
  const [trackData, setTrackData] = useState<any>(null);
  const [isDummyTrack, setIsDummyTrack] = useState(false);
  const [issueText, setIssueText] = useState('');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadSupplierData() {
    if (role !== 'supplier') return;
    setErr(null);
    try {
      const [planRes, eligibleRes, ordsRes] = await Promise.all([
        apiRequest<any>('/supplier/delivery-plans?page_size=50', { token }),
        apiRequest<any[]>('/supplier/delivery-plans/eligible-orders', { token }),
        apiRequest<any>('/supplier/orders?page_size=50', { token }).catch(() => ({ items: [] })),
      ]);
      const planList = Array.isArray(planRes) ? planRes : planRes.items || [];
      setPlans(planList);
      const elig = Array.isArray(eligibleRes) ? eligibleRes : [];
      setEligibleOrders(elig);
      setStopConfigs((prev) => {
        const next: Record<number, StopConfig> = {};
        elig.forEach((o: any) => {
          next[o.order_id] = {
            selected: prev[o.order_id]?.selected ?? false,
            latitude: String(o.latitude ?? ''),
            longitude: String(o.longitude ?? ''),
            priority: prev[o.order_id]?.priority ?? false,
          };
        });
        return next;
      });
      setOrders(ordsRes.items || []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function loadRetailerOrders() {
    if (role !== 'retailer') return;
    try {
      const ords = await apiRequest<any>('/retailer/orders?page_size=50', { token });
      setOrders(ords.items || []);
    } catch {}
  }

  async function loadDriverDeliveries() {
    if (role !== 'driver') return;
    setErr(null);
    try {
      const res = await apiRequest<any>('/driver/deliveries', { token });
      setDriverData(res);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    if (role === 'supplier') loadSupplierData();
    if (role === 'retailer') loadRetailerOrders();
    if (role === 'driver') loadDriverDeliveries();
  }, [role, token]);

  function selectGroup(groupArea: string, groupDate: string, groupOrders: any[]) {
    setArea(groupArea);
    setDeliveryDate(groupDate);
    setStopConfigs((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        next[Number(k)] = { ...next[Number(k)], selected: false };
      });
      groupOrders.forEach((o) => {
        if (next[o.order_id]) {
          next[o.order_id] = { ...next[o.order_id], selected: true };
        }
      });
      return next;
    });
  }

  async function createPlan(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const chosen = eligibleOrders.filter((o) => stopConfigs[o.order_id]?.selected);
    if (chosen.length === 0) {
      setErr('Select at least one accepted order below to assign to this delivery plan.');
      return;
    }
    try {
      const stops = chosen.map((o) => {
        const cfg = stopConfigs[o.order_id];
        return {
          order_id: o.order_id,

          priority: cfg.priority,
        };
      });
      const res = await apiRequest<any>('/supplier/delivery-plans', {
        method: 'POST',
        token,
        body: JSON.stringify({
          driver_reference: driverRef,
          delivery_date: deliveryDate,
          area,
          capacity_packs: Number(capacityPacks),
          start_lat: Number(startLat),
          start_lng: Number(startLng),
          stops,
        }),
      });
      setSelectedPlan(res);
      setNewDriverRef(res.driver_reference || '');
      setIssuedOtp(null);
      setMsg(`Created & optimized Delivery Plan #${res.id} with ${res.stops?.length || 0} stop(s).`);
      loadSupplierData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function openPlan(id: number) {
    setErr(null);
    setIssuedOtp(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${id}`, { token });
      setSelectedPlan(res);
      setNewDriverRef(res.driver_reference || '');
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function optimizePlan() {
    if (!selectedPlan) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${selectedPlan.id}/optimize`, {
        method: 'POST',
        token,
      });
      setSelectedPlan(res);
      setMsg(`Plan #${selectedPlan.id} re-optimized by priority and shortest route.`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function moveStop(index: number, direction: -1 | 1) {
    if (!selectedPlan?.stops) return;
    const target = index + direction;
    if (target < 0 || target >= selectedPlan.stops.length) return;
    const reordered = [...selectedPlan.stops];
    const [item] = reordered.splice(index, 1);
    reordered.splice(target, 0, item);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${selectedPlan.id}/sequence`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ order_ids: reordered.map((s: any) => s.order_id) }),
      });
      setSelectedPlan(res);
      setMsg(`Updated stop order for Plan #${selectedPlan.id}.`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function updateDriver() {
    if (!selectedPlan) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${selectedPlan.id}/driver`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ driver_reference: newDriverRef }),
      });
      setSelectedPlan(res);
      setIssuedOtp(null);
      setMsg(`Driver updated to ${newDriverRef}. Issue a new Driver ID/OTP for this driver.`);
      loadSupplierData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function generateDriverOtp() {
    if (!selectedPlan) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${selectedPlan.id}/driver-otp`, {
        method: 'POST',
        token,
      });
      setIssuedOtp(res);
      setMsg(`Issued Driver Login ID #${res.plan_id} with OTP ${res.otp}.`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function switchIntoDriverPortal() {
    if (!issuedOtp || !onUseDriverToken) return;
    setErr(null);
    try {
      const loginRes = await apiRequest<{ access_token: string }>('/driver/login', {
        method: 'POST',
        body: JSON.stringify({ plan_id: issuedOtp.plan_id, otp: issuedOtp.otp }),
      });
      onUseDriverToken(loginRes.access_token);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function updateDriverStatus(orderId: number, stage: 'on_route' | 'arrived') {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/driver/orders/${orderId}/delivery/status`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ stage }),
      });
      setMsg(`Order #${orderId} updated to ${stage.replace('_', ' ')}.`);
      loadDriverDeliveries();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  function openProofForm(stop: any) {
    setProofOrderId(stop.order_id);
    setRecipient(stop.retailer_name || '');
    const initial: Record<string, number> = {};
    (stop.allocated_items || []).forEach((it: any) => {
      initial[`${it.line_id}:${it.product_id}`] = it.allocated_units;
    });
    setDeliveredUnits(initial);
  }

  async function submitProof(e: React.FormEvent, stop: any) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const quantities = (stop.allocated_items || []).map((it: any) => ({
        line_id: it.line_id,
        product_id: it.product_id,
        units: Number(deliveredUnits[`${it.line_id}:${it.product_id}`] ?? 0),
      }));
      await apiRequest(`/driver/orders/${stop.order_id}/delivery/proof`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ recipient, quantities }),
      });
      setProofOrderId(null);
      setMsg(`Delivery completed and proof recorded for Order #${stop.order_id}.`);
      loadDriverDeliveries();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function trackOrderDelivery(oid?: string) {
    const target = oid || trackOrderId;
    if (!target) return;
    setErr(null);
    setIsDummyTrack(false);
    try {
      const path =
        role === 'supplier'
          ? `/supplier/orders/${target}/delivery`
          : `/retailer/orders/${target}/delivery`;
      const res = await apiRequest(path, { token });
      setTrackData(res);
    } catch (e: any) {
      setTrackData(null);
      setErr(e.message);
    }
  }

  async function reportMissingOrIncorrect(e: React.FormEvent) {
    e.preventDefault();
    if (!trackData || isDummyTrack || !issueText.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/orders/${trackData.order_id}/complaints`, {
        method: 'POST',
        token,
        body: JSON.stringify({ description: issueText.trim() }),
      });
      setIssueText('');
      setMsg(`Reported delivery discrepancy (Complaint #${res.complaint_id || res.id}). View under F9–F10 Complaints & Returns.`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  // Group eligible orders by (area, expected_delivery)
  const groupedEligible = eligibleOrders.reduce<Record<string, { area: string; date: string; orders: any[] }>>(
    (acc, o) => {
      const key = `${o.area}__${o.expected_delivery}`;
      if (!acc[key]) {
        acc[key] = { area: o.area, date: o.expected_delivery, orders: [] };
      }
      acc[key].orders.push(o);
      return acc;
    },
    {}
  );

  const selectedPacksTotal = eligibleOrders
    .filter((o) => stopConfigs[o.order_id]?.selected)
    .reduce((sum, o) => sum + (o.packs || 0), 0);

  const stageSteps = ['not_dispatched', 'on_route', 'arrived', 'delivered_in_inspection'];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          Features 7 &amp; 8: Delivery Route Planning, Driver Dispatch &amp; Tracking
        </h2>
        <button
          onClick={
            role === 'supplier'
              ? loadSupplierData
              : role === 'driver'
                ? loadDriverDeliveries
                : loadRetailerOrders
          }
          className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
        >
          Refresh
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {role === 'supplier' && (
        <div className="grid lg:grid-cols-2 gap-6">
          {/* Left: Step 1 -> Step 2 (Assign Accepted Orders to Route Plan) */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div>
              <h3 className="font-medium text-slate-800">1. Assign Accepted Orders to Driver Route</h3>
              <p className="text-xs text-slate-500">
                Accept orders in F5–F6 Supplier Ops first, then group orders by area &amp; date below.
              </p>
            </div>

            {eligibleOrders.length === 0 ? (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                No unscheduled accepted orders awaiting dispatch. Fulfil a pending order in{' '}
                <strong>F5–F6 Supplier Ops</strong> to assign it here.
              </div>
            ) : (
              <div className="space-y-3 max-h-64 overflow-auto">
                {Object.values(groupedEligible).map((grp) => (
                  <div key={`${grp.area}-${grp.date}`} className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-slate-800">
                        {grp.area} • {grp.date} ({grp.orders.length} order{grp.orders.length > 1 ? 's' : ''})
                      </span>
                      <button
                        type="button"
                        onClick={() => selectGroup(grp.area, grp.date, grp.orders)}
                        className="px-2 py-1 bg-slate-800 text-white rounded text-[11px]"
                      >
                        Select Group
                      </button>
                    </div>
                    {grp.orders.map((o) => {
                      const cfg = stopConfigs[o.order_id];
                      if (!cfg) return null;
                      return (
                        <div key={o.order_id} className="p-2 bg-white rounded border border-slate-200 text-xs space-y-1.5">
                          <label className="flex items-center justify-between gap-2 cursor-pointer">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={cfg.selected}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  if (checked) {
                                    setArea(o.area);
                                    setDeliveryDate(o.expected_delivery);
                                  }
                                  setStopConfigs({
                                    ...stopConfigs,
                                    [o.order_id]: { ...cfg, selected: checked },
                                  });
                                }}
                              />
                              <span className="font-medium">
                                Order #{o.order_id} — {o.retailer_name}
                              </span>
                            </span>
                            <span className="text-slate-500">{o.packs} packs</span>
                          </label>
                          {cfg.selected && (
                            <div className="grid grid-cols-3 gap-1.5 pl-5">
                              <input
                                placeholder="Lat"
                                readOnly value={cfg.latitude}

                                className="px-2 py-1 border rounded text-[11px]"
                              />
                              <input
                                placeholder="Lng"
                                readOnly value={cfg.longitude}

                                className="px-2 py-1 border rounded text-[11px]"
                              />
                              <label className="flex items-center gap-1 text-[11px] text-slate-600">
                                <input
                                  type="checkbox"
                                  checked={cfg.priority}
                                  onChange={(e) =>
                                    setStopConfigs({
                                      ...stopConfigs,
                                      [o.order_id]: { ...cfg, priority: e.target.checked },
                                    })
                                  }
                                />
                                Priority
                              </label>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={createPlan} className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Driver Name / Ref</label>
                <input required value={driverRef} onChange={(e) => setDriverRef(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Vehicle Capacity (packs)</label>
                <input required type="number" min={1} value={capacityPacks} onChange={(e) => setCapacityPacks(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Delivery Area</label>
                <input required value={area} onChange={(e) => setArea(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Delivery Date</label>
                <input required type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Depot Start Lat</label>
                <input required value={startLat} onChange={(e) => setStartLat(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">Depot Start Lng</label>
                <input required value={startLng} onChange={(e) => setStartLng(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <button
                type="submit"
                className="col-span-2 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium"
              >
                Create &amp; Optimize Route Plan ({selectedPacksTotal} packs selected)
              </button>
            </form>
          </div>

          {/* Right: Existing Plans, Route Adjustment & Driver ID/OTP */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">2. Delivery Plans &amp; Driver ID/OTP ({plans.length})</h3>
            <div className="space-y-2 max-h-44 overflow-auto">
              {plans.map((p) => (
                <div
                  key={p.id}
                  onClick={() => openPlan(p.id)}
                  className={`p-2.5 rounded border cursor-pointer flex justify-between text-xs ${
                    selectedPlan?.id === p.id
                      ? 'border-emerald-500 bg-emerald-50/50'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>
                    <span className="font-semibold">Plan #{p.id}</span> • {p.area} • {p.delivery_date} ({p.stops?.length || 0} stops)
                  </span>
                  <span className="text-slate-600">Driver: {p.driver_reference}</span>
                </div>
              ))}
              {plans.length === 0 && <p className="text-xs text-slate-400">No delivery plans created yet.</p>}
            </div>

            {selectedPlan ? (
              <div className="pt-3 border-t border-slate-200 space-y-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  <button onClick={optimizePlan} className="px-3 py-1.5 bg-slate-800 text-white rounded-lg">
                    Auto-Optimize Route
                  </button>
                  <button onClick={generateDriverOtp} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium">
                    Issue Driver ID &amp; OTP
                  </button>
                </div>

                {issuedOtp && (
                  <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg space-y-2">
                    <div className="font-semibold text-amber-900">
                      Driver Login Credentials (Valid 24h)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-white p-2 rounded border border-amber-200">
                        <div className="text-[11px] text-slate-500">Delivery Plan ID</div>
                        <div className="text-sm font-bold font-mono text-slate-900">{issuedOtp.plan_id}</div>
                      </div>
                      <div className="bg-white p-2 rounded border border-amber-200">
                        <div className="text-[11px] text-slate-500">One-Time Code (OTP)</div>
                        <div className="text-sm font-bold font-mono text-emerald-700">{issuedOtp.otp}</div>
                      </div>
                    </div>
                    {onUseDriverToken && (
                      <button
                        type="button"
                        onClick={switchIntoDriverPortal}
                        className="w-full py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded font-medium"
                      >
                        Login as Driver with ID #{issuedOtp.plan_id} &amp; OTP
                      </button>
                    )}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    value={newDriverRef}
                    onChange={(e) => setNewDriverRef(e.target.value)}
                    placeholder="Driver Reference"
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button onClick={updateDriver} className="px-3 py-1.5 bg-slate-700 text-white rounded">
                    Reassign Driver
                  </button>
                </div>

                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                  <div className="flex justify-between font-semibold text-slate-800">
                    <span>Plan #{selectedPlan.id} · {selectedPlan.routing_method === 'road_times' ? 'Road travel times' : selectedPlan.routing_method === 'manual' ? 'Dispatcher sequence' : 'Estimated route'}</span>
                    <span>Capacity: {selectedPlan.capacity_packs} packs</span>
                  </div>
                  <div className="space-y-1.5">
                    {(selectedPlan.stops || []).map((s: any, idx: number) => (
                      <div key={s.order_id} className="flex justify-between items-center p-2 bg-white rounded border border-slate-200">
                        <div>
                          <span className="font-semibold">#{s.sequence}: Order #{s.order_id}</span>
                          <span className="text-slate-500 ml-2">
                            {s.packs} packs {s.priority ? '• Priority' : ''} • ({s.latitude}, {s.longitude})
                          </span>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveStop(idx, -1)}
                            className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 rounded disabled:opacity-40"
                          >
                            Up
                          </button>
                          <button
                            type="button"
                            disabled={idx === selectedPlan.stops.length - 1}
                            onClick={() => moveStop(idx, 1)}
                            className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 rounded disabled:opacity-40"
                          >
                            Down
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">Select a delivery plan above to adjust sequence or issue Driver ID/OTP.</p>
            )}
          </div>
        </div>
      )}

      {role === 'driver' && (
        <div className="space-y-4">
          {driverData ? (
            <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    Plan #{driverData.plan_id} · {driverData.area} · {driverData.routing_method === 'road_times' ? 'Road travel times' : driverData.routing_method === 'manual' ? 'Dispatcher sequence' : 'Estimated route'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Driver: {driverData.driver_reference} • Date: {driverData.delivery_date} • {driverData.stops?.length || 0} Stop(s)
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {(driverData.stops || []).map((s: any) => (
                  <div key={s.order_id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
                    <div className="flex flex-wrap justify-between items-start gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900">
                          Stop #{s.sequence}: Order #{s.order_id} — {s.retailer_name}
                        </div>
                        <div className="text-slate-600">
                          {s.retailer_address || 'Address not listed'} • Phone: {s.retailer_phone || '-'} • {s.packs} packs
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                        {s.delivery_stage.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <a href={`https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}&travelmode=driving`} target="_blank" rel="noreferrer">Navigate to shop entrance</a>
                      {s.delivery_stage === 'not_dispatched' && (
                        <button
                          onClick={() => updateDriverStatus(s.order_id, 'on_route')}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-medium"
                        >
                          Mark On Route
                        </button>
                      )}
                      {s.delivery_stage === 'on_route' && (
                        <button
                          onClick={() => updateDriverStatus(s.order_id, 'arrived')}
                          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-medium"
                        >
                          Mark Arrived
                        </button>
                      )}
                      {s.delivery_stage === 'arrived' && proofOrderId !== s.order_id && (
                        <button
                          onClick={() => openProofForm(s)}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium"
                        >
                          Record Proof &amp; Complete Delivery
                        </button>
                      )}
                    </div>

                    {proofOrderId === s.order_id && (
                      <form onSubmit={(e) => submitProof(e, s)} className="p-3 bg-white rounded-lg border border-emerald-200 space-y-3">
                        <div className="font-semibold text-slate-800">Proof of Delivery — Order #{s.order_id}</div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Recipient Name</label>
                          <input
                            required
                            value={recipient}
                            onChange={(e) => setRecipient(e.target.value)}
                            placeholder="Person who received the delivery"
                            className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <div className="text-[11px] text-slate-500 font-medium">Delivered Quantities (units):</div>
                          {(s.allocated_items || []).map((it: any) => {
                            const key = `${it.line_id}:${it.product_id}`;
                            return (
                              <div key={key} className="flex items-center justify-between gap-2 p-2 bg-slate-50 rounded border border-slate-200">
                                <span>
                                  {it.product_name} ({it.pack_label}) — Max {it.allocated_units} units
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={it.allocated_units}
                                  required
                                  value={deliveredUnits[key] ?? it.allocated_units}
                                  onChange={(e) =>
                                    setDeliveredUnits({ ...deliveredUnits, [key]: Number(e.target.value) })
                                  }
                                  className="w-24 px-2 py-1 border border-slate-300 rounded text-xs"
                                />
                              </div>
                            );
                          })}
                        </div>
                        <div className="flex gap-2">
                          <button type="submit" className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg font-medium">
                            Complete &amp; Save Proof
                          </button>
                          <button
                            type="button"
                            onClick={() => setProofOrderId(null)}
                            className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-lg"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    {s.proof && (
                      <div className="p-2.5 bg-white rounded border border-slate-200 space-y-1">
                        <div className="font-semibold text-emerald-800">Completed — Proof Recorded</div>
                        <div className="text-slate-600">
                          Recipient: {s.proof.recipient} • Time: {new Date(s.proof.delivered_at).toLocaleString()}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Loading assigned deliveries...</p>
          )}
        </div>
      )}

      {role === 'retailer' && <form className="space-x-2" onSubmit={async e => {
        e.preventDefault();
        try {
          await apiRequest('/retailer/shop-entrance', { token, method: 'PUT',
            body: JSON.stringify({ latitude: Number(startLat), longitude: Number(startLng) }) });
          setMsg('Shop entrance saved.'); setErr(null);
        } catch (error) { setErr(error instanceof Error ? error.message : 'Could not save entrance.'); }
      }}>
        <label>Shop entrance latitude <input required type="number" step="any" min="-90" max="90" value={startLat} onChange={e => setStartLat(e.target.value)} /></label>
        <label>Longitude <input required type="number" step="any" min="-180" max="180" value={startLng} onChange={e => setStartLng(e.target.value)} /></label>
        <button>Confirm shop entrance</button>
      </form>}
      {(role === 'retailer' || role === 'supplier') && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium text-slate-800">Track Order Delivery &amp; Proof (F8)</h3>
            <button
              type="button"
              onClick={() => {
                setErr(null);
                setIsDummyTrack(true);
                setTrackData(DUMMY_TRACKING);
              }}
              className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-medium rounded-lg"
            >
              Preview Dummy Tracking
            </button>
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={trackOrderId}
              onChange={(e) => {
                setTrackOrderId(e.target.value);
                if (e.target.value) trackOrderDelivery(e.target.value);
              }}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm min-w-56"
            >
              <option value="">Select an existing order...</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  Order #{o.id} ({o.status})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={trackOrderId}
              onChange={(e) => setTrackOrderId(e.target.value)}
              placeholder="Or enter Order ID"
              className="w-40 px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
            />
            <button
              type="button"
              onClick={() => trackOrderDelivery()}
              className="px-4 py-1.5 bg-slate-800 text-white text-sm rounded-lg"
            >
              Track
            </button>
          </div>

          {trackData && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4 text-xs">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="font-semibold text-sm text-slate-900">
                  Order #{trackData.order_id} {isDummyTrack ? '(Dummy Preview)' : ''}
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                  Stage: {(trackData.stage || 'not_dispatched').replace(/_/g, ' ')}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {stageSteps.map((step, idx) => {
                  const currentIdx = Math.max(0, stageSteps.indexOf(trackData.stage || 'not_dispatched'));
                  const active = idx <= currentIdx;
                  return (
                    <div
                      key={step}
                      className={`p-2 rounded border text-center font-medium ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-400 border-slate-200'
                      }`}
                    >
                      {step === 'delivered_in_inspection' ? 'delivered' : step.replace(/_/g, ' ')}
                    </div>
                  );
                })}
              </div>

              {trackData.proof && (
                <div className="p-3 bg-white rounded border border-slate-200 space-y-1.5">
                  <div className="font-semibold text-slate-800">Proof of Delivery</div>
                  <div className="text-slate-600">
                    Recipient: <span className="font-medium text-slate-900">{trackData.proof.recipient}</span>
                    {trackData.proof.driver_reference ? ` • Driver: ${trackData.proof.driver_reference}` : ''}
                    {trackData.proof.delivered_at
                      ? ` • Delivered: ${new Date(trackData.proof.delivered_at).toLocaleString()}`
                      : ''}
                  </div>
                  {(trackData.proof.quantities || []).length > 0 && (
                    <div className="space-y-1 pt-1">
                      {trackData.proof.quantities.map((q: any, i: number) => (
                        <div key={i} className="flex justify-between text-slate-600">
                          <span>Line #{q.line_id} (Product #{q.product_id})</span>
                          <span className="font-semibold">{q.units} units</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {role === 'retailer' && !isDummyTrack && (
                <form onSubmit={reportMissingOrIncorrect} className="p-3 bg-white rounded border border-slate-200 space-y-2">
                  <div className="font-semibold text-slate-800">Report Missing or Incorrect Products</div>
                  <div className="flex gap-2">
                    <input
                      required
                      value={issueText}
                      onChange={(e) => setIssueText(e.target.value)}
                      placeholder="Describe missing, damaged, or wrong items on this delivery..."
                      className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                    <button type="submit" className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded font-medium">
                      Report Issue
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
