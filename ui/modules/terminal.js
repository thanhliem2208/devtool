(() => {
  const mystack = window.MyStack;
  const tabs = new Map();
  let activeTabId = '';
  let cmdHistory = [];
  let histIdx = -1;
  let quickCmds = [];

  function populateSites() {
    const sel = document.querySelector('#term-site-select');
    if (!sel) return;
    const prev = sel.value;
    const sites = mystack.state.current?.sites || [];
    sel.replaceChildren(
      Object.assign(mystack.makeEl('option', 'field__option', 'Thư mục gốc www'), { value: '' }),
      ...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name} (${s.php})`), { value: s.name }))
    );
    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  function renderQuickCommands() {
    const wrap = document.querySelector('#term-quick-commands');
    const bar = document.querySelector('#term-quick-wrap');
    if (!wrap) return;
    if (bar) bar.hidden = !quickCmds.length;
    wrap.replaceChildren(...quickCmds.map(q => {
      const btn = mystack.makeEl('button', 'svc-config-chip', q.label);
      btn.type = 'button';
      btn.addEventListener('click', () => sendCommand(q.command));
      return btn;
    }));
  }

  function renderTabs() {
    const wrap = document.querySelector('#term-tabs');
    const emptyEl = document.querySelector('#term-tabs-empty');
    if (!wrap) return;
    if (emptyEl) emptyEl.hidden = tabs.size > 0;
    wrap.replaceChildren(...[...tabs.values()].map(tab => {
      const el = mystack.makeEl('div', `term-tab${tab.id === activeTabId ? ' term-tab--active' : ''}`);
      const label = mystack.makeEl('button', 'term-tab__title', tab.title);
      label.type = 'button';
      label.addEventListener('click', () => { activeTabId = tab.id; renderTabs(); renderOutput(); });
      const close = mystack.makeEl('button', 'term-tab__close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', 'Đóng tab terminal');
      close.addEventListener('click', event => {
        event.stopPropagation();
        closeTab(tab.id);
      });
      el.append(label, close);
      return el;
    }));
  }

  function renderOutput() {
    const out = document.querySelector('#term-output');
    if (!out) return;
    const tab = tabs.get(activeTabId);
    out.textContent = tab ? (tab.output || 'Phiên terminal sẵn sàng.\n') : 'Nhấn "+ Tab" để mở phiên terminal.';
    out.scrollTop = out.scrollHeight;
  }

  async function createTab(siteName = '', shellType = '') {
    const site = siteName !== '' ? siteName : (document.querySelector('#term-site-select')?.value || '');
    const shell = shellType || document.querySelector('#term-shell-select')?.value || 'powershell';
    const id = `term_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const res = await mystack.invokeData(() => window.api.termCreate({ id, siteName: site, shellType: shell }));
    if (!res) return;
    tabs.set(id, { id, title: `${site || 'www'} (${shell === 'cmd' ? 'CMD' : 'PS'})`, output: '' });
    activeTabId = id;
    renderTabs();
    renderOutput();
  }

  async function closeTab(id) {
    await window.api.termClose(id).catch(() => {});
    tabs.delete(id);
    if (activeTabId === id) {
      activeTabId = [...tabs.keys()][0] || '';
    }
    renderTabs();
    renderOutput();
  }

  async function sendCommand(cmd) {
    const clean = String(cmd || '').trim();
    if (!clean) return;
    if (!activeTabId) {
      await createTab();
    }
    if (!activeTabId) return;
    const tab = tabs.get(activeTabId);
    if (tab) {
      tab.output += `> ${clean}\n`;
      renderOutput();
    }
    cmdHistory = [clean, ...cmdHistory.filter(c => c !== clean)].slice(0, 60);
    histIdx = -1;
    window.api.termCommandsSave({ global: quickCmds, history: cmdHistory }).catch(() => {});
    await window.api.termWrite(activeTabId, clean).catch(err => mystack.toast(err.message, 'error'));
  }

  async function openForSite(siteName) {
    populateSites();
    const sel = document.querySelector('#term-site-select');
    if (sel) sel.value = siteName;
    mystack.showView('terminal');
    await createTab(siteName);
  }

  async function loadCommands() {
    const res = await window.api.termCommandsGet().catch(() => null);
    if (res?.ok && res.data) {
      quickCmds = res.data.global || [];
      cmdHistory = res.data.history || [];
      renderQuickCommands();
    }
  }

  function init() {
    loadCommands();
    document.querySelector('#term-new-tab')?.addEventListener('click', () => createTab());
    document.querySelector('#term-clear-output')?.addEventListener('click', () => {
      const tab = tabs.get(activeTabId);
      if (tab) { tab.output = ''; renderOutput(); }
    });
    const input = document.querySelector('#term-input');
    document.querySelector('#term-input-form')?.addEventListener('submit', event => {
      event.preventDefault();
      const val = input.value;
      input.value = '';
      sendCommand(val);
    });
    input?.addEventListener('keydown', event => {
      if (event.key === 'ArrowUp' && cmdHistory.length) {
        event.preventDefault();
        histIdx = Math.min(cmdHistory.length - 1, histIdx + 1);
        input.value = cmdHistory[histIdx] || '';
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        histIdx = Math.max(-1, histIdx - 1);
        input.value = histIdx >= 0 ? cmdHistory[histIdx] : '';
      }
    });
    window.api.onTerminalOutput?.(payload => {
      const tab = tabs.get(payload.id);
      if (!tab) return;
      tab.output += payload.data;
      if (tab.output.length > 60000) tab.output = tab.output.slice(-60000);
      if (payload.id === activeTabId) renderOutput();
    });
    window.api.onTerminalExit?.(payload => {
      const tab = tabs.get(payload.id);
      if (!tab) return;
      tab.output += `\n[Tiến trình đã kết thúc với mã ${payload.code}]\n`;
      if (payload.id === activeTabId) renderOutput();
    });
  }

  mystack.modules.terminal = { init, populateSites, openForSite, createTab };
})();
