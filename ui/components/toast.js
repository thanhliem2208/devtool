(() => {
  const mystack = window.MyStack;
  const stack = document.querySelector('#toast-stack');

  mystack.toast = (message, variant = 'info', duration = 3000) => {
    if (!stack || !message) return null;
    const item = document.createElement('div');
    item.className = `toast toast--${variant}`;
    const dot = document.createElement('span');
    dot.className = `toast__dot toast__dot--${variant}`;
    const body = document.createElement('div');
    body.className = 'toast__body';
    const text = document.createElement('span');
    text.className = 'toast__text';
    text.textContent = String(message);
    const bar = document.createElement('span');
    bar.className = 'toast__progress';
    body.append(text, bar);
    item.append(dot, body);
    stack.append(item);
    const timer = setTimeout(() => item.remove(), duration);
    item.addEventListener('click', () => {
      clearTimeout(timer);
      item.remove();
    });
    return {
      update(nextMsg, nextVariant) {
        text.textContent = String(nextMsg);
        if (nextVariant) {
          item.className = `toast toast--${nextVariant}`;
          dot.className = `toast__dot toast__dot--${nextVariant}`;
        }
      },
      dismiss() {
        clearTimeout(timer);
        item.remove();
      }
    };
  };
})();
