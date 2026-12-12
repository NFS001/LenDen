import { useEffect, useState } from 'react';
import { apiRequest } from '../api';
import type { InvoiceStatus, InvoiceView, PaymentRecordSummary } from '../api';
import {
  applyInvoiceAdjustment,
  downloadInvoicePdf,
  downloadReceiptPdf,
  fetchInvoice,
  fetchInvoices,
  fetchUnmatchedPayments,
  generateInvoice,
  issueInstalmentReceipt,
  reconcileInvoice,
} from '../api';

interface Props {
  token: string;
  role: string;
}

const STATUS_FILTERS: { key: InvoiceStatus | ''; label: string }[] = [
  { key: '', label: 'All' },
  { key: 'unpaid', label: 'Unpaid' },
  { key: 'partially_paid', label: 'Partially paid' },
  { key: 'paid', label: 'Paid' },
  { key: 'overpaid', label: 'Overpaid' },
];

const STATUS_STYLE: Record<InvoiceStatus, string> = {
  unpaid: 'bg-slate-100 text-slate-700',
  partially_paid: 'bg-amber-100 text-amber-800',
  paid: 'bg-emerald-100 text-emerald-800',
  overpaid: 'bg-sky-100 text-sky-800',
};

function money(value: string | number) {
  return `৳${Number(value).toFixed(2)}`;
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString() : '—';
}

async function savePdf(download: { blob: Blob; filename: string }) {
  const url = URL.createObjectURL(download.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = download.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function InvoicesPaymentsTab({ token, role }: Props) {
  const [invoices, setInvoices] = useState<InvoiceView[]>([]);
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [selected, setSelected] = useState<InvoiceView | null>(null);
  const [deliveredOrders, setDeliveredOrders] = useState<any[]>([]);
  const [dueDate, setDueDate] = useState('');
  const [unmatched, setUnmatched] = useState<PaymentRecordSummary[]>([]);
  const [selectedPayments, setSelectedPayments] = useState<number[]>([]);
  const [returnCaseId, setReturnCaseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadInvoices(nextStatus = status) {
    setErr(null);
    try {
      const page = await fetchInvoices(token, role, nextStatus);
      setInvoices(page.items);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function loadOrders() {
    try {
      const prefix = role === 'retailer' ? '/retailer' : '/supplier';
      const page = await apiRequest<any>(`${prefix}/orders?page_size=50`, { token });
      setDeliveredOrders(
        (page.items || []).filter((o: any) => o.delivery_stage === 'delivered_in_inspection')
      );
    } catch {
      setDeliveredOrders([]);
    }
  }

  async function loadUnmatched() {
    try {
      setUnmatched(await fetchUnmatchedPayments(token, role));
    } catch {
      setUnmatched([]);
    }
  }

  useEffect(() => {
    loadInvoices();
    loadOrders();
    if (role === 'supplier') loadUnmatched();
  }, [token, role]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await action();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function createInvoice(orderId: number) {
    await run(async () => {
      const invoice = await generateInvoice(token, role, orderId, dueDate || undefined);
      setMsg(`Invoice ${invoice.invoice_number} is ready for order #${orderId}.`);
      setSelected(invoice);
      setDueDate('');
      await loadInvoices();
    });
  }

  async function openInvoice(invoiceId: number) {
    await run(async () => {
      setSelected(await fetchInvoice(token, invoiceId));
      setSelectedPayments([]);
      if (role === 'supplier') await loadUnmatched();
    });
  }

  function refreshSelected(invoice: InvoiceView) {
    setSelected(invoice);
    const updated = invoices.map((row) =>
      row.invoice_id === invoice.invoice_id ? invoice : row
    );
    setInvoices(updated);
  }

  async function applyAdjustment() {
    if (!selected || !returnCaseId) return;
    const invoiceId = selected.invoice_id;
    await run(async () => {
      const invoice = await applyInvoiceAdjustment(token, invoiceId, Number(returnCaseId));
      refreshSelected(invoice);
      setReturnCaseId('');
      setMsg(`Return case #${returnCaseId} was applied to ${invoice.invoice_number}.`);
      await loadInvoices();
    });
  }

  async function reconcile(paymentIds: number[]) {
    if (!selected) return;
    const invoiceId = selected.invoice_id;
    await run(async () => {
      const invoice = await reconcileInvoice(token, invoiceId, paymentIds);
      refreshSelected(invoice);
      setSelectedPayments([]);
      setMsg(`Payment reconciliation updated ${invoice.invoice_number}.`);
      await Promise.all([loadInvoices(), loadUnmatched()]);
    });
  }

  async function issueReceipt(paymentId: number) {
    if (!selected) return;
    const invoiceId = selected.invoice_id;
    await run(async () => {
      const receipt = await issueInstalmentReceipt(token, invoiceId, paymentId);
      setMsg(`Receipt ${receipt.receipt_number} issued for payment #${paymentId}.`);
      refreshSelected(await fetchInvoice(token, invoiceId));
    });
  }

  function togglePayment(paymentId: number) {
    setSelectedPayments((current) =>
      current.includes(paymentId)
        ? current.filter((id) => id !== paymentId)
        : [...current, paymentId]
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          Feature 14: Invoices & Payment Reconciliation
        </h2>
        <button
          onClick={() => {
            loadInvoices();
            loadOrders();
            if (role === 'supplier') loadUnmatched();
          }}
          className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
        >
          Refresh
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
        TEST payment confirmations are shown with a TEST badge. They never reduce the balance due
        and never receive an official receipt. Only verified live payments count.
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div>
          <h3 className="font-medium text-slate-800">Generate invoice from a delivered order</h3>
          <p className="text-xs text-slate-500">
            Only orders that reached delivery inspection with confirmed receipts can be invoiced.
            Generating twice returns the same immutable invoice.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-slate-600">Due date (optional)</span>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-2 py-1.5 border border-slate-300 rounded-lg"
            />
          </label>
        </div>
        {deliveredOrders.length === 0 ? (
          <p className="text-sm text-slate-500">
            No delivered order is waiting for an invoice.
          </p>
        ) : (
          <div className="grid md:grid-cols-2 gap-2">
            {deliveredOrders.map((order) => (
              <div
                key={order.id}
                className="p-3 rounded-lg border border-slate-200 text-xs flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-sm text-slate-900">Order #{order.id}</div>
                  <div className="text-slate-500">
                    {order.items?.length || 0} lines • Total {money(order.confirmed_total || 0)}
                  </div>
                </div>
                <button
                  disabled={busy}
                  onClick={() => createInvoice(order.id)}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50"
                >
                  Generate invoice
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium text-slate-800">Invoices ({invoices.length})</h3>
          <div className="flex gap-1 text-xs">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter.key || 'all'}
                onClick={() => {
                  setStatus(filter.key);
                  loadInvoices(filter.key);
                }}
                className={`px-2.5 py-1 rounded-lg ${
                  status === filter.key
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500">No invoices for this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Invoice</th>
                  <th className="py-2 pr-3">Order</th>
                  <th className="py-2 pr-3">Counterparty</th>
                  <th className="py-2 pr-3">Net</th>
                  <th className="py-2 pr-3">Paid</th>
                  <th className="py-2 pr-3">Balance</th>
                  <th className="py-2 pr-3">Due</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((invoice) => (
                  <tr key={invoice.invoice_id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-slate-700">{invoice.invoice_number}</td>
                    <td className="py-2.5 pr-3">#{invoice.supplier_order_id}</td>
                    <td className="py-2.5 pr-3">
                      {role === 'retailer' ? invoice.supplier_name : invoice.retailer_name}
                    </td>
                    <td className="py-2.5 pr-3">{money(invoice.net_total)}</td>
                    <td className="py-2.5 pr-3">{money(invoice.paid_amount)}</td>
                    <td className="py-2.5 pr-3 font-semibold">{money(invoice.balance_due)}</td>
                    <td className="py-2.5 pr-3">{formatDate(invoice.due_date)}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded font-medium ${STATUS_STYLE[invoice.status]}`}>
                        {invoice.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        onClick={() => openInvoice(invoice.invoice_id)}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-medium text-slate-900">
                {selected.invoice_number}{' '}
                <span className={`ml-2 px-2 py-0.5 rounded text-xs font-medium ${STATUS_STYLE[selected.status]}`}>
                  {selected.status.replace('_', ' ')}
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Supplier order #{selected.supplier_order_id} • Issued {formatDate(selected.issued_at)} • Due{' '}
                {formatDate(selected.due_date)}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                disabled={busy}
                onClick={() =>
                  run(async () =>
                    savePdf(
                      await downloadInvoicePdf(token, selected.invoice_id, selected.invoice_number)
                    )
                  )
                }
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white text-xs rounded-lg disabled:opacity-50"
              >
                Download invoice PDF
              </button>
              <button
                onClick={() => setSelected(null)}
                className="px-3 py-1.5 bg-slate-100 text-slate-700 text-xs rounded-lg"
              >
                Close
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-700">Supplier</div>
              <div className="text-slate-900">{selected.supplier_name}</div>
              <div className="text-slate-500">{selected.supplier_address || '—'}</div>
              <div className="text-slate-500">TIN: {selected.supplier_tin || '—'}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-700">Retailer</div>
              <div className="text-slate-900">{selected.retailer_name}</div>
              <div className="text-slate-500">{selected.retailer_address || '—'}</div>
              <div className="text-slate-500">Area: {selected.retailer_area || 'Unknown'}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            {[
              ['Gross', selected.gross_amount],
              ['Discount', selected.discount_amount],
              ['Adjustments', selected.adjustment_total],
              ['Net total', selected.net_total],
              ['Verified paid', selected.paid_amount],
              ['Balance due', selected.balance_due],
            ].map(([label, value]) => (
              <div key={label} className="p-2.5 rounded-lg border border-slate-200">
                <div className="text-slate-500">{label}</div>
                <div className="font-semibold text-slate-900">{money(value)}</div>
              </div>
            ))}
          </div>

          <div>
            <h4 className="text-sm font-medium text-slate-800 mb-2">Invoice lines</h4>
            {selected.items.length === 0 ? (
              <p className="text-xs text-slate-500">No receipted lines.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3">Pack</th>
                    <th className="py-2 pr-3">Units</th>
                    <th className="py-2 pr-3">List price</th>
                    <th className="py-2 pr-3">Unit price</th>
                    <th className="py-2 pr-3">Discount</th>
                    <th className="py-2 text-right">Line total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 pr-3">
                        {item.product_name}
                        {item.is_replacement && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 text-[10px]">
                            replacement
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3">{item.pack_label} / {item.pack_size}</td>
                      <td className="py-2 pr-3">{item.received_units}</td>
                      <td className="py-2 pr-3">{money(item.list_pack_price)}</td>
                      <td className="py-2 pr-3">{money(item.unit_pack_price)}</td>
                      <td className="py-2 pr-3">{money(item.discount_amount)}</td>
                      <td className="py-2 text-right font-semibold">{money(item.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h4 className="text-sm font-medium text-slate-800 mb-2">Return adjustments</h4>
            {selected.adjustments.length === 0 ? (
              <p className="text-xs text-slate-500">No return adjustment applied.</p>
            ) : (
              <div className="space-y-1.5">
                {selected.adjustments.map((row) => (
                  <div
                    key={row.id}
                    className="p-2 rounded border border-slate-200 text-xs flex justify-between"
                  >
                    <span>
                      Case #{row.return_case_id} • {row.adjustment_type} •{' '}
                      {row.return_settlement_reference || 'no reference'}
                    </span>
                    <span className="font-semibold">-{money(row.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            {role === 'supplier' && (
              <div className="flex flex-wrap items-end gap-2 mt-2 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-slate-600">Completed return case ID</span>
                  <input
                    type="number"
                    min={1}
                    value={returnCaseId}
                    onChange={(e) => setReturnCaseId(e.target.value)}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <button
                  disabled={busy || !returnCaseId}
                  onClick={applyAdjustment}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50"
                >
                  Apply refund / credit note
                </button>
              </div>
            )}
          </div>

          <div>
            <h4 className="text-sm font-medium text-slate-800 mb-2">Payments</h4>
            {selected.payments.length === 0 ? (
              <p className="text-xs text-slate-500">No payment linked to this invoice.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Reference</th>
                    <th className="py-2 pr-3">Provider</th>
                    <th className="py-2 pr-3">Phase</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Confirmation</th>
                    <th className="py-2 pr-3">Receipt</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.payments.map((payment) => {
                    const live = !payment.is_test && payment.confirmation_status === 'verified';
                    return (
                      <tr key={payment.id} className={payment.is_test ? 'bg-amber-50/40' : ''}>
                        <td className="py-2 pr-3 font-mono">{payment.payment_reference}</td>
                        <td className="py-2 pr-3">{payment.provider}</td>
                        <td className="py-2 pr-3">{payment.payment_phase}</td>
                        <td className="py-2 pr-3">{money(payment.amount)}</td>
                        <td className="py-2 pr-3">
                          {payment.is_test ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              TEST — not counted
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded ${
                                live
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {payment.confirmation_status}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-slate-500">{payment.receipt_number || '—'}</td>
                        <td className="py-2 text-right">
                          {live && !payment.receipt_number && (
                            <button
                              disabled={busy}
                              onClick={() => issueReceipt(payment.id)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded disabled:opacity-50"
                            >
                              Issue receipt
                            </button>
                          )}
                          {live && payment.receipt_number && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                run(async () =>
                                  savePdf(
                                    await downloadReceiptPdf(
                                      token,
                                      selected.invoice_id,
                                      payment.id,
                                      payment.receipt_number as string
                                    )
                                  )
                                )
                              }
                              className="px-2.5 py-1 bg-slate-800 text-white rounded disabled:opacity-50"
                            >
                              Receipt PDF
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {role === 'supplier' && (
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-medium text-slate-800">
                    Unmatched verified payments ({unmatched.length})
                  </h4>
                  <p className="text-xs text-slate-500">
                    TEST confirmations are excluded from this list.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={busy || selectedPayments.length === 0}
                    onClick={() => reconcile(selectedPayments)}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs rounded-lg disabled:opacity-50"
                  >
                    Link selected
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => reconcile([])}
                    className="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg disabled:opacity-50"
                  >
                    Auto-reconcile by order
                  </button>
                </div>
              </div>
              {unmatched.length === 0 ? (
                <p className="text-xs text-slate-500">No verified payment is waiting for an invoice.</p>
              ) : (
                <div className="space-y-1.5">
                  {unmatched.map((payment) => (
                    <label
                      key={payment.id}
                      className="flex items-center justify-between gap-2 p-2 rounded border border-slate-200 text-xs"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedPayments.includes(payment.id)}
                          onChange={() => togglePayment(payment.id)}
                        />
                        <span className="font-mono">{payment.payment_reference}</span>
                        <span className="text-slate-500">
                          {payment.provider} • {payment.payment_phase} •{' '}
                          {payment.supplier_order_id ? `order #${payment.supplier_order_id}` : 'no order'}
                        </span>
                      </span>
                      <span className="font-semibold">{money(payment.amount)}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
