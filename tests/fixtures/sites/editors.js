const page = document.querySelector('[data-page]');
const sent = document.querySelector('#sent');

function recordSend() {
  sent.value = String(Number(sent.value) + 1);
}

function showRoute() {
  const template = Array.from(
    document.querySelectorAll('template[data-path]'),
  ).find((item) => item.dataset.path === location.pathname);
  if (template) page.replaceChildren(template.content.cloneNode(true));
}

showRoute();
window.addEventListener('popstate', showRoute);
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.route) {
    history.pushState(null, '', button.dataset.route);
    showRoute();
  }
  if (button.dataset.remount) {
    const editor = document.getElementById(button.dataset.remount);
    editor.replaceWith(editor.cloneNode(true));
  }
  if (button.hasAttribute('data-open-peek')) {
    const peek = document.querySelector('#peek');
    peek.replaceChildren(
      document.querySelector('#peek-template').content.cloneNode(true),
    );
    peek.querySelector('[data-editor]').focus();
  }
  if (button.hasAttribute('data-close-peek')) {
    document.querySelector('#peek').replaceChildren();
    document.querySelector('[data-open-peek]').focus();
  }
});

document.addEventListener('submit', (event) => {
  if (!event.target.matches('form')) return;
  event.preventDefault();
  recordSend();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing)
    return;
  if (event.target.closest('[data-enter-sends]') && !event.shiftKey) {
    event.preventDefault();
    event.target.closest('form').requestSubmit();
  }
  if (
    event.target.closest('[data-editor]') &&
    (event.ctrlKey || event.metaKey)
  ) {
    const composer = event.target.closest('form[data-shortcut-sends]');
    if (composer) {
      event.preventDefault();
      composer.requestSubmit();
    }
  }
  // Exercises document-level listeners in apps that retain composer focus state.
  document.body.dataset.enterObserved = String(
    Number(document.body.dataset.enterObserved ?? 0) + 1,
  );
});
