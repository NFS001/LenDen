import { useEffect, useState } from 'react';
import { apiRequest, parseJwtPayload } from './api';
import { AuthPanel } from './components/AuthPanel';
import { VerificationTab } from './components/VerificationTab';
import { CatalogueOrdersTab } from './components/CatalogueOrdersTab';
import { InventoryTab } from './components/InventoryTab';
import { SupplierTab } from './components/SupplierTab';
import { DeliveryRoutingTab } from './components/DeliveryRoutingTab';
import { ComplaintsReturnsTab } from './components/ComplaintsReturnsTab';
import { AnalyticsHeatmapTab } from './components/AnalyticsHeatmapTab';
import { InvoicesPaymentsTab } from './components/InvoicesPaymentsTab';

type TabKey =
  | 'verification'
  | 'catalogue_orders'
  | 'inventory'
  | 'supplier'
  | 'delivery'
  | 'complaints_returns'
  | 'analytics_heatmap'
  | 'invoices_payments';

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('lenden_token'));
  const [email, setEmail] = useState<string>(() => localStorage.getItem('lenden_email') || '');
  const [driverMode, setDriverMode] = useState<boolean>(
    () => localStorage.getItem('lenden_driver_mode') === 'true'
  );
  const [health, setHealth] = useState<'checking' | 'ok' | 'down'>('checking');
  const [tab, setTab] = useState<TabKey>('catalogue_orders');

  const claims = parseJwtPayload(token);
  const [fallbackRole, setFallbackRole] = useState<string>('');
  const [isVerified, setIsVerified] = useState<boolean | null>(null);
  const role: string = driverMode ? 'driver' : claims?.role || fallbackRole;

  useEffect(() => {
    if (!token || driverMode || claims?.role) {
      setFallbackRole('');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        await apiRequest('/admin/verification?limit=1', { token });
        if (!cancelled) setFallbackRole('admin');
        return;
      } catch {}
      try {
        await apiRequest('/supplier/products?page_size=1', { token });
        if (!cancelled) setFallbackRole('supplier');
        return;
      } catch {}
      if (!cancelled) setFallbackRole('retailer');
    })();
    return () => {
      cancelled = true;
    };
  }, [token, driverMode, claims?.role]);

  useEffect(() => {
    apiRequest('/health')
      .then(() => setHealth('ok'))
      .catch(() => setHealth('down'));
  }, []);

  useEffect(() => {
    if (!token || !role) return;
    if (role === 'admin') {
      setIsVerified(true);
      setTab('verification');
      return;
    }
    if (role === 'driver') {
      setIsVerified(true);
      setTab('delivery');
      return;
    }
    apiRequest<{ verified: boolean }>('/verification/status', { token })
      .then((s) => {
        setIsVerified(Boolean(s.verified));
        if (!s.verified) {
          setTab('verification');
        } else if (role === 'supplier') {
          setTab('supplier');
        } else if (role === 'retailer') {
          setTab('catalogue_orders');
        }
      })
      .catch(() => {
        setIsVerified(false);
        setTab('verification');
      });
  }, [role, token]);

  function handleLogin(newToken: string, userEmail: string) {
    localStorage.setItem('lenden_token', newToken);
    localStorage.setItem('lenden_email', userEmail);
    localStorage.setItem('lenden_driver_mode', 'false');
    setToken(newToken);
    setEmail(userEmail);
    setDriverMode(false);
  }

  function handleDriverToken(driverToken: string) {
    localStorage.setItem('lenden_token', driverToken);
    localStorage.setItem('lenden_email', 'Driver Assignment');
    localStorage.setItem('lenden_driver_mode', 'true');
    setToken(driverToken);
    setEmail('Driver Assignment');
    setDriverMode(true);
    setTab('delivery');
  }

  function handleSignOut() {
    localStorage.removeItem('lenden_token');
    localStorage.removeItem('lenden_email');
    localStorage.removeItem('lenden_driver_mode');
    setToken(null);
    setEmail('');
    setDriverMode(false);
  }

  const tabs: { key: TabKey; label: string; roles: string[] }[] = [
    { key: 'verification', label: 'F1 Verification', roles: ['retailer', 'supplier', 'admin'] },
    { key: 'catalogue_orders', label: 'F3–F4 Catalogue & Orders', roles: ['retailer'] },
    { key: 'inventory', label: 'F2 Inventory & Receipts', roles: ['retailer'] },
    { key: 'supplier', label: 'F5–F6 Supplier Ops', roles: ['supplier'] },
    { key: 'delivery', label: 'F7–F8 Delivery & Driver', roles: ['retailer', 'supplier', 'driver'] },
    { key: 'complaints_returns', label: 'F9–F10 Complaints & Returns', roles: ['retailer', 'supplier', 'admin'] },
    { key: 'analytics_heatmap', label: 'F13 Sales Heatmap & Demand', roles: ['retailer', 'supplier'] },
    { key: 'invoices_payments', label: 'F14 Invoices & Payments', roles: ['retailer', 'supplier'] },
  ];

  const isLockedUnverified = (role === 'retailer' || role === 'supplier') && isVerified === false;
  const visibleTabs = tabs.filter((t) => {
    if (!t.roles.includes(role)) return false;
    if (isLockedUnverified && t.key !== 'verification') return false;
    return true;
  });

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold tracking-tight text-emerald-700">LenDen</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
            Module 1 & 2 Test Console
          </span>
          <span
            className={`text-xs px-2 py-0.5 rounded-full font-medium ${
              health === 'ok'
                ? 'bg-emerald-100 text-emerald-800'
                : health === 'down'
                  ? 'bg-red-100 text-red-800'
                  : 'bg-slate-100 text-slate-600'
            }`}
          >
            API: {health}
          </span>
        </div>

        {token && (
          <div className="flex items-center gap-3 text-xs">
            <div className="text-right">
              <div className="font-medium text-slate-800">{email}</div>
              <div className="text-slate-500">
                Role: <span className="font-semibold uppercase">{role || 'unknown'}</span>
                {claims?.sub ? ` • ID #${claims.sub}` : ''}
              </div>
            </div>
            <button
              onClick={handleSignOut}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium"
            >
              Sign Out
            </button>
          </div>
        )}
      </header>

      {!token ? (
        <main className="flex-1 px-4 pb-12">
          <AuthPanel onLogin={handleLogin} onDriverToken={handleDriverToken} />
        </main>
      ) : (
        <>
          <nav className="bg-white border-b border-slate-200 px-6 flex gap-1 overflow-x-auto">
            {visibleTabs.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${
                  tab === t.key
                    ? 'border-emerald-600 text-emerald-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <main className="flex-1 max-w-6xl w-full mx-auto p-6 space-y-4">
            {isLockedUnverified && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-sm">
                <strong>Verification Required:</strong> Unverified {role} accounts cannot access LenDen features until phone verification, required documents, and business approval are complete.
              </div>
            )}
            {tab === 'verification' && (
              <VerificationTab token={token} role={role} onVerifiedChange={setIsVerified} />
            )}
            {!isLockedUnverified && tab === 'catalogue_orders' && (
              <CatalogueOrdersTab token={token} role={role} />
            )}
            {!isLockedUnverified && tab === 'inventory' && <InventoryTab token={token} />}
            {!isLockedUnverified && tab === 'supplier' && <SupplierTab token={token} />}
            {!isLockedUnverified && tab === 'delivery' && (
              <DeliveryRoutingTab token={token} role={role} onUseDriverToken={handleDriverToken} />
            )}
            {!isLockedUnverified && tab === 'complaints_returns' && (
              <ComplaintsReturnsTab token={token} role={role} />
            )}
            {!isLockedUnverified && tab === 'analytics_heatmap' && (
              <AnalyticsHeatmapTab token={token} role={role} />
            )}
            {!isLockedUnverified && tab === 'invoices_payments' && (
              <InvoicesPaymentsTab token={token} role={role} />
            )}
          </main>
        </>
      )}
    </div>
  );
}

export default App;
