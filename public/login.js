(() => {
  const dialog = document.querySelector('.login-card');
  // Без JS форма доступна благодаря open. После загрузки переводим её в модальный режим.
  if (dialog.showModal) {
    dialog.removeAttribute('open');
    dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') event.preventDefault();
    });
    dialog.showModal();
  }
  const input = document.getElementById('password');
  const toggle = dialog.querySelector('.password button');
  toggle.hidden = false;
  toggle.onclick = () => {
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    toggle.setAttribute('aria-label', reveal ? 'Скрыть пароль' : 'Показать пароль');
  };
})();
