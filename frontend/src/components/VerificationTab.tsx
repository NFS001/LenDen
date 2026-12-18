import { FaceSuccess } from './FaceSuccess';
import { NidComparison } from './NidComparison';
import { Store, BadgeCheck, CheckCircle2, Clock, AlertCircle, Phone, FileCheck2, ScanFace } from 'lucide-react';
import { useLocale } from '../locale';
import { useEffectEvent, useEffect, useRef, useState } from 'react';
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
  const { t } = useLocale();
  const [status, setStatus] = useState<any>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [docType, setDocType] = useState('trade_license');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Admin state
  const [queueReady, setQueueReady] = useState(false);
  const inspectionRequest = useRef(0);
  const queueRequest = useRef(0);
  const [queue, setQueue] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('needs_review');
  const [selectedBiz, setSelectedBiz] = useState<any>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [issuerMethod, setIssuerMethod] = useState('');
  const [issuerResult, setIssuerResult] = useState('');
  const [permanentReject, setPermanentReject] = useState(false);
  const [linkOwnerId, setLinkOwnerId] = useState('');
  const [staff, setStaff] = useState<any[]>([]);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [staffConfirmOtp, setStaffConfirmOtp] = useState('');
  const [profileEdit, setProfileEdit] = useState({ business_name: '', owner_name: '', trade_license_no: '', tin: '', phone: '', address: '', area: '' });
  const [renewalEdit, setRenewalEdit] = useState({ business_name: '', trade_license_no: '', tin: '', phone: '', address: '', area: '' });
  const [renewalOtp, setRenewalOtp] = useState('');

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hostedAttempt = useRef({expires: 0, previousReceipt: ''});
  const [ekycLaunchUrl, setEkycLaunchUrl] = useState<string | null>(null);

  async function loadMyStatus() {
    try {
      const [s, d] = await Promise.all([
        apiRequest('/verification/status', { token }),
        apiRequest('/verification/documents', { token }),
      ]);
      if (!status && !s.proprietor) setDocType('authorization');
      setStatus(s);
      if (s.verified && s.proprietor) setStaff(await apiRequest<any[]>('/verification/staff', { token }));
      setDocs(Array.isArray(d) ? d : d.items || []);
      onVerifiedChange?.(Boolean((s as any)?.verified));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function changeStaff(id: number, active: boolean, pricing: boolean) {
    try {
      await apiRequest(`/verification/staff/${id}?active=${active}&allow_pricing=${pricing}`, { token, method: 'PUT' });
      await loadMyStatus();
    } catch (error) { setErr(error instanceof Error ? error.message : t("Could not update staff access.")); }
  }

  async function loadAdminQueue() {
    const request = ++queueRequest.current;
    setQueueReady(false);
    try {
      const q = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '?status=';
      const res = await apiRequest(`/admin/verification${q}`, { token });
      if (request !== queueRequest.current) return;
      setQueueReady(true);
      setQueue(Array.isArray(res) ? res : res.items || []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const refreshVerification = useEffectEvent(() => {
    setErr(null);
    setMsg(null);
    if (role === 'admin') {
      loadAdminQueue();
    } else {
      loadMyStatus();
    }
  });
  useEffect(() => {
    const initial = window.setTimeout(refreshVerification, 0);
    return () => clearTimeout(initial);
  }, [role, token, statusFilter]);

  const poll = useEffectEvent(() => {
      if (Date.now() >= hostedAttempt.current.expires) {
        setEkycLaunchUrl(null);
        setMsg(t('This identity session expired. Start a fresh capture.'));
      }
      loadMyStatus();
  });
  useEffect(() => {
    if (!ekycLaunchUrl || status?.identity_passed) return;
    const interval = window.setInterval(poll, 2000);
    window.addEventListener('focus', poll);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', poll);
    };
  }, [ekycLaunchUrl, status?.identity_passed]);

  const checkHostedResult = useEffectEvent(() => {
    if (!ekycLaunchUrl) return;
    if (status?.identity_passed) {
      setEkycLaunchUrl(null);
      setMsg(t("Live identity verification passed."));
      return;
    }
    const latest = status?.receipts?.[0];
    if (latest && latest.reference !== hostedAttempt.current.previousReceipt) {
      setEkycLaunchUrl(null);
      setMsg(t(latest.outcome === 'face_mismatch'
        ? 'The provider reported a face mismatch. Start a fresh capture.'
        : 'The provider could not complete the check. Please retry.'));
    }
  });
  useEffect(() => {
    const initial = window.setTimeout(checkHostedResult, 0);
    return () => clearTimeout(initial);
  }, [status, ekycLaunchUrl]);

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
        setMsg(t("Verification code {}", res.dev_code));
      } else {
        setDevOtp(null);
        setMsg(res.message || t("OTP sent to your registered phone."));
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
      setMsg(t("Phone number verified successfully."));
      loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const [reading,setReading]=useState(false);
  const [licence,setLicence]=useState<{business_name:string;trade_license_no:string}>();
  async function readLicence(file:File){
    setReading(true);
    const existing={business_name:status?.business_name||'',trade_license_no:status?.trade_license_no||''};
    try{
      const fields=await (await import('./licenceScan')).scanLicence(file);
      setLicence({business_name:fields.business_name||existing.business_name,trade_license_no:fields.trade_license_no||existing.trade_license_no});
      setMsg(t(fields.business_name && fields.trade_license_no?'Check the name and number below. An administrator will verify the licence.':'Check the details below. Your licence needs manual review.'));
    }catch{setLicence(existing);setMsg(t('Enter the details below. Your licence needs manual review.'))}
    finally{setReading(false)}
  }
  function handleFileSelected(file: File | null, docTypeOverride=docType) {
    const docType=docTypeOverride;
    if (!file) return;
    setErr(null);
    setMsg(null);
    if(docType==='trade_license' && !status?.verified && status?.proprietor)void readLicence(file);
    setStagedFiles((prev) => [
      ...prev.filter(item=>docType!=='trade_license'||item.docType!==docType),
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
      setMsg(t("Document removed."));
      loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const renewal = status?.verified && status.proprietor &&
    Boolean(status.pending_identity_update?.trade_license_no || status.pending_identity_update?.tin);
  const primaryLicence=status?.proprietor&&!status?.verified;
  const canSubmit = status && !status.permanently_rejected &&
    (renewal || ['pending', 'rejected'].includes(status.verification_status));

  async function submitVerification() {
    setErr(null);
    setMsg(null);
    setSubmitting(true);
    try {
      if(licence && stagedFiles.some(item=>item.docType==='trade_license')){
        const changes=Object.fromEntries(Object.entries(licence).filter(([key,value])=>value.trim() && value!==status[key]));
        if(Object.keys(changes).length)await apiRequest('/verification/profile',{token,method:'PATCH',body:JSON.stringify(changes)});
      }
      for (const item of stagedFiles) {
        const fd = new FormData();
        fd.append('doc_type', item.docType);
        fd.append('file', item.file);
        await apiRequest(renewal ? '/verification/business-identity/documents' : '/verification/documents', {
          method: 'POST',
          token,
          body: fd,
        });
        setStagedFiles(prev => prev.filter(entry => entry.id !== item.id));
      }
      if (renewal) {
        setMsg(t('Renewal documents submitted.'));
        await loadMyStatus();
        return;
      }

      const res = await apiRequest<any>('/verification/submit', {
        method: 'POST',
        token,
      });
      const st = res.verification_status || 'submitted';
      if (st === 'approved') {
        setMsg(status?.mode === 'demo' ? t("Verification complete. Trading enabled.") : t("Your business is approved."));
      } else if (st === 'needs_review') {
        setMsg(
          t("Sent for administrator review{}", res.reason ? `: ${res.reason}` : '.')
        );
      } else {
        setMsg(t("Verification status updated: {}", st));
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
    const request = ++inspectionRequest.current;
    setSelectedBiz(null);setIssuerMethod("");setIssuerResult("");
    setDecisionReason('');
    setPermanentReject(false);
    setDocType('trade_license');
    setLinkOwnerId('');
    setIssuerMethod('');
    setIssuerResult('');
    setErr(null);
    try {
      const res = await apiRequest(`/admin/verification/${id}`, { token });
      if (request === inspectionRequest.current) setSelectedBiz(res);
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
      setErr(e.message || t("Could not download document"));
    }
  }

  async function createStaffInvite() {
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<{ invite_code: string }>('/verification/staff/invite', { method: 'POST', token });
      setInviteCode(res.invite_code);
      setMsg(t("Staff invite code generated: {}", res.invite_code));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function sendStaffConfirmation(staffId: number) {
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest<{ dev_code?: string }>(`/verification/staff/${staffId}/send-confirmation`, { method: 'POST', token });
      setMsg(res.dev_code ? t("Proprietor confirmation code: {}", res.dev_code) : t("Confirmation OTP sent to proprietor phone."));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function submitStaffConfirmOtp(staffId: number, e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/verification/staff/${staffId}/confirm-otp`, {
        method: 'POST',
        token,
        body: JSON.stringify({ code: staffConfirmOtp }),
      });
      setStaffConfirmOtp('');
      setMsg(t("Proprietor confirmation recorded."));
      await loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function saveProfileCorrection(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const body: Record<string, string> = {};
      Object.entries(profileEdit).forEach(([k, v]) => {
        if (v.trim()) body[k] = v.trim();
      });
      await apiRequest('/verification/profile', { method: 'PATCH', token, body: JSON.stringify(body) });
      setProfileEdit({ business_name: '', owner_name: '', trade_license_no: '', tin: '', phone: '', address: '', area: '' });
      setMsg(t("Updated registration details."));
      await loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function submitBusinessRenewal(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const body: Record<string, string> = {};
      Object.entries(renewalEdit).forEach(([k, v]) => {
        if (v.trim()) body[k] = v.trim();
      });
      await apiRequest('/verification/business-identity', { method: 'PATCH', token, body: JSON.stringify(body) });
      setRenewalEdit({ business_name: '', trade_license_no: '', tin: '', phone: '', address: '', area: '' });
      setMsg(t("Business identity update submitted."));
      await loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function verifyRenewalOtp(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/verification/business-identity/verify-phone', {
        method: 'POST',
        token,
        body: JSON.stringify({ code: renewalOtp }),
      });
      setRenewalOtp('');
      setMsg(t("Business phone number updated."));
      await loadMyStatus();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function decideBusiness(id: number, decision: 'approve' | 'reject' | 'correct') {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/admin/verification/${id}/decision`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          decision,
          permanent: decision === 'reject' ? permanentReject : false,
          reason: decisionReason || undefined,
          document_type: decision === 'correct' ? docType : undefined,
          issuer_method: issuerMethod || undefined,
          issuer_result: issuerResult || undefined,
        }),
      });
      setMsg(t("Business #{} {}d.", id, decision));
      setSelectedBiz(null);
      setIssuerMethod('');
      setIssuerResult('');
      setDecisionReason('');
      setPermanentReject(false);
      loadAdminQueue();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function linkToOwner(businessId: number) {
    if (!linkOwnerId.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest(`/admin/verification/${businessId}/represented-business/${linkOwnerId.trim()}`, {
        method: 'PUT',
        token,
      });
      setSelectedBiz(res);
      setLinkOwnerId('');
      setMsg(t("Linked application #{} to proprietor #{}.", businessId, linkOwnerId.trim()));
      loadAdminQueue();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function decideIdentityUpdate(businessId: number, decision: 'approve' | 'reject') {
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest(`/admin/verification/${businessId}/identity-update/decision`, {
        method: 'POST',
        token,
        body: JSON.stringify({
          decision,
          reason: decisionReason || undefined,
          issuer_method: issuerMethod || undefined,
          issuer_result: issuerResult || undefined,
        }),
      });
      setSelectedBiz(res);
      setMsg(t("Business #{} identity renewal {}d.", businessId, decision));
      loadAdminQueue();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const demoTrading = status?.mode === 'demo' && status.verified;
  const statusLabel = (key: string) => t(key === 'needs_review' ? 'Needs review' : key);
  const documentNames: Record<string,string> = {
    trade_license:'Trade License', tin_certificate:'TIN Certificate', authorization:'Authorization Letter',
    shop_photo:'Shop Photo', other:'Other',
  };
  const documentLabel = (key:string) => t(documentNames[key] ?? key);
  // Mirror required_documents_for for admin details, which only include submitted files.
  const requiredDocs: string[] = selectedBiz?.required_documents ?? (selectedBiz?.represents_id != null
    ? ['authorization'] : selectedBiz?.role === 'supplier' ? ['trade_license','tin_certificate'] : ['trade_license']);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">{t("Business verification")}</h2>
        <button
          onClick={role === 'admin' ? loadAdminQueue : loadMyStatus}
          className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
        > {t("Refresh")} </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      {role !== 'admin' ? (
        <div className="grid md:grid-cols-2 gap-6 items-start">
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-slate-900">
                {status?.verified ? t("Verification status") : status?.mode === 'demo' ? t("Identity check") : t("Verification status")}
              </h3>
              {status && !demoTrading && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                    status.verified
                      ? 'bg-emerald-100 text-emerald-800'
                      : status.verification_status === 'rejected'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {status.verified ? <BadgeCheck size={14} /> : <Clock size={14} />}
                  {statusLabel(status.verification_status)}
                </span>
              )}
            </div>
            {status ? (
              <div className="space-y-3 text-xs">
                {status.verified && (
                  <div className="flex items-center gap-3 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                    <span className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      {demoTrading ? <Store size={22} /> : <BadgeCheck size={22} />}
                    </span>
                    <div>
                      <div className="font-semibold text-sm">{demoTrading ? t("Trading enabled") : status.business_name || t("Verified")}</div>
                      <div className="text-emerald-800">{demoTrading ? t("Check your verification progress below.") : t("Your business is verified and approved to trade.")}</div>
                    </div>
                  </div>
                )}

                {demoTrading && <h4 className="font-semibold text-sm">{t("Verification checks")}</h4>}
                <div className="grid sm:grid-cols-3 gap-2.5">
                  <div className={`p-3 rounded-xl border ${status.identity_passed ? 'bg-emerald-50/50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex items-center justify-between text-slate-500 mb-1">
                      <span className="inline-flex items-center gap-1 font-medium"><ScanFace size={13} />{t("Identity verification")}</span>
                      {status.identity_passed ? <CheckCircle2 size={15} className="text-emerald-600" /> : <AlertCircle size={15} className="text-amber-600" />}
                    </div>
                    <div className="font-semibold text-slate-900">
                      {status.identity_passed ? t("Complete") : t("Pending")}
                      {status.identity_mismatch_count > 0 ? ` (${status.identity_mismatch_count})` : ''}
                    </div>
                  </div>

                  <div className={`p-3 rounded-xl border ${status.phone_verified ? 'bg-emerald-50/50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex items-center justify-between text-slate-500 mb-1">
                      <span className="inline-flex items-center gap-1 font-medium"><Phone size={13} />{t("Phone verification")}</span>
                      {status.phone_verified ? <CheckCircle2 size={15} className="text-emerald-600" /> : <Clock size={15} className="text-amber-600" />}
                    </div>
                    <div className="font-semibold text-slate-900">{status.phone_verified ? t("Complete") : t("Pending")}</div>
                  </div>

                  <div className={`p-3 rounded-xl border ${(status.missing_documents || []).length === 0 ? 'bg-emerald-50/50 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex items-center justify-between text-slate-500 mb-1">
                      <span className="inline-flex items-center gap-1 font-medium"><FileCheck2 size={13} />{t("Documents required")}</span>
                      {(status.missing_documents || []).length === 0 ? <CheckCircle2 size={15} className="text-emerald-600" /> : <AlertCircle size={15} className="text-amber-600" />}
                    </div>
                    <div className="font-semibold text-slate-900">
                      {(status.missing_documents || []).length > 0
                        ? status.missing_documents.map(documentLabel).join(', ')
                        : t("None")}
                    </div>
                  </div>
                </div>

                {!status.verified && (
                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-600">
                    <span className="text-slate-500">{t("Required Docs:")}</span>{' '}
                    {(status.required_documents || []).join(', ') || t("None")}
                  </div>
                )}

                {status.receipts?.length > 0 && (
                  <details className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200">
                    <summary className="cursor-pointer font-medium text-slate-700">{t("Verification history")}</summary>
                    <div className="mt-2 space-y-1 text-slate-600">
                      {status.receipts.map((r: any) => (
                        <p key={r.reference?.replace(/^demo[-:]/i,'')}>
                          {r.mode === 'demo' ? t("Identity check") : t("Verification")} · {t(r.outcome)} · {r.reference?.replace(/^demo[-:]/i,'')}
                        </p>
                      ))}
                    </div>
                  </details>
                )}

                {status.reason && (
                  <div className="text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                    <span className="font-medium">{t("Note:")}</span> {status.reason}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-500">{t("Loading...")}</p>
            )}

            {status?.verified && status.proprietor && (
              <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                <details className="fold"><summary>{t("Staff and permissions")}</summary><div>
                  <button type="button" onClick={createStaffInvite} className="px-2 py-1 bg-slate-800 text-white rounded"> {t("Generate invite code")} </button>
                </div>
                {inviteCode && <p className="font-mono bg-emerald-50 p-1.5 rounded text-emerald-900">{t("Invite code:")} {inviteCode}</p>}
                {staff.map(person => (
                  <div key={person.id} className="flex flex-wrap items-center gap-2">
                    <span>{person.name} · {t(person.status)}</span>
                    <button onClick={() => changeStaff(person.id, !person.active, person.allow_pricing)} className="px-2 py-0.5 border rounded">
                      {person.active ? t("Revoke staff access") : t("Confirm staff access")}
                    </button>
                    {role === 'supplier' && person.active && (
                      <button onClick={() => changeStaff(person.id, true, !person.allow_pricing)} className="px-2 py-0.5 border rounded">
                        {person.allow_pricing ? t("Revoke pricing") : t("Grant pricing")}
                      </button>
                    )}
                  </div>
                ))}
                </details>
                <details className="fold" open={!!status.pending_identity_update}><summary>{t("Business information")}</summary>
                <form onSubmit={submitBusinessRenewal} className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
                  <label>{t("Business name")}<input value={renewalEdit.business_name} onChange={e => setRenewalEdit({ ...renewalEdit, business_name: e.target.value })} className="px-2 py-1 border rounded" /></label>
                  <label>{t("Tax identification number")}<input value={renewalEdit.tin} onChange={e => setRenewalEdit({ ...renewalEdit, tin: e.target.value })} className="px-2 py-1 border rounded" /></label>
                  <label>{t("Registered address")}<input value={renewalEdit.address} onChange={e => setRenewalEdit({ ...renewalEdit, address: e.target.value })} className="px-2 py-1 border rounded" /></label>
                  <label>{t("Area")}<input value={renewalEdit.area} onChange={e => setRenewalEdit({ ...renewalEdit, area: e.target.value })} className="px-2 py-1 border rounded" /></label>
                  <label>{t("Phone")}<input value={renewalEdit.phone} onChange={e => setRenewalEdit({ ...renewalEdit, phone: e.target.value })} className="px-2 py-1 border rounded" /></label>
                  <label>{t("Trade licence number")}<input value={renewalEdit.trade_license_no} onChange={e => setRenewalEdit({ ...renewalEdit, trade_license_no: e.target.value })} className="px-2 py-1 border rounded" /></label>
                  <button type="submit" className="col-span-2 px-2 py-1 bg-slate-100 hover:bg-slate-200 rounded font-medium"> {t("Submit business changes")} </button>
                </form>
                {status.pending_identity_update?.phone && (
                  <form onSubmit={verifyRenewalOtp} className="flex gap-2">
                    {status.mode === 'demo' && status.pending_identity_update.demo_phone_code && <span>{t("Verification code")} {status.pending_identity_update.demo_phone_code}</span>}
                  <input placeholder={t("Renewal phone OTP")} value={renewalOtp} onChange={e => setRenewalOtp(e.target.value)} className="flex-1 px-2 py-1 border rounded" />
                    <button type="submit" className="px-2 py-1 bg-emerald-600 text-white rounded">{t("Confirm phone")}</button>
                  </form>
                )}
                </details>
              </div>
            )}
            {status && !status.proprietor && !status.staff_active && (
              <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                <div className="font-medium text-slate-700">{t("Proprietor Confirmation")}</div>
                <p className="text-slate-500">{t("Ask your proprietor to confirm in-app or confirm via OTP sent to their verified phone.")}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => sendStaffConfirmation(status.id)} className="px-2.5 py-1 bg-slate-800 text-white rounded"> {t("Send OTP to proprietor")} </button>
                </div>
                <form onSubmit={(e) => submitStaffConfirmOtp(status.id, e)} className="flex gap-2">
                  <input placeholder={t("Proprietor 6-digit OTP")} value={staffConfirmOtp} onChange={e => setStaffConfirmOtp(e.target.value)} className="flex-1 px-2 py-1 border rounded" />
                  <button type="submit" className="px-2.5 py-1 bg-emerald-600 text-white rounded">{t("Confirm")}</button>
                </form>
              </div>
            )}
            {primaryLicence&&canSubmit&&<section className="space-y-3 rounded-xl bg-emerald-50/60 border border-emerald-100 p-4">
              <h3 className="font-semibold">{t('Trade License')}</h3>
              <p>{t('Choose a PDF or photo to fill in your business name and licence number. Check both before submitting.')}</p>
              <label className="inline-flex rounded-lg bg-emerald-900 text-white py-2 px-3 cursor-pointer">
                {t('Scan trade licence')}
                <input id="verification-licence" className="sr-only" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={reading||submitting}
                  onChange={e=>{handleFileSelected(e.target.files?.[0]||null,'trade_license');e.target.value=''}}/>
              </label>
              <small className="block">{stagedFiles.find(f=>f.docType==='trade_license')?.file.name || t('PDF, JPEG or PNG up to 5 MB.')}</small>
              {reading && <p role="status">{t('Reading licence…')}</p>}
              {!reading && licence && stagedFiles.some(item=>item.docType==='trade_license') && <div className="grid gap-2 sm:grid-cols-2">
                <label>{t('Business Name')}<input className="block border rounded p-2 w-full" maxLength={120} value={licence.business_name} onChange={e=>setLicence({...licence,business_name:e.target.value})}/></label>
                <label>{t('Trade License No')}<input className="block border rounded p-2 w-full" maxLength={40} value={licence.trade_license_no} onChange={e=>setLicence({...licence,trade_license_no:e.target.value})}/></label>
              </div>}
            </section>}
            {status?.mode === 'production' && !status.verified && !status.identity_passed && (
              <div className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                <p>{t("The identity provider checks liveness and compares your face with your trusted NID portrait.")}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="px-3 py-1.5 bg-slate-800 text-white rounded hover:bg-slate-700" onClick={async () => {
                    try {
                      const session = await apiRequest<{ launch_url: string; expires_at: string }>('/verification/identity/session', { method: 'POST', token });
                      hostedAttempt.current = {expires: Date.parse(session.expires_at), previousReceipt: status?.receipts?.[0]?.reference || ''};
                      setEkycLaunchUrl(session.launch_url);
                      window.open(session.launch_url, '_blank', 'noopener');
                      setMsg(t("Live e-KYC camera window opened. Complete capture there — status updates automatically."));
                    } catch (e: any) { setErr(e.message); }
                  }}>{t("Start live NID verification")}</button>
                  {status.can_request_assistance && (
                    <button type="button" className="px-3 py-1.5 bg-amber-600 text-white rounded hover:bg-amber-700" onClick={async () => {
                      try {
                        await apiRequest('/verification/identity/assistance', { method: 'POST', token });
                        setMsg(t("Admin assistance requested."));
                        await loadMyStatus();
                      } catch (e: any) { setErr(e.message); }
                    }}>{t("Request admin assistance")}</button>
                  )}
                </div>
                {ekycLaunchUrl && (
                  <p className="text-slate-600"> {t("Waiting for live e-KYC result…")}{' '}
                    <a href={ekycLaunchUrl} target="_blank" rel="noreferrer" className="text-emerald-700 underline font-medium"> {t("Re-open camera verification")} </a>
                  </p>
                )}
              </div>
            )}
            {status?.mode === 'demo' && !status.verified && (
              <fieldset className="space-y-2">
                <legend>{t("Identity check")}</legend>
                {status.identity_passed && <FaceSuccess/>}
                {!status.identity_passed && <NidComparison onResult={async (outcome,scan) => {
                  await apiRequest('/verification/identity/demo/' + outcome, {token, method: 'POST',body:JSON.stringify(scan)});
                  await loadMyStatus();
                }}/> }
                {status.can_request_assistance && !status.identity_passed && (
                  <button type="button" className="border rounded p-2 bg-amber-50 text-amber-900" onClick={async () => {
                    try {
                      await apiRequest('/verification/identity/assistance', { method: 'POST', token });
                      setMsg(t("Admin assistance requested."));
                      await loadMyStatus();
                    } catch (e: any) { setErr(e.message); }
                  }}>{t("Request admin assistance")}</button>
                )}
              </fieldset>
            )}
            {status && !status.verified && !status.phone_verified && !status.permanently_rejected && (
              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={sendOtp}
                    className="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg hover:bg-slate-700"
                  > {t("Send Phone OTP")} </button>
                  {devOtp && (
                    <span className="text-xs font-mono bg-amber-100 text-amber-900 px-2 py-1 rounded"> {t("Verification code")} {devOtp}
                    </span>
                  )}
                </div>
                <form onSubmit={verifyOtp} className="flex gap-2">
                  <input
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder={t("Enter 6-digit OTP code")}
                    className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700"
                  > {t("Verify OTP")} </button>
                </form>
              </div>
            )}
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            {canSubmit && <>
            <h3 className="font-medium text-slate-800">{renewal ? t('Renewal documents') : t("2. Select Documents & Submit")}</h3>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={primaryLicence&&docType==='trade_license'?'other':docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                >
                  {!primaryLicence&&<option value="trade_license">{t("Trade License")}</option>}
                  <option value="tin_certificate">{t("TIN Certificate")}</option>
                  {!renewal && <>
                  <option value="authorization">{t("Authorization Letter")}</option>
                  <option value="shop_photo">{t("Shop Photo")}</option>
                  <option value="other">{t("Other")}</option>
                  </>}
                </select>
                <label className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs rounded-lg cursor-pointer font-medium"> {t("Choose File")} <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    disabled={reading||submitting}
                    onChange={(e) => handleFileSelected(e.target.files?.[0] || null,primaryLicence&&docType==='trade_license'?'other':docType)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={reading || submitting || (renewal && !stagedFiles.length)}
                  onClick={submitVerification}
                  className="px-3 py-1.5 bg-emerald-600 text-white text-xs rounded-lg hover:bg-emerald-700 font-medium disabled:opacity-50"
                >
                  {submitting ? t("Submitting...") : renewal ? t("Upload renewal documents") : t("Submit for Verification")}
                </button>
              </div>
              <div className="text-[11px] text-slate-500"> {renewal ? t("PDF, JPEG or PNG up to 5 MB.") : t("Accepted formats: PDF, JPEG, or PNG (max 5 MB). Files are uploaded when you click Submit for Verification.")} </div>
            </div>

            </>}
            {canSubmit && stagedFiles.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="text-xs font-medium text-amber-700"> {t("Ready to Submit (")}{stagedFiles.length})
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
                    > {t("Remove")} </button>
                  </div>
                ))}
              </div>
            )}

            <details className="fold" open={!status?.verified}>
              <summary>{t("Submitted documents")} ({docs.length})</summary>
              {docs.map((d) => (
                <div
                  key={d.id}
                  className="text-xs p-2 bg-slate-50 rounded border border-slate-200 flex justify-between items-center gap-2"
                >
                  <span>
                    {documentLabel(d.doc_type)} — {(d.original_name || d.filename || d.original_filename || '').replace(/^demo\./i,'document.')}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500">#{d.id}</span>
                    {(!status || status.verification_status === 'pending' || status.verification_status === 'rejected') && (
                      <button
                        type="button"
                        onClick={() => removeDoc(d.id)}
                        className="text-red-600 hover:underline font-medium"
                      > {t("Remove")} </button>
                    )}
                  </div>
                </div>
              ))}
              {canSubmit && docs.length === 0 && stagedFiles.length === 0 && (
                <p className="text-xs text-slate-400">{t("No documents selected yet.")}</p>
              )}
            </details>

            {status && (status.verification_status === 'pending' || status.verification_status === 'rejected') && !status.permanently_rejected && (
              <form onSubmit={saveProfileCorrection} className="pt-2 border-t border-slate-100 space-y-2 text-xs">
                <div className="font-medium text-slate-600">{t("Edit Registration Details")}</div>
                <div className="grid grid-cols-2 gap-2">
                  <input placeholder={t("Business Name")} value={profileEdit.business_name} onChange={e => setProfileEdit({ ...profileEdit, business_name: e.target.value })} className="px-2 py-1 border rounded" />
                  <input placeholder={t("Owner Name")} value={profileEdit.owner_name} onChange={e => setProfileEdit({ ...profileEdit, owner_name: e.target.value })} className="px-2 py-1 border rounded" />
                  <input placeholder={t("Address")} value={profileEdit.address} onChange={e => setProfileEdit({ ...profileEdit, address: e.target.value })} className="px-2 py-1 border rounded" />
                  <input placeholder={t("Trade Licence No")} value={profileEdit.trade_license_no} onChange={e => setProfileEdit({ ...profileEdit, trade_license_no: e.target.value })} className="px-2 py-1 border rounded" />
                  <input placeholder={t("TIN")} value={profileEdit.tin} onChange={e => setProfileEdit({ ...profileEdit, tin: e.target.value })} className="px-2 py-1 border rounded" />
                  <input disabled={status.phone_verified} placeholder={t("Phone")} value={profileEdit.phone} onChange={e => setProfileEdit({ ...profileEdit, phone: e.target.value })} className="px-2 py-1 border rounded" />
                  <input placeholder={t("Area")} value={profileEdit.area} onChange={e => setProfileEdit({ ...profileEdit, area: e.target.value })} className="px-2 py-1 border rounded" />
                </div>
                <button type="submit" className="px-3 py-1 bg-slate-100 hover:bg-slate-200 rounded font-medium"> {t("Save Field Corrections")} </button>
              </form>
            )}
          </div>
        </div>
      ) : (
        <div className="application-review grid md:grid-cols-2 gap-6">
          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="font-medium text-slate-800">{t("Admin Verification Queue (")}{queue.length})</h3>
              <select
                value={statusFilter}
                aria-label={t("Application status")}
                onChange={(e) => {
                  inspectionRequest.current++;
                  setSelectedBiz(null);
                  setQueue([]);
                  setStatusFilter(e.target.value);
                }}
                className="px-2 py-1 border border-slate-300 rounded text-xs"
              >
                <option value="">{t("All")}</option>
                <option value="needs_review">{t("Needs review")}</option>
                <option value="pending">{t("pending")}</option>
                <option value="approved">{t("approved")}</option>
                <option value="rejected">{t("rejected")}</option>
              </select>
            </div>
            <div className="space-y-2 max-h-96 overflow-auto">
              {queue.map((b) => (
                <button type="button"
                  key={b.id}
                  onClick={() => inspectBusiness(b.id)}
                  className="p-3 w-full text-left gap-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer flex justify-between items-center"
                >
                  <span>
                    <span className="block font-medium text-sm">{b.business_name}</span>
                    <span className="text-xs text-slate-500">
                      #{b.id} • {b.role} • {b.email}
                    </span>
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-100 font-medium">
                    {statusLabel(b.verification_status)}
                  </span>
                </button>
              ))}
              {queueReady && queue.length === 0 && <p className="queue-empty">{t(statusFilter === 'needs_review' ? "No applications awaiting review" : "No businesses in this queue.")}</p>}
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
            <h3 className="font-medium text-slate-800">{t("Inspect & Decide")}</h3>
            {selectedBiz ? (
              <div className="space-y-3">
                <div className="text-xs bg-slate-50 p-3 rounded border border-slate-200 space-y-1.5">
                  <div className="font-semibold text-sm text-slate-900">
                    {selectedBiz.business_name} (#{selectedBiz.id})
                  </div>
                  <div className="text-slate-600"> {t("Role:")} {selectedBiz.role} {t("• Status:")}{' '}
                    <span className="font-semibold">{statusLabel(selectedBiz.verification_status)}</span> {t("• Identity:")}{' '}
                    <span className="font-semibold">{selectedBiz.identity_passed ? t("Passed") : t("Pending")}</span>
                  </div>
                  <div className="text-slate-600"> {t("Owner:")} {selectedBiz.owner_name || '-'} {t("• Phone:")} {selectedBiz.phone || '-'} (
                    {selectedBiz.phone_verified ? t("Verified") : t("Unverified")})
                  </div>
                  <div className="text-slate-600"> {t("Email:")} {selectedBiz.email} {t("• Area:")} {selectedBiz.area || '-'}
                  </div>
                  <div className="text-slate-600"> {t("Trade License:")} {selectedBiz.trade_license_no || '-'} {t("• TIN:")} {selectedBiz.tin || '-'}
                  </div>
                  {(selectedBiz.assistance_requested || selectedBiz.nid_repeat_matches > 0 || selectedBiz.nid_rejected_matches > 0) && (
                    <div className="text-amber-900 bg-amber-50 p-2 rounded border border-amber-200">
                      {selectedBiz.assistance_requested && <div>{t("Applicant requested mismatch assistance (")}{selectedBiz.identity_mismatch_count} {t("mismatches).")}</div>}
                      {selectedBiz.nid_repeat_matches > 0 && <div>{t("NID matches")} {selectedBiz.nid_repeat_matches} {t("other account(s) (")}{selectedBiz.nid_rejected_matches} {t("rejected).")}</div>}
                    </div>
                  )}
                  {selectedBiz.receipts?.map((r: any) => <p key={r.reference?.replace(/^demo[-:]/i,'')}>{r.mode === 'demo' ? t("Identity check") : t("Verification")} · {t(r.outcome)} · {r.reference?.replace(/^demo[-:]/i,'')}</p>)}
                  {selectedBiz.verification_reason && (
                    <div className="text-amber-800 bg-amber-50 p-2 rounded border border-amber-200"> {t("Reason:")} {selectedBiz.verification_reason}
                    </div>
                  )}
                  <div className="document-checklist">
                    <h4>{t("Document checklist")}</h4>
                    {requiredDocs.map(key => {
                      const present = selectedBiz.documents?.some((doc:any) => doc.doc_type === key);
                      return <div key={key}>
                        {documentLabel(key)}
                        <span className={present ? "text-emerald-800" : "waiting-chip"}>{t(present ? "Submitted" : "Missing")}</span>
                      </div>;
                    })}
                  </div>
                  {(selectedBiz.documents || []).length > 0 && (
                    <div className="pt-1 border-t border-slate-200 space-y-1">
                      <div className="font-semibold text-slate-700">{t("Submitted Documents:")}</div>
                      {selectedBiz.documents.map((d: any) => {
                        const name = (d.original_name || d.filename || d.original_filename || `document-${d.id}`).replace(/^demo\./i,'document.');
                        return (
                          <div key={d.id} className="text-slate-600 flex justify-between items-center gap-2">
                            <span>
                              • {documentLabel(d.doc_type)}: {name} {d.doc_type==='trade_license' && <small className="block">
                                {d.extracted_fields?.business_name && <span>{d.extracted_fields.business_name} · </span>}
                                {d.extracted_fields?.licence_no && <span>{d.extracted_fields.licence_no} · </span>}
                                {d.extracted_fields?.expired ? t('Licence appears expired') : t('Check against the original document')}
                              </small>}
                            </span>
                            <button
                              type="button"
                              onClick={() => downloadAdminDoc(selectedBiz.id, d.id, name)}
                              className="text-emerald-700 hover:underline font-medium"
                            > {t("Download")} </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                {(selectedBiz.verification_status === 'needs_review' || selectedBiz.pending_identity_update) && <input
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder={t("Decision reason (required for reject, optional for approve)")}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                />}
                {!selectedBiz.represents_id && (selectedBiz.verification_status === 'needs_review' || selectedBiz.pending_identity_update) && (
                  <div className="grid gap-2 text-sm">
                    <p>{t('Open the licence and verify the shop name and number with the issuer. Request a correction if the document is missing or invalid.')}</p>
                    <input aria-label={t("Issuer contact method")} placeholder={t("Issuer contact method")} value={issuerMethod} onChange={e => setIssuerMethod(e.target.value)} />
                    <input aria-label={t("Issuer confirmation")} placeholder={t("Issuer confirmation")} value={issuerResult} onChange={e => setIssuerResult(e.target.value)} />
                  </div>
                )}
                {selectedBiz.verification_status === 'needs_review' && <div className="flex flex-wrap gap-2 items-center">
                  <button
                    disabled={!selectedBiz.represents_id && (!selectedBiz.trade_license_no || !selectedBiz.documents?.some((doc:any)=>doc.doc_type==='trade_license') || issuerMethod.trim().length<3 || issuerResult.trim().length<3)}
                    onClick={() => decideBusiness(selectedBiz.id, 'approve')}
                    className="px-4 py-1.5 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700 disabled:opacity-40"
                  > {t("Approve")} </button>
                  <button
                    onClick={() => decideBusiness(selectedBiz.id, 'reject')}
                    className="px-4 py-1.5 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700"
                  > {t("Reject")} </button>
                  <select aria-label={t("Document to correct")} value={docType} onChange={e => setDocType(e.target.value)}>
                    {['trade_license','tin_certificate','authorization','shop_photo','other'].map(d => <option key={d} value={d}>{documentLabel(d)}</option>)}
                  </select>
                  <button onClick={() => decideBusiness(selectedBiz.id, 'correct')}>{t("Request correction")}</button>
                  <label className="text-xs flex items-center gap-1">
                    <input type="checkbox" checked={permanentReject} onChange={e => setPermanentReject(e.target.checked)} /> {t("Permanent reject")} </label>
                </div>}
                {(selectedBiz.verification_status === 'needs_review' || selectedBiz.pending_identity_update) && <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                  {selectedBiz.verification_status === 'needs_review' && <>
                  <input type="number" min="1" placeholder={t("Existing owner ID")} value={linkOwnerId} onChange={e => setLinkOwnerId(e.target.value)} className="px-2 py-1 border rounded w-36" />
                  <button type="button" onClick={() => linkToOwner(selectedBiz.id)} className="px-3 py-1 bg-slate-800 text-white rounded"> {t("Link as staff")} </button>
                  </>}
                  {selectedBiz.pending_identity_update && (
                    <>
                      <button type="button" onClick={() => decideIdentityUpdate(selectedBiz.id, 'approve')} className="px-3 py-1 bg-emerald-600 text-white rounded"> {t("Approve renewal")} </button>
                      <button type="button" onClick={() => decideIdentityUpdate(selectedBiz.id, 'reject')} className="px-3 py-1 bg-red-600 text-white rounded"> {t("Reject renewal")} </button>
                    </>
                  )}
                </div>}
              </div>
            ) : (
              <p className="text-sm text-slate-500">{t(queueReady && !queue.length ? "Application details will appear here." : "Select a business from the queue to inspect.")}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
