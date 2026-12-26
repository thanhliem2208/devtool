(() => {
  const mystack = window.MyStack;
  let signature = '';

  function updateBulkBar() {
    const bar = document.querySelector('#sites-bulk-bar');
    const count = mystack.state.selectedProjectNames.size;
    if (!bar) return;
    bar.hidden = count === 0;
    document.querySelector('#sites-bulk-count').textContent = `Đã chọn ${count} dự án`;
  }

  function buildSiteMenuItems(site, data) {
    const url = `${site.https ? 'https://' : 'http://'}${site.host}:${site.https ? data.settings.apacheSslPort : data.settings.apachePort}`;
    const adminUrl = site.adminPath ? `${url}${site.adminPath}` : '';
    const items = [
      { label: 'Mở trang chi tiết', hint: 'Tab', action: () => mystack.modules.projectDetail?.open(site.name) },
      { label: 'Mở website ↗', action: () => { window.api.projectMarkOpened(site.name); mystack.request(() => window.api.openUrl(url)); } }
    ];
    if (adminUrl) {
      items.push({ label: 'Mở trang Admin ↗', action: () => mystack.request(() => window.api.openUrl(adminUrl)) });
    }
    items.push(
      { label: 'Mở Web + Editor', action: () => { mystack.request(() => window.api.openUrl(url)); mystack.request(() => window.api.openEditor(site.name)); } },
      { label: 'Copy domain', action: () => navigator.clipboard?.writeText(url).then(() => mystack.toast(`Đã sao chép ${url}`, 'success')) },
      { separator: true },
      { label: 'Mở thư mục', action: () => mystack.request(() => window.api.openSite(site.name)) },
      { label: 'Mở Terminal tích hợp', action: () => mystack.modules.terminal?.openForSite(site.name) },
      { label: 'Mở Terminal ngoài', action: () => mystack.request(() => window.api.openTerminal(site.name)) }
    );
    if (site.dbName) {
      items.push({ label: `phpMyAdmin (${site.dbName})`, action: () => mystack.request(() => window.api.openUrl(`http://127.0.0.1:${data.settings.apachePort}/phpmyadmin/index.php?route=/database/structure&db=${encodeURIComponent(site.dbName)}`)) });
    }
    items.push(
      { separator: true },
      { label: 'Chỉnh sửa .env', action: () => mystack.modules.projectDetail?.open(site.name, 'env') },
      { label: 'Xóa cache & thumbs', action: async () => {
        const res = await mystack.invokeData(() => window.api.clearSiteCache(site.name));
        if (res) mystack.toast(`Đã dọn ${res.removedFiles} mục cache của ${site.name}.`, 'success');
      } },
      { label: 'Nhân bản dự án (kèm DB)', action: () => {
        mystack.modal.promptText({
          title: `Nhân bản ${site.name}`,
          label: 'Tên dự án mới',
          defaultValue: `${site.name}_copy`,
          confirmLabel: 'Nhân bản',
          onSubmit: async newName => {
            await mystack.mutate(() => window.api.projectClone({ sourceName: site.name, targetName: newName, cloneDb: Boolean(site.dbName), speedMode: 'turbo' }), `Đã nhân bản thành ${newName}.`);
          }
        });
      } },
      { label: 'Backup dự án', action: async () => {
        const res = await mystack.invokeData(() => window.api.backupCreate({ name: site.name, type: site.dbName ? 'full' : 'source' }));
        if (res) mystack.toast(`Đã tạo backup ${res.file}.`, 'success');
      } }
    );
    if (data.vipActive) {
      items.push({ label: 'Deploy lên Hosting', action: () => mystack.modules.deploy?.openForSite(site.name) });
    }
    if (site.type === 'nasani') {
      items.push({ label: 'Kiểm tra NASANI Tools', action: () => mystack.modules.nasani?.openForSite(site.name) });
    }
    items.push(
      { separator: true },
      { label: 'Đổi tên dự án', action: () => {
        mystack.modal.promptText({
          title: `Đổi tên ${site.name}`,
          label: 'Tên site/domain mới',
          defaultValue: site.name,
          confirmLabel: 'Đổi tên',
          onSubmit: async newName => {
            await mystack.mutate(() => window.api.projectRename({ oldName: site.name, newName, renameFolder: false }), `Đã đổi tên thành ${newName}.`);
          }
        });
      } },
      { label: site.archived ? 'Bỏ lưu trữ' : 'Lưu trữ dự án', action: () => mystack.mutate(() => window.api.setSite({ name: site.name, archived: !site.archived }), site.archived ? 'Đã bỏ lưu trữ.' : 'Đã lưu trữ dự án.') },
      { label: 'Đổi thư mục nguồn…', action: async () => {
        const picked = await mystack.invokeData(() => window.api.pickFolder());
        if (picked) await mystack.mutate(() => window.api.setSite({ name: site.name, path: picked.path }), `Đã đổi đường dẫn cho ${site.name}.`);
      } }
    );
    if (site.pathOverride) {
      items.push({ label: 'Gỡ khỏi danh sách', danger: true, action: () => mystack.mutate(() => window.api.removeSite(site.name), `Đã gỡ ${site.name}.`) });
    }
    return items;
  }

  function applyFilters() {
    const scope = document.querySelector('#site-scope')?.value || 'all';
    const typeFilter = document.querySelector('#site-filter-type')?.value || 'all';
    const phpFilter = document.querySelector('#site-filter-php')?.value || 'all';
    const query = mystack.searchText(document.querySelector('#site-search')?.value || '');
    const list = document.querySelector('#site-list');
    if (!list) return;
    let visible = 0;
    for (const row of list.children) {
      const archived = row.dataset.archived === 'true';
      let ok = true;
      if (scope === 'archived') ok = archived;
      else if (archived) ok = false;
      if (ok && scope === 'pinned') ok = mystack.state.pinnedSites.has(row.dataset.name);
      if (ok && scope === 'hosts') ok = row.dataset.hostStatus !== 'ready';
      if (ok && scope === 'recent') ok = Boolean(row.dataset.lastOpened);
      if (ok && typeFilter !== 'all') ok = row.dataset.type === typeFilter;
      if (ok && phpFilter !== 'all') ok = row.dataset.php === phpFilter;
      if (ok && query) ok = (row.dataset.search || '').includes(query);
      row.hidden = !ok;
      if (ok) visible += 1;
    }
    document.querySelector('#sites-count').textContent = String(visible);
    document.querySelector('#sites-no-match').hidden = visible > 0 || list.children.length === 0;
  }

  function populatePhpFilter(runtimes) {
    const select = document.querySelector('#site-filter-php');
    if (!select) return;
    const prev = select.value;
    select.replaceChildren(
      Object.assign(mystack.makeEl('option', 'field__option', 'Mọi PHP'), { value: 'all' }),
      ...runtimes.map(rt => Object.assign(mystack.makeEl('option', 'field__option', rt.name), { value: rt.id }))
    );
    if (prev && [...select.options].some(o => o.value === prev)) select.value = prev;
  }

  function render(data = mystack.state.current) {
    const list = document.querySelector('#site-list');
    if (!data || !list) return;
    const sites = data.sites || [];
    const runtimes = (data.services || []).filter(item => item.kind === 'php');
    populatePhpFilter(runtimes);

    document.querySelector('#sites-summary').textContent = `${sites.length} dự án · ${(data.hosts || []).filter(h => h.status === 'ready').length}/${sites.length} hosts sẵn sàng`;
    document.querySelector('#sites-restart').hidden = !data.apacheNeedsRestart;
    const errEl = document.querySelector('#sites-error');
    errEl.textContent = [data.siteError, data.hostsError].filter(Boolean).join('\n');
    errEl.hidden = !errEl.textContent;
    document.querySelector('#sites-empty').hidden = Boolean(sites.length) || Boolean(data.siteError);
    document.querySelector('#sites-table-wrap').hidden = !sites.length;

    const sig = JSON.stringify([sites, runtimes.map(r => [r.id, r.installed]), data.settings.phpRuntime, data.settings.apachePort, data.settings.apacheSslPort, data.settings.httpsAllSites]);
    if (sig !== signature) {
      signature = sig;
      list.replaceChildren(...sites.map(site => {
        const isEnabled = site.enabled !== false;
        const row = mystack.makeEl('tr', 'data-table__row');
        row.dataset.name = site.name;
        row.dataset.type = site.type || 'php';
        row.dataset.php = site.php || '';
        row.dataset.archived = String(Boolean(site.archived));
        row.dataset.lastOpened = site.lastOpenedAt || '';

        row.addEventListener('contextmenu', event => {
          event.preventDefault();
          mystack.dropdown.openAt(event.clientX, event.clientY, buildSiteMenuItems(site, data));
        });

        const checkCell = mystack.makeEl('td', 'data-table__cell data-table__column--check');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'check-item__input';
        checkbox.checked = mystack.state.selectedProjectNames.has(site.name);
        checkbox.setAttribute('aria-label', `Chọn ${site.name}`);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) mystack.state.selectedProjectNames.add(site.name);
          else mystack.state.selectedProjectNames.delete(site.name);
          updateBulkBar();
        });
        checkCell.append(checkbox);

        const nameCell = mystack.makeEl('th', 'data-table__cell');
        nameCell.scope = 'row';
        const itemWrap = mystack.makeEl('span', 'item-name');
        const pin = mystack.makeEl('button', 'site-pin', mystack.state.pinnedSites.has(site.name) ? '★' : '☆');
        pin.type = 'button';
        pin.addEventListener('click', () => {
          if (mystack.state.pinnedSites.has(site.name)) mystack.state.pinnedSites.delete(site.name);
          else mystack.state.pinnedSites.add(site.name);
          mystack.savePinnedSites();
          pin.textContent = mystack.state.pinnedSites.has(site.name) ? '★' : '☆';
          applyFilters();
        });
        const mark = mystack.makeEl('span', `item-name__mark item-name__mark--${site.type === 'nasani' ? 'server' : site.type === 'wordpress' ? 'database' : 'runtime'}`, site.name.slice(0, 2).toUpperCase());
        const stack = mystack.makeEl('span', 'item-name__stack');
        const link = mystack.makeEl('button', 'item-name__link', site.host);
        link.type = 'button';
        link.addEventListener('click', () => mystack.modules.projectDetail?.open(site.name));
        const sub = mystack.makeEl('span', 'item-name__sub', site.type.toUpperCase());
        sub.addEventListener('click', () => {
          const u = `${site.https ? 'https://' : 'http://'}${site.host}`;
          navigator.clipboard?.writeText(u).then(() => mystack.toast(`Đã sao chép ${u}`, 'success'));
        });
        stack.append(link, sub);
        itemWrap.append(pin, mark, stack);
        if (site.tag) {
          const tag = mystack.makeEl('span', `tag-badge${site.color ? ' tag-badge--' + site.color : ''}`, site.tag);
          itemWrap.append(tag);
        }
        nameCell.append(itemWrap);

        const statusCell = mystack.makeEl('td', 'data-table__cell');
        statusCell.append(mystack.makeEl('span', `status${isEnabled ? ' status--running' : ''}`, isEnabled ? 'Đang chạy' : 'Đang tắt'));

        const phpCell = mystack.makeEl('td', 'data-table__cell');
        const phpSelect = mystack.makeEl('select', 'field field--compact');
        phpSelect.setAttribute('aria-label', `PHP cho ${site.name}`);
        phpSelect.append(Object.assign(mystack.makeEl('option', 'field__option', `Mặc định (${data.settings.phpRuntime})`), { value: '' }));
        runtimes.forEach(rt => {
          const opt = mystack.makeEl('option', 'field__option', rt.name + (rt.installed ? '' : ' · chưa cài'));
          opt.value = rt.id;
          opt.disabled = !rt.installed;
          phpSelect.append(opt);
        });
        phpSelect.value = site.phpOverride || '';
        phpSelect.addEventListener('change', () => mystack.mutate(() => window.api.setSite({ name: site.name, php: phpSelect.value }), `Đã đổi PHP cho ${site.name}.`));
        phpCell.append(phpSelect);

        const dbCell = mystack.makeEl('td', 'data-table__cell data-table__cell--secondary');
        const dbStack = mystack.makeEl('span', 'item-name__stack');
        dbStack.append(
          mystack.makeEl('span', 'item-name__text', site.dbName || '—'),
          mystack.makeEl('span', 'item-name__sub', `${site.type.toUpperCase()} · ${site.group || 'root'}`)
        );
        dbCell.append(dbStack);

        const sslCell = mystack.makeEl('td', 'data-table__cell');
        const sw = mystack.makeEl('label', 'switch');
        const https = document.createElement('input');
        https.type = 'checkbox';
        https.className = 'switch__input';
        https.checked = Boolean(site.https);
        https.disabled = Boolean(data.settings.httpsAllSites);
        https.addEventListener('change', () => mystack.mutate(() => window.api.setSite({ name: site.name, https: https.checked }), `Đã cập nhật HTTPS cho ${site.name}.`));
        sw.append(https, mystack.makeEl('span', 'switch__track'));
        sslCell.append(sw);

        const actCell = mystack.makeEl('td', 'data-table__cell data-table__cell--actions');
        const toggleBtn = mystack.button(isEnabled ? 'Dừng' : 'Chạy', () => mystack.mutate(() => window.api.setSite({ name: site.name, enabled: !isEnabled }), isEnabled ? `Đã tắt ${site.name}.` : `Đã bật ${site.name}.`), false, isEnabled ? '' : 'primary');
        const webBtn = mystack.button('Mở ↗', () => {
          window.api.projectMarkOpened(site.name);
          const u = `${site.https ? 'https://' : 'http://'}${site.host}:${site.https ? data.settings.apacheSslPort : data.settings.apachePort}`;
          mystack.request(() => window.api.openUrl(u));
        }, false, 'quiet');
        const editBtn = mystack.button('Editor', () => {
          window.api.projectMarkOpened(site.name);
          mystack.request(() => window.api.openEditor(site.name));
        }, false, 'quiet');
        const moreBtn = mystack.button('⋯', () => mystack.dropdown.openForButton(moreBtn, buildSiteMenuItems(site, data)), false, 'quiet');
        moreBtn.setAttribute('aria-label', `Thêm thao tác cho ${site.name}`);
        actCell.append(toggleBtn);
        if (isEnabled) actCell.append(webBtn);
        actCell.append(editBtn, moreBtn);

        row.append(checkCell, nameCell, statusCell, phpCell, dbCell, sslCell, actCell);
        return row;
      }));
    }

    for (const row of list.children) {
      const site = sites.find(item => item.name === row.dataset.name);
      if (!site) continue;
      const status = data.hosts?.find(h => h.host === site.host)?.status || 'missing';
      row.dataset.hostStatus = status;
      const hints = [status === 'ready' ? (site.https ? 'https://' : 'http://') + site.host : status === 'conflict' ? 'Hosts xung đột' : 'Cần đồng bộ hosts'];
      if (site.type === 'nasani') hints.push('NASANI');
      if (site.archived) hints.push('Đã lưu trữ');
      row.dataset.search = mystack.searchText([site.name, site.host, site.directory, site.dbName, site.tag, site.type, site.php, site.group].filter(Boolean).join(' '));
      const sub = row.querySelector('.item-name__sub');
      if (sub) {
        sub.textContent = hints.join(' · ');
        sub.title = site.directory;
        sub.classList.toggle('item-name__sub--warning', status !== 'ready');
      }
    }
    applyFilters();
    updateBulkBar();
  }

  function openCreateDialog(zipPathPreset = '') {
    const dialog = document.querySelector('#site-create-dialog');
    const sourceSel = document.querySelector('#site-create-source');
    const sites = mystack.state.current?.sites || [];
    sourceSel.replaceChildren(...sites.map(s => Object.assign(mystack.makeEl('option', 'field__option', s.name), { value: s.name })));
    if (zipPathPreset) {
      document.querySelector('#site-create-mode').value = 'zip';
      document.querySelector('#site-zip-label').textContent = zipPathPreset;
      dialog.dataset.zipPath = zipPathPreset;
    }
    const syncRows = () => {
      const mode = document.querySelector('#site-create-mode').value;
      document.querySelector('#site-existing-row').hidden = mode !== 'existing';
      document.querySelector('#site-parent-row').hidden = mode === 'existing';
      document.querySelector('#site-clone-row').hidden = mode !== 'clone';
      document.querySelector('#site-zip-row').hidden = mode !== 'zip';
    };
    document.querySelector('#site-create-mode').onchange = syncRows;
    syncRows();
    dialog.showModal();
  }

  function init() {
    document.querySelector('#open-www')?.addEventListener('click', () => mystack.request(() => window.api.openPath('www')));
    document.querySelector('#trust-ca')?.addEventListener('click', () => mystack.mutate(() => window.api.trustCA(), 'Đã cài CA tin cậy.'));
    document.querySelector('#restart-apache')?.addEventListener('click', () => mystack.mutate(() => window.api.restart('apache'), 'Đã khởi động lại Apache.'));
    document.querySelector('#sync-hosts')?.addEventListener('click', () => mystack.mutate(() => window.api.syncHosts(), 'Đã đồng bộ file hosts.'));
    document.querySelector('#open-create-site')?.addEventListener('click', () => openCreateDialog());
    document.querySelector('#open-scaffold-site')?.addEventListener('click', () => mystack.modules.scaffold?.open());
    document.querySelector('#site-scope')?.addEventListener('change', applyFilters);
    document.querySelector('#site-filter-type')?.addEventListener('change', applyFilters);
    document.querySelector('#site-filter-php')?.addEventListener('change', applyFilters);
    document.querySelector('#site-search')?.addEventListener('input', applyFilters);

    document.querySelector('#site-select-all')?.addEventListener('change', event => {
      const checked = event.target.checked;
      for (const row of document.querySelector('#site-list').children) {
        if (row.hidden) continue;
        const cb = row.querySelector('.check-item__input');
        if (cb) cb.checked = checked;
        if (checked) mystack.state.selectedProjectNames.add(row.dataset.name);
        else mystack.state.selectedProjectNames.delete(row.dataset.name);
      }
      updateBulkBar();
    });

    const runBulk = async (action, label) => {
      const names = [...mystack.state.selectedProjectNames];
      if (!names.length) return;
      await mystack.mutate(() => window.api.projectBulkAction({ names, action }), label);
      mystack.state.selectedProjectNames.clear();
      updateBulkBar();
    };
    document.querySelector('#bulk-clear-cache')?.addEventListener('click', () => runBulk('clearCache', 'Đã xóa cache hàng loạt.'));
    document.querySelector('#bulk-enable')?.addEventListener('click', () => runBulk('enable', 'Đã bật các dự án đã chọn.'));
    document.querySelector('#bulk-disable')?.addEventListener('click', () => runBulk('disable', 'Đã tắt các dự án đã chọn.'));
    document.querySelector('#bulk-archive')?.addEventListener('click', () => runBulk('archive', 'Đã lưu trữ các dự án đã chọn.'));
    document.querySelector('#bulk-clear-sel')?.addEventListener('click', () => {
      mystack.state.selectedProjectNames.clear();
      document.querySelectorAll('#site-list .check-item__input').forEach(cb => { cb.checked = false; });
      updateBulkBar();
    });

    const viewEl = document.querySelector('#view-sites');
    if (viewEl) {
      viewEl.addEventListener('dragover', event => { event.preventDefault(); viewEl.classList.add('drop-zone--active'); });
      viewEl.addEventListener('dragleave', () => viewEl.classList.remove('drop-zone--active'));
      viewEl.addEventListener('drop', event => {
        event.preventDefault();
        viewEl.classList.remove('drop-zone--active');
        const file = [...(event.dataTransfer?.files || [])].find(f => f.name.toLowerCase().endsWith('.zip'));
        if (file?.path) openCreateDialog(file.path);
      });
    }

    document.querySelector('#site-create-cancel')?.addEventListener('click', () => document.querySelector('#site-create-dialog')?.close());
    document.querySelector('#site-pick-zip')?.addEventListener('click', async () => {
      const zip = await mystack.invokeData(() => window.api.pickZip());
      if (zip) {
        document.querySelector('#site-create-dialog').dataset.zipPath = zip;
        document.querySelector('#site-zip-label').textContent = zip;
      }
    });
    document.querySelector('#site-pick-existing')?.addEventListener('click', async () => {
      const picked = await mystack.invokeData(() => window.api.pickFolder());
      if (picked) {
        document.querySelector('#site-create-existing-path').value = picked.relative || picked.path;
        if (!document.querySelector('#site-create-name').value) document.querySelector('#site-create-name').value = picked.suggestedName || '';
      }
    });
    document.querySelector('#site-pick-parent')?.addEventListener('click', async () => {
      const picked = await mystack.invokeData(() => window.api.pickFolder());
      if (picked) document.querySelector('#site-create-parent-path').value = picked.relative || picked.path;
    });
    document.querySelector('#site-create-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const dialog = document.querySelector('#site-create-dialog');
      const mode = document.querySelector('#site-create-mode').value;
      const name = document.querySelector('#site-create-name').value.trim().toLowerCase();
      const payload = { name };
      if (mode === 'public') payload.template = 'public';
      if (mode === 'existing') payload.existingPath = document.querySelector('#site-create-existing-path').value.trim();
      if (mode === 'clone') payload.sourceSite = document.querySelector('#site-create-source').value;
      if (mode === 'zip') payload.zipPath = dialog.dataset.zipPath || '';
      if (mode !== 'existing') payload.parentPath = document.querySelector('#site-create-parent-path').value.trim();
      dialog.close();
      await mystack.mutate(() => window.api.createSite(payload), `Đã tạo dự án ${name}.`);
      if (document.querySelector('#site-create-autosync').checked) {
        await mystack.mutate(() => window.api.syncHosts(), 'Đã đồng bộ file hosts.');
      }
    });
  }

  mystack.modules.projects = { init, render, openCreateDialog, applyFilters };
})();
