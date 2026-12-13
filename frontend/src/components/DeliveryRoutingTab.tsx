import { shopCode } from './shopCode';
import { useLocale } from '../locale';
import { useEffect, useState } from 'react';
import { Package, Truck, MapPin, CheckCircle2, Clock, RefreshCw } from 'lucide-react';
import { LocationPicker, PinMap, SavedPin, type Pin } from './LocationMap';
import { apiRequest } from '../api';

interface Props {
  shopId?: number;
  token: string;
  role: string;
  onUseDriverToken?: (driverToken: string) => void;
}

interface StopConfig {
  selected: boolean;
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

export function DeliveryRoutingTab({ shopId, token, role, onUseDriverToken }: Props) {
  const { t } = useLocale();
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
  const [deliveryDate, setDeliveryDate] = useState('');
  const [area, setArea] = useState('Dhaka');
  const [capacityPacks, setCapacityPacks] = useState('100');
  const [origin, setOrigin] = useState<Pin|null>(null);
  const [editingPin, setEditingPin] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [shopSearch, setShopSearch] = useState('');
  const pinPath = role === 'supplier' ? '/supplier/depot' : '/retailer/shop-entrance';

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

  useEffect(() => {
    if (role !== 'supplier' && role !== 'retailer') return;
    let active = true;
    apiRequest<Pin>(pinPath, {token}).then(pin => {
      if (active) setOrigin(current=>current ?? pin);
    }).catch(error => {if (active && error.status !== 404) setErr(error.message);});
    return () => {active = false;};
  }, [token, role, pinPath]);

  async function savePin(pin:Pin) {
    if (savingPin) return;
    setSavingPin(true);
    setMsg(null);
    try {
      await apiRequest(pinPath, {token, method:'PUT',body:JSON.stringify(pin)});
      setOrigin(pin);
      setEditingPin(false);
      setErr(null);
      setMsg(t(role==='supplier'?'Depot saved.':'Shop entrance saved.'));
    } catch (error) {setErr(error instanceof Error ? error.message : t('Could not save.'));}
    finally {setSavingPin(false);}
  }

  const pinPanel = <div className="pin-panel col-span-2">
    <div className="pin-head">
      <strong><MapPin size={18}/>{t(role==='supplier'?'Supplier depot':'Shop entrance')}</strong>
      {!editingPin && <button type="button" onClick={()=>setEditingPin(true)}>{t(origin?'Edit pin':'Set on map')}</button>}
    </div>
    {role==='retailer' && shopId && <p>{t('Shop ID')} · <strong>{shopCode(shopId)}</strong></p>}
    {editingPin ? <fieldset disabled={savingPin}>
      <LocationPicker value={origin} kind={role==='supplier'?'depot':'shop'} onConfirm={savePin} onCancel={()=>setEditingPin(false)}/>
    </fieldset> : origin ? <SavedPin pin={origin}/> : <p>{t('Confirm the entrance before dispatch.')}</p>}
  </div>;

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
    if (routeProblem) return;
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

          stops,
        }),
      });
      setSelectedPlan(res);
      setNewDriverRef(res.driver_reference || '');
      setIssuedOtp(null);
      setMsg(t("Created & optimized Delivery Plan #{} with {} stop(s).", res.id, res.stops?.length || 0));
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
      setMsg(t("Plan #{} re-optimized by priority and shortest route.", selectedPlan.id));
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
      setMsg(t("Updated stop order for Plan #{}.", selectedPlan.id));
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
      setMsg(t("Driver updated to {}. Issue a new Driver ID/OTP for this driver.", newDriverRef));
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
      setMsg(t("Issued Driver Login ID #{} with OTP {}.", res.plan_id, res.otp));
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
      setMsg(t("Order #{} updated to {}.", orderId, stage.replace('_', ' ')));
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
      setMsg(t("Delivery completed and proof recorded for Order #{}.", stop.order_id));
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
      setMsg(t("Reported delivery discrepancy (Complaint #{}). View under F9–F10 Complaints & Returns.", res.complaint_id || res.id));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  // Group eligible orders by (area, expected_delivery)
  const query = shopSearch.trim().toUpperCase().replace(/[০-৯]/g,d=>String(d.charCodeAt(0)-2534));
  const lookup = /^(?:LD-R-)?(\d+)$/.exec(query);
  const visibleOrders = query ? eligibleOrders.filter(o=>lookup && o.retailer_id===Number(lookup[1])) : eligibleOrders;
  const found = query && visibleOrders[0];
  const groupedEligible = visibleOrders.reduce<Record<string, { area: string; date: string; orders: any[] }>>(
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

  const chosen = eligibleOrders.filter(o => stopConfigs[o.order_id]?.selected);
  const selectedPacksTotal = chosen.reduce((sum, o) => sum + Number(o.packs), 0);
  const routeProblem = !chosen.length ? t('Select at least one order.')
    : chosen.some(o=>o.latitude == null || o.longitude == null) ? t('Shop entrance not confirmed. Ask the retailer to save it.')
    : editingPin || !origin ? t('Confirm the depot before dispatch.')
    : chosen.some(o => o.expected_delivery !== deliveryDate) ? t('All selected orders must match the delivery date.')
    : chosen.some(o => o.area.trim().toLowerCase() !== area.trim().toLowerCase()) ? t('All selected orders must match the delivery area.')
    : selectedPacksTotal > Number(capacityPacks) ? t('Selected packs exceed vehicle capacity.')
    : '';

  const stage = trackData?.stage || 'not_dispatched';
  const inspecting = stage === 'delivered_in_inspection';
  const stepMeta = [
    { key: 'not_dispatched', label: t('Preparing dispatch'), Icon: Package },
    { key: 'on_route', label: t('On route'), Icon: Truck },
    { key: 'arrived', label: t('Arrived'), Icon: MapPin },
    inspecting
      ? { key: stage, label: t('Delivered, awaiting inspection'), Icon: Clock }
      : { key: 'delivered', label: t('Delivered'), Icon: CheckCircle2 },
  ];
  const currentIdx = stepMeta.findIndex(step => step.key === stage);

  return (
    <div className="service-workspace space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t("Delivery workspace")}</h2>
        <button
          onClick={
            role === 'supplier'
              ? loadSupplierData
              : role === 'driver'
                ? loadDriverDeliveries
                : loadRetailerOrders
          }
          className="service-secondary"
        ><RefreshCw size={14} />{t("Refresh")}</button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {role === 'supplier' && (
        <div className="grid lg:grid-cols-2 gap-6">
          {/* Left: Step 1 -> Step 2 (Assign Accepted Orders to Route Plan) */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div>
              <h3 className="font-medium text-slate-800">{t("1. Assign Accepted Orders to Driver Route")}</h3>
              <p className="text-xs text-slate-500"> {t("Accept orders in Products & fulfilment first, then group orders by area & date below.")} </p>
            </div>

            <label className="shop-search">
              {t('Shop ID')}
              <input placeholder={t('Enter shop ID, e.g. LD-R-0001')} value={shopSearch} onChange={e=>setShopSearch(e.target.value)}/>
            </label>
            {query && <div className="shop-result pin-panel">
              {found ? <>
                <strong>{found.retailer_name} · {shopCode(found.retailer_id)}</strong>
                <p>{found.retailer_address || found.area}</p>
                {found.latitude != null && found.longitude != null ? <>
                  <PinMap pin={found}/><SavedPin pin={found}/>
                </> : <p>{t('Shop entrance not confirmed. Ask the retailer to save it.')}</p>}
              </> : <p role="status">{t('No eligible orders for this shop ID.')}</p>}
              <button type="button" onClick={()=>setShopSearch('')}>{t('Show all orders')}</button>
            </div>}
            {query && chosen.some(o=>!visibleOrders.includes(o)) && <p role="status" className="text-sm text-amber-900">
              {t('Some selected orders are hidden by this filter.')}
            </p>}
            {!query && eligibleOrders.length === 0 ? (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600"> {t("No unscheduled accepted orders awaiting dispatch. Fulfil a pending order in")}{' '}
                <strong>{t("Products & fulfilment")}</strong> {t("to assign it here.")} </div>
            ) : (
              <div className="space-y-3 max-h-64 overflow-auto">
                {Object.values(groupedEligible).map((grp) => (
                  <div key={`${grp.area}-${grp.date}`} className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-slate-800">
                        {grp.area} • {grp.date} ({grp.orders.length} {t("order")}{grp.orders.length > 1 ? 's' : ''})
                      </span>
                      <button
                        type="button"
                        onClick={() => selectGroup(grp.area, grp.date, grp.orders)}
                        className="service-secondary"
                      > {t("Select Group")} </button>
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
                              <span className="font-medium"> {t("Order #")}{o.order_id} — {o.retailer_name}
                                <small className="block">{shopCode(o.retailer_id)}</small>
                              </span>
                            </span>
                            <span className="text-slate-500">{o.packs} {t("packs")}</span>
                          </label>
                          {cfg.selected && (
                            <div className="flex flex-wrap gap-2 items-center justify-between">
                              {o.latitude != null && o.longitude != null ? <SavedPin pin={o}/> :
                                <span>{t('Shop entrance not confirmed. Ask the retailer to save it.')}</span>}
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
                                /> {t("Priority")} </label>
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
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Driver Name / Ref")}</label>
                <input required value={driverRef} onChange={(e) => setDriverRef(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Vehicle Capacity (packs)")}</label>
                <input required type="number" min={1} aria-label={t("Vehicle Capacity (packs)")} value={capacityPacks} onChange={(e) => setCapacityPacks(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Delivery Area")}</label>
                <input required value={area} onChange={(e) => setArea(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Delivery Date")}</label>
                <input required type="date" aria-label={t("Delivery Date")} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              {pinPanel}
              <div className="col-span-2 flex flex-wrap items-center gap-3">
                <button type="submit" disabled={!!routeProblem} aria-describedby="route-selection"
                  className="py-2 px-4 bg-emerald-700 text-white rounded-lg font-semibold disabled:opacity-50">
                  {t("Create & Optimize Route Plan")}
                </button>
                <div id="route-selection" role="status">
                  {chosen.length > 0 && <strong>{t('{} of {} packs selected',selectedPacksTotal,capacityPacks || 0)}</strong>}
                  {routeProblem && <p className={chosen.length ? 'text-amber-900' : 'text-slate-600'}>{routeProblem}</p>}
                </div>
              </div>
            </form>
          </div>

          {/* Right: Existing Plans, Route Adjustment & Driver ID/OTP */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">{t("2. Delivery Plans & Driver ID/OTP (")}{plans.length})</h3>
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
                    <span className="font-semibold">{t("Plan #")}{p.id}</span> • {p.area} • {p.delivery_date} ({p.stops?.length || 0} {t("stops)")} </span>
                  <span className="text-slate-600">{t("Driver:")} {p.driver_reference}</span>
                </div>
              ))}
              {plans.length === 0 && <p className="text-xs text-slate-400">{t("No delivery plans created yet.")}</p>}
            </div>

            {selectedPlan ? (
              <div className="pt-3 border-t border-slate-200 space-y-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  <button onClick={optimizePlan} className="service-secondary"> {t("Auto-Optimize Route")} </button>
                  <button onClick={generateDriverOtp} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium"> {t("Issue Driver ID & OTP")} </button>
                </div>

                {issuedOtp && (
                  <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg space-y-2">
                    <div className="font-semibold text-amber-900"> {t("Driver Login Credentials (Valid 24h)")} </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-white p-2 rounded border border-amber-200">
                        <div className="text-[11px] text-slate-500">{t("Delivery Plan ID")}</div>
                        <div className="text-sm font-bold font-mono text-slate-900">{issuedOtp.plan_id}</div>
                      </div>
                      <div className="bg-white p-2 rounded border border-amber-200">
                        <div className="text-[11px] text-slate-500">{t("One-Time Code (OTP)")}</div>
                        <div className="text-sm font-bold font-mono text-emerald-700">{issuedOtp.otp}</div>
                      </div>
                    </div>
                    {onUseDriverToken && (
                      <button
                        type="button"
                        onClick={switchIntoDriverPortal}
                        className="w-full py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded font-medium"
                      > {t("Login as Driver with ID #")}{issuedOtp.plan_id} {t("& OTP")} </button>
                    )}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    value={newDriverRef}
                    onChange={(e) => setNewDriverRef(e.target.value)}
                    placeholder={t("Driver Reference")}
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button onClick={updateDriver} className="service-secondary"> {t("Reassign Driver")} </button>
                </div>

                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                  <div className="flex justify-between font-semibold text-slate-800">
                    <span>{t("Plan #")}{selectedPlan.id} · {selectedPlan.routing_method === 'road_times' ? t("Road travel times") : selectedPlan.routing_method === 'manual' ? t("Dispatcher sequence") : t("Estimated route")}</span>
                    <span>{t("Capacity:")} {selectedPlan.capacity_packs} {t("packs")}</span>
                  </div>
                  <div className="space-y-1.5">
                    {(selectedPlan.stops || []).map((s: any, idx: number) => (
                      <div key={s.order_id} className="flex justify-between items-center p-2 bg-white rounded border border-slate-200">
                        <div>
                          <span className="font-semibold">#{s.sequence}{t(": Order #")}{s.order_id}</span>
                          <span className="text-slate-500 ml-2">
                            {s.packs} {t("packs")} {s.priority ? t("• Priority") : ''} • ({s.latitude}, {s.longitude})
                          </span>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveStop(idx, -1)}
                            className="service-secondary"
                          > {t("Up")} </button>
                          <button
                            type="button"
                            disabled={idx === selectedPlan.stops.length - 1}
                            onClick={() => moveStop(idx, 1)}
                            className="service-secondary"
                          > {t("Down")} </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">{t("Select a delivery plan above to adjust sequence or issue Driver ID/OTP.")}</p>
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
                  <h3 className="font-semibold text-slate-900"> {t("Plan #")}{driverData.plan_id} · {driverData.area} · {driverData.routing_method === 'road_times' ? t("Road travel times") : driverData.routing_method === 'manual' ? t("Dispatcher sequence") : t("Estimated route")}
                  </h3>
                  <p className="text-xs text-slate-500"> {t("Driver:")} {driverData.driver_reference} {t("• Date:")} {driverData.delivery_date} • {driverData.stops?.length || 0} {t("Stop(s)")} </p>
                </div>
              </div>

              <div className="space-y-3">
                {(driverData.stops || []).map((s: any) => (
                  <div key={s.order_id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
                    <div className="flex flex-wrap justify-between items-start gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900"> {t("Stop #")}{s.sequence}{t(": Order #")}{s.order_id} — {s.retailer_name}
                        </div>
                        <div className="text-slate-600">
                          {s.retailer_address || t("Address not listed")} {t("• Phone:")} {s.retailer_phone || '-'} • {s.packs} {t("packs")} </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                        {t(s.delivery_stage.replace(/_/g, ' '))}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <a href={`https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}&travelmode=driving`} target="_blank" rel="noreferrer">{t("Navigate to shop entrance")}</a>
                      {s.delivery_stage === 'not_dispatched' && (
                        <button
                          onClick={() => updateDriverStatus(s.order_id, 'on_route')}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-medium"
                        > {t("Mark On Route")} </button>
                      )}
                      {s.delivery_stage === 'on_route' && (
                        <button
                          onClick={() => updateDriverStatus(s.order_id, 'arrived')}
                          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-medium"
                        > {t("Mark Arrived")} </button>
                      )}
                      {s.delivery_stage === 'arrived' && proofOrderId !== s.order_id && (
                        <button
                          onClick={() => openProofForm(s)}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium"
                        > {t("Record Proof & Complete Delivery")} </button>
                      )}
                    </div>

                    {proofOrderId === s.order_id && (
                      <form onSubmit={(e) => submitProof(e, s)} className="p-3 bg-white rounded-lg border border-emerald-200 space-y-3">
                        <div className="font-semibold text-slate-800">{t("Proof of Delivery — Order #")}{s.order_id}</div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">{t("Recipient Name")}</label>
                          <input
                            required
                            value={recipient}
                            onChange={(e) => setRecipient(e.target.value)}
                            placeholder={t("Person who received the delivery")}
                            className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <div className="text-[11px] text-slate-500 font-medium">{t("Delivered Quantities (units):")}</div>
                          {(s.allocated_items || []).map((it: any) => {
                            const key = `${it.line_id}:${it.product_id}`;
                            return (
                              <div key={key} className="flex items-center justify-between gap-2 p-2 bg-slate-50 rounded border border-slate-200">
                                <span>
                                  {it.product_name} ({it.pack_label}{t(") — Max")} {it.allocated_units} {t("units")} </span>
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
                          <button type="submit" className="px-4 py-1.5 bg-emerald-600 text-white rounded-lg font-medium"> {t("Complete & Save Proof")} </button>
                          <button
                            type="button"
                            onClick={() => setProofOrderId(null)}
                            className="service-secondary"
                          > {t("Cancel")} </button>
                        </div>
                      </form>
                    )}

                    {s.proof && (
                      <div className="p-2.5 bg-white rounded border border-slate-200 space-y-1">
                        <div className="font-semibold text-emerald-800">{t("Completed — Proof Recorded")}</div>
                        <div className="text-slate-600"> {t("Recipient:")} {s.proof.recipient} {t("• Time:")} {new Date(s.proof.delivered_at).toLocaleString()}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">{t("Loading assigned deliveries...")}</p>
          )}
        </div>
      )}

      {role === 'retailer' && pinPanel}
      {(role === 'retailer' || role === 'supplier') && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium text-slate-800">{t("Track Order Delivery & Proof")}</h3>
            <button
              type="button"
              onClick={() => {
                setErr(null);
                setIsDummyTrack(true);
                setTrackData(DUMMY_TRACKING);
              }}
              className="service-secondary"
            > {t("Preview Dummy Tracking")} </button>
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
              <option value="">{t("Select an existing order...")}</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}> {t("Order #")}{o.id} ({t(o.status)})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={trackOrderId}
              onChange={(e) => setTrackOrderId(e.target.value)}
              placeholder={t("Or enter Order ID")}
              className="w-40 px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
            />
            <button
              type="button"
              onClick={() => trackOrderDelivery()}
              className="px-4 py-1.5 bg-slate-800 text-white text-sm rounded-lg"
            > {t("Track")} </button>
          </div>

          {trackData && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-4 text-xs">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="font-semibold text-sm text-slate-900"> {t("Order #")}{trackData.order_id} {isDummyTrack ? t("(Dummy Preview)") : ''}
                </div>
                <span className="delivery-stage" data-inspecting={inspecting}>
                  {t("Stage:")} {stepMeta[currentIdx]?.label ?? t(stage.replace(/_/g, ' '))}
                </span>
              </div>

              {currentIdx >= 0 && (
                  <div className="py-2 px-1">
                    <div className="delivery-steps relative grid grid-cols-4 gap-2">
                      <div className="absolute top-4 left-[12.5%] right-[12.5%] h-0.5 bg-slate-200" aria-hidden="true">
                        <div
                          className="h-full bg-emerald-600 transition-all duration-300"
                          style={{ width: `${(currentIdx / (stepMeta.length - 1)) * 100}%` }}
                        />
                      </div>
                      {stepMeta.map(({ key, label, Icon }, idx) => {
                        const completed = idx < currentIdx;
                        const isCurrent = idx === currentIdx;
                        return (
                          <div key={key} aria-current={isCurrent ? "step" : undefined} className="relative flex flex-col items-center text-center gap-1.5">
                            <span
                              className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition ${
                                completed
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : isCurrent
                                    ? inspecting ? 'bg-amber-50 border-amber-500 text-amber-900 ring-4 ring-amber-100' : 'bg-white border-emerald-600 text-emerald-700 ring-4 ring-emerald-100'
                                    : 'bg-white border-slate-300 text-slate-400'
                              }`}
                            >
                              <Icon size={15} />
                            </span>
                            <span
                              className={`text-[11px] leading-tight font-medium ${
                                isCurrent
                                  ? inspecting ? 'text-amber-900 font-semibold' : 'text-emerald-900 font-semibold'
                                  : completed
                                    ? 'text-slate-800'
                                    : 'text-slate-400'
                              }`}
                            >
                              {label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
              )}

              {trackData.proof && (
                <div className="p-3 bg-white rounded border border-slate-200 space-y-1.5">
                  <div className="font-semibold text-slate-800">{t("Proof of Delivery")}</div>
                  <div className="text-slate-600"> {t("Recipient:")} <span className="font-medium text-slate-900">{trackData.proof.recipient}</span>
                    {trackData.proof.driver_reference ? ` • Driver: ${trackData.proof.driver_reference}` : ''}
                    {trackData.proof.delivered_at
                      ? ` • Delivered: ${new Date(trackData.proof.delivered_at).toLocaleString()}`
                      : ''}
                  </div>
                  {(trackData.proof.quantities || []).length > 0 && (
                    <div className="space-y-1 pt-1">
                      {trackData.proof.quantities.map((q: any, i: number) => (
                        <div key={i} className="flex justify-between text-slate-600">
                          <span>{t("Line #")}{q.line_id} {t("(Product #")}{q.product_id})</span>
                          <span className="font-semibold">{q.units} {t("units")}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {role === 'retailer' && !isDummyTrack && (
                <form onSubmit={reportMissingOrIncorrect} className="p-3 bg-white rounded border border-slate-200 space-y-2">
                  <div className="font-semibold text-slate-800">{t("Report Missing or Incorrect Products")}</div>
                  <div className="grid justify-items-start gap-2">
                    <textarea
                      rows={3}
                      required
                      value={issueText}
                      onChange={(e) => setIssueText(e.target.value)}
                      placeholder={t("Describe missing, damaged, or wrong items on this delivery...")}
                      className="w-full"
                    />
                    <button type="submit" className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded font-medium"> {t("Report Issue")} </button>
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
