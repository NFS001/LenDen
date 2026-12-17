// Other accounts do not share this window's payment events.
export function watchFinance(update: () => void) {
  const refresh = () => { if (!document.hidden) update() };
  const timer = window.setInterval(refresh, 15000);
  window.addEventListener('focus', refresh);
  window.addEventListener('lenden-finance', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('lenden-finance', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
