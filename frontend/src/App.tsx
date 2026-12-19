import {asset} from './asset';
import {Recovery} from './components/Recovery';
import './polish.css';
import {ActionCentre} from './components/ActionCentre';
import { Ellipsis } from 'lucide-react';
import './components/inventory.css';
import './refinements.css';
import {QuickStock} from './components/QuickStock';
import {OrderSheet} from './components/OrderSheet';
import { Wallet } from 'lucide-react';
import { Map, ReceiptText } from 'lucide-react';
import { DriverReviews } from './components/Fleet';
import { lazy, Suspense, useEffect, useState } from 'react';
import { apiRequest, parseJwtPayload } from './api';
import { RotateCcw, ClipboardList, ShoppingCart, ShoppingBasket, PackageOpen, Truck, ShieldCheck, Boxes, MessagesSquare, Languages, LogOut } from 'lucide-react';
import { useLocale } from './locale';
import { AccountBadge } from './components/ProfilePhoto';
import './components/workspace.css';
import { AuthPanel } from './components/AuthPanel';

import {useInbox} from './components/useInbox';
import {Inbox,Bubble} from './components/Activity';
import {adminPages,useAdministration} from './components/useAdministration';
import {openSummary} from './components/orderTools';
import {LayoutDashboard,Users,History} from 'lucide-react';

const AnalyticsHeatmapTab = lazy(()=>import('./components/AnalyticsHeatmapTab').then(m=>({default:m.AnalyticsHeatmapTab})));
const Administration = lazy(() => import('./components/Administration').then(m => ({default: m.Administration})));
const Finance = lazy(() => import('./components/Finance').then(m => ({default: m.Finance})));
const InvoicesPaymentsTab = lazy(() => import('./components/InvoicesPaymentsTab').then(m => ({default: m.InvoicesPaymentsTab})));
const VerificationTab = lazy(() => import('./components/VerificationTab').then(m => ({default: m.VerificationTab})));
const CatalogueOrdersTab = lazy(() => import('./components/CatalogueOrdersTab').then(m => ({default: m.CatalogueOrdersTab})));
const InventoryTab = lazy(() => import('./components/InventoryTab').then(m => ({default: m.InventoryTab})));
const SupplierTab = lazy(() => import('./components/SupplierTab').then(m => ({default: m.SupplierTab})));
const DeliveryRoutingTab = lazy(() => import('./components/DeliveryRoutingTab').then(m => ({default: m.DeliveryRoutingTab})));
const ComplaintsReturnsTab = lazy(() => import('./components/ComplaintsReturnsTab').then(m => ({default: m.ComplaintsReturnsTab})));

type TabKey = keyof typeof adminPages
  | 'drivers'
  | 'verification'
  | 'catalogue'
  | 'messages'
  | 'orders'
  | 'cart'
  | 'inventory'
  | 'incoming'
  | 'products'
  | 'delivery'
  | 'complaints'
  | 'finance' | 'analytics' | 'invoices' | 'returns';

const retailerPages: TabKey[] = ['catalogue','messages','cart','orders','inventory','delivery','complaints','returns','finance','invoices','verification'];

const supplierPages: TabKey[] = ['incoming','messages','products','delivery','complaints','returns','finance','analytics','invoices','verification'];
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

const adminEntry = /^\/admin\/login\/?$/.test(location.pathname);
const sessionStore = adminEntry ? sessionStorage : localStorage;
const tokenKey = adminEntry ? 'lenden_admin_token' : 'lenden_token';
const emailKey = adminEntry ? 'lenden_admin_email' : 'lenden_email';

import {Rooms,useRooms} from './components/useRooms';
import {Messages} from './components/DeliveryChat';
import {ShareTrip} from './components/LiveDelivery';

export function App() {
  const { lang, toggle, t } = useLocale();
  const [token, setToken] = useState<string | null>(() => {
    const saved = sessionStore.getItem(tokenKey);
    return saved && (parseJwtPayload(saved)?.role === 'admin') === adminEntry ? saved : null;
  });
  const [email, setEmail] = useState<string>(() => sessionStore.getItem(emailKey) || '');
  const [driverMode, setDriverMode] = useState<boolean>(
    () => !adminEntry && localStorage.getItem('lenden_driver_mode') === 'true'
  );
  const [registrationMode, setRegistrationMode] = useState<string | null>(null);
  const demo = registrationMode === 'demo';
  useEffect(() => {
    apiRequest<{mode:string}>('/auth/registration-mode', {signal: AbortSignal.timeout(8000)})
      .then(data => setRegistrationMode(data.mode))
      .catch(() => setRegistrationMode('unavailable'));
  }, []);

  const [health, setHealth] = useState<'checking' | 'ok' | 'down'>('checking');
  const [mobile,setMobile] = useState(()=>matchMedia('(max-width:850px)').matches);
  useEffect(()=>{
    const media=matchMedia('(max-width:850px)');
    const sync=()=>setMobile(media.matches);
    media.addEventListener('change',sync);
    return ()=>media.removeEventListener('change',sync);
  },[]);
  const [packCount, setPackCount] = useState(0);
  const [financeOrder, setFinanceOrder]=useState('');
  const [tab, setTab] = useState<TabKey>(() => {
    const role = parseJwtPayload(token)?.role;
    return driverMode || role === 'driver' ? 'delivery' : role === 'agent' ? 'finance' : role === 'admin' ? 'overview' : 'catalogue';
  });

  const claims = parseJwtPayload(token);
  const [fallbackRole, setFallbackRole] = useState<string>('');
  const [shopId,setShopId] = useState<number>();
  const [verifiedBusiness, setIsVerified] = useState<boolean | null>(null);
  const role: string = driverMode ? 'driver' : claims?.role || fallbackRole;
  const business=role==='retailer'||role==='supplier';
  const isVerified = business ? verifiedBusiness : role ? true : null;
  const inbox=useInbox(business?token:null, isVerified || tab==="verification" ? tab : undefined);
  const chat=useRooms(token&&isVerified&&(business||role==='driver')&&(!inbox.feed?.staff||inbox.feed.permissions.includes('delivery'))?token:null,role);
  const unreadChat=chat.feed.items.reduce((n,r)=>n+(r.unread||0),0);
  const admin=useAdministration(role==='admin'?token:null,tab);
  const [focus,setFocus]=useState<{page:string;ref?:string;detail:string;id:number}>();
  useEffect(()=>{
    window.addEventListener('session-expired',handleSignOut);
    return ()=>window.removeEventListener('session-expired',handleSignOut);
  },[]);

  useEffect(() => {
    if (!token || driverMode || claims?.role) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        await apiRequest('/admin/verification?limit=1', { token });
        if (!cancelled) { setFallbackRole('admin'); setTab('overview'); }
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
    if (role !== 'retailer' && role !== 'supplier') return;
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

  useEffect(()=>{
    const dirty=(e:Event)=>{
      const form=(e.target as HTMLElement).closest<HTMLFormElement>('#supplier-product-form,#order-detail,.case-new form,.handoff form,.auth-register form,form[data-draft]');
      if(form)form.dataset.unsaved='true';
    };
    const submitted=(e:Event)=>{
      const form=e.target as HTMLFormElement;
      if(form.dataset?.unsaved)delete form.dataset.unsaved;
    };
    const warn=(e:BeforeUnloadEvent)=>{if(document.querySelector('form[data-unsaved]')){e.preventDefault();e.returnValue=true}};
    document.addEventListener('input',dirty);document.addEventListener('submit',submitted,true);window.addEventListener('beforeunload',warn);
    return ()=>{document.removeEventListener('input',dirty);document.removeEventListener('submit',submitted,true);window.removeEventListener('beforeunload',warn)}
  },[]);
  function navigate(key: TabKey) {
    if(key!==tab&&document.querySelector('form[data-unsaved]')&&!window.confirm(t('Discard unsaved changes?')))return false;
    document.querySelector<HTMLDialogElement>('#more-pages')?.close();
    setFocus(undefined);
    if ((role === 'retailer' || role === 'supplier') && isVerified && key !== tab) {
      window.history.pushState(null, '', '#' + key);
    }
    setFinanceOrder('');
    setTab(key);
    window.scrollTo(0, 0);
    return true;
  }

  useEffect(() => {
    if (!token || isVerified === null) return;
    window.scrollTo(0, 0);
    const active = document.querySelector<HTMLElement>('.workspace-nav [aria-current="page"]');
    if(!mobile) active?.scrollIntoView({block:'nearest', inline:'nearest'});
  }, [tab, token, isVerified,mobile]);

  function handleLogin(newToken: string, userEmail: string) {
    sessionStore.setItem(tokenKey, newToken);
    sessionStore.setItem(emailKey, userEmail);
    if (!adminEntry) localStorage.setItem('lenden_driver_mode', 'false');
    const role = parseJwtPayload(newToken)?.role;
    setTab(role === 'agent' ? 'finance' : role === 'admin' ? 'overview' : 'catalogue');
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
    setFocus(undefined);
    sessionStore.removeItem(tokenKey);
    sessionStore.removeItem(emailKey);
    if (!adminEntry) localStorage.removeItem('lenden_driver_mode');
    setFallbackRole('');
    setShopId(undefined);
    setIsVerified(null);
    window.history.replaceState(null, '', location.pathname + location.search);
    setPackCount(0);
    setToken(null);
    setEmail('');
    setDriverMode(false);
  }

  const tabs: { key: TabKey; label: string; roles: string[] }[] = [
    { key: 'catalogue', label: 'Catalogue', roles: ['retailer'] },
    { key: 'cart', label: 'My Cart', roles: ['retailer'] },
    { key: 'orders', label: 'My Orders', roles: ['retailer'] },
    { key: 'inventory', label: 'Stock & receipts', roles: ['retailer'] },
    { key: 'incoming', label: 'Incoming Orders', roles: ['supplier'] },
    { key: 'products', label: 'My Products', roles: ['supplier'] },
    { key: 'delivery', label: role === 'driver' ? 'My delivery route' : 'Deliveries', roles: ['retailer', 'supplier', 'driver'] },
    { key: 'messages', label:'Messages', roles:['supplier','retailer','driver'] },
    { key: 'drivers', label: 'Driver applications', roles: ['admin'] },
    { key: 'complaints', label: 'Complaints', roles: ['retailer', 'supplier', 'admin'] },
    { key: 'finance', label: ['agent','admin'].includes(role)?'Inspections':'Business ledger', roles: ['retailer','supplier','agent','admin'] },
    { key: 'invoices', label: 'Invoices & payments', roles: ['supplier','retailer'] },
    { key: 'analytics', label: 'Sales heatmap', roles: ['supplier'] },
    { key: 'returns', label: 'Returns', roles: ['retailer', 'supplier'] },
    { key: 'verification', label: role === 'admin' ? 'Review applications' : 'Business verification', roles: ['retailer', 'supplier', 'admin'] },
  ];


  const isLockedUnverified = (role === 'retailer' || role === 'supplier') && isVerified === false;
  const visibleTabs = role==='admin' ? (Object.keys(adminPages) as (keyof typeof adminPages)[]).map(key=>({key,label:adminPages[key]})) : tabs.filter((t) => {
    const needed:Record<string,string>={messages:'delivery',finance:'payments',invoices:'payments',analytics:'analytics',inventory:'inventory',delivery:'delivery',products:'products',incoming:'orders',orders:'orders',cart:'orders',complaints:'orders',returns:'orders'};
    if(inbox.feed?.staff && needed[t.key] && !inbox.feed.permissions.includes(needed[t.key]))return false;
    if (!t.roles.includes(role)) return false;
    if (isLockedUnverified && t.key !== 'verification') return false;
    return true;
  });

  if (inbox.feed?.staff && isVerified && visibleTabs.length && !visibleTabs.some(item => item.key === tab)) {
    setTab(visibleTabs[0].key as TabKey);
  }

  const homeKey = role === 'driver' ? 'delivery' : role === 'supplier' ? 'incoming'
    : role === 'admin' ? 'overview' : role === 'agent' ? 'finance' : 'catalogue';
  const home = visibleTabs.find(item => item.key === homeKey) ?? visibleTabs[0];
  const logo = <><LenDenMark />LenDen<span className="brand-dot">.</span></>;
  const canOrder=visibleTabs.some(item=>item.key==='cart');
  const dock=mobile && (business || role==='admin');
  const keys=role==='retailer'?['catalogue','orders','inventory']:role==='supplier'?['incoming','products','delivery','analytics']:['overview','accounts','audit'];
  const primary=keys.flatMap(key=>visibleTabs.filter(item=>item.key===key));
  const shortNames:Partial<Record<TabKey,string>>={catalogue:'Home',orders:'Orders',inventory:'Stock',incoming:'Orders',products:'Products',delivery:'Deliveries',analytics:'Analytics',accounts:'Users',audit:'Activity'};
  const scanner=token && role==='retailer' && isVerified && (!inbox.feed?.staff||inbox.feed.permissions.includes('inventory')) && <QuickStock key={token} token={token}/>;
  const account=token && <AccountBadge key={token} role={role} token={token} email={email} shopId={shopId}/>;
  const pageButton=(item:typeof visibleTabs[number], short?:string)=>(
<button
                key={item.key}
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={() => navigate(item.key)}
                data-page={item.key}
                aria-label={t(short || item.label)}
                className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${
                  tab === item.key
                    ? 'border-emerald-600 text-emerald-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {(() => { const Icon = { messages:MessagesSquare,overview:LayoutDashboard, accounts:Users, audit:History, catalogue: ShoppingBasket, cart: ShoppingCart, orders: ClipboardList, inventory: Boxes, incoming: ClipboardList, products: PackageOpen, delivery: Truck, drivers: Truck, verification: ShieldCheck, complaints: MessagesSquare, finance: Wallet, analytics: Map, invoices: ReceiptText, returns: RotateCcw }[item.key]; return <Icon size={18}/>; })()}
                {t(short || item.label)}
                {item.key==='messages'&&unreadChat>0&&<b className="chat-count">{unreadChat}</b>}
                <Bubble page={item.key} feed={inbox.feed} count={role==='admin'?admin.counts[item.key]:0}/>
                {item.key === 'cart' && packCount > 0 && <span className="pack-count" aria-live="polite">{packCount}</span>}
              </button>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <header className={token ? "masthead" : "masthead entry-header"}>
        {token && home ? (
          <button type="button" className="wordmark" aria-label={'LenDen - '+t(home.label)}
            onClick={()=>navigate(home.key as TabKey)}>{logo}</button>
        ) : <div className="wordmark">{logo}</div>}
        <div className="mast-actions">
          {token && dock && canOrder && <button aria-label={t('My Cart')} className="language mini-cart" onClick={()=>navigate('cart')}><ShoppingCart size={17}/>{packCount||''}</button>}
          {token && business && <Inbox key={token} token={token} inbox={inbox} go={n=>{
            if(!navigate((isLockedUnverified?'verification':n.page) as TabKey))return;
            setFocus(n);
            if(n.order_id && isVerified)openSummary(n.order_id);
          }}/>}
          {health === 'down' && <span role="alert">{t('Service unavailable')}</span>}
          <button className="language" lang={lang === 'bn' ? 'en' : 'bn'} onClick={toggle} aria-label={lang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}><Languages size={17}/>{lang === 'bn' ? 'English' : 'বাংলা'}</button>
          {token&&<Recovery token={token} driver={role==="driver"}/>}
          {token && <button className="language sign-out" aria-label={t('Sign out')} title={t('Sign out')} onClick={handleSignOut}><LogOut size={16}/><span>{t('Sign out')}</span></button>}
        </div>
      </header>

      {!token ? (
        adminEntry ? <main className="admin-entry">
          <AuthPanel admin registrationMode="admin" onLogin={handleLogin} onDriverToken={handleDriverToken}/>
        </main> : <main className="entry-layout">
          <section className="entry-cover">
            <div className="entry-copy">
              <h1>
                <span className="hero-line-1">{t('Stock smarter.')}</span>
                <span className="hero-line-2">{t('Grow faster.')}</span>
              </h1>
              <p>{t('Order from multiple suppliers, track deliveries, and manage your shop’s stock in one place.')}</p>
            </div>
            <div className="pack-display" aria-hidden="true">
              {['tea','mustard-oil','biscuits'].map(key => <img key={key} {...asset('/products/' + key + '.webp')} alt="" />)}
            </div>
          </section>
          {registrationMode === null
            ? <div className="entry-card entry-loading" role="status">{t('Loading…')}</div>
            : <AuthPanel registrationMode={registrationMode} onLogin={handleLogin} onDriverToken={handleDriverToken} />}
        </main>
      ) : isVerified === null ? (
        <main role="status" className="p-6">{t('Loading…')}</main>
      ) : (
        <Rooms.Provider value={chat.feed.items}><div className={dock?'workspace-layout dock-layout':'workspace-layout'}>

          <OrderSheet key={token} token={token} role={role} go={(page,ref)=>{
            navigate(page as TabKey);
            if(page==='finance')setFinanceOrder(ref);
            setFocus({page,ref,id:Date.now(),detail:''});
          }}/>
          <nav aria-label="Workspace" className="workspace-nav">

            {dock ? <>
              {primary.slice(0,2).map(item=>pageButton(item,shortNames[item.key]))}
              {scanner}
              {primary.slice(2).map(item=>pageButton(item,shortNames[item.key]))}
              <button type="button" data-active={!primary.some(item=>item.key===tab)} aria-haspopup="dialog" aria-controls="more-pages" onClick={()=>document.querySelector<HTMLDialogElement>('#more-pages')?.showModal()}>
                <Ellipsis size={20}/>{t('More')}{unreadChat>0&&<b className="chat-count">{unreadChat}</b>}
              </button>
            </> : <>{account}{visibleTabs.map(item=>pageButton(item))}</>}
          </nav>
          {!dock && scanner}
          {dock && <dialog id="more-pages" className="more-pages" aria-label={t('More')} onClick={e=>{if(e.target===e.currentTarget)e.currentTarget.close()}}>
            <div>
              <form method="dialog"><button className="language">{t('Close')}</button></form>
              {account}
              {visibleTabs.filter(item=>!primary.includes(item)).map(item=>pageButton(item))}
            </div>
          </dialog>}

          <main className="workspace-content min-w-0 w-full mx-auto p-4 md:p-6 space-y-4">
            {!isLockedUnverified&&((role==='retailer'&&tab==='catalogue')||(role==='supplier'&&tab==='incoming')||(role==='admin'&&tab==='overview'))&&
              <ActionCentre key={token} token={token} admin={role==='admin'} go={(page,ref)=>{
                if(navigate(page as TabKey)&&ref)setFocus({page,ref,id:Date.now(),detail:''});
              }}/>}
            {isLockedUnverified && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-sm">
                {t('Complete verification here. An administrator must approve your business before you can start.')}
              </div>
            )}
            <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
              {role==='driver'&&<ShareTrip token={token}/>}
            {tab==='messages'&&!isLockedUnverified&&<Messages key={focus?.id||token} path={chat.path} role={role} token={token} initial={focus?.ref}/>}
            {role==='admin' && ['overview','accounts','audit'].includes(tab) && <Administration page={tab} token={token} admin={admin} go={navigate}/>}
              {tab === 'drivers' && role === 'admin' && <DriverReviews token={token}/>}
              {tab === 'verification' && (
                <VerificationTab token={token} role={role} onVerifiedChange={setIsVerified} />
              )}
              {!isLockedUnverified && (tab === 'catalogue' || tab === 'cart' || tab === 'orders') && (
                <CatalogueOrdersTab key={role+(focus?.id||'')} focus={focus?.page==='catalogue'?focus.detail:undefined} token={token} role={!canOrder ? 'browser' : role}
                  trackOrder={id=>{navigate('delivery');setFocus({page:'delivery',ref:String(id),id,detail:''})}}
                  openLedger={id=>{navigate('finance');setFinanceOrder(String(id));}} view={tab} navigate={navigate} onPackCount={setPackCount} />
              )}
              {!isLockedUnverified && tab === 'inventory' && <InventoryTab key={focus?.id} focus={focus?.ref} token={token} />}
              {role==='supplier' && !isLockedUnverified && (tab==='products'||tab==='incoming') && <SupplierTab key={tab+(focus?.id||'')} initialOrder={focus?.page==='incoming'?focus.ref:undefined} section={tab} token={token} draftOnly={isLockedUnverified} />}
              {!isLockedUnverified && tab === 'delivery' && (
                <DeliveryRoutingTab key={focus?.id} initialOrder={focus?.page==='delivery'?focus.ref:undefined} shopId={shopId} token={token} role={role} />
              )}
              {!isLockedUnverified && tab==='finance' && <Finance key={focus?.id} initial={financeOrder} {...{token,role,demo}}/>}
              {role==='supplier' && !isLockedUnverified && tab==='analytics' && <AnalyticsHeatmapTab token={token} role={role} />}
              {!isLockedUnverified && tab==='invoices' && <InvoicesPaymentsTab token={token} role={role} />}
              {!isLockedUnverified && (tab==='complaints'||tab==='returns') && (
                <ComplaintsReturnsTab key={tab+(focus?.id||'')} orderRef={focus?.page==='returns'?focus.ref:undefined}
                  startReturn={ref=>{navigate('returns');setFocus({page:'returns',ref,id:Date.now(),detail:''})}} focus={focus?.page===tab?focus.ref:undefined} section={tab} token={token} role={role} />
              )}
            </Suspense>
          </main>
        </div></Rooms.Provider>
      )}
    </div>
  );
}

export default App;
