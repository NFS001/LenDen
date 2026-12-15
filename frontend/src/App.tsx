import { Finance } from './components/Finance';
import { Wallet } from 'lucide-react';
import { AnalyticsHeatmapTab } from './components/AnalyticsHeatmapTab';
import { InvoicesPaymentsTab } from './components/InvoicesPaymentsTab';
import { Map, ReceiptText } from 'lucide-react';
import { DriverReviews } from './components/Fleet';
import { useEffect, useState } from 'react';
import { apiRequest, parseJwtPayload } from './api';
import { RotateCcw, ClipboardList, ShoppingCart, ShoppingBasket, PackageOpen, Truck, ShieldCheck, Boxes, MessagesSquare, Languages, LogOut, Bell, ShieldAlert } from 'lucide-react';
import { NotificationsTab } from './components/NotificationsTab';
import { AdminGovernanceTab } from './components/AdminGovernanceTab';
import { useLocale } from './locale';
import { AccountBadge } from './components/ProfilePhoto';
import './components/workspace.css';
import { AuthPanel } from './components/AuthPanel';
import { VerificationTab } from './components/VerificationTab';
import { CatalogueOrdersTab } from './components/CatalogueOrdersTab';
import { InventoryTab } from './components/InventoryTab';
import { SupplierTab } from './components/SupplierTab';
import { DeliveryRoutingTab } from './components/DeliveryRoutingTab';
import { ComplaintsReturnsTab } from './components/ComplaintsReturnsTab';

type TabKey =
  | 'drivers'
  | 'verification'
  | 'catalogue'
  | 'orders'
  | 'cart'
  | 'inventory'
  | 'incoming'
  | 'products'
  | 'delivery'
  | 'complaints'
  | 'finance' | 'analytics' | 'invoices' | 'returns'
  | 'notifications' | 'governance';

const retailerPages: TabKey[] = ['catalogue','cart','orders','inventory','delivery','complaints','returns','finance','analytics','invoices','notifications','verification'];

const supplierPages: TabKey[] = ['incoming','products','delivery','complaints','returns','finance','analytics','invoices','notifications','verification'];
function workspacePage(role:string): TabKey {
  const pages=role==='supplier'?supplierPages:retailerPages;
  return pages.find(key=>key===window.location.hash.slice(1)) ?? pages[0];
}

function LenDenMark() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="mr-2 shrink-0"
      aria-hidden="true"
    >
      <rect x="2" y="2" width="32" height="32" rx="10" fill="#194b38" />
      <path
        d="M10.5 14.5H23.5M23.5 14.5L20 11M23.5 14.5L20 18"
        stroke="#fffae8"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M25.5 21.5H12.5M12.5 21.5L16 18M12.5 21.5L16 25"
        stroke="#df782e"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function App() {
  const { lang, toggle, t } = useLocale();
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('lenden_token'));
  const [email, setEmail] = useState<string>(() => localStorage.getItem('lenden_email') || '');
  const [driverMode, setDriverMode] = useState<boolean>(
    () => localStorage.getItem('lenden_driver_mode') === 'true'
  );
  const [registrationMode, setRegistrationMode] = useState<string | null>(null);
  const demo = registrationMode === 'demo';
  const [restoring, setRestoring] = useState(false);
  const [resetResult, setResetResult] = useState('');
  useEffect(() => {
    apiRequest<{mode:string}>('/auth/registration-mode', {signal: AbortSignal.timeout(8000)})
      .then(data => setRegistrationMode(data.mode))
      .catch(() => setRegistrationMode('unavailable'));
  }, []);

  async function restoreDemo() {
    if (restoring || !window.confirm(t('Restore the four starter quantities and renew three sample offers? Existing orders and history are kept.'))) return;
    setRestoring(true);
    try {
      await apiRequest('/admin/demo/reset', {token, method: 'POST'});
      setResetResult('Demo stock and offers restored.');
    } catch {
      setResetResult('Could not restore the demo. Please retry.');
    } finally {
      setRestoring(false);
    }
  }

  const [health, setHealth] = useState<'checking' | 'ok' | 'down'>('checking');
  const [packCount, setPackCount] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [financeOrder, setFinanceOrder]=useState('');
  const [tab, setTab] = useState<TabKey>('catalogue');

  const claims = parseJwtPayload(token);
  const [fallbackRole, setFallbackRole] = useState<string>('');
  const [shopId,setShopId] = useState<number>();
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
    if (role === 'agent') {setIsVerified(true);setTab('finance');return;}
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
    let active = true;
    apiRequest<{ verified: boolean; id: number; represents_id: number | null }>('/verification/status', { token })
      .then((s) => {
        if (!active) return;
        setShopId(s.represents_id ?? s.id);
        setIsVerified(Boolean(s.verified));
        if (!s.verified) {
          setTab('verification');
        } else if (role === 'supplier' || role === 'retailer') {
          setTab(workspacePage(role));
        }
      })
      .catch(() => {
        if (!active) return;
        setIsVerified(false);
        setTab('verification');
      });
    return () => { active = false; };
  }, [role, token]);

  useEffect(() => {
    if ((role !== 'retailer' && role !== 'supplier') || !isVerified) return;
    const syncPage = () => setTab(workspacePage(role));
    window.addEventListener('hashchange', syncPage);
    return () => window.removeEventListener('hashchange', syncPage);
  }, [role, isVerified]);

  function navigate(key: TabKey) {
    if ((role === 'retailer' || role === 'supplier') && isVerified && key !== tab) {
      window.history.pushState(null, '', '#' + key);
    }
    setFinanceOrder('');
    setTab(key);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    if (!token || isVerified === null) return;
    window.scrollTo(0, 0);
    const active = document.querySelector<HTMLElement>('.workspace-nav [aria-current="page"]');
    if (tab === 'cart' && active?.parentElement) active.parentElement.scrollLeft = 0;
    else active?.scrollIntoView({block:'nearest', inline:'nearest'});
  }, [tab, token, isVerified]);

  function handleLogin(newToken: string, userEmail: string) {
    localStorage.setItem('lenden_token', newToken);
    localStorage.setItem('lenden_email', userEmail);
    localStorage.setItem('lenden_driver_mode', 'false');
    setToken(newToken);
    setEmail(userEmail);
    setDriverMode(false);
  }

  function handleDriverToken(driverToken: string, name: string) {
    localStorage.setItem('lenden_token', driverToken);
    localStorage.setItem('lenden_email', name);
    localStorage.setItem('lenden_driver_mode', 'true');
    setToken(driverToken);
    setEmail(name);
    setDriverMode(true);
    setTab('delivery');
  }

  function handleSignOut() {
    localStorage.removeItem('lenden_token');
    localStorage.removeItem('lenden_email');
    localStorage.removeItem('lenden_driver_mode');
    setShopId(undefined);
    setIsVerified(null);
    setResetResult('');
    window.history.replaceState(null, '', location.pathname + location.search);
    setPackCount(0);
    setToken(null);
    setEmail('');
    setDriverMode(false);
  }

  useEffect(() => {
    if (!token || !role || role === 'driver') return;
    apiRequest<{ unread_count: number }>('/notifications/unread-count', { token })
      .then((res) => setUnreadNotifications(res.unread_count))
      .catch(() => {});
  }, [token, role, tab]);

  const tabs: { key: TabKey; label: string; roles: string[] }[] = [
    { key: 'catalogue', label: 'Catalogue', roles: ['retailer'] },
    { key: 'cart', label: 'My Cart', roles: ['retailer'] },
    { key: 'orders', label: 'My Orders', roles: ['retailer'] },
    { key: 'inventory', label: 'Stock & receipts', roles: ['retailer'] },
    { key: 'incoming', label: 'Incoming Orders', roles: ['supplier'] },
    { key: 'products', label: 'My Products', roles: ['supplier'] },
    { key: 'delivery', label: role === 'driver' ? 'My delivery route' : 'Deliveries', roles: ['retailer', 'supplier', 'driver'] },
    { key: 'drivers', label: 'Driver applications', roles: ['admin'] },
    { key: 'complaints', label: 'Complaints', roles: ['retailer', 'supplier', 'admin'] },
    { key: 'finance', label: ['agent','admin'].includes(role)?'Inspections':'Credit ledger', roles: ['retailer','supplier','agent','admin'] },
    { key: 'invoices', label: 'Invoices & payments', roles: ['supplier','retailer'] },
    { key: 'analytics', label: role==='supplier'?'Sales heatmap':'Analytics privacy', roles: ['supplier','retailer'] },
    { key: 'returns', label: 'Returns', roles: ['retailer', 'supplier'] },
    { key: 'notifications', label: 'Notifications', roles: ['retailer', 'supplier', 'admin', 'agent'] },
    { key: 'governance', label: 'Admin & Audit', roles: ['admin'] },
    { key: 'verification', label: role === 'admin' ? 'Review applications' : 'Business verification', roles: ['retailer', 'supplier', 'admin'] },
  ];


  const isLockedUnverified = (role === 'retailer' || role === 'supplier') && isVerified === false;
  const visibleTabs = tabs.filter((t) => {
    if (!t.roles.includes(role)) return false;
    if (isLockedUnverified && !['verification', 'catalogue', 'products', 'notifications'].includes(t.key)) return false;
    return true;
  });

  return (
    <div className="min-h-screen flex flex-col">
      <header className={token ? "masthead" : "masthead entry-header"}>
        <div className="wordmark"><LenDenMark />LenDen<span className="brand-dot">.</span></div>
        <div className="mast-actions">
          {!token && demo && <strong className="demo-badge">{t('Demo mode')}</strong>}
          {health === 'down' && <span role="alert">{t('Service unavailable')}</span>}
          <button className="language" lang={lang === 'bn' ? 'en' : 'bn'} onClick={toggle} aria-label={lang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}><Languages size={17}/>{lang === 'bn' ? 'English' : 'বাংলা'}</button>
          {token && <button className="language" onClick={handleSignOut}><LogOut size={16}/>{t('Sign out')}</button>}
        </div>
      </header>

      {demo && token && <aside className="demo-strip">
        <strong>{t('Demo mode')}</strong>
        {role === 'admin' && <>
          <button disabled={restoring} onClick={restoreDemo}>{t('Restore demo stock and offers')}</button>
          <span role="status">{t(resetResult)}</span>
        </>}
      </aside>}
      {!token ? (
        <main className="entry-layout">
          <section className="entry-cover">
            <div className="entry-copy">
              <h1>
                <span className="hero-line-1">{t('Stock smarter.')}</span>
                <span className="hero-line-2">{t('Grow faster.')}</span>
              </h1>
              <p>{t('Order from multiple suppliers, track deliveries, and manage your shop’s stock in one place.')}</p>
            </div>
            <div className="pack-display" aria-hidden="true">
              {['tea','mustard-oil','biscuits'].map(key => <img key={key} src={'/products/' + key + '.webp'} alt="" />)}
            </div>
          </section>
          {registrationMode === null
            ? <div className="entry-card entry-loading" role="status">{t('Loading…')}</div>
            : <AuthPanel registrationMode={registrationMode} onLogin={handleLogin} onDriverToken={handleDriverToken} />}
        </main>
      ) : isVerified === null ? (
        <main role="status" className="p-6">{t('Loading…')}</main>
      ) : (
        <div className="workspace-layout">
          <nav aria-label="Workspace" className="workspace-nav">
            <AccountBadge key={token} role={role} token={token} email={email} shopId={shopId}/>
            {visibleTabs.map((item) => (
              <button
                key={item.key}
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={() => navigate(item.key)}
                data-page={item.key}
                aria-label={t(item.label)}
                className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${
                  tab === item.key
                    ? 'border-emerald-600 text-emerald-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {(() => { const Icon = { catalogue: ShoppingBasket, cart: ShoppingCart, orders: ClipboardList, inventory: Boxes, incoming: ClipboardList, products: PackageOpen, delivery: Truck, drivers: Truck, verification: ShieldCheck, complaints: MessagesSquare, finance: Wallet, analytics: Map, invoices: ReceiptText, returns: RotateCcw, notifications: Bell, governance: ShieldAlert }[item.key]; return <Icon size={18}/>; })()}
                {t(item.label)}
                {item.key === 'cart' && packCount > 0 && <span className="pack-count" aria-live="polite">{packCount}</span>}
                {item.key === 'notifications' && unreadNotifications > 0 && <span className="pack-count" aria-live="polite">{unreadNotifications}</span>}
              </button>
            ))}
          </nav>

          <main className="workspace-content min-w-0 w-full mx-auto p-4 md:p-6 space-y-4">
            {isLockedUnverified && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-sm">
                {t(role === 'retailer' ? 'Browse products while verification is pending. Approval unlocks ordering.' : 'Prepare product drafts while verification is pending. Approval unlocks publishing.')}
              </div>
            )}
            {tab === 'drivers' && role === 'admin' && <DriverReviews token={token}/>}
            {tab === 'verification' && (
              <VerificationTab token={token} role={role} onVerifiedChange={setIsVerified} />
            )}
            {(tab === 'catalogue' || (!isLockedUnverified && (tab === 'cart' || tab === 'orders'))) && (
              <CatalogueOrdersTab key={role} token={token} role={isLockedUnverified ? 'browser' : role}
                openLedger={id=>{navigate('finance');setFinanceOrder(String(id));}} view={tab} navigate={navigate} onPackCount={setPackCount} />
            )}
            {!isLockedUnverified && tab === 'inventory' && <InventoryTab token={token} />}
            {role==='supplier' && (tab==='products'||(!isLockedUnverified && tab==='incoming')) && <SupplierTab key={tab} section={tab} token={token} draftOnly={isLockedUnverified} />}
            {!isLockedUnverified && tab === 'delivery' && (
              <DeliveryRoutingTab shopId={shopId} token={token} role={role} />
            )}
            {!isLockedUnverified && tab==='finance' && <Finance initial={financeOrder} {...{token,role,demo}}/>}
            {!isLockedUnverified && tab==='analytics' && <AnalyticsHeatmapTab token={token} role={role} />}
            {!isLockedUnverified && tab==='invoices' && <InvoicesPaymentsTab token={token} role={role} />}
            {!isLockedUnverified && (tab==='complaints'||tab==='returns') && (
              <ComplaintsReturnsTab key={tab} section={tab} token={token} role={role} />
            )}
            {tab === 'notifications' && (
              <NotificationsTab token={token} onUnreadChange={setUnreadNotifications} />
            )}
            {tab === 'governance' && role === 'admin' && (
              <AdminGovernanceTab token={token} />
            )}
          </main>
        </div>
      )}
    </div>
  );
}

export default App;
