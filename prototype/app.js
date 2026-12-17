(() => {
  const navButtons = document.querySelectorAll('[data-tab]');
  const tabViews = document.querySelectorAll('.tab-view');
  const goButtons = document.querySelectorAll('[data-go-tab]');
  const installDialog = document.getElementById('dialog-install');
  const commandDialog = document.getElementById('dialog-command');
  const commandInput = document.getElementById('command-input');
  const openCommandBtn = document.getElementById('open-command');
  const openInstallButtons = document.querySelectorAll('[data-open-dialog="install"]');
  const serviceToggleButtons = document.querySelectorAll('[data-toggle-state]');
  const siteToggleButtons = document.querySelectorAll('[data-toggle-site]');
  const siteSearchInput = document.querySelector('[data-filter-table="sites"]');
  const toastStack = document.getElementById('toast-stack');
  const runningBadge = document.getElementById('nav-running-count');

  function showToast(message) {
    if (!toastStack || !message) return;
    const item = document.createElement('div');
    item.className = 'toast';
    const dot = document.createElement('span');
    dot.className = 'toast__dot';
    const text = document.createElement('span');
    text.className = 'toast__text';
    text.textContent = message;
    item.append(dot, text);
    toastStack.append(item);
    setTimeout(() => item.remove(), 2600);
  }

  function activateTab(tabId) {
    navButtons.forEach((btn) => {
      const isActive = btn.dataset.tab === tabId;
      btn.classList.toggle('navigation__item--current', isActive);
      if (isActive) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    tabViews.forEach((view) => {
      const isMatch = view.id === `tab-${tabId}`;
      view.hidden = !isMatch;
      view.classList.toggle('tab-view--active', isMatch);
    });
  }

  function updateRunningCount() {
    if (!runningBadge) return;
    const count = document.querySelectorAll('.service-card--running').length;
    runningBadge.textContent = String(count);
  }

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  goButtons.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.goTab));
  });

  if (installDialog) {
    openInstallButtons.forEach((btn) => {
      btn.addEventListener('click', () => installDialog.showModal());
    });
  }

  if (commandDialog && openCommandBtn) {
    openCommandBtn.addEventListener('click', () => {
      commandDialog.showModal();
      commandInput?.focus();
    });

    commandDialog.addEventListener('click', (event) => {
      if (event.target === commandDialog) commandDialog.close();
    });

    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (commandDialog.open) commandDialog.close();
        else {
          commandDialog.showModal();
          commandInput?.focus();
        }
      }
    });

    document.querySelectorAll('[data-cmd-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activateTab(btn.dataset.cmdTab);
        commandDialog.close();
      });
    });

    if (commandInput) {
      commandInput.addEventListener('input', () => {
        const query = commandInput.value.trim().toLowerCase();
        document.querySelectorAll('.command-item').forEach((item) => {
          item.hidden = Boolean(query && !item.textContent.toLowerCase().includes(query));
        });
      });
    }
  }

  serviceToggleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.service-card');
      const name = card?.querySelector('.service-card__name')?.textContent || 'Dịch vụ';
      const status = card?.querySelector('.status');
      const running = card?.classList.toggle('service-card--running');
      if (status) {
        status.className = running ? 'status status--running' : 'status status--installed';
        status.textContent = running ? 'Đang chạy' : 'Đã cài';
      }
      btn.textContent = running ? 'Dừng' : 'Chạy';
      btn.classList.toggle('button--primary', !running);
      updateRunningCount();
      showToast(running ? `Đã khởi chạy ${name}` : `Đã dừng ${name}`);
    });
  });

  siteToggleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.data-table__row');
      const name = row?.querySelector('.item-name__text')?.textContent || 'Site';
      const status = row?.querySelector('.status');
      const running = status?.classList.toggle('status--running');
      if (status) {
        status.textContent = running ? 'Đang chạy' : 'Đang tắt';
      }
      btn.textContent = running ? 'Dừng' : 'Chạy';
      btn.classList.toggle('button--primary', !running);
      showToast(running ? `Đã bật ${name}` : `Đã tắt ${name}`);
    });
  });

  if (siteSearchInput) {
    siteSearchInput.addEventListener('input', () => {
      const query = siteSearchInput.value.trim().toLowerCase();
      document.querySelectorAll('#sites-table .data-table__body .data-table__row').forEach((row) => {
        row.hidden = Boolean(query && !row.textContent.toLowerCase().includes(query));
      });
    });
  }

  document.querySelectorAll('[data-toast]').forEach((btn) => {
    btn.addEventListener('click', () => showToast(btn.dataset.toast));
  });

  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.addEventListener('submit', (event) => {
      event.preventDefault();
      showToast('Đã lưu cài đặt môi trường');
    });
  }

  const dbCreateForm = document.getElementById('db-create-form');
  if (dbCreateForm) {
    dbCreateForm.addEventListener('submit', (event) => {
      event.preventDefault();
      showToast('Đã tạo database mới');
    });
  }
})();
