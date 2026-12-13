(() => {
  const key = 'vitauto.login.returnTo';
  const fields = document.querySelectorAll('.login-card input[name="returnTo"]');
  if (!fields.length) {
    // Первая открытая страница после входа. У других вкладок своё хранилище.
    try { sessionStorage.removeItem(key); } catch {}
    return;
  }
  // Браузер переносит якорь исходной ссылки на /login при HTTP-редиректе.
  const redirected = new URLSearchParams(location.search).has('returnTo');
  let target = fields[0].value;
  if (redirected && target && location.hash) target = target.split('#')[0]+location.hash;
  try {
    if (!target && !redirected && history.state?.resumeLogin) target = sessionStorage.getItem(key) || '';
    if (target) sessionStorage.setItem(key,target);
    else sessionStorage.removeItem(key);
  } catch {
    // При запрете хранилища адрес всё равно уйдёт с формой.
  }
  for (const field of fields) field.value = target;
  if (redirected || target) history.replaceState({resumeLogin:!!target},'', '/login');
})();
