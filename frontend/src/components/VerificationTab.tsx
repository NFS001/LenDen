import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api';

interface VerificationTabProps {
  token: string;
  role: string;
  onVerifiedChange?: (verified: boolean) => void;
}

interface StagedFile {
  id: string;
  docType: string;
  file: File;
}

export function VerificationTab({ token, role, onVerifiedChange }: VerificationTabProps) {
  const [status, setStatus] = useState<any>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [docType, setDocType] = useState('trade_license');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Admin state
  const [queue, setQueue] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('needs_review');
  const [selectedBiz, setSelectedBiz] = useState<any>(null);
  const [decisionReason, setDecisionReason] = useState('');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadMyStatus() {
    try {
      const [s, d] = await Promise.all([
        apiRequest('/verification/status', { token }),
        apiRequest('/verification/documents', { token }),
      ]);
      setStatus(s);
      setDocs(Array.isArray(d) ? d : d.items || []);
      onVerifiedChange?.(Boolean((s as any)?.verified));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function loadAdminQueue() {
    try {
      const q = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiRequest(`/admin/verification${q}`, { token });
      setQueue(Array.isArray(res) ? res : res.items || []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    setErr(null);
    setMsg(null);
    if (role === 'admin') {
      loadAdminQueue();
    } else {
      loadMyStatus();
    }
  }, [role, token, statusFilter]);

  async function sendOtp() {
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<any>('/verification/phone/send-otp', {
        method: 'POST',
        token,
      });
      if (res.dev_code) {
        setDevOtp(res.dev_code);
        setOtpCode(res.dev_code);
        setMsg(`OTP sent. Dev verification code: ${res.dev_code}`);
      } else {
        setDevOtp(null);
        setMsg(res.message || 'OTP sent to your registered phone.');
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/verification/phone/verify-otp', {
        method: 'POST',
        token,
        body: JSON.stringify({ code: otpCode }),
      });
      setDevOtp(null);
      setOtpCode('');
      setMsg('Phone number verified successfully.');
      loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  function handleFileSelected(file: File | null) {
    if (!file) return;
    setErr(null);
    setMsg(null);
    setStagedFiles((prev) => [
      ...prev,
      { id: crypto.randomUUID(), docType, file },
    ]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removeStagedFile(id: string) {
    setStagedFiles((prev) => prev.filter((f) => f.id !== id));
  }

  async function removeDoc(docId: number) {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/verification/documents/${docId}`, {
        method: 'DELETE',
        token,
      });
      setMsg('Document removed.');
      loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function submitVerification() {
    setErr(null);
    setMsg(null);
    setSubmitting(true);
    try {
      for (const item of stagedFiles) {
        const fd = new FormData();
        fd.append('doc_type', item.docType);
        fd.append('file', item.file);
        await apiRequest('/verification/documents', {
          method: 'POST',
          token,
          body: fd,
        });
      }
      setStagedFiles([]);

      const res = await apiRequest<any>('/verification/submit', {
        method: 'POST',
        token,
      });
      const st = res.verification_status || 'submitted';
      if (st === 'approved') {
        setMsg('Automatic verification passed! Your business account is now approved.');
      } else if (st === 'needs_review') {
        setMsg(
          `Sent for administrator review${res.reason ? `: ${res.reason}` : '.'}`
        );
      } else {
        setMsg(`Verification status updated: ${st}`);
      }
      loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
      loadMyStatus();
    } finally {
      setSubmitting(false);
    }
  }

  async function inspectBusiness(id: number) {
    setErr(null);
    try {
      const res = await apiRequest(`/admin/verification/${id}`, { token });
      setSelectedBiz(res);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function downloadAdminDoc(businessId: number, docId: number, filename: string) {
    setErr(null);
    try {
      const res = await fetch(`/api/admin/verification/${businessId}/documents/${docId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setErr(e.message || 'Could not download document');
    }
  }

  async function decideBusiness(id: number, decision: 'approve' | 'reject') {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/admin/verification/${id}/decision`, {
        method: 'POST',
        token,
        body: JSON.stringify({ decision, reason: decisionReason || undefined }),
      });
      setMsg(`Business #${id} ${decision}d.`);
      setSelectedBiz(null);
      setDecisionReason('');
      loadAdminQueue();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          Feature 1: Business Verification & Onboarding
        </h2>
        <button
          onClick={role === 'admin' ? loadAdminQueue : loadMyStatus}
          className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
        >
          Refresh
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {role !== 'admin' ? (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">1. Verification Status & Phone OTP</h3>
            {status ? (
              <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <span className="text-slate-500">Status:</span>{' '}
                  <span className="font-semibold text-slate-900">{status.verification_status}</span>
                </div>
                <div>
                  <span className="text-slate-500">Verified:</span>{' '}
                  <span className="font-semibold">{status.verified ? 'Yes' : 'No'}</span>
                </div>
                <div>
                  <span className="text-slate-500">Phone Verified:</span>{' '}
                  <span className="font-semibold">{status.phone_verified ? 'Yes' : 'No'}</span>
                </div>
                <div>
                  <span className="text-slate-500">Missing Docs:</span>{' '}
                  <span className="font-semibold">
                    {(status.missing_documents || []).length > 0
                      ? status.missing_documents.join(', ')
                      : 'None'}
                  </span>
                </div>
                <div className="col-span-2 text-slate-600">
                  <span className="text-slate-500">Required Docs:</span>{' '}
                  {(status.required_documents || []).join(', ') || 'None'}
                </div>
                {status.reason && (
                  <div className="col-span-2 text-amber-800 bg-amber-50 p-2 rounded border border-amber-200">
                    <span className="font-medium">Note:</span> {status.reason}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-500">Loading...</p>
            )}

            {!status?.phone_verified && (
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={sendOtp}
                    className="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg hover:bg-slate-700"
                  >
                    Send Phone OTP
                  </button>
                  {devOtp && (
                    <span className="text-xs font-mono bg-amber-100 text-amber-900 px-2 py-1 rounded">
                      Dev OTP: {devOtp}
                    </span>
                  )}
                </div>
                <form onSubmit={verifyOtp} className="flex gap-2">
                  <input
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="Enter 6-digit OTP code"
                    className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700"
                  >
                    Verify OTP
                  </button>
                </form>
              </div>
            )}
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">2. Select Documents & Submit</h3>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                >
                  <option value="trade_license">Trade License</option>
                  <option value="tin_certificate">TIN Certificate</option>
                  <option value="nid">NID</option>
                  <option value="shop_photo">Shop Photo</option>
                  <option value="other">Other</option>
                </select>
                <label className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs rounded-lg cursor-pointer font-medium">
                  Choose File
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    disabled={submitting}
                    onChange={(e) => handleFileSelected(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={submitVerification}
                  className="px-3 py-1.5 bg-emerald-600 text-white text-xs rounded-lg hover:bg-emerald-700 font-medium disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : 'Submit for Verification'}
                </button>
              </div>
              <div className="text-[11px] text-slate-500">
                Accepted formats: PDF, JPEG, or PNG (max 5 MB). Files are uploaded when you click Submit for Verification.
              </div>
            </div>

            {stagedFiles.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="text-xs font-medium text-amber-700">
                  Ready to Submit ({stagedFiles.length})
                </div>
                {stagedFiles.map((f) => (
                  <div
                    key={f.id}
                    className="text-xs p-2 bg-amber-50 rounded border border-amber-200 flex justify-between items-center gap-2"
                  >
                    <span>
                      {f.docType} — {f.file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeStagedFile(f.id)}
                      className="text-red-600 hover:underline font-medium"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-xs font-medium text-slate-600">
                Submitted Documents ({docs.length})
              </div>
              {docs.map((d) => (
                <div
                  key={d.id}
                  className="text-xs p-2 bg-slate-50 rounded border border-slate-200 flex justify-between items-center gap-2"
                >
                  <span>
                    {d.doc_type} — {d.original_name || d.filename || d.original_filename}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500">#{d.id}</span>
                    {(!status || status.verification_status === 'pending' || status.verification_status === 'rejected') && (
                      <button
                        type="button"
                        onClick={() => removeDoc(d.id)}
                        className="text-red-600 hover:underline font-medium"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {docs.length === 0 && stagedFiles.length === 0 && (
                <p className="text-xs text-slate-400">No documents selected yet.</p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-medium text-slate-800">Admin Verification Queue ({queue.length})</h3>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2 py-1 border border-slate-300 rounded text-xs"
              >
                <option value="">All</option>
                <option value="needs_review">needs_review</option>
                <option value="pending">pending</option>
                <option value="approved">approved</option>
                <option value="rejected">rejected</option>
              </select>
            </div>
            <div className="space-y-2 max-h-96 overflow-auto">
              {queue.map((b) => (
                <div
                  key={b.id}
                  onClick={() => inspectBusiness(b.id)}
                  className="p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer flex justify-between items-center"
                >
                  <div>
                    <div className="font-medium text-sm">{b.business_name}</div>
                    <div className="text-xs text-slate-500">
                      #{b.id} • {b.role} • {b.email}
                    </div>
                  </div>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-100 font-medium">
                    {b.verification_status}
                  </span>
                </div>
              ))}
              {queue.length === 0 && <p className="text-sm text-slate-500">No businesses in this queue.</p>}
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">Inspect & Decide</h3>
            {selectedBiz ? (
              <div className="space-y-3">
                <div className="text-xs bg-slate-50 p-3 rounded border border-slate-200 space-y-1.5">
                  <div className="font-semibold text-sm text-slate-900">
                    {selectedBiz.business_name} (#{selectedBiz.id})
                  </div>
                  <div className="text-slate-600">
                    Role: {selectedBiz.role} • Status:{' '}
                    <span className="font-semibold">{selectedBiz.verification_status}</span>
                  </div>
                  <div className="text-slate-600">
                    Owner: {selectedBiz.owner_name || '-'} • Phone: {selectedBiz.phone || '-'} (
                    {selectedBiz.phone_verified ? 'Verified' : 'Unverified'})
                  </div>
                  <div className="text-slate-600">
                    Email: {selectedBiz.email} • Area: {selectedBiz.area || '-'}
                  </div>
                  <div className="text-slate-600">
                    Trade License: {selectedBiz.trade_license_no || '-'} • TIN: {selectedBiz.tin || '-'}
                  </div>
                  {selectedBiz.verification_reason && (
                    <div className="text-amber-800 bg-amber-50 p-2 rounded border border-amber-200">
                      Reason: {selectedBiz.verification_reason}
                    </div>
                  )}
                  {(selectedBiz.documents || []).length > 0 && (
                    <div className="pt-1 border-t border-slate-200 space-y-1">
                      <div className="font-semibold text-slate-700">Submitted Documents:</div>
                      {selectedBiz.documents.map((d: any) => {
                        const name = d.original_name || d.filename || d.original_filename || `document-${d.id}`;
                        return (
                          <div key={d.id} className="text-slate-600 flex justify-between items-center">
                            <span>• {d.doc_type}: {name}</span>
                            <button
                              type="button"
                              onClick={() => downloadAdminDoc(selectedBiz.id, d.id, name)}
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              Download
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                <input
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Decision reason (required for reject, optional for approve)"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                />
                <div className="flex gap-2">
                  <button
                    onClick={() => decideBusiness(selectedBiz.id, 'approve')}
                    className="px-4 py-1.5 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => decideBusiness(selectedBiz.id, 'reject')}
                    className="px-4 py-1.5 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">Select a business from the queue to inspect.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
