(() => {
  const mystack = window.MyStack;
  let cmdEntries = [];

  function syncVipUi(vipActive, vipMode = 'none') {
    const vipPill = document.querySelector('#nav-deploy-vip');
    if (vipPill) vipPill.hidden = Boolean(vipActive);
    const badge = document.querySelector('#vip-status-badge');
    if (badge) {
      badge.textContent = vipActive ? (vipMode === 'online' ? 'VIP Online' : 'VIP Offline') : 'Chưa kích hoạt';
      badge.className = `status ${vipActive ? 'status--running' : 'status--stopped'}`;
    }
    const gate = document.querySelector('#deploy-vip-gate');
    const workspace = document.querySelector('#deploy-workspace');
    if (gate) gate.hidden = Boolean(vipActive);
    if (workspace) workspace.hidden = !vipActive;
    const actions = document.querySelector('#deploy-header-actions');
    if (actions) {
      actions.querySelectorAll('button').forEach(btn => { btn.disabled = !vipActive; });
    }
  }

  function updateOverview(data) {
    const services = data.services || [];
    const runnable = services.filter(s => s.type === 'service');
    const running = runnable.filter(s => s.state === 'running');
    const alerts = (data.health?.results || []).filter(r => !r.ok).length;
    document.querySelector('#nav-running-count').textContent = String(running.length);
    document.querySelector('#nav-sites-count').textContent = String((data.sites || []).length);
    const alertPill = document.querySelector('#nav-alerts-count');
    if (alertPill) {
      alertPill.hidden = !alerts;
      alertPill.textContent = String(alerts);
    }
    document.querySelector('#env-chip-text').textContent = `${(data.settings.phpRuntime || 'php').toUpperCase()} · .${data.settings.tld}`;
    const dot = document.querySelector('#topbar-dot');
    dot.classList.toggle('pulse-dot--idle', !running.length);
    document.querySelector('#topbar-status').textContent = running.length
      ? `Hệ thống đang chạy · ${running.map(s => s.name).join(' · ')}`
      : 'Hệ thống đang chờ · Chưa có dịch vụ nào chạy';
    const topAlerts = document.querySelector('#topbar-alerts');
    topAlerts.hidden = !alerts;
    if (alerts) document.querySelector('#topbar-alerts-text').textContent = `${alerts} cảnh báo`;
    const mailpit = runnable.find(s => s.id === 'mailpit');
    const mailpitBadge = document.querySelector('#tool-mailpit-status');
    if (mailpitBadge) {
      mailpitBadge.className = `status ${mailpit?.state === 'running' ? 'status--running' : 'status--installed'}`;
      mailpitBadge.textContent = mailpit?.state === 'running' ? 'Đang chạy :8025' : 'Web :8025';
    }
  }

  function renderTools(data) {
    const sel = document.querySelector('#terminal-site');
    const openBtn = document.querySelector('#open-terminal');
    if (!sel || !data) return;
    const sites = data.sites || [];
    if (!sites.length) {
      const opt = mystack.makeEl('option', 'field__option', '-- Chưa có dự án --');
      opt.value = '';
      opt.disabled = true;
      opt.selected = true;
      sel.replaceChildren(opt);
      if (openBtn) openBtn.disabled = true;
      return;
    }
    const prev = sel.value;
    sel.replaceChildren(...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name} (${s.php})`), { value: s.name })));
    if (sites.some(s => s.name === prev)) sel.value = prev;
    if (openBtn) openBtn.disabled = false;
  }

  function renderPinnedNav() {
    const pinned = mystack.state.current?.settings?.pinnedNav || [];
    const group = document.querySelector('#nav-pinned-group');
    const list = document.querySelector('#nav-pinned-list');
    if (!group || !list) return;
    group.hidden = !pinned.length;
    list.replaceChildren(...pinned.map(viewId => {
      const src = document.querySelector(`.navigation__item[data-view="${viewId}"]`);
      if (!src) return null;
      const clone = src.cloneNode(true);
      clone.addEventListener('click', () => showView(viewId));
      return clone;
    }).filter(Boolean));
  }

  function showView(name) {
    const target = document.querySelector(`#view-${name}`) ? name : 'dashboard';
    mystack.state.activeView = target;
    document.querySelectorAll('.tab-view').forEach(panel => {
      const match = panel.id === `view-${target}`;
      panel.hidden = !match;
      panel.classList.toggle('tab-view--active', match);
    });
    document.querySelectorAll('.navigation__item[data-view]').forEach(item => {
      const active = item.dataset.view === target;
      item.classList.toggle('navigation__item--current', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });

    if (target === 'dashboard') {
      mystack.modules.dashboard?.refresh(false);
      mystack.modules.dashboard?.startPolling();
    } else {
      mystack.modules.dashboard?.stopPolling();
    }
    if (target === 'services') mystack.modules.services?.onShow();
    if (target === 'sites') mystack.modules.projects?.render();
    if (target === 'databases') mystack.modules.database?.loadDatabases();
    if (target === 'backup') mystack.modules.backup?.loadBackups();
    if (target === 'nasani') mystack.modules.nasani?.populateSites();
    if (target === 'multilang') mystack.modules.multilang?.initView();
    if (target === 'deploy') mystack.modules.deploy?.initView();
    if (target === 'terminal') mystack.modules.terminal?.populateSites();
    if (target === 'git') mystack.modules.git?.refresh();
    if (target === 'settings') mystack.modules.settings?.fillSettings();
    if (target === 'logs') mystack.modules.logs?.loadLogs();
    mystack.modules.logs?.syncPolling();

    if (target !== 'project-detail' && mystack.state.current?.settings && mystack.state.current.settings.lastView !== target) {
      mystack.state.current.settings.lastView = target;
      window.api.setSettings({ lastView: target }).catch(() => {});
    }
  }

  function renderAll(data) {
    if (!data) return;
    mystack.state.current = data;
    syncVipUi(Boolean(data.vipActive), data.vipMode || 'none');
    mystack.applyTheme(data.settings.theme || 'dark');
    mystack.applyCompact(Boolean(data.settings.compactMode));
    mystack.applySidebarCollapsed(Boolean(data.settings.sidebarCollapsed));
    updateOverview(data);
    renderPinnedNav();
    mystack.modules.services?.render(data);
    mystack.modules.logs?.populateServices(data);
    mystack.modules.projects?.render(data);
    mystack.modules.settings?.renderHealth(data.health);
    renderTools(data);
    if (mystack.state.activeView === 'dashboard') {
      mystack.modules.dashboard?.renderServiceStrip(data);
      mystack.modules.dashboard?.renderRecentProjects(data);
    }
    const regErr = document.querySelector('#registry-errors');
    if (regErr) regErr.textContent = (data.registryErrors || []).map(e => `${e.file}: ${e.error}`).join('\n');
  }

  function buildCommands() {
    const items = [
      { label: 'Mở Dashboard', hint: 'Tổng quan', action: () => showView('dashboard') },
      { label: 'Mở Dịch vụ', hint: 'Services', action: () => showView('services') },
      { label: 'Mở Dự án', hint: 'Projects', action: () => showView('sites') },
      { label: 'Tạo nhanh dự án', hint: 'Wizard 4 bước', action: () => mystack.modules.scaffold?.open() },
      { label: 'Mở Cơ sở dữ liệu', hint: 'Database', action: () => showView('databases') },
      { label: 'Mở Terminal tích hợp', hint: 'Ctrl + `', action: () => showView('terminal') },
      { label: 'Mở Git Manager', hint: 'Git', action: () => showView('git') },
      { label: 'Mở Backup Center', hint: 'ZIP Backup', action: () => showView('backup') },
      { label: 'Mở NASANI Tools', hint: 'Validator', action: () => showView('nasani') },
      { label: 'Mở Đa ngôn ngữ', hint: 'Multilang', action: () => showView('multilang') },
      { label: 'Mở Nhật ký', hint: 'Logs', action: () => showView('logs') },
      { label: 'Mở Cài đặt', hint: 'Settings', action: () => showView('settings') },
      { label: 'Chạy tất cả dịch vụ', hint: 'Service', action: () => mystack.mutate(() => window.api.startAll(), 'Đã chạy tất cả dịch vụ.') },
      { label: 'Dừng tất cả dịch vụ', hint: 'Service', action: () => mystack.mutate(() => window.api.stopAll(), 'Đã dừng tất cả dịch vụ.') }
    ];
    if (mystack.state.current?.vipActive) {
      items.push({ label: 'Mở Deploy Hosting', hint: 'VIP', action: () => showView('deploy') });
    }
    for (const site of (mystack.state.current?.sites || [])) {
      items.push({
        label: `Dự án: ${site.host}`,
        hint: site.type.toUpperCase(),
        action: () => mystack.modules.projectDetail?.open(site.name)
      });
    }
    for (const db of (mystack.state.databases || [])) {
      items.push({
        label: `Database: ${db}`,
        hint: 'Mở DB',
        action: () => showView('databases')
      });
    }
    return items;
  }

  function renderCommandList(query = '') {
    const listEl = document.querySelector('#command-list');
    const emptyEl = document.querySelector('#command-empty');
    if (!listEl) return;
    const q = mystack.searchText(query);
    const matches = cmdEntries.filter(c => !q || mystack.searchText(`${c.label} ${c.hint}`).includes(q));
    emptyEl.hidden = Boolean(matches.length);
    listEl.replaceChildren(...matches.slice(0, 20).map(item => {
      const btn = mystack.makeEl('button', 'command-item');
      btn.type = 'button';
      btn.append(mystack.makeEl('span', 'command-item__label', item.label), mystack.makeEl('span', 'command-item__hint', item.hint));
      btn.addEventListener('click', () => {
        document.querySelector('#dialog-command').close();
        item.action();
      });
      return btn;
    }));
  }

  function openCommandPalette() {
    cmdEntries = buildCommands();
    const input = document.querySelector('#command-input');
    input.value = '';
    renderCommandList('');
    document.querySelector('#dialog-command').showModal();
    input.focus();
  }

  function bindGlobalUi() {
    document.querySelectorAll('.navigation__item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => showView(btn.dataset.view));
    });
    document.querySelector('#sidebar-collapse-btn')?.addEventListener('click', async () => {
      const next = document.body.getAttribute('data-sidebar') !== 'collapsed';
      mystack.applySidebarCollapsed(next);
      window.api.setSettings({ sidebarCollapsed: next }).catch(() => {});
    });
    document.querySelector('#theme-toggle-btn')?.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = cur === 'dark' ? 'light' : 'dark';
      mystack.applyTheme(next);
      if (mystack.state.current?.settings) mystack.state.current.settings.theme = next;
      window.api.setSettings({ theme: next }).catch(() => {});
    });
    document.querySelector('#open-command')?.addEventListener('click', openCommandPalette);
    document.querySelector('#command-input')?.addEventListener('input', e => renderCommandList(e.target.value));
    document.querySelector('#topbar-alerts')?.addEventListener('click', () => {
      showView('settings');
      mystack.modules.settings?.openTab('health');
    });
    document.querySelector('#open-localhost')?.addEventListener('click', () => {
      const port = mystack.state.current?.settings?.apachePort || 80;
      mystack.request(() => window.api.openUrl(`http://localhost:${port}/`));
    });
    document.querySelector('#open-root')?.addEventListener('click', () => mystack.request(() => window.api.openPath('root')));
    document.querySelector('#quit-app')?.addEventListener('click', () => window.api.quit());
    document.querySelector('#open-mailpit')?.addEventListener('click', () => mystack.request(() => window.api.openUrl('http://127.0.0.1:8025/')));
    document.querySelector('#open-phpmyadmin')?.addEventListener('click', () => {
      const port = mystack.state.current?.settings?.apachePort || 80;
      mystack.request(() => window.api.openUrl(`http://127.0.0.1:${port}/phpmyadmin/`));
    });
    document.querySelector('#open-terminal')?.addEventListener('click', () => {
      const site = document.querySelector('#terminal-site')?.value;
      if (site) mystack.request(() => window.api.openTerminal(site), `Đã mở terminal cho ${site}.`);
    });
    document.querySelectorAll('[data-open-config]').forEach(btn => {
      btn.addEventListener('click', () => mystack.request(() => window.api.openConfig(btn.dataset.openConfig)));
    });
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openCommandPalette();
      } else if ((event.ctrlKey || event.metaKey) && event.key === '`') {
        event.preventDefault();
        showView('terminal');
      }
    });
  }

  mystack.showView = showView;
  mystack.renderAll = renderAll;

  async function bootstrap() {
    bindGlobalUi();
    Object.values(mystack.modules).forEach(mod => {
      if (typeof mod?.init === 'function') mod.init();
    });
    window.api.onStatus?.(renderAll);
    window.api.onNotice?.(msg => {
      mystack.showNotice(msg, true);
      mystack.toast(msg, 'warning');
    });
    window.api.onProgress?.(p => {
      const bar = document.querySelector('#progress-bar');
      const lbl = document.querySelector('#progress-label');
      if (bar && p.total) bar.value = Math.round((p.bytes / p.total) * 100);
      if (lbl && p.stage) lbl.textContent = p.stage === 'extract' ? 'Đang giải nén…' : p.stage === 'done' ? 'Hoàn tất.' : 'Đang tải về…';
    });

    const initial = await window.api.state().catch(() => null);
    if (initial?.ok) {
      renderAll(initial.data);
      const startView = initial.data.settings?.lastView || 'dashboard';
      showView(startView);
    } else {
      showView('dashboard');
    }
  }

  bootstrap();
})();
