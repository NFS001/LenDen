import { PasswordField } from './PasswordField';
import { PhotoField } from './ProfilePhoto';
import { encodePhoto } from './workspaceTools';
import { DriverRegistration } from './Fleet';
import { useLocale } from '../locale';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LocationPicker, SavedPin, type Pin } from './LocationMap';
import { MapPin, ArrowLeft, Truck } from 'lucide-react';
import { ApiError, apiRequest } from '../api';

function normalizeDigits(value: string) {
  return value.replace(/[০-৯]/g, digit => String(digit.charCodeAt(0) - '০'.charCodeAt(0)));
}

interface AuthPanelProps {
  registrationMode: string;
  onLogin: (token: string, email: string) => void;
  onDriverToken: (token: string, name:string) => void;
}

export function AuthPanel({ registrationMode, onLogin, onDriverToken }: AuthPanelProps) {
  const { t } = useLocale();
  const [licence,setLicence]=useState<File>();
  const [scanning,setScanning]=useState(false);
  const [scanMessage,scanNote]=useState('');
  async function scan(file?:File){
    setLicence(undefined);scanNote('');
    if(!file)return;
    if(file.size>5*1024*1024){scanNote('Choose a file under 5 MB.');return}
    setLicence(file);setScanning(true);
    try{
      const fields=await (await import('./licenceScan')).scanLicence(file);
      setReg(prev=>({...prev,business_name:fields.business_name||prev.business_name,trade_license_no:fields.trade_license_no||prev.trade_license_no}));
      scanNote(fields.business_name && fields.trade_license_no?'Check the name and number below. An administrator will verify the licence.':'Check the details below. Your licence needs manual review.');
    }catch{scanNote('Enter the details below. Your licence needs manual review.')}
    finally{setScanning(false)}
  }
  const [photo,setPhoto]=useState<File|null>(null);
  const [mode, setMode] = useState<'login' | 'register' | 'driver'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [driverPassword, setDriverPassword] = useState('');
  const [error, setError] = useState<{message: string; field?: string} | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const registerLink = useRef<HTMLButtonElement>(null);
  const driverLink = useRef<HTMLButtonElement>(null);
  const previousMode = useRef(mode);
  useLayoutEffect(() => {
    const previous = previousMode.current;
    previousMode.current = mode;
    if (previous === mode) return;
    if (mode !== 'login' || success) heading.current?.focus();
    else (previous === 'driver' ? driverLink : registerLink).current?.focus();
  }, [mode, success]);

  useLayoutEffect(() => {
    if (!error) return;
    const field = error.field && document.getElementById('auth-' + error.field);
    if (field) field.focus();
    else document.getElementById('auth-error')?.scrollIntoView({block:'nearest'});
  }, [error]);

  function fieldProps(name: string) {
    const invalid = error?.field === name;
    return {
      id: 'auth-' + name,
      'aria-invalid': invalid || undefined,
      'aria-describedby': invalid ? 'auth-error' : undefined,
    };
  }

  function reportError(err: unknown) {
    if (err instanceof ApiError && err.status === 401) {
      setError({message: t(mode === 'driver'
        ? 'Check your phone and password. Your account needs approval and a valid licence.'
        : 'Check your email and password and try again.')});
    } else if (err instanceof ApiError && err.status >= 500) {
      setError({message: t(mode === 'register'
        ? 'The server could not complete registration. Please try again shortly.'
        : 'The server could not complete sign-in. Please try again shortly.')});
    } else if (err instanceof ApiError) {
      const message = err.message.replace(/body\.([a-z_]+): /g, (_, key: string) => key.replace(/_/g, ' ') + ': ');
      setError({field:err.field, message});
    } else {
      setError({message: t(mode === 'register'
        ? 'Registration failed. Check your connection and try again.'
        : 'Sign-in failed. Check your connection and try again.')});
    }
  }

  function switchMode(next: typeof mode) {
    setPhoto(null);
    setMode(next);
    setError(null);
    setSuccess(null);
    setDriverPassword('');
  }

  const [reg, setReg] = useState({
    account_type: 'retailer',
    business_name: '',
    owner_name: '',
    email: '',
    password: '',
    phone: '',
    address: '',
    area: '',
    trade_license_no: '',
    invite_code: '',
    represents_phone: '',
    tin: '',
  });
  const [pin, setPin] = useState<Pin | null>(null);
  const [centres,setCentres]=useState<Record<string,[number,number]>>({});
  useEffect(()=>{
    apiRequest('/locations/neighbourhoods').then(setCentres).catch(()=>setCentres({}));
  },[]);
  function confirmEntrance(point:Pin){
    setPin(point);setEditingPin(false);
    const closest=Object.entries(centres).map(([name,[lat,lng]])=>({
      name,km:Math.hypot((point.latitude-lat)*111,(point.longitude-lng)*102)
    })).sort((a,b)=>a.km-b.km)[0];
    if(closest && closest.km<=2)setReg(prev=>({...prev,area:closest.name}));
  }
  const [editingPin, setEditingPin] = useState(false);
  const [repLinkMode, setRepLinkMode] = useState<'none' | 'invite' | 'phone'>('none');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ access_token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onLogin(res.access_token, email);
    } catch (err) {
      reportError(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      const payload: Record<string, any> = { ...reg };
      if(photo)payload.profile_photo=await encodePhoto(photo);
      if (repLinkMode === 'none' && pin) payload.location = pin;
      if (!payload.tin) delete payload.tin;
      if (repLinkMode !== 'invite' || !payload.invite_code) delete payload.invite_code;
      if (repLinkMode !== 'phone' || !payload.represents_phone) delete payload.represents_phone;
      const res = await apiRequest<any>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if(licence && repLinkMode==='none'){
        try{
          const login=await apiRequest('/auth/login',{method:'POST',body:JSON.stringify({email:reg.email,password:reg.password})});
          const body=new FormData();
          body.append('doc_type','trade_license');body.append('file',licence);
          await apiRequest('/verification/documents',{token:login.access_token,method:'POST',body});
          onLogin(login.access_token,reg.email);
          return;
        }catch{
          setEmail(reg.email);setMode('login');setLicence(undefined);
          setError({message:t('Account created. Sign in and upload the licence again under Business verification.')});
          return;
        }
      }
      setSuccess(
        t("Registered {}. Sign in to complete verification.", res.email || reg.email)
      );

      setEmail(reg.email);
      setPassword(reg.password);
      setPhoto(null);
      setReg({...reg, password:''});
      setMode('login');
    } catch (err) {
      reportError(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleDriverSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ access_token: string; name:string }>('/driver/login', {
        method: 'POST',
        body: JSON.stringify({
          phone: driverPhone,
          password: driverPassword,
        }),
      });
      onDriverToken(res.access_token,res.name);
    } catch (err) {
      reportError(err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="entry-card" onChange={() => { if (error) setError(null); }}>
      {mode !== 'login' && (
        <button disabled={loading} className="auth-back" type="button" onClick={() => switchMode('login')}>
          <ArrowLeft size={16} />{t('Back to sign in')}
        </button>
      )}
      <div className="auth-title">
        <h2 tabIndex={-1} ref={heading}>{t(mode === 'login' ? 'Sign in' : mode === 'driver' ? 'Driver login'
        : 'Register business')}</h2>
      </div>
      {registrationMode === 'unavailable' && <p role="alert">{t('Registration is unavailable. Refresh to retry.')}</p>}
      {error && (
        <div id="auth-error" role="alert" className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
          {error.message}
        </div>
      )}
      {success && (
        <div role="status" className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">
          {success}
        </div>
      )}

      {mode === 'login' && (
        <>
          <form aria-describedby={error ? "auth-error" : undefined} onSubmit={handleLogin} className="sign-in-form">
            <label>
              {t('Email')}
              <input {...fieldProps('email')} type="email" required autoComplete="off" value={email}
                onChange={e => {
                  setEmail(e.target.value);
                }} />
            </label>
            <PasswordField label={t('Password')} {...fieldProps('password')} required autoComplete="off" value={password}
                onChange={e => setPassword(e.target.value)} placeholder={t('Enter account password')} />
            <button type="submit" disabled={loading}>
              {loading ? t('Signing in...') : t('Sign in')}
            </button>
          </form>
          <div className="auth-links">
            <button type="button" ref={registerLink} disabled={registrationMode === 'unavailable' || loading}
              onClick={() => switchMode('register')}>
              {t('Register business')}
            </button>
            <button type="button" ref={driverLink} disabled={loading} onClick={() => switchMode('driver')}>
              <Truck size={16} aria-hidden="true" />{t('Driver login')}
            </button>
          </div>
        </>
      )}

      {mode === 'register' && (
        <form aria-describedby={error ? "auth-error" : undefined} onSubmit={handleRegister} className="registration-form grid grid-cols-2 gap-3">
          {registrationMode === 'demo' && <p className="col-span-2">{t("Use non-sensitive documents for registration.")}</p>}
          <div className="col-span-2">
            <label htmlFor="auth-account_type" className="block text-xs font-medium text-slate-700 mb-1">{t("Account Type")}</label>
            <select {...fieldProps('account_type')}
              value={reg.account_type}
              onChange={(e) => {
                setPin(null);
                setEditingPin(false);
                setReg({ ...reg, account_type: e.target.value });
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            >
              <option value="retailer">{t("Retailer")}</option>
              <option value="supplier">{t("Supplier")}</option>
            </select>
          </div>
          <div className="col-span-2 p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
            <label htmlFor="auth-applying" className="block text-xs font-medium text-slate-700"> {t("Applying as")} </label>
            <select {...fieldProps('applying')}
              value={repLinkMode}
              onChange={(e) => {
                setEditingPin(false);
                setRepLinkMode(e.target.value as typeof repLinkMode);
              }}
              className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="none">{t("Business proprietor")}</option>
              <option value="invite">{t("Staff with invite code")}</option>
              <option value="phone">{t("Staff with phone and licence")}</option>
            </select>
            {repLinkMode === 'invite' && (
              <div>
                <label htmlFor="auth-invite_code" className="block text-xs font-medium text-slate-700 mb-1">{t("Staff invite code")}</label>
                <input {...fieldProps('invite_code')} minLength={4} maxLength={64}
                  placeholder="LND-A1B2C3D4"
                  required value={reg.invite_code}
                  onChange={(e) => setReg({ ...reg, invite_code: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
            )}
            {repLinkMode === 'phone' && (
              <div>
                <label htmlFor="auth-represents_phone" className="block text-xs font-medium text-slate-700 mb-1">{t("Proprietor verified phone")}</label>
                <input {...fieldProps('represents_phone')} minLength={5} maxLength={20} type="tel"
                  placeholder="017XXXXXXXX"
                  required value={reg.represents_phone}
                  onChange={(e) => setReg({ ...reg, represents_phone: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
                />
              </div>
            )}
            <p className="text-sm" aria-live="polite">
              {t(repLinkMode === 'none'
                ? 'Verify your identity and phone, then submit your business documents.'
                : 'Enter the business licence, verify your own identity and phone, and submit an authorization letter. Your proprietor confirms access before admin approval.')}
            </p>
          </div>
          {repLinkMode==='none' && <div className="rounded-lg border p-3 space-y-2">
            <label>{t('Scan trade licence')}<input className="block w-full text-sm" type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={loading||scanning} onChange={e=>void scan(e.target.files?.[0])}/></label>
            <p className="text-xs" role="status">{t(scanning?'Reading licence…':scanMessage||'PDF, JPG or PNG up to 5 MB. You can upload later. Trading requires admin approval.')}</p>
          </div>}
          <div>
            <label htmlFor="auth-business_name" className="block text-xs font-medium text-slate-700 mb-1">{t("Business Name")}</label>
            <input {...fieldProps('business_name')} minLength={2} maxLength={120}
              required
              value={reg.business_name}
              onChange={(e) => setReg({ ...reg, business_name: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="auth-owner_name" className="block text-xs font-medium text-slate-700 mb-1">{t("Owner Name")}</label>
            <input {...fieldProps('owner_name')} minLength={2} maxLength={120}
              required
              value={reg.owner_name}
              onChange={(e) => setReg({ ...reg, owner_name: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">{t("Email")}</label>
            <input {...fieldProps('email')}
              type="email"
              required
              value={reg.email}
              onChange={(e) => setReg({ ...reg, email: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <PasswordField label={t("Password (min 12 chars)")} labelClassName="block text-xs font-medium text-slate-700"
              {...fieldProps('password')} autoComplete="new-password"
              required
              minLength={12} maxLength={256}
              placeholder={t("At least 12 characters")}
              value={reg.password}
              onChange={(e) => setReg({ ...reg, password: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="auth-phone" className="block text-xs font-medium text-slate-700 mb-1">{t("Phone")}</label>
            <input {...fieldProps('phone')} minLength={5} maxLength={20} type="tel" autoComplete="tel" placeholder="+88017XXXXXXXX"
              required
              value={reg.phone}
              onChange={(e) => setReg({ ...reg, phone: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div hidden={!!pin && !editingPin && repLinkMode==='none' && reg.account_type==='retailer'}>
            <label htmlFor="auth-area" className="block text-xs font-medium text-slate-700 mb-1">{t("Area")}</label>
            <input {...fieldProps('area')} minLength={2} maxLength={100} placeholder={t("e.g. Gulshan")}
              required
              value={reg.area}
              onChange={(e) => setReg({ ...reg, area: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="col-span-2">
            <label htmlFor="auth-address" className="block text-xs font-medium text-slate-700 mb-1">{t("Address")}</label>
            <input {...fieldProps('address')} minLength={5} maxLength={255} autoComplete="street-address" placeholder={t("Street and building")}
              required
              value={reg.address}
              onChange={(e) => setReg({ ...reg, address: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="auth-trade_license_no" className="block text-xs font-medium text-slate-700 mb-1">{t("Trade License No")}</label>
            <input {...fieldProps('trade_license_no')} minLength={1} maxLength={40}
              required={repLinkMode!=="none"}
              placeholder={t("e.g. TL-2026-999")}
              value={reg.trade_license_no}
              onChange={(e) => setReg({ ...reg, trade_license_no: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label htmlFor="auth-tin" className="block text-xs font-medium text-slate-700 mb-1">{t(reg.account_type === "supplier" ? "TIN (required)" : "TIN (Optional)")}</label>
            <input {...fieldProps('tin')} minLength={1} maxLength={20}
              required={reg.account_type === 'supplier'} value={reg.tin}
              onChange={(e) => setReg({ ...reg, tin: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <PhotoField file={photo} onChange={setPhoto}/>
          {repLinkMode === 'none' && reg.account_type === 'retailer' && (
            <div className="pin-panel col-span-2">
              <div className="pin-head">
                <strong><MapPin size={18}/>{t('Shop entrance')}</strong>
                {!editingPin && <button type="button" onClick={()=>setEditingPin(true)}>
                  {t(pin ? 'Edit pin' : 'Set on map')}
                </button>}
              </div>
              {editingPin ? <LocationPicker value={pin}
                onConfirm={confirmEntrance} onCancel={()=>setEditingPin(false)}/>
                : pin ? <><SavedPin pin={pin}/><label>{t('Confirm neighbourhood')}
                  <input required minLength={2} maxLength={100} list="dhaka-localities" className="w-full" value={reg.area}
                    onChange={e=>setReg({...reg,area:e.target.value})}/>
                  <datalist id="dhaka-localities">{Object.keys(centres).map(name=><option key={name}>{name}</option>)}</datalist>
                </label></> : <p>{t('Optional now. Confirm before dispatch.')}</p>}
            </div>
          )}
          <button
            type="submit"
            disabled={loading || scanning || editingPin}
            className="col-span-2 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg text-sm disabled:opacity-50"
          >
            {loading ? t("Registering...") : t("Create Business Account")}
          </button>
        </form>
      )}

      {mode === 'driver' && <>
        <form aria-describedby={error ? "auth-error" : undefined} onSubmit={handleDriverSubmit} className="space-y-4">
          <p className="text-sm text-slate-600">{t('Sign in to see your assigned shops and delivery route.')}</p>
          <label className="block text-sm">{t('Driver phone')}
            <input {...fieldProps('phone')} required type="tel" autoComplete="off" value={driverPhone}
              onChange={e=>setDriverPhone(normalizeDigits(e.target.value))} placeholder="01XXXXXXXXX"
              className="block w-full mt-1 px-3 py-2 border rounded-lg"/>
          </label>
          <PasswordField label={t('Password')} labelClassName="block text-sm" {...fieldProps('password')} required autoComplete="off" value={driverPassword}
              onChange={e=>setDriverPassword(e.target.value)} className="block w-full px-3 py-2 border rounded-lg"/>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg text-sm disabled:opacity-50"
          >
            {loading ? t("Signing in...") : t("Sign In as Driver")}
          </button>
        </form>
        <DriverRegistration/>
      </>}
    </div>
  );
}
