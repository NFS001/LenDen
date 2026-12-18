// Other accounts do not share this window's payment events.
export function watchFinance(update: () => void) {
  let pending=0;
  const refresh = () => {
    clearTimeout(pending);
    if (!document.hidden) pending=window.setTimeout(update,180);
  };
  const timer = window.setInterval(refresh, 15000);
  window.addEventListener('focus', refresh);
  window.addEventListener('lenden-updated',refresh);window.addEventListener('lenden-finance', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    clearTimeout(pending);clearInterval(timer);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('lenden-updated',refresh);window.removeEventListener('lenden-finance', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}
