const list = document.querySelector('#service-list');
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
  if (name === 'logs') loadLogs();
}

function render(data) {
  currentState = data;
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
  updateControls();
}

function updateControls() {
  const disabled = pending || currentState?.busy;
  for (const id of ['start-all', 'stop-all', 'save-settings']) document.getElementById(id).disabled = !!disabled;
}

function fillSettings() {
  if (!currentState) return;
  const settings = currentState.settings;
  for (const name of ['apachePort', 'mysqlPort', 'tld']) settingsForm.elements[name].value = settings[name];
  for (const name of ['closeToTray', 'startMinimized']) settingsForm.elements[name].checked = settings[name];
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
document.querySelector('#refresh-logs').addEventListener('click', loadLogs);
logSelect.addEventListener('change', loadLogs);
document.querySelector('#open-logs').addEventListener('click', () => request(() => window.api.openPath('logs')));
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
    apachePort: Number(form.get('apachePort')), mysqlPort: Number(form.get('mysqlPort')),
    tld: form.get('tld'), phpRuntime: form.get('phpRuntime'),
    closeToTray: form.get('closeToTray') === 'on', startMinimized: form.get('startMinimized') === 'on'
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
setInterval(() => { if (activeView === 'logs' && !document.hidden) loadLogs(); }, 2000);
request(() => window.api.state()).then(data => { if (data) { render(data); fillSettings(); } });
