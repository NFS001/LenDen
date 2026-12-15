import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ShieldAlert, Users, FileClock } from 'lucide-react';
import { apiRequest } from '../api';
import { useLocale } from '../locale';

interface BusinessRow {
  id: number;
  name: string;
  email: string;
  role: string;
  verified: boolean;
  verification_status: string;
  suspended: boolean;
  suspended_reason: string | null;
}

interface AuditEntry {
  id: number;
  actor_id: number | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  record_type: string;
  record_id: string | null;
  before_values: Record<string, unknown> | null;
  after_values: Record<string, unknown> | null;
  detail: string | null;
  created_at: string;
}

interface Overview {
  pending_verifications: number;
  needs_review_verifications: number;
  unresolved_complaints: number;
  escalated_complaints: number;
  suspended_businesses: number;
  suspicious_alerts_24h: number;
}

interface SuspiciousReport {
  window_hours: number;
  failed_login_bursts: { actor_email: string | null; attempts: number; last_attempt_at: string }[];
  large_stock_adjustments: { audit_id: number; actor_email: string | null; action: string; delta: number; created_at: string }[];
  cancellation_bursts: { actor_email: string | null; cancellations: number; last_cancelled_at: string }[];
  total_alerts: number;
}

export function AdminGovernanceTab({ token }: { token: string }) {
  const { t } = useLocale();
  const [section, setSection] = useState<'accounts' | 'audit' | 'suspicious'>('accounts');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [businesses, setBusinesses] = useState<BusinessRow[]>([]);
  const [search, setSearch] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [suspicious, setSuspicious] = useState<SuspiciousReport | null>(null);
  const [status, setStatus] = useState('');

  const loadOverviewAndAccounts = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      const [ov, biz] = await Promise.all([
        apiRequest<Overview>('/admin/overview', { token }),
        apiRequest<BusinessRow[]>(`/admin/businesses?${params.toString()}`, { token }),
      ]);
      setOverview(ov);
      setBusinesses(biz);
    } catch (err: any) {
      setStatus(err?.message || 'Failed to load governance data.');
    }
  }, [token, search]);

  const loadAudit = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (actionFilter.trim()) params.set('action', actionFilter.trim());
      const page = await apiRequest<{ items: AuditEntry[] }>(`/admin/audit-logs?${params.toString()}`, { token });
      setAuditLogs(page.items);
    } catch (err: any) {
      setStatus(err?.message || 'Failed to load audit logs.');
    }
  }, [token, actionFilter]);

  const loadSuspicious = useCallback(async () => {
    try {
      const report = await apiRequest<SuspiciousReport>('/admin/suspicious-activity', { token });
      setSuspicious(report);
    } catch (err: any) {
      setStatus(err?.message || 'Failed to load suspicious activity.');
    }
  }, [token]);

  useEffect(() => {
    loadOverviewAndAccounts();
  }, [loadOverviewAndAccounts]);

  useEffect(() => {
    if (section === 'audit') loadAudit();
    if (section === 'suspicious') loadSuspicious();
  }, [section, loadAudit, loadSuspicious]);

  async function suspendAccount(id: number) {
    const reason = window.prompt('Enter suspension reason (5-400 characters):');
    if (!reason || reason.trim().length < 5) return;
    try {
      await apiRequest(`/admin/businesses/${id}/suspend`, {
        token,
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      setStatus('Account suspended.');
      await loadOverviewAndAccounts();
    } catch (err: any) {
      setStatus(err?.message || 'Could not suspend account.');
    }
  }

  async function reactivateAccount(id: number) {
    try {
      await apiRequest(`/admin/businesses/${id}/reactivate`, {
        token,
        method: 'POST',
      });
      setStatus('Account reactivated.');
      await loadOverviewAndAccounts();
    } catch (err: any) {
      setStatus(err?.message || 'Could not reactivate account.');
    }
  }

  return (
    <div className="space-y-4">
      {overview && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          {[
            ['Pending Verifications', overview.pending_verifications],
            ['Needs Review', overview.needs_review_verifications],
            ['Unresolved Complaints', overview.unresolved_complaints],
            ['Escalated Complaints', overview.escalated_complaints],
            ['Suspended Accounts', overview.suspended_businesses],
            ['24h Suspicious Alerts', overview.suspicious_alerts_24h],
          ].map(([label, val]) => (
            <div key={String(label)} className="bg-white p-3 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">{label}</div>
              <div className="text-xl font-semibold text-slate-900 mt-1">{val}</div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2 bg-white p-3 rounded-xl border border-slate-200">
        <button
          onClick={() => setSection('accounts')}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 ${
            section === 'accounts' ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Users size={15} /> {t('Accounts & Access')}
        </button>
        <button
          onClick={() => setSection('audit')}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 ${
            section === 'audit' ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <FileClock size={15} /> {t('Audit Trail')}
        </button>
        <button
          onClick={() => setSection('suspicious')}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 ${
            section === 'suspicious' ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <ShieldAlert size={15} /> {t('Suspicious Activity')}
        </button>
      </div>

      {status && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          {status}
        </div>
      )}

      {section === 'accounts' && (
        <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Search businesses by name, email, or phone...')}
            className="w-full md:w-80 border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Verification</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {businesses.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 pr-3">{b.id}</td>
                    <td className="py-2 pr-3 font-medium">{b.name}</td>
                    <td className="py-2 pr-3">{b.email}</td>
                    <td className="py-2 pr-3 capitalize">{b.role}</td>
                    <td className="py-2 pr-3">{b.verification_status}</td>
                    <td className="py-2 pr-3">
                      {b.suspended ? (
                        <span className="text-red-700 font-medium">Suspended</span>
                      ) : (
                        <span className="text-emerald-700">Active</span>
                      )}
                    </td>
                    <td className="py-2">
                      {b.role !== 'admin' && (
                        b.suspended ? (
                          <button
                            onClick={() => reactivateAccount(b.id)}
                            className="px-2.5 py-1 text-xs rounded bg-emerald-700 text-white hover:bg-emerald-800"
                          >
                            Reactivate
                          </button>
                        ) : (
                          <button
                            onClick={() => suspendAccount(b.id)}
                            className="px-2.5 py-1 text-xs rounded bg-red-600 text-white hover:bg-red-700"
                          >
                            Suspend
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'audit' && (
        <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
          <input
            type="text"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder={t('Filter by exact action (e.g. order_placed, stock_adjusted)...')}
            className="w-full md:w-96 border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
          />
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Record</th>
                  <th className="py-2">Detail / Changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {new Date(row.created_at).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3">{row.actor_email || row.actor_id || 'System'}</td>
                    <td className="py-2 pr-3 font-mono">{row.action}</td>
                    <td className="py-2 pr-3">
                      {row.record_type}#{row.record_id ?? '-'}
                    </td>
                    <td className="py-2">
                      {row.detail && <div>{row.detail}</div>}
                      {row.after_values && (
                        <code className="text-[11px] text-slate-600">
                          {JSON.stringify(row.after_values)}
                        </code>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'suspicious' && suspicious && (
        <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-4">
          <div className="flex items-center gap-2 text-slate-900 font-semibold">
            <AlertTriangle className="text-amber-600" size={18} />
            Suspicious Activity (Last {suspicious.window_hours}h — {suspicious.total_alerts} alert(s))
          </div>
          <div className="grid md:grid-cols-3 gap-4 text-sm">
            <div className="p-3 rounded-lg border border-slate-200">
              <div className="font-medium mb-2">Failed Login Bursts (5+)</div>
              {suspicious.failed_login_bursts.length === 0 ? (
                <p className="text-slate-500 text-xs">None detected.</p>
              ) : (
                suspicious.failed_login_bursts.map((f, i) => (
                  <div key={i} className="text-xs py-1">
                    {f.actor_email || 'Unknown'}: {f.attempts} failed attempts
                  </div>
                ))
              )}
            </div>
            <div className="p-3 rounded-lg border border-slate-200">
              <div className="font-medium mb-2">Large Stock Adjustments (100+)</div>
              {suspicious.large_stock_adjustments.length === 0 ? (
                <p className="text-slate-500 text-xs">None detected.</p>
              ) : (
                suspicious.large_stock_adjustments.map((s) => (
                  <div key={s.audit_id} className="text-xs py-1">
                    {s.actor_email || 'Unknown'}: delta {s.delta} ({s.action})
                  </div>
                ))
              )}
            </div>
            <div className="p-3 rounded-lg border border-slate-200">
              <div className="font-medium mb-2">Cancellation Bursts (3+)</div>
              {suspicious.cancellation_bursts.length === 0 ? (
                <p className="text-slate-500 text-xs">None detected.</p>
              ) : (
                suspicious.cancellation_bursts.map((c, i) => (
                  <div key={i} className="text-xs py-1">
                    {c.actor_email || 'Unknown'}: {c.cancellations} cancellations
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
