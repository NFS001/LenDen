import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api';

interface Props {
  token: string;
  role: string;
}

export function ComplaintsReturnsTab({ token, role }: Props) {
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

      const compReq = apiRequest<any[]>(compListPath, { token }).catch(() => []);
      const retReq =
        role === 'retailer' || role === 'supplier'
          ? apiRequest<any[]>(role === 'supplier' ? '/supplier/returns' : '/retailer/returns', { token }).catch(() => [])
          : Promise.resolve([]);
      const ordReq =
        role === 'retailer'
          ? apiRequest<any>('/retailer/orders?page_size=50', { token }).catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] });

      const [comps, rets, ords] = await Promise.all([compReq, retReq, ordReq]);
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
      setMsg(`Opened Complaint #${res.complaint_id}.`);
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
      setMsg('Reply posted.');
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
      setMsg(`Complaint #${complaint.complaint_id} marked ${status}.`);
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
      setMsg(`Complaint #${complaint.complaint_id} resolved by admin.`);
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
      setMsg(`Return Case #${res.id} submitted.`);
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
      setMsg(`Return #${caseId} ${decision}d.`);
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
      setMsg(`Handover recorded for Return #${caseId}.`);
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
      setMsg(`Settlement recorded for Return #${caseId}.`);
      loadAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const selectedCompOrder = orders.find((o) => String(o.id) === compOrderId);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          Features 9 &amp; 10: Complaints, Disputes &amp; Returns
        </h2>
        <button onClick={loadAll} className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs">
          Refresh
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Feature 9: Complaints */}
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <h3 className="font-medium text-slate-800">
            Feature 9: Complaints &amp; Disputes ({complaintsList.length})
          </h3>

          {role === 'retailer' && (
            <form onSubmit={openComplaint} className="space-y-2 text-xs pb-3 border-b border-slate-100">
              <div className="font-semibold text-slate-700">Open Complaint</div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  required
                  value={compOrderId}
                  onChange={(e) => {
                    setCompOrderId(e.target.value);
                    setCompLineId('');
                  }}
                  className="px-2 py-1.5 border rounded"
                >
                  <option value="">Select Order...</option>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      Order #{o.id} ({o.status})
                    </option>
                  ))}
                </select>
                <select
                  value={compLineId}
                  onChange={(e) => setCompLineId(e.target.value)}
                  className="px-2 py-1.5 border rounded"
                >
                  <option value="">All / Entire Order</option>
                  {(selectedCompOrder?.items || []).map((it: any) => (
                    <option key={it.id} value={it.id}>
                      Line #{it.id}: {it.product_name}
                    </option>
                  ))}
                </select>
              </div>
              <input
                required
                placeholder="Describe missing items, damage, price issue, or delay..."
                value={compDesc}
                onChange={(e) => setCompDesc(e.target.value)}
                className="w-full px-2 py-1.5 border rounded"
              />
              <button type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded font-medium">
                Submit Complaint
              </button>
            </form>
          )}

          {/* Clickable Complaint List */}
          <div className="space-y-1.5 max-h-48 overflow-auto">
            {complaintsList.map((c) => (
              <div
                key={c.complaint_id}
                onClick={() => {
                  setComplaint(c);
                  setCompLookupId(String(c.complaint_id));
                }}
                className={`p-2.5 rounded border cursor-pointer flex justify-between items-center text-xs ${
                  complaint?.complaint_id === c.complaint_id
                    ? 'border-emerald-500 bg-emerald-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="truncate pr-2">
                  <span className="font-semibold">Complaint #{c.complaint_id}</span> • Order #{c.order_id}
                  <div className="text-slate-500 truncate">{c.description}</div>
                </div>
                <span className="px-2 py-0.5 rounded bg-slate-100 font-medium whitespace-nowrap">
                  {c.status}
                </span>
              </div>
            ))}
            {complaintsList.length === 0 && (
              <p className="text-xs text-slate-400">No complaints found for this account.</p>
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
              placeholder="Or lookup Complaint ID"
              value={compLookupId}
              onChange={(e) => setCompLookupId(e.target.value)}
              className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
            />
            <button type="submit" className="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg">
              Load
            </button>
          </form>

          {complaint && (
            <div className="space-y-3 text-xs">
              <div className="bg-slate-50 p-3 rounded border border-slate-200 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-sm text-slate-900">
                    Complaint #{complaint.complaint_id} (Order #{complaint.order_id}
                    {complaint.order_line_id ? `, Line #${complaint.order_line_id}` : ''})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-200 font-medium">{complaint.status}</span>
                </div>
                <div className="text-slate-700">{complaint.description}</div>

                {(complaint.replies || []).length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-600">Supplier Replies:</div>
                    {complaint.replies.map((rp: any) => (
                      <div key={rp.reply_id} className="p-1.5 bg-white rounded border border-slate-200">
                        <span className="font-medium">Supplier #{rp.supplier_id}:</span> {rp.message}
                      </div>
                    ))}
                  </div>
                )}

                {(complaint.decisions || []).length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-600">Decisions:</div>
                    {complaint.decisions.map((d: any, idx: number) => (
                      <div key={idx} className="p-1.5 bg-white rounded border border-slate-200">
                        <span className="font-medium capitalize">{d.actor_role}:</span> {d.status} — {d.reason}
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
                    placeholder="Reply to retailer..."
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded">
                    Send Reply
                  </button>
                </form>
              )}

              {role === 'retailer' && complaint.status === 'open' && (
                <div className="space-y-2">
                  <input
                    value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder="Reason for resolution or escalation"
                    className="w-full px-2 py-1.5 border rounded"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => retailerDecision('resolved')}
                      className="px-3 py-1 bg-emerald-600 text-white rounded"
                    >
                      Mark Resolved
                    </button>
                    <button
                      onClick={() => retailerDecision('escalated')}
                      className="px-3 py-1 bg-amber-600 text-white rounded"
                    >
                      Escalate to Admin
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
                    placeholder="Admin resolution reason..."
                    className="flex-1 px-2 py-1.5 border rounded"
                  />
                  <button type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded">
                    Resolve
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Feature 10: Returns */}
        {role !== 'admin' && (
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">
              Feature 10: Returns &amp; Replacements ({returnsList.length})
            </h3>

            {role === 'retailer' && (
              <form onSubmit={createReturn} className="space-y-2 text-xs pb-3 border-b border-slate-100">
                <div className="font-semibold text-slate-700">Create Return Request</div>
                {receiptOptions.length > 0 && (
                  <select
                    value={retReceiptId}
                    onChange={(e) => setRetReceiptId(e.target.value)}
                    className="w-full px-2 py-1.5 border rounded"
                  >
                    <option value="">Select a received delivery receipt...</option>
                    {receiptOptions.map((rc) => (
                      <option key={rc.receipt_id} value={rc.receipt_id}>
                        Receipt #{rc.receipt_id} • Order #{rc.order_id} • Line #{rc.line_id} ({rc.units} units received)
                      </option>
                    ))}
                  </select>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <input
                    required
                    type="number"
                    placeholder="Receipt ID"
                    value={retReceiptId}
                    onChange={(e) => setRetReceiptId(e.target.value)}
                    className="px-2 py-1.5 border rounded"
                  />
                  <input
                    required
                    type="number"
                    min={1}
                    placeholder="Qty (units)"
                    value={retQty}
                    onChange={(e) => setRetQty(e.target.value)}
                    className="px-2 py-1.5 border rounded"
                  />
                  <input
                    type="number"
                    placeholder="Damage ID (opt)"
                    value={retDamageId}
                    onChange={(e) => setRetDamageId(e.target.value)}
                    className="px-2 py-1.5 border rounded"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    placeholder="Reason for return"
                    value={retReason}
                    onChange={(e) => setRetReason(e.target.value)}
                    className="px-2 py-1.5 border rounded"
                  />
                  <select
                    value={retRemedy}
                    onChange={(e) => setRetRemedy(e.target.value)}
                    className="px-2 py-1.5 border rounded"
                  >
                    <option value="replacement">replacement</option>
                    <option value="refund">refund</option>
                    <option value="credit_note">credit_note</option>
                  </select>
                </div>
                <button type="submit" className="px-3 py-1.5 bg-emerald-600 text-white rounded font-medium">
                  Submit Return
                </button>
              </form>
            )}

            {role === 'supplier' && (
              <div className="grid grid-cols-2 gap-2 text-xs pb-2 border-b border-slate-100">
                <input
                  placeholder="Decision reason"
                  value={supDecisionReason}
                  onChange={(e) => setSupDecisionReason(e.target.value)}
                  className="px-2 py-1 border rounded"
                />
                <select
                  value={supDecisionRemedy}
                  onChange={(e) => setSupDecisionRemedy(e.target.value)}
                  className="px-2 py-1 border rounded"
                >
                  <option value="replacement">replacement</option>
                  <option value="refund">refund</option>
                  <option value="credit_note">credit_note</option>
                </select>
              </div>
            )}

            <div className="space-y-2 max-h-80 overflow-auto">
              {returnsList.map((r) => (
                <div key={r.id} className="p-2.5 bg-slate-50 rounded border border-slate-200 text-xs space-y-1.5">
                  <div className="flex justify-between font-medium">
                    <span>
                      Case #{r.id} • Order #{r.order_id} • Receipt #{r.receipt_id} • Qty: {r.quantity} units
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-200">{r.status}</span>
                  </div>
                  <div className="text-slate-600">
                    Reason: {r.reason} • Requested: {r.requested_remedy} • Remedy: {r.remedy}
                  </div>
                  {r.decision_reason && (
                    <div className="text-slate-600">Supplier Note: {r.decision_reason}</div>
                  )}
                  {r.reference && (
                    <div className="text-emerald-700 font-medium">{r.settlement_mode === 'demo' ? 'Demo settlement reference' : 'Reported settlement reference'}: {r.reference}</div>
                  )}
                  {role === 'supplier' && r.status === 'pending' && (
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => supplierReturnDecision(r.id, 'approve')}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded"
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => supplierReturnDecision(r.id, 'reject')}
                        className="px-2.5 py-1 bg-red-600 text-white rounded"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                  {role === 'retailer' && r.status === 'approved' && (
                    <button
                      onClick={() => recordHandover(r.id)}
                      className="px-2.5 py-1 bg-slate-800 text-white rounded"
                    >
                      Record Handover
                    </button>
                  )}
                  {role === 'retailer' && r.status === 'handed_over' && (
                    <div className="flex gap-1.5">
                      <input
                        placeholder="Settlement ref"
                        value={settlementRefs[r.id] || ''}
                        onChange={(e) =>
                          setSettlementRefs({ ...settlementRefs, [r.id]: e.target.value })
                        }
                        className="px-2 py-1 border rounded flex-1"
                      />
                      <button
                        onClick={() => recordSettlement(r.id)}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded"
                      >
                        Record Settlement
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {returnsList.length === 0 && <p className="text-xs text-slate-400">No return cases.</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
