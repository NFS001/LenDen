const root = 'https://fbzelesjtpmahaaeiwvb.supabase.co/storage/v1/object/public/lenden-public';

export function asset(src: string) {
  const remote = /^\/(products|categories|brands)\/[\w./ -]+\.(webp|png|jpe?g)$/i.test(src)
    && !src.includes('..');
  return {
    src: remote ? root + src : src,
    onError({currentTarget}: {currentTarget: HTMLImageElement}) {
      if (currentTarget.getAttribute('src') !== '/image-placeholder.svg') {
        currentTarget.src = '/image-placeholder.svg';
        currentTarget.classList.remove('aisle-sprite');
      }
    },
  };
}
