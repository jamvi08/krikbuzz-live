// Demo behaviour only: screen switching, form checks, and messages to the look switcher.
(() => {
  const screens = [...document.querySelectorAll('.screen')];
  const tabs = [...document.querySelectorAll('.tabs a')];

  function show() {
    const id = screens.some((s) => '#' + s.id === location.hash) ? location.hash.slice(1) : 'live';
    for (const s of screens) s.classList.toggle('is-active', s.id === id);
    for (const t of tabs) {
      if (t.hash === '#' + id) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
    if (window.parent !== window) window.parent.postMessage({ type: 'krikbuzz-demo-screen', screen: id }, '*');
  }
  addEventListener('hashchange', show);
  show();

  // Loading, empty and error views, chosen from the look switcher.
  const status = document.querySelector('.status');
  const statusText = { loading: 'Connecting', error: 'Reconnecting' };
  function setState(state) {
    for (const el of document.querySelectorAll('[data-when]')) el.hidden = !el.dataset.when.split(' ').includes(state);
    status.querySelector('.status__text').textContent = statusText[state] || 'Live';
    status.toggleAttribute('data-waiting', state in statusText);
  }
  addEventListener('message', (e) => {
    if (e.data && e.data.type === 'krikbuzz-demo-state') setState(e.data.state);
  });

  for (const button of document.querySelectorAll('[data-ask]')) {
    button.addEventListener('click', () => {
      const input = document.getElementById('ask-text');
      input.value = button.dataset.ask;
      input.focus();
    });
  }

  // Nothing here is connected to a server, so no form ever reports success.
  for (const form of document.querySelectorAll('form[data-endpoint]')) {
    const help = form.querySelector('.help');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const bad = [...form.querySelectorAll('.input')].find((input) => !input.checkValidity());
      for (const input of form.querySelectorAll('.input')) input.toggleAttribute('aria-invalid', input === bad);
      if (bad) {
        help.textContent = bad.validity.valueMissing ? 'Fill this in first.' : 'That does not look right yet. Check it and try again.';
        bad.focus();
        return;
      }
      help.textContent = 'Nothing was sent: this demo is not connected yet.';
    });
  }
})();
