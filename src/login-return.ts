// Адрес приходит из браузера, поэтому проверяем его и после отправки формы.
export function loginReturnPath(value:unknown):string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')
      || /[\\\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const url = new URL(value,'http://vitauto.local');
    if (url.origin !== 'http://vitauto.local' || url.pathname.startsWith('//')
        || /^\/(login|logout|ui|api|static)(\/|$)/i.test(url.pathname)) return null;
    return url.pathname+url.search+url.hash;
  } catch { return null; }
}

export function loginLocation(requestUrl:string, currentUrl?:string):string {
  const request = new URL(requestUrl);
  const target = currentUrl ? URL.parse(currentUrl,request) : request;
  if (!target || target.origin !== request.origin) return '/login';
  const path = loginReturnPath(target.pathname+target.search+target.hash);
  return path ? '/login?returnTo='+encodeURIComponent(path) : '/login';
}
