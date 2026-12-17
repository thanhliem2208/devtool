const list = document.querySelector('#service-list');
const siteList = document.querySelector('#site-list');
const notice = document.querySelector('#notice');
const logSelect = document.querySelector('#logs-service');
const settingsForm = document.querySelector('#settings-form');
const installDialog = document.querySelector('#install-dialog');
const labels = { running: 'Đang chạy', stopped: 'Đã dừng', starting: 'Đang khởi động', stopping: 'Đang dừng', error: 'Lỗi', missing: 'Chưa có' };
let currentState;
let activeView = 'services';
let selectedInstall;
let pending = false;
let rowsSignature = '';
let logSignature = '';
let sitesSignature = '';
let databases = [];

function showNotice(message, error = false) {
  notice.hidden = !message;
  notice.textContent = message || '';
  notice.classList.toggle('notice--error', error);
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

function button(label, action, disabled = false) {
  const element = document.createElement('button');
  element.className = 'service-row__action';
  element.type = 'button';
  element.textContent = label;
  element.disabled = disabled;
  element.addEventListener('click', action);
  return element;
}

function showView(name) {
  activeView = name;
  document.querySelectorAll('.app-view').forEach(panel => { panel.hidden = panel.id !== 'view-' + name; });
  document.querySelectorAll('.app-nav__button').forEach(item => {
    item.classList.toggle('app-nav__button--active', item.dataset.view === name);
    if (item.dataset.view === name) { item.setAttribute('aria-current', 'page'); document.querySelector('#page-title').textContent = item.textContent; }
    else item.removeAttribute('aria-current');
  });
  if (name === 'settings') fillSettings();
  if (name === 'sites') renderSites();
  if (name === 'tools') renderTools();
  if (name === 'databases') loadDatabases();
  if (name === 'logs') loadLogs();
}

function render(data) {
  if (currentState && currentState.settings.databaseServer !== data.settings.databaseServer) {
    databases = [];
    renderDatabases();
    document.querySelector('#databases-summary').textContent = 'Khởi động máy chủ đã chọn và bấm Tải lại.';
  }
  currentState = data;
  document.querySelector('#database-server-value').textContent = data.settings.databaseServer === 'mysql' ? 'MySQL' : 'MariaDB';
  const signature = JSON.stringify([data.services, data.busy, pending]);
  if (signature !== rowsSignature) {
    rowsSignature = signature;
    const disabled = data.busy || pending;
    const runnable = data.services.filter(service => service.type === 'service');
    document.querySelector('#service-summary').textContent = runnable.filter(service => service.state === 'running').length + '/' + runnable.length + ' dịch vụ đang chạy';
    list.replaceChildren(...data.services.map(service => {
      const row = document.createElement('article'); row.className = 'service-row';
      const status = document.createElement('span'); status.className = 'service-row__status service-row__status--' + service.state; status.setAttribute('aria-hidden', 'true');
      const content = document.createElement('div'); content.className = 'service-row__content';
      const title = document.createElement('h3'); title.className = 'service-row__title'; title.textContent = service.name;
      const meta = document.createElement('p'); meta.className = 'service-row__meta';
      meta.textContent = (service.type === 'service' ? 'Dịch vụ' : 'Thành phần hỗ trợ') + ' · ' + (service.installed ? service.type === 'service' ? labels[service.state] || service.state : 'Đã cài' : 'Chưa cài');
      content.append(title, meta);
      const actions = document.createElement('div'); actions.className = 'service-row__actions';
      if (!service.installed) actions.append(button('Cài ZIP / Link', () => { selectedInstall = service.id; document.querySelector('#install-title').textContent = 'Cài ' + service.name; installDialog.showModal(); }, disabled));
      if (service.type === 'service' && service.installed) {
        actions.append(button('Chạy', () => mutate(() => window.api.start(service.id), 'Đã khởi động ' + service.name), disabled || service.state === 'running'));
        actions.append(button('Dừng', () => mutate(() => window.api.stop(service.id), 'Đã dừng ' + service.name), disabled || service.state !== 'running'));
        actions.append(button('Khởi động lại', () => mutate(() => window.api.restart(service.id), 'Đã khởi động lại ' + service.name), disabled || service.state !== 'running'));
      }
      actions.append(button('Log', () => { showView('logs'); logSelect.value = service.id; loadLogs(); }));
      row.append(status, content, actions); return row;
    }));
    const selected = logSelect.value;
    logSelect.replaceChildren(...data.services.map(service => {
      const option = document.createElement('option'); option.className = 'field-option'; option.value = service.id; option.textContent = service.name; return option;
    }));
    if (selected) logSelect.value = selected;
  }
  document.querySelector('#registry-errors').textContent = data.registryErrors.map(error => error.file + ': ' + error.error).join('\n');
  renderSites(data);
  updateControls();
}

function renderSites(data = currentState) {
  if (!data || !siteList) return;
  const sites = data.sites || [];
  const runtimes = data.services.filter(item => item.kind === 'php');
  document.querySelector('#sites-summary').textContent = sites.length + ' site · ' + (data.hosts || []).filter(item => item.status === 'ready').length + '/' + sites.length + ' hosts sẵn sàng';
  document.querySelector('#sites-restart').hidden = !data.apacheNeedsRestart;
  const error = document.querySelector('#sites-error');
  error.textContent = [data.siteError, data.hostsError].filter(Boolean).join('\n'); error.hidden = !error.textContent;
  document.querySelector('#sites-empty').hidden = !!sites.length || !!data.siteError;
  document.querySelector('#sites-table-wrap').hidden = !sites.length;
  const signature = JSON.stringify([sites, runtimes.map(item => [item.id, item.name, item.installed]), data.settings.phpRuntime, data.settings.apachePort, data.settings.apacheSslPort, data.settings.httpsAllSites]);
  if (sitesSignature !== signature) {
    sitesSignature = signature;
  siteList.replaceChildren(...sites.map(site => {
    const row = document.createElement('tr'); row.className = 'site-row'; row.dataset.name = site.name;
    const content = document.createElement('td'); content.className = 'sites-table__cell';
    const title = document.createElement('h3'); title.className = 'site-row__title'; title.textContent = site.name;
    const meta = document.createElement('p'); meta.className = 'site-row__meta'; meta.textContent = site.type + ' · ' + site.host;
    const status = document.createElement('p'); status.className = 'site-row__status';
    content.append(title, meta, status);
    const phpCell = document.createElement('td'); phpCell.className = 'sites-table__cell';
    const php = document.createElement('select'); php.className = 'field-control'; php.setAttribute('aria-label', 'PHP cho ' + site.name);
    const defaultOption = document.createElement('option'); defaultOption.className = 'field-option'; defaultOption.value = ''; defaultOption.textContent = 'Mặc định (' + data.settings.phpRuntime + ')'; php.append(defaultOption);
    runtimes.forEach(runtime => { const option = document.createElement('option'); option.className = 'field-option'; option.value = runtime.id; option.textContent = runtime.name + (runtime.installed ? '' : ' · chưa cài'); option.disabled = !runtime.installed; php.append(option); });
    if (site.phpOverride && !runtimes.some(item => item.id === site.phpOverride)) { const option = document.createElement('option'); option.className = 'field-option'; option.value = site.phpOverride; option.textContent = site.phpOverride + ' · không có manifest'; option.disabled = true; php.append(option); }
    php.value = site.phpOverride;
    phpCell.append(php);
    const docrootCell = document.createElement('td'); docrootCell.className = 'sites-table__cell';
    const docroot = document.createElement('input'); docroot.className = 'field-control'; docroot.value = site.docrootOverride; docroot.placeholder = 'Tự nhận diện'; docroot.setAttribute('aria-label', 'Document root cho ' + site.name);
    const path = document.createElement('p'); path.className = 'site-row__path'; path.textContent = site.docroot;
    docrootCell.append(docroot, path);
    const sslCell = document.createElement('td'); sslCell.className = 'sites-table__cell';
    const httpsLabel = document.createElement('label'); httpsLabel.className = 'field-check';
    const https = document.createElement('input'); https.className = 'field-check__input'; https.type = 'checkbox'; https.checked = site.https;
    https.disabled = data.settings.httpsAllSites;
    https.setAttribute('aria-label', 'HTTPS cho ' + site.name);
    const httpsText = document.createElement('span'); httpsText.className = 'site-row__https-label'; httpsText.textContent = data.settings.httpsAllSites ? 'Theo Apache' : 'HTTPS';
    httpsLabel.append(https, httpsText); sslCell.append(httpsLabel);
    const actionsCell = document.createElement('td'); actionsCell.className = 'sites-table__cell';
    const actions = document.createElement('div'); actions.className = 'site-row__actions';
    const save = button('Lưu', () => { const value = { name: site.name, php: php.value, docroot: docroot.value.trim() }; if (!data.settings.httpsAllSites) value.https = https.checked; mutate(() => window.api.setSite(value), 'Đã lưu cấu hình ' + site.name + '. Khởi động lại Apache nếu đang chạy.'); });
    const open = button('Mở site', () => request(() => window.api.openUrl((site.https ? 'https://' : 'http://') + site.host + ':' + (site.https ? data.settings.apacheSslPort : data.settings.apachePort))));
    const folder = button('Thư mục', () => request(() => window.api.openSite(site.name)));
    actions.append(save, open, folder); actionsCell.append(actions); row.append(content, phpCell, docrootCell, sslCell, actionsCell); return row;
  }));
  }
  for (const row of siteList.children) {
    const site = sites.find(item => item.name === row.dataset.name);
    const status = data.hosts.find(item => item.host === site.host)?.status;
    const warnings = [status === 'ready' ? 'Hosts sẵn sàng' : status === 'conflict' ? 'Hosts xung đột: kiểm tra dòng ngoài block MyStack' : 'Cần đồng bộ hosts'];
    if (!runtimes.some(item => item.id === site.php && item.installed)) warnings.push('Chưa cài PHP: ' + site.php);
    row.querySelector('.site-row__status').textContent = warnings.join(' · ');
    row.querySelector('.site-row__status').classList.toggle('site-row__status--warning', status !== 'ready' || warnings.length > 1);
  }
}

function renderTools(data = currentState) {
  if (!data) return;
  const select = document.querySelector('#terminal-site');
  const selected = select.value;
  select.replaceChildren(...(data.sites || []).map(site => { const option = document.createElement('option'); option.className = 'field-option'; option.value = site.name; option.textContent = site.name + ' · ' + site.php; return option; }));
  if (selected) select.value = selected;
}

async function loadDatabases() {
  const result = await request(() => window.api.databases());
  if (!result) return;
  databases = result;
  renderDatabases();
}

function renderDatabases() {
  const list = document.querySelector('#database-list');
  list.replaceChildren(...databases.map(name => {
    const row = document.createElement('article'); row.className = 'database-row';
    const title = document.createElement('h3'); title.className = 'database-row__title'; title.textContent = name;
    const actions = document.createElement('div'); actions.className = 'database-row__actions';
    const backup = button('Backup', async () => { const result = await mutate(() => window.api.backupDatabase(name), 'Đã backup ' + name + '.'); if (result?.file) showNotice('Đã lưu ' + result.file); });
    const restore = button('Restore', () => mutate(() => window.api.restoreDatabase(name), 'Đã restore ' + name + '.'));
    const drop = button('Xóa', async () => { const confirmation = window.prompt('Nhập lại tên database để xác nhận:', ''); if (confirmation !== null) { await mutate(() => window.api.dropDatabase(name, confirmation), 'Đã xóa ' + name + '.'); loadDatabases(); } });
    actions.append(backup, restore, drop); row.append(title, actions); return row;
  }));
  const server = currentState?.settings.databaseServer === 'mysql' ? 'MySQL' : 'MariaDB';
  document.querySelector('#database-server-value').textContent = server;
  document.querySelector('#databases-summary').textContent = databases.length + ' database trên ' + server;
}

function updateControls() {
  const disabled = pending || currentState?.busy;
  for (const id of ['start-all', 'stop-all', 'save-settings', 'sync-hosts', 'trust-ca']) document.getElementById(id).disabled = !!disabled;
  const apache = currentState?.services.find(item => item.id === 'apache');
  document.querySelector('#restart-apache').disabled = !!disabled || !apache?.installed || !!currentState?.siteError;
  document.querySelector('#restart-apache').textContent = apache?.state === 'running' ? 'Khởi động lại Apache' : 'Khởi động Apache';
  siteList.querySelectorAll('.field-control, .field-check__input, .service-row__action').forEach(element => { element.disabled = !!disabled; });
  siteList.querySelectorAll('.field-check__input').forEach(element => { element.disabled = !!disabled || !!currentState?.settings.httpsAllSites; });
}

function fillSettings() {
  if (!currentState) return;
  const settings = currentState.settings;
  for (const name of ['apachePort', 'apacheSslPort', 'mysqlPort', 'tld', 'databaseServer']) settingsForm.elements[name].value = settings[name];
  for (const name of ['closeToTray', 'startMinimized', 'httpsAllSites']) settingsForm.elements[name].checked = settings[name];
  settingsForm.elements.phpRuntime.replaceChildren(...currentState.services.filter(service => service.kind === 'php').map(service => {
    const option = document.createElement('option'); option.className = 'field-option'; option.value = service.id; option.textContent = service.name; return option;
  }));
  settingsForm.elements.phpRuntime.value = settings.phpRuntime;
}

async function loadLogs() {
  if (!logSelect.value) return;
  const id = logSelect.value;
  const result = await request(() => window.api.logs(id, 100));
  if (!result || logSelect.value !== id) return;
  const text = result.join('\n') || 'Chưa có log cho thành phần này.';
  if (text !== logSignature) { logSignature = text; document.querySelector('#log-panel').textContent = text; }
}

async function install(url) {
  installDialog.close();
  document.querySelector('#install-progress').hidden = false;
  try {
    const data = await mutate(() => window.api.install(selectedInstall, url));
    showNotice(data === null ? 'Đã hủy cài đặt.' : data ? data.warning || 'Đã cài thành phần.' : notice.textContent, data === undefined);
  } finally { document.querySelector('#install-progress').hidden = true; }
}

document.querySelectorAll('.app-nav__button').forEach(item => item.addEventListener('click', () => showView(item.dataset.view)));
document.querySelector('#start-all').addEventListener('click', () => mutate(() => window.api.startAll(), 'Đã chạy các dịch vụ.'));
document.querySelector('#stop-all').addEventListener('click', () => mutate(() => window.api.stopAll(), 'Đã dừng các dịch vụ.'));
document.querySelector('#sync-hosts').addEventListener('click', () => mutate(() => window.api.syncHosts(), 'Đã đồng bộ hosts.'));
document.querySelector('#trust-ca').addEventListener('click', () => mutate(() => window.api.trustCA(), 'Đã nhập CA vào kho tin cậy của tài khoản Windows. Khởi động lại trình duyệt.'));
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
    apachePort: Number(form.get('apachePort')), apacheSslPort: Number(form.get('apacheSslPort')), mysqlPort: Number(form.get('mysqlPort')), databaseServer: form.get('databaseServer'),
    tld: form.get('tld'), phpRuntime: form.get('phpRuntime'),
    closeToTray: form.get('closeToTray') === 'on', startMinimized: form.get('startMinimized') === 'on', httpsAllSites: form.get('httpsAllSites') === 'on'
  }), 'Đã lưu cài đặt.');
  if (data) fillSettings();
});
window.api.onStatus(render);
window.api.onNotice(message => showNotice(message, true));
window.api.onProgress(progress => {
  const bar = document.querySelector('#progress-bar');
  document.querySelector('#progress-label').textContent = progress.id + ': ' + ({ download: 'Đang tải ZIP', extract: 'Đang giải nén', done: 'Đã cài' }[progress.stage] || progress.stage);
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
