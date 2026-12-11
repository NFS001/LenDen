import { useEffect, useState } from 'react';
import { apiRequest } from '../api';

interface AuthPanelProps {
  onLogin: (token: string, email: string) => void;
  onDriverToken: (token: string) => void;
}

export function AuthPanel({ onLogin, onDriverToken }: AuthPanelProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'driver'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [driverPlanId, setDriverPlanId] = useState('');
  const [driverOtp, setDriverOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<string | null>(null);
  useEffect(() => {
    apiRequest<{ mode: string }>('/auth/registration-mode', {})
      .then(({ mode }) => setRegistrationMode(mode))
      .catch(() => setError('Registration is unavailable. Refresh to retry.'));
  }, []);

  const [reg, setReg] = useState({
    account_type: 'retailer',
    business_name: '',
    owner_name: '',
    email: '',
    password: '',
    phone: '+8801711000000',
    address: '12 Gulshan Ave',
    area: 'Dhaka',
    trade_license_no: '',
    represents_id: '',
    tin: '',
  });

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
    } catch (err: any) {
      setError(err.message || 'Login failed');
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
      if (!payload.tin) delete payload.tin;
      if (!payload.represents_id) delete payload.represents_id;
      const res = await apiRequest<any>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setSuccess(
        `Registered ${res.email || reg.email} (ID: ${res.business_id || res.id}). You can now sign in.`
      );
      setEmail(reg.email);
      setPassword(reg.password);
      setMode('login');
    } catch (err: any) {
      setError(err.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleDriverSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ access_token: string }>('/driver/login', {
        method: 'POST',
        body: JSON.stringify({
          plan_id: Number(driverPlanId),
          otp: driverOtp.trim(),
        }),
      });
      onDriverToken(res.access_token);
    } catch (err: any) {
      setError(err.message || 'Invalid Delivery Plan ID or OTP');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto mt-8 bg-white rounded-xl border border-slate-200 shadow-sm p-6">
      <div className="flex gap-2 mb-6 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => { setMode('login'); setError(null); }}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
            mode === 'login' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          onClick={() => { setMode('register'); setError(null); }}
          disabled={!registrationMode}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
            mode === 'register' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {registrationMode === 'demo' ? 'Demo registration' : 'Register business'}
        </button>
        <button
          type="button"
          onClick={() => { setMode('driver'); setError(null); }}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
            mode === 'driver' ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Driver Token (F8)
        </button>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
          {error}
        </div>
      )}
      {success && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">
          {success}
        </div>
      )}

      {mode === 'login' && (
        <form onSubmit={handleLogin} className="space-y-4">
          {registrationMode === 'demo' && <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Demo Accounts
            </label>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Demo Retailer', email: 'retailer-a@demo.lenden.invalid' },
                { label: 'Demo Supplier', email: 'supplier-a@demo.lenden.invalid' },
              ].map((d) => (
                <button
                  key={d.email}
                  type="button"
                  onClick={() => setEmail(d.email)}
                  className="text-xs px-2.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-medium"
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>}

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter account password"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg text-sm disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      )}

      {mode === 'register' && (
        <form onSubmit={handleRegister} className="grid grid-cols-2 gap-3">
          {registrationMode === 'demo' && <p className="col-span-2">Demo registration · Use fictional business details and sample documents.</p>}
          <div className="col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Account Type</label>
            <select
              value={reg.account_type}
              onChange={(e) => setReg({ ...reg, account_type: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            >
              <option value="retailer">Retailer</option>
              <option value="supplier">Supplier</option>
            </select>
          </div>
          <div>
            <label>Existing business ID (representatives only)
              <input type="number" min="1" value={reg.represents_id} onChange={e => setReg({ ...reg, represents_id: e.target.value })} />
            </label>
            <label className="block text-xs font-medium text-slate-700 mb-1">Business Name</label>
            <input
              required
              value={reg.business_name}
              onChange={(e) => setReg({ ...reg, business_name: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name</label>
            <input
              required
              value={reg.owner_name}
              onChange={(e) => setReg({ ...reg, owner_name: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              required
              value={reg.email}
              onChange={(e) => setReg({ ...reg, email: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 12 chars)</label>
            <input
              type="password"
              required
              minLength={12}
              placeholder="At least 12 characters"
              value={reg.password}
              onChange={(e) => setReg({ ...reg, password: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
            <input
              required
              value={reg.phone}
              onChange={(e) => setReg({ ...reg, phone: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Area</label>
            <input
              required
              value={reg.area}
              onChange={(e) => setReg({ ...reg, area: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
            <input
              required
              value={reg.address}
              onChange={(e) => setReg({ ...reg, address: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Trade License No</label>
            <input
              required
              placeholder="e.g. TL-2026-999"
              value={reg.trade_license_no}
              onChange={(e) => setReg({ ...reg, trade_license_no: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">TIN (Optional)</label>
            <input
              value={reg.tin}
              onChange={(e) => setReg({ ...reg, tin: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="col-span-2 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg text-sm disabled:opacity-50"
          >
            {loading ? 'Registering...' : 'Create Business Account'}
          </button>
        </form>
      )}

      {mode === 'driver' && (
        <form onSubmit={handleDriverSubmit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Enter the Delivery Plan ID and 6-digit OTP issued by your supplier under F7–F8 Delivery &amp; Driver.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Delivery Plan ID</label>
              <input
                type="number"
                min={1}
                required
                value={driverPlanId}
                onChange={(e) => setDriverPlanId(e.target.value)}
                placeholder="e.g. 3"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">6-Digit OTP</label>
              <input
                required
                pattern="\d{6}"
                maxLength={6}
                value={driverOtp}
                onChange={(e) => setDriverOtp(e.target.value)}
                placeholder="e.g. 482910"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg text-sm disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign In as Driver'}
          </button>
        </form>
      )}
    </div>
  );
}
