(() => {
  const mystack = window.MyStack;
  let lastReplacePreview = null;

  function switchSubTab(tab) {
    document.querySelectorAll('[data-db-tab]').forEach(btn => {
      const active = btn.dataset.dbTab === tab;
      btn.classList.toggle('sub-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    ['list', 'sql', 'compare', 'replace', 'history'].forEach(key => {
      const panel = document.querySelector(`#db-panel-${key}`);
      if (panel) panel.hidden = key !== tab;
    });
    if (tab === 'history') loadHistory();
  }

  function populateDbSelects(list) {
    ['#sql-editor-db', '#db-cmp-a', '#db-cmp-b', '#db-rep-db'].forEach(sel => {
      const el = document.querySelector(sel);
      if (!el) return;
      if (!list.length) {
        const opt = mystack.makeEl('option', 'field__option', '-- Chưa có database --');
        opt.value = '';
        opt.disabled = true;
        opt.selected = true;
        el.replaceChildren(opt);
        return;
      }
      const prev = el.value;
      el.replaceChildren(...list.map(name => Object.assign(mystack.makeEl('option', 'field__option', name), { value: name })));
      if (list.includes(prev)) el.value = prev;
    });
  }

  function linkedProjectsMap() {
    const map = {};
    for (const site of (mystack.state.current?.sites || [])) {
      if (!site.dbName) continue;
      if (!map[site.dbName]) map[site.dbName] = [];
      map[site.dbName].push(site.name);
    }
    return map;
  }

  function openSafeRestoreDialog(dbName, filePath) {
    const dialog = document.querySelector('#db-restore-dialog');
    const meta = document.querySelector('#db-restore-meta');
    const r1 = mystack.makeEl('div', 'check-row');
    r1.append(mystack.makeEl('strong', 'validator-item__title', 'Database đích (Local)'), mystack.makeEl('code', 'inline-code', dbName));
    const r2 = mystack.makeEl('div', 'check-row');
    r2.append(mystack.makeEl('strong', 'validator-item__title', 'File SQL'), mystack.makeEl('code', 'inline-code', filePath));
    meta.replaceChildren(r1, r2);
    document.querySelector('#db-restore-form').onsubmit = async event => {
      event.preventDefault();
      const backupFirst = document.querySelector('#db-restore-backup-first').checked;
      dialog.close();
      await mystack.mutate(() => window.api.restoreDatabaseFile(dbName, filePath, backupFirst), `Đã phục hồi ${dbName}.`);
      loadDatabases();
    };
    document.querySelector('#db-restore-cancel').onclick = () => dialog.close();
    document.querySelector('#db-restore-abort').onclick = () => dialog.close();
    dialog.showModal();
  }

  function openDropDbDialog(name) {
    const dialog = document.querySelector('#dialog-drop-db');
    document.querySelector('#drop-db-target').textContent = name;
    const input = document.querySelector('#drop-db-confirm');
    input.value = '';
    const close = () => dialog.close();
    document.querySelector('#drop-db-cancel').onclick = close;
    document.querySelector('#drop-db-close').onclick = close;
    document.querySelector('#drop-db-form').onsubmit = async event => {
      event.preventDefault();
      const confirm = input.value.trim();
      close();
      await mystack.mutate(() => window.api.dropDatabase(name, confirm), `Đã xóa database ${name}.`);
      loadDatabases();
    };
    dialog.showModal();
  }

  function renderList(emptyReason = '') {
    const tbody = document.querySelector('#database-list');
    const emptyEl = document.querySelector('#db-empty');
    const emptyText = document.querySelector('#db-empty-text');
    const tableWrap = document.querySelector('#db-table-wrap');
    if (!tbody) return;
    const allItems = mystack.state.databasesDetailed || [];
    const query = (document.querySelector('#database-search')?.value || '').trim().toLowerCase();
    const orphanOnly = Boolean(document.querySelector('#database-orphan-only')?.checked);
    const links = linkedProjectsMap();
    const items = allItems.filter(db => {
      if (query && !db.name.toLowerCase().includes(query)) return false;
      if (orphanOnly && (db.isSystem || (links[db.name] && links[db.name].length))) return false;
      return true;
    });
    document.querySelector('#databases-count').textContent = String(items.length);
    const hasItems = items.length > 0;
    if (emptyEl) emptyEl.hidden = hasItems;
    if (tableWrap) tableWrap.hidden = !hasItems;
    if (!hasItems) {
      if (emptyText) {
        if (emptyReason) emptyText.textContent = emptyReason;
        else if (allItems.length > 0 && (query || orphanOnly)) emptyText.textContent = 'Không có database phù hợp';
        else emptyText.textContent = 'Chưa có database';
      }
      tbody.replaceChildren();
      return;
    }

    const port = mystack.state.current?.settings?.apachePort || 80;
    tbody.replaceChildren(...items.map(db => {
      const tr = mystack.makeEl('tr', 'data-table__row');
      const nameCell = mystack.makeEl('th', 'data-table__cell');
      nameCell.scope = 'row';
      nameCell.append(mystack.makeEl('span', 'item-name__text', db.name));

      const linkCell = mystack.makeEl('td', 'data-table__cell');
      const projects = links[db.name] || [];
      if (projects.length) {
        projects.forEach(p => {
          const btn = mystack.makeEl('button', 'tag-badge tag-badge--accent', p);
          btn.type = 'button';
          btn.addEventListener('click', () => mystack.modules.projectDetail?.open(p));
          linkCell.append(btn);
        });
      } else if (db.isSystem) {
        linkCell.append(mystack.makeEl('span', 'tag-badge', 'Hệ thống'));
      } else {
        linkCell.append(mystack.makeEl('span', 'tag-badge tag-badge--warning', 'Chưa gắn'));
      }

      const sizeCell = mystack.makeEl('td', 'data-table__cell');
      sizeCell.append(mystack.makeEl('span', 'item-name__sub', `${db.tableCount} bảng · ${mystack.formatBytes(db.sizeBytes)}`));

      const actCell = mystack.makeEl('td', 'data-table__cell data-table__cell--actions');
      const pma = mystack.button('phpMyAdmin', () => mystack.request(() => window.api.openUrl(`http://127.0.0.1:${port}/phpmyadmin/index.php?route=/database/structure&db=${encodeURIComponent(db.name)}`)), false, 'quiet');
      pma.classList.add('button--compact');
      const expBtn = mystack.button('Export', () => {
        mystack.dropdown.openForButton(expBtn, [
          { label: 'Cấu trúc + Dữ liệu', action: () => mystack.request(() => window.api.exportDatabase(db.name, 'both'), `Đã export ${db.name}.`) },
          { label: 'Chỉ cấu trúc (Schema)', action: () => mystack.request(() => window.api.exportDatabase(db.name, 'schema'), `Đã export schema ${db.name}.`) },
          { label: 'Chỉ dữ liệu (Data)', action: () => mystack.request(() => window.api.exportDatabase(db.name, 'data'), `Đã export data ${db.name}.`) }
        ]);
      }, false, 'quiet');
      expBtn.classList.add('button--compact');
      const moreBtn = mystack.button('⋯', () => {
        const menuItems = [
          { label: 'Clone', action: () => {
            mystack.modal.promptText({
              title: `Clone database ${db.name}`,
              label: 'Tên database mới',
              defaultValue: `${db.name}_copy`,
              confirmLabel: 'Clone',
              onSubmit: async target => {
                await mystack.mutate(() => window.api.cloneDatabase(db.name, target), `Đã clone thành ${target}.`);
                loadDatabases();
              }
            });
          } },
          { label: 'Phục hồi (.sql)', action: async () => {
            const sqlPath = await mystack.invokeData(() => window.api.pickSql());
            if (sqlPath) openSafeRestoreDialog(db.name, sqlPath);
          } }
        ];
        if (!db.isSystem) {
          menuItems.push({ separator: true }, { label: 'Xóa', danger: true, action: () => openDropDbDialog(db.name) });
        }
        mystack.dropdown.openForButton(moreBtn, menuItems);
      }, false, 'quiet');
      moreBtn.classList.add('button--compact');
      moreBtn.setAttribute('aria-label', `Thêm thao tác cho ${db.name}`);
      actCell.append(pma, expBtn, moreBtn);
      tr.append(nameCell, linkCell, sizeCell, actCell);
      return tr;
    }));
  }

  async function loadDatabases() {
    const errEl = document.querySelector('#database-error');
    const summary = document.querySelector('#databases-summary');
    if (errEl) errEl.hidden = true;
    const server = mystack.state.current?.settings?.databaseServer || 'mariadb';
    const srvLabel = document.querySelector('#database-server-value');
    if (srvLabel) srvLabel.textContent = server === 'mysql' ? 'MySQL' : 'MariaDB';

    const res = await window.api.databasesDetailed().catch(err => ({ ok: false, error: err.message }));
    if (!res?.ok) {
      if (errEl) {
        errEl.textContent = res?.error || 'Chưa kết nối được máy chủ database.';
        errEl.hidden = false;
      }
      mystack.state.databasesDetailed = [];
      mystack.state.databases = [];
      if (summary) summary.textContent = 'Chưa kết nối';
      document.querySelector('#databases-count').textContent = '0';
      populateDbSelects([]);
      renderList('Khởi động máy chủ database để quản lý');
      return;
    }
    mystack.state.databasesDetailed = res.data || [];
    mystack.state.databases = mystack.state.databasesDetailed.map(d => d.name);
    if (summary) summary.textContent = `${mystack.state.databases.length} database`;
    populateDbSelects(mystack.state.databases);
    renderList();
  }

  async function loadHistory() {
    const list = document.querySelector('#db-history-list');
    const emptyEl = document.querySelector('#db-history-empty');
    if (!list) return;
    const res = await window.api.databaseHistory(40).catch(() => null);
    const items = res?.ok ? res.data : [];
    if (!items.length) {
      if (emptyEl) emptyEl.hidden = false;
      list.hidden = true;
      list.replaceChildren();
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    list.hidden = false;
    list.replaceChildren(...items.map(it => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', `${it.operation.toUpperCase()} · ${it.database}`),
        mystack.makeEl('span', 'activity-item__meta', `${it.file || it.detail || ''}${it.bytes ? ' · ' + mystack.formatBytes(it.bytes) : ''}`)
      );
      li.append(body, mystack.makeEl('span', 'activity-item__time', mystack.timeAgo(it.at)));
      return li;
    }));
  }

  function init() {
    document.querySelectorAll('[data-db-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchSubTab(btn.dataset.dbTab));
    });
    document.querySelector('#database-refresh')?.addEventListener('click', loadDatabases);
    document.querySelector('#database-open-backups')?.addEventListener('click', () => mystack.request(() => window.api.openPath('backups')));
    document.querySelector('#database-search')?.addEventListener('input', () => renderList());
    document.querySelector('#database-orphan-only')?.addEventListener('change', () => renderList());
    document.querySelector('#database-create')?.addEventListener('submit', async event => {
      event.preventDefault();
      const name = document.querySelector('#database-name').value.trim();
      if (!name) return;
      await mystack.mutate(() => window.api.createDatabase(name), `Đã tạo database ${name}.`);
      document.querySelector('#database-name').value = '';
      loadDatabases();
    });

    document.querySelector('#sql-editor-run')?.addEventListener('click', async () => {
      const db = document.querySelector('#sql-editor-db').value;
      const sql = document.querySelector('#sql-editor-input').value.trim();
      const allowWrite = document.querySelector('#sql-editor-write').checked;
      const res = await mystack.invokeData(() => window.api.queryDatabase(db, sql, allowWrite));
      const wrap = document.querySelector('#sql-editor-result');
      const meta = document.querySelector('#sql-editor-meta');
      if (!res) return;
      meta.textContent = `${res.rowCount} dòng · ${res.durationMs} ms${res.truncated ? ' (giới hạn 200 dòng)' : ''}`;
      if (!res.columns.length) {
        wrap.replaceChildren(mystack.makeEl('pre', 'console-box', res.raw || 'Đã thực thi thành công.'));
        return;
      }
      const table = mystack.makeEl('table', 'data-table');
      const thead = mystack.makeEl('thead', 'data-table__head');
      const hr = mystack.makeEl('tr', 'data-table__row');
      res.columns.forEach(c => hr.append(mystack.makeEl('th', 'data-table__column', c)));
      thead.append(hr);
      const tbody = mystack.makeEl('tbody', 'data-table__body');
      res.rows.forEach(row => {
        const tr = mystack.makeEl('tr', 'data-table__row');
        row.forEach(cell => tr.append(mystack.makeEl('td', 'data-table__cell', cell)));
        tbody.append(tr);
      });
      table.append(thead, tbody);
      wrap.replaceChildren(table);
    });

    document.querySelector('#db-cmp-run')?.addEventListener('click', async () => {
      const dbA = document.querySelector('#db-cmp-a').value;
      const dbB = document.querySelector('#db-cmp-b').value;
      const res = await mystack.invokeData(() => window.api.compareDatabases(dbA, dbB));
      const out = document.querySelector('#db-cmp-result');
      if (!res) return;
      const nodes = [];
      if (!res.onlyInA.length && !res.onlyInB.length && !res.diffs.length) {
        nodes.push(mystack.progress.emptyState({ title: 'Hai schema hoàn toàn giống nhau', desc: `${dbA} và ${dbB} đồng bộ cấu trúc.` }));
      } else {
        if (res.onlyInA.length) {
          const card = mystack.makeEl('div', 'validator-item validator-item--warn');
          card.append(mystack.makeEl('strong', 'validator-item__title', `Bảng chỉ có ở ${dbA} (${res.onlyInA.length})`), mystack.makeEl('p', 'validator-item__detail', res.onlyInA.join(', ')));
          nodes.push(card);
        }
        if (res.onlyInB.length) {
          const card = mystack.makeEl('div', 'validator-item validator-item--warn');
          card.append(mystack.makeEl('strong', 'validator-item__title', `Bảng chỉ có ở ${dbB} (${res.onlyInB.length})`), mystack.makeEl('p', 'validator-item__detail', res.onlyInB.join(', ')));
          nodes.push(card);
        }
        for (const d of res.diffs) {
          const card = mystack.makeEl('div', 'validator-item validator-item--error');
          const parts = [];
          if (d.missingInB.length) parts.push(`Thiếu ở ${dbB}: ${d.missingInB.join(', ')}`);
          if (d.missingInA.length) parts.push(`Thiếu ở ${dbA}: ${d.missingInA.join(', ')}`);
          if (d.typeDiffs.length) parts.push(`Khác kiểu: ${d.typeDiffs.map(t => t.column).join(', ')}`);
          card.append(mystack.makeEl('strong', 'validator-item__title', `Bảng ${d.table}`), mystack.makeEl('p', 'validator-item__detail', parts.join(' · ')));
          nodes.push(card);
        }
      }
      out.replaceChildren(...nodes);
    });

    document.querySelector('#db-rep-preview')?.addEventListener('click', async () => {
      const db = document.querySelector('#db-rep-db').value;
      const oldD = document.querySelector('#db-rep-old').value.trim();
      const newD = document.querySelector('#db-rep-new').value.trim();
      const res = await mystack.invokeData(() => window.api.replaceDomainPreview(db, oldD, newD));
      if (!res) return;
      lastReplacePreview = { db, oldD, newD };
      document.querySelector('#db-rep-run').disabled = res.totalRows === 0;
      const out = document.querySelector('#db-rep-result');
      if (!res.matches.length) {
        out.replaceChildren(mystack.progress.emptyState({ title: 'Không tìm thấy dòng khớp', desc: `Không có bản ghi nào chứa "${oldD}".` }));
      } else {
        out.replaceChildren(...res.matches.map(m => {
          const card = mystack.makeEl('div', 'validator-item validator-item--warn');
          card.append(mystack.makeEl('strong', 'validator-item__title', `${m.table}.${m.column}`), mystack.makeEl('p', 'validator-item__detail', `${m.count} dòng khớp`));
          return card;
        }));
      }
    });

    document.querySelector('#db-rep-run')?.addEventListener('click', () => {
      if (!lastReplacePreview) return;
      const { db, oldD, newD } = lastReplacePreview;
      mystack.modal.confirmAction({
        title: 'Thay thế domain trong database',
        description: `Sẽ tự động backup ${db} trước khi thay "${oldD}" → "${newD}". Tiếp tục?`,
        confirmLabel: 'Backup & Thay thế',
        danger: true,
        onConfirm: async () => {
          const res = await mystack.mutate(() => window.api.replaceDomainExecute(db, oldD, newD, true), `Đã cập nhật ${db}.`);
          if (res) document.querySelector('#db-rep-run').disabled = true;
        }
      });
    });

    const viewEl = document.querySelector('#view-databases');
    if (viewEl) {
      viewEl.addEventListener('dragover', event => { event.preventDefault(); viewEl.classList.add('drop-zone--active'); });
      viewEl.addEventListener('dragleave', () => viewEl.classList.remove('drop-zone--active'));
      viewEl.addEventListener('drop', event => {
        event.preventDefault();
        viewEl.classList.remove('drop-zone--active');
        const file = [...(event.dataTransfer?.files || [])].find(f => f.name.toLowerCase().endsWith('.sql'));
        if (!file?.path) return;
        const db = mystack.state.databases[0] || '';
        if (!db) { mystack.toast('Hãy tạo hoặc chọn database đích trước.', 'warning'); return; }
        openSafeRestoreDialog(db, file.path);
      });
    }
  }

  mystack.modules.database = { init, loadDatabases, renderList, openSafeRestoreDialog };
})();
