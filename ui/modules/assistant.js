(() => {
  const mystack = window.MyStack;
  const SLASH_LIST = [
    { command: '/check', desc: 'Kiểm tra tổng thể dự án & lỗi' },
    { command: '/fix', desc: 'Chẩn đoán & đề xuất xử lý lỗi' },
    { command: '/nasani', desc: 'Kiểm tra quy chuẩn NASANICORE' },
    { command: '/env', desc: 'Xem .env của site (/env demo8)' },
    { command: '/database', desc: 'Phân tích database' },
    { command: '/deploy', desc: 'Kiểm tra an toàn trước deploy' },
    { command: '/backup', desc: 'Chuẩn bị & mở Backup Center' },
    { command: '/performance', desc: 'Phân tích CPU, RAM, ổ đĩa' },
    { command: '/explain', desc: 'Giải thích lỗi log gần nhất' },
    { command: '/logs', desc: 'Xem log (/logs php|apache)' },
    { command: '/status', desc: 'Trạng thái dịch vụ' },
    { command: '/sites', desc: 'Liệt kê danh sách sites' },
    { command: '/help', desc: 'Xem hướng dẫn lệnh' }
  ];
  let history = [];
  let pendingThinking = null;

  function loadHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem('mystack:ai-history') || '[]');
      if (Array.isArray(saved)) history = saved.slice(-30);
    } catch {}
  }

  function saveHistory() {
    try {
      localStorage.setItem('mystack:ai-history', JSON.stringify(history.slice(-30)));
    } catch {}
  }

  function setOpen(open) {
    const win = document.querySelector('#ai-window');
    const launcher = document.querySelector('#ai-launcher');
    if (win) win.hidden = !open;
    if (launcher) launcher.setAttribute('aria-expanded', String(open));
    if (open) document.querySelector('#ai-input')?.focus();
  }

  function appendMessage({ role, content, tool = '', confirmData = null }) {
    const list = document.querySelector('#ai-messages');
    if (!list) return;
    const msg = mystack.makeEl('div', `ai-msg ai-msg--${role}`);
    if (tool) {
      msg.append(mystack.makeEl('span', 'tag-badge tag-badge--accent', tool));
    }
    const text = mystack.makeEl('div', 'ai-msg__text', content || '');
    msg.append(text);
    if (confirmData) {
      const btn = mystack.button('Xác nhận thực thi', async () => {
        btn.disabled = true;
        const res = await mystack.invokeData(() => window.api.assistantChat({
          confirmTool: confirmData.tool,
          confirmArgs: confirmData.args
        }));
        if (res) appendMessage({ role: 'assistant', content: res.message, tool: res.tool });
      }, false, 'primary');
      msg.append(btn);
    }
    list.append(msg);
    list.scrollTop = list.scrollHeight;
  }

  function renderSlashMenu(val) {
    const menu = document.querySelector('#ai-slash-menu');
    if (!menu) return;
    if (!val.startsWith('/')) { menu.hidden = true; return; }
    const q = val.toLowerCase();
    const matches = SLASH_LIST.filter(s => s.command.startsWith(q));
    if (!matches.length) { menu.hidden = true; return; }
    menu.hidden = false;
    menu.replaceChildren(...matches.map(m => {
      const btn = mystack.makeEl('button', 'ai-slash-menu__item');
      btn.type = 'button';
      btn.append(mystack.makeEl('span', 'ai-slash-menu__cmd', m.command), mystack.makeEl('span', 'ai-slash-menu__desc', m.desc));
      btn.addEventListener('click', () => {
        document.querySelector('#ai-input').value = m.command + ' ';
        menu.hidden = true;
        document.querySelector('#ai-input').focus();
      });
      return btn;
    }));
  }

  async function sendPrompt(promptText) {
    const prompt = String(promptText || '').trim();
    if (!prompt) return;
    appendMessage({ role: 'user', content: prompt });
    history.push({ role: 'user', content: prompt });
    saveHistory();
    document.querySelector('#ai-stop').hidden = false;
    const list = document.querySelector('#ai-messages');
    pendingThinking = mystack.makeEl('div', 'ai-msg ai-msg--assistant', 'Đang phân tích…');
    list?.append(pendingThinking);
    try {
      const res = await window.api.assistantChat({ prompt, history });
      pendingThinking?.remove();
      pendingThinking = null;
      if (!res?.ok) {
        appendMessage({ role: 'assistant', content: res?.error || 'Có lỗi xảy ra.' });
        return;
      }
      const d = res.data;
      if (d.uiAction?.view) {
        mystack.showView(d.uiAction.view);
        if (d.uiAction.action === 'open_scaffold') mystack.modules.scaffold?.open();
      }
      appendMessage({
        role: 'assistant',
        content: d.message || '',
        tool: d.tool || '',
        confirmData: d.type === 'confirm' ? { tool: d.tool, args: d.args } : null
      });
      history.push({ role: 'assistant', content: d.message || '' });
      saveHistory();
    } finally {
      document.querySelector('#ai-stop').hidden = true;
    }
  }

  function ask(prompt) {
    setOpen(true);
    sendPrompt(prompt);
  }

  async function loadConfig() {
    const res = await window.api.assistantConfigGet().catch(() => null);
    if (!res?.ok || !res.data) return;
    const cfg = res.data;
    document.querySelector('#ai-provider').value = cfg.provider || 'local';
    document.querySelector('#ai-model').value = cfg.model || '';
    document.querySelector('#ai-base-url').value = cfg.baseUrl || '';
    document.querySelector('#ai-key-status').textContent = cfg.hasApiKey ? `(đã lưu ${cfg.apiKeyPreview})` : '';
    document.querySelector('#ai-mode-badge').textContent = cfg.provider === 'local' ? 'Offline Engine' : `${cfg.provider.toUpperCase()} · ${cfg.model}`;
  }

  function init() {
    loadHistory();
    loadConfig();
    history.forEach(h => appendMessage({ role: h.role, content: h.content }));
    document.querySelector('#ai-launcher')?.addEventListener('click', () => {
      const win = document.querySelector('#ai-window');
      setOpen(Boolean(win?.hidden));
    });
    document.querySelector('#ai-minimize')?.addEventListener('click', () => setOpen(false));
    document.querySelector('#ai-clear-chat')?.addEventListener('click', () => {
      history = [];
      saveHistory();
      document.querySelector('#ai-messages').replaceChildren();
    });
    document.querySelector('#ai-toggle-settings')?.addEventListener('click', () => {
      const p = document.querySelector('#ai-settings-panel');
      p.hidden = !p.hidden;
    });
    document.querySelector('#ai-stop')?.addEventListener('click', () => window.api.assistantAbort());
    document.querySelector('#ai-input')?.addEventListener('input', e => renderSlashMenu(e.target.value));
    document.querySelector('#ai-form')?.addEventListener('submit', event => {
      event.preventDefault();
      const input = document.querySelector('#ai-input');
      const val = input.value;
      input.value = '';
      document.querySelector('#ai-slash-menu').hidden = true;
      sendPrompt(val);
    });
    document.querySelectorAll('[data-ai-prompt]').forEach(btn => {
      btn.addEventListener('click', () => sendPrompt(btn.dataset.aiPrompt));
    });
    document.querySelector('#ai-settings-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const res = await mystack.invokeData(() => window.api.assistantConfigSet({
        provider: document.querySelector('#ai-provider').value,
        model: document.querySelector('#ai-model').value.trim(),
        baseUrl: document.querySelector('#ai-base-url').value.trim(),
        apiKey: document.querySelector('#ai-api-key').value.trim()
      }));
      if (res) {
        document.querySelector('#ai-api-key').value = '';
        await loadConfig();
        mystack.toast('Đã lưu cấu hình AI.', 'success');
      }
    });
    document.querySelector('#ai-test-btn')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.assistantConfigTest({
        provider: document.querySelector('#ai-provider').value,
        model: document.querySelector('#ai-model').value.trim(),
        baseUrl: document.querySelector('#ai-base-url').value.trim(),
        apiKey: document.querySelector('#ai-api-key').value.trim()
      }));
      if (res) mystack.toast(`Kết nối AI OK (${res.latencyMs}ms).`, 'success');
    });
    document.querySelector('#ai-clear-key-btn')?.addEventListener('click', async () => {
      await mystack.invokeData(() => window.api.assistantConfigSet({ clearKey: true }));
      await loadConfig();
      mystack.toast('Đã xóa API Key.', 'info');
    });
  }

  mystack.modules.assistant = { init, ask, setOpen };
})();
