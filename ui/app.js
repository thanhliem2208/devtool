const list = document.querySelector('#service-list');
const siteList = document.querySelector('#site-list');
const notice = document.querySelector('#notice');
const logSelect = document.querySelector('#logs-service');
const settingsForm = document.querySelector('#settings-form');
const installDialog = document.querySelector('#install-dialog');
const quickAdd = document.querySelector('#quick-add');
const quickAddService = document.querySelector('#quick-add-service');
const quickAddSubmit = document.querySelector('#quick-add-submit');
const siteSearch = document.querySelector('#site-search');
const toastStack = document.querySelector('#toast-stack');
const commandDialog = document.querySelector('#dialog-command');
const commandInput = document.querySelector('#command-input');
const labels = { running: 'Đang chạy', stopped: 'Đã dừng', starting: 'Đang khởi động', stopping: 'Đang dừng', error: 'Lỗi', missing: 'Chưa có' };
const svgNS = 'http://www.w3.org/2000/svg';
let currentState;
let activeView = 'services';
let selectedInstall;
let pending = false;
let rowsSignature = '';
let logSignature = '';
let sitesSignature = '';
let databases = [];
let healthSignature = '';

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

function createSparkline(variant, running) {
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'sparkline ' + (running ? 'sparkline--' + variant : 'sparkline--idle'));
  svg.setAttribute('viewBox', '0 0 120 28');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  if (running) {
    const area = document.createElementNS(svgNS, 'path');
    area.setAttribute('class', 'sparkline__area');
    area.setAttribute('d', 'M0 24 C18 22, 24 14, 40 16 C56 18, 66 8, 84 11 C98 13, 108 6, 120 8 L120 28 L0 28 Z');
    const line = document.createElementNS(svgNS, 'path');
    line.setAttribute('class', 'sparkline__line');
    line.setAttribute('d', 'M0 24 C18 22, 24 14, 40 16 C56 18, 66 8, 84 11 C98 13, 108 6, 120 8');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '1.8');
    line.setAttribute('stroke-linecap', 'round');
    svg.append(area, line);
  } else {
    const line = document.createElementNS(svgNS, 'path');
    line.setAttribute('class', 'sparkline__line');
    line.setAttribute('d', 'M0 22 L120 22');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '1.5');
    line.setAttribute('stroke-dasharray', '3 3');
    svg.append(line);
  }
  return svg;
}

function updateOverview(data) {
  const services = data.services || [];
  const runnable = services.filter(service => service.type === 'service');
  const running = runnable.filter(service => service.state === 'running');
  const alerts = data.health?.results?.filter(item => !item.ok).length;
  document.querySelector('#nav-running-count').textContent = String(running.length);
  document.querySelector('#nav-sites-count').textContent = String((data.sites || []).length);
  document.querySelector('#env-chip-text').textContent = (data.settings.phpRuntime || 'php').toUpperCase() + ' · .' + data.settings.tld;
  document.querySelector('#services-summary').textContent = running.length + '/' + runnable.length + ' dịch vụ đang chạy · ' + services.filter(service => service.installed).length + '/' + services.length + ' thành phần đã cài.';
  const dot = document.querySelector('#topbar-dot');
  dot.classList.toggle('pulse-dot--idle', !running.length);
  const statusEl = document.querySelector('#topbar-status');
  statusEl.textContent = running.length ? 'Hệ thống đang chạy · ' + running.map(s => s.name).join(' · ') : 'Hệ thống đang chờ · Chưa có dịch vụ nào chạy';
  const alertBtn = document.querySelector('#topbar-alerts');
  alertBtn.hidden = !alerts;
  if (alerts) document.querySelector('#topbar-alerts-text').textContent = alerts + ' cảnh báo';
  const mailpit = runnable.find(s => s.id === 'mailpit');
  const mailpitBadge = document.querySelector('#tool-mailpit-status');
  if (mailpitBadge) {
    mailpitBadge.className = 'status ' + (mailpit?.state === 'running' ? 'status--running' : 'status--installed');
    mailpitBadge.textContent = mailpit?.state === 'running' ? 'Đang chạy :8025' : 'Web :8025';
  }
}

function renderHealth(health) {
  if (!health || JSON.stringify(health) === healthSignature) return;
  healthSignature = JSON.stringify(health);
  const failures = health.results.filter(item => !item.ok);
  const okCount = health.results.length - failures.length;
  const pct = health.results.length ? Math.round((okCount / health.results.length) * 100) : 0;
  const warning = document.querySelector('#health-warning');
  warning.textContent = failures.length ? failures.length + ' cảnh báo sức khỏe. Mở Cài đặt → Kiểm tra sức khỏe để xem và khắc phục. ' + (failures.find(item => item.id === 'visualCpp')?.detail || '') : '';
  warning.hidden = !failures.length;
  const meta = document.querySelector('#health-meta');
  meta.className = 'status ' + (failures.length ? 'status--installed' : 'status--running');
  meta.textContent = okCount + ' / ' + health.results.length + ' ổn định';
  document.querySelector('#health-fill').style.inlineSize = pct + '%';
  document.querySelector('#health-list').replaceChildren(...health.results.map(item => {
    const row = document.createElement('li');
    row.className = 'health-item' + (item.ok ? '' : ' health-item--warn');
    const dot = document.createElement('span');
    dot.className = 'health-item__dot ' + (item.ok ? 'health-item__dot--ok' : 'health-item__dot--warn');
    dot.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'health-item__body';
    const title = document.createElement('strong');
    title.className = 'health-item__title';
    title.textContent = item.title;
    const detail = document.createElement('span');
    detail.className = 'health-item__desc';
    detail.textContent = item.detail;
    body.append(title, detail);
    if (item.url) body.append(button('Tải Visual C++ x64', () => request(() => window.api.openUrl(item.url))));
    row.append(dot, body);
    return row;
  }));
}

function button(label, action, disabled = false, variant = '') {
  const element = document.createElement('button');
  element.className = 'button button--compact' + (variant ? ' button--' + variant : '');
  element.type = 'button';
  element.textContent = label;
  element.disabled = disabled;
  element.addEventListener('click', action);
  return element;
}

function showNotice(message, error = false) {
  notice.hidden = !message;
  notice.textContent = message || '';
  notice.classList.toggle('notice--error', error);
  if (message && !error) showToast(message);
}

async function request(action, success) {
  try {
    const result = await action();
    if (!result.ok) throw new Error(result.error);
    if (success) showNotice(success);
    return result.data;
  } catch (error) { showNotice(error.message, true); return undefined; }
}

async function invokeData(action) {
  const result = await action();
  if (!result || typeof result !== 'object') throw new Error('Phản hồi không hợp lệ từ tiến trình chính.');
  if (!result.ok) throw new Error(result.error || 'Thao tác thất bại.');
  return result.data;
}

async function mutate(action, message) {
  if (pending) return;
  pending = true;
  updateControls();
  try { return await request(action, message); }
  finally {
    pending = false;
    const result = await window.api.state();
    if (result.ok) render(result.data);
    updateControls();
  }
}

let logsTimer = null;

function syncLogsPolling() {
  if (logsTimer) {
    clearInterval(logsTimer);
    logsTimer = null;
  }
  if (activeView === 'logs' && !document.hidden) {
    logsTimer = setInterval(() => {
      if (activeView === 'logs' && !document.hidden) loadLogs();
    }, 2000);
  }
}

document.addEventListener('visibilitychange', syncLogsPolling);

function showView(name) {
  activeView = name;
  document.querySelectorAll('.tab-view').forEach(panel => {
    const isMatch = panel.id === 'view-' + name;
    panel.hidden = !isMatch;
    panel.classList.toggle('tab-view--active', isMatch);
  });
  document.querySelectorAll('.navigation__item[data-view]').forEach(item => {
    const active = item.dataset.view === name;
    item.classList.toggle('navigation__item--current', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  if (name === 'settings') fillSettings();
  if (name === 'sites') renderSites();
  if (name === 'tools') renderTools();
  if (name === 'databases') loadDatabases();
  if (name === 'multilang') initMultilangView();
  if (name === 'deploy') initDeployView();
  if (name === 'assistant') initAssistantView();
  if (name === 'logs') loadLogs();
  syncLogsPolling();
}

function serviceMeta(service, settings) {
  if (service.id === 'apache') return { mark: 'AP', kindClass: 'server', cardClass: 'server', port: 'HTTP :' + settings.apachePort + ' · HTTPS :' + settings.apacheSslPort, tags: ['mod_fcgid', settings.httpsAllSites ? 'SSL All' : 'VirtualHost'] };
  if (service.id === 'mariadb') return { mark: 'DB', kindClass: 'database', cardClass: 'database', port: 'TCP :' + settings.mysqlPort, tags: [settings.databaseServer === 'mariadb' ? 'Mặc định' : 'Phụ', 'InnoDB'] };
  if (service.id === 'mysql') return { mark: 'MY', kindClass: 'database', cardClass: 'database', port: 'TCP :' + settings.mysqlPort, tags: [settings.databaseServer === 'mysql' ? 'Mặc định' : 'Thay thế', 'MySQL 8'] };
  if (service.id === 'mailpit') return { mark: 'MP', kindClass: 'server', cardClass: 'mail', port: 'SMTP :1025 · Web :8025', tags: ['Hộp thư cục bộ'] };
  return { mark: service.id.slice(0, 2).toUpperCase(), kindClass: 'runtime', cardClass: 'mail', port: 'Dịch vụ nền', tags: [] };
}

function syncVipUi(vipActive, vipMode = 'none') {
  const navDeploy = document.querySelector('.navigation__item[data-view="deploy"]');
  if (navDeploy) navDeploy.hidden = !vipActive;
  const deployView = document.querySelector('#view-deploy');
  if (!vipActive && deployView && !deployView.hidden) {
    switchView('services');
  }
  const badge = document.querySelector('#vip-status-badge');
  if (badge) {
    if (vipActive) {
      badge.textContent = vipMode === 'online' ? 'VIP Online' : 'VIP Offline';
    } else {
      badge.textContent = 'Chưa kích hoạt';
    }
    badge.className = 'status ' + (vipActive ? 'status--running' : 'status--stopped');
  }
}

function render(data) {
  syncVipUi(Boolean(data?.vipActive), data?.vipMode || 'none');
  if (currentState && currentState.settings.databaseServer !== data.settings.databaseServer) {
    databases = [];
    renderDatabases();
    document.querySelector('#databases-summary').textContent = 'Khởi động máy chủ đã chọn và bấm Tải lại.';
  }
  currentState = data;
  updateOverview(data);
  document.querySelector('#startup-notice').textContent = data.startupNotice || '';
  document.querySelector('#startup-notice').hidden = !data.startupNotice;
  document.querySelector('#services-empty').hidden = !!data.services.length;
  renderHealth(data.health);
  document.querySelector('#database-server-value').textContent = data.settings.databaseServer === 'mysql' ? 'MySQL' : 'MariaDB';

  const signature = JSON.stringify([data.services, data.busy, pending, data.settings.apachePort, data.settings.apacheSslPort, data.settings.mysqlPort, data.settings.databaseServer, data.settings.httpsAllSites]);
  if (signature !== rowsSignature) {
    rowsSignature = signature;
    renderQuickAdd(data.services);
    const disabled = data.busy || pending;
    const primaryServices = data.services.filter(service => service.type === 'service');
    list.replaceChildren(...primaryServices.map(service => {
      const meta = serviceMeta(service, data.settings);
      const isRunning = service.state === 'running';
      const card = document.createElement('article');
      card.className = 'service-card service-card--' + meta.cardClass + (isRunning ? ' service-card--running' : '') + (!service.installed ? ' service-card--muted' : '');

      const head = document.createElement('div');
      head.className = 'service-card__head';
      const mark = document.createElement('span');
      mark.className = 'item-name__mark item-name__mark--' + meta.kindClass;
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = meta.mark;
      const info = document.createElement('div');
      info.className = 'service-card__info';
      const nameEl = document.createElement('strong');
      nameEl.className = 'service-card__name';
      nameEl.textContent = service.name;
      const portEl = document.createElement('span');
      portEl.className = 'service-card__port';
      portEl.textContent = service.installed ? meta.port : 'Chưa cài đặt';
      info.append(nameEl, portEl);
      const statusEl = document.createElement('span');
      statusEl.className = 'status' + (isRunning ? ' status--running' : service.installed ? ' status--installed' : '');
      statusEl.textContent = service.installed ? (labels[service.state] || service.state) : 'Chưa cài';
      head.append(mark, info, statusEl);

      const metrics = document.createElement('div');
      metrics.className = 'service-card__metrics';
      const telemetry = document.createElement('div');
      telemetry.className = 'service-card__telemetry';
      (service.installed ? meta.tags : ['Nhấn để cài đặt']).forEach(tag => {
        const pill = document.createElement('span');
        pill.className = 'telemetry-pill';
        pill.textContent = tag;
        telemetry.append(pill);
      });
      metrics.append(telemetry, createSparkline(meta.kindClass === 'server' ? 'server' : meta.kindClass === 'database' ? 'database' : 'runtime', isRunning));

      const actions = document.createElement('div');
      actions.className = 'service-card__actions';
      if (!service.installed) {
        actions.append(button(service.format === 'phar' || service.format === 'file' ? 'Cài qua link' : 'Cài ZIP / Link', () => openInstall(service), disabled));
      } else {
        if (isRunning) {
          actions.append(button('Dừng', () => mutate(() => window.api.stop(service.id), 'Đã dừng ' + service.name), disabled));
          actions.append(button('Khởi động lại', () => mutate(() => window.api.restart(service.id), 'Đã khởi động lại ' + service.name), disabled, 'quiet'));
        } else {
          actions.append(button('Chạy', () => mutate(() => window.api.start(service.id), 'Đã khởi động ' + service.name), disabled, 'primary'));
        }
        if (service.id === 'apache' && isRunning) {
          actions.append(button('Localhost ↗', () => request(() => window.api.openUrl('http://localhost:' + (data.settings.apachePort || 80) + '/')), false, 'quiet'));
        }
        if (service.id === 'mailpit' && isRunning) {
          actions.append(button('Mở hộp thư ↗', () => request(() => window.api.openUrl('http://127.0.0.1:8025/')), false, 'quiet'));
        }
        actions.append(button('Log', () => { showView('logs'); logSelect.value = service.id; loadLogs(); }, false, 'quiet'));
      }

      card.append(head, metrics, actions);
      return card;
    }));

    const selected = logSelect.value;
    logSelect.replaceChildren(...data.services.map(service => {
      const option = document.createElement('option');
      option.className = 'field__option';
      option.value = service.id;
      option.textContent = service.name;
      return option;
    }));
    if (selected) logSelect.value = selected;
  }

  document.querySelector('#registry-errors').textContent = data.registryErrors.map(error => error.file + ': ' + error.error).join('\n');
  renderSites(data);
  updateControls();
}

function openInstall(service) {
  selectedInstall = service.id;
  document.querySelector('#install-title').textContent = 'Cài ' + service.name;
  const linkOnly = service.format === 'phar' || service.format === 'file';
  document.querySelector('#install-local').hidden = linkOnly;
  document.querySelector('#install-description').textContent = linkOnly ? 'Nhập link tải trực tiếp của thành phần.' : 'Chọn ZIP Windows x64 hoặc dán link tải ZIP trực tiếp.';
  const input = document.querySelector('#download-url');
  input.value = service.downloadUrl || '';
  installDialog.showModal();
  if (!service.downloadUrl) input.focus();
}

function renderQuickAdd(services) {
  const missing = services.filter(service => !service.installed);
  const selected = quickAddService.value;
  quickAdd.hidden = !missing.length;
  quickAddService.replaceChildren(...missing.map(service => {
    const option = document.createElement('option');
    option.className = 'field__option';
    option.value = service.id;
    option.textContent = service.name;
    return option;
  }));
  if (missing.some(service => service.id === selected)) quickAddService.value = selected;
  updateQuickAddLabel();
}

function updateQuickAddLabel() {
  const service = currentState?.services.find(item => item.id === quickAddService.value);
  quickAddSubmit.textContent = service?.downloadUrl ? 'Tải và cài' : 'Chọn nguồn cài';
}

quickAddService.addEventListener('change', updateQuickAddLabel);
quickAdd.addEventListener('submit', event => {
  event.preventDefault();
  const service = currentState?.services.find(item => item.id === quickAddService.value && !item.installed);
  if (!service || pending || currentState.busy) return;
  if (service.downloadUrl) install(service.downloadUrl, service.id);
  else openInstall(service);
});

function applySiteSearch() {
  if (!siteSearch || !siteList) return;
  const query = siteSearch.value.trim().toLowerCase();
  for (const row of siteList.children) {
    row.hidden = Boolean(query && !row.textContent.toLowerCase().includes(query));
  }
}

if (siteSearch) siteSearch.addEventListener('input', applySiteSearch);

function renderSites(data = currentState) {
  if (!data || !siteList) return;
  const sites = data.sites || [];
  const runtimes = data.services.filter(item => item.kind === 'php');
  document.querySelector('#sites-summary').textContent = sites.length + ' site · ' + (data.hosts || []).filter(item => item.status === 'ready').length + '/' + sites.length + ' hosts sẵn sàng';
  document.querySelector('#sites-count').textContent = sites.length + ' sites';
  document.querySelector('#sites-restart').hidden = !data.apacheNeedsRestart;
  const error = document.querySelector('#sites-error');
  error.textContent = [data.siteError, data.hostsError].filter(Boolean).join('\n');
  error.hidden = !error.textContent;
  document.querySelector('#sites-empty').hidden = !!sites.length || !!data.siteError;
  document.querySelector('#sites-table-wrap').hidden = !sites.length;

  const signature = JSON.stringify([sites, runtimes.map(item => [item.id, item.name, item.installed]), data.settings.phpRuntime, data.settings.apachePort, data.settings.apacheSslPort, data.settings.httpsAllSites]);
  if (sitesSignature !== signature) {
    sitesSignature = signature;
    siteList.replaceChildren(...sites.map(site => {
      const row = document.createElement('tr');
      row.className = 'data-table__row';
      row.dataset.name = site.name;
      const isEnabled = site.enabled !== false;

      const nameCell = document.createElement('th');
      nameCell.className = 'data-table__cell';
      nameCell.scope = 'row';
      const itemWrap = document.createElement('span');
      itemWrap.className = 'item-name';
      const mark = document.createElement('span');
      mark.className = 'item-name__mark item-name__mark--' + (site.type === 'laravel' ? 'server' : site.type === 'wordpress' ? 'database' : 'runtime');
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = site.name.slice(0, 2).toUpperCase();
      const stack = document.createElement('span');
      stack.className = 'item-name__stack';
      const title = document.createElement('span');
      title.className = 'item-name__text';
      title.textContent = site.host;
      const sub = document.createElement('span');
      sub.className = 'item-name__sub';
      stack.append(title, sub);
      itemWrap.append(mark, stack);
      nameCell.append(itemWrap);

      const statusCell = document.createElement('td');
      statusCell.className = 'data-table__cell';
      const statusBadge = document.createElement('span');
      statusBadge.className = 'status' + (isEnabled ? ' status--running' : '');
      statusBadge.textContent = isEnabled ? 'Đang chạy' : 'Đang tắt';
      statusCell.append(statusBadge);

      const phpCell = document.createElement('td');
      phpCell.className = 'data-table__cell';
      const php = document.createElement('select');
      php.className = 'field field--compact';
      php.setAttribute('aria-label', 'PHP cho ' + site.name);
      const defaultOption = document.createElement('option');
      defaultOption.className = 'field__option';
      defaultOption.value = '';
      defaultOption.textContent = 'Mặc định (' + data.settings.phpRuntime + ')';
      php.append(defaultOption);
      runtimes.forEach(runtime => {
        const option = document.createElement('option');
        option.className = 'field__option';
        option.value = runtime.id;
        option.textContent = runtime.name + (runtime.installed ? '' : ' · chưa cài');
        option.disabled = !runtime.installed;
        php.append(option);
      });
      if (site.phpOverride && !runtimes.some(item => item.id === site.phpOverride)) {
        const option = document.createElement('option');
        option.className = 'field__option';
        option.value = site.phpOverride;
        option.textContent = site.phpOverride + ' · thiếu manifest';
        option.disabled = true;
        php.append(option);
      }
      php.value = site.phpOverride;
      php.addEventListener('change', () => mutate(() => window.api.setSite({ name: site.name, php: php.value, docroot: docroot.value.trim(), ...(data.settings.httpsAllSites ? {} : { https: https.checked }), enabled: isEnabled }), 'Đã đổi PHP cho ' + site.name));
      phpCell.append(php);

      const docrootCell = document.createElement('td');
      docrootCell.className = 'data-table__cell data-table__cell--secondary';
      const docroot = document.createElement('input');
      docroot.className = 'field field--compact';
      docroot.value = site.docrootOverride;
      docroot.placeholder = site.docroot.split(/[\\/]/).slice(-2).join('/');
      docroot.setAttribute('aria-label', 'Document root cho ' + site.name);
      docrootCell.append(docroot);

      const sslCell = document.createElement('td');
      sslCell.className = 'data-table__cell';
      const httpsLabel = document.createElement('label');
      httpsLabel.className = 'switch';
      const https = document.createElement('input');
      https.className = 'switch__input';
      https.type = 'checkbox';
      https.checked = site.https;
      https.disabled = data.settings.httpsAllSites;
      https.setAttribute('aria-label', 'HTTPS cho ' + site.name);
      https.addEventListener('change', () => mutate(() => window.api.setSite({ name: site.name, php: php.value, docroot: docroot.value.trim(), https: https.checked, enabled: isEnabled }), 'Đã cập nhật HTTPS cho ' + site.name));
      const track = document.createElement('span');
      track.className = 'switch__track';
      track.setAttribute('aria-hidden', 'true');
      httpsLabel.append(https, track);
      sslCell.append(httpsLabel);

      const actionsCell = document.createElement('td');
      actionsCell.className = 'data-table__cell data-table__cell--actions';
      const toggleBtn = button(isEnabled ? 'Dừng' : 'Chạy', () => mutate(() => window.api.setSite({ name: site.name, php: php.value, docroot: docroot.value.trim(), ...(data.settings.httpsAllSites ? {} : { https: https.checked }), enabled: !isEnabled }), isEnabled ? 'Đã tắt ' + site.name : 'Đã bật ' + site.name), false, isEnabled ? '' : 'primary');
      const saveBtn = button('Lưu', () => mutate(() => window.api.setSite({ name: site.name, php: php.value, docroot: docroot.value.trim(), ...(data.settings.httpsAllSites ? {} : { https: https.checked }), enabled: isEnabled }), 'Đã lưu ' + site.name), false, 'quiet');
      const openBtn = button('Mở web ↗', () => request(() => window.api.openUrl((site.https ? 'https://' : 'http://') + site.host + ':' + (site.https ? data.settings.apacheSslPort : data.settings.apachePort))));
      const termBtn = button('Terminal', () => request(() => window.api.openTerminal(site.name), 'Đã mở terminal cho ' + site.name), false, 'quiet');
      const folderBtn = button('Thư mục', () => request(() => window.api.openSite(site.name)), false, 'quiet');
      const clearCacheBtn = button('Xóa cache', async () => {
        const res = await invokeData(() => window.api.clearSiteCache(site.name));
        if (res) showNotice(`Đã dọn ${res.removedFiles} mục trong ${res.clearedDirs} thư mục cache của ${site.name}.`);
      }, false, 'quiet');
      const pickPathBtn = button('Đổi đường dẫn', async () => {
        const picked = await request(() => window.api.pickFolder());
        if (!picked) return;
        await mutate(() => window.api.setSite({ name: site.name, path: picked.path, php: php.value, docroot: docroot.value.trim(), ...(data.settings.httpsAllSites ? {} : { https: https.checked }), enabled: isEnabled }), 'Đã đổi đường dẫn cho ' + site.name);
      }, false, 'quiet');
      actionsCell.append(toggleBtn);
      if (isEnabled) actionsCell.append(openBtn);
      actionsCell.append(termBtn, saveBtn, folderBtn, clearCacheBtn, pickPathBtn);
      if (site.pathOverride) {
        const removeBtn = button('Gỡ', () => mutate(() => window.api.removeSite(site.name), 'Đã gỡ ' + site.name + ' khỏi danh sách'), false, 'quiet');
        actionsCell.append(removeBtn);
      }

      sub.addEventListener('click', () => {
        const url = (site.https ? 'https://' : 'http://') + site.host;
        navigator.clipboard?.writeText(url).then(() => showToast('Đã sao chép ' + url)).catch(() => {});
      });

      row.append(nameCell, statusCell, phpCell, docrootCell, sslCell, actionsCell);
      return row;
    }));
  }

  for (const row of siteList.children) {
    const site = sites.find(item => item.name === row.dataset.name);
    if (!site) continue;
    const status = data.hosts.find(item => item.host === site.host)?.status;
    const warnings = [status === 'ready' ? (site.https ? 'https://' : 'http://') + site.host : status === 'conflict' ? 'Hosts xung đột' : 'Cần đồng bộ hosts'];
    if (site.pathOverride) warnings.push(site.pathOverride);
    if (!runtimes.some(item => item.id === site.php && item.installed)) warnings.push('Thiếu PHP: ' + site.php);
    const sub = row.querySelector('.item-name__sub');
    sub.textContent = warnings.join(' · ');
    sub.title = site.directory;
    sub.classList.toggle('item-name__sub--warning', status !== 'ready' || warnings.length > 1);
  }
  applySiteSearch();
}

function renderTools(data = currentState) {
  if (!data) return;
  const select = document.querySelector('#terminal-site');
  const selected = select.value;
  select.replaceChildren(...(data.sites || []).map(site => {
    const option = document.createElement('option');
    option.className = 'field__option';
    option.value = site.name;
    option.textContent = site.name + ' · ' + site.php;
    return option;
  }));
  if (selected) select.value = selected;
  document.querySelector('#open-terminal').disabled = !select.options.length;
  if (!select.options.length) {
    const option = document.createElement('option');
    option.className = 'field__option';
    option.textContent = 'Thêm dự án vào www trước';
    option.value = '';
    select.append(option);
  }
}

const dropDbDialog = document.querySelector('#dialog-drop-db');
const dropDbTarget = document.querySelector('#drop-db-target');
const dropDbConfirm = document.querySelector('#drop-db-confirm');
let pendingDropDbName = '';

function openDropDbDialog(name) {
  pendingDropDbName = name;
  dropDbTarget.textContent = name;
  dropDbConfirm.value = '';
  dropDbConfirm.placeholder = name;
  dropDbDialog.showModal();
  dropDbConfirm.focus();
}

document.querySelector('#drop-db-cancel')?.addEventListener('click', () => dropDbDialog.close());
document.querySelector('#drop-db-close')?.addEventListener('click', () => dropDbDialog.close());
document.querySelector('#drop-db-form')?.addEventListener('submit', async event => {
  event.preventDefault();
  const name = pendingDropDbName;
  const confirmation = dropDbConfirm.value.trim();
  if (!name) return;
  if (confirmation !== name) {
    showNotice('Nhập đúng tên database "' + name + '" để xác nhận xoá.', true);
    dropDbConfirm.focus();
    return;
  }
  dropDbDialog.close();
  await mutate(() => window.api.dropDatabase(name, confirmation), 'Đã xóa ' + name + '.');
  loadDatabases();
});

async function loadDatabases() {
  const result = await request(() => window.api.databases());
  if (!result) return;
  databases = result;
  renderDatabases();
}

function renderDatabases() {
  const dbList = document.querySelector('#database-list');
  document.querySelector('#databases-count').textContent = String(databases.length);
  dbList.replaceChildren(...databases.map(name => {
    const row = document.createElement('tr');
    row.className = 'data-table__row';
    const nameCell = document.createElement('th');
    nameCell.className = 'data-table__cell';
    nameCell.scope = 'row';
    const item = document.createElement('span');
    item.className = 'item-name';
    const mark = document.createElement('span');
    mark.className = 'item-name__mark item-name__mark--database';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = 'DB';
    const text = document.createElement('span');
    text.className = 'item-name__text';
    text.textContent = name;
    item.append(mark, text);
    nameCell.append(item);

    const statusCell = document.createElement('td');
    statusCell.className = 'data-table__cell';
    const status = document.createElement('span');
    status.className = 'status status--running';
    status.textContent = 'Sẵn sàng';
    statusCell.append(status);

    const actionsCell = document.createElement('td');
    actionsCell.className = 'data-table__cell data-table__cell--actions';
    const copyEnv = button('Copy .env', () => {
      const port = currentState?.settings.mysqlPort || 3306;
      const envText = `DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_PORT=${port}\nDB_DATABASE=${name}\nDB_USERNAME=root\nDB_PASSWORD=`;
      navigator.clipboard?.writeText(envText).then(() => showToast('Đã sao chép .env cho ' + name)).catch(() => {});
    }, false, 'quiet');
    const pma = button('phpMyAdmin ↗', () => request(() => window.api.openUrl('http://localhost:' + (currentState?.settings.apachePort || 80) + '/phpmyadmin/index.php?db=' + encodeURIComponent(name))));
    const backup = button('Sao lưu', async () => { const result = await mutate(() => window.api.backupDatabase(name), 'Đã backup ' + name + '.'); if (result?.file) showNotice('Đã lưu ' + result.file); });
    const restore = button('Phục hồi', () => mutate(() => window.api.restoreDatabase(name), 'Đã restore ' + name + '.'));
    const drop = button('Xóa', () => openDropDbDialog(name), false, 'quiet button--danger');
    actionsCell.append(copyEnv, pma, backup, restore, drop);
    row.append(nameCell, statusCell, actionsCell);
    return row;
  }));
  const server = currentState?.settings.databaseServer === 'mysql' ? 'MySQL' : 'MariaDB';
  document.querySelector('#database-server-value').textContent = server;
  document.querySelector('#databases-summary').textContent = databases.length + ' database trên ' + server;
  if (!databases.length) {
    const row = document.createElement('tr');
    row.className = 'data-table__row';
    const cell = document.createElement('td');
    cell.className = 'data-table__cell data-table__cell--secondary';
    cell.colSpan = 3;
    cell.textContent = 'Chưa có database người dùng. Nhập tên ở trên để tạo database.';
    row.append(cell);
    dbList.append(row);
  }
}

function updateControls() {
  const disabled = pending || currentState?.busy;
  quickAddService.disabled = quickAddSubmit.disabled = !!disabled;
  for (const id of ['start-all', 'stop-all', 'save-settings', 'sync-hosts', 'trust-ca', 'reload-registry', 'run-health', 'export-profile', 'import-profile']) {
    const el = document.getElementById(id);
    if (el) el.disabled = !!disabled;
  }
  const apache = currentState?.services.find(item => item.id === 'apache');
  const restartBtn = document.querySelector('#restart-apache');
  restartBtn.disabled = !!disabled || !apache?.installed || !!currentState?.siteError;
  restartBtn.textContent = apache?.state === 'running' ? 'Khởi động lại Apache' : 'Khởi động Apache';
  siteList.querySelectorAll('.field, .switch__input, .button').forEach(element => { element.disabled = !!disabled; });
  siteList.querySelectorAll('.switch__input').forEach(element => { element.disabled = !!disabled || !!currentState?.settings.httpsAllSites; });
}

function fillSettings() {
  if (!currentState) return;
  const settings = currentState.settings;
  for (const name of ['apachePort', 'apacheSslPort', 'mysqlPort', 'tld', 'databaseServer']) settingsForm.elements[name].value = settings[name];
  for (const name of ['closeToTray', 'startMinimized', 'launchAtLogin', 'httpsAllSites']) settingsForm.elements[name].checked = settings[name];
  if (settingsForm.elements.vipKey) settingsForm.elements.vipKey.value = settings.vipKey || '';
  syncVipUi(Boolean(currentState.vipActive), currentState.vipMode || 'none');
  settingsForm.elements.phpRuntime.replaceChildren(...currentState.services.filter(service => service.kind === 'php').map(service => {
    const option = document.createElement('option');
    option.className = 'field__option';
    option.value = service.id;
    option.textContent = service.name;
    return option;
  }));
  settingsForm.elements.phpRuntime.value = settings.phpRuntime;
  const mysqlSelect = settingsForm.elements.mysqlVersion;
  if (mysqlSelect) {
    const versions = currentState.mysqlVersions?.length ? currentState.mysqlVersions : ['mysql84'];
    const all = versions.includes(settings.mysqlVersion) ? versions : [settings.mysqlVersion, ...versions];
    mysqlSelect.replaceChildren(...all.filter(Boolean).map(ver => {
      const option = document.createElement('option');
      option.className = 'field__option';
      option.value = ver;
      option.textContent = ver;
      return option;
    }));
    mysqlSelect.value = settings.mysqlVersion || 'mysql84';
  }
  document.querySelector('#autostart-list').replaceChildren(...currentState.services.filter(service => service.type === 'service').map(service => {
    const label = document.createElement('label');
    label.className = 'chip-check';
    const input = document.createElement('input');
    input.className = 'chip-check__input';
    input.type = 'checkbox';
    input.name = 'autostart';
    input.value = service.id;
    input.checked = settings.autostart.includes(service.id);
    const text = document.createElement('span');
    text.className = 'chip-check__text';
    text.textContent = service.name;
    label.append(input, text);
    return label;
  }));
}

async function loadLogs() {
  if (!logSelect.value) return;
  const id = logSelect.value;
  const result = await request(() => window.api.logs(id, 100));
  if (!result || logSelect.value !== id) return;
  const filter = (document.querySelector('#log-filter')?.value || '').trim().toLowerCase();
  const lines = filter ? result.filter(line => line.toLowerCase().includes(filter)) : result;
  const text = lines.join('\n') || (filter ? 'Không có dòng log nào khớp bộ lọc.' : 'Chưa có log cho thành phần này.');
  if (text !== logSignature) { logSignature = text; document.querySelector('#log-panel').textContent = text; }
}

async function install(url, id = selectedInstall) {
  if (pending || currentState?.busy) return;
  installDialog.close();
  const progress = document.querySelector('#install-progress');
  document.querySelector('#progress-label').textContent = 'Đang chuẩn bị cài đặt…';
  document.querySelector('#progress-bar').removeAttribute('value');
  progress.hidden = false;
  try {
    const data = await mutate(() => window.api.install(id, url));
    showNotice(data === null ? 'Đã hủy cài đặt.' : data ? data.warning || 'Đã cài thành phần.' : notice.textContent, data === undefined);
  } finally { progress.hidden = true; }
}

document.querySelectorAll('.navigation__item[data-view]').forEach(item => item.addEventListener('click', () => showView(item.dataset.view)));
document.querySelector('#topbar-alerts').addEventListener('click', () => showView('settings'));
document.querySelector('#open-localhost').addEventListener('click', () => request(() => window.api.openUrl('http://localhost:' + (currentState?.settings.apachePort || 80) + '/')));
document.querySelector('#run-health').addEventListener('click', () => mutate(() => window.api.health()));
document.querySelector('#reload-registry').addEventListener('click', async () => { const result = await mutate(() => window.api.reloadRegistry(), 'Đã nạp lại manifest.'); if (result) fillSettings(); });
document.querySelector('#export-profile').addEventListener('click', async () => { const result = await request(() => window.api.exportProfile()); if (result) showNotice('Đã xuất cấu hình: ' + result); });
document.querySelector('#import-profile').addEventListener('click', async () => {
  const preview = await request(() => window.api.previewProfile());
  if (!preview) return;
  document.querySelector('#profile-preview').replaceChildren(...[
    ...Object.entries(preview.settings).map(([key, value]) => ['Cài đặt · ' + key, key === 'autostart' ? 'Tắt sau khi nhập' : JSON.stringify(value)]),
    ...Object.entries(preview.sites).map(([key, value]) => ['Site · ' + key, JSON.stringify(value)]),
    ['Thành phần', preview.services.map(item => item.id).join(', ') || 'Không có'],
    ['Cần cài', preview.needsInstall.join(', ') || 'Không có'],
    ['Cần bổ sung manifest', preview.missingManifests.join(', ') || 'Không có']
  ].map(([name, value]) => {
    const row = document.createElement('tr'); row.className = 'data-table__row';
    const title = document.createElement('th'); title.className = 'data-table__cell'; title.scope = 'row'; title.textContent = name;
    const detail = document.createElement('td'); detail.className = 'data-table__cell'; detail.textContent = value;
    row.append(title, detail); return row;
  }));
  document.querySelector('#profile-approvals').replaceChildren(...preview.services.filter(item => item.requiresApproval).map(item => {
    const entry = document.createElement('div'); entry.className = 'profile-entry';
    const code = document.createElement('pre'); code.className = 'profile-manifest'; code.tabIndex = 0; code.textContent = JSON.stringify(item.manifest, null, 2);
    const label = document.createElement('label'); label.className = 'check-item';
    const input = document.createElement('input'); input.className = 'check-item__input'; input.type = 'checkbox'; input.name = 'approved'; input.value = item.id;
    const text = document.createElement('span'); text.className = 'check-item__label'; text.textContent = 'Tin cậy và nhập ' + item.id;
    label.append(input, text); entry.append(code, label); return entry;
  }));
  document.querySelector('#profile-dialog').showModal();
});
document.querySelector('#profile-cancel').addEventListener('click', () => document.querySelector('#profile-dialog').close());
document.querySelector('#profile-form').addEventListener('submit', async event => {
  event.preventDefault();
  const approved = new FormData(event.currentTarget).getAll('approved');
  document.querySelector('#profile-dialog').close();
  const result = await mutate(() => window.api.applyProfile(approved), 'Đã nhập cấu hình. Autostart đã tắt.');
  if (result) fillSettings();
});

function renderCommandPalette() {
  const listEl = document.querySelector('#command-list');
  if (!listEl) return;
  const items = [
    ...[['services', 'Chuyển đến Dịch vụ', 'Tab'], ['sites', 'Quản lý Sites & Virtual Host', 'Tab'], ['databases', 'Mở Cơ sở dữ liệu', 'Tab'], ['tools', 'Mở Công cụ', 'Tab'], ['logs', 'Xem Nhật ký', 'Tab'], ['settings', 'Mở Cài đặt', 'Tab']].map(([view, title, hint]) => ({ title, hint, action: () => showView(view) })),
    { title: '+ Tạo site mới', hint: 'Site', action: () => { showView('sites'); document.querySelector('#site-create-dialog')?.showModal(); } },
    { title: 'Chẩn đoán lỗi bằng Trợ lý AI', hint: 'AI', action: () => { showView('assistant'); sendAiPrompt('Chẩn đoán lỗi'); } },
    { title: 'Chạy tất cả dịch vụ', hint: 'Hành động', action: () => mutate(() => window.api.startAll(), 'Đã chạy các dịch vụ.') },
    { title: 'Dừng tất cả dịch vụ', hint: 'Hành động', action: () => mutate(() => window.api.stopAll(), 'Đã dừng các dịch vụ.') },
    { title: 'Đồng bộ hosts Windows', hint: 'Hành động', action: () => mutate(() => window.api.syncHosts(), 'Đã đồng bộ hosts.') },
    { title: 'Kiểm tra sức khỏe môi trường', hint: 'Hành động', action: () => mutate(() => window.api.health()) },
    ...(currentState?.sites || []).map(site => ({ title: 'Mở ' + site.host, hint: site.php, action: () => request(() => window.api.openUrl((site.https ? 'https://' : 'http://') + site.host + ':' + (site.https ? currentState.settings.apacheSslPort : currentState.settings.apachePort))) })),
    ...(currentState?.sites || []).map(site => ({ title: 'Terminal · ' + site.name, hint: site.php, action: () => request(() => window.api.openTerminal(site.name), 'Đã mở terminal cho ' + site.name) }))
  ];
  listEl.replaceChildren(...items.map(item => {
    const btn = document.createElement('button');
    btn.className = 'command-item';
    btn.type = 'button';
    const title = document.createElement('span');
    title.className = 'command-item__title';
    title.textContent = item.title;
    const hint = document.createElement('span');
    hint.className = 'command-item__hint';
    hint.textContent = item.hint;
    btn.append(title, hint);
    btn.addEventListener('click', () => { commandDialog.close(); item.action(); });
    return btn;
  }));
}

if (commandDialog) {
  const openCmd = () => { renderCommandPalette(); if (commandInput) commandInput.value = ''; commandDialog.showModal(); commandInput?.focus(); };
  document.querySelector('#open-command').addEventListener('click', openCmd);
  commandDialog.addEventListener('click', event => { if (event.target === commandDialog) commandDialog.close(); });
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (commandDialog.open) commandDialog.close();
      else openCmd();
    }
  });
  if (commandInput) {
    commandInput.addEventListener('input', () => {
      const query = commandInput.value.trim().toLowerCase();
      document.querySelectorAll('.command-item').forEach(item => { item.hidden = Boolean(query && !item.textContent.toLowerCase().includes(query)); });
    });
  }
}

const siteCreateDialog = document.querySelector('#site-create-dialog');
if (siteCreateDialog) {
  let selectedZipPath = '';
  const modeSelect = document.querySelector('#site-create-mode');
  const existingRow = document.querySelector('#site-existing-row');
  const existingInput = document.querySelector('#site-create-existing-path');
  const parentRow = document.querySelector('#site-parent-row');
  const parentInput = document.querySelector('#site-create-parent-path');
  const nameInput = document.querySelector('#site-create-name');
  const cloneRow = document.querySelector('#site-clone-row');
  const sourceSelect = document.querySelector('#site-create-source');
  const zipRow = document.querySelector('#site-zip-row');
  const zipLabel = document.querySelector('#site-zip-label');

  function syncCreateMode() {
    const mode = modeSelect.value;
    existingRow.hidden = mode !== 'existing';
    parentRow.hidden = mode === 'existing';
    cloneRow.hidden = mode !== 'clone';
    zipRow.hidden = mode !== 'zip';
  }

  modeSelect.addEventListener('change', syncCreateMode);
  document.querySelector('#site-pick-existing')?.addEventListener('click', async () => {
    const picked = await request(() => window.api.pickFolder());
    if (!picked) return;
    existingInput.value = picked.relative || picked.path;
    if (!nameInput.value.trim() && picked.suggestedName) nameInput.value = picked.suggestedName;
  });
  document.querySelector('#site-pick-parent')?.addEventListener('click', async () => {
    const picked = await request(() => window.api.pickFolder());
    if (!picked) return;
    parentInput.value = picked.relative || picked.path;
  });
  document.querySelector('#site-pick-zip').addEventListener('click', async () => {
    const file = await request(() => window.api.pickZip());
    if (!file) return;
    selectedZipPath = file;
    zipLabel.textContent = file.split(/[\\/]/).pop();
  });

  document.querySelector('#open-create-site')?.addEventListener('click', () => {
    selectedZipPath = '';
    zipLabel.textContent = 'Chưa chọn tệp nào';
    if (existingInput) existingInput.value = '';
    if (parentInput) parentInput.value = '';
    sourceSelect.replaceChildren(...(currentState?.sites || []).map(site => {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = site.name;
      opt.textContent = site.name + ' (' + site.type + ')';
      return opt;
    }));
    if (!sourceSelect.options.length) {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = '';
      opt.textContent = 'Chưa có dự án nào trong www';
      sourceSelect.append(opt);
    }
    syncCreateMode();
    siteCreateDialog.showModal();
    nameInput?.focus();
  });
  document.querySelector('#site-create-cancel')?.addEventListener('click', () => siteCreateDialog.close());
  document.querySelector('#site-create-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') || '').trim().toLowerCase();
    const mode = modeSelect.value;
    const existingPath = String(form.get('existingPath') || '').trim();
    const parentPath = String(form.get('parentPath') || '').trim();
    if (mode === 'existing' && !existingPath) { showNotice('Hãy chọn hoặc nhập đường dẫn thư mục dự án trước.', true); return; }
    if (mode === 'zip' && !selectedZipPath) { showNotice('Hãy chọn file .zip trước.', true); return; }
    if (mode === 'clone' && !sourceSelect.value) { showNotice('Không có dự án mẫu để nhân bản.', true); return; }
    const payload = mode === 'existing'
      ? { name, existingPath }
      : mode === 'zip'
        ? { name, zipPath: selectedZipPath, ...(parentPath ? { parentPath } : {}) }
        : mode === 'clone'
          ? { name, sourceSite: sourceSelect.value, ...(parentPath ? { parentPath } : {}) }
          : { name, template: mode, ...(parentPath ? { parentPath } : {}) };
    const autoSync = form.get('autoSync') === 'on';
    siteCreateDialog.close();
    const created = await mutate(() => window.api.createSite(payload), 'Đã tạo dự án ' + name + '.');
    if (created) {
      event.currentTarget.reset();
      if (autoSync) {
        await mutate(() => window.api.syncHosts(), 'Đã đồng bộ hosts.');
      }
    }
  });
}

const scaffoldDialog = document.querySelector('#scaffold-dialog');
if (scaffoldDialog) {
  let scaffoldData = null;
  let envTemplate = '';
  let customDbName = false;
  let customSitePath = false;
  let pickedZipFile = '';

  const parentMode = document.querySelector('#scaffold-parent-mode');
  const parentSelect = document.querySelector('#scaffold-parent-select');
  const parentNew = document.querySelector('#scaffold-parent-new');
  const projectInput = document.querySelector('#scaffold-project-name');
  const pathPreview = document.querySelector('#scaffold-path-preview');
  const parentStatus = document.querySelector('#scaffold-parent-status');
  const accessModeSelect = document.querySelector('#scaffold-access-mode');
  const dbNameInput = document.querySelector('#scaffold-db-name');
  const dbCustomBtn = document.querySelector('#scaffold-db-custom-toggle');
  const dbModeSelect = document.querySelector('#scaffold-db-mode');
  const sqlSampleRow = document.querySelector('#scaffold-sql-sample-row');
  const sqlSelect = document.querySelector('#scaffold-sql-select');
  const sqlRow = document.querySelector('#scaffold-sql-row');
  const sqlPathInput = document.querySelector('#scaffold-sql-path');
  const sourceTypeSelect = document.querySelector('#scaffold-source-type');
  const sourceFolderSelect = document.querySelector('#scaffold-source-folder');
  const sourceZipSelect = document.querySelector('#scaffold-source-zip');
  const zipPickRow = document.querySelector('#scaffold-zip-pick-row');
  const zipPickedLabel = document.querySelector('#scaffold-zip-picked-label');
  const speedModeSelect = document.querySelector('#scaffold-speed-mode');
  const sitePathInput = document.querySelector('#scaffold-site-path');
  const randomKeyInput = document.querySelector('#scaffold-random-key');
  const dbHostInput = document.querySelector('#scaffold-db-host');
  const dbPortInput = document.querySelector('#scaffold-db-port');
  const envPreview = document.querySelector('#scaffold-env-preview');
  const domainPreview = document.querySelector('#scaffold-domain-preview');
  const dbPreview = document.querySelector('#scaffold-db-preview');

  function normProject(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function normSite(value) {
    return normProject(value).replace(/_/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
  }

  function activeParent() {
    if (parentMode.value === 'root') return '';
    if (parentMode.value === 'new') return parentNew.value.trim().replace(/[\\/]+/g, '').replace(/\s+/g, '_');
    return parentSelect.value || '';
  }

  function computeAccess() {
    const parent = activeParent();
    const project = normProject(projectInput.value);
    const siteName = normSite(project);
    const tld = scaffoldData?.tld || 'test';
    const mode = accessModeSelect.value || 'vhost';
    const apachePort = Number(scaffoldData?.apachePort || 80);
    const apacheSslPort = Number(scaffoldData?.apacheSslPort || 443);
    const useHttps = scaffoldData?.httpsAllSites !== false;
    if (mode === 'path') {
      const sitePath = project ? (parent ? '/' + parent + '/' + project + '/' : '/' + project + '/') : '/';
      const portSuffix = apachePort !== 80 ? ':' + apachePort : '';
      return {
        mode,
        sitePath,
        appUrl: 'http://localhost' + portSuffix + '${SITE_PATH}',
        previewUrl: 'http://localhost' + portSuffix + sitePath
      };
    }
    const scheme = useHttps ? 'https' : 'http';
    const port = useHttps ? apacheSslPort : apachePort;
    const defaultPort = useHttps ? 443 : 80;
    const portSuffix = port !== defaultPort ? ':' + port : '';
    const host = siteName ? siteName + '.' + tld : 'localhost';
    return {
      mode,
      sitePath: '/',
      appUrl: scheme + '://' + host + portSuffix + '${SITE_PATH}',
      previewUrl: siteName ? scheme + '://' + host + portSuffix + '/' : '—'
    };
  }

  function buildEnvText() {
    const access = computeAccess();
    const sitePath = sitePathInput.value.trim() || access.sitePath;
    const appUrl = access.appUrl;
    const dbHost = dbHostInput.value.trim() || '127.0.0.1';
    const dbPort = dbPortInput.value.trim() || '3306';
    const dbName = dbNameInput.value.trim();
    const key = randomKeyInput.value.trim();
    const lines = (envTemplate || 'RANDOMKEY=\nSITE_PATH=/\nAPP_URL="https://localhost${SITE_PATH}"\nDB_HOST=127.0.0.1\nDB_PORT=3306\nDB_DATABASE=""\n').replace(/\r\n/g, '\n').split('\n');
    const setLine = (k, v, q = false) => {
      const formatted = q ? k + '="' + v + '"' : k + '=' + v;
      const idx = lines.findIndex(line => line.startsWith(k + '='));
      if (idx >= 0) lines[idx] = formatted;
      else lines.push(formatted);
    };
    setLine('RANDOMKEY', key);
    setLine('SITE_PATH', sitePath);
    setLine('APP_URL', appUrl, true);
    setLine('DB_HOST', dbHost);
    setLine('DB_PORT', dbPort);
    setLine('DB_DATABASE', dbName, true);
    return lines.join('\n');
  }

  function syncScaffoldPreview() {
    const parent = activeParent();
    const project = normProject(projectInput.value);
    const siteName = normSite(project);
    const tld = scaffoldData?.tld || 'test';
    const baseWww = scaffoldData?.www || 'www';
    const sep = baseWww.includes('\\') ? '\\' : '/';
    const fullPath = [baseWww, parent, project].filter(Boolean).join(sep);
    pathPreview.textContent = fullPath || baseWww;

    if (parentMode.value === 'root') {
      parentStatus.textContent = 'Thư mục gốc www/';
    } else if (parent && (scaffoldData?.parents || []).includes(parent)) {
      parentStatus.textContent = 'Thư mục cha đã có sẵn';
    } else if (parent) {
      parentStatus.textContent = 'Sẽ tự động tạo thư mục cha';
    } else {
      parentStatus.textContent = 'Chưa nhập thư mục cha';
    }

    const access = computeAccess();
    if (!customDbName) {
      dbNameInput.value = project ? (parent ? parent + '_' + project : project).slice(0, 64) : '';
    }
    if (!customSitePath) {
      sitePathInput.value = access.sitePath;
    }

    domainPreview.textContent = access.previewUrl;
    dbPreview.textContent = dbModeSelect.value === 'none' ? 'Không tạo DB' : (dbNameInput.value.trim() || '—');

    const text = buildEnvText();
    const highlightKeys = new Set(['RANDOMKEY', 'SITE_PATH', 'APP_URL', 'DB_DATABASE']);
    envPreview.replaceChildren(...text.split('\n').map(line => {
      const span = document.createElement('span');
      const key = line.split('=')[0];
      span.className = 'scaffold-env__line' + (highlightKeys.has(key) ? ' scaffold-env__line--highlight' : '');
      span.textContent = line || ' ';
      return span;
    }));
  }

  function syncScaffoldModes() {
    const pMode = parentMode.value;
    parentSelect.hidden = pMode !== 'existing';
    parentNew.hidden = pMode !== 'new';
    sqlSampleRow.hidden = dbModeSelect.value !== 'sample';
    sqlRow.hidden = dbModeSelect.value !== 'sample';
    const isFolder = sourceTypeSelect.value === 'folder';
    sourceFolderSelect.hidden = !isFolder;
    speedModeSelect.hidden = !isFolder;
    sourceZipSelect.hidden = isFolder;
    zipPickRow.hidden = isFolder;
    syncScaffoldPreview();
  }

  async function refreshEnvTemplate() {
    if (sourceTypeSelect.value === 'folder' && sourceFolderSelect.value) {
      const tpl = await request(() => window.api.scaffoldEnvTemplate(sourceFolderSelect.value));
      if (typeof tpl === 'string') envTemplate = tpl;
    } else {
      const tpl = await request(() => window.api.scaffoldEnvTemplate(''));
      if (typeof tpl === 'string') envTemplate = tpl;
    }
    syncScaffoldPreview();
  }

  parentMode.addEventListener('change', syncScaffoldModes);
  parentSelect.addEventListener('change', syncScaffoldPreview);
  parentNew.addEventListener('input', syncScaffoldPreview);
  accessModeSelect.addEventListener('change', () => { customSitePath = false; syncScaffoldPreview(); });
  projectInput.addEventListener('input', syncScaffoldPreview);
  projectInput.addEventListener('blur', () => {
    const normalized = normProject(projectInput.value);
    if (normalized) projectInput.value = normalized;
    syncScaffoldPreview();
  });
  dbModeSelect.addEventListener('change', syncScaffoldModes);
  dbNameInput.addEventListener('input', syncScaffoldPreview);
  dbHostInput.addEventListener('input', syncScaffoldPreview);
  dbPortInput.addEventListener('input', syncScaffoldPreview);
  sitePathInput.addEventListener('input', () => { customSitePath = true; syncScaffoldPreview(); });
  randomKeyInput.addEventListener('input', syncScaffoldPreview);
  sourceTypeSelect.addEventListener('change', () => { syncScaffoldModes(); refreshEnvTemplate(); });
  sourceFolderSelect.addEventListener('change', refreshEnvTemplate);

  dbCustomBtn.addEventListener('click', () => {
    customDbName = !customDbName;
    dbNameInput.readOnly = !customDbName;
    dbCustomBtn.textContent = customDbName ? 'Tự động đặt tên' : 'Tùy chỉnh tên DB';
    if (!customDbName) syncScaffoldPreview();
    else dbNameInput.focus();
  });

  document.querySelector('#scaffold-regen-key').addEventListener('click', () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    randomKeyInput.value = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    syncScaffoldPreview();
  });

  sqlSelect.addEventListener('change', () => {
    if (sqlSelect.value) sqlPathInput.value = sqlSelect.value;
  });

  document.querySelector('#scaffold-open-sql-dir').addEventListener('click', () => {
    request(() => window.api.openPath('sqlSamples'));
  });

  document.querySelector('#scaffold-pick-sql').addEventListener('click', async () => {
    const file = await request(() => window.api.pickSql());
    if (file) {
      sqlPathInput.value = file;
      sqlSelect.value = '';
    }
  });

  document.querySelector('#scaffold-pick-zip').addEventListener('click', async () => {
    const file = await request(() => window.api.pickZip());
    if (!file) return;
    pickedZipFile = file;
    zipPickedLabel.textContent = file.split(/[\\/]/).pop();
  });

  document.querySelector('#scaffold-copy-env').addEventListener('click', () => {
    navigator.clipboard?.writeText(buildEnvText()).then(() => showToast('Đã sao chép nội dung .env')).catch(() => {});
  });

  document.querySelector('#open-scaffold-site')?.addEventListener('click', async () => {
    const info = await request(() => window.api.scaffoldInfo());
    if (!info) return;
    scaffoldData = info;
    customDbName = false;
    customSitePath = false;
    pickedZipFile = '';
    dbNameInput.readOnly = true;
    dbCustomBtn.textContent = 'Tùy chỉnh tên DB';
    zipPickedLabel.textContent = 'Mặc định từ danh sách';
    randomKeyInput.value = info.randomKey || '';
    dbPortInput.value = info.mysqlPort || 3306;
    accessModeSelect.value = 'vhost';

    const sqlSamples = info.sources?.sqlSamples || [];
    const sqlOptions = sqlSamples.map(s => {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = s.path;
      opt.textContent = s.label;
      return opt;
    });
    const customSqlOpt = document.createElement('option');
    customSqlOpt.className = 'field__option';
    customSqlOpt.value = '';
    customSqlOpt.textContent = sqlSamples.length ? '— Chọn file .sql khác bên dưới —' : 'Chưa có file .sql trong data/sql_samples';
    sqlSelect.replaceChildren(...sqlOptions, customSqlOpt);
    if (sqlSamples.length) {
      sqlSelect.value = sqlSamples[0].path;
      sqlPathInput.value = sqlSamples[0].path;
    } else {
      sqlSelect.value = '';
      sqlPathInput.value = '';
    }

    const parents = info.parents || [];
    parentSelect.replaceChildren(...parents.map(p => {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = p;
      opt.textContent = p + (p === info.currentMonth ? ' (tháng hiện tại)' : '');
      return opt;
    }));
    parentNew.value = info.currentMonth || '';
    if (parents.includes(info.currentMonth)) {
      parentMode.value = 'existing';
      parentSelect.value = info.currentMonth;
    } else {
      parentMode.value = 'new';
    }

    const folders = info.sources?.folders || [];
    sourceFolderSelect.replaceChildren(...folders.map(f => {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = f.path;
      opt.textContent = f.label + (f.hasVendor || f.hasNodeModules ? '' : ' (không có vendor/node_modules)');
      return opt;
    }));
    if (!folders.length) {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = '';
      opt.textContent = 'Chưa có thư mục mẫu trong www';
      sourceFolderSelect.append(opt);
    }

    const zips = info.sources?.zips || [];
    sourceZipSelect.replaceChildren(...zips.map(z => {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = z.path;
      opt.textContent = z.name;
      return opt;
    }));
    if (!zips.length) {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = '';
      opt.textContent = 'Chưa có file .zip trong toolv2';
      sourceZipSelect.append(opt);
    }

    sourceTypeSelect.value = folders.length ? 'folder' : 'zip';
    syncScaffoldModes();
    await refreshEnvTemplate();
    scaffoldDialog.showModal();
    projectInput.focus();
  });

  document.querySelector('#scaffold-cancel')?.addEventListener('click', () => scaffoldDialog.close());
  document.querySelector('#scaffold-close-btn')?.addEventListener('click', () => scaffoldDialog.close());

  document.querySelector('#scaffold-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const projectName = normProject(projectInput.value);
    if (!projectName) { showNotice('Hãy nhập tên dự án hợp lệ.', true); return; }
    const sourceType = sourceTypeSelect.value;
    const sourcePath = sourceType === 'folder' ? sourceFolderSelect.value : (pickedZipFile || sourceZipSelect.value);
    if (!sourcePath) { showNotice('Hãy chọn nguồn mã nguồn hoặc file .zip trước.', true); return; }
    const parent = activeParent();
    const dbMode = dbModeSelect.value;
    let dbName = dbNameInput.value.trim();
    if (dbMode !== 'none' && !dbName) { showNotice('Hãy nhập tên database.', true); return; }
    let overwriteDb = false;
    const overwriteFolder = document.querySelector('#scaffold-overwrite').checked;
    if (dbMode !== 'none' && !overwriteFolder) {
      const choice = await resolveDuplicateDatabase(dbName, { allowSqlRestore: false });
      if (choice.action === 'cancel') return;
      if (choice.action === 'other') {
        dbName = choice.dbName;
        dbNameInput.value = dbName;
      } else if (choice.action === 'replace') {
        overwriteDb = true;
      }
    }
    const autoSync = document.querySelector('#scaffold-autosync').checked;
    const access = computeAccess();
    const payload = {
      parent,
      projectName,
      sourceType,
      sourcePath,
      speedMode: speedModeSelect.value,
      overwrite: overwriteFolder,
      overwriteDb,
      dbMode,
      dbName,
      sqlFile: sqlPathInput.value.trim(),
      envVars: {
        randomKey: randomKeyInput.value.trim(),
        sitePath: sitePathInput.value.trim() || access.sitePath,
        appUrl: access.appUrl,
        dbHost: dbHostInput.value.trim() || '127.0.0.1',
        dbPort: Number(dbPortInput.value) || 3306,
        dbDatabase: dbName
      }
    };
    scaffoldDialog.close();
    const res = await mutate(() => window.api.scaffoldCreate(payload), 'Đã tạo nhanh dự án ' + projectName + '.');
    if (res) {
      if (autoSync) {
        await mutate(() => window.api.syncHosts(), 'Đã đồng bộ hosts.');
      }
      if (dbMode !== 'none' && dbName) {
        const dbInput = document.querySelector('#database-name');
        if (dbInput) dbInput.value = dbName;
        await loadDatabases();
        if (dbMode === 'empty') {
          showToast('DB "' + dbName + '" đã sẵn sàng trong tab Cơ sở dữ liệu để nạp SQL.');
        }
      }
    }
  });
}

document.querySelectorAll('[data-open-config]').forEach(btn => {
  btn.addEventListener('click', () => request(() => window.api.openConfig(btn.dataset.openConfig), 'Đã mở ' + btn.dataset.openConfig));
});

document.querySelector('#log-filter')?.addEventListener('input', () => { logSignature = ''; loadLogs(); });
document.querySelector('#clear-logs')?.addEventListener('click', async () => { if (!logSelect.value) return; await request(() => window.api.clearLogs(logSelect.value), 'Đã xóa log.'); logSignature = ''; loadLogs(); });

document.querySelector('#start-all').addEventListener('click', () => mutate(() => window.api.startAll(), 'Đã chạy các dịch vụ.'));
document.querySelector('#stop-all').addEventListener('click', () => mutate(() => window.api.stopAll(), 'Đã dừng các dịch vụ.'));
document.querySelector('#sync-hosts').addEventListener('click', () => mutate(() => window.api.syncHosts(), 'Đã đồng bộ hosts.'));
document.querySelector('#trust-ca').addEventListener('click', () => mutate(() => window.api.trustCA(), 'Đã nhập CA vào kho tin cậy Windows.'));
document.querySelector('#restart-apache').addEventListener('click', () => mutate(() => window.api.restart('apache'), 'Đã khởi động lại Apache.'));
document.querySelector('#open-www').addEventListener('click', () => request(() => window.api.openPath('www')));
document.querySelector('#refresh-logs').addEventListener('click', loadLogs);
logSelect.addEventListener('change', loadLogs);
document.querySelector('#open-logs').addEventListener('click', () => request(() => window.api.openPath('logs')));
document.querySelector('#open-mailpit').addEventListener('click', () => request(() => window.api.openUrl('http://127.0.0.1:8025/')));
document.querySelector('#open-phpmyadmin').addEventListener('click', () => request(() => window.api.openUrl('http://localhost:' + currentState.settings.apachePort + '/phpmyadmin/')));
document.querySelector('#open-terminal').addEventListener('click', () => { const site = document.querySelector('#terminal-site').value; if (site) request(() => window.api.openTerminal(site), 'Đã mở terminal cho ' + site); });
document.querySelector('#database-refresh').addEventListener('click', loadDatabases);
document.querySelector('#database-open-backups').addEventListener('click', () => request(() => window.api.openPath('backups')));
function suggestUniqueDbName(base, existingList) {
  const lowerSet = new Set(existingList.map(item => item.toLowerCase()));
  let idx = 2;
  let candidate = `${base}_${idx}`;
  while (lowerSet.has(candidate.toLowerCase())) {
    idx += 1;
    candidate = `${base}_${idx}`;
  }
  return candidate;
}

async function resolveDuplicateDatabase(dbName, { allowSqlRestore = true } = {}) {
  let existing = [];
  try {
    existing = await window.api.databases() || [];
  } catch {
    return { action: 'proceed', dbName, overwriteDb: false };
  }
  const matched = existing.find(item => item.toLowerCase() === dbName.toLowerCase());
  if (!matched) {
    return { action: 'proceed', dbName, overwriteDb: false };
  }

  const dialog = document.querySelector('#db-duplicate-dialog');
  const desc = document.querySelector('#db-dup-desc');
  const newNameInput = document.querySelector('#db-dup-new-name');
  const replaceSqlBtn = document.querySelector('#db-dup-replace-sql');
  const replaceBtn = document.querySelector('#db-dup-replace');
  const cancelBtn = document.querySelector('#db-dup-cancel');
  const closeBtn = document.querySelector('#db-dup-close');
  const form = document.querySelector('#db-dup-form');

  desc.textContent = `Đã có database "${matched}" trong hệ thống. Bạn muốn tạo database khác hay thay dữ liệu trên database này?`;
  newNameInput.value = suggestUniqueDbName(matched, existing);
  replaceSqlBtn.hidden = !allowSqlRestore;

  return new Promise(resolve => {
    const cleanup = () => {
      form.removeEventListener('submit', onSubmitOther);
      replaceBtn.removeEventListener('click', onReplace);
      replaceSqlBtn.removeEventListener('click', onReplaceSql);
      cancelBtn.removeEventListener('click', onCancel);
      closeBtn.removeEventListener('click', onCancel);
      dialog.removeEventListener('cancel', onDialogCancel);
    };
    const finish = result => {
      cleanup();
      if (dialog.open) dialog.close();
      resolve(result);
    };
    const onSubmitOther = event => {
      event.preventDefault();
      const nextName = newNameInput.value.trim();
      if (!nextName) { newNameInput.focus(); return; }
      if (existing.some(item => item.toLowerCase() === nextName.toLowerCase())) {
        showNotice(`Database "${nextName}" cũng đã tồn tại, hãy chọn tên khác.`, true);
        newNameInput.focus();
        return;
      }
      finish({ action: 'other', dbName: nextName, overwriteDb: false });
    };
    const onReplace = () => finish({ action: 'replace', dbName: matched, overwriteDb: true });
    const onReplaceSql = () => finish({ action: 'replace_sql', dbName: matched, overwriteDb: true });
    const onCancel = () => finish({ action: 'cancel' });
    const onDialogCancel = event => {
      event.preventDefault();
      finish({ action: 'cancel' });
    };

    form.addEventListener('submit', onSubmitOther);
    replaceBtn.addEventListener('click', onReplace);
    replaceSqlBtn.addEventListener('click', onReplaceSql);
    cancelBtn.addEventListener('click', onCancel);
    closeBtn.addEventListener('click', onCancel);
    dialog.addEventListener('cancel', onDialogCancel);
    dialog.showModal();
  });
}

document.querySelector('#database-create').addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.querySelector('#database-name');
  const rawName = input.value.trim();
  if (!rawName) return;

  const choice = await resolveDuplicateDatabase(rawName, { allowSqlRestore: true });
  if (choice.action === 'cancel') return;

  if (choice.action === 'replace') {
    const res = await mutate(() => window.api.recreateDatabase(choice.dbName), `Đã tạo lại (thay trắng) database "${choice.dbName}".`);
    if (res !== undefined) { input.value = ''; loadDatabases(); }
    return;
  }

  if (choice.action === 'replace_sql') {
    const recreated = await mutate(() => window.api.recreateDatabase(choice.dbName), `Đã làm sạch database "${choice.dbName}".`);
    if (recreated !== undefined) {
      await mutate(() => window.api.restoreDatabase(choice.dbName), `Đã nạp lại dữ liệu SQL cho "${choice.dbName}".`);
      input.value = '';
      loadDatabases();
    }
    return;
  }

  const targetName = choice.dbName || rawName;
  const result = await mutate(() => window.api.createDatabase(targetName), `Đã tạo database "${targetName}".`);
  if (result !== undefined) { input.value = ''; loadDatabases(); }
});
document.querySelector('#open-root').addEventListener('click', () => request(() => window.api.openPath('root')));
document.querySelector('#quit-app').addEventListener('click', () => request(() => window.api.quit()));
document.querySelector('#install-cancel').addEventListener('click', () => installDialog.close());
document.querySelector('#install-local').addEventListener('click', () => install(null));
document.querySelector('#install-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = document.querySelector('#download-url');
  if (!input.value.trim()) { input.focus(); return; }
  install(input.value.trim());
});
document.querySelector('#check-update-btn')?.addEventListener('click', async () => {
  const btn = document.querySelector('#check-update-btn');
  btn.disabled = true;
  try {
    const res = await invokeData(() => window.api.checkUpdate());
    if (res?.hasUpdate) {
      showNotice(`Đã có bản mới v${res.latestVersion} (hiện tại v${res.currentVersion}). Đang mở trang tải…`);
      await request(() => window.api.openUrl(res.downloadUrl));
    } else if (res) {
      showNotice(`Bạn đang dùng phiên bản mới nhất (v${res.currentVersion}).`);
    }
  } catch (error) {
    showNotice('Không kiểm tra được cập nhật: ' + error.message, true);
  } finally {
    btn.disabled = false;
  }
});

settingsForm.addEventListener('submit', async event => {
  event.preventDefault();
  const form = new FormData(settingsForm);
  const data = await mutate(() => window.api.setSettings({
    apachePort: Number(form.get('apachePort')), apacheSslPort: Number(form.get('apacheSslPort')), mysqlPort: Number(form.get('mysqlPort')), databaseServer: form.get('databaseServer'), mysqlVersion: form.get('mysqlVersion') || 'mysql84',
    tld: form.get('tld'), phpRuntime: form.get('phpRuntime'),
    autostart: form.getAll('autostart'),
    closeToTray: form.get('closeToTray') === 'on', startMinimized: form.get('startMinimized') === 'on', launchAtLogin: form.get('launchAtLogin') === 'on', httpsAllSites: form.get('httpsAllSites') === 'on',
    vipKey: String(form.get('vipKey') || '').trim()
  }), 'Đã lưu cài đặt.');
  if (data) fillSettings();
});
window.api.onStatus(render);
window.api.onNotice(message => showNotice(message, true));
window.api.onProgress(progress => {
  const bar = document.querySelector('#progress-bar');
  document.querySelector('#progress-label').textContent = progress.id + ' · ' + ({ download: 'Đang tải', extract: 'Đang giải nén', done: 'Đã cài' }[progress.stage] || progress.stage);
  if (progress.total) bar.value = progress.received / progress.total * 100;
  else bar.removeAttribute('value');
});
window.api.onDatabaseProgress(progress => {
  const panel = document.querySelector('#database-progress');
  const bar = document.querySelector('#database-progress-bar');
  panel.hidden = false;
  document.querySelector('#database-progress-label').textContent = progress.operation === 'restore' ? 'Đang restore' : 'Đang backup';
  if (progress.total) bar.value = progress.bytes / progress.total * 100;
  else bar.removeAttribute('value');
});
request(() => window.api.state()).then(data => { if (data) { render(data); fillSettings(); } });

const ML_TARGET_SUGGESTIONS = ['en', 'cn', 'ja', 'ko', 'th', 'ru', 'fr', 'de', 'lo', 'cam', 'es'];
const mlState = {
  initialized: false,
  databases: [],
  suggested: '',
  scanSource: '',
  tables: [],
  selectedTables: new Set(),
  sourceCustomMode: false
};

function mlConnConfig() {
  return {
    host: document.querySelector('#ml-host').value.trim() || '127.0.0.1',
    port: Number(document.querySelector('#ml-port').value) || 3306,
    user: document.querySelector('#ml-user').value.trim() || 'root',
    password: document.querySelector('#ml-password').value
  };
}

function mlSourceLang() {
  const raw = mlState.sourceCustomMode
    ? document.querySelector('#ml-source-input').value
    : document.querySelector('#ml-source-select').value;
  return (raw || 'vi').trim().toLowerCase();
}

function mlTargetLang() {
  return document.querySelector('#ml-target-input').value.trim().toLowerCase();
}

function setMlNotice(message = '', isError = false) {
  const box = document.querySelector('#ml-notice');
  if (!message) {
    box.hidden = true;
    box.textContent = '';
    box.className = 'notice';
    return;
  }
  box.hidden = false;
  box.textContent = message;
  box.className = isError ? 'notice notice--error' : 'notice';
}

function renderMlDbMenu(filterText = '') {
  const menu = document.querySelector('#ml-db-menu');
  const query = filterText.trim().toLowerCase();
  const list = query
    ? mlState.databases.filter(db => db.toLowerCase().includes(query))
    : mlState.databases;

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'db-combobox__empty';
    empty.textContent = mlState.databases.length
      ? 'Không khớp CSDL nào. Có thể giữ tên đang gõ để quét.'
      : 'Chưa có danh sách CSDL (có thể nhập tên thủ công).';
    menu.replaceChildren(empty);
    return;
  }

  const currentDb = document.querySelector('#ml-db-input').value.trim();
  const items = list.map(db => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'db-combobox__option' + (db === currentDb ? ' db-combobox__option--active' : '');
    const label = document.createElement('span');
    label.className = 'db-combobox__label';
    label.textContent = db;
    btn.append(label);
    if (db === mlState.suggested || db.toLowerCase().includes('nasani') || db.toLowerCase().includes('core')) {
      const badge = document.createElement('span');
      badge.className = 'db-combobox__badge';
      badge.textContent = db === mlState.suggested ? 'Gợi ý' : 'Khớp';
      btn.append(badge);
    }
    btn.addEventListener('click', () => {
      document.querySelector('#ml-db-input').value = db;
      menu.hidden = true;
      scanMultilang();
    });
    return btn;
  });
  menu.replaceChildren(...items);
}

function renderMlTargetChips() {
  const wrap = document.querySelector('#ml-target-chips');
  const current = mlTargetLang();
  const chips = ML_TARGET_SUGGESTIONS.map(code => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-chip' + (current === code ? ' lang-chip--active' : '');
    btn.textContent = code;
    btn.addEventListener('click', () => {
      document.querySelector('#ml-target-input').value = code;
      renderMlTargetChips();
      renderMlPreview();
      updateMlExecuteButton();
    });
    return btn;
  });
  wrap.replaceChildren(...chips);
}

function renderMlPreview() {
  const wrap = document.querySelector('#ml-preview-chips');
  const src = mlSourceLang() || 'vi';
  const tgt = mlTargetLang() || '?';
  const dupTables = mlState.tables.filter(t => t.mode === 'column_duplicate');
  const cloneTables = mlState.tables.filter(t => t.mode === 'row_clone');
  let pairs = [];
  if (dupTables.length || cloneTables.length) {
    const seen = new Set();
    for (const t of dupTables) {
      for (const col of t.columns) {
        const key = `${col.prefix}${col.separator}`;
        if (!seen.has(key)) {
          seen.add(key);
          pairs.push({
            srcCol: col.name,
            tgtCol: `${col.prefix}${col.separator}${tgt}`
          });
        }
        if (pairs.length >= 6) break;
      }
      if (pairs.length >= 6) break;
    }
    for (const t of cloneTables) {
      if (pairs.length >= 6) break;
      const colName = t.columns?.[0]?.name || 'lang';
      const key = `row:${colName}`;
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push({
          srcCol: `${colName}=${src}`,
          tgtCol: `${colName}=${tgt} (dòng)`
        });
      }
    }
  } else {
    pairs = ['name', 'desc', 'content', 'slug'].map(p => ({
      srcCol: `${p}${src}`,
      tgtCol: `${p}${tgt}`
    }));
  }

  const nodes = pairs.map(pair => {
    const item = document.createElement('span');
    item.className = 'preview-chip';
    const srcEl = document.createElement('span');
    srcEl.className = 'preview-chip__src';
    srcEl.textContent = pair.srcCol;
    const arrowEl = document.createElement('span');
    arrowEl.className = 'preview-chip__arrow';
    arrowEl.textContent = '➔';
    const tgtEl = document.createElement('span');
    tgtEl.className = 'preview-chip__tgt';
    tgtEl.textContent = pair.tgtCol;
    item.append(srcEl, arrowEl, tgtEl);
    return item;
  });
  wrap.replaceChildren(...nodes);
}

function updateMlExecuteButton() {
  const btn = document.querySelector('#ml-execute');
  const db = document.querySelector('#ml-db-input').value.trim();
  const src = mlSourceLang();
  const tgt = mlTargetLang();
  const validPair = /^[a-z0-9_]{1,20}$/.test(src) && /^[a-z0-9_]{1,20}$/.test(tgt) && src !== tgt;
  const hasSelection = mlState.selectedTables.size > 0;
  const canRun = Boolean(db && validPair && hasSelection && mlState.scanSource === 'database');
  btn.disabled = !canRun;
}

function renderMlTables() {
  const body = document.querySelector('#ml-tables-body');
  const count = document.querySelector('#ml-tables-count');
  count.textContent = `${mlState.selectedTables.size}/${mlState.tables.length}`;

  if (!mlState.tables.length) {
    const row = document.createElement('tr');
    row.className = 'data-table__row';
    const cell = document.createElement('td');
    cell.className = 'data-table__cell';
    cell.colSpan = 5;
    cell.textContent = 'Chưa phát hiện bảng có trường ngôn ngữ.';
    row.append(cell);
    body.replaceChildren(row);
    updateMlExecuteButton();
    return;
  }

  const rows = mlState.tables.map(item => {
    const tr = document.createElement('tr');
    tr.className = 'data-table__row';

    const checkTd = document.createElement('td');
    checkTd.className = 'data-table__cell data-table__cell--check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'check-item__input';
    cb.checked = mlState.selectedTables.has(item.table);
    cb.setAttribute('aria-label', 'Chọn bảng ' + item.table);
    cb.addEventListener('change', () => {
      if (cb.checked) mlState.selectedTables.add(item.table);
      else mlState.selectedTables.delete(item.table);
      count.textContent = `${mlState.selectedTables.size}/${mlState.tables.length}`;
      updateMlExecuteButton();
    });
    checkTd.append(cb);

    const nameTd = document.createElement('td');
    nameTd.className = 'data-table__cell';
    const strong = document.createElement('strong');
    strong.className = 'item-name__title';
    strong.textContent = item.table;
    nameTd.append(strong);

    const modeTd = document.createElement('td');
    modeTd.className = 'data-table__cell';
    const modeBadge = document.createElement('span');
    modeBadge.className = 'status ' + (item.mode === 'column_duplicate' ? 'status--installed' : 'status--stopped');
    modeBadge.textContent = item.mode;
    modeTd.append(modeBadge);

    const countTd = document.createElement('td');
    countTd.className = 'data-table__cell';
    countTd.textContent = String(item.columns.length);

    const previewTd = document.createElement('td');
    previewTd.className = 'data-table__cell';
    const previewSpan = document.createElement('span');
    previewSpan.className = 'ml-col-preview';
    const sampleNames = item.columns.slice(0, 5).map(c => c.name);
    previewSpan.textContent = sampleNames.join(', ') + (item.columns.length > 5 ? ', …' : '');
    previewTd.append(previewSpan);

    tr.append(checkTd, nameTd, modeTd, countTd, previewTd);
    return tr;
  });

  body.replaceChildren(...rows);
  updateMlExecuteButton();
}

async function loadMlDatabases(autoSelectAndScan = true) {
  try {
    const res = await invokeData(() => window.api.multilangDatabases(mlConnConfig()));
    setMlNotice('');
    mlState.databases = res?.databases || [];
    mlState.suggested = res?.suggested || '';
    const input = document.querySelector('#ml-db-input');
    if (autoSelectAndScan && !input.value.trim() && mlState.suggested) {
      input.value = mlState.suggested;
    }
    renderMlDbMenu('');
    if (autoSelectAndScan) {
      await scanMultilang();
    }
  } catch (error) {
    mlState.databases = [];
    mlState.suggested = '';
    renderMlDbMenu('');
    setMlNotice('Không tải được danh sách CSDL trực tiếp: ' + error.message, true);
    await scanMultilang();
  }
}

async function scanMultilang() {
  const db = document.querySelector('#ml-db-input').value.trim();
  const sourceLang = mlSourceLang();
  const badge = document.querySelector('#ml-scan-source-badge');
  try {
    const res = await invokeData(() => window.api.multilangScan({
      conn: mlConnConfig(),
      database: db,
      sourceLang
    }));
    mlState.scanSource = res.source;
    mlState.tables = res.tables || [];
    mlState.selectedTables = new Set(mlState.tables.map(t => t.table));
    if (res.source === 'database') {
      badge.className = 'status status--running';
      badge.textContent = 'CSDL trực tiếp: ' + res.database;
      setMlNotice('');
    } else {
      badge.className = 'status status--stopped';
      badge.textContent = 'Fallback: ' + (res.fallbackFile || 'database_null.sql');
      setMlNotice(res.warning || 'Đang dùng cấu trúc dự phòng từ file SQL.', false);
    }
    renderMlTables();
    renderMlPreview();
  } catch (error) {
    mlState.scanSource = '';
    mlState.tables = [];
    mlState.selectedTables.clear();
    badge.className = 'status';
    badge.textContent = 'Lỗi quét';
    setMlNotice(error.message, true);
    renderMlTables();
    renderMlPreview();
  }
}

function renderMlResult(result) {
  const panel = document.querySelector('#ml-result-panel');
  const summary = document.querySelector('#ml-result-summary');
  const log = document.querySelector('#ml-result-log');
  panel.hidden = false;
  summary.textContent = `+${result.columnsCreated} cột mới · ${result.rowsUpdated} bản ghi cập nhật`;

  const items = (result.details || []).map(entry => {
    const box = document.createElement('div');
    box.className = 'exec-log__item';
    const head = document.createElement('div');
    head.className = 'exec-log__head';
    const tbl = document.createElement('span');
    tbl.className = 'exec-log__table';
    tbl.textContent = entry.table;
    const mode = document.createElement('span');
    mode.className = 'status ' + (entry.skippedReason ? 'status--stopped' : 'status--installed');
    if (entry.skippedReason) {
      mode.textContent = 'Bỏ qua';
    } else if (entry.mode === 'row_clone') {
      mode.textContent = entry.alreadyExists ? 'Đã có dữ liệu' : `+${entry.rowsCloned ?? 0} dòng`;
    } else {
      mode.textContent = `${entry.columns.length} cột`;
    }
    head.append(tbl, mode);
    box.append(head);

    if (entry.skippedReason) {
      const note = document.createElement('span');
      note.className = 'exec-log__note';
      note.textContent = entry.skippedReason;
      box.append(note);
    } else if (entry.mode === 'row_clone') {
      const note = document.createElement('span');
      note.className = 'exec-log__note';
      note.textContent = entry.alreadyExists
        ? `Cột ${entry.langCol} đã có dữ liệu cho ngôn ngữ đích nên bỏ qua nhân bản.`
        : `Đã nhân bản ${entry.rowsCloned ?? 0} dòng qua cột ${entry.langCol}.`;
      box.append(note);
    } else {
      const colsWrap = document.createElement('div');
      colsWrap.className = 'exec-log__cols';
      for (const c of entry.columns) {
        const tag = document.createElement('span');
        tag.className = 'exec-log__col-tag' + (c.created ? ' exec-log__col-tag--created' : '');
        tag.textContent = `${c.targetCol} (${c.created ? 'tạo mới' : 'đã có'})`;
        colsWrap.append(tag);
      }
      box.append(colsWrap);
    }
    return box;
  });
  log.replaceChildren(...items);
}

async function initMultilangView() {
  const siteSelect = document.querySelector('#ml-site-select');
  if (siteSelect && currentState?.sites) {
    const prev = siteSelect.value;
    const opts = [
      Object.assign(document.createElement('option'), { className: 'field__option', value: '', textContent: '-- Không cập nhật file config/app.php --' }),
      ...currentState.sites.map(s => Object.assign(document.createElement('option'), {
        className: 'field__option',
        value: s.directory,
        textContent: `${s.name} (${s.type || 'php'})`
      }))
    ];
    siteSelect.replaceChildren(...opts);
    if (prev && currentState.sites.some(s => s.directory === prev)) {
      siteSelect.value = prev;
    }
  }
  const portInput = document.querySelector('#ml-port');
  if (!mlState.initialized) {
    mlState.initialized = true;
    if (currentState?.settings?.mysqlPort) {
      portInput.value = String(currentState.settings.mysqlPort);
    }
    renderMlTargetChips();
    renderMlPreview();
    await loadMlDatabases(true);
    return;
  }
  if (!mlState.databases.length) {
    if (document.querySelector('#ml-conn-settings').hidden && currentState?.settings?.mysqlPort) {
      portInput.value = String(currentState.settings.mysqlPort);
    }
    await loadMlDatabases(true);
  }
}

document.querySelector('#ml-toggle-conn').addEventListener('click', () => {
  const box = document.querySelector('#ml-conn-settings');
  box.hidden = !box.hidden;
});
document.querySelector('#ml-reload-dbs').addEventListener('click', () => loadMlDatabases(false));
document.querySelector('#ml-scan-btn').addEventListener('click', scanMultilang);
document.querySelector('#ml-rescan').addEventListener('click', scanMultilang);

const mlDbInput = document.querySelector('#ml-db-input');
const mlDbMenu = document.querySelector('#ml-db-menu');
document.querySelector('#ml-db-toggle').addEventListener('click', () => {
  mlDbMenu.hidden = !mlDbMenu.hidden;
  if (!mlDbMenu.hidden) renderMlDbMenu(mlDbInput.value);
});
mlDbInput.addEventListener('focus', () => {
  renderMlDbMenu(mlDbInput.value);
  mlDbMenu.hidden = false;
});
mlDbInput.addEventListener('input', () => {
  renderMlDbMenu(mlDbInput.value);
  mlDbMenu.hidden = false;
  updateMlExecuteButton();
});
mlDbInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    mlDbMenu.hidden = true;
    scanMultilang();
  }
});
document.addEventListener('click', event => {
  if (!document.querySelector('#ml-db-combobox').contains(event.target)) {
    mlDbMenu.hidden = true;
  }
});

document.querySelector('#ml-source-mode-toggle').addEventListener('click', () => {
  mlState.sourceCustomMode = !mlState.sourceCustomMode;
  const select = document.querySelector('#ml-source-select');
  const input = document.querySelector('#ml-source-input');
  const toggle = document.querySelector('#ml-source-mode-toggle');
  if (mlState.sourceCustomMode) {
    input.value = select.value;
    select.hidden = true;
    input.hidden = false;
    toggle.textContent = 'Chọn nhanh';
    input.focus();
  } else {
    select.hidden = false;
    input.hidden = true;
    toggle.textContent = 'Tự gõ key';
  }
  renderMlPreview();
  updateMlExecuteButton();
});
document.querySelector('#ml-source-select').addEventListener('change', () => {
  scanMultilang();
});
document.querySelector('#ml-source-input').addEventListener('input', () => {
  renderMlPreview();
  updateMlExecuteButton();
});
document.querySelector('#ml-target-input').addEventListener('input', () => {
  renderMlTargetChips();
  renderMlPreview();
  updateMlExecuteButton();
});

document.querySelector('#ml-select-all').addEventListener('click', () => {
  mlState.selectedTables = new Set(mlState.tables.map(t => t.table));
  renderMlTables();
});
document.querySelector('#ml-deselect-all').addEventListener('click', () => {
  mlState.selectedTables.clear();
  renderMlTables();
});

const mlConfirmDialog = document.querySelector('#ml-confirm-dialog');
document.querySelector('#ml-execute').addEventListener('click', () => {
  const db = document.querySelector('#ml-db-input').value.trim();
  const src = mlSourceLang();
  const tgt = mlTargetLang();
  if (!db) { setMlNotice('Vui lòng chọn hoặc nhập CSDL.', true); return; }
  if (!/^[a-z0-9_]{1,20}$/.test(src) || !/^[a-z0-9_]{1,20}$/.test(tgt)) {
    setMlNotice('Mã ngôn ngữ chỉ được chứa a-z, 0-9 và _.', true);
    return;
  }
  if (src === tgt) { setMlNotice('Mã ngôn ngữ đích phải khác ngôn ngữ gốc.', true); return; }
  if (!mlState.selectedTables.size) { setMlNotice('Vui lòng chọn ít nhất một bảng.', true); return; }

  document.querySelector('#ml-confirm-desc').textContent =
    `Sẽ thực thi ALTER TABLE (thêm cột mới nếu thiếu, không sao chép dữ liệu) từ "${src}" sang "${tgt}" trên ${mlState.selectedTables.size} bảng của CSDL "${db}". Tiếp tục?`;
  mlConfirmDialog.showModal();
});
document.querySelector('#ml-confirm-cancel').addEventListener('click', () => mlConfirmDialog.close());
document.querySelector('#ml-confirm-abort').addEventListener('click', () => mlConfirmDialog.close());
document.querySelector('#ml-confirm-form').addEventListener('submit', async event => {
  event.preventDefault();
  mlConfirmDialog.close();
  const payload = {
    conn: mlConnConfig(),
    database: document.querySelector('#ml-db-input').value.trim(),
    sourceLang: mlSourceLang(),
    targetLang: mlTargetLang(),
    selectedTables: Array.from(mlState.selectedTables)
  };
  try {
    const res = await invokeData(() => window.api.multilangExecute(payload));
    if (res) {
      let cfgNote = '';
      const siteDir = document.querySelector('#ml-site-select')?.value || '';
      if (siteDir) {
        try {
          const cfgRes = await window.api.multilangSyncConfig({ directory: siteDir, targetLang: payload.targetLang });
          if (cfgRes?.updated) cfgNote = ` · Đã thêm '${payload.targetLang}' vào config/app.php`;
          else if (cfgRes?.alreadyExists) cfgNote = ` · config/app.php đã có '${payload.targetLang}'`;
        } catch {}
      }
      setMlNotice(`Hoàn tất: đã tạo ${res.columnsCreated} cột mới${res.rowsUpdated ? `, nhân bản ${res.rowsUpdated} dòng` : ''}${cfgNote}.`, false);
      renderMlResult(res);
      showNotice(`Đa ngôn ngữ hoàn tất: +${res.columnsCreated} cột mới.`);
    }
  } catch (error) {
    setMlNotice(error.message, true);
    showNotice(error.message, true);
  }
});

const AI_STORAGE_KEY = 'mystack_ai_chat_v1';
const AI_SLASH_LIST = [
  { command: '/diagnose', description: 'Chẩn đoán lỗi hệ thống & đọc log', submit: true },
  { command: '/status', description: 'Xem trạng thái dịch vụ & sức khỏe', submit: true },
  { command: '/sites', description: 'Liệt kê danh sách sites & PHP', submit: true },
  { command: '/php', description: 'Liệt kê các phiên bản PHP đã cài', submit: true },
  { command: '/db', description: 'Liệt kê danh sách database', submit: true },
  { command: '/logs php', description: 'Xem log lỗi PHP gần nhất', submit: true },
  { command: '/logs apache', description: 'Xem log Apache gần nhất', submit: true },
  { command: '/hosts', description: 'Đồng bộ file Windows hosts', submit: true },
  { command: '/env ', description: 'Xem .env của site (gõ thêm tên site)', submit: false },
  { command: '/backups', description: 'Liệt kê file .sql backup & mẫu', submit: true },
  { command: '/help', description: 'Xem danh sách lệnh hỗ trợ', submit: true }
];
const aiState = {
  initialized: false,
  history: [],
  promptHistory: [],
  promptCursor: -1,
  busy: false,
  thinkingLabel: null
};

function syncAiSettingsFields() {
  const provider = document.querySelector('#ai-provider')?.value || 'local';
  const modelField = document.querySelector('#ai-field-model');
  const baseUrlField = document.querySelector('#ai-field-base-url');
  const keyField = document.querySelector('#ai-field-api-key');
  const clearBtn = document.querySelector('#ai-clear-key-btn');
  const testBtn = document.querySelector('#ai-test-btn');
  const datalist = document.querySelector('#ai-model-presets');
  if (modelField) modelField.hidden = provider === 'local';
  if (baseUrlField) baseUrlField.hidden = provider !== 'openai';
  if (keyField) keyField.hidden = provider === 'local';
  if (clearBtn) clearBtn.hidden = provider === 'local';
  if (testBtn) testBtn.hidden = provider === 'local';
  if (datalist) {
    const presets = provider === 'gemini'
      ? ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash']
      : provider === 'openai'
        ? ['gpt-4o-mini', 'gpt-4.1-mini', 'deepseek-chat', 'qwen2.5-coder:7b', 'llama3.2']
        : [];
    datalist.replaceChildren(...presets.map(name => {
      const opt = document.createElement('option');
      opt.className = 'field__option';
      opt.value = name;
      return opt;
    }));
  }
}

function saveAiHistory() {
  try {
    const trimmed = aiState.history.slice(-30);
    localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {}
}

function loadAiHistory() {
  try {
    const raw = localStorage.getItem(AI_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-30) : [];
  } catch {
    return [];
  }
}

function updateAiModeBadge(cfg) {
  const badge = document.querySelector('#ai-mode-badge');
  const isLocalEndpoint = cfg?.provider === 'openai' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\b/i.test(cfg.baseUrl || '');
  if (!cfg || cfg.provider === 'local' || (!cfg.hasApiKey && !isLocalEndpoint)) {
    badge.className = 'status status--installed';
    badge.textContent = 'Offline Engine';
  } else {
    badge.className = 'status status--running';
    badge.textContent = `${cfg.provider.toUpperCase()} · ${cfg.model}`;
  }
}

function setAiSettingsNotice(message = '', isError = false) {
  const box = document.querySelector('#ai-settings-notice');
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = '';
    box.className = 'notice ai-settings-notice';
    return;
  }
  box.hidden = false;
  box.textContent = message;
  box.className = isError ? 'notice notice--error ai-settings-notice' : 'notice ai-settings-notice';
}

function appendInlineFormattedText(parent, line) {
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parent.append(document.createTextNode(line.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'ai-bubble__inline-code';
      code.textContent = token.slice(1, -1);
      parent.append(code);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.className = 'ai-bubble__strong';
      strong.textContent = token.slice(2, -2);
      parent.append(strong);
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < line.length) {
    parent.append(document.createTextNode(line.slice(lastIndex)));
  }
}

function renderAiContent(container, text) {
  const source = String(text || '');
  const codeBlockRe = /```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  const appendTextChunk = chunk => {
    const lines = chunk.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      const p = document.createElement('p');
      p.className = 'ai-bubble__line';
      appendInlineFormattedText(p, line);
      container.append(p);
    }
  };

  while ((match = codeBlockRe.exec(source)) !== null) {
    const before = source.slice(lastIndex, match.index).replace(/^\n+|\n+$/g, '');
    if (before) appendTextChunk(before);
    const codeContent = match[1].replace(/\n$/, '');
    const wrap = document.createElement('div');
    wrap.className = 'ai-bubble__code-wrap';
    const pre = document.createElement('pre');
    pre.className = 'ai-bubble__code';
    pre.textContent = codeContent;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'button button--quiet button--compact ai-bubble__copy';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(codeContent).then(() => showToast('Đã sao chép nội dung')).catch(() => {});
    });
    wrap.append(pre, copyBtn);
    container.append(wrap);
    lastIndex = codeBlockRe.lastIndex;
  }

  const tail = source.slice(lastIndex).replace(/^\n+/, '');
  if (tail || !source) appendTextChunk(tail);
}

function showAiThinking() {
  const listEl = document.querySelector('#ai-messages');
  const bubble = document.createElement('article');
  bubble.className = 'ai-bubble ai-bubble--assistant ai-bubble--thinking';
  const meta = document.createElement('div');
  meta.className = 'ai-bubble__meta';
  const who = document.createElement('strong');
  who.className = 'ai-bubble__sender';
  who.textContent = 'Trợ lý AI';
  meta.append(who);
  const typing = document.createElement('div');
  typing.className = 'ai-typing';
  for (let i = 0; i < 3; i += 1) {
    const dot = document.createElement('span');
    dot.className = 'ai-typing__dot';
    typing.append(dot);
  }
  const label = document.createElement('span');
  label.className = 'ai-typing__label';
  label.textContent = 'Đang xử lý…';
  typing.append(label);
  aiState.thinkingLabel = label;
  bubble.append(meta, typing);
  listEl.append(bubble);
  listEl.scrollTop = listEl.scrollHeight;
  return bubble;
}

function appendAiMessage({ role, content, tool = '', confirmData = null, suggestions = [] }) {
  const list = document.querySelector('#ai-messages');
  const bubble = document.createElement('article');
  bubble.className = `ai-bubble ai-bubble--${role === 'user' ? 'user' : 'assistant'}`;

  const meta = document.createElement('div');
  meta.className = 'ai-bubble__meta';
  const who = document.createElement('strong');
  who.className = 'ai-bubble__sender';
  who.textContent = role === 'user' ? 'Bạn' : 'Trợ lý AI';
  meta.append(who);

  if (tool) {
    const tag = document.createElement('span');
    tag.className = 'status status--installed';
    tag.textContent = tool;
    meta.append(tag);
  }
  bubble.append(meta);

  const body = document.createElement('div');
  body.className = 'ai-bubble__body';
  renderAiContent(body, content);
  bubble.append(body);

  if (confirmData) {
    const actions = document.createElement('div');
    actions.className = 'ai-bubble__actions';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'button button--primary button--compact';
    okBtn.textContent = 'Xác nhận thực thi';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'button button--compact';
    cancelBtn.textContent = 'Hủy';

    okBtn.addEventListener('click', async () => {
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        const res = await invokeData(() => window.api.assistantChat({
          confirmTool: confirmData.tool,
          confirmArgs: confirmData.args
        }));
        appendAiMessage({
          role: 'assistant',
          content: res.message || '',
          tool: res.tool || confirmData.tool,
          suggestions: res.suggestions || []
        });
        aiState.history.push({ role: 'assistant', content: res.message || '', tool: res.tool || confirmData.tool, suggestions: res.suggestions || [] });
        saveAiHistory();
        const st = await window.api.state();
        if (st?.ok) render(st.data);
      } catch (error) {
        appendAiMessage({ role: 'assistant', content: 'Lỗi thực thi: ' + error.message });
      }
    });

    cancelBtn.addEventListener('click', () => {
      okBtn.disabled = true;
      cancelBtn.disabled = true;
      appendAiMessage({ role: 'assistant', content: 'Đã hủy thao tác theo yêu cầu.' });
    });

    actions.append(okBtn, cancelBtn);
    bubble.append(actions);
  }

  if (Array.isArray(suggestions) && suggestions.length) {
    const sugWrap = document.createElement('div');
    sugWrap.className = 'ai-bubble__suggestions';
    for (const label of suggestions.slice(0, 3)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ai-bubble__chip';
      chip.textContent = label;
      chip.addEventListener('click', () => sendAiPrompt(label));
      sugWrap.append(chip);
    }
    bubble.append(sugWrap);
  }

  list.append(bubble);
  while (list.children.length > 50) list.firstElementChild.remove();
  list.scrollTop = list.scrollHeight;
}

async function loadAiSettings() {
  try {
    const cfg = await invokeData(() => window.api.assistantConfigGet());
    document.querySelector('#ai-provider').value = cfg.provider || 'local';
    document.querySelector('#ai-model').value = cfg.model || 'gemini-2.5-flash';
    document.querySelector('#ai-base-url').value = cfg.baseUrl || 'https://api.openai.com/v1';
    document.querySelector('#ai-key-status').textContent = cfg.hasApiKey ? `(Đã lưu: ${cfg.apiKeyPreview})` : '(Chưa có key)';
    updateAiModeBadge(cfg);
    syncAiSettingsFields();
  } catch {}
}

function closeSlashMenu() {
  const menu = document.querySelector('#ai-slash-menu');
  if (menu) menu.hidden = true;
}

function renderSlashMenu(queryText) {
  const menu = document.querySelector('#ai-slash-menu');
  const input = document.querySelector('#ai-input');
  if (!menu || !input) return;
  const q = String(queryText || '').trim().toLowerCase();
  if (!q.startsWith('/')) {
    menu.hidden = true;
    return;
  }
  const matches = AI_SLASH_LIST.filter(item => item.command.toLowerCase().startsWith(q) || item.description.toLowerCase().includes(q.slice(1)));
  if (!matches.length) {
    menu.hidden = true;
    return;
  }
  menu.replaceChildren(...matches.map(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-slash-menu__item';
    const cmd = document.createElement('span');
    cmd.className = 'ai-slash-menu__cmd';
    cmd.textContent = item.command.trim();
    const desc = document.createElement('span');
    desc.className = 'ai-slash-menu__desc';
    desc.textContent = item.description;
    btn.append(cmd, desc);
    btn.addEventListener('click', () => {
      menu.hidden = true;
      if (item.submit) {
        input.value = '';
        sendAiPrompt(item.command);
      } else {
        input.value = item.command;
        input.focus();
      }
    });
    return btn;
  }));
  menu.hidden = false;
}

async function initAssistantView() {
  if (!aiState.initialized) {
    aiState.initialized = true;
    await loadAiSettings();
    const saved = loadAiHistory();
    if (saved.length) {
      aiState.history = saved;
      aiState.promptHistory = saved.filter(item => item.role === 'user').map(item => item.content);
      for (const item of saved) {
        appendAiMessage({
          role: item.role,
          content: item.content,
          tool: item.tool || '',
          suggestions: item.suggestions || []
        });
      }
    } else {
      appendAiMessage({
        role: 'assistant',
        content: 'Xin chào! Gõ `/` để chọn lệnh nhanh, hoặc yêu cầu tôi **chẩn đoán lỗi**, đổi PHP theo site, kiểm tra `.env`, xem log hay truy vấn `SELECT` chỉ đọc.',
        suggestions: ['Chẩn đoán lỗi', 'Danh sách PHP', 'Liệt kê sites']
      });
    }
  }
}

async function sendAiPrompt(promptText) {
  const prompt = promptText.trim();
  if (!prompt || aiState.busy) return;
  closeSlashMenu();
  aiState.busy = true;
  const sendBtn = document.querySelector('#ai-send');
  const stopBtn = document.querySelector('#ai-stop');
  sendBtn.hidden = true;
  if (stopBtn) stopBtn.hidden = false;
  appendAiMessage({ role: 'user', content: prompt });
  aiState.promptHistory.push(prompt);
  if (aiState.promptHistory.length > 30) aiState.promptHistory.shift();
  aiState.promptCursor = -1;
  aiState.history.push({ role: 'user', content: prompt });
  if (aiState.history.length > 30) aiState.history.splice(0, aiState.history.length - 30);
  saveAiHistory();

  const thinkingEl = showAiThinking();
  try {
    const res = await invokeData(() => window.api.assistantChat({
      prompt,
      history: aiState.history.slice(-8).map(item => ({ role: item.role, content: item.content }))
    }));
    thinkingEl.remove();
    aiState.thinkingLabel = null;
    const msg = res.message || '';
    if (res.type === 'confirm') {
      appendAiMessage({
        role: 'assistant',
        content: msg,
        tool: res.tool,
        confirmData: { tool: res.tool, args: res.args }
      });
    } else {
      appendAiMessage({
        role: 'assistant',
        content: msg,
        tool: res.tool || '',
        suggestions: res.suggestions || []
      });
      aiState.history.push({
        role: 'assistant',
        content: msg,
        tool: res.tool || '',
        suggestions: res.suggestions || []
      });
      if (aiState.history.length > 30) aiState.history.splice(0, aiState.history.length - 30);
      saveAiHistory();
      if (res.uiAction?.view) {
        showView(res.uiAction.view);
        if (res.uiAction.action === 'open_scaffold') {
          document.querySelector('#open-scaffold-site')?.click();
        }
      }
      const st = await window.api.state();
      if (st?.ok) render(st.data);
    }
  } catch (error) {
    thinkingEl.remove();
    aiState.thinkingLabel = null;
    appendAiMessage({
      role: 'assistant',
      content: 'Lỗi: ' + error.message,
      suggestions: ['Chẩn đoán lỗi', 'Trạng thái hệ thống']
    });
  } finally {
    aiState.busy = false;
    sendBtn.hidden = false;
    if (stopBtn) stopBtn.hidden = true;
    document.querySelector('#ai-input').focus();
  }
}

window.api.onAssistantProgress?.(info => {
  if (!aiState.thinkingLabel) return;
  if (info?.stage === 'tool' && info.tool) {
    aiState.thinkingLabel.textContent = `Đang chạy ${info.tool}…`;
  } else if (info?.stage === 'thinking') {
    aiState.thinkingLabel.textContent = info.step > 1 ? `Đang tổng hợp (bước ${info.step})…` : 'Đang suy nghĩ…';
  }
});

document.querySelector('#ai-toggle-settings').addEventListener('click', () => {
  const panel = document.querySelector('#ai-settings-panel');
  panel.hidden = !panel.hidden;
  setAiSettingsNotice('');
});
document.querySelector('#ai-provider').addEventListener('change', event => {
  const modelInput = document.querySelector('#ai-model');
  const val = event.target.value;
  if (val === 'openai' && (!modelInput.value.trim() || modelInput.value.trim() === 'gemini-2.5-flash')) {
    modelInput.value = 'gpt-4o-mini';
  } else if (val === 'gemini' && (!modelInput.value.trim() || modelInput.value.trim() === 'gpt-4o-mini')) {
    modelInput.value = 'gemini-2.5-flash';
  }
  syncAiSettingsFields();
});
document.querySelector('#ai-stop')?.addEventListener('click', () => {
  request(() => window.api.assistantAbort());
});
document.querySelector('#ai-clear-chat').addEventListener('click', () => {
  aiState.history = [];
  saveAiHistory();
  document.querySelector('#ai-messages').replaceChildren();
  appendAiMessage({
    role: 'assistant',
    content: 'Đã làm mới hội thoại. Bạn cần tôi hỗ trợ thao tác gì trên MyStack?',
    suggestions: ['Chẩn đoán lỗi', 'Danh sách PHP', 'Liệt kê sites', 'Trạng thái hệ thống']
  });
});
document.querySelector('#ai-clear-key-btn')?.addEventListener('click', async () => {
  const saved = await mutate(() => window.api.assistantConfigSet({ clearKey: true }), 'Đã xóa API Key.');
  if (saved) {
    document.querySelector('#ai-api-key').value = '';
    document.querySelector('#ai-key-status').textContent = '(Chưa có key)';
    updateAiModeBadge(saved);
    setAiSettingsNotice('Đã xóa API Key đã lưu.', false);
  }
});
document.querySelector('#ai-test-btn')?.addEventListener('click', async () => {
  const payload = {
    provider: document.querySelector('#ai-provider').value,
    model: document.querySelector('#ai-model').value.trim(),
    baseUrl: document.querySelector('#ai-base-url').value.trim(),
    apiKey: document.querySelector('#ai-api-key').value
  };
  setAiSettingsNotice('Đang kiểm tra kết nối tới LLM…', false);
  try {
    const res = await invokeData(() => window.api.assistantConfigTest(payload));
    setAiSettingsNotice(`Kết nối thành công (${res.provider} · ${res.model} · ${res.latencyMs}ms): "${res.reply}"`, false);
  } catch (error) {
    setAiSettingsNotice(error.message, true);
  }
});
document.querySelector('#ai-settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  const payload = {
    provider: document.querySelector('#ai-provider').value,
    model: document.querySelector('#ai-model').value.trim(),
    baseUrl: document.querySelector('#ai-base-url').value.trim(),
    apiKey: document.querySelector('#ai-api-key').value
  };
  const saved = await mutate(() => window.api.assistantConfigSet(payload), 'Đã lưu cấu hình Trợ lý AI.');
  if (saved) {
    document.querySelector('#ai-api-key').value = '';
    document.querySelector('#ai-key-status').textContent = saved.hasApiKey ? `(Đã lưu: ${saved.apiKeyPreview})` : '(Chưa có key)';
    updateAiModeBadge(saved);
    setAiSettingsNotice('');
    document.querySelector('#ai-settings-panel').hidden = true;
  }
});
document.querySelector('#ai-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = document.querySelector('#ai-input');
  const val = input.value;
  input.value = '';
  closeSlashMenu();
  sendAiPrompt(val);
});
document.querySelector('#ai-input').addEventListener('input', event => {
  renderSlashMenu(event.currentTarget.value);
});
document.querySelector('#ai-input').addEventListener('keydown', event => {
  const input = event.currentTarget;
  if (event.key === 'Escape') {
    closeSlashMenu();
    return;
  }
  if (!aiState.promptHistory.length) return;
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (aiState.promptCursor === -1) aiState.promptCursor = aiState.promptHistory.length - 1;
    else if (aiState.promptCursor > 0) aiState.promptCursor -= 1;
    input.value = aiState.promptHistory[aiState.promptCursor] || '';
  } else if (event.key === 'ArrowDown' && aiState.promptCursor !== -1) {
    event.preventDefault();
    if (aiState.promptCursor < aiState.promptHistory.length - 1) {
      aiState.promptCursor += 1;
      input.value = aiState.promptHistory[aiState.promptCursor] || '';
    } else {
      aiState.promptCursor = -1;
      input.value = '';
    }
  }
});
document.addEventListener('click', event => {
  if (!document.querySelector('#ai-form')?.contains(event.target)) {
    closeSlashMenu();
  }
});
document.querySelectorAll('[data-ai-prompt]').forEach(btn => {
  btn.addEventListener('click', () => sendAiPrompt(btn.dataset.aiPrompt || ''));
});

const deployState = {
  initialized: false,
  profiles: [],
  lastDemoUrl: ''
};

function setDeployNotice(message = '', isError = false) {
  const box = document.querySelector('#deploy-notice');
  if (!message) {
    box.hidden = true;
    box.textContent = '';
    box.className = 'notice';
    return;
  }
  box.hidden = false;
  box.textContent = message;
  box.className = isError ? 'notice notice--error' : 'notice';
}

function readDeployFtpForm() {
  return {
    id: document.querySelector('#deploy-profile-select').value || '',
    name: document.querySelector('#deploy-profile-name').value.trim(),
    protocol: document.querySelector('#deploy-protocol').value,
    host: document.querySelector('#deploy-host').value.trim(),
    port: Number(document.querySelector('#deploy-port').value) || 21,
    user: document.querySelector('#deploy-user').value.trim(),
    password: document.querySelector('#deploy-pass').value,
    remotePath: document.querySelector('#deploy-remote-path').value.trim() || '/public_html',
    demoUrl: document.querySelector('#deploy-demo-url').value.trim(),
    remoteDbHost: document.querySelector('#deploy-db-host').value.trim() || 'localhost',
    remoteDbPort: Number(document.querySelector('#deploy-db-port').value) || 3306,
    remoteDbName: document.querySelector('#deploy-db-name').value.trim(),
    remoteDbUser: document.querySelector('#deploy-db-user').value.trim(),
    remoteDbPass: document.querySelector('#deploy-db-pass').value,
    importMode: document.querySelector('#deploy-import-mode').value || 'auto'
  };
}

function fillDeployProfileForm(profile) {
  document.querySelector('#deploy-profile-name').value = profile?.name || '';
  document.querySelector('#deploy-protocol').value = profile?.protocol || 'ftp';
  document.querySelector('#deploy-host').value = profile?.host || '';
  document.querySelector('#deploy-port').value = String(profile?.port || 21);
  document.querySelector('#deploy-user').value = profile?.user || '';
  document.querySelector('#deploy-pass').value = profile?.password || '';
  document.querySelector('#deploy-remote-path').value = profile?.remotePath || '/public_html';
  document.querySelector('#deploy-demo-url').value = profile?.demoUrl || '';
  document.querySelector('#deploy-db-host').value = profile?.remoteDbHost || 'localhost';
  document.querySelector('#deploy-db-port').value = String(profile?.remoteDbPort || 3306);
  document.querySelector('#deploy-db-name').value = profile?.remoteDbName || '';
  document.querySelector('#deploy-db-user').value = profile?.remoteDbUser || '';
  document.querySelector('#deploy-db-pass').value = profile?.remoteDbPass || '';
  document.querySelector('#deploy-import-mode').value = profile?.importMode || 'auto';
}

function renderDeployProfiles(selectedId = '') {
  const select = document.querySelector('#deploy-profile-select');
  const opts = [
    (() => {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '— Hồ sơ mới —';
      return o;
    })(),
    ...deployState.profiles.map(p => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = `${p.name} (${p.host})`;
      return o;
    })
  ];
  select.replaceChildren(...opts);
  if (selectedId && deployState.profiles.some(p => p.id === selectedId)) {
    select.value = selectedId;
  }
}

async function refreshDeployMeta(directory) {
  const badge = document.querySelector('#deploy-env-badge');
  if (!directory) {
    badge.textContent = 'Chưa chọn';
    return;
  }
  try {
    const meta = await invokeData(() => window.api.deployMeta(directory));
    badge.className = 'status ' + (meta.hasEnv ? 'status--running' : 'status--installed');
    badge.textContent = meta.hasEnv ? 'Có .env' : 'Không có .env';
    if (meta.suggestedDb) {
      const dbSelect = document.querySelector('#deploy-local-db');
      if ([...dbSelect.options].some(o => o.value === meta.suggestedDb)) {
        dbSelect.value = meta.suggestedDb;
      }
    }
  } catch {
    badge.textContent = 'Không đọc được';
  }
}

async function initDeployView() {
  const siteSelect = document.querySelector('#deploy-site-select');
  const sitesList = currentState?.sites || [];
  const siteOpts = sitesList.map(s => {
    const o = document.createElement('option');
    o.value = s.directory;
    o.textContent = `${s.name} (${s.host})`;
    return o;
  });
  if (!siteOpts.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'Chưa có site nào trong www';
    siteOpts.push(o);
  }
  const prevSite = siteSelect.value;
  siteSelect.replaceChildren(...siteOpts);
  if (prevSite && sitesList.some(s => s.directory === prevSite)) {
    siteSelect.value = prevSite;
  }
  const pathInput = document.querySelector('#deploy-project-path');
  if (!pathInput.value && siteSelect.value) {
    pathInput.value = siteSelect.value;
  }

  const dbSelect = document.querySelector('#deploy-local-db');
  const prevDb = dbSelect.value;
  let dbs = [];
  try {
    dbs = await invokeData(() => window.api.databases()) || [];
  } catch {}
  const dbOpts = [
    (() => {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '— Không export database —';
      return o;
    })(),
    ...dbs.map(name => {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = name;
      return o;
    })
  ];
  dbSelect.replaceChildren(...dbOpts);
  if (prevDb && dbs.includes(prevDb)) {
    dbSelect.value = prevDb;
  }

  if (!deployState.initialized) {
    deployState.initialized = true;
    try {
      deployState.profiles = await invokeData(() => window.api.deployProfilesList()) || [];
      renderDeployProfiles();
      if (deployState.profiles.length) {
        renderDeployProfiles(deployState.profiles[0].id);
        fillDeployProfileForm(deployState.profiles[0]);
      }
    } catch {}
  }

  if (pathInput.value) {
    await refreshDeployMeta(pathInput.value);
  }
}

document.querySelector('#deploy-site-select').addEventListener('change', async event => {
  const dir = event.target.value;
  document.querySelector('#deploy-project-path').value = dir;
  await refreshDeployMeta(dir);
});

document.querySelector('#deploy-pick-folder').addEventListener('click', async () => {
  const picked = await request(() => window.api.pickFolder());
  if (picked?.path) {
    document.querySelector('#deploy-project-path').value = picked.path;
    await refreshDeployMeta(picked.path);
  }
});

document.querySelector('#deploy-profile-select').addEventListener('change', event => {
  const id = event.target.value;
  const found = deployState.profiles.find(p => p.id === id);
  fillDeployProfileForm(found || null);
});

document.querySelector('#deploy-profile-save').addEventListener('click', async () => {
  const data = readDeployFtpForm();
  if (!data.host) { setDeployNotice('Vui lòng nhập FTP Host trước khi lưu hồ sơ.', true); return; }
  const saved = await mutate(() => window.api.deployProfilesSave(data), 'Đã lưu hồ sơ Host Demo.');
  if (saved) {
    try { deployState.profiles = await invokeData(() => window.api.deployProfilesList()) || []; } catch {}
    renderDeployProfiles(saved.id);
    setDeployNotice(`Đã lưu hồ sơ "${saved.name}".`, false);
  }
});

document.querySelector('#deploy-profile-delete').addEventListener('click', async () => {
  const id = document.querySelector('#deploy-profile-select').value;
  if (!id) return;
  deployState.profiles = await mutate(() => window.api.deployProfilesRemove(id), 'Đã xóa hồ sơ Host Demo.') || [];
  renderDeployProfiles();
  fillDeployProfileForm(null);
});

document.querySelector('#deploy-preview-btn').addEventListener('click', async () => {
  const projectDir = document.querySelector('#deploy-project-path').value.trim();
  const profileId = document.querySelector('#deploy-profile-select').value || '';
  if (!projectDir) { setDeployNotice('Vui lòng chọn dự án cần xem trước.', true); return; }
  const previewBox = document.querySelector('#deploy-preview-box');
  try {
    const gitOnly = document.querySelector('#deploy-git-only').checked;
    const res = await invokeData(() => window.api.deployPreview({
      projectDir,
      profileId,
      options: {
        includeVendor: document.querySelector('#deploy-include-vendor').checked,
        skipThumbsCache: document.querySelector('#deploy-skip-thumbs').checked,
        incremental: document.querySelector('#deploy-incremental').checked,
        gitOnly,
        autoConfigEnv: document.querySelector('#deploy-auto-env').checked,
        excludePatterns: document.querySelector('#deploy-excludes').value
      }
    }));
    previewBox.hidden = false;
    const summaryText = (res.hasManifest && document.querySelector('#deploy-incremental').checked) || gitOnly
      ? `Tổng ${res.totalFiles} tệp · Cần đẩy ${res.uploadFiles} tệp (${(res.uploadBytes / 1024).toFixed(1)} KB) · Bỏ qua ${res.skippedFiles} tệp.`
      : `Tổng ${res.uploadFiles} tệp sẽ đẩy (${(res.uploadBytes / 1024).toFixed(1)} KB).`;

    const headRow = document.createElement('div');
    headRow.className = 'exec-log__item';
    const sumSpan = document.createElement('span');
    sumSpan.className = 'exec-log__note';
    sumSpan.textContent = summaryText;
    const toggleAllBtn = document.createElement('button');
    toggleAllBtn.type = 'button';
    toggleAllBtn.className = 'button button--quiet button--compact';
    toggleAllBtn.textContent = 'Chọn / Bỏ tất cả';
    toggleAllBtn.addEventListener('click', () => {
      const boxes = previewBox.querySelectorAll('input[data-preview-file]');
      const allChecked = [...boxes].every(b => b.checked);
      boxes.forEach(b => { b.checked = !allChecked; });
    });
    headRow.append(sumSpan, toggleAllBtn);

    const fileNodes = (res.files || []).map(f => {
      const label = document.createElement('label');
      label.className = 'check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'check-item__input';
      cb.checked = true;
      cb.dataset.previewFile = f.path;
      const span = document.createElement('span');
      span.className = 'check-item__label';
      span.textContent = `${f.path} (${(f.size / 1024).toFixed(1)} KB)`;
      label.append(cb, span);
      return label;
    });

    const listWrap = document.createElement('div');
    listWrap.className = 'deploy-checks';
    listWrap.replaceChildren(...fileNodes);
    previewBox.replaceChildren(headRow, listWrap);
    setDeployNotice('');
  } catch (error) {
    setDeployNotice('Lỗi xem trước: ' + error.message, true);
  }
});

document.querySelector('#deploy-abort-btn').addEventListener('click', async () => {
  try {
    await request(() => window.api.deployAbort());
    setDeployNotice('Đang gửi yêu cầu hủy deploy…', false);
  } catch {}
});

document.querySelector('#deploy-test-btn').addEventListener('click', async () => {
  const ftp = readDeployFtpForm();
  setDeployNotice('Đang kiểm tra kết nối FTP…', false);
  try {
    const res = await invokeData(() => window.api.deployTest(ftp));
    setDeployNotice(res.message, false);
    showNotice(res.message);
  } catch (error) {
    setDeployNotice('Lỗi kết nối FTP: ' + error.message, true);
    showNotice(error.message, true);
  }
});

async function resolveRemoteDatabaseConflict(projectDir, ftp) {
  if (!ftp.remoteDbName || !ftp.remoteDbUser) {
    return { action: 'proceed', cleanTables: document.querySelector('#deploy-clean-db').checked };
  }
  setDeployNotice(`Đang kiểm tra database "${ftp.remoteDbName}" trên Host Demo…`, false);
  let check = null;
  try {
    check = await window.api.deployCheckRemoteDb({
      projectDir,
      ftpConfig: ftp,
      dbConfig: {
        host: ftp.remoteDbHost,
        port: ftp.remoteDbPort,
        name: ftp.remoteDbName,
        user: ftp.remoteDbUser,
        pass: ftp.remoteDbPass
      },
      options: { importMode: ftp.importMode }
    });
  } catch {
    return { action: 'proceed', cleanTables: document.querySelector('#deploy-clean-db').checked };
  }

  if (!check || !check.exists || !check.tableCount) {
    return { action: 'proceed', cleanTables: document.querySelector('#deploy-clean-db').checked };
  }

  const dialog = document.querySelector('#remote-db-dup-dialog');
  const desc = document.querySelector('#remote-db-dup-desc');
  const newNameInput = document.querySelector('#remote-db-new-name');
  const form = document.querySelector('#remote-db-dup-form');
  const appendBtn = document.querySelector('#remote-db-dup-append');
  const replaceBtn = document.querySelector('#remote-db-dup-replace');
  const cancelBtn = document.querySelector('#remote-db-dup-cancel');
  const closeBtn = document.querySelector('#remote-db-dup-close');

  const sampleList = check.tables?.length ? ` (${check.tables.slice(0, 5).join(', ')}${check.tableCount > 5 ? ', …' : ''})` : '';
  desc.textContent = `Database "${ftp.remoteDbName}" trên Host Demo đã có ${check.tableCount} bảng dữ liệu${sampleList}. Bạn muốn thay thế dữ liệu cũ, nạp thêm hay đổi sang database khác?`;
  newNameInput.value = `${ftp.remoteDbName}_2`;

  return new Promise(resolve => {
    const cleanup = () => {
      form.removeEventListener('submit', onUseOther);
      appendBtn.removeEventListener('click', onAppend);
      replaceBtn.removeEventListener('click', onReplace);
      cancelBtn.removeEventListener('click', onCancel);
      closeBtn.removeEventListener('click', onCancel);
      dialog.removeEventListener('cancel', onDialogCancel);
    };
    const finish = res => {
      cleanup();
      if (dialog.open) dialog.close();
      resolve(res);
    };
    const onUseOther = event => {
      event.preventDefault();
      const nextName = newNameInput.value.trim();
      if (!nextName || nextName === ftp.remoteDbName) {
        newNameInput.focus();
        return;
      }
      finish({ action: 'other', dbName: nextName, cleanTables: false });
    };
    const onAppend = () => finish({ action: 'append', cleanTables: false });
    const onReplace = () => finish({ action: 'replace', cleanTables: true });
    const onCancel = () => finish({ action: 'cancel' });
    const onDialogCancel = event => { event.preventDefault(); finish({ action: 'cancel' }); };

    form.addEventListener('submit', onUseOther);
    appendBtn.addEventListener('click', onAppend);
    replaceBtn.addEventListener('click', onReplace);
    cancelBtn.addEventListener('click', onCancel);
    closeBtn.addEventListener('click', onCancel);
    dialog.addEventListener('cancel', onDialogCancel);
    dialog.showModal();
  });
}

document.querySelector('#deploy-run-btn').addEventListener('click', async () => {
  const projectDir = document.querySelector('#deploy-project-path').value.trim();
  const ftp = readDeployFtpForm();
  if (!projectDir) { setDeployNotice('Vui lòng chọn dự án cần đẩy lên host.', true); return; }
  if (!ftp.host || !ftp.user) { setDeployNotice('Vui lòng nhập đầy đủ FTP Host và FTP User.', true); return; }

  const exportDb = document.querySelector('#deploy-export-db').checked;
  const autoImportDb = document.querySelector('#deploy-auto-import-db').checked;
  let cleanTables = document.querySelector('#deploy-clean-db').checked;
  if (exportDb && autoImportDb && !cleanTables && document.querySelector('#deploy-local-db').value) {
    const dbChoice = await resolveRemoteDatabaseConflict(projectDir, ftp);
    if (dbChoice.action === 'cancel') { setDeployNotice('Đã hủy deploy.', false); return; }
    if (dbChoice.action === 'other') {
      ftp.remoteDbName = dbChoice.dbName;
      document.querySelector('#deploy-db-name').value = dbChoice.dbName;
    }
    cleanTables = Boolean(dbChoice.cleanTables);
    document.querySelector('#deploy-clean-db').checked = cleanTables;
  }

  const progressBox = document.querySelector('#deploy-progress');
  const progressBar = document.querySelector('#deploy-progress-bar');
  const progressLabel = document.querySelector('#deploy-progress-label');
  progressBox.hidden = false;
  progressBar.value = 0;
  progressLabel.textContent = 'Đang bắt đầu deploy…';
  setDeployNotice('');

  const runBtn = document.querySelector('#deploy-run-btn');
  const syncDbBtn = document.querySelector('#deploy-sync-db-btn');
  const abortBtn = document.querySelector('#deploy-abort-btn');
  const profileId = document.querySelector('#deploy-profile-select').value || '';
  runBtn.disabled = true;
  syncDbBtn.disabled = true;
  abortBtn.hidden = false;

  try {
    const res = await invokeData(() => window.api.deployRun({
      projectDir,
      profileId,
      ftpConfig: ftp,
      dbConfig: {
        host: ftp.remoteDbHost,
        port: ftp.remoteDbPort,
        name: ftp.remoteDbName,
        user: ftp.remoteDbUser,
        pass: ftp.remoteDbPass
      },
      options: {
        exportDb,
        autoImportDb,
        cleanTables,
        importMode: ftp.importMode,
        localDbName: document.querySelector('#deploy-local-db').value,
        uploadSql: true,
        autoConfigEnv: document.querySelector('#deploy-auto-env').checked,
        includeVendor: document.querySelector('#deploy-include-vendor').checked,
        skipThumbsCache: document.querySelector('#deploy-skip-thumbs').checked,
        clearRemoteCache: document.querySelector('#deploy-clear-cache').checked,
        incremental: document.querySelector('#deploy-incremental').checked,
        gitOnly: document.querySelector('#deploy-git-only').checked,
        selectedFiles: (() => {
          const box = document.querySelector('#deploy-preview-box');
          if (!box || box.hidden) return null;
          const boxes = [...box.querySelectorAll('input[data-preview-file]')];
          return boxes.length ? boxes.filter(b => b.checked).map(b => b.dataset.previewFile) : null;
        })(),
        zipDeploy: document.querySelector('#deploy-zip-mode').checked,
        excludePatterns: document.querySelector('#deploy-excludes').value,
        concurrency: Number(document.querySelector('#deploy-concurrency').value) || 1
      }
    }));

    const panel = document.querySelector('#deploy-result-panel');
    const log = document.querySelector('#deploy-result-log');
    const openBtn = document.querySelector('#deploy-open-demo');
    panel.hidden = false;
    deployState.lastDemoUrl = res.demoUrl || '';
    openBtn.hidden = !deployState.lastDemoUrl;

    const importLine = res.dbImportResult
      ? `Đã nhập SQL vào DB Host (${res.dbImportResult.method}): ${res.dbImportResult.statements ? res.dbImportResult.statements + ' câu lệnh' : 'hoàn tất'}${res.dbImportResult.droppedTables ? ', đã xóa ' + res.dbImportResult.droppedTables + ' bảng cũ' : ''}.`
      : '';

    const skippedNote = res.skippedFiles ? ` (bỏ qua ${res.skippedFiles} tệp không đổi)` : '';
    const lines = [
      `Đã đẩy thành công ${res.uploadedFiles}/${res.totalFiles} tệp${skippedNote} (${((res.uploadedBytes ?? res.totalBytes) / 1024).toFixed(1)} KB) trong ${(res.durationMs / 1000).toFixed(1)}s.`,
      res.exportedSqlFile ? `File SQL export local: ${res.exportedSqlFile}` : 'Không export database.',
      importLine,
      res.remoteSqlPath ? `File SQL đã đẩy lên host: ${res.remoteSqlPath}` : ''
    ].filter(Boolean);

    log.replaceChildren(...lines.map(text => {
      const item = document.createElement('div');
      item.className = 'exec-log__item';
      const span = document.createElement('span');
      span.className = 'exec-log__note';
      span.textContent = text;
      item.append(span);
      return item;
    }));

    setDeployNotice(`Deploy hoàn tất! Đã đẩy ${res.uploadedFiles} tệp lên ${ftp.host}.`, false);
    showNotice('Đã đẩy dự án lên Host Demo thành công.');
  } catch (error) {
    setDeployNotice('Deploy thất bại: ' + error.message, true);
    showNotice(error.message, true);
  } finally {
    runBtn.disabled = false;
    syncDbBtn.disabled = false;
    abortBtn.hidden = true;
  }
});

document.querySelector('#deploy-sync-db-btn').addEventListener('click', async () => {
  const projectDir = document.querySelector('#deploy-project-path').value.trim();
  const localDbName = document.querySelector('#deploy-local-db').value;
  const ftp = readDeployFtpForm();
  if (!localDbName) { setDeployNotice('Vui lòng chọn Database Local cần xuất.', true); return; }
  if (!ftp.remoteDbName || !ftp.remoteDbUser) { setDeployNotice('Vui lòng nhập đầy đủ DB Name và DB User của Host Demo.', true); return; }

  let cleanTables = document.querySelector('#deploy-clean-db').checked;
  if (!cleanTables) {
    const dbChoice = await resolveRemoteDatabaseConflict(projectDir, ftp);
    if (dbChoice.action === 'cancel') { setDeployNotice('Đã hủy đồng bộ DB.', false); return; }
    if (dbChoice.action === 'other') {
      ftp.remoteDbName = dbChoice.dbName;
      document.querySelector('#deploy-db-name').value = dbChoice.dbName;
    }
    cleanTables = Boolean(dbChoice.cleanTables);
    document.querySelector('#deploy-clean-db').checked = cleanTables;
  }

  const progressBox = document.querySelector('#deploy-progress');
  const progressBar = document.querySelector('#deploy-progress-bar');
  const progressLabel = document.querySelector('#deploy-progress-label');
  progressBox.hidden = false;
  progressBar.value = 0;
  progressLabel.textContent = 'Đang xuất SQL local…';
  setDeployNotice('');

  const runBtn = document.querySelector('#deploy-run-btn');
  const syncDbBtn = document.querySelector('#deploy-sync-db-btn');
  runBtn.disabled = true;
  syncDbBtn.disabled = true;

  try {
    const res = await invokeData(() => window.api.deploySyncDb({
      projectDir,
      ftpConfig: ftp,
      dbConfig: {
        host: ftp.remoteDbHost,
        port: ftp.remoteDbPort,
        name: ftp.remoteDbName,
        user: ftp.remoteDbUser,
        pass: ftp.remoteDbPass
      },
      options: {
        localDbName,
        cleanTables,
        importMode: ftp.importMode
      }
    }));

    const panel = document.querySelector('#deploy-result-panel');
    const log = document.querySelector('#deploy-result-log');
    const openBtn = document.querySelector('#deploy-open-demo');
    panel.hidden = false;
    deployState.lastDemoUrl = res.demoUrl || '';
    openBtn.hidden = !deployState.lastDemoUrl;

    const imp = res.dbImportResult || {};
    const lines = [
      `Đã xuất database local "${localDbName}" -> ${res.exportedSqlFile}`,
      `Đã nhập vào DB Host "${ftp.remoteDbName}" (${imp.method || 'auto'}) trong ${(res.durationMs / 1000).toFixed(1)}s: ${imp.statements ? imp.statements + ' câu lệnh' : 'hoàn tất'}${imp.droppedTables ? ', đã xóa ' + imp.droppedTables + ' bảng cũ' : ''}.`
    ];

    log.replaceChildren(...lines.map(text => {
      const item = document.createElement('div');
      item.className = 'exec-log__item';
      const span = document.createElement('span');
      span.className = 'exec-log__note';
      span.textContent = text;
      item.append(span);
      return item;
    }));

    setDeployNotice(`Đã xuất và nhập xong database "${localDbName}" lên Host Demo!`, false);
    showNotice('Đã xuất & nhập SQL lên Host Demo thành công.');
  } catch (error) {
    setDeployNotice('Xuất & nhập DB thất bại: ' + error.message, true);
    showNotice(error.message, true);
  } finally {
    runBtn.disabled = false;
    syncDbBtn.disabled = false;
  }
});

document.querySelector('#deploy-open-demo').addEventListener('click', () => {
  if (deployState.lastDemoUrl) request(() => window.api.openUrl(deployState.lastDemoUrl));
});

window.api.onDeployProgress(progress => {
  const box = document.querySelector('#deploy-progress');
  const bar = document.querySelector('#deploy-progress-bar');
  const label = document.querySelector('#deploy-progress-label');
  box.hidden = false;
  if (typeof progress.percent === 'number') bar.value = progress.percent;
  if (progress.message) label.textContent = progress.message;
});

const remoteBrowserState = {
  cwd: '/public_html',
  createKind: 'dir'
};

function joinRemotePosix(base, name) {
  const cleanBase = (base || '/').replace(/\/+$/, '') || '/';
  return cleanBase === '/' ? `/${name}` : `${cleanBase}/${name}`;
}

function parentRemotePosix(dir) {
  const clean = (dir || '/').replace(/\/+$/, '') || '/';
  if (clean === '/') return '/';
  const idx = clean.lastIndexOf('/');
  return idx <= 0 ? '/' : clean.slice(0, idx);
}

async function loadRemoteDirectory(targetDir) {
  const ftp = readDeployFtpForm();
  if (!ftp.host || !ftp.user) {
    setDeployNotice('Vui lòng nhập đầy đủ FTP Host và FTP User trước khi duyệt host.', true);
    return;
  }
  const browser = document.querySelector('#deploy-remote-browser');
  const tbody = document.querySelector('#deploy-remote-tbody');
  const cwdInput = document.querySelector('#deploy-remote-cwd');
  browser.hidden = false;
  setDeployNotice(`Đang tải thư mục ${targetDir}…`, false);

  try {
    const res = await invokeData(() => window.api.deployRemoteList(ftp, targetDir));
    remoteBrowserState.cwd = res.currentPath || targetDir;
    cwdInput.value = remoteBrowserState.cwd;
    setDeployNotice('');

    if (!res.entries?.length) {
      const tr = document.createElement('tr');
      tr.className = 'data-table__row';
      const td = document.createElement('td');
      td.className = 'data-table__cell';
      td.colSpan = 4;
      td.textContent = 'Thư mục trống.';
      tr.append(td);
      tbody.replaceChildren(tr);
      return;
    }

    const rows = res.entries.map(entry => {
      const tr = document.createElement('tr');
      tr.className = 'data-table__row';
      const fullPath = joinRemotePosix(remoteBrowserState.cwd, entry.name);

      const nameTd = document.createElement('td');
      nameTd.className = 'data-table__cell';
      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'button button--quiet button--compact';
      nameBtn.textContent = `${entry.isDirectory ? '📁' : '📄'} ${entry.name}`;
      if (entry.isDirectory) {
        nameBtn.addEventListener('click', () => loadRemoteDirectory(fullPath));
      }
      nameTd.append(nameBtn);

      const sizeTd = document.createElement('td');
      sizeTd.className = 'data-table__cell';
      sizeTd.textContent = entry.isDirectory ? '—' : `${(entry.size / 1024).toFixed(1)} KB`;

      const dateTd = document.createElement('td');
      dateTd.className = 'data-table__cell';
      dateTd.textContent = entry.modified || '—';

      const actTd = document.createElement('td');
      actTd.className = 'data-table__cell';
      const actWrap = document.createElement('div');
      actWrap.className = 'inline-create';

      if (entry.isDirectory) {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'button button--compact';
        useBtn.textContent = 'Chọn đích';
        useBtn.addEventListener('click', () => {
          document.querySelector('#deploy-remote-path').value = fullPath;
          setDeployNotice(`Đã chọn thư mục upload: ${fullPath}`, false);
        });
        actWrap.append(useBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'button button--compact button--danger';
      delBtn.textContent = 'Xóa';
      delBtn.addEventListener('click', async () => {
        try {
          await invokeData(() => window.api.deployRemoteDelete(ftp, fullPath, entry.isDirectory));
          setDeployNotice(`Đã xóa ${fullPath}`, false);
          await loadRemoteDirectory(remoteBrowserState.cwd);
        } catch (error) {
          setDeployNotice('Không xóa được (thư mục phải rỗng nếu là folder): ' + error.message, true);
        }
      });
      actWrap.append(delBtn);
      actTd.append(actWrap);

      tr.append(nameTd, sizeTd, dateTd, actTd);
      return tr;
    });
    tbody.replaceChildren(...rows);
  } catch (error) {
    setDeployNotice('Lỗi duyệt thư mục FTP: ' + error.message, true);
  }
}

document.querySelector('#deploy-browse-remote-btn').addEventListener('click', () => {
  const startPath = document.querySelector('#deploy-remote-path').value.trim() || '/public_html';
  loadRemoteDirectory(startPath);
});

document.querySelector('#deploy-scan-domains-btn').addEventListener('click', async () => {
  const ftp = readDeployFtpForm();
  if (!ftp.host || !ftp.user) {
    setDeployNotice('Vui lòng nhập FTP Host và FTP User trước khi quét domain.', true);
    return;
  }
  const browser = document.querySelector('#deploy-remote-browser');
  const chipsWrap = document.querySelector('#deploy-domain-chips');
  browser.hidden = false;
  setDeployNotice('Đang quét danh sách domain & thư mục web trên host…', false);
  try {
    const targets = await invokeData(() => window.api.deployRemoteScanDomains(ftp)) || [];
    if (!targets.length) {
      chipsWrap.hidden = true;
      setDeployNotice('Không tìm thấy thư mục domain nào, hãy dùng trình duyệt FTP bên dưới để chọn thư mục.', false);
      await loadRemoteDirectory('/');
      return;
    }
    chipsWrap.hidden = false;
    const nodes = targets.map(t => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = `${t.label} (${t.path})`;
      btn.addEventListener('click', async () => {
        document.querySelector('#deploy-remote-path').value = t.path;
        if (t.suggestedUrl) {
          document.querySelector('#deploy-demo-url').value = t.suggestedUrl;
        }
        setDeployNotice(`Đã chọn đích upload: ${t.path}`, false);
        await loadRemoteDirectory(t.path);
      });
      return btn;
    });
    chipsWrap.replaceChildren(...nodes);
    setDeployNotice(`Tìm thấy ${targets.length} thư mục/domain có thể chọn làm đích upload.`, false);
    await loadRemoteDirectory(targets[0].path);
  } catch (error) {
    setDeployNotice('Lỗi quét domain: ' + error.message, true);
  }
});

document.querySelector('#deploy-remote-up').addEventListener('click', () => {
  loadRemoteDirectory(parentRemotePosix(remoteBrowserState.cwd));
});
document.querySelector('#deploy-remote-pub').addEventListener('click', () => {
  loadRemoteDirectory('/public_html');
});
document.querySelector('#deploy-remote-refresh').addEventListener('click', () => {
  loadRemoteDirectory(remoteBrowserState.cwd);
});
document.querySelector('#deploy-remote-go').addEventListener('click', () => {
  loadRemoteDirectory(document.querySelector('#deploy-remote-cwd').value.trim() || '/');
});
document.querySelector('#deploy-remote-cwd').addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    loadRemoteDirectory(event.target.value.trim() || '/');
  }
});
document.querySelector('#deploy-remote-use-cwd').addEventListener('click', () => {
  document.querySelector('#deploy-remote-path').value = remoteBrowserState.cwd;
  setDeployNotice(`Đã chọn thư mục upload: ${remoteBrowserState.cwd}`, false);
});

function openRemoteCreateBox(kind) {
  remoteBrowserState.createKind = kind;
  const box = document.querySelector('#deploy-remote-create-box');
  const input = document.querySelector('#deploy-remote-create-name');
  box.hidden = false;
  input.value = '';
  input.placeholder = kind === 'dir' ? 'Nhập tên thư mục mới (vd: demo)…' : 'Nhập tên tệp mới (vd: test.php, .htaccess)…';
  input.focus();
}

document.querySelector('#deploy-remote-mkdir-btn').addEventListener('click', () => openRemoteCreateBox('dir'));
document.querySelector('#deploy-remote-mkfile-btn').addEventListener('click', () => openRemoteCreateBox('file'));
document.querySelector('#deploy-remote-create-cancel').addEventListener('click', () => {
  document.querySelector('#deploy-remote-create-box').hidden = true;
});
document.querySelector('#deploy-remote-create-confirm').addEventListener('click', async () => {
  const ftp = readDeployFtpForm();
  const name = document.querySelector('#deploy-remote-create-name').value.trim();
  if (!name) return;
  try {
    if (remoteBrowserState.createKind === 'dir') {
      await invokeData(() => window.api.deployRemoteMkdir(ftp, remoteBrowserState.cwd, name));
      setDeployNotice(`Đã tạo thư mục "${name}" trong ${remoteBrowserState.cwd}.`, false);
    } else {
      await invokeData(() => window.api.deployRemoteMkfile(ftp, remoteBrowserState.cwd, name, ''));
      setDeployNotice(`Đã tạo tệp "${name}" trong ${remoteBrowserState.cwd}.`, false);
    }
    document.querySelector('#deploy-remote-create-box').hidden = true;
    await loadRemoteDirectory(remoteBrowserState.cwd);
  } catch (error) {
    setDeployNotice('Lỗi tạo mới trên host: ' + error.message, true);
  }
});
