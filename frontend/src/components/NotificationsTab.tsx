import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { apiRequest } from '../api';
import { useLocale } from '../locale';

interface NotificationItem {
  id: number;
  category: string;
  title: string;
  body: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

interface NotificationPref {
  category: string;
  in_app_enabled: boolean;
  email_enabled: boolean;
}

export function NotificationsTab({
  token,
  onUnreadChange,
}: {
  token: string;
  onUnreadChange?: (count: number) => void;
}) {
  const { t } = useLocale();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [prefs, setPrefs] = useState<NotificationPref[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState('');
  const [showPrefs, setShowPrefs] = useState(false);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (unreadOnly) params.set('unread_only', 'true');
      if (category) params.set('category', category);
      const [page, prefList] = await Promise.all([
        apiRequest<{ items: NotificationItem[]; unread_count: number }>(
          `/notifications?${params.toString()}`,
          { token }
        ),
        apiRequest<NotificationPref[]>('/notifications/preferences', { token }),
      ]);
      setItems(page.items);
      setPrefs(prefList);
      onUnreadChange?.(page.unread_count);
    } catch (err: any) {
      setStatus(err?.message || 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [token, unreadOnly, category, onUnreadChange]);

  useEffect(() => {
    load();
  }, [load]);

  async function markRead(id: number) {
    try {
      await apiRequest(`/notifications/${id}/read`, { token, method: 'POST' });
      await load();
    } catch (err: any) {
      setStatus(err?.message || 'Could not mark notification as read.');
    }
  }

  async function markAllRead() {
    try {
      await apiRequest('/notifications/read-all', { token, method: 'POST' });
      setStatus('All notifications marked as read.');
      await load();
    } catch (err: any) {
      setStatus(err?.message || 'Could not update notifications.');
    }
  }

  async function scanDeadlines() {
    try {
      const res = await apiRequest<{ created: number }>('/notifications/scan-deadlines', {
        token,
        method: 'POST',
      });
      setStatus(`Checked payment deadlines (${res.created} new alert(s)).`);
      await load();
    } catch (err: any) {
      setStatus(err?.message || 'Could not scan payment deadlines.');
    }
  }

  async function savePreferences() {
    try {
      const updated = await apiRequest<NotificationPref[]>('/notifications/preferences', {
        token,
        method: 'PUT',
        body: JSON.stringify({ preferences: prefs }),
      });
      setPrefs(updated);
      setStatus('Notification preferences saved.');
    } catch (err: any) {
      setStatus(err?.message || 'Could not save preferences.');
    }
  }

  function togglePref(cat: string, field: 'in_app_enabled' | 'email_enabled') {
    setPrefs((prev) =>
      prev.map((p) => (p.category === cat ? { ...p, [field]: !p[field] } : p))
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200">
        <div className="flex items-center gap-2">
          <Bell className="text-emerald-700" size={20} />
          <h2 className="text-lg font-semibold text-slate-900">{t('Notifications & Activity Centre')}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={scanDeadlines}
            className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <RefreshCw size={15} />
            {t('Check payment deadlines')}
          </button>
          <button
            onClick={markAllRead}
            className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <CheckCheck size={15} />
            {t('Mark all read')}
          </button>
          <button
            onClick={() => setShowPrefs((s) => !s)}
            className="px-3 py-1.5 text-sm rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 flex items-center gap-1.5"
          >
            <SlidersHorizontal size={15} />
            {showPrefs ? t('View notifications') : t('Preferences')}
          </button>
        </div>
      </div>

      {status && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">
          {status}
        </div>
      )}

      {showPrefs ? (
        <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
          <h3 className="font-semibold text-slate-900">{t('Notification preferences')}</h3>
          <div className="divide-y divide-slate-100">
            {prefs.map((p) => (
              <div key={p.category} className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-sm font-medium text-slate-800 capitalize">
                  {p.category.replace(/_/g, ' ')}
                </span>
                <div className="flex items-center gap-5 text-sm">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={p.in_app_enabled}
                      onChange={() => togglePref(p.category, 'in_app_enabled')}
                    />
                    {t('In-app')}
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={p.email_enabled}
                      onChange={() => togglePref(p.category, 'email_enabled')}
                    />
                    {t('Email (SMTP)')}
                  </label>
                </div>
              </div>
            ))}
          </div>
          <button
            onClick={savePreferences}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800"
          >
            {t('Save preferences')}
          </button>
        </div>
      ) : (
        <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
              />
              {t('Unread only')}
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
            >
              <option value="">{t('All categories')}</option>
              <option value="low_stock">Low stock</option>
              <option value="reorder_alert">Reorder alert</option>
              <option value="order_update">Order update</option>
              <option value="delivery_progress">Delivery progress</option>
              <option value="complaint">Complaint</option>
              <option value="payment_deadline">Payment deadline</option>
              <option value="account_security">Account security</option>
              <option value="system">System</option>
            </select>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500">{t('Loading…')}</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">{t('No notifications found.')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`py-3 px-2 rounded-lg flex items-start justify-between gap-4 ${
                    item.read_at ? 'bg-white' : 'bg-emerald-50/50'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 capitalize">
                        {item.category.replace(/_/g, ' ')}
                      </span>
                      <span className="font-medium text-sm text-slate-900">{item.title}</span>
                      {!item.read_at && (
                        <span className="inline-block w-2 h-2 rounded-full bg-emerald-600" />
                      )}
                    </div>
                    <p className="text-sm text-slate-600">{item.body}</p>
                    <p className="text-xs text-slate-400">
                      {new Date(item.created_at).toLocaleString()}
                    </p>
                  </div>
                  {!item.read_at && (
                    <button
                      onClick={() => markRead(item.id)}
                      className="px-2.5 py-1 text-xs rounded border border-slate-300 hover:bg-slate-100 shrink-0"
                    >
                      {t('Mark read')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
