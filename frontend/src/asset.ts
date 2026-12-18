const root = import.meta.env.VITE_SUPABASE_ASSETS === 'true'
  ? 'https://fbzelesjtpmahaaeiwvb.supabase.co/storage/v1/object/public/lenden-public'
  : '';

export function asset(src: string) {
  const url = root && /^\/(products|categories|brands|payments)\/[\w./ -]+\.(webp|png|jpe?g)$/i.test(src)
    && !src.includes('..') ? root + src : src;
  return {
    src: url,
    onError(event: {currentTarget: HTMLImageElement}) {
      if (url !== src && event.currentTarget.getAttribute('src') === url) {
        event.currentTarget.src = src;
      }
    },
  };
}
