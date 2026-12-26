(() => {
  const mystack = window.MyStack;
  let menuEl = null;

  function ensureMenu() {
    if (menuEl) return menuEl;
    menuEl = document.createElement('div');
    menuEl.className = 'ctx-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.hidden = true;
    document.body.append(menuEl);
    document.addEventListener('click', event => {
      if (menuEl && !menuEl.hidden && !menuEl.contains(event.target)) {
        menuEl.hidden = true;
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuEl && !menuEl.hidden) {
        menuEl.hidden = true;
      }
    });
    window.addEventListener('resize', () => { if (menuEl) menuEl.hidden = true; });
    window.addEventListener('scroll', () => { if (menuEl) menuEl.hidden = true; }, true);
    return menuEl;
  }

  mystack.dropdown = {
    close() {
      if (menuEl) menuEl.hidden = true;
    },

    openAt(x, y, items = []) {
      const menu = ensureMenu();
      menu.replaceChildren(...items.map(item => {
        if (item.separator) {
          const sep = document.createElement('div');
          sep.className = 'ctx-menu__sep';
          return sep;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ctx-menu__item' + (item.danger ? ' ctx-menu__item--danger' : '');
        btn.setAttribute('role', 'menuitem');
        btn.disabled = Boolean(item.disabled);
        const label = document.createElement('span');
        label.className = 'ctx-menu__label';
        label.textContent = item.label;
        btn.append(label);
        if (item.hint) {
          const hint = document.createElement('span');
          hint.className = 'ctx-menu__hint';
          hint.textContent = item.hint;
          btn.append(hint);
        }
        btn.addEventListener('click', event => {
          event.stopPropagation();
          menu.hidden = true;
          item.action?.();
        });
        return btn;
      }));
      menu.hidden = false;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = menu.getBoundingClientRect();
      const left = Math.max(8, Math.min(x, vw - rect.width - 8));
      const top = Math.max(8, Math.min(y, vh - rect.height - 8));
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    },

    openForButton(anchorBtn, items = []) {
      const rect = anchorBtn.getBoundingClientRect();
      this.openAt(rect.left, rect.bottom + 6, items);
    }
  };
})();
