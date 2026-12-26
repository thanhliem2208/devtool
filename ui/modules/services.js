(() => {
  const mystack = window.MyStack;
  let rowsSignature = '';
  let runtimeMetrics = {};
  let selectedInstall = '';

  function serviceMeta(service, settings) {
    if (service.id === 'apache') return { mark: 'AP', kindClass: 'server', cardClass: 'server', port: `HTTP :${settings.apachePort} · HTTPS :${settings.apacheSslPort}`, tags: ['mod_fcgid', settings.httpsAllSites ? 'SSL All' : 'VirtualHost'] };
    if (service.id === 'mariadb') return { mark: 'DB', kindClass: 'database', cardClass: 'database', port: `TCP :${settings.mysqlPort}`, tags: [settings.databaseServer === 'mariadb' ? 'Mặc định' : 'Phụ', 'InnoDB'] };
    if (service.id === 'mysql') return { mark: 'MY', kindClass: 'database', cardClass: 'database', port: `TCP :${settings.mysqlPort}`, tags: [settings.databaseServer === 'mysql' ? 'Mặc định' : 'Thay thế', 'MySQL 8'] };
    if (service.id === 'mailpit') return { mark: 'MP', kindClass: 'server', cardClass: 'mail', port: 'SMTP :1025 · Web :8025', tags: ['Hộp thư cục bộ'] };
    if (service.id === 'redis') return { mark: 'RD', kindClass: 'database', cardClass: 'database', port: 'TCP :6379', tags: ['Cache'] };
    if (service.id === 'nginx') return { mark: 'NG', kindClass: 'server', cardClass: 'server', port: 'HTTP :8088', tags: ['Web Server'] };
    return { mark: service.id.slice(0, 2).toUpperCase(), kindClass: 'runtime', cardClass: 'mail', port: 'Dịch vụ nền', tags: [] };
  }

  function openInstall(service) {
    selectedInstall = service.id;
    const dialog = document.querySelector('#install-dialog');
    document.querySelector('#install-title').textContent = `Cài ${service.name}`;
    const urlInput = document.querySelector('#download-url');
    urlInput.value = service.downloadUrl || '';
    document.querySelector('#install-local').hidden = service.format === 'phar' || service.format === 'file';
    document.querySelector('#install-description').textContent = service.format === 'phar' || service.format === 'file'
      ? `Thành phần này sẽ tải trực tiếp về máy từ đường dẫn HTTPS bên dưới.`
      : 'Chọn file ZIP Windows x64 trên máy hoặc tải qua đường dẫn HTTPS.';
    dialog.showModal();
  }

  async function runInstall(url, id = selectedInstall) {
    const progress = document.querySelector('#install-progress');
    progress.hidden = false;
    document.querySelector('#progress-label').textContent = `Đang cài đặt ${id}…`;
    const res = await mystack.mutate(() => window.api.install(id, url), `Đã cài xong ${id}.`);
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
      const opt = mystack.makeEl('option', 'field__option', `${svc.name} (${svc.type || 'component'})`);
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
    if (!list) return;
    const res = await mystack.invokeData(() => window.api.telemetryPorts());
    if (!res) return;
    if (!res.length) {
      const li = mystack.makeEl('li', 'activity-item');
      li.append(mystack.makeEl('span', 'activity-item__meta', 'Không có tiến trình nào đang giữ các cổng mặc định.'));
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...res.map(item => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', `Cổng ${item.port}`),
        mystack.makeEl('span', 'activity-item__meta', `PID ${item.pid}${item.processName ? ' · ' + item.processName : ''}`)
      );
      li.append(body, mystack.makeEl('span', 'tag-badge tag-badge--accent', 'Đang lắng nghe'));
      return li;
    }));
  }

  async function loadPhpExtensions() {
    const grid = document.querySelector('#php-ext-grid');
    const select = document.querySelector('#php-ext-runtime');
    if (!grid || !select || !select.value) return;
    const res = await mystack.invokeData(() => window.api.phpExtensionsList(select.value));
    if (!res) return;
    grid.replaceChildren(...res.extensions.map(ext => {
      const label = mystack.makeEl('label', 'ext-item');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'check-item__input';
      input.checked = Boolean(ext.enabled);
      input.disabled = !ext.installed && !ext.enabled;
      input.addEventListener('change', async () => {
        const updated = await mystack.invokeData(() => window.api.phpExtensionsSet(res.phpId, ext.name, input.checked));
        if (updated) {
          mystack.toast(`${input.checked ? 'Đã bật' : 'Đã tắt'} extension ${ext.name}. Khởi động lại Apache để áp dụng.`, 'success');
        } else {
          input.checked = !input.checked;
        }
      });
      const text = mystack.makeEl('span', 'check-item__label', ext.name);
      label.append(input, text);
      return label;
    }));
  }

  async function openConfigEditor(key) {
    const data = await mystack.invokeData(() => window.api.configRead(key));
    if (!data) return;
    mystack.modal.openConfigEditor({
      key,
      title: `Chỉnh sửa ${key}`,
      content: data.content,
      onSave: async content => {
        const saved = await mystack.invokeData(() => window.api.configWrite(key, content));
        if (!saved) return false;
        mystack.toast(`Đã lưu ${key} (đã tạo ${key}.bak).`, 'success');
        return true;
      }
    });
  }

  function render(data) {
    if (!data) return;
    const list = document.querySelector('#service-list');
    if (!list) return;
    const services = data.services || [];
    const runnable = services.filter(s => s.type === 'service');
    const running = runnable.filter(s => s.state === 'running');
    document.querySelector('#services-summary').textContent = `${running.length}/${runnable.length} dịch vụ đang chạy · ${services.filter(s => s.installed).length}/${services.length} thành phần đã cài.`;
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
        mystack.makeEl('span', 'service-card__port', service.installed ? meta.port : 'Chưa cài đặt')
      );
      const statusEl = mystack.makeEl('span', `status${isRunning ? ' status--running' : isError ? ' status--error' : service.installed ? ' status--installed' : ''}`, service.installed ? (mystack.state.labels[service.state] || service.state) : 'Chưa cài');
      head.append(mark, info, statusEl);

      const metrics = mystack.makeEl('div', 'service-card__metrics');
      const telemetry = mystack.makeEl('div', 'service-card__telemetry');
      (service.installed ? meta.tags : ['Chưa cài']).forEach(tag => {
        telemetry.append(mystack.makeEl('span', 'telemetry-pill', tag));
      });
      const rtRow = mystack.makeEl('div', 'service-runtime-row');
      if (isRunning && rt.pid) {
        rtRow.textContent = `PID ${rt.pid} · RAM ${mystack.formatBytes(rt.ramBytes)} · Uptime ${mystack.formatUptime(rt.uptimeSec)}`;
      } else if (rt.crashCount > 0) {
        rtRow.textContent = `Đã crash ${rt.crashCount} lần`;
      } else {
        rtRow.textContent = service.installed ? 'Đang chờ' : 'Chưa có binary';
      }
      metrics.append(telemetry, rtRow);

      const actions = mystack.makeEl('div', 'service-card__actions');
      if (!service.installed) {
        actions.append(mystack.button(service.format === 'phar' || service.format === 'file' ? 'Cài qua link' : 'Cài ZIP / Link', () => openInstall(service), disabled));
      } else {
        if (isRunning) {
          actions.append(mystack.button('Dừng', () => mystack.mutate(() => window.api.stop(service.id), `Đã dừng ${service.name}`), disabled));
          actions.append(mystack.button('Khởi động lại', () => mystack.mutate(() => window.api.restart(service.id), `Đã khởi động lại ${service.name}`), disabled, 'quiet'));
        } else {
          actions.append(mystack.button('Chạy', () => mystack.mutate(() => window.api.start(service.id), `Đã khởi động ${service.name}`), disabled, 'primary'));
        }
        if (service.id === 'apache' && isRunning) {
          actions.append(mystack.button('Localhost ↗', () => mystack.request(() => window.api.openUrl(`http://localhost:${data.settings.apachePort || 80}/`)), false, 'quiet'));
        }
        if (service.id === 'mailpit' && isRunning) {
          actions.append(mystack.button('Hộp thư ↗', () => mystack.request(() => window.api.openUrl('http://127.0.0.1:8025/')), false, 'quiet'));
        }
        actions.append(mystack.button('Log', () => mystack.modules.logs?.openFor(service.id), false, 'quiet'));
        if (isError) {
          actions.append(mystack.button('Hỏi AI', () => mystack.askAi(`Kiểm tra lỗi dịch vụ ${service.id}`), false, 'quiet'));
        }
      }

      card.append(head, metrics, actions);
      return card;
    }));
  }

  function init() {
    document.querySelector('#reload-registry')?.addEventListener('click', () => mystack.mutate(() => window.api.reloadRegistry(), 'Đã nạp lại danh sách dịch vụ.'));
    document.querySelector('#start-all')?.addEventListener('click', () => mystack.mutate(() => window.api.startAll(), 'Đã khởi động tất cả dịch vụ.'));
    document.querySelector('#stop-all')?.addEventListener('click', () => mystack.mutate(() => window.api.stopAll(), 'Đã dừng tất cả dịch vụ.'));
    document.querySelector('#ports-scan-btn')?.addEventListener('click', scanPorts);
    document.querySelector('#php-ext-refresh')?.addEventListener('click', loadPhpExtensions);
    document.querySelector('#php-ext-runtime')?.addEventListener('change', loadPhpExtensions);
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
  }

  function onShow() {
    refreshRuntimeMetrics();
    scanPorts();
    loadPhpExtensions();
  }

  mystack.modules.services = { init, render, onShow, openInstall, refreshRuntimeMetrics, openConfigEditor };
})();
