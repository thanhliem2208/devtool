(() => {
  const mystack = window.MyStack;
  let rowsSignature = '';
  let runtimeMetrics = {};
  let selectedInstall = '';
  let activeTab = 'overview';
  let extCache = { phpId: '', extensions: [] };

  function serviceMeta(service, settings) {
    if (service.id === 'apache') return { mark: 'AP', kindClass: 'server', cardClass: 'server', port: `:${settings.apachePort} / :${settings.apacheSslPort}` };
    if (service.id === 'mariadb') return { mark: 'DB', kindClass: 'database', cardClass: 'database', port: `:${settings.mysqlPort}` };
    if (service.id === 'mysql') return { mark: 'MY', kindClass: 'database', cardClass: 'database', port: `:${settings.mysqlPort}` };
    if (service.id === 'mailpit') return { mark: 'MP', kindClass: 'server', cardClass: 'mail', port: ':1025 / :8025' };
    if (service.id === 'redis') return { mark: 'RD', kindClass: 'database', cardClass: 'database', port: ':6379' };
    if (service.id === 'nginx') return { mark: 'NG', kindClass: 'server', cardClass: 'server', port: ':8088' };
    return { mark: service.id.slice(0, 2).toUpperCase(), kindClass: 'runtime', cardClass: 'mail', port: '—' };
  }

  function switchSvcTab(tab) {
    activeTab = ['overview', 'php-ext', 'ports'].includes(tab) ? tab : 'overview';
    document.querySelectorAll('[data-svc-tab]').forEach(btn => {
      const active = btn.dataset.svcTab === activeTab;
      btn.classList.toggle('sub-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    ['overview', 'php-ext', 'ports'].forEach(key => {
      const pane = document.querySelector(`#svc-pane-${key}`);
      if (pane) pane.hidden = key !== activeTab;
    });
    if (activeTab === 'php-ext') loadPhpExtensions();
    if (activeTab === 'ports') scanPorts();
  }

  function openInstall(service) {
    selectedInstall = service.id;
    const dialog = document.querySelector('#install-dialog');
    document.querySelector('#install-title').textContent = `Cài ${service.name}`;
    const urlInput = document.querySelector('#download-url');
    urlInput.value = service.downloadUrl || '';
    document.querySelector('#install-local').hidden = service.format === 'phar' || service.format === 'file';
    document.querySelector('#install-description').textContent = service.format === 'phar' || service.format === 'file'
      ? 'Tải trực tiếp từ đường dẫn HTTPS bên dưới.'
      : 'Chọn file ZIP Windows x64 hoặc tải qua link HTTPS.';
    dialog.showModal();
  }

  async function runInstall(url, id = selectedInstall) {
    const progress = document.querySelector('#install-progress');
    progress.hidden = false;
    document.querySelector('#progress-label').textContent = `Đang cài ${id}…`;
    const res = await mystack.mutate(() => window.api.install(id, url), `Đã cài ${id}.`);
    progress.hidden = true;
    if (res?.warning) mystack.showNotice(res.warning, true);
  }

  function renderQuickAdd(services) {
    const quickAdd = document.querySelector('#quick-add');
    const select = document.querySelector('#quick-add-service');
    if (!quickAdd || !select) return;
    const missing = services.filter(s => !s.installed);
    quickAdd.hidden = !missing.length;
    const prev = select.value;
    select.replaceChildren(...missing.map(svc => {
      const opt = mystack.makeEl('option', 'field__option', svc.name);
      opt.value = svc.id;
      return opt;
    }));
    if (missing.some(m => m.id === prev)) select.value = prev;
  }

  function renderPhpRuntimeSelect(services) {
    const select = document.querySelector('#php-ext-runtime');
    if (!select) return;
    const prev = select.value;
    const installed = services.filter(s => s.kind === 'php' && s.installed);
    select.replaceChildren(...installed.map(s => {
      const opt = mystack.makeEl('option', 'field__option', s.name);
      opt.value = s.id;
      return opt;
    }));
    if (installed.some(s => s.id === prev)) select.value = prev;
    else if (installed.length) select.value = mystack.state.current?.settings?.phpRuntime || installed[0].id;
  }

  async function refreshRuntimeMetrics() {
    const res = await window.api.telemetryServices().catch(() => null);
    if (res?.ok && res.data) {
      runtimeMetrics = res.data;
      rowsSignature = '';
      render(mystack.state.current);
    }
  }

  async function scanPorts() {
    const list = document.querySelector('#ports-conflict-list');
    const badge = document.querySelector('#svc-ports-count');
    if (!list) return;
    const res = await mystack.invokeData(() => window.api.telemetryPorts());
    if (!res) return;
    if (badge) {
      badge.textContent = String(res.length);
      badge.hidden = !res.length;
    }
    if (!res.length) {
      const li = mystack.makeEl('li', 'dash-empty');
      li.append(mystack.makeEl('span', 'dash-empty__text', 'Tất cả cổng đều trống'));
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...res.map(item => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', `:${item.port}`),
        mystack.makeEl('span', 'activity-item__meta', `PID ${item.pid}${item.processName ? ' · ' + item.processName : ''}`)
      );
      li.append(body, mystack.makeEl('span', 'tag-badge tag-badge--accent', 'Đang dùng'));
      return li;
    }));
  }

  function renderPhpExtGrid() {
    const grid = document.querySelector('#php-ext-grid');
    if (!grid) return;
    const q = (document.querySelector('#php-ext-search')?.value || '').trim().toLowerCase();
    const list = extCache.extensions.filter(ext => !q || ext.name.toLowerCase().includes(q));
    if (!list.length) {
      const empty = mystack.makeEl('div', 'dash-empty');
      empty.append(mystack.makeEl('span', 'dash-empty__text', extCache.phpId ? 'Không tìm thấy extension' : 'Chưa cài PHP runtime'));
      grid.replaceChildren(empty);
      return;
    }
    grid.replaceChildren(...list.map(ext => {
      const label = mystack.makeEl('label', 'ext-item');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'check-item__input';
      input.checked = Boolean(ext.enabled);
      input.disabled = !ext.installed && !ext.enabled;
      input.addEventListener('change', async () => {
        const updated = await mystack.invokeData(() => window.api.phpExtensionsSet(extCache.phpId, ext.name, input.checked));
        if (updated) {
          ext.enabled = input.checked;
          mystack.toast(`${input.checked ? 'Đã bật' : 'Đã tắt'} ${ext.name}.`, 'success');
        } else {
          input.checked = !input.checked;
        }
      });
      label.append(input, mystack.makeEl('span', 'check-item__label', ext.name));
      return label;
    }));
  }

  async function loadPhpExtensions() {
    const select = document.querySelector('#php-ext-runtime');
    if (!select || !select.value) {
      extCache = { phpId: '', extensions: [] };
      renderPhpExtGrid();
      return;
    }
    const res = await mystack.invokeData(() => window.api.phpExtensionsList(select.value));
    if (!res) return;
    extCache = { phpId: res.phpId, extensions: res.extensions || [] };
    renderPhpExtGrid();
  }

  async function openConfigEditor(key) {
    const data = await mystack.invokeData(() => window.api.configRead(key));
    if (!data) return;
    mystack.modal.openConfigEditor({
      key,
      title: `Sửa ${key}`,
      content: data.content,
      onSave: async content => {
        const saved = await mystack.invokeData(() => window.api.configWrite(key, content));
        if (!saved) return false;
        mystack.toast(`Đã lưu ${key}.`, 'success');
        return true;
      }
    });
  }

  function statusLabel(service) {
    if (!service.installed) return 'Chưa cài';
    if (service.state === 'running') return 'Chạy';
    if (service.state === 'stopped') return 'Tắt';
    if (service.state === 'error') return 'Lỗi';
    return mystack.state.labels[service.state] || service.state;
  }

  function render(data) {
    if (!data) return;
    const list = document.querySelector('#service-list');
    if (!list) return;
    const services = data.services || [];
    const runnable = services.filter(s => s.type === 'service');
    const running = runnable.filter(s => s.state === 'running');
    document.querySelector('#services-summary').textContent = `${running.length}/${runnable.length} chạy`;
    document.querySelector('#startup-notice').textContent = data.startupNotice || '';
    document.querySelector('#startup-notice').hidden = !data.startupNotice;
    document.querySelector('#services-empty').hidden = Boolean(services.length);

    const sig = JSON.stringify([services, data.busy, mystack.state.pending, data.settings.apachePort, data.settings.apacheSslPort, data.settings.mysqlPort, data.settings.databaseServer, data.settings.httpsAllSites, runtimeMetrics]);
    if (sig === rowsSignature) return;
    rowsSignature = sig;

    renderQuickAdd(services);
    renderPhpRuntimeSelect(services);

    const disabled = data.busy || mystack.state.pending;
    list.replaceChildren(...runnable.map(service => {
      const meta = serviceMeta(service, data.settings);
      const isRunning = service.state === 'running';
      const isError = service.state === 'error';
      const rt = runtimeMetrics[service.id] || {};
      const card = mystack.makeEl('article', `service-card service-card--${meta.cardClass}${isRunning ? ' service-card--running' : ''}${!service.installed ? ' service-card--muted' : ''}`);

      const head = mystack.makeEl('div', 'service-card__head');
      const mark = mystack.makeEl('span', `item-name__mark item-name__mark--${meta.kindClass}`, meta.mark);
      mark.setAttribute('aria-hidden', 'true');
      const info = mystack.makeEl('div', 'service-card__info');
      info.append(
        mystack.makeEl('strong', 'service-card__name', service.name),
        mystack.makeEl('span', 'service-card__port', meta.port)
      );
      const statusEl = mystack.makeEl('span', `status${isRunning ? ' status--running' : isError ? ' status--error' : service.installed ? ' status--installed' : ''}`, statusLabel(service));
      head.append(mark, info, statusEl);
      card.append(head);

      if (isRunning && rt.pid) {
        const rtRow = mystack.makeEl('div', 'service-runtime-row', `PID ${rt.pid} · ${mystack.formatBytes(rt.ramBytes)} · ${mystack.formatUptime(rt.uptimeSec)}`);
        card.append(rtRow);
      } else if (rt.crashCount > 0) {
        const rtRow = mystack.makeEl('div', 'service-runtime-row service-runtime-row--warn', `Crash ×${rt.crashCount}`);
        card.append(rtRow);
      }

      const actions = mystack.makeEl('div', 'service-card__actions');
      if (!service.installed) {
        actions.append(mystack.button('Cài đặt', () => openInstall(service), disabled, 'quiet'));
      } else {
        if (isRunning) {
          actions.append(mystack.button('Dừng', () => mystack.mutate(() => window.api.stop(service.id), `Đã dừng ${service.name}`), disabled));
          const restartBtn = mystack.button('↻', () => mystack.mutate(() => window.api.restart(service.id), `Đã khởi động lại ${service.name}`), disabled, 'quiet');
          restartBtn.title = 'Khởi động lại';
          actions.append(restartBtn);
        } else {
          actions.append(mystack.button('Chạy', () => mystack.mutate(() => window.api.start(service.id), `Đã chạy ${service.name}`), disabled, 'primary'));
        }
        if (service.id === 'apache' && isRunning) {
          const openBtn = mystack.button('↗', () => mystack.request(() => window.api.openUrl(`http://localhost:${data.settings.apachePort || 80}/`)), false, 'quiet');
          openBtn.title = 'Mở Localhost';
          actions.append(openBtn);
        }
        if (service.id === 'mailpit' && isRunning) {
          const openBtn = mystack.button('↗', () => mystack.request(() => window.api.openUrl('http://127.0.0.1:8025/')), false, 'quiet');
          openBtn.title = 'Mở Mailpit';
          actions.append(openBtn);
        }
        actions.append(mystack.button('Log', () => mystack.modules.logs?.openFor(service.id), false, 'quiet'));
        if (isError) {
          actions.append(mystack.button('AI', () => mystack.askAi(`Kiểm tra lỗi dịch vụ ${service.id}`), false, 'quiet'));
        }
      }

      card.append(actions);
      return card;
    }));
  }

  function init() {
    document.querySelector('#reload-registry')?.addEventListener('click', () => mystack.mutate(() => window.api.reloadRegistry(), 'Đã nạp lại dịch vụ.'));
    document.querySelector('#start-all')?.addEventListener('click', () => mystack.mutate(() => window.api.startAll(), 'Đã chạy tất cả dịch vụ.'));
    document.querySelector('#stop-all')?.addEventListener('click', () => mystack.mutate(() => window.api.stopAll(), 'Đã dừng tất cả dịch vụ.'));
    document.querySelector('#ports-scan-btn')?.addEventListener('click', scanPorts);
    document.querySelector('#php-ext-refresh')?.addEventListener('click', loadPhpExtensions);
    document.querySelector('#php-ext-runtime')?.addEventListener('change', loadPhpExtensions);
    document.querySelector('#php-ext-search')?.addEventListener('input', renderPhpExtGrid);
    document.querySelectorAll('[data-svc-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchSvcTab(btn.dataset.svcTab));
    });
    document.querySelectorAll('[data-edit-config]').forEach(btn => {
      btn.addEventListener('click', () => openConfigEditor(btn.dataset.editConfig));
    });
    document.querySelector('#quick-add')?.addEventListener('submit', event => {
      event.preventDefault();
      const id = document.querySelector('#quick-add-service')?.value;
      const svc = mystack.state.current?.services?.find(s => s.id === id);
      if (svc) openInstall(svc);
    });
    document.querySelector('#install-cancel')?.addEventListener('click', () => document.querySelector('#install-dialog')?.close());
    document.querySelector('#install-local')?.addEventListener('click', () => {
      document.querySelector('#install-dialog')?.close();
      runInstall('');
    });
    document.querySelector('#install-form')?.addEventListener('submit', event => {
      event.preventDefault();
      const url = document.querySelector('#download-url').value.trim();
      document.querySelector('#install-dialog')?.close();
      runInstall(url);
    });
    switchSvcTab('overview');
  }

  function onShow() {
    refreshRuntimeMetrics();
    scanPorts();
    if (activeTab === 'php-ext') loadPhpExtensions();
  }

  mystack.modules.services = { init, render, onShow, openInstall, refreshRuntimeMetrics, openConfigEditor, switchSvcTab };
})();
