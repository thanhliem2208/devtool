(() => {
  const mystack = window.MyStack;
  let lastReport = null;

  function switchTab(tab) {
    document.querySelectorAll('[data-ns-tab]').forEach(btn => {
      btn.classList.toggle('sub-tab--active', btn.dataset.nsTab === tab);
    });
    ['validator', 'uploads', 'cache', 'config', 'seed'].forEach(key => {
      const p = document.querySelector(`#ns-panel-${key}`);
      if (p) p.hidden = key !== tab;
    });
    if (tab === 'config') loadConfigs();
    if (tab === 'cache') loadInspect();
    if (tab === 'seed') loadSeedOptions();
  }

  function populateSites() {
    const sel = document.querySelector('#nasani-site-select');
    if (!sel) return;
    const prev = sel.value;
    const sites = mystack.state.current?.sites || [];
    const ordered = [...sites].sort((a, b) => (b.type === 'nasani' ? 1 : 0) - (a.type === 'nasani' ? 1 : 0));
    sel.replaceChildren(...ordered.map(s => Object.assign(mystack.makeEl('option', 'field__option', `${s.name} (${s.type.toUpperCase()})`), { value: s.name })));
    if (ordered.some(s => s.name === prev)) sel.value = prev;
  }

  function openForSite(name) {
    populateSites();
    const sel = document.querySelector('#nasani-site-select');
    if (sel) sel.value = name;
    mystack.showView('nasani');
    runValidate();
  }

  async function runValidate() {
    const name = document.querySelector('#nasani-site-select')?.value;
    if (!name) return;
    const list = document.querySelector('#nasani-validator-list');
    list.replaceChildren(...mystack.progress.skeletonCards(3));
    const report = await mystack.invokeData(() => window.api.nasaniValidate(name));
    if (!report) return;
    lastReport = report;
    const badge = document.querySelector('#nasani-score-badge');
    badge.textContent = `Điểm ${report.score}/100 · ${report.summary.error} lỗi · ${report.summary.warn} cảnh báo`;
    badge.className = 'tag-badge ' + (report.summary.error ? 'tag-badge--danger' : report.summary.warn ? 'tag-badge--warning' : 'tag-badge--success');
    const fixable = report.checks.some(c => c.fixable);
    document.querySelector('#nasani-fix-preview-btn').disabled = !fixable;
    document.querySelector('#nasani-export-md').disabled = false;
    document.querySelector('#nasani-export-json').disabled = false;

    list.replaceChildren(...report.checks.map(c => {
      const card = mystack.makeEl('div', `validator-item validator-item--${c.severity}`);
      const head = mystack.makeEl('div', 'validator-item__head');
      head.append(
        mystack.makeEl('strong', 'validator-item__title', c.title),
        mystack.makeEl('span', `tag-badge tag-badge--${c.severity === 'ok' ? 'success' : c.severity === 'warn' ? 'warning' : 'danger'}`, `${c.category} · ${c.severity.toUpperCase()}`)
      );
      card.append(head, mystack.makeEl('p', 'validator-item__detail', c.detail));
      if (c.items?.length) {
        const ul = mystack.makeEl('ul', 'validator-item__samples');
        c.items.slice(0, 20).forEach(it => ul.append(mystack.makeEl('li', 'validator-item__sample', it)));
        card.append(ul);
      }
      return card;
    }));

    const unused = report.unusedUploads || [];
    document.querySelector('#nasani-unused-count').textContent = String(unused.length);
    document.querySelector('#nasani-clean-uploads-btn').disabled = !unused.length;
    const uWrap = document.querySelector('#nasani-unused-list');
    if (!unused.length) {
      uWrap.replaceChildren(mystack.progress.emptyState({ title: 'Không có ảnh thừa', desc: 'Tất cả file trong upload/ đều đang được DB tham chiếu.' }));
    } else {
      uWrap.replaceChildren(...unused.map(u => {
        const label = mystack.makeEl('label', 'check-item');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'check-item__input';
        cb.value = u.path;
        label.append(cb, mystack.makeEl('span', 'check-item__label', `upload/${u.path} (${mystack.formatBytes(u.sizeBytes)})`));
        return label;
      }));
    }
  }

  async function loadInspect() {
    const name = document.querySelector('#nasani-site-select')?.value;
    if (!name) return;
    const res = await mystack.invokeData(() => window.api.nasaniInspect(name));
    if (!res) return;
    document.querySelector('#nasani-size-summary').textContent =
      `Thumbs: ${mystack.formatBytes(res.sizes.thumbsBytes)} · Caches: ${mystack.formatBytes(res.sizes.cachesBytes)} · Upload: ${mystack.formatBytes(res.sizes.uploadBytes)} · Ngôn ngữ: ${res.activeLangs.join(', ') || '—'}`;
    if (res.env?.APP_URL) document.querySelector('#nasani-domain-url').value = res.env.APP_URL;
    if (res.env?.SITE_PATH) document.querySelector('#nasani-domain-path').value = res.env.SITE_PATH;
  }

  async function loadConfigs() {
    const name = document.querySelector('#nasani-site-select')?.value;
    if (!name) return;
    const files = await mystack.invokeData(() => window.api.nasaniConfigsList(name));
    const sel = document.querySelector('#nasani-config-file');
    if (!files?.length) {
      sel.replaceChildren();
      document.querySelector('#nasani-config-editor').value = '';
      return;
    }
    sel.replaceChildren(...files.map(f => Object.assign(mystack.makeEl('option', 'field__option', f.name), { value: f.name })));
    const read = await mystack.invokeData(() => window.api.nasaniConfigsRead(name, sel.value));
    if (read) document.querySelector('#nasani-config-editor').value = read.content;
  }

  async function loadSeedOptions() {
    const info = await window.api.scaffoldInfo().catch(() => null);
    const dbRes = await window.api.databases().catch(() => null);
    const dbSel = document.querySelector('#nasani-seed-db');
    const sqlSel = document.querySelector('#nasani-seed-file');
    if (dbRes?.ok) {
      dbSel.replaceChildren(...dbRes.data.map(d => Object.assign(mystack.makeEl('option', 'field__option', d), { value: d })));
    }
    const samples = info?.ok ? (info.data.sources?.sqlSamples || []) : [];
    sqlSel.replaceChildren(...samples.map(s => Object.assign(mystack.makeEl('option', 'field__option', s.name), { value: s.name })));
  }

  function init() {
    document.querySelectorAll('[data-ns-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.nsTab));
    });
    document.querySelector('#nasani-validate-btn')?.addEventListener('click', runValidate);
    document.querySelector('#nasani-site-select')?.addEventListener('change', () => {
      loadInspect();
      loadConfigs();
    });
    document.querySelector('#nasani-fix-preview-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#nasani-site-select').value;
      const res = await mystack.invokeData(() => window.api.nasaniFixPreview(name));
      if (!res?.fixes?.length) { mystack.toast('Không có lỗi nào cần sửa tự động.', 'info'); return; }
      const previewText = res.fixes.map(f => `• ${f.title}\n  ${f.sql}`).join('\n\n');
      mystack.modal.confirmAction({
        title: 'Xem trước sửa lỗi NASANICORE',
        description: `Hệ thống sẽ tự backup database trước khi chạy:\n\n${previewText}`,
        confirmLabel: 'Backup & Áp dụng',
        danger: true,
        onConfirm: async () => {
          const applied = await mystack.invokeData(() => window.api.nasaniFixApply(name, '', res.fixes.map(f => f.fixId)));
          if (applied) {
            mystack.toast(`Đã sửa ${applied.applied.length} mục (đã backup DB).`, 'success');
            runValidate();
          }
        }
      });
    });
    document.querySelector('#nasani-export-md')?.addEventListener('click', () => {
      if (lastReport) mystack.request(() => window.api.nasaniExportReport(lastReport, 'markdown'), 'Đã xuất báo cáo Markdown.');
    });
    document.querySelector('#nasani-export-json')?.addEventListener('click', () => {
      if (lastReport) mystack.request(() => window.api.nasaniExportReport(lastReport, 'json'), 'Đã xuất báo cáo JSON.');
    });
    document.querySelector('#nasani-clean-uploads-btn')?.addEventListener('click', () => {
      const name = document.querySelector('#nasani-site-select').value;
      const files = [...document.querySelectorAll('#nasani-unused-list .check-item__input:checked')].map(el => el.value);
      if (!files.length) { mystack.toast('Chọn ít nhất 1 file cần xóa.', 'warning'); return; }
      mystack.modal.confirmAction({
        title: 'Xóa ảnh không sử dụng',
        description: `Sẽ xóa vĩnh viễn ${files.length} file trong upload/ của ${name}. Tiếp tục?`,
        confirmLabel: 'Xóa file',
        danger: true,
        onConfirm: async () => {
          const res = await mystack.invokeData(() => window.api.nasaniCleanUploads(name, files));
          if (res) {
            mystack.toast(`Đã xóa ${res.removed} file (${mystack.formatBytes(res.freedBytes)}).`, 'success');
            runValidate();
          }
        }
      });
    });
    document.querySelector('#nasani-clear-cache-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#nasani-site-select').value;
      const res = await mystack.invokeData(() => window.api.clearSiteCache(name));
      if (res) { mystack.toast(`Đã dọn ${res.removedFiles} mục cache.`, 'success'); loadInspect(); }
    });
    document.querySelector('#nasani-clear-thumbs-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#nasani-site-select').value;
      const res = await mystack.invokeData(() => window.api.nasaniClearThumbs(name, ''));
      if (res) { mystack.toast(`Đã xóa ${res.removedFiles} mục thumbs.`, 'success'); loadInspect(); }
    });
    document.querySelector('#nasani-switch-domain-btn')?.addEventListener('click', async () => {
      const name = document.querySelector('#nasani-site-select').value;
      const res = await mystack.invokeData(() => window.api.nasaniSwitchDomain({
        name,
        mode: document.querySelector('#nasani-domain-mode').value,
        url: document.querySelector('#nasani-domain-url').value.trim(),
        sitePath: document.querySelector('#nasani-domain-path').value.trim()
      }));
      if (res) mystack.toast('Đã cập nhật domain trong .env (đã tạo .env.bak).', 'success');
    });
    document.querySelector('#nasani-config-file')?.addEventListener('change', async event => {
      const name = document.querySelector('#nasani-site-select').value;
      const read = await mystack.invokeData(() => window.api.nasaniConfigsRead(name, event.target.value));
      if (read) document.querySelector('#nasani-config-editor').value = read.content;
    });
    document.querySelector('#nasani-config-save')?.addEventListener('click', async () => {
      const name = document.querySelector('#nasani-site-select').value;
      const file = document.querySelector('#nasani-config-file').value;
      const content = document.querySelector('#nasani-config-editor').value;
      const saved = await mystack.invokeData(() => window.api.nasaniConfigsWrite(name, file, content));
      if (saved) mystack.toast(`Đã lưu ${file} (tự động tạo .bak).`, 'success');
    });
    document.querySelector('#nasani-open-sql-samples')?.addEventListener('click', () => mystack.request(() => window.api.openPath('sqlSamples')));
    document.querySelector('#nasani-seed-run-btn')?.addEventListener('click', () => {
      const name = document.querySelector('#nasani-site-select').value;
      const dbName = document.querySelector('#nasani-seed-db').value;
      const sqlFile = document.querySelector('#nasani-seed-file').value;
      if (!dbName || !sqlFile) return;
      mystack.modal.confirmAction({
        title: 'Nạp Seed SQL',
        description: `Sẽ backup ${dbName} trước khi nạp ${sqlFile}. Tiếp tục?`,
        confirmLabel: 'Backup & Nạp',
        onConfirm: () => mystack.mutate(() => window.api.nasaniSeedRun({ name, dbName, sqlFile, backupFirst: true }), `Đã nạp ${sqlFile} vào ${dbName}.`)
      });
    });
  }

  mystack.modules.nasani = { init, populateSites, openForSite, runValidate };
})();
