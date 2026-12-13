import { useLocale } from '../locale';
import { useEffect, useRef, useState } from 'react';
import { MessageSquareWarning, RotateCcw, RefreshCw, Send, CheckCircle2, AlertTriangle, Search } from 'lucide-react';
import { apiRequest } from '../api';

function caseBadge(status: string) {
  if (['resolved', 'approved', 'completed', 'settled'].includes(status)) return 'bg-emerald-100 text-emerald-800';
  if (['escalated', 'rejected'].includes(status)) return 'bg-rose-100 text-rose-800';
  if (status === 'handed_over') return 'bg-sky-100 text-sky-800';
  return 'bg-amber-100 text-amber-800';
}

interface Props {
  token: string;
  role: string;
}

export function ComplaintsReturnsTab({ token, role }: Props) {
  const { t } = useLocale();
  // Complaints (F9)
  const [complaintsList, setComplaintsList] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [compOrderId, setCompOrderId] = useState('');
  const [compLineId, setCompLineId] = useState('');
  const [compDesc, setCompDesc] = useState('');
  const [compLookupId, setCompLookupId] = useState('');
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

      const compReq = apiRequest<any[]>(compListPath, { token });
      const retReq =
        role === 'retailer' || role === 'supplier'
          ? apiRequest<any[]>(role === 'supplier' ? '/supplier/returns' : '/retailer/returns', { token })
          : Promise.resolve([]);
      const ordReq =
        role === 'retailer'
          ? apiRequest<any>('/retailer/orders?page_size=50', { token }).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] });

      const [comps, rets, ords] = await Promise.all([compReq, retReq, ordReq]);
      setCasesReady(true);
      setComplaintsList(Array.isArray(comps) ? comps : []);
      setReturnsList(Array.isArray(rets) ? rets : []);
      const ordItems = ords.items || [];
      setOrders(ordItems);

      if (role === 'retailer' && ordItems.length > 0) {
        const deliveredOrders = ordItems.filter((o: any) => o.status === 'delivered');
        const allReceipts = await Promise.all(
          deliveredOrders.map((o: any) =>
            apiRequest<any[]>(`/retailer/orders/${o.id}/receipts`, { token })
              .then((rows) => rows.map((r) => ({ ...r, order_id: o.id })))
              .catch(() => [])
          )
        );
        setReceiptOptions(allReceipts.flat());
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadAll();
  }, [role, token]);

  async function openComplaint(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const body: any = { description: compDesc };
      if (compLineId) body.order_line_id = compLineId;
      const res = await apiRequest<any>(`/orders/${compOrderId}/complaints`, {
        method: 'POST',
        token,
        body: JSON.stringify(body),
      });
      setComplaint(res);
      setCompLookupId(String(res.complaint_id));
      setCompDesc('');
      setCompLineId('');
      setMsg(t("Opened Complaint #{}.", res.complaint_id));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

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
      setComplaint(res);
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
      fetchComplaint(String(complaint.complaint_id));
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
      setRetReason('');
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

  async function recordSettlement(caseId: number) {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/retailer/returns/${caseId}/settlement`, {
        method: 'POST',
        token,
        body: JSON.stringify({ reference: (settlementRefs[caseId] || '').trim() }),
      });
      setMsg(t("Settlement recorded for Return #{}.", caseId));
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const selectedCompOrder = orders.find((o) => String(o.id) === compOrderId);

  return (
    <div className="service-workspace space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">{t("Complaints & returns")}</h2>
        <button
          onClick={loadAll}
          className="service-secondary"
        >
          <RefreshCw size={14} />
          {t("Refresh")}
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Complaints */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-amber-100 text-amber-800">
              <MessageSquareWarning size={17} />
            </span>
            <h3 className="font-semibold text-slate-900 text-sm">
              {t("Complaints & Disputes (")}{complaintsList.length})
            </h3>
          </div>

          {role === 'retailer' && (
            <form onSubmit={openComplaint} className="space-y-2.5 text-xs p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-800">{t("Open Complaint")}</div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  required
                  value={compOrderId}
                  onChange={(e) => {
                    setCompOrderId(e.target.value);
                    setCompLineId('');
                  }}
                  className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t("Select Order...")}</option>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}> {t("Order #")}{o.id} ({t(o.status)})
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
            </form>
          )}

          {/* Clickable Complaint List */}
          <div className="space-y-2 max-h-52 overflow-auto">
            {complaintsList.map((c) => (
              <div
                key={c.complaint_id}
                onClick={() => {
                  setComplaint(c);
                  setCompLookupId(String(c.complaint_id));
                }}
                className={`p-3 rounded-xl border cursor-pointer flex justify-between items-start gap-2 text-xs transition ${
                  complaint?.complaint_id === c.complaint_id
                    ? 'border-emerald-600 bg-emerald-50/50 ring-1 ring-emerald-500/30'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0 pr-2 space-y-0.5">
                  <div className="font-semibold text-slate-900">
                    {t("Complaint #")}{c.complaint_id} <span className="text-slate-500 font-normal">{t("• Order #")}{c.order_id}</span>
                  </div>
                  <div className="text-slate-600 truncate">{c.description}</div>
                </div>
                <span className={`px-2 py-0.5 rounded-full font-semibold whitespace-nowrap ${caseBadge(c.status)}`}>
                  {t(c.status)}
                </span>
              </div>
            ))}
            {casesReady && complaintsList.length === 0 && (
              <div className="queue-empty">
                {t("No complaints found for this account.")}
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
            <div className="space-y-3 text-xs">
              <div className="bg-slate-50 p-3 rounded border border-slate-200 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-sm text-slate-900"> {t("Complaint #")}{complaint.complaint_id} {t("(Order #")}{complaint.order_id}
                    {complaint.order_line_id ? `, Line #${complaint.order_line_id}` : ''})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-200 font-medium">{t(complaint.status)}</span>
                </div>
                <div className="text-slate-700">{complaint.description}</div>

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

              {role === 'admin' && complaint.status === 'escalated' && (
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
        </div>

        {/* Returns */}
        {role !== 'admin' && (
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
              <form onSubmit={createReturn} className="space-y-2.5 text-xs p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-semibold text-slate-800">{t("Create Return Request")}</div>
                {receiptOptions.length > 0 && (
                  <select
                    value={retReceiptId}
                    onChange={(e) => setRetReceiptId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">{t("Select a received delivery receipt...")}</option>
                    {receiptOptions.map((rc) => (
                      <option key={rc.receipt_id} value={rc.receipt_id}> {t("Receipt #")}{rc.receipt_id} {t("• Order #")}{rc.order_id} {t("• Line #")}{rc.line_id} ({rc.units} {t("units received)")} </option>
                    ))}
                  </select>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Receipt ID")}</label>
                    <input
                      required
                      type="number"
                      placeholder={t("Receipt ID")}
                      value={retReceiptId}
                      onChange={(e) => setRetReceiptId(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">{t("Qty (units)")}</label>
                    <input
                      required
                      type="number"
                      min={1}
                      placeholder={t("Qty (units)")}
                      value={retQty}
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
              </form>
            )}

            <div className="space-y-2.5 max-h-80 overflow-auto">
              {returnsList.map((r) => (
                <div key={r.id} className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between items-center font-semibold text-slate-900">
                    <span> {t("Case #")}{r.id} <span className="text-slate-500 font-normal">{t("• Order #")}{r.order_id} {t("• Receipt #")}{r.receipt_id} {t("• Qty:")} {r.quantity} {t("units")}</span></span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${caseBadge(r.status)}`}>{t(r.status)}</span>
                  </div>
                  <div className="text-slate-600"> {t("Reason:")} {r.reason} {t("• Requested:")} <strong>{t(r.requested_remedy)}</strong> {r.status !== 'pending' && <>{t("• Remedy:")} <strong>{t(r.remedy)}</strong></>}
                  </div>
                  {r.decision_reason && (
                    <div className="text-slate-600">{t("Supplier Note:")} {r.decision_reason}</div>
                  )}
                  {r.reference && (
                    <div className="text-emerald-700 font-medium">{r.settlement_mode === 'demo' ? t("Demo settlement reference") : t("Reported settlement reference")}: {r.reference}</div>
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
                  {role === 'retailer' && r.status === 'handed_over' && (
                    <div className="flex gap-2">
                      <input
                        placeholder={t("Settlement ref")}
                        value={settlementRefs[r.id] || ''}
                        onChange={(e) =>
                          setSettlementRefs({ ...settlementRefs, [r.id]: e.target.value })
                        }
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white flex-1"
                      />
                      <button
                        onClick={() => recordSettlement(r.id)}
                        className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-semibold"
                      > {t("Record Settlement")} </button>
                    </div>
                  )}
                </div>
              ))}
              {casesReady && returnsList.length === 0 && (
                <div className="queue-empty">
                  {t("No return cases.")}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
