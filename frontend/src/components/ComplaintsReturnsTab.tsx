import {QuantityReview} from './QuantityReview';
import {OrderLink} from './OrderSheet';
import {code} from './orderTools';
import { Worklist } from './Worklist';
import { allPages, matches } from './workspaceTools';
import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useRef, useState } from 'react';
import { MessageSquareWarning, RotateCcw, Send, CheckCircle2, AlertTriangle, Search } from 'lucide-react';
import { apiRequest,applyInvoiceAdjustment } from '../api';

function caseBadge(status: string) {
  if (['resolved', 'approved', 'completed', 'settled'].includes(status)) return 'bg-emerald-100 text-emerald-800';
  if (['escalated', 'rejected'].includes(status)) return 'bg-rose-100 text-rose-800';
  if (status === 'handed_over') return 'bg-sky-100 text-sky-800';
  return 'bg-amber-100 text-amber-800';
}

interface Props {
  focus?:string;
  orderRef?:string;
  startReturn:(order:string)=>void;
  token: string;
  role:string;
  section:'complaints'|'returns';
}

export function ComplaintsReturnsTab({ orderRef,startReturn,focus, token, role, section }: Props) {
  const { t } = useLocale();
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
  const [missingLine,selectMissing]=useState('');
  const [compRemedy,setCompRemedy]=useState('');
  const [compDesc, setCompDesc] = useState('');
  const [compLookupId, setCompLookupId] = useState('');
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
  const [reviewId, setReviewId] = useState<number | null>(null);
  const [supDecisionReason, setSupDecisionReason] = useState('');
  const [supDecisionRemedy, setSupDecisionRemedy] = useState('replacement');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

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
      setErr(e.message);
    }
  }

  const loadPage = useEffectEvent(() => {
    loadAll();
  });
  useEffect(() => {
    const initial = window.setTimeout(loadPage, 0);
    return () => clearTimeout(initial);
  }, [role, token, returns]);

  async function openComplaint(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const body: any = { description: compDesc+(compRemedy?' · '+t('Requested remedy')+' · '+t(compRemedy):'') };
      if(missingLine){
        const [line_id,product_id]=missingLine.split(':').map(Number);
        const missing=Number(new FormData(e.currentTarget as HTMLFormElement).get('missing'));
        body.shortage={line_id,product_id,missing};body.order_line_id=String(line_id);
        body.description=t('Missing items')+' · '+missing+' · '+body.description;
      }else if (compLineId) body.order_line_id = compLineId;
      const res = await apiRequest<any>(`/orders/${compOrderId}/complaints`, {
        method: 'POST',
        token,
        body: JSON.stringify(body),
      });
      selectComplaint(res);
      setCompLookupId(String(res.complaint_id));
      setCompDesc('');selectMissing('');
      setCompLineId('');
      setMsg(t("Opened Complaint #{}.", res.complaint_id));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const openFocused = useEffectEvent((id: string) => void fetchComplaint(id));
  useEffect(()=>{if(focus) openFocused(focus)},[focus]);
  async function fetchComplaint(targetId?: string) {
    const idToFetch = targetId || compLookupId;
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
      setCompLookupId(String(res.complaint_id));
    } catch (e: any) {
      setComplaint(null);
      setErr(e.message);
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
      setErr(e.message);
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
      setMsg(t("Complaint #{} marked {}.", complaint.complaint_id, status));
      await fetchComplaint(String(complaint.complaint_id));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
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
      await fetchComplaint(String(complaint.complaint_id));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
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
      setRetDamageId('');
      setMsg(t("Return Case #{} submitted.", res.id));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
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
          reason: supDecisionReason || `${decision}d by supplier`,
          remedy: decision === 'approve' ? supDecisionRemedy : undefined,
        }),
      });
      setReviewId(null);
      setMsg(t("Return #{} {}d.", caseId, decision));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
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
      loadAll();
    } catch (e: any) {
      setErr(e.message);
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
      setMsg(t("Settlement recorded for Return #{}.", caseId));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }finally{setRefunding(false)}
  }

  const selectedCompOrder = orders.find((o) => String(o.id) === compOrderId);

  function selectComplaint(row:any){
    setReplyText('');setDecisionReason('');setAdminResolution('');
    setComplaint(row);setCompLookupId(String(row.complaint_id));
    requestAnimationFrame(()=>document.getElementById('complaint-detail')?.scrollIntoView({block:'nearest'}));
  }
  function resetReview(){
    setReviewId(null);setComplaint(null);setCompLookupId('');
  }
  const list=returns?returnsList:complaintsList;
  const next=(row:any)=>{
    if(returns){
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
  const action=(r:any)=>['Review return','Record Handover','Record Settlement','Receive refund','Resolve','Review reply','Reply'].includes(next(r));
  const filterBy=(r:any,key:string)=>key==='action'?action(r):!key||r.status===key;
  const keys=returns?['','action','pending','approved','handed_over','completed','rejected']:['','action','open','escalated','resolved'];
  const visible=list.filter(r=>filterBy(r,filter) && (!remedy||(r.remedy||r.requested_remedy)===remedy) &&
    matches(query,'#'+(r.id??r.complaint_id),'#'+r.order_id,r.description,r.reason,r.product_name,r.reference,
      r.decision_reason,r.receipt_id,r.replies?.map((v:any)=>v.message).join(' ')))
    .sort((a,b)=>sort==='action'?Number(action(b))-Number(action(a)):sort==='qty'?b.quantity-a.quantity:
      sort==='replies'?b.replies.length-a.replies.length:((a.id??a.complaint_id)-(b.id??b.complaint_id))*(sort==='old'?1:-1));
  const receipt=receiptOptions.find(r=>String(r.receipt_id)===retReceiptId);
  return (
    <div className="service-workspace desk space-y-4">
      <Worklist title={returns?'Returns':'Complaints'} hint={returns?'Search case, order, receipt or product':'Search complaint, order or message'}
        query={query} search={v=>{resetReview();setQuery(v);}} refresh={loadAll} filter={filter} choose={v=>{resetReview();setFilter(v);}}
        filters={keys.map(key=>[key,key==='action'?'Needs action':key||'All',list.filter(r=>filterBy(r,key)).length])}
        sort={sort} order={setSort} sorts={[['new','Newest first'],['old','Oldest first'],['action','Needs action first'],
          returns?['qty','Highest quantity']:['replies','Most replies']]}
        rows={visible.map(r=>returns?{Case:r.id,Order:r.order_id,Receipt:r.receipt_id,Product:r.product_name,
          Quantity:r.quantity,Reason:r.reason,Requested:r.requested_remedy,Remedy:r.remedy,Status:r.status,
          Decision:r.decision_reason,Settlement:r.reference,Next:next(r)}:
          {Complaint:r.complaint_id,Order:r.order_id,Line:r.order_line_id,Opened:r.created_at,Description:r.description,
          Replies:r.replies?.length,Latest_reply:r.replies?.at(-1)?.message,Status:r.status,Next:next(r)})}>
        {returns && <select aria-label={t('Filter remedy')} value={remedy} onChange={e=>{resetReview();setRemedy(e.target.value);}}>
          <option value="">{t('All remedies')}</option>
          {['replacement','refund','credit_note'].map(v=><option key={v} value={v}>{t(v)}</option>)}
        </select>}
      </Worklist>
      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      <div>
        {!returns && <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-amber-100 text-amber-800">
              <MessageSquareWarning size={17} />
            </span>
            <h3 className="font-semibold text-slate-900 text-sm">
              {t("Complaints & Disputes (")}{complaintsList.length})
            </h3>
          </div>

          {role === 'retailer' && (
            <details className="case-new"><summary>{t('Open Complaint')}</summary><form onSubmit={openComplaint} className="space-y-2.5 text-xs p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-800">{t("Open Complaint")}</div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  required
                  value={compOrderId}
                  onChange={(e) => {
                    setCompOrderId(e.target.value);selectMissing('');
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
                  value={compLineId}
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
                <div className="grid gap-2"><label>{t('Missing items')}
                  <select className="w-full p-2 border rounded-lg" value={missingLine} onChange={e=>selectMissing(e.target.value)}>
                    <option value="">{t('No missing items')}</option>
                    {selectedCompOrder.items.flatMap((i:any)=>[
                      i.confirmed_packs>0&&<option key={i.id} value={i.id+':'+i.product_id}>{i.product_name}</option>,
                      i.replacement?.status==='approved'&&<option key={'r'+i.id} value={i.id+':'+i.replacement.product_id}>{i.replacement.product_name}</option>])}
                  </select></label>
                  {missingLine&&<label>{t('Missing units')} <input required type="number" min={1} name="missing" className="p-2 border rounded-lg"/></label>}
                </div>}
              <select value={compRemedy} onChange={e=>setCompRemedy(e.target.value)} aria-label={t('Requested remedy')}>
                <option value="">{t('Requested remedy')}</option>
                {['Refund','Replacement','Reduce invoice balance'].map(k=><option value={k} key={k}>{t(k)}</option>)}
              </select>
              <textarea
                rows={3}
                required
                placeholder={t("Describe missing items, damage, price issue, or delay...")}
                value={compDesc}
                onChange={(e) => setCompDesc(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              />
              <button type="submit" className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold">
                <Send size={13} />
                {t("Submit Complaint")}
              </button>
            </form></details>
          )}

          {/* Clickable Complaint List */}
          <div className="space-y-2 max-h-96 overflow-auto">
            {visible.map((c) => (
              <button type="button"
                key={c.complaint_id}
                onClick={() => selectComplaint(c)}
                className={`case-row w-full text-left p-3 rounded-xl border cursor-pointer flex justify-between items-start gap-2 text-xs transition ${
                  complaint?.complaint_id === c.complaint_id
                    ? 'border-emerald-600 bg-emerald-50/50 ring-1 ring-emerald-500/30'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0 pr-2 space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    {t("Complaint #")}{c.complaint_id} <span className="text-slate-500 font-normal"> · {code(c.order_id)}</span>
                  </div>
                  <div className="text-slate-600 truncate">{c.description}</div>
                  <small>{c.created_at?.slice(0,10)} · {t('{} replies',c.replies?.length??0)} · {t(next(c))}</small>
                </div>
                <span className={`px-2 py-0.5 rounded-full font-semibold whitespace-nowrap ${caseBadge(c.status)}`}>
                  {t(c.status)}
                </span>
              </button>
            ))}
            {casesReady && visible.length === 0 && (
              <div className="queue-empty">
                {t(list.length?"No matching cases":"No complaints found for this account.")}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchComplaint();
            }}
            className="flex gap-2"
          >
            <input
              required
              type="number"
              min={1} placeholder={t("Enter complaint ID")} aria-label={t("Enter complaint ID")}
              value={compLookupId}
              onChange={(e) => setCompLookupId(e.target.value)}
              className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs"
            />
            <button type="submit" className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold rounded-lg">
              <Search size={13} />
              {t("Load")}
            </button>
          </form>

          {complaint && (
            <div id="complaint-detail" className="space-y-3 text-xs">
              <div className="bg-slate-50 p-3 rounded border border-slate-200 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-sm text-slate-900"> {t("Complaint #")}{complaint.complaint_id} (<OrderLink id={complaint.order_id}/>
                    {complaint.order_line_id ? `, Line #${complaint.order_line_id}` : ''})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-200 font-medium">{t(complaint.status)}</span>
                </div>
                <div className="text-slate-700">{complaint.description}</div>
                <QuantityReview status={complaint.status} reviewing={setReviewCase} key={complaint.complaint_id} token={token} id={complaint.complaint_id} role={role} refresh={loadAll}/>
                <p className="case-next">{t('Missing goods need inspection. For received goods, request a return for a refund, credit or replacement.')}</p>
                {role==='retailer'&&<button className="service-secondary" onClick={()=>startReturn(String(complaint.order_id))}>{t('Create Return Request')}</button>}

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
                        <span className="font-medium capitalize">{d.actor_role}:</span> {t(d.status)} — {d.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {role === 'supplier' && complaint.status === 'open' && (
                <form onSubmit={postReply} className="flex gap-2">
                  <input
                    required
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={t("Reply to retailer...")}
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded"> {t("Send Reply")} </button>
                </form>
              )}

              {role === 'retailer' && complaint.status === 'open' && (
                <div className="space-y-2">
                  <input
                    value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder={t("Reason for resolution or escalation")}
                    className="w-full px-2 py-1.5 border rounded"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => retailerDecision('resolved')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
                    >
                      <CheckCircle2 size={13} />
                      {t("Mark Resolved")}
                    </button>
                    <button
                      onClick={() => retailerDecision('escalated')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold"
                    >
                      <AlertTriangle size={13} />
                      {t("Escalate to Admin")}
                    </button>
                  </div>
                </div>
              )}

              {role === 'admin' && reviewCase!==complaint.complaint_id && complaint.status === 'escalated' && (
                <form onSubmit={adminResolve} className="flex gap-2">
                  <input
                    required
                    value={adminResolution}
                    onChange={(e) => setAdminResolution(e.target.value)}
                    placeholder={t("Admin resolution reason...")}
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded"> {t("Resolve")} </button>
                </form>
              )}
            </div>
          )}
        </div>}

        {returns && role !== 'admin' && (
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-2.5">
              <span className="p-2 rounded-lg bg-sky-100 text-sky-800">
                <RotateCcw size={17} />
              </span>
              <h3 className="font-semibold text-slate-900 text-sm">
                {t("Returns & Replacements (")}{returnsList.length})
              </h3>
            </div>

            {role === 'retailer' && (
              <details open={!!orderRef} className="case-new"><summary>{t('Create Return Request')}</summary><form onSubmit={createReturn} className="space-y-2.5 text-xs p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-semibold text-slate-800">{t("Create Return Request")}</div>
                {orderRef&&!receiptOptions.some(r=>String(r.order_id)===orderRef)&&
                  <p className="case-next">{t('No returnable goods for this order. Check delivery or contact the supplier.')}</p>}
                {receiptOptions.length > 0 && (
                  <select
                    required aria-label={t("Choose receipt")} value={retReceiptId}
                    onChange={(e) => {setRetReceiptId(e.target.value);setRetQty("1");}}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">{t("Select a received delivery receipt...")}</option>
                    {receiptOptions.filter(r=>!orderRef||String(r.order_id)===orderRef).map((rc) => (
                      <option key={rc.receipt_id} value={rc.receipt_id}> {t("Receipt #")}{rc.receipt_id} {t("• Order #")}{rc.order_id} · {rc.product_name} · {t("{} remaining",rc.remaining)} </option>
                    ))}
                  </select>
                )}
                {receipt && <p className="desk-tag">{receipt.product_name} · {t('{} of {} units available to return',receipt.remaining,receipt.units)}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Qty (units)")}</label>
                    <input
                      required
                      type="number"
                      min={1}
                      placeholder={t("Qty (units)")}
                      max={receipt?.remaining} value={retQty}
                      onChange={(e) => setRetQty(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Damage ID (opt)")}</label>
                    <input
                      type="number"
                      placeholder={t("Damage ID (opt)")}
                      value={retDamageId}
                      onChange={(e) => setRetDamageId(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    placeholder={t("Reason for return")}
                    value={retReason}
                    onChange={(e) => setRetReason(e.target.value)}
                    className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  <select
                    value={retRemedy}
                    onChange={(e) => setRetRemedy(e.target.value)}
                    className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="replacement">{t("replacement")}</option>
                    <option value="refund">{t("refund")}</option>
                    <option value="credit_note">{t("credit_note")}</option>
                  </select>
                </div>
                <button type="submit" className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold">
                  <Send size={13} />
                  {t("Submit Return")}
                </button>
              </form></details>
            )}

            <div className="space-y-2.5  overflow-auto">
              {visible.map((r) => (
                <div key={r.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between items-center font-semibold text-slate-900">
                    <span> {t("Case #")}{r.id} <span className="text-slate-500 font-normal"> · <OrderLink id={r.order_id}/> {t("• Receipt #")}{r.receipt_id} {t("• Qty:")} {r.quantity} {t("units")}</span></span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${caseBadge(r.status)}`}>{t(r.status)}</span>
                  </div>
                  <strong>{r.product_name}</strong>
                  {r.adjusted&&<strong> · {t('Invoice adjusted')}</strong>}
                  {r.adjustable_invoice&&<button className="service-secondary" disabled={adjusting} onClick={async()=>{
                    setAdjusting(true);setErr(null);
                    try{
                      await applyInvoiceAdjustment(token,r.adjustable_invoice,r.id);
                      setMsg(t('Invoice adjusted'));await loadAll();
                    }catch(e:any){setErr(t(e.message))}finally{setAdjusting(false)}
                  }}>{t('Adjust invoice for this return')}</button>}
                  <p className="case-next">{t('Next step')} · {t(next(r))}</p>
                  <div className="text-slate-600"> {t("Reason:")} {r.reason} {t("• Requested:")} <strong>{t(r.requested_remedy)}</strong> {r.status !== 'pending' && <>{t("• Remedy:")} <strong>{t(r.remedy)}</strong></>}
                  </div>
                  {r.decision_reason && (
                    <div className="text-slate-600">{t("Supplier Note:")} {r.decision_reason}</div>
                  )}
                  {r.reference && (
                    <div className="text-emerald-700 font-medium">{r.remedy==='refund'?t('Refund reference'):t('Reported settlement reference')}: {r.reference}
                      {r.refund_method&&<p>{Number(r.refund_amount)>0?
                        t('Refunded')+' · '+r.refund_method+' · ৳'+Number(r.refund_amount).toFixed(2):t('Applied to balance due')}</p>}
                    </div>
                  )}
                  {role === 'supplier' && r.status === 'pending' && (
                    <div className="space-y-3">
                      <button className="service-secondary" aria-expanded={reviewId === r.id}
                        onClick={() => {
                          setReviewId(reviewId === r.id ? null : r.id);
                          setSupDecisionReason('');
                          setSupDecisionRemedy(r.requested_remedy || 'replacement');
                        }}>
                        {t(reviewId === r.id ? 'Close review' : 'Review return')}
                      </button>
                      {reviewId === r.id && <>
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
                            <option value="refund">{t("refund")}</option>
                            <option value="credit_note">{t("credit_note")}</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => supplierReturnDecision(r.id, 'approve')}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
                          > {t("Approve")} </button>
                          <button
                            onClick={() => supplierReturnDecision(r.id, 'reject')}
                            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold"
                          > {t("Reject")} </button>
                        </div>
                      </>}
                    </div>
                  )}
                  {role === 'retailer' && r.status === 'approved' && (
                    <button
                      onClick={() => recordHandover(r.id)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg font-semibold"
                    > {t("Record Handover")} </button>
                  )}
                  {role==='retailer'&&r.status==='handed_over'&&r.remedy==='refund'&&
                    <form className="space-y-2 p-3 rounded-lg bg-white" onSubmit={e=>{
                      e.preventDefault();void recordSettlement(r.id,String(new FormData(e.currentTarget).get('method')));
                    }}>
                      <strong>{t('Refund')}</strong>
                      <p>{t('The return reduces any balance due first. The rest goes back to you.')}</p>
                      <label>{t('Refund method')} <select name="method" required className="border rounded-lg p-2">
                        <option value="">{t('Choose refund method')}</option>
                        {['Cash','bKash','Nagad','Rocket','Visa','Mastercard'].map(m=><option key={m} value={m}>{t(m)}</option>)}
                      </select></label>
                      <button className="service-secondary" disabled={refunding}>{t('Receive refund')}</button>
                    </form>}
                  {role === 'retailer' && r.status === 'handed_over' && r.remedy!=='refund' && (
                    <div className="flex gap-2">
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
                        disabled={(settlementRefs[r.id]||"").trim().length<3} onClick={() => recordSettlement(r.id)}
                        className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold disabled:opacity-50"
                      > {t("Confirm received")} </button>
                    </div>
                  )}
                </div>
              ))}
              {casesReady && visible.length === 0 && (
                <div className="queue-empty">
                  {t(list.length?"No matching cases":"No return cases.")}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
