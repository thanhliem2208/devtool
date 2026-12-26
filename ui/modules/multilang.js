(() => {
  const mystack = window.MyStack;
  let mlDatabases = [];
  let mlTables = [];
  let mlSelected = new Set();
  let mlSourceCustom = false;
  const targetPresets = [
    { key: 'en', label: 'en' },
    { key: 'cn', label: 'cn' },
    { key: 'ja', label: 'ja' },
    { key: 'ko', label: 'ko' },
    { key: 'fr', label: 'fr' },
    { key: 'th', label: 'th' }
  ];

  function mlConnConfig() {
    return {
      host: document.querySelector('#ml-host')?.value.trim() || '127.0.0.1',
      port: Number(document.querySelector('#ml-port')?.value) || 3306,
      user: document.querySelector('#ml-user')?.value.trim() || 'root',
      password: document.querySelector('#ml-password')?.value || ''
    };
  }

  function mlSourceLang() {
    return (mlSourceCustom ? document.querySelector('#ml-source-input')?.value : document.querySelector('#ml-source-select')?.value)?.trim().toLowerCase() || 'vi';
  }

  function mlTargetLang() {
    return (document.querySelector('#ml-target-input')?.value || '').trim().toLowerCase();
  }

  function setNotice(msg = '', isError = false) {
    const el = document.querySelector('#ml-notice');
    if (!el) return;
    el.textContent = msg;
    el.hidden = !msg;
    el.classList.toggle('notice--error', Boolean(isError));
  }

  function renderDbMenu(filter = '') {
    const menu = document.querySelector('#ml-db-menu');
    if (!menu) return;
    const q = filter.trim().toLowerCase();
    const list = mlDatabases.filter(d => !q || d.toLowerCase().includes(q));
    if (!list.length) {
      menu.replaceChildren(mystack.makeEl('div', 'db-combobox__empty', 'Không có CSDL khớp.'));
      return;
    }
    menu.replaceChildren(...list.map(db => {
      const btn = mystack.makeEl('button', 'db-combobox__item', db);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        document.querySelector('#ml-db-input').value = db;
        menu.hidden = true;
      });
      return btn;
    }));
  }

  function syncChipActive() {
    const cur = mlTargetLang();
    document.querySelectorAll('#ml-target-chips .lang-chip').forEach(btn => {
      btn.classList.toggle('lang-chip--active', btn.dataset.langKey === cur);
    });
  }

  function renderChips() {
    const wrap = document.querySelector('#ml-target-chips');
    if (!wrap) return;
    wrap.replaceChildren(...targetPresets.map(p => {
      const btn = mystack.makeEl('button', 'lang-chip', p.label);
      btn.type = 'button';
      btn.dataset.langKey = p.key;
      btn.addEventListener('click', () => {
        document.querySelector('#ml-target-input').value = p.key;
        syncChipActive();
        renderPreview();
      });
      return btn;
    }));
    syncChipActive();
  }

  function renderPreview() {
    const wrap = document.querySelector('#ml-preview-chips');
    if (!wrap) return;
    const src = mlSourceLang();
    const dst = mlTargetLang() || 'en';
    const samples = [`name${src} → name${dst}`, `slug${src} → slug${dst}`, `desc${src} → desc${dst}`, `content${src} → content${dst}`];
    wrap.replaceChildren(...samples.map(s => mystack.makeEl('span', 'tag-badge tag-badge--accent', s)));
  }

  function renderTables() {
    const body = document.querySelector('#ml-tables-body');
    const count = document.querySelector('#ml-tables-count');
    const emptyEl = document.querySelector('#ml-tables-empty');
    const wrapEl = document.querySelector('#ml-tables-wrap');
    if (!body) return;
    if (count) count.textContent = `${mlSelected.size}/${mlTables.length}`;
    const hasTables = mlTables.length > 0;
    if (emptyEl) emptyEl.hidden = hasTables;
    if (wrapEl) wrapEl.hidden = !hasTables;
    if (!hasTables) {
      body.replaceChildren();
      return;
    }
    body.replaceChildren(...mlTables.map(t => {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const c1 = mystack.makeEl('td', 'data-table__cell data-table__column--check');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'check-item__input';
      cb.checked = mlSelected.has(t.table);
      cb.addEventListener('change', () => {
        if (cb.checked) mlSelected.add(t.table); else mlSelected.delete(t.table);
        if (count) count.textContent = `${mlSelected.size}/${mlTables.length}`;
      });
      c1.append(cb);
      const c2 = mystack.makeEl('th', 'data-table__cell', t.table);
      c2.scope = 'row';
      const c3 = mystack.makeEl('td', 'data-table__cell');
      c3.append(mystack.makeEl('span', 'tag-badge', t.mode || 'column_duplicate'));
      const c4 = mystack.makeEl('td', 'data-table__cell', String((t.columns || []).length));
      const c5 = mystack.makeEl('td', 'data-table__cell', (t.columns || []).slice(0, 4).map(c => c.name || c).join(', '));
      tr.append(c1, c2, c3, c4, c5);
      return tr;
    }));
  }

  async function loadDbs() {
    const res = await window.api.multilangDatabases(mlConnConfig()).catch(err => ({ ok: false, error: err.message }));
    if (!res?.ok) {
      setNotice(res?.error || 'Không tải được danh sách CSDL.', true);
      return;
    }
    mlDatabases = res.data?.databases || [];
    renderDbMenu('');
    const input = document.querySelector('#ml-db-input');
    if (input && !input.value && res.data?.suggested) {
      input.value = res.data.suggested;
    }
  }

  async function scan() {
    const db = document.querySelector('#ml-db-input')?.value.trim() || '';
    if (!db) { setNotice('Vui lòng chọn tên CSDL.', true); return; }
    setNotice('Đang quét cấu trúc bảng…', false);
    const res = await window.api.multilangScan({ conn: mlConnConfig(), database: db, sourceLang: mlSourceLang() }).catch(err => ({ ok: false, error: err.message }));
    if (!res?.ok) { setNotice(res?.error || 'Quét thất bại.', true); return; }
    mlTables = res.data?.tables || [];
    mlSelected = new Set(mlTables.map(t => t.table));
    const badge = document.querySelector('#ml-scan-source-badge');
    if (badge) badge.textContent = res.data?.source || 'live';
    setNotice(`Đã phát hiện ${mlTables.length} bảng đa ngôn ngữ trên ${db}.`, false);
    renderTables();
  }

  function populateSites() {
    const sel = document.querySelector('#ml-site-select');
    if (!sel) return;
    const prev = sel.value;
    const sites = mystack.state.current?.sites || [];
    sel.replaceChildren(
      Object.assign(mystack.makeEl('option', 'field__option', '-- Không đồng bộ --'), { value: '' }),
      ...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name} (${s.directory})`), { value: s.directory }))
    );
    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  async function initView() {
    populateSites();
    renderChips();
    renderPreview();
    renderTables();
    if (!mlDatabases.length) await loadDbs();
  }

  function init() {
    document.querySelector('#ml-toggle-conn')?.addEventListener('click', () => {
      const box = document.querySelector('#ml-conn-settings');
      if (box) box.hidden = !box.hidden;
    });
    document.querySelector('#ml-reload-dbs')?.addEventListener('click', loadDbs);
    document.querySelector('#ml-scan-btn')?.addEventListener('click', scan);
    document.querySelector('#ml-rescan')?.addEventListener('click', scan);
    document.querySelector('#ml-db-toggle')?.addEventListener('click', () => {
      const menu = document.querySelector('#ml-db-menu');
      menu.hidden = !menu.hidden;
      if (!menu.hidden) renderDbMenu(document.querySelector('#ml-db-input').value);
    });
    document.querySelector('#ml-db-input')?.addEventListener('input', e => {
      renderDbMenu(e.target.value);
      document.querySelector('#ml-db-menu').hidden = false;
    });
    document.querySelector('#ml-source-mode-toggle')?.addEventListener('click', () => {
      mlSourceCustom = !mlSourceCustom;
      document.querySelector('#ml-source-select').hidden = mlSourceCustom;
      document.querySelector('#ml-source-input').hidden = !mlSourceCustom;
      document.querySelector('#ml-source-mode-toggle').textContent = mlSourceCustom ? 'Chọn sẵn' : 'Tự nhập';
      renderPreview();
    });
    document.querySelector('#ml-source-select')?.addEventListener('change', renderPreview);
    document.querySelector('#ml-source-input')?.addEventListener('input', renderPreview);
    document.querySelector('#ml-target-input')?.addEventListener('input', () => {
      syncChipActive();
      renderPreview();
    });
    document.addEventListener('click', event => {
      const box = document.querySelector('#ml-db-combobox');
      const menu = document.querySelector('#ml-db-menu');
      if (box && menu && !menu.hidden && !box.contains(event.target)) {
        menu.hidden = true;
      }
    });
    document.querySelector('#ml-select-all')?.addEventListener('click', () => { mlSelected = new Set(mlTables.map(t => t.table)); renderTables(); });
    document.querySelector('#ml-deselect-all')?.addEventListener('click', () => { mlSelected.clear(); renderTables(); });

    document.querySelector('#ml-execute')?.addEventListener('click', () => {
      const db = document.querySelector('#ml-db-input').value.trim();
      const targetLang = mlTargetLang();
      if (!db || !targetLang || !mlSelected.size) {
        setNotice('Chọn CSDL, mã ngôn ngữ đích và ít nhất 1 bảng.', true);
        return;
      }
      document.querySelector('#ml-confirm-desc').textContent = `Tạo ngôn ngữ "${targetLang}" từ "${mlSourceLang()}" trên ${mlSelected.size} bảng của CSDL "${db}".`;
      document.querySelector('#ml-confirm-dialog').showModal();
    });
    document.querySelector('#ml-confirm-cancel')?.addEventListener('click', () => document.querySelector('#ml-confirm-dialog').close());
    document.querySelector('#ml-confirm-abort')?.addEventListener('click', () => document.querySelector('#ml-confirm-dialog').close());
    document.querySelector('#ml-confirm-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      document.querySelector('#ml-confirm-dialog').close();
      const db = document.querySelector('#ml-db-input').value.trim();
      const targetLang = mlTargetLang();
      const res = await mystack.invokeData(() => window.api.multilangExecute({
        conn: mlConnConfig(),
        database: db,
        sourceLang: mlSourceLang(),
        targetLang,
        selectedTables: [...mlSelected]
      }));
      if (!res) return;
      const panel = document.querySelector('#ml-result-panel');
      panel.hidden = false;
      document.querySelector('#ml-result-summary').textContent = `+${res.columnsCreated || 0} cột`;
      document.querySelector('#ml-result-log').textContent = (res.logs || []).join('\n') || `Đã hoàn tất tạo ngôn ngữ ${targetLang}.`;
      const siteDir = document.querySelector('#ml-site-select').value;
      if (siteDir) {
        await window.api.multilangSyncConfig({ directory: siteDir, targetLang });
      }
      mystack.toast(`Hoàn tất đa ngôn ngữ ${targetLang} trên ${db}.`, 'success');
    });
  }

  mystack.modules.multilang = { init, initView };
})();
