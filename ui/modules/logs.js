(() => {
  const mystack = window.MyStack;
  let timer = null;

  function renderLogLines() {
    const panel = document.querySelector('#log-panel');
    const countEl = document.querySelector('#log-count');
    const copyBtn = document.querySelector('#log-copy');
    if (!panel) return;
    const query = (document.querySelector('#log-filter')?.value || '').trim().toLowerCase();
    const level = document.querySelector('#log-level')?.value || 'all';
    const filtered = mystack.state.logLines.filter(line => {
      if (query && !line.toLowerCase().includes(query)) return false;
      if (level === 'error' && !/error|fatal|exception|fail|errno/i.test(line)) return false;
      if (level === 'warning' && !/warn|notice|deprecated/i.test(line)) return false;
      return true;
    });
    if (!filtered.length) {
      panel.textContent = mystack.state.logMessage || 'Chưa có log.';
    } else {
      panel.textContent = filtered.join('\n');
      panel.scrollTop = panel.scrollHeight;
    }
    if (countEl) countEl.textContent = `${filtered.length} dòng`;
    if (copyBtn) copyBtn.disabled = !filtered.length;
  }

  async function loadLogs() {
    const select = document.querySelector('#logs-service');
    if (!select || !select.value) return;
    if (mystack.state.logReading) return;
    mystack.state.logReading = true;
    const limit = Number(document.querySelector('#log-limit')?.value || 100);
    const id = select.value;
    mystack.state.logSource = id;
    try {
      const res = await window.api.logs(id, limit);
      if (res?.ok) {
        mystack.state.logLines = Array.isArray(res.data) ? res.data : [];
        mystack.state.logMessage = '';
      } else {
        mystack.state.logLines = [];
        mystack.state.logMessage = res?.error || 'Không đọc được log.';
      }
      renderLogLines();
    } finally {
      mystack.state.logReading = false;
    }
  }

  function populateServices(data) {
    const select = document.querySelector('#logs-service');
    if (!select || !data?.services) return;
    if (!data.services.length) {
      const opt = mystack.makeEl('option', 'field__option', '-- Chưa có dịch vụ --');
      opt.value = '';
      opt.disabled = true;
      opt.selected = true;
      select.replaceChildren(opt);
      return;
    }
    const prev = select.value;
    select.replaceChildren(...data.services.map(s => {
      const opt = mystack.makeEl('option', 'field__option', s.name);
      opt.value = s.id;
      return opt;
    }));
    if (data.services.some(s => s.id === prev)) select.value = prev;
  }

  function syncPolling() {
    if (timer) { clearInterval(timer); timer = null; }
    if (mystack.state.activeView === 'logs' && !mystack.state.logPaused && !document.hidden) {
      timer = setInterval(loadLogs, 3000);
    }
  }

  function openFor(serviceId) {
    const select = document.querySelector('#logs-service');
    if (select) select.value = serviceId;
    mystack.showView('logs');
    loadLogs();
  }

  function init() {
    document.querySelector('#logs-service')?.addEventListener('change', loadLogs);
    document.querySelector('#log-filter')?.addEventListener('input', renderLogLines);
    document.querySelector('#log-level')?.addEventListener('change', renderLogLines);
    document.querySelector('#log-limit')?.addEventListener('change', loadLogs);
    document.querySelector('#refresh-logs')?.addEventListener('click', loadLogs);
    document.querySelector('#open-logs')?.addEventListener('click', () => mystack.request(() => window.api.openPath('logs')));
    document.querySelector('#log-pause')?.addEventListener('click', () => {
      mystack.state.logPaused = !mystack.state.logPaused;
      document.querySelector('#log-pause').textContent = mystack.state.logPaused ? 'Tiếp tục' : 'Tạm dừng';
      const statusEl = document.querySelector('#log-status');
      if (statusEl) {
        statusEl.textContent = mystack.state.logPaused ? 'Đã tạm dừng' : 'Trực tiếp';
        statusEl.className = `status ${mystack.state.logPaused ? 'status--installed' : 'status--running'}`;
      }
      syncPolling();
    });
    document.querySelector('#clear-logs')?.addEventListener('click', async () => {
      const id = document.querySelector('#logs-service')?.value;
      if (!id) return;
      await mystack.request(() => window.api.clearLogs(id), `Đã xóa log ${id}.`);
      loadLogs();
    });
    document.querySelector('#log-copy')?.addEventListener('click', () => {
      const text = document.querySelector('#log-panel')?.textContent || '';
      navigator.clipboard?.writeText(text).then(() => mystack.toast('Đã sao chép nhật ký.', 'success'));
    });
    document.querySelector('#log-ask-ai')?.addEventListener('click', () => {
      const id = document.querySelector('#logs-service')?.value || 'apache';
      mystack.askAi(`/explain ${id}`);
    });
  }

  mystack.modules.logs = { init, loadLogs, populateServices, syncPolling, openFor };
})();
