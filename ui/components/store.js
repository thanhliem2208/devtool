const mystack = window.MyStack || (window.MyStack = {});

mystack.state = {
  current: null,
  activeView: 'dashboard',
  selectedSiteDetail: '',
  pending: false,
  databases: [],
  databasesDetailed: [],
  pinnedSites: new Set(),
  selectedProjectNames: new Set(),
  logPaused: false,
  logSource: '',
  logLines: [],
  logRead: 0,
  logReading: false,
  logMessage: '',
  labels: {
    running: 'Đang chạy',
    stopped: 'Đã dừng',
    starting: 'Đang khởi động',
    stopping: 'Đang dừng',
    error: 'Lỗi',
    missing: 'Chưa có'
  }
};

try {
  const savedPins = JSON.parse(localStorage.getItem('mystack:pinned-sites') || '[]');
  if (Array.isArray(savedPins)) mystack.state.pinnedSites = new Set(savedPins);
} catch {}

mystack.savePinnedSites = () => {
  try {
    localStorage.setItem('mystack:pinned-sites', JSON.stringify([...mystack.state.pinnedSites]));
  } catch {}
};

mystack.showNotice = (message, error = false) => {
  const el = document.querySelector('#notice');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
  el.classList.toggle('notice--error', Boolean(error));
};

mystack.formatBytes = bytes => {
  const num = Number(bytes || 0);
  if (num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  const val = num / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
};

mystack.formatUptime = seconds => {
  const sec = Math.max(0, Math.floor(Number(seconds || 0)));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ${min % 60}m`;
  const days = Math.floor(hr / 24);
  return `${days}d ${hr % 24}h`;
};

mystack.timeAgo = iso => {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return 'Vừa xong';
  if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
  return new Date(ts).toLocaleDateString('vi-VN');
};

mystack.searchText = value => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐ]/g, 'd')
  .toLowerCase();

mystack.makeEl = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
};

mystack.button = (label, action, disabled = false, variant = '') => {
  const item = document.createElement('button');
  item.className = 'button' + (variant ? ' button--' + variant : '');
  item.type = 'button';
  item.textContent = label;
  item.disabled = Boolean(disabled);
  if (typeof action === 'function') item.addEventListener('click', action);
  return item;
};

mystack.invokeData = async action => {
  try {
    const result = await action();
    if (!result || !result.ok) {
      mystack.showNotice(result?.error || 'Thao tác thất bại.', true);
      mystack.toast?.(result?.error || 'Thao tác thất bại.', 'error');
      return null;
    }
    return result.data;
  } catch (err) {
    mystack.showNotice(err.message, true);
    mystack.toast?.(err.message, 'error');
    return null;
  }
};

mystack.request = async (action, success) => {
  const data = await mystack.invokeData(action);
  if (data !== null) {
    if (success) {
      mystack.showNotice(success, false);
      mystack.toast?.(success, 'success');
    }
  }
  return data;
};

mystack.mutate = async (action, message) => {
  mystack.state.pending = true;
  mystack.showNotice('');
  try {
    const result = await action();
    if (!result || !result.ok) {
      mystack.showNotice(result?.error || 'Thao tác thất bại.', true);
      mystack.toast?.(result?.error || 'Thao tác thất bại.', 'error');
      return null;
    }
    const fresh = await window.api.state();
    if (fresh?.ok) mystack.renderAll?.(fresh.data);
    if (message) {
      mystack.showNotice(message, false);
      mystack.toast?.(message, 'success');
    }
    return result.data;
  } catch (err) {
    mystack.showNotice(err.message, true);
    mystack.toast?.(err.message, 'error');
    return null;
  } finally {
    mystack.state.pending = false;
  }
};

mystack.applyTheme = theme => {
  const root = document.documentElement;
  let effective = theme || 'dark';
  if (effective === 'system') {
    effective = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  root.setAttribute('data-theme', effective);
  const toggleBtn = document.querySelector('#theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.textContent = effective === 'light' ? '☾' : '☀';
    toggleBtn.title = effective === 'light' ? 'Chuyển Dark Mode' : 'Chuyển Light Mode';
  }
};

mystack.applyCompact = enabled => {
  document.documentElement.setAttribute('data-compact', enabled ? 'true' : 'false');
};

mystack.applySidebarCollapsed = collapsed => {
  document.body.setAttribute('data-sidebar', collapsed ? 'collapsed' : 'expanded');
  const toggle = document.querySelector('#sidebar-collapse-btn');
  if (toggle) {
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.title = collapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar';
    toggle.textContent = collapsed ? '»' : '«';
  }
};

mystack.askAi = prompt => {
  if (!prompt) return;
  if (typeof mystack.modules?.assistant?.ask === 'function') {
    mystack.modules.assistant.ask(prompt);
  }
};

mystack.modules = mystack.modules || {};
