import {LiveDelivery} from './LiveDelivery';
import {DriverUpdates} from './DriverUpdates';
import {Handoff} from './Handoff';
import {OrderLink} from './OrderSheet';
import {code} from './orderTools';
import { FleetPanel, type Fleet, type Driver } from './Fleet';
import { shopCode } from './shopCode';
import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useState, useRef } from 'react';
import { Package, Truck, MapPin, CheckCircle2, Clock, RefreshCw } from 'lucide-react';
import { LocationPicker, PinMap, SavedPin, type Pin } from './LocationMap';
import { apiRequest } from '../api';

interface Props {
  shopId?: number;
  initialOrder?: string;
  token: string;
  role: string;

}

interface StopConfig {
  selected: boolean;
  priority: boolean;
}

export function DeliveryRoutingTab({ shopId, token, role, initialOrder }: Props) {
  const { t } = useLocale();
  // Supplier delivery planning (F7)
  const [plans, setPlans] = useState<any[]>([]);
  const [eligibleOrders, setEligibleOrders] = useState<any[]>([]);
  const [stopConfigs, setStopConfigs] = useState<Record<number, StopConfig>>({});
  const [selectedPlan, setSelectedPlan] = useState<any>(null);
  const [screen,setScreen]=useState<'ready'|'edit'|'assigned'|'completed'|'drivers'>('ready');
  const [busy,setBusy]=useState(false);
  const [optimizing,setOptimizing]=useState(false);
  const [feedback,setFeedback]=useState('');
  const [routes,setRoutes]=useState<{id:number;date:string;area:string;count:number;completed:number;unread:boolean;cash?:{order:number;label:string;needs_driver:boolean;amount:string}[]}[]>();
  const currentRoute=useRef<number | undefined>(undefined);
  const generation=useRef(0);
  const invalidateRequest=()=>{generation.current++;};
  const [newDriverRef, setNewDriverRef] = useState('');

  const [fleet,setFleet] = useState<Fleet>({today:'',drivers:[],routes:[]});
  const [driverId,setDriverId] = useState<number>();
  const [deliveryDate, setDeliveryDate] = useState('');
  const [area, setArea] = useState('Dhaka');
  const [loadLimit, setCapacityPacks] = useState<string>();
  const [origin, setOrigin] = useState<Pin|null>(null);
  const [editingPin, setEditingPin] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [shopSearch, setShopSearch] = useState('');
  const pinPath = '/retailer/shop-entrance';

  // Driver state (F8)
  const [driverData, setDriverData] = useState<any>(null);
  const [proofOrderId, setProofOrderId] = useState<number | null>(null);
  const [recipient, setRecipient] = useState('');
  const [deliveredUnits, setDeliveredUnits] = useState<Record<string, number>>({});

  // Order delivery tracking & discrepancy report (F8)
  const [orders, setOrders] = useState<any[]>([]);
  const [trackOrderId, setTrackOrderId] = useState(initialOrder||'');
  const [trackData, setTrackData] = useState<any>(null);
  const focused=useRef(false);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (role !== 'retailer') return;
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
      setMsg(t('Shop entrance saved.'));
    } catch (error) {setErr(error instanceof Error ? error.message : t('Could not save.'));}
    finally {setSavingPin(false);}
  }

  const pinPanel = <div className="pin-panel col-span-2">
    <div className="pin-head">
      <strong><MapPin size={18}/>{t('Shop entrance')}</strong>
      {!editingPin && <button type="button" onClick={()=>setEditingPin(true)}>{t(origin?'Edit pin':'Set on map')}</button>}
    </div>
    {role==='retailer' && shopId && <p>{t('Shop ID')} · <strong>{shopCode(shopId)}</strong></p>}
    {editingPin ? <fieldset disabled={savingPin}>
      <LocationPicker value={origin} onConfirm={savePin} onCancel={()=>setEditingPin(false)}/>
    </fieldset> : origin ? <SavedPin pin={origin}/> : <p>{t('Confirm the entrance before dispatch.')}</p>}
  </div>;

  async function loadSupplierData() {
    if (role !== 'supplier') return;
    setErr(null);
    try {
      const [planRes, eligibleRes, ordsRes, fleetRes] = await Promise.all([
        apiRequest<any>('/supplier/delivery-plans?page_size=50', { token }),
        apiRequest<any[]>('/supplier/delivery-plans/eligible-orders', { token }),
        apiRequest<any>('/supplier/orders?page_size=50', { token }).catch(() => ({ items: [] })),
        apiRequest<Fleet>('/supplier/delivery-plans/suggestions',{token}),
      ]);
      setFleet(fleetRes);
      const planList = Array.isArray(planRes) ? planRes : planRes.items || [];
      if(Array.isArray(planRes) && planRes.length===50){
        for(let page=2;;page++){
          const more=await apiRequest<any[]>('/supplier/delivery-plans?page_size=50&page='+page,{token});
          planList.push(...more);
          if(more.length<50)break;
        }
      }
      setPlans(planList);
      const current=planList.filter((p:any)=>complete(p)===(screen==='completed'));
      setSelectedPlan((prev:any)=>current.find((p:any)=>p.id===prev?.id) ?? current[0] ?? null);
      const elig = Array.isArray(eligibleRes) ? eligibleRes : [];
      setEligibleOrders(elig);
      const requested=elig.find(o=>String(o.order_id)===initialOrder);
      const assigned=planList.find((p:any)=>p.stops.some((s:any)=>String(s.order_id)===initialOrder));
      if(initialOrder&&!focused.current){
        focused.current=true;
        if(requested){
          setArea(requested.area);setDeliveryDate(requested.expected_delivery);setScreen('edit');
        }else if(assigned){
          setSelectedPlan(assigned);setScreen(complete(assigned)?'completed':'assigned');
        }else setErr(t('This order is not ready for dispatch. Check payment and shop location.'));
      }
      setStopConfigs((prev) => {
        const next: Record<number, StopConfig> = {};
        elig.forEach((o: any) => {
          next[o.order_id] = {
            selected: prev[o.order_id]?.selected ?? (requested?.order_id===o.order_id),
            priority: prev[o.order_id]?.priority ?? false,
          };
        });
        return next;
      });
      setOrders(ordsRes.items || []);
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  async function loadRetailerOrders() {
    if (role !== 'retailer') return;
    try {
      const ords = await apiRequest<any>('/retailer/orders?page_size=50', { token });
      setOrders(ords.items || []);
    } catch {}
  }

  async function loadDriverDeliveries(){
    if(role!=='driver')return;
    const request=++generation.current;
    try{
      const list=await apiRequest<NonNullable<typeof routes>>('/driver/routes',{token});
      if(request!==generation.current)return;
      setRoutes(list);
      const selected=list.find(r=>r.id===currentRoute.current);
      const next=selected??list.find(r=>r.unread&&r.completed<r.count)??list.find(r=>r.completed<r.count)??list[0];
      if(!next){setDriverData(null);currentRoute.current=undefined;return;}
      if(currentRoute.current!==next.id){setProofOrderId(null);setDriverData(null);}
      currentRoute.current=next.id;
      const detail=await apiRequest('/driver/routes/'+next.id,{token});
      if(request===generation.current)setDriverData((old:any)=>JSON.stringify(old)===JSON.stringify(detail)?old:detail);
    }catch(e:any){
      if(request!==generation.current)return;
      setErr(e.message);
      if([401,403,404].includes(e.status)){setDriverData(null);setRoutes([]);}
    }
  }

  async function viewNotice(id:number){
    try {
      await apiRequest('/driver/routes/'+id+'/seen',{token,method:'POST'});
      currentRoute.current=id;
      setProofOrderId(null);
      setDriverData(null);
      await loadDriverDeliveries();
    }catch(e:any){setErr(e.message);}
  }

  const refreshDriver = useEffectEvent(loadDriverDeliveries);
  const loadOrders = useEffectEvent(() => {
    if (role === 'supplier') loadSupplierData();
    if (role === 'retailer') loadRetailerOrders();
  });
  useEffect(() => {
    const initial = window.setTimeout(role === 'driver' ? refreshDriver : loadOrders, 0);
    if (role === 'driver') {
      const timer=window.setInterval(()=>{if(!document.hidden)void refreshDriver();},5000);
      const refresh=()=>{if(!document.hidden)void refreshDriver();};
      document.addEventListener('visibilitychange',refresh);
      return ()=>{clearTimeout(initial);invalidateRequest();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
    }
    return () => clearTimeout(initial);
  }, [role, token]);

  useEffect(()=>{
    if(role!=='supplier')return;
    const refresh=()=>{if(!document.hidden)loadOrders()};
    const timer=setInterval(refresh,15000);
    window.addEventListener('focus',refresh);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh)};
  },[role,token]);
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

  function assigned(res:any){
    setScreen('assigned');
    setSelectedPlan(res);
    setFeedback(t(res.notification==='sms_failed'?'Route saved in the driver’s account. SMS failed.':
      res.notification==='sent'?'Route assigned. The driver was notified by SMS.':'Route assigned. The driver has a new in-app notice.'));
    setNewDriverRef('');
    void loadSupplierData();
    document.getElementById('route-editor')?.scrollIntoView({block:'start'});
  }

  async function createPlan(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    if (routeProblem || !selectedDriver || busy) return;
    setBusy(true);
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
          driver_id:selectedDriver.id,
          delivery_date: deliveryDate,
          area,
          capacity_packs: Number(capacityPacks),

          stops,
        }),
      });
      assigned(res);
      setDriverId(undefined);
      setCapacityPacks(undefined);
    }catch(e:any){setErr(t(e.message));}finally{setBusy(false);}
  }

  async function openPlan(id: number) {
    setErr(null);
    setFeedback('');
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${id}`, { token });
      setSelectedPlan(res);
      setNewDriverRef('');
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  async function optimizePlan() {
    if (!selectedPlan || busy) return;
    setBusy(true);
    setOptimizing(true);
    setFeedback('');
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${selectedPlan.id}/optimize`, {
        method: 'POST',
        token,
      });
      setSelectedPlan(res);
      const changed=res.stops.some((stop:any,i:number)=>stop.order_id!==selectedPlan.stops[i]?.order_id);
      setFeedback(t(changed?'Stop order updated. The driver’s route has been refreshed.':
        'Already optimized. No better stop order was found.'));
    }catch(e:any){setFeedback(t(e.message));}finally{setBusy(false);setOptimizing(false);}
  }

  async function moveStop(index: number, direction: -1 | 1) {
    if (!selectedPlan?.stops || busy) return;
    const target = index + direction;
    if (target < 0 || target >= selectedPlan.stops.length) return;
    setBusy(true);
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
      setFeedback(t("Updated stop order for Plan #{}.", selectedPlan.id));
    } catch (e: any) {
      setFeedback(t(e.message));
    } finally {setBusy(false);}
  }

  async function updateDriver() {
    const replacement=fleet.drivers.find(d=>d.id===Number(newDriverRef));
    if (!selectedPlan || !replacement || busy) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>(`/supplier/delivery-plans/${selectedPlan.id}/driver`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ driver_id:replacement.id }),
      });
      assigned(res);
    }catch(e:any){setFeedback(t(e.message));}finally{setBusy(false);}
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
      window.dispatchEvent(new Event('delivery-refresh'));
      if(stage==='on_route')window.dispatchEvent(new CustomEvent('start-trip',{detail:orderId}));
      setMsg(t("{} updated to {}." , code(orderId), t(stage.replaceAll("_"," "))));
      loadDriverDeliveries();
    } catch (e: any) {
      setErr(t(e.message));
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
        body: JSON.stringify({ recipient, quantities, otp:new FormData(e.currentTarget as HTMLFormElement).get('otp') }),
      });
      setProofOrderId(null);
      window.dispatchEvent(new CustomEvent('end-trip',{detail:stop.order_id}));
      window.dispatchEvent(new Event('delivery-refresh'));
      setMsg(t("Proof saved for {}. Waiting for the shop to confirm delivery.", code(stop.order_id)));
      loadDriverDeliveries();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  const openTracking=useEffectEvent((id:string)=>{
    setTrackOrderId(id);
    void trackOrderDelivery(id);
    document.getElementById('tracking-title')?.scrollIntoView({block:'center'});
  });
  useEffect(()=>{
    if(role!=='retailer'||!initialOrder||!/^\d+$/.test(initialOrder))return;
    const timer=window.setTimeout(()=>openTracking(initialOrder),0);
    return ()=>clearTimeout(timer);
  },[initialOrder,role]);

  const follow=useEffectEvent((order:number)=>{
    if(document.hidden)return;
    apiRequest('/retailer/orders/'+order+'/delivery',{token}).then(result=>{
      setTrackData((previous:any)=>previous?.order_id===order?result:previous);
    }).catch(()=>{});
  });
  const tracking=trackData?.order_id;
  useEffect(()=>{
    if(role!=='retailer'||!tracking)return;
    const refresh=()=>follow(tracking);
    const timer=setInterval(refresh,8000);
    window.addEventListener('lenden-finance',refresh);
    return ()=>{clearInterval(timer);window.removeEventListener('lenden-finance',refresh)};
  },[role,tracking]);
  async function trackOrderDelivery(oid?: string) {
    const target = oid || trackOrderId;
    if (!target) return;
    setErr(null);
    try {
      const path =
        role === 'supplier'
          ? `/supplier/orders/${target}/delivery`
          : `/retailer/orders/${target}/delivery`;
      const res = await apiRequest(path, { token });
      setTrackData(res);
    } catch (e: any) {
      setTrackData(null);
      setErr(t(e.message));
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
  const free = (d:Driver,date:string) => d.status==='approved' && d.available && d.expires>=fleet.today
    && (!date || (date>=fleet.today && d.expires>=date && !d.booked.includes(date)));
  const available=fleet.drivers.filter(d=>free(d,deliveryDate)).sort((a,b)=>a.capacity-b.capacity);
  const selectedDriver=driverId ? available.find(d=>d.id===driverId) : available.find(d=>d.capacity>=selectedPacksTotal);
  const capacityPacks=loadLimit ?? String(selectedDriver?.capacity ?? '');
  const routeProblem = !chosen.length ? t('Select at least one order.')
    : query && chosen.some(o=>!visibleOrders.includes(o)) ? t('Show all orders to review the entire route.')
    : chosen.some(o=>o.latitude == null || o.longitude == null) ? t('Shop entrance not confirmed. Ask the retailer to save it.')
    : chosen.some(o => o.expected_delivery !== deliveryDate) ? t('All selected orders must match the delivery date.')
    : chosen.some(o => o.area.trim().toLowerCase() !== area.trim().toLowerCase()) ? t('All selected orders must match the delivery area.')
    : !selectedDriver ? t('Choose an available driver for this date.')
    : Number(capacityPacks)>selectedDriver.capacity ? t('Vehicle capacity exceeded.')
    : selectedPacksTotal > Number(capacityPacks) ? t('Selected packs exceed vehicle capacity.')
    : '';

  const stage = trackData?.receipt_state==='confirmed'?'delivered':trackData?.stage || 'not_dispatched';
  const inspecting = stage === 'delivered_in_inspection';
  const stepMeta = [
    { key: 'not_dispatched', label: t('Preparing dispatch'), Icon: Package },
    { key: 'on_route', label: t('On route'), Icon: Truck },
    { key: 'arrived', label: t('Arrived'), Icon: MapPin },
    inspecting
      ? { key: stage, label: t(trackData?.receipt_state==='ready'?'Delivered · awaiting confirmation':'Delivered, awaiting inspection'), Icon: Clock }
      : { key: 'delivered', label: t('Delivered'), Icon: CheckCircle2 },
  ];
  const [driver,setDriver]=useState<{name:string;available:boolean}>();
  useEffect(()=>{
    if(role!=='driver')return;
    let active=true;
    apiRequest('/driver/profile',{token}).then(p=>{if(active)setDriver(p)}).catch(()=>{});
    return ()=>{active=false};
  },[role,token]);
  const route=routes?.find(r=>r.id===driverData?.plan_id);
  const assignedStops=route?.count??0;
  const completedStops=route?.completed??0;
  function complete(p:any){return p.stops.length>0&&p.stops.every((s:any)=>s.delivered)}
  const activePlans=plans.filter(p=>!complete(p));
  const donePlans=plans.filter(complete);
  const shownPlans=screen==='completed'?donePlans:activePlans;
  const activeStop=driverData?.stops.find((s:any)=>['arrived','on_route'].includes(s.delivery_stage)&&!s.proof);
  const nextStop=driverData?.stops.find((s:any)=>!s.proof && s.delivery_stage!=='delivered_in_inspection');
  const currentIdx = stepMeta.findIndex(step => step.key === stage);

  return (
    <div className="service-workspace space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t(role==="driver"?"My delivery route":role==="supplier"?"Delivery planner":"Delivery workspace")}</h2>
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

      {role!=='driver'&&<LiveDelivery fleet={role==='supplier'}/>}
      {role==='driver'&&<DriverUpdates key={activeStop?.order_id||0} token={token}/>}
      {role === 'supplier' && <section className="fleet dispatch scroll-mt-24" id="route-editor">
        <div className="planner-tabs">
          <button aria-pressed={screen==='ready'||screen==='edit'} onClick={()=>{setScreen('ready');setErr(null);setFeedback('');}}>
            {t('Ready to assign')} · {eligibleOrders.length}</button>
          <button aria-pressed={screen==='assigned'} onClick={()=>{setSelectedPlan(activePlans[0]??null);setScreen('assigned');setFeedback('');setErr(null);}}>
            {t('Assigned routes')} · {activePlans.length}</button>
          <button aria-pressed={screen==='completed'} onClick={()=>{setSelectedPlan(donePlans[0]??null);setScreen('completed');setErr(null);setFeedback('')}}>{t('Completed routes')} · {donePlans.length}</button>
          <button aria-pressed={screen==='drivers'} onClick={()=>{setScreen('drivers');void loadSupplierData()}}>
            {t('Drivers')} · {fleet.drivers.filter(d=>d.status==='approved'&&d.available&&!d.active&&d.expires>=fleet.today&&!d.booked.includes(fleet.today)).length} {t('available')}
          </button>
          {screen==='ready' && <button className="manual-route" onClick={()=>{
            setScreen('edit');setShopSearch('');setStopConfigs(prev=>Object.fromEntries(Object.entries(prev).map(([id,c])=>[id,{...c,selected:false,priority:false}])));
            setDriverId(undefined);setCapacityPacks(undefined);setDeliveryDate('');setErr(null);
          }}>{t('Choose orders manually')}</button>}
        </div>
        {(screen==='ready'||screen==='drivers') && <FleetPanel key={screen} fleet={fleet} token={token} orders={eligibleOrders} refresh={loadSupplierData} showRoutes={screen==='ready'}
          onUse={(route,driver)=>{
            setShopSearch('');
            setDriverId(driver.id);
            setCapacityPacks(String(driver.capacity));
            selectGroup(route.area,route.date,eligibleOrders.filter(o=>route.order_ids.includes(o.order_id)));
            setScreen('edit');setErr(null);setMsg(null);
            document.getElementById('route-editor')?.scrollIntoView({block:'start'});
          }}/>}
        {screen==='edit' && <div className="route-review">
          <div className="space-y-4 min-w-0">
            <h3>{t('Review orders')}</h3>
            {initialOrder&&<p className="rounded-lg bg-amber-50 p-3">{code(initialOrder)} · {t('Check the selected order, then choose an available driver.')}</p>}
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
                <strong>{t("Incoming Orders")}</strong> {t("to assign it here.")} </div>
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
                              <span className="font-medium"> {code(o.order_id)} — {o.retailer_name}
                                <small className="block">{shopCode(o.retailer_id)}</small>
                              </span>
                            </span>
                            <span className="text-slate-500">{o.packs} {t("packs")}</span>
                          </label>
                          <OrderLink id={o.order_id}>{t("Order details")}</OrderLink>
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

          </div>
          <form onSubmit={createPlan} className="grid grid-cols-2 gap-3 content-start min-w-0">
              <h3 className="col-span-2">{t('Assign driver')}</h3>
              <div>
                <label className="block">{t('Driver & vehicle')}
                  <select className="w-full min-w-0" required value={selectedDriver?.id ?? ''} onChange={e=>{
                    const driver=available.find(d=>d.id===Number(e.target.value));
                    setDriverId(driver?.id);
                    if(driver)setCapacityPacks(String(driver.capacity));
                  }}>
                    <option value="" disabled>{t('Choose driver')}</option>
                    {available.map(d=><option key={d.id} value={d.id}>{d.name} · {t(d.vehicle)} · {d.capacity} {t('packs')}</option>)}
                  </select>
                </label>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Vehicle Capacity (packs)")}</label>
                <input required type="number" min={1} max={selectedDriver?.capacity} aria-label={t("Vehicle Capacity (packs)")} value={capacityPacks} onChange={(e) => {setDriverId(selectedDriver?.id);setCapacityPacks(e.target.value);}} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Delivery Area")}</label>
                <input required value={area} onChange={(e) => setArea(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-0.5">{t("Delivery Date")}</label>
                <input required type="date" aria-label={t("Delivery Date")} value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="w-full px-2 py-1.5 border rounded" />
              </div>
              <div className="col-span-2 flex flex-wrap items-center gap-3">
                <button type="submit" disabled={busy || !!routeProblem} aria-describedby="route-selection"
                  className="fleet-primary">
                  {t("Assign & notify driver")}
                </button>
                <div id="route-selection" role="status">
                  {chosen.length > 0 && <strong>{t('{} of {} packs selected',selectedPacksTotal,capacityPacks || 0)}</strong>}
                  {routeProblem && <p className={chosen.length ? 'text-amber-900' : 'text-slate-600'}>{routeProblem}</p>}
                </div>
              </div>
            </form>
        </div>}
        {(screen==='assigned'||screen==='completed') && <div className="assigned-grid">
          <div className="plan-list">
            {!shownPlans.length && <p>{t(screen==='completed'?'No completed routes yet.':'No assigned routes yet.')}</p>}
            {shownPlans.map(p=><button key={p.id} aria-pressed={selectedPlan?.id===p.id} disabled={busy} onClick={()=>openPlan(p.id)}>
              <strong>{code(p.id,'DLV')} · {p.area} · {p.delivery_date}</strong>
              <span>{p.driver_reference} · {t('{} stops',p.stops.length)}</span>
            </button>)}
          </div>
          {selectedPlan && shownPlans.some(p=>p.id===selectedPlan.id) ? <div className="plan-detail space-y-3">
            <h3>{selectedPlan.driver_reference} · {selectedPlan.area}</h3>
            <PinMap pin={null} route={selectedPlan.stops}/>
            {screen!=='completed' && <><div className="fleet-title">
              <small>{selectedPlan.stops.length===1?t('Shop entrance'):t('Between shops · {} km straight-line',selectedPlan.estimated_km)}</small>
              {selectedPlan.stops.length>1 ?
                <button disabled={busy} onClick={optimizePlan} className="fleet-primary">{t(optimizing?'Optimizing…':'Auto-Optimize Route')}</button>
                : <p>{t('One shop stop. No reordering needed.')}</p>}
            </div>
            {feedback && <p role="status" className="route-feedback">{feedback}</p>}
                <div className="flex gap-2">
                  <select className="flex-1 min-w-0" aria-label={t('Replacement driver')} value={newDriverRef}
                    onChange={e=>setNewDriverRef(e.target.value)}>
                    <option value="">{t('Replacement driver')}</option>
                    {fleet.drivers.filter(d=>free(d,selectedPlan.delivery_date) && d.id!==selectedPlan.driver_id &&
                      d.capacity>=selectedPlan.stops.reduce((total:number,s:{packs:number})=>total+s.packs,0))
                      .map(d=><option key={d.id} value={d.id}>{d.name} · {t(d.vehicle)} · {d.capacity}</option>)}
                  </select>
                  <button disabled={busy || !newDriverRef} onClick={updateDriver} className="service-secondary"> {t("Reassign Driver")} </button>
                </div>

                <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                  <div className="flex justify-between font-semibold text-slate-800">
                    <span>{code(selectedPlan.id,'DLV')} · {selectedPlan.routing_method === 'road_times' ? t("Road travel times") : selectedPlan.routing_method === 'manual' ? t("Dispatcher sequence") : t("Estimated route")}</span>
                    <span>{t("Capacity:")} {selectedPlan.capacity_packs} {t("packs")}</span>
                  </div>
                  <div className="space-y-1.5">
                    {(selectedPlan.stops || []).map((s: any, idx: number) => (
                      <div key={s.order_id} className="flex justify-between items-center p-2 bg-white rounded border border-slate-200">
                        <div>
                          <strong>{s.sequence}. {s.retailer_name} · <OrderLink id={s.order_id}/></strong>
                          <span className="text-slate-500 ml-2">
                            {s.packs} {t("packs")} {s.priority ? t("• Priority") : ''}
                          </span>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={busy || idx === 0}
                            onClick={() => moveStop(idx, -1)}
                            className="service-secondary"
                          > {t("Up")} </button>
                          <button
                            type="button"
                            disabled={busy || idx === selectedPlan.stops.length - 1}
                            onClick={() => moveStop(idx, 1)}
                            className="service-secondary"
                          > {t("Down")} </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
          </>}
          {screen==='completed'&&<ol>{selectedPlan.stops.map((stop:any)=><li key={stop.order_id}>✓ {stop.retailer_name} · <OrderLink id={stop.order_id}/></li>)}</ol>}
          </div> : shownPlans.length>0 && <p>{t('Select a route to review the map, reorder stops or change the driver.')}</p>}
        </div>}
      </section>}

      {role === 'driver' && (
        <div className="space-y-4">
          {driver && <div className="driver-welcome"><h3>{t('Welcome, {}',driver.name)}</h3><span>{t(driver.available?'Available for delivery':'Unavailable for new routes')}</span></div>}
          {!!routes?.length&&<section className="action-centre"><header><h2>{t('Your next steps')}</h2></header>
            <div className="task-options">{routes.filter(r=>r.count>r.completed).map(r=>
              <button key={r.id} onClick={()=>viewNotice(r.id)}><b>{r.count-r.completed}</b>{t('Remaining')} · {r.area} · {code(r.id,'DLV')}</button>)}
              {routes.every(r=>r.count===r.completed)&&<span>{t('All stops completed')}</span>}
            </div></section>}
          {routes?.some(r=>r.cash?.length)&&<section className="journal-panel cash-desk">
            <h3>{t('Cash on delivery')}</h3>
            {routes.some(r=>r.cash?.some(c=>c.needs_driver))&&<>
              <strong>{t('Confirm cash collected')} · {routes.flatMap(r=>r.cash||[]).filter(c=>c.needs_driver).length}</strong>
              <small>{t('Only confirm cash you actually received.')}</small>
              {routes.flatMap(r=>r.cash||[]).filter(c=>c.needs_driver).map(c=><OrderLink key={c.order} id={c.order}>{code(c.order)} · ৳{c.amount} · {t(c.label)}</OrderLink>)}
            </>}
            {routes.flatMap(r=>r.cash||[]).filter(c=>!c.needs_driver).map(c=><OrderLink key={c.order} id={c.order}>{code(c.order)} · {t(c.label)}</OrderLink>)}
          </section>}
          {!!routes?.length && <><h3>{t("Selected route")}</h3>
            <div className="pulse">{['Assigned','Completed','Remaining'].map((label,i)=><div key={label}>{t(label)}<strong>{route || !routes.length ? [assignedStops,completedStops,assignedStops-completedStops][i] : '…'}</strong></div>)}</div></>}
          <div aria-live="polite" className="driver-notices">
            {routes?.filter(r=>r.unread).map(r=><button key={r.id} onClick={()=>viewNotice(r.id)}>
              {t('New route')} · {r.area} · {r.date} · {t('{} stops',r.count)} — {t('View route')}
            </button>)}
          </div>
          {routes && routes.length>1 && <label className="block">{t('My routes')}
            <select className="driver-route-select" value={driverData?.plan_id ?? ''} onChange={e=>viewNotice(Number(e.target.value))}>
              {routes.map(r=><option key={r.id} value={r.id}>{r.date} · {r.area} · {t('{} stops',r.count)}</option>)}
            </select></label>}
          {driverData ? (
            <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-semibold text-slate-900"> {code(driverData.plan_id,'DLV')} · {driverData.area} · {driverData.routing_method === 'road_times' ? t("Road travel times") : driverData.routing_method === 'manual' ? t("Dispatcher sequence") : t("Estimated route")}
                  </h3>
                  <p className="text-xs text-slate-500"> {t("Driver:")} {driverData.driver_reference} {t("• Date:")} {driverData.delivery_date} • {driverData.stops?.length || 0} {t("Stop(s)")} </p>
                </div>
              </div>

              {nextStop && <div className="next-stop">
                <span>{t('Next destination')} · {nextStop.sequence}</span>
                <h3>{nextStop.retailer_name}</h3><p>{nextStop.retailer_address}</p>
                <a href={`https://www.google.com/maps/dir/?api=1&destination=${nextStop.latitude},${nextStop.longitude}&travelmode=driving`} target="_blank" rel="noreferrer">{t('Navigate to shop entrance')} ↗</a>
                <button onClick={()=>document.getElementById('drop-'+nextStop.order_id)?.scrollIntoView({block:'start'})}>{t('Review delivery')} ↓</button>
              </div>}
              <div className="driver-map">
                <PinMap pin={null} route={driverData.stops}/>
                <small>{t('Shop stops · Straight-line estimate')}</small>
              </div>
              <div className="space-y-3">
                {(driverData.stops || []).map((s: any) => (
                  <div id={"drop-"+s.order_id} key={s.order_id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3 text-xs">
                    <div className="flex flex-wrap justify-between items-start gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900"> {t("Stop #")}{s.sequence} · <OrderLink id={s.order_id}/> — {s.retailer_name}
                        </div>
                        <div className="text-slate-600">
                          {s.retailer_address || t("Address not listed")} {t("• Phone:")} {s.retailer_phone || '-'} • {s.packs} {t("packs")} </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                        {t(s.receipt_state === 'confirmed' ? 'Delivered'
                          : s.delivery_stage !== 'delivered_in_inspection' ? s.delivery_stage.replace(/_/g, ' ')
                          : s.receipt_state === 'ready' ? 'Delivered · awaiting confirmation'
                          : s.receipt_state === 'review' ? 'Review required' : 'Delivered, awaiting inspection')}
                      </span>
                    </div>

                    {s.cash_to_collect!=null && <h3>{t('Cash to collect')} · ৳{s.cash_to_collect}</h3>}
                    <OrderLink id={s.order_id}>{t("Order details & cash")}</OrderLink>
                    <ul className="driver-load">
                      {s.allocated_items.map((item:any)=><li key={item.line_id+'-'+item.product_id}>
                        <span>{item.product_name} · {item.pack_label}</span><strong>{item.allocated_units} {t('units')}</strong>
                      </li>)}
                    </ul>
                    <div className="flex flex-wrap gap-2 driver-actions">
                      {nextStop?.order_id!==s.order_id && !s.proof && <a aria-label={t("Navigate to shop entrance")+" · "+s.sequence} href={`https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}&travelmode=driving`} target="_blank" rel="noreferrer">{t("Navigate to shop entrance")}</a>}
                      {s.delivery_stage === 'not_dispatched' && <small>{t('Starting this stop requests location sharing with this shop and supplier.')}</small>}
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
                        <label className="grid gap-1">{t('Delivery code from retailer')}
                          <input name="otp" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" className="border rounded-lg p-2"/>
                        </label>
                        <div className="font-semibold text-slate-800">{t("Proof of delivery")} · {code(s.order_id)}</div>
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
            <p role="status" className="queue-empty">{t(routes?.length===0?"No routes yet. New assignments will appear here.":"Loading assigned deliveries...")}</p>
          )}
        </div>
      )}

      {role === 'retailer' && pinPanel}
      {(role === 'retailer' || role === 'supplier') && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="tracking-title" className="font-medium text-slate-800">{t("Track Order Delivery & Proof")}</h3>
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
                <option key={o.id} value={o.id}> {code(o.id)} · {o.retailer_name && role==="supplier"?o.retailer_name:o.supplier_name} · {o.items?.map((v:any)=>v.product_name).join(", ")} ({t(o.status)})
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
                <div className="font-semibold text-sm text-slate-900"> <OrderLink id={trackData.order_id}/>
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

              {role==='retailer' && <Handoff key={trackData.order_id} token={token} id={trackData.order_id}
                issue={trackData.issue_id} stage={trackData.stage} refresh={()=>trackOrderDelivery(String(trackData.order_id))}/>}
              {trackData.receipt_state==='ready'&&<OrderLink id={trackData.order_id}>{t('Confirm complete delivery')}</OrderLink>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
