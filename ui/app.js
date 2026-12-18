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
  if (name === 'logs') loadLogs();
}

function serviceMeta(service, settings) {
  if (service.id === 'apache') return { mark: 'AP', kindClass: 'server', cardClass: 'server', port: 'HTTP :' + settings.apachePort + ' · HTTPS :' + settings.apacheSslPort, tags: ['mod_fcgid', settings.httpsAllSites ? 'SSL All' : 'VirtualHost'] };
  if (service.id === 'mariadb') return { mark: 'DB', kindClass: 'database', cardClass: 'database', port: 'TCP :' + settings.mysqlPort, tags: [settings.databaseServer === 'mariadb' ? 'Mặc định' : 'Phụ', 'InnoDB'] };
  if (service.id === 'mysql') return { mark: 'MY', kindClass: 'database', cardClass: 'database', port: 'TCP :' + settings.mysqlPort, tags: [settings.databaseServer === 'mysql' ? 'Mặc định' : 'Thay thế', 'MySQL 8'] };
  if (service.id === 'mailpit') return { mark: 'MP', kindClass: 'server', cardClass: 'mail', port: 'SMTP :1025 · Web :8025', tags: ['Hộp thư cục bộ'] };
  return { mark: service.id.slice(0, 2).toUpperCase(), kindClass: 'runtime', cardClass: 'mail', port: 'Dịch vụ nền', tags: [] };
}

function render(data) {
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
      const pickPathBtn = button('Đổi đường dẫn', async () => {
        const picked = await request(() => window.api.pickFolder());
        if (!picked) return;
        await mutate(() => window.api.setSite({ name: site.name, path: picked.path, php: php.value, docroot: docroot.value.trim(), ...(data.settings.httpsAllSites ? {} : { https: https.checked }), enabled: isEnabled }), 'Đã đổi đường dẫn cho ' + site.name);
      }, false, 'quiet');
      actionsCell.append(toggleBtn);
      if (isEnabled) actionsCell.append(openBtn);
      actionsCell.append(termBtn, saveBtn, folderBtn, pickPathBtn);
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
        const apache = currentState?.services.find(s => s.id === 'apache');
        if (apache?.state === 'running') await mutate(() => window.api.restart('apache'), 'Đã tải lại Apache.');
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
    const dbName = dbNameInput.value.trim();
    if (dbMode !== 'none' && !dbName) { showNotice('Hãy nhập tên database.', true); return; }
    const autoSync = document.querySelector('#scaffold-autosync').checked;
    const access = computeAccess();
    const payload = {
      parent,
      projectName,
      sourceType,
      sourcePath,
      speedMode: speedModeSelect.value,
      overwrite: document.querySelector('#scaffold-overwrite').checked,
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
        const apache = currentState?.services.find(s => s.id === 'apache');
        if (apache?.state === 'running') await mutate(() => window.api.restart('apache'), 'Đã tải lại Apache.');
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
document.querySelector('#database-create').addEventListener('submit', async event => { event.preventDefault(); const input = document.querySelector('#database-name'); const result = await mutate(() => window.api.createDatabase(input.value.trim()), 'Đã tạo database.'); if (result !== undefined) { input.value = ''; loadDatabases(); } });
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
settingsForm.addEventListener('submit', async event => {
  event.preventDefault();
  const form = new FormData(settingsForm);
  const data = await mutate(() => window.api.setSettings({
    apachePort: Number(form.get('apachePort')), apacheSslPort: Number(form.get('apacheSslPort')), mysqlPort: Number(form.get('mysqlPort')), databaseServer: form.get('databaseServer'), mysqlVersion: form.get('mysqlVersion') || 'mysql84',
    tld: form.get('tld'), phpRuntime: form.get('phpRuntime'),
    autostart: form.getAll('autostart'),
    closeToTray: form.get('closeToTray') === 'on', startMinimized: form.get('startMinimized') === 'on', launchAtLogin: form.get('launchAtLogin') === 'on', httpsAllSites: form.get('httpsAllSites') === 'on'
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
setInterval(() => { if (activeView === 'logs' && !document.hidden) loadLogs(); }, 2000);
request(() => window.api.state()).then(data => { if (data) { render(data); fillSettings(); } });
