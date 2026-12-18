import {ComplaintPhoto} from './ComplaintPhoto';
import {reportImage} from './reportImage';
import {CaseRow} from './CaseRow';
import {caseLabel} from './caseLabel';
import {watchFinance} from './financeRefresh';
import {MissingItems} from './MissingItems';
import {missingItems,productsFor} from './missingCounts';
import {QuantityReview} from './QuantityReview';
import {OrderLink} from './OrderSheet';
import {code,money} from './orderTools';
import { Worklist } from './Worklist';
import { allPages, matches } from './workspaceTools';
import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useRef, useState } from 'react';
import { Send, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiRequest,applyInvoiceAdjustment } from '../api';

interface Props {
  focus?:string;
  orderRef?:string;
  startReturn:(order:string)=>void;
  token: string;
  role:string;
  section:'complaints'|'returns';
}

export function ComplaintsReturnsTab({ orderRef,startReturn,focus, token, role, section }: Props) {
  const { t,lang } = useLocale();
  const label=(value:string)=>caseLabel(value,t);
  // Complaints (F9)
  const returns=section==='returns';
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('');
  const [remedy,setRemedy]=useState('');
  const [sort,setSort]=useState('new');
  const [complaintsList, setComplaintsList] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [compOrderId, setCompOrderId] = useState('');
  const [compLineId, setCompLineId] = useState('');
  const [adjusting,setAdjusting]=useState(false);
  const [photoVersion,resetPhoto]=useState(0);

  const [compRemedy,setCompRemedy]=useState('');
  const [compDesc, setCompDesc] = useState('');
  const formRef=useRef<HTMLDetailsElement>(null);
  const [reviewCase,setReviewCase]=useState<number>();
  const [complaint, setComplaint] = useState<any>(null);
  const [replyText, setReplyText] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [adminResolution, setAdminResolution] = useState('');

  // Returns (F10)
  const [returnsList, setReturnsList] = useState<any[]>([]);
  const [receiptOptions, setReceiptOptions] = useState<any[]>([]);
  const [retReceiptId, setRetReceiptId] = useState('');
  const [retQty, setRetQty] = useState('1');
  const [retReason, setRetReason] = useState('');
  const [retRemedy, setRetRemedy] = useState('replacement');
  const [retDamageId, setRetDamageId] = useState('');
  const [settlementRefs, setSettlementRefs] = useState<Record<number, string>>({});
  const [casesReady, setCasesReady] = useState(false);
  const [reviewId, setReviewId] = useState<number | null>(section==="returns"&&focus?Number(focus):null);
  const [supDecisionReason, setSupDecisionReason] = useState('');
  const [supDecisionRemedy, setSupDecisionRemedy] = useState('replacement');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [saving,setSaving]=useState(false);
  const pending=useRef(false);
  async function save(action:()=>Promise<void>){
    if(pending.current)return;
    pending.current=true;setSaving(true);
    try {await action()} finally {pending.current=false;setSaving(false)}
  }

  async function loadAll() {
    setErr(null);
    try {
      const compListPath =
        role === 'supplier'
          ? '/supplier/complaints'
          : role === 'admin'
            ? '/admin/complaints'
            : '/complaints';

      if(returns){
        const [cases,receipts]=await Promise.all([
          apiRequest<any[]>(role==='supplier'?'/supplier/returns':'/retailer/returns',{token}),
          role==='retailer'?apiRequest<any[]>('/retailer/returnable-receipts',{token}):[],
        ]);
        setReturnsList(cases);
        setReceiptOptions(receipts);
        if(orderRef){
          const matches=receipts.filter(r=>String(r.order_id)===orderRef);
          if(matches.length===1)setRetReceiptId(String(matches[0].receipt_id));
        }
      }else{
        const [cases,orders]=await Promise.all([
          apiRequest<any[]>(compListPath,{token}),
          role==='retailer'?allPages('/retailer/orders',token):[],
        ]);
        setComplaintsList(cases);
        setComplaint((prev:any)=>prev?cases.find(c=>c.complaint_id===prev.complaint_id)??null:null);
        setOrders(orders);
      }
      setCasesReady(true);
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  const loadPage = useEffectEvent(() => {
    loadAll();
  });
  useEffect(() => {
    const initial = window.setTimeout(loadPage, 0);
    const stop=watchFinance(()=>loadPage());
    return () => {clearTimeout(initial);stop()};
  }, [role, token, returns]);

  async function openComplaint(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const body: any = { description: compDesc+(compRemedy?' · '+t('Requested remedy')+' · '+t(compRemedy):'') };
      const shortages=missingItems(new FormData(e.currentTarget as HTMLFormElement));
      if(shortages.length){
        body.shortages=shortages;
        if(shortages.length===1)body.order_line_id=String(shortages[0].line_id);
        body.description=t('Missing items')+' · '+shortages.reduce((sum,s)=>sum+s.missing,0)+' · '+body.description;
      }else if (compLineId) body.order_line_id = compLineId;
      body.photo=await reportImage(new FormData(e.currentTarget as HTMLFormElement).get('photo'));
      const res = await apiRequest<any>(`/orders/${compOrderId}/complaints`, {
        method: 'POST',
        token,
        body: JSON.stringify(body),
      });
      setQuery('');setFilter('');selectComplaint(res);
      if(formRef.current) formRef.current.open=false;
      resetPhoto(v=>v+1);setCompDesc('');setCompRemedy('');
      setCompLineId('');
      setMsg(t("Opened Complaint #{}.", res.complaint_id));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  const openFocused = useEffectEvent((id: string) => void fetchComplaint(id));
  useEffect(()=>{
    if(!focus)return;
    if(!returns)openFocused(focus)
  },[focus,returns]);
  useEffect(()=>{
    if(returns&&focus&&returnsList.length)document.getElementById('return-detail')?.scrollIntoView({block:'center'});
  },[focus,returns,returnsList.length]);
  async function fetchComplaint(targetId: string) {
    const idToFetch = targetId;
    if (!idToFetch) return;
    setErr(null);
    try {
      const path =
        role === 'supplier'
          ? `/supplier/complaints/${idToFetch}`
          : role === 'admin'
            ? `/admin/complaints/${idToFetch}`
            : `/complaints/${idToFetch}`;
      const res = await apiRequest<any>(path, { token });
      selectComplaint(res);
      if(formRef.current) formRef.current.open=false;
    } catch (e: any) {
      setComplaint(null);
      setErr(t(e.message));
    }
  }

  async function postReply(e: React.FormEvent) {
    e.preventDefault();
    if (!complaint) return;
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/supplier/complaints/${complaint.complaint_id}/replies`, {
        method: 'POST',
        token,
        body: JSON.stringify({ message: replyText }),
      });
      setReplyText('');
      setMsg(t("Reply posted."));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  async function retailerDecision(status: 'resolved' | 'escalated') {
    if (!complaint) return;
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/complaints/${complaint.complaint_id}/decisions`, {
        method: 'POST',
        token,
        body: JSON.stringify({ status, reason: decisionReason || status }),
      });
      setDecisionReason('');
      setMsg(t("Complaint #{} marked {}.", complaint.complaint_id, label(status)));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  async function adminResolve(e: React.FormEvent) {
    e.preventDefault();
    if (!complaint) return;
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/admin/complaints/${complaint.complaint_id}/resolution`, {
        method: 'POST',
        token,
        body: JSON.stringify({ reason: adminResolution }),
      });
      setAdminResolution('');
      setMsg(t("Complaint #{} resolved by admin.", complaint.complaint_id));

      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  const pendingReturn = useRef({ payload: '', id: '' });
  async function createReturn(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const body: any = {

        receipt_id: Number(retReceiptId),
        quantity: Number(retQty),
        reason: retReason,
        remedy: retRemedy,
      };
      if(!retReceiptId)return;
      if (retDamageId) body.damage_id = Number(retDamageId);
      const payload = JSON.stringify(body);
      if (pendingReturn.current.payload !== payload) pendingReturn.current = { payload, id: crypto.randomUUID() };
      body.request_id = pendingReturn.current.id;
      const res = await apiRequest<any>('/retailer/returns', {
        method: 'POST',
        token,
        body: JSON.stringify(body),
      });
      pendingReturn.current = { payload: '', id: '' };
      setRetReason('');setRetReceiptId('');setRetQty('1');
      setRetDamageId('');setRetRemedy('replacement');setQuery('');setRemedy('');setFilter('');setReviewId(res.id);
      if(formRef.current) formRef.current.open=false;
      setMsg(t("Return Case #{} submitted.", res.id));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  async function supplierReturnDecision(caseId: number, decision: 'approve' | 'reject') {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/supplier/returns/${caseId}/decision`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          decision,
          reason: supDecisionReason || (decision==='approve'?'Approved by supplier':'Rejected by supplier'),
          remedy: decision === 'approve' ? supDecisionRemedy : undefined,
        }),
      });
      setMsg(t(decision==='approve'?'Return #{} approved.':'Return #{} rejected.',caseId));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  async function recordHandover(caseId: number) {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/retailer/returns/${caseId}/handover`, {
        method: 'POST',
        token,
      });
      setMsg(t("Handover recorded for Return #{}.", caseId));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }
  }

  const [refunding,setRefunding]=useState(false);
  async function recordSettlement(caseId: number,method?:string) {
    setRefunding(true);
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/retailer/returns/${caseId}/settlement`, {
        method: 'POST',
        token,
        body: JSON.stringify({ method,reference:method?'REF-'+caseId+'-'+method:(settlementRefs[caseId] || '').trim() }),
      });
      setMsg(t(method?'Refund recorded for return #{}.':"Settlement recorded for Return #{}.", caseId));
      await loadAll();
    } catch (e: any) {
      setErr(t(e.message));
    }finally{setRefunding(false)}
  }

  useEffect(()=>{
    if(err)document.getElementById('case-error')?.scrollIntoView({block:'nearest'});
  },[err]);

  const selectedCompOrder = orders.find((o) => String(o.id) === compOrderId);

  function selectComplaint(row:any){
    setReplyText('');setDecisionReason('');setAdminResolution('');
    setComplaint(row);
    requestAnimationFrame(()=>document.getElementById('complaint-detail')?.previousElementSibling?.scrollIntoView({block:'start'}));
  }
  function resetReview(){
    setReviewId(null);setComplaint(null);setMsg(null);
  }
  const list=returns?returnsList:complaintsList;
  const next=(row:any)=>{
    if(returns){
      if(Number(row.refund_amount)>0)return row.refund_received_at?'Refund received':role==='retailer'?'Confirm refund received':'Refund awaiting receipt';
      if(row.adjustable_invoice)return 'Adjust invoice for this return';
      if(row.status==='pending')return role==='supplier'?'Review return':'Awaiting supplier';
      if(row.status==='approved')return role==='retailer'?'Record Handover':'Awaiting handover';
      if(row.status==='handed_over')return role==='retailer'?(row.remedy==='refund'?'Receive refund':'Record Settlement'):'Awaiting settlement';
      return row.status;
    }
    if(row.status==='escalated')return role==='admin'?'Resolve':'Awaiting admin';
    if(row.status!=='open')return row.status;
    if(row.replies?.length)return role==='retailer'?'Review reply':'Awaiting retailer';
    return role==='supplier'?'Reply':'Awaiting supplier';
  };
  const action=(r:any)=>['Adjust invoice for this return','Review return','Record Handover','Record Settlement','Receive refund','Resolve','Review reply','Reply'].includes(next(r));
  const effectiveRemedy=(r:any)=>['pending','rejected'].includes(r.status)?r.requested_remedy:r.remedy||r.requested_remedy;
  const filterBy=(r:any,key:string)=>key==='action'?action(r):!key||r.status===key;
  const keys=returns?['','action','pending','approved','handed_over','completed','rejected']:['','action','open','escalated','resolved'];
  const visible=list.filter(r=>filterBy(r,filter) && (!remedy||effectiveRemedy(r)===remedy) &&
    matches(query,code(r.order_id),label(r.status),label(effectiveRemedy(r)),'#'+(r.id??r.complaint_id),'#'+r.order_id,r.description,r.reason,r.product_name,r.reference,
      r.decision_reason,r.receipt_id,r.replies?.map((v:any)=>v.message).join(' ')))
    .sort((a,b)=>sort==='action'?Number(action(b))-Number(action(a)):sort==='qty'?b.quantity-a.quantity:
      sort==='replies'?b.replies.length-a.replies.length:((a.id??a.complaint_id)-(b.id??b.complaint_id))*(sort==='old'?1:-1));
  const receipt=receiptOptions.find(r=>String(r.receipt_id)===retReceiptId);
  return (
    <div className="service-workspace desk case-desk space-y-4">
      <Worklist empty={!list.length} title={returns?'Returns':'Complaints'} hint={returns?'Search case, order, receipt or product':'Search complaint, order or message'}
        query={query} search={v=>{resetReview();setQuery(v);}} refresh={loadAll} filter={filter} choose={v=>{resetReview();setFilter(v);}}
        filters={keys.filter(key=>!key||key===filter||list.some(r=>filterBy(r,key))).map(key=>[key,key==='action'?'Needs action':key?label(key):'All',list.filter(r=>filterBy(r,key)).length])}
        sort={sort} order={setSort} sorts={[['new','Newest first'],['old','Oldest first'],['action','Needs action first'],
          returns?['qty','Highest quantity']:['replies','Most replies']]}
        rows={visible.map(r=>returns?{Case:r.id,Order:r.order_id,Receipt:r.receipt_id,Product:r.product_name,
          Quantity:r.quantity,Reason:r.reason,Requested:r.requested_remedy,Remedy:r.remedy,Status:r.status,
          Decision:r.decision_reason,Settlement:r.reference,Next:next(r)}:
          {Complaint:r.complaint_id,Order:r.order_id,Line:r.order_line_id,Opened:r.created_at,Description:r.description,
          Replies:r.replies?.length,Latest_reply:r.replies?.at(-1)?.message,Status:r.status,Next:next(r)})}>
        {returns && <select aria-label={t('Filter remedy')} value={remedy} onChange={e=>{resetReview();setRemedy(e.target.value);}}>
          <option value="">{t('All remedies')}</option>
          {['replacement','refund','credit_note'].map(v=><option key={v} value={v}>{label(v)}</option>)}
        </select>}
      </Worklist>
      {err && <div id="case-error" role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {!casesReady && !err && <p role="status">{t('Loading…')}</p>}
      {!returns && <>
          {role === 'retailer' && casesReady && (
            <details ref={formRef} className="case-new"><summary>{t('Open Complaint')}</summary><form onSubmit={e=>{e.preventDefault();void save(()=>openComplaint(e))}} className="space-y-2.5 text-xs p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="grid grid-cols-2 gap-2">
                <select
                  required
                  aria-label={t('Order')} value={compOrderId}
                  onChange={(e) => {
                    setCompOrderId(e.target.value);
                    setCompLineId('');
                  }}
                  className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t("Select Order...")}</option>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}> {code(o.id)} ({t(o.status)})
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('Product')} value={compLineId}
                  onChange={(e) => setCompLineId(e.target.value)}
                  className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t("All / Entire Order")}</option>
                  {(selectedCompOrder?.items || []).map((it: any) => (
                    <option key={it.id} value={it.id}> {t("Line #")}{it.id}: {it.product_name}
                    </option>
                  ))}
                </select>
              </div>
              {['arrived','delivered_in_inspection'].includes(selectedCompOrder?.delivery_stage)&&
                <MissingItems key={compOrderId} products={productsFor(selectedCompOrder)}/>}
              <select value={compRemedy} onChange={e=>setCompRemedy(e.target.value)} aria-label={t('Requested remedy')}>
                <option value="">{t('Requested remedy')}</option>
                {['Refund','Replacement','Reduce invoice balance'].map(k=><option value={k} key={k}>{t(k)}</option>)}
              </select>
              <textarea
                rows={3}
                required
                placeholder={t("Describe missing items, damage, price issue, or delay...")}
                aria-label={t('Complaint details')} value={compDesc}
                onChange={(e) => setCompDesc(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              />
              <ComplaintPhoto key={compOrderId+':'+photoVersion} disabled={saving}/>
              <button disabled={saving} type="submit" className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold">
                <Send size={13} />
                {t("Submit Complaint")}
              </button>
            </form></details>
          )}
        <div className="case-list">
          {visible.map(c=>{
            const expanded=complaint?.complaint_id===c.complaint_id;
            return <article key={c.complaint_id}>
              <CaseRow row={c} expanded={expanded} next={next(c)} actionable={action(c)}
                toggle={()=>expanded?resetReview():selectComplaint(c)} />
              {expanded && <div id="complaint-detail" className="case-body space-y-3">
                <div className="space-y-3">
                  <div className="case-links"><OrderLink id={c.order_id}>{code(c.order_id)} · {t('Order details')}</OrderLink>
                    {!!c.order_line_id && <span>{t('Line #')}{c.order_line_id}</span>}
                  </div>
                  <p className="case-description">{complaint.description}</p>
                <QuantityReview status={complaint.status} reviewing={setReviewCase} key={complaint.complaint_id} token={token} id={complaint.complaint_id} role={role} refresh={loadAll}/>
                  {role==='retailer' && <details className="case-related">
                    <summary>{t('Need to return received goods?')}</summary>
                <p className="case-next">{t('Missing goods need inspection. For received goods, request a return for a refund, credit or replacement.')}</p>
                <button className="service-secondary" onClick={()=>startReturn(String(complaint.order_id))}>{t('Create Return Request')}</button>
                  </details>}
                {(complaint.replies || []).length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-600">{t("Supplier Replies:")}</div>
                    {complaint.replies.map((rp: any) => (
                      <div key={rp.reply_id} className="p-1.5 bg-white rounded border border-slate-200">
                        <span className="font-medium">{t("Supplier #")}{rp.supplier_id}:</span> {rp.message}
                      </div>
                    ))}
                  </div>
                )}

                {(complaint.decisions || []).length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-600">{t("Decisions:")}</div>
                    {complaint.decisions.map((d: any, idx: number) => (
                      <div key={idx} className="p-1.5 bg-white rounded border border-slate-200">
                        <span className="font-medium capitalize">{t(d.actor_role)}:</span> {label(d.status)} — {d.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {role === 'supplier' && complaint.status === 'open' && (
                <form onSubmit={e=>{e.preventDefault();void save(()=>postReply(e))}} className="flex gap-2">
                  <input
                    required
                    aria-label={t('Reply to retailer...')} value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={t("Reply to retailer...")}
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button disabled={saving} type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded"> {t("Send Reply")} </button>
                </form>
              )}

              {role === 'retailer' && reviewCase!==complaint.complaint_id && complaint.status === 'open' && (
                <div className="space-y-2">
                  <input
                    aria-label={t('Reason for resolution or escalation')} value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder={t("Reason for resolution or escalation")}
                    className="w-full px-2 py-1.5 border rounded"
                  />
                  <div className="flex gap-2">
                    <button
                      disabled={saving} onClick={()=>void save(()=>retailerDecision('resolved'))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
                    >
                      <CheckCircle2 size={13} />
                      {t("Close without adjustment")}
                    </button>
                    <button
                      disabled={saving} onClick={()=>void save(()=>retailerDecision('escalated'))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold"
                    >
                      <AlertTriangle size={13} />
                      {t("Escalate to Admin")}
                    </button>
                  </div>
                </div>
              )}

              {role === 'admin' && reviewCase!==complaint.complaint_id && complaint.status === 'escalated' && (
                <form onSubmit={e=>{e.preventDefault();void save(()=>adminResolve(e))}} className="flex gap-2">
                  <input
                    required
                    aria-label={t('Admin resolution reason...')} value={adminResolution}
                    onChange={(e) => setAdminResolution(e.target.value)}
                    placeholder={t("Admin resolution reason...")}
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button disabled={saving} type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded"> {t("Resolve")} </button>
                </form>
              )}
              </div>}
            </article>
          })}
        </div>
      </>}
      {returns && role!=='admin' && <>
            {role === 'retailer' && casesReady && (
              <details ref={formRef} open={!!orderRef} className="case-new"><summary>{t('Create Return Request')}</summary><form onSubmit={e=>{e.preventDefault();void save(()=>createReturn(e))}} className="space-y-2.5 text-xs p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                {orderRef&&!receiptOptions.some(r=>String(r.order_id)===orderRef)&&
                  <p className="case-next">{t('No returnable goods for this order. Check delivery or contact the supplier.')}</p>}
                {receiptOptions.some(r=>!orderRef||String(r.order_id)===orderRef) && <>
                  <select
                    required aria-label={t("Choose receipt")} value={retReceiptId}
                    onChange={(e) => {setRetReceiptId(e.target.value);setRetQty("1");setRetDamageId('');}}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">{t("Select a received delivery receipt...")}</option>
                    {receiptOptions.filter(r=>!orderRef||String(r.order_id)===orderRef).map((rc) => (
                      <option key={rc.receipt_id} value={rc.receipt_id}> {t("Receipt #")}{rc.receipt_id} {t("• Order #")}{rc.order_id} · {rc.product_name} · {t("{} remaining",rc.remaining)} </option>
                    ))}
                  </select>
                {receipt && <p className="desk-tag">{receipt.product_name} · {t('{} of {} units available to return',receipt.remaining,receipt.units)}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Qty (units)")}</label>
                    <input
                      required
                      type="number"
                      min={1}
                      placeholder={t("Qty (units)")}
                      max={receipt?.remaining} aria-label={t('Qty (units)')} value={retQty}
                      onChange={(e) => setRetQty(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Damage ID (opt)")}</label>
                    <input
                      type="number"
                      placeholder={t("Damage ID (opt)")}
                      aria-label={t('Damage ID (opt)')} value={retDamageId}
                      onChange={(e) => setRetDamageId(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    placeholder={t("Reason for return")}
                    aria-label={t('Reason for return')} value={retReason}
                    onChange={(e) => setRetReason(e.target.value)}
                    className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  <select
                    aria-label={t('Requested remedy')} value={retRemedy}
                    onChange={(e) => setRetRemedy(e.target.value)}
                    className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="replacement">{label('replacement')}</option>
                    <option value="refund">{label('refund')}</option>
                    <option value="credit_note">{label('credit_note')}</option>
                  </select>
                </div>
                <button disabled={saving} type="submit" className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold">
                  <Send size={13} />
                  {t("Submit Return")}
                </button>
              </>}
                {!orderRef&&!receiptOptions.length&&<p>{t('No received items available to return.')}</p>}
              </form></details>
            )}
        <div className="case-list">
          {visible.map(r=>{
            const expanded=reviewId===r.id;
            return <article key={r.id}>
              <CaseRow row={r} isReturn expanded={expanded} next={next(r)} actionable={action(r)}
                toggle={()=>{
                  setReviewId(expanded?null:r.id);
                  setMsg(null);
                  if(!expanded)requestAnimationFrame(()=>document.getElementById('return-detail')?.previousElementSibling?.scrollIntoView({block:'start'}));
                  setSupDecisionReason('');
                  setSupDecisionRemedy(r.requested_remedy||'replacement');
                }}/>
              {expanded && <div id="return-detail" className="case-body space-y-3">
                <div className="case-links"><OrderLink id={r.order_id}>{code(r.order_id)} · {t('Order details')}</OrderLink>
                  <span>{t('Receipt #')}{r.receipt_id}</span>
                  {(r.adjusted||r.adjustable_invoice)&&<OrderLink invoice id={r.order_id}>{t('View invoice')}</OrderLink>}</div>
                <dl className="case-facts">
                  <div><dt>{t('Reason for return')}</dt><dd>{r.reason || '—'}</dd></div>
                  <div><dt>{t('Requested remedy')}</dt><dd>{label(r.requested_remedy)}</dd></div>
                  {r.remedy && !['pending','rejected'].includes(r.status) && <div><dt>{t('Approved remedy')}</dt><dd>{label(r.remedy)}</dd></div>}
                  {r.decision_reason && <div><dt>{t('Decision reason')}</dt><dd>{['Approved by supplier','Rejected by supplier'].includes(r.decision_reason)?t(r.decision_reason):r.decision_reason}</dd></div>}
                </dl>
                  {Number(r.refund_amount)>0&&<div className="refund-track">
                    <strong>{t(r.refund_received_at?'Refund received':'Refund processed')}</strong>
                    {role==='retailer'&&!r.refund_received_at&&<button className="service-secondary" disabled={saving}
                      onClick={()=>void save(async()=>{
                        if(!window.confirm(t('Confirm this transaction?')+' '+money(r.refund_amount,lang==='bn')))return;
                        await apiRequest('/retailer/returns/'+r.id+'/refund-received',{token,method:'POST'});
                        window.dispatchEvent(new Event('lenden-finance'));await loadAll();
                      })}>{t('Confirm refund received')}</button>}
                  </div>}
                  {r.reference && (
                    <div className="text-emerald-700 font-medium">{r.remedy==='refund'?t('Refund reference'):t('Reported settlement reference')}: {r.reference}
                      {r.refund_method&&<p>{Number(r.refund_amount)>0?
                        t('Refunded')+' · '+r.refund_method+' · '+money(r.refund_amount,lang==='bn'):t('Applied to balance due')}</p>}
                    </div>
                  )}
                  {role === 'supplier' && r.status === 'pending' && (
                    <div className="space-y-3">
                        <div className="grid sm:grid-cols-2 gap-2 text-xs pb-2 border-b border-slate-100">
                          <input
                            aria-label={t("Decision reason")} placeholder={t("Decision reason")}
                            value={supDecisionReason}
                            onChange={(e) => setSupDecisionReason(e.target.value)}
                            className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
                          />
                          <select
                            aria-label={t("Remedy")} value={supDecisionRemedy}
                            onChange={(e) => setSupDecisionRemedy(e.target.value)}
                            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="replacement">{t("Replacement")}</option>
                            <option value="refund">{label('refund')}</option>
                            <option value="credit_note">{label('credit_note')}</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <button
                            disabled={saving} onClick={()=>void save(()=>supplierReturnDecision(r.id, 'approve'))}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
                          > {t("Approve")} </button>
                          <button
                            disabled={saving} onClick={()=>void save(()=>supplierReturnDecision(r.id, 'reject'))}
                            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold"
                          > {t("Reject")} </button>
                        </div>
                    </div>
                  )}
                  {role === 'retailer' && r.status === 'approved' && (
                    <button
                      disabled={saving} onClick={()=>void save(()=>recordHandover(r.id))}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg font-semibold"
                    > {t("Record Handover")} </button>
                  )}
                  {role==='retailer'&&r.status==='handed_over'&&r.remedy==='refund'&&
                    <form className="refund-choice" onSubmit={e=>{
                      e.preventDefault();void recordSettlement(r.id,String(new FormData(e.currentTarget).get('method')));
                    }}>
                      <strong>{t('Refund')}</strong>
                      <p>{t('The return reduces any balance due first. The rest goes back to you.')}</p>
                      <label>{t('Refund method')} <select name="method" required className="border rounded-lg p-2">
                        <option value="">{t('Choose refund method')}</option>
                        {['Cash','bKash','Nagad','Rocket','Visa','Mastercard'].map(m=><option key={m} value={m}>{t(m)}</option>)}
                      </select></label>
                      <button className="desk-primary" disabled={refunding}>{t('Receive refund')}</button>
                    </form>}
                  {role === 'retailer' && r.status === 'handed_over' && r.remedy!=='refund' && (
                    <div className="grid gap-2">
                      <p className="text-sm">{t("After you receive the refund, credit or replacement, enter the number on the supplier’s receipt, credit note or payment message. Ask the supplier if you cannot find it.")}</p>
                      <input
                        aria-label={t("Return receipt or transaction number")} placeholder={t("Receipt or transaction number")}
                        value={settlementRefs[r.id] || ''}
                        onChange={(e) =>
                          setSettlementRefs({ ...settlementRefs, [r.id]: e.target.value })
                        }
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white flex-1"
                      />
                      <button
                        disabled={refunding||(settlementRefs[r.id]||"").trim().length<3} onClick={() => recordSettlement(r.id)}
                        className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold disabled:opacity-50"
                      > {t("Confirm received")} </button>
                    </div>
                  )}
                  {r.adjusted&&<strong> · {t('Invoice adjusted')}</strong>}
                  {r.adjustable_invoice&&<button className="service-secondary" disabled={adjusting} onClick={async()=>{
                    setAdjusting(true);setErr(null);
                    try{
                      await applyInvoiceAdjustment(token,r.adjustable_invoice,r.id);
                      setMsg(t('Invoice adjusted'));await loadAll();
                    }catch(e:any){setErr(t(e.message))}finally{setAdjusting(false)}
                  }}>{t('Adjust invoice for this return')}</button>}
              </div>}
            </article>
          })}
        </div>
      </>}
      {casesReady && !visible.length && !err && <div className="queue-empty">
        {list.length?<><p>{t('No matching cases')}</p>
          <button className="service-secondary" onClick={()=>{setFilter('');setQuery('');setRemedy('')}}>{t('Clear filters')}</button></>:
          t(returns?'No return cases.':'No complaints found for this account.')}
      </div>}
    </div>
  );
}
