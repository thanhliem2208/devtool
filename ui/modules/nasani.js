(() => {
  const mystack = window.MyStack;
  let lastReport = null;
  let lastComparison = null;
  let batchItems = [];
  let batchState = null;
  let batchPreselectedNames = null;
  let currentFixPreview = null;
  let currentFixContext = { scanIdsByProject: {}, projects: [] };
  let unsubscribeBatch = null;

  const BATCH_STATUS_LABEL = {
    queued: { text: 'Chờ quét', cls: 'tag-badge--accent' },
    running: { text: 'Đang quét', cls: 'tag-badge--warning' },
    completed: { text: 'Đã quét', cls: 'tag-badge--success' },
    skipped: { text: 'Bỏ qua', cls: 'tag-badge--warning' },
    stopped: { text: 'Đã dừng', cls: 'tag-badge--warning' },
    failed: { text: 'Lỗi quét', cls: 'tag-badge--danger' }
  };

  function switchTab(tab) {
    document.querySelectorAll('[data-ns-tab]').forEach(btn => {
      btn.classList.toggle('sub-tab--active', btn.dataset.nsTab === tab);
    });
    ['validator', 'batch', 'compare', 'uploads', 'cache', 'config', 'seed'].forEach(key => {
      const p = document.querySelector(`#ns-panel-${key}`);
      if (p) p.hidden = key !== tab;
    });
    if (tab === 'batch' && !batchItems.length) loadBatchPrepare();
    if (tab === 'compare') loadCompareProjects();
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

  function renderReportChecks() {
    const list = document.querySelector('#nasani-validator-list');
    if (!list) return;
    if (!lastReport) {
      list.replaceChildren(mystack.progress.emptyState({ title: 'Chưa có báo cáo', desc: 'Chọn dự án và bấm "Quét kiểm tra dự án".' }));
      return;
    }

    const sevFilter = document.querySelector('#nasani-check-filter-severity')?.value || 'all';
    const catFilter = document.querySelector('#nasani-check-filter-category')?.value || 'all';
    const checks = (lastReport.checks || []).filter(c => {
      if (sevFilter !== 'all' && c.severity !== sevFilter) return false;
      if (catFilter !== 'all' && c.category !== catFilter) return false;
      return true;
    });

    if (!checks.length) {
      list.replaceChildren(mystack.progress.emptyState({ title: 'Không có mục phù hợp', desc: 'Đổi bộ lọc mức độ hoặc nhóm lỗi để xem các mục khác.' }));
      return;
    }

    list.replaceChildren(...checks.map(c => {
      const card = mystack.makeEl('div', `validator-item validator-item--${c.severity}`);
      const head = mystack.makeEl('div', 'validator-item__head');
      head.append(
        mystack.makeEl('strong', 'validator-item__title', c.title),
        mystack.makeEl('span', `tag-badge tag-badge--${c.severity === 'ok' ? 'success' : c.severity === 'warn' ? 'warning' : 'danger'}`, `${c.category} · ${c.severity.toUpperCase()}`)
      );
      card.append(head, mystack.makeEl('p', 'validator-item__detail', c.detail));
      if (c.items?.length) {
        const ul = mystack.makeEl('ul', 'validator-item__samples');
        c.items.slice(0, 30).forEach(it => ul.append(mystack.makeEl('li', 'validator-item__sample', it)));
        card.append(ul);
      }
      return card;
    }));
  }

  function applyReportToValidator(report, initialSeverityFilter = 'all') {
    if (!report) return;
    lastReport = report;
    const sel = document.querySelector('#nasani-site-select');
    if (sel && report.project && [...sel.options].some(o => o.value === report.project)) {
      sel.value = report.project;
    }

    const badge = document.querySelector('#nasani-score-badge');
    const dbIncomplete = report.dbCoverage && !report.dbCoverage.complete;
    badge.textContent = `Điểm ${report.score}/100 · ${report.summary.error} lỗi · ${report.summary.warn} cảnh báo${dbIncomplete ? ' · DB chưa đủ' : ''}`;
    badge.className = 'tag-badge ' + (report.summary.error ? 'tag-badge--danger' : (report.summary.warn || dbIncomplete) ? 'tag-badge--warning' : 'tag-badge--success');

    const dbWarn = document.querySelector('#nasani-db-warning');
    if (dbWarn) {
      if (dbIncomplete) {
        dbWarn.hidden = false;
        dbWarn.textContent = `${(report.dbCoverage.reasons || []).join(' | ')} ${report.dbCoverage.cleanupUploadsLockReason || ''}`.trim();
      } else {
        dbWarn.hidden = true;
        dbWarn.textContent = '';
      }
    }

    const catSel = document.querySelector('#nasani-check-filter-category');
    if (catSel) {
      const cats = [...new Set((report.checks || []).map(c => c.category).filter(Boolean))];
      catSel.replaceChildren(
        Object.assign(mystack.makeEl('option', 'field__option', 'Mọi nhóm'), { value: 'all' }),
        ...cats.map(cat => Object.assign(mystack.makeEl('option', 'field__option', cat), { value: cat }))
      );
      catSel.value = 'all';
    }
    const sevSel = document.querySelector('#nasani-check-filter-severity');
    if (sevSel) sevSel.value = initialSeverityFilter || 'all';

    const fixableCount = (report.findings || []).filter(f => f.fixable && f.fixSpec).length;
    const fixBtn = document.querySelector('#nasani-fix-preview-btn');
    if (fixBtn) {
      fixBtn.disabled = fixableCount === 0;
      fixBtn.textContent = fixableCount ? `Sửa từng bản ghi (${fixableCount})` : 'Sửa từng bản ghi';
    }
    document.querySelector('#nasani-export-md').disabled = false;
    document.querySelector('#nasani-export-json').disabled = false;

    renderReportChecks();

    const locked = Boolean(report.dbCoverage?.cleanupUploadsLocked);
    const lockNotice = document.querySelector('#nasani-uploads-lock-notice');
    if (lockNotice) {
      lockNotice.hidden = !locked;
      lockNotice.textContent = locked ? (report.dbCoverage.cleanupUploadsLockReason || 'Đã khóa dọn ảnh thừa vì dữ liệu DB chưa đầy đủ.') : '';
    }

    const unused = locked ? [] : (report.unusedUploads || []);
    document.querySelector('#nasani-unused-count').textContent = String(unused.length);
    document.querySelector('#nasani-clean-uploads-btn').disabled = locked || !unused.length;
    const uWrap = document.querySelector('#nasani-unused-list');
    if (locked) {
      uWrap.replaceChildren(mystack.progress.emptyState({ title: 'Đã khóa dọn ảnh thừa', desc: 'Cần kết nối và kiểm tra đầy đủ database trước khi xác định ảnh không dùng.' }));
    } else if (!unused.length) {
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

  function openForSite(name) {
    populateSites();
    const sel = document.querySelector('#nasani-site-select');
    if (sel) sel.value = name;
    mystack.showView('nasani');
    switchTab('validator');
    runValidate();
  }

  async function openBatchForSites(names = []) {
    populateSites();
    batchPreselectedNames = new Set(names);
    mystack.showView('nasani');
    switchTab('batch');
    await loadBatchPrepare(names);
  }

  async function runValidate() {
    const name = document.querySelector('#nasani-site-select')?.value;
    if (!name) return;
    const list = document.querySelector('#nasani-validator-list');
    list.replaceChildren(...mystack.progress.skeletonCards(3));
    const report = await mystack.invokeData(() => window.api.nasaniValidate(name));
    if (!report) return;
    applyReportToValidator(report, 'all');
  }

  function populateBatchCategoryFilter() {
    const sel = document.querySelector('#nasani-batch-filter-category');
    if (!sel) return;
    const prev = sel.value;
    const cats = new Set();
    for (const item of batchItems) {
      Object.keys(item.categories || {}).forEach(c => cats.add(c));
    }
    sel.replaceChildren(
      Object.assign(mystack.makeEl('option', 'field__option', 'Mọi nhóm lỗi'), { value: 'all' }),
      ...[...cats].sort().map(c => Object.assign(mystack.makeEl('option', 'field__option', c), { value: c }))
    );
    if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  async function openReportByScanId(scanId, severityFilter = 'all') {
    if (!scanId) return;
    const report = await mystack.invokeData(() => window.api.nasaniReportsGet(scanId));
    if (!report) return;
    populateSites();
    switchTab('validator');
    applyReportToValidator(report, severityFilter);
  }

  function renderBatchList() {
    const tbody = document.querySelector('#nasani-batch-list');
    if (!tbody) return;
    populateBatchCategoryFilter();

    const sevFilter = document.querySelector('#nasani-batch-filter-severity')?.value || 'all';
    const catFilter = document.querySelector('#nasani-batch-filter-category')?.value || 'all';

    const filtered = batchItems.filter(item => {
      if (sevFilter === 'error' && !(item.errorCount > 0)) return false;
      if (sevFilter === 'warn' && !(item.warnCount > 0)) return false;
      if (sevFilter === 'db-incomplete' && !(item.dbStatus === 'unavailable' || item.dbStatus === 'partial')) return false;
      if (sevFilter === 'skipped' && !(item.status === 'skipped' || item.status === 'stopped')) return false;
      if (sevFilter === 'ok' && !(item.status === 'completed' && item.errorCount === 0 && item.warnCount === 0 && item.dbStatus === 'complete')) return false;
      if (catFilter !== 'all') {
        const catInfo = item.categories?.[catFilter];
        if (!catInfo || (catInfo.error === 0 && catInfo.warn === 0)) return false;
      }
      return true;
    });

    const summaryEl = document.querySelector('#nasani-batch-summary');
    if (summaryEl) {
      const done = batchItems.filter(i => i.status === 'completed').length;
      const skipped = batchItems.filter(i => i.status === 'skipped').length;
      const stopped = batchItems.filter(i => i.status === 'stopped').length;
      summaryEl.textContent = `${filtered.length}/${batchItems.length} hiển thị · ${done} đã quét · ${skipped} bỏ qua${stopped ? ` · ${stopped} đã dừng` : ''}`;
    }

    const fixableScans = batchItems.filter(i => i.scanId && i.fixableCount > 0);
    const batchFixBtn = document.querySelector('#nasani-batch-fix-btn');
    if (batchFixBtn) {
      batchFixBtn.disabled = fixableScans.length === 0;
      const totalFix = fixableScans.reduce((acc, it) => acc + it.fixableCount, 0);
      batchFixBtn.textContent = totalFix ? `Sửa từng bản ghi (${totalFix})` : 'Sửa từng bản ghi';
    }

    tbody.replaceChildren(...filtered.map(item => {
      const tr = mystack.makeEl('tr', 'data-table__row');

      const checkTd = mystack.makeEl('td', 'data-table__cell data-table__column--check');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'check-item__input';
      cb.dataset.batchName = item.name;
      cb.disabled = !item.compatible || batchState?.status === 'running';
      cb.checked = item.compatible && Boolean(item.selected);
      cb.addEventListener('change', () => {
        item.selected = cb.checked;
      });
      checkTd.append(cb);

      const nameTd = mystack.makeEl('td', 'data-table__cell');
      const stack = mystack.makeEl('span', 'item-name__stack');
      stack.append(
        mystack.makeEl('strong', 'item-name__text', item.name),
        mystack.makeEl('span', 'nasani-meta-path', item.directory || '—')
      );
      nameTd.append(stack);

      const dbTd = mystack.makeEl('td', 'data-table__cell');
      const dbStack = mystack.makeEl('span', 'item-name__stack');
      dbStack.append(mystack.makeEl('span', 'item-name__text', item.database || '—'));
      if (item.dbStatus === 'unavailable' || item.dbStatus === 'partial') {
        dbStack.append(mystack.makeEl('span', 'tag-badge tag-badge--danger', item.dbStatus === 'unavailable' ? 'Mất DB' : 'DB thiếu dòng'));
      }
      dbTd.append(dbStack);

      const stTd = mystack.makeEl('td', 'data-table__cell');
      const stMeta = BATCH_STATUS_LABEL[item.status] || { text: item.status, cls: 'tag-badge--accent' };
      stTd.append(mystack.makeEl('span', `tag-badge ${stMeta.cls}`, stMeta.text));

      const countTd = mystack.makeEl('td', 'data-table__cell');
      if (item.scanId) {
        const grp = mystack.makeEl('div', 'nasani-count-group');
        const errBtn = mystack.makeEl('button', `nasani-count-btn ${item.errorCount ? 'nasani-count-btn--error' : 'nasani-count-btn--ok'}`, `${item.errorCount} lỗi`);
        errBtn.type = 'button';
        errBtn.title = 'Mở báo cáo và lọc lỗi';
        errBtn.addEventListener('click', () => openReportByScanId(item.scanId, item.errorCount ? 'error' : 'all'));

        const warnBtn = mystack.makeEl('button', `nasani-count-btn ${item.warnCount ? 'nasani-count-btn--warn' : ''}`, `${item.warnCount} cảnh báo`);
        warnBtn.type = 'button';
        warnBtn.title = 'Mở báo cáo và lọc cảnh báo';
        warnBtn.addEventListener('click', () => openReportByScanId(item.scanId, item.warnCount ? 'warn' : 'all'));
        grp.append(errBtn, warnBtn);
        countTd.append(grp);
      } else {
        countTd.append(mystack.makeEl('span', 'job-row__meta', '—'));
      }

      const reasonTd = mystack.makeEl('td', 'data-table__cell');
      reasonTd.append(mystack.makeEl('span', 'job-row__meta', item.reason || (item.cleanupUploadsLocked ? 'Đã khóa dọn ảnh thừa' : (item.status === 'completed' ? `Điểm ${item.score}/100` : ''))));

      tr.append(checkTd, nameTd, dbTd, stTd, countTd, reasonTd);
      return tr;
    }));
  }

  function applyBatchSnapshot(snapshot) {
    if (!snapshot) return;
    batchState = snapshot;
    const prevSelected = new Map(batchItems.map(i => [i.name, Boolean(i.selected)]));
    batchItems = (snapshot.items || []).map(it => ({
      ...it,
      selected: prevSelected.has(it.name) ? prevSelected.get(it.name) : it.compatible
    }));

    const running = snapshot.status === 'running';
    const badge = document.querySelector('#nasani-batch-status-badge');
    if (badge) {
      badge.textContent = running
        ? (snapshot.stopRequested ? 'Đang dừng…' : `Đang quét ${snapshot.currentProject || ''}`.trim())
        : snapshot.status === 'stopped' ? 'Đã dừng' : 'Hoàn tất';
      badge.className = 'tag-badge ' + (running ? 'tag-badge--warning' : snapshot.status === 'stopped' ? 'tag-badge--warning' : 'tag-badge--success');
    }

    const startBtn = document.querySelector('#nasani-batch-start-btn');
    const stopBtn = document.querySelector('#nasani-batch-stop-btn');
    if (startBtn) startBtn.disabled = running;
    if (stopBtn) stopBtn.disabled = !running || Boolean(snapshot.stopRequested);

    const wrap = document.querySelector('#nasani-batch-progress-wrap');
    const bar = document.querySelector('#nasani-batch-progress-bar');
    const lbl = document.querySelector('#nasani-batch-progress-label');
    if (wrap) wrap.hidden = false;
    if (bar) bar.value = Number(snapshot.percent ?? 0);
    if (lbl) lbl.textContent = snapshot.message || (running ? 'Đang quét hàng loạt…' : 'Hoàn tất.');

    renderBatchList();
  }

  async function loadBatchPrepare(preselectNames = null) {
    const list = await mystack.invokeData(() => window.api.nasaniBatchPrepare([]));
    if (!list) return;
    const filterSet = preselectNames ? new Set(preselectNames) : batchPreselectedNames;
    batchPreselectedNames = null;
    batchItems = list.map(it => ({
      ...it,
      status: it.compatible ? 'queued' : 'skipped',
      selected: it.compatible && (!filterSet || filterSet.has(it.name)),
      scanId: '',
      score: null,
      errorCount: 0,
      warnCount: 0,
      okCount: 0,
      fixableCount: 0,
      dbStatus: it.compatible ? 'pending' : 'skipped',
      cleanupUploadsLocked: false,
      categories: {}
    }));
    const existing = await window.api.nasaniBatchStatus?.().catch(() => null);
    if (existing?.ok && existing.data?.status === 'running') {
      applyBatchSnapshot(existing.data);
      return;
    }
    const badge = document.querySelector('#nasani-batch-status-badge');
    if (badge) {
      badge.textContent = `${batchItems.filter(i => i.compatible).length} tương thích · ${batchItems.filter(i => !i.compatible).length} bỏ qua`;
      badge.className = 'tag-badge tag-badge--accent';
    }
    renderBatchList();
  }

  async function loadCompareProjects() {
    const sel = document.querySelector('#nasani-compare-project');
    if (!sel) return;
    const prev = sel.value;
    const sites = (mystack.state.current?.sites || []).map(s => s.name);
    const reportsRes = await window.api.nasaniReportsList?.({ limit: 200 }).catch(() => null);
    const fromReports = reportsRes?.ok ? (reportsRes.data || []).map(r => r.project) : [];
    const names = [...new Set([...fromReports, ...sites])].filter(Boolean).sort();
    sel.replaceChildren(...names.map(n => Object.assign(mystack.makeEl('option', 'field__option', n), { value: n })));
    if (names.includes(prev)) sel.value = prev;
    else if (lastReport?.project && names.includes(lastReport.project)) sel.value = lastReport.project;
    await loadCompareScans();
  }

  async function loadCompareScans() {
    const project = document.querySelector('#nasani-compare-project')?.value || '';
    const baseSel = document.querySelector('#nasani-compare-base');
    const targetSel = document.querySelector('#nasani-compare-target');
    if (!baseSel || !targetSel) return;
    if (!project) {
      baseSel.replaceChildren();
      targetSel.replaceChildren();
      return;
    }
    const reports = await mystack.invokeData(() => window.api.nasaniReportsList({ project, limit: 100 }));
    if (!reports) return;
    const formatOpt = r => {
      const time = r.checkedAt ? new Date(r.checkedAt).toLocaleString('vi-VN') : '';
      const dbTag = r.dbStatus && r.dbStatus !== 'complete' ? ` · DB:${r.dbStatus}` : '';
      return `${time} · ${r.summary?.error || 0} lỗi / ${r.summary?.warn || 0} cảnh báo${dbTag}`;
    };
    const makeOpts = () => reports.map(r => Object.assign(mystack.makeEl('option', 'field__option', formatOpt(r)), { value: r.scanId }));
    baseSel.replaceChildren(...makeOpts());
    targetSel.replaceChildren(...makeOpts());
    if (reports.length >= 2) {
      targetSel.selectedIndex = 0;
      baseSel.selectedIndex = 1;
    }
  }

  function renderComparison(diff) {
    lastComparison = diff;
    const badge = document.querySelector('#nasani-compare-badge');
    const summaryEl = document.querySelector('#nasani-compare-summary');
    const warnEl = document.querySelector('#nasani-compare-warning');
    const listEl = document.querySelector('#nasani-compare-list');
    document.querySelector('#nasani-compare-export-md').disabled = !diff;
    document.querySelector('#nasani-compare-export-json').disabled = !diff;
    if (!diff) return;

    badge.textContent = `${diff.project || ''} · ${diff.summary.new} mới · ${diff.summary.resolved} hết · ${diff.summary.unchecked} chưa kiểm tra`;
    badge.className = 'tag-badge ' + (diff.summary.new ? 'tag-badge--danger' : diff.summary.unchecked ? 'tag-badge--warning' : 'tag-badge--success');

    if (diff.target?.dbStatus && diff.target.dbStatus !== 'complete') {
      warnEl.hidden = false;
      warnEl.textContent = `Lần quét mới có DB trạng thái "${diff.target.dbStatus}": ${(diff.target.reasons || []).join(' | ')}. Các lỗi cũ không được kết luận là đã hết.`;
    } else {
      warnEl.hidden = true;
      warnEl.textContent = '';
    }

    summaryEl.replaceChildren(
      mystack.makeEl('span', 'nasani-diff-pill nasani-diff-pill--new', `Lỗi mới: ${diff.summary.new}`),
      mystack.makeEl('span', 'nasani-diff-pill nasani-diff-pill--persisting', `Còn tồn tại: ${diff.summary.persisting}`),
      mystack.makeEl('span', 'nasani-diff-pill nasani-diff-pill--resolved', `Đã hết: ${diff.summary.resolved}`),
      mystack.makeEl('span', 'nasani-diff-pill nasani-diff-pill--unchecked', `Chưa kiểm tra được: ${diff.summary.unchecked}`)
    );

    const groups = [
      { key: 'new', title: 'Lỗi mới phát sinh', cls: 'error', badgeCls: 'danger' },
      { key: 'persisting', title: 'Lỗi còn tồn tại', cls: 'warn', badgeCls: 'warning' },
      { key: 'unchecked', title: 'Chưa kiểm tra được (không kết luận đã hết)', cls: 'warn', badgeCls: 'accent' },
      { key: 'resolved', title: 'Lỗi đã hết', cls: 'ok', badgeCls: 'success' }
    ];

    const cards = [];
    for (const g of groups) {
      const items = diff[g.key] || [];
      const card = mystack.makeEl('div', `validator-item validator-item--${g.cls}`);
      const head = mystack.makeEl('div', 'validator-item__head');
      head.append(
        mystack.makeEl('strong', 'validator-item__title', g.title),
        mystack.makeEl('span', `tag-badge tag-badge--${g.badgeCls}`, `${items.length} mục`)
      );
      card.append(head);
      if (!items.length) {
        card.append(mystack.makeEl('p', 'validator-item__detail', 'Không có mục nào.'));
      } else {
        const ul = mystack.makeEl('ul', 'validator-item__samples');
        items.slice(0, 60).forEach(it => {
          const ref = it.recordId ? `${it.table || 'db'}#${it.recordId}` : (it.path || it.code);
          const extra = it.uncheckedReason ? ` — ${it.uncheckedReason}` : '';
          ul.append(mystack.makeEl('li', 'validator-item__sample', `[${String(it.severity || 'warn').toUpperCase()}] ${it.code} (${ref}): ${it.message}${extra}`));
        });
        card.append(ul);
      }
      cards.push(card);
    }
    listEl.replaceChildren(...cards);
  }

  async function openRecordFixModal({ scanIds = [], report = null, projects = [], scanIdsByProject = {} } = {}) {
    const dialog = document.querySelector('#nasani-record-fix-dialog');
    if (!dialog) return;
    const payload = scanIds.length ? { scanIds } : (report ? { report } : {});
    const preview = await mystack.invokeData(() => window.api.nasaniFixPreviewRecords(payload));
    if (!preview) return;
    if (!preview.records?.length) {
      mystack.toast('Không có bản ghi nào có thể sửa tự động.', 'info');
      return;
    }

    currentFixPreview = preview;
    currentFixContext = { scanIdsByProject, projects };

    document.querySelector('#nasani-record-fix-meta').textContent =
      `Database ảnh hưởng: ${preview.databases.join(', ')} · Đã gộp ${preview.deduplicatedCount} mục trùng DB dùng chung. Hệ thống tự backup từng DB trước khi ghi và quét lại sau khi sửa.`;

    const conflictEl = document.querySelector('#nasani-record-fix-conflicts');
    if (preview.conflicts?.length) {
      conflictEl.hidden = false;
      conflictEl.textContent = `Phát hiện ${preview.conflicts.length} xung đột giá trị trên DB dùng chung — các bản ghi xung đột đã bị khóa chọn.`;
    } else {
      conflictEl.hidden = true;
      conflictEl.textContent = '';
    }

    const resEl = document.querySelector('#nasani-record-fix-result');
    resEl.hidden = true;
    resEl.replaceChildren();

    const submitBtn = document.querySelector('#nasani-record-fix-submit');
    submitBtn.disabled = false;
    submitBtn.hidden = false;

    const listEl = document.querySelector('#nasani-record-fix-list');
    document.querySelector('#nasani-record-fix-count').textContent = `${preview.records.length} bản ghi`;
    const allCb = document.querySelector('#nasani-record-fix-all');
    allCb.checked = false;

    listEl.replaceChildren(...preview.records.map((rec, idx) => {
      const tr = mystack.makeEl('tr', 'data-table__row');

      const cbTd = mystack.makeEl('td', 'data-table__cell data-table__column--check');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'check-item__input';
      cb.dataset.recIdx = String(idx);
      cb.disabled = Boolean(rec.conflict);
      cb.checked = false;
      cbTd.append(cb);

      const dbTd = mystack.makeEl('td', 'data-table__cell');
      const dbStack = mystack.makeEl('span', 'item-name__stack');
      dbStack.append(
        mystack.makeEl('strong', 'item-name__text', rec.database),
        mystack.makeEl('span', 'nasani-meta-path', rec.table)
      );
      dbTd.append(dbStack);

      const idTd = mystack.makeEl('td', 'data-table__cell');
      idTd.append(mystack.makeEl('strong', 'item-name__text', `#${rec.recordId}`));

      const chTd = mystack.makeEl('td', 'data-table__cell');
      const chList = mystack.makeEl('div', 'nasani-change-list');
      for (const ch of rec.changes) {
        const line = mystack.makeEl('div', 'nasani-change-line');
        line.append(
          mystack.makeEl('span', 'nasani-change-col', `${ch.column}:`),
          mystack.makeEl('span', 'nasani-change-before', ch.before || '(rỗng)'),
          mystack.makeEl('span', 'nasani-change-arrow', '→'),
          mystack.makeEl('span', 'nasani-change-after', ch.after || '(rỗng)')
        );
        chList.append(line);
      }
      if (rec.conflictDetail) {
        chList.append(mystack.makeEl('span', 'sched-error-text', rec.conflictDetail));
      }
      chTd.append(chList);

      const projTd = mystack.makeEl('td', 'data-table__cell');
      const badges = mystack.makeEl('div', 'nasani-shared-badges');
      (rec.projects || []).forEach(p => {
        badges.append(mystack.makeEl('span', `tag-badge ${rec.projects.length > 1 ? 'tag-badge--warning' : 'tag-badge--accent'}`, p));
      });
      projTd.append(badges);

      tr.append(cbTd, dbTd, idTd, chTd, projTd);
      return tr;
    }));

    allCb.onchange = () => {
      listEl.querySelectorAll('.check-item__input:not(:disabled)').forEach(cb => {
        cb.checked = allCb.checked;
      });
    };

    dialog.showModal();
  }

  async function submitRecordFixes(event) {
    event.preventDefault();
    if (!currentFixPreview) return;
    const selected = [...document.querySelectorAll('#nasani-record-fix-list .check-item__input:checked')]
      .map(cb => currentFixPreview.records[Number(cb.dataset.recIdx)])
      .filter(Boolean);
    if (!selected.length) {
      mystack.toast('Chọn ít nhất 1 bản ghi cần sửa.', 'warning');
      return;
    }

    const submitBtn = document.querySelector('#nasani-record-fix-submit');
    submitBtn.disabled = true;

    const projectSet = new Set([
      ...(currentFixContext.projects || []),
      ...selected.flatMap(r => r.projects || [])
    ]);

    const res = await mystack.invokeData(() => window.api.nasaniFixApplyRecords({
      records: selected,
      projectsToRescan: [...projectSet],
      previousScanIds: currentFixContext.scanIdsByProject || {}
    }));
    submitBtn.disabled = false;
    if (!res) return;

    const resEl = document.querySelector('#nasani-record-fix-result');
    resEl.hidden = false;
    const summaryCard = mystack.makeEl('div', `validator-item validator-item--${res.skipped.length ? 'warn' : 'ok'}`);
    summaryCard.append(
      mystack.makeEl('strong', 'validator-item__title', `Đã sửa ${res.applied.length} bản ghi · Bỏ qua ${res.skipped.length} · Backup ${res.backups.length} DB`),
      mystack.makeEl('p', 'validator-item__detail', `File backup: ${res.backups.map(b => b.file).join(', ') || '—'}`)
    );
    const details = mystack.makeEl('ul', 'validator-item__samples');
    res.applied.forEach(a => details.append(mystack.makeEl('li', 'validator-item__sample', `[ĐÃ SỬA] ${a.database}.${a.table}#${a.recordId}`)));
    res.skipped.forEach(s => details.append(mystack.makeEl('li', 'validator-item__sample', `[BỎ QUA] ${s.database}.${s.table}#${s.recordId}: ${s.reason}`)));
    res.rescanned.forEach(rs => {
      if (rs.diff) {
        details.append(mystack.makeEl('li', 'validator-item__sample', `[QUÉT LẠI ${rs.project}] ${rs.diff.summary.resolved} lỗi đã hết · ${rs.diff.summary.persisting} còn tồn tại · ${rs.diff.summary.new} mới · ${rs.diff.summary.unchecked} chưa kiểm tra được`));
      }
    });
    summaryCard.append(details);
    resEl.replaceChildren(summaryCard);
    submitBtn.hidden = true;

    if (res.rescanned?.length) {
      const updatedForCurrent = res.rescanned.find(rs => rs.project === lastReport?.project) || res.rescanned[0];
      if (updatedForCurrent?.report) applyReportToValidator(updatedForCurrent.report, 'all');
      if (updatedForCurrent?.diff) lastComparison = updatedForCurrent.diff;
    }

    if (batchItems.length && res.rescanned?.length) {
      for (const rs of res.rescanned) {
        const bi = batchItems.find(i => i.name === rs.project);
        if (bi && rs.report) {
          bi.scanId = rs.report.scanId;
          bi.score = rs.report.score;
          bi.errorCount = rs.report.summary?.error || 0;
          bi.warnCount = rs.report.summary?.warn || 0;
          bi.okCount = rs.report.summary?.ok || 0;
          bi.fixableCount = (rs.report.findings || []).filter(f => f.fixable && f.fixSpec).length;
          bi.dbStatus = rs.report.dbCoverage?.status || 'complete';
          bi.cleanupUploadsLocked = Boolean(rs.report.dbCoverage?.cleanupUploadsLocked);
        }
      }
      renderBatchList();
    }

    mystack.toast(`Đã sửa ${res.applied.length} bản ghi và quét lại dự án.`, res.skipped.length ? 'warning' : 'success');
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
    document.querySelector('#nasani-check-filter-severity')?.addEventListener('change', renderReportChecks);
    document.querySelector('#nasani-check-filter-category')?.addEventListener('change', renderReportChecks);
    document.querySelector('#nasani-site-select')?.addEventListener('change', () => {
      loadInspect();
      loadConfigs();
    });

    document.querySelector('#nasani-fix-preview-btn')?.addEventListener('click', () => {
      if (!lastReport) return;
      const scanIdsByProject = lastReport.project && lastReport.scanId ? { [lastReport.project]: lastReport.scanId } : {};
      openRecordFixModal({
        report: lastReport,
        projects: lastReport.project ? [lastReport.project] : [],
        scanIdsByProject
      });
    });

    document.querySelector('#nasani-export-md')?.addEventListener('click', () => {
      if (lastReport) mystack.request(() => window.api.nasaniExportReport(lastReport, 'markdown'), 'Đã xuất báo cáo Markdown.');
    });
    document.querySelector('#nasani-export-json')?.addEventListener('click', () => {
      if (lastReport) mystack.request(() => window.api.nasaniExportReport(lastReport, 'json'), 'Đã xuất báo cáo JSON.');
    });

    document.querySelector('#nasani-batch-refresh')?.addEventListener('click', () => loadBatchPrepare());
    document.querySelector('#nasani-batch-select-nasani')?.addEventListener('click', () => {
      batchItems.forEach(it => { it.selected = it.compatible; });
      renderBatchList();
    });
    document.querySelector('#nasani-batch-check-all')?.addEventListener('change', event => {
      const checked = event.target.checked;
      batchItems.forEach(it => { if (it.compatible) it.selected = checked; });
      renderBatchList();
    });
    document.querySelector('#nasani-batch-filter-severity')?.addEventListener('change', renderBatchList);
    document.querySelector('#nasani-batch-filter-category')?.addEventListener('change', renderBatchList);
    document.querySelector('#nasani-batch-start-btn')?.addEventListener('click', async () => {
      const selectedNames = batchItems.filter(i => i.selected && i.compatible).map(i => i.name);
      if (!selectedNames.length) {
        mystack.toast('Chọn ít nhất 1 dự án tương thích để quét.', 'warning');
        return;
      }
      const started = await mystack.invokeData(() => window.api.nasaniBatchStart(selectedNames));
      if (started?.batch) applyBatchSnapshot(started.batch);
    });
    document.querySelector('#nasani-batch-stop-btn')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.nasaniBatchStop());
      if (res?.batch) applyBatchSnapshot(res.batch);
      mystack.toast('Đã gửi yêu cầu dừng sau dự án đang chạy.', 'info');
    });
    document.querySelector('#nasani-batch-fix-btn')?.addEventListener('click', () => {
      const scanned = batchItems.filter(i => i.scanId && i.fixableCount > 0);
      if (!scanned.length) return;
      const scanIdsByProject = {};
      scanned.forEach(i => { scanIdsByProject[i.name] = i.scanId; });
      openRecordFixModal({
        scanIds: scanned.map(i => i.scanId),
        projects: scanned.map(i => i.name),
        scanIdsByProject
      });
    });

    document.querySelector('#nasani-compare-project')?.addEventListener('change', loadCompareScans);
    document.querySelector('#nasani-compare-run-btn')?.addEventListener('click', async () => {
      const baseId = document.querySelector('#nasani-compare-base')?.value;
      const targetId = document.querySelector('#nasani-compare-target')?.value;
      if (!baseId || !targetId) {
        mystack.toast('Cần chọn cả lần quét gốc và lần quét đích.', 'warning');
        return;
      }
      const diff = await mystack.invokeData(() => window.api.nasaniReportsCompare(baseId, targetId));
      if (diff) renderComparison(diff);
    });
    document.querySelector('#nasani-compare-export-md')?.addEventListener('click', () => {
      if (lastComparison) mystack.request(() => window.api.nasaniExportReport(null, 'markdown', lastComparison), 'Đã xuất báo cáo so sánh Markdown.');
    });
    document.querySelector('#nasani-compare-export-json')?.addEventListener('click', () => {
      if (lastComparison) mystack.request(() => window.api.nasaniExportReport(null, 'json', lastComparison), 'Đã xuất báo cáo so sánh JSON.');
    });

    const fixDialog = document.querySelector('#nasani-record-fix-dialog');
    document.querySelector('#nasani-record-fix-close')?.addEventListener('click', () => fixDialog?.close());
    document.querySelector('#nasani-record-fix-cancel')?.addEventListener('click', () => fixDialog?.close());
    document.querySelector('#nasani-record-fix-form')?.addEventListener('submit', submitRecordFixes);

    if (window.api.onNasaniBatchProgress && !unsubscribeBatch) {
      unsubscribeBatch = window.api.onNasaniBatchProgress(applyBatchSnapshot);
    }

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
          const res = await mystack.invokeData(() => window.api.nasaniCleanUploads(name, files, lastReport?.dbCoverage || null));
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

  mystack.modules.nasani = { init, populateSites, openForSite, openBatchForSites, runValidate };
})();
