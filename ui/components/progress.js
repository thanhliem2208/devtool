(() => {
  const mystack = window.MyStack;

  mystack.progress = {
    skeletonCards(count = 3) {
      const nodes = [];
      for (let i = 0; i < count; i += 1) {
        const card = document.createElement('div');
        card.className = 'skeleton-card';
        const line1 = document.createElement('span');
        line1.className = 'skeleton-line skeleton-line--title';
        const line2 = document.createElement('span');
        line2.className = 'skeleton-line skeleton-line--body';
        card.append(line1, line2);
        nodes.push(card);
      }
      return nodes;
    },

    emptyState({ title, desc, actionLabel, onAction }) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      const titleEl = document.createElement('strong');
      titleEl.className = 'empty-state__title';
      titleEl.textContent = title || 'Chưa có dữ liệu';
      const descEl = document.createElement('p');
      descEl.className = 'empty-state__desc';
      descEl.textContent = desc || '';
      box.append(titleEl, descEl);
      if (actionLabel && typeof onAction === 'function') {
        const btn = mystack.button(actionLabel, onAction, false, 'primary');
        box.append(btn);
      }
      return box;
    }
  };
})();
