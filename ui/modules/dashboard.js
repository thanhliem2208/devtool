(() => {
  const mystack = window.MyStack;
  let pollTimer = null;
  let lastStorageAt = 0;

  const JOB_STATUS_LABELS = {
    queued: { text: 'Đang chờ', cls: 'status--queued' },
    running: { text: 'Đang chạy', cls: 'status--running' },
    completed: { text: 'Hoàn tất', cls: 'status--installed' },
    failed: { text: 'Thất bại', cls: 'status--danger' },
    cancelled: { text: 'Đã hủy', cls: 'status--stopped' },
    interrupted: { text: 'Gián đoạn', cls: 'status--warning' }
  };

  const JOB_TYPE_LABELS = {
    backup: 'Sao lưu',
    backup_test: 'Thử phục hồi',
    deploy: 'Deploy',
    deploy_sync_db: 'Đồng bộ DB',
    deploy_rollback: 'Rollback file'
  };

  function setBar(el, percent) {
    if (!el) return;
    const pct = Math.max(0, Math.min(100, Number(percent || 0)));
    el.style.inlineSize = `${pct}%`;
    el.className = 'meter__fill ' + (pct >= 85 ? 'meter__fill--danger' : pct >= 65 ? 'meter__fill--warning' : 'meter__fill--success');
  }

  function renderJobs(items = []) {
    const list = document.querySelector('#dash-jobs-list');
    const countEl = document.querySelector('#dash-jobs-count');
    if (!list) return;
    const jobs = Array.isArray(items) ? items : [];
    if (countEl) countEl.textContent = String(jobs.length);
    if (!jobs.length) {
      const li = mystack.makeEl('li', 'activity-item');
      li.append(mystack.makeEl('span', 'activity-item__meta', 'Chưa có tác vụ nền nào.'));
      list.replaceChildren(li);
      return;
    }

    list.replaceChildren(...jobs.slice(0, 20).map(job => {
      const li = mystack.makeEl('li', 'job-row');
      const top = mystack.makeEl('div', 'job-row__top');
      const info = mystack.makeEl('div', 'job-row__info');
      const stInfo = JOB_STATUS_LABELS[job.status] || { text: job.status, cls: '' };
      info.append(
        mystack.makeEl('span', 'tag-badge tag-badge--accent', JOB_TYPE_LABELS[job.type] || job.type),
        mystack.makeEl('strong', 'job-row__title', job.label || job.project || job.id),
        mystack.makeEl('span', `status ${stInfo.cls}`, stInfo.text)
      );
      if (job.project) {
        info.append(mystack.makeEl('span', 'job-row__meta', job.project));
      }

      const actions = mystack.makeEl('div', 'job-row__actions');
      actions.append(mystack.button('Nhật ký', async () => {
        const logs = await mystack.invokeData(() => window.api.jobsLogs(job.id));
        if (!logs) return;
        mystack.modal.openDetailReport({
          title: `Nhật ký tác vụ: ${job.label || job.id}`,
          rows: [
            { label: 'Mã tác vụ', value: job.id },
            { label: 'Loại', value: JOB_TYPE_LABELS[job.type] || job.type },
            { label: 'Dự án', value: job.project || '—' },
            { label: 'Trạng thái', value: stInfo.text },
            { label: 'Bắt đầu', value: job.startedAt ? mystack.timeAgo(job.startedAt) : '—' }
          ],
          logText: logs.length ? logs.join('\n') : 'Chưa có dòng nhật ký.'
        });
      }, false, 'quiet'));

      if (job.status === 'queued' || (job.status === 'running' && job.cancellable)) {
        actions.append(mystack.button('Hủy', async () => {
          await mystack.request(() => window.api.jobsCancel(job.id), 'Đã gửi yêu cầu hủy tác vụ.');
          refreshJobs();
        }, false, 'danger'));
      }

      if ((job.status === 'interrupted' || job.status === 'failed') && job.requiresConfirmToRetry) {
        actions.append(mystack.button('Chạy lại', () => {
          mystack.modal.confirmAction({
            title: 'Xác nhận mở lại phiên Deploy',
            description: `Tác vụ "${job.label || job.project}" trước đó đã bị ${job.status === 'interrupted' ? 'gián đoạn' : 'lỗi'}. Ứng dụng không tự ghi tiếp lên host. Bạn muốn mở màn hình Deploy để kiểm tra và xác nhận lại trước khi chạy?`,
            confirmLabel: 'Mở Deploy để kiểm tra',
            onConfirm: () => {
              if (job.project) mystack.modules.deploy?.openForSite(job.project);
              else mystack.showView('deploy');
            }
          });
        }, false, 'compact'));
      }

      top.append(info, actions);
      li.append(top);

      if (job.status === 'running' || job.status === 'queued') {
        const prog = mystack.makeEl('div', 'job-row__progress');
        const bar = mystack.makeEl('progress', 'job-row__bar');
        bar.max = 100;
        bar.value = Number(job.progress?.percent || 0);
        const pct = mystack.makeEl('span', 'job-row__pct', `${Number(job.progress?.percent || 0)}%`);
        prog.append(bar, pct);
        li.append(prog);
        if (job.progress?.message) {
          li.append(mystack.makeEl('span', 'job-row__meta', job.progress.message));
        }
      } else {
        const metaLine = `${job.progress?.message || ''}${job.finishedAt ? ' · ' + mystack.timeAgo(job.finishedAt) : ''}`.trim();
        if (metaLine) li.append(mystack.makeEl('span', 'job-row__meta', metaLine));
      }

      if (job.error) {
        li.append(mystack.makeEl('p', 'job-row__error', job.error));
      }

      return li;
    }));
  }

  async function refreshJobs() {
    const res = await window.api.jobsList?.().catch(() => null);
    if (res?.ok) renderJobs(res.data);
  }

  function renderServiceStrip(data) {
    const strip = document.querySelector('#dash-service-strip');
    if (!strip || !data) return;
    const runnable = (data.services || []).filter(s => s.type === 'service');
    strip.replaceChildren(...runnable.map(svc => {
      const card = mystack.makeEl('div', 'service-mini');
      const meta = mystack.makeEl('div', 'service-mini__meta');
      const name = mystack.makeEl('strong', 'service-mini__name', svc.name);
      const port = svc.id === 'apache'
        ? `:${data.settings.apachePort} / :${data.settings.apacheSslPort}`
        : ['mysql', 'mariadb'].includes(svc.id)
          ? `:${data.settings.mysqlPort}`
          : svc.id === 'mailpit' ? ':8025' : (svc.installed ? 'Sẵn sàng' : 'Chưa cài');
      const portEl = mystack.makeEl('span', 'service-mini__port', port);
      meta.append(name, portEl);
      const badge = mystack.makeEl('span', 'status' + (svc.state === 'running' ? ' status--running' : svc.installed ? ' status--installed' : ''), svc.installed ? (mystack.state.labels[svc.state] || svc.state) : 'Chưa cài');
      card.append(meta, badge);
      return card;
    }));
  }

  function renderRecentProjects(data) {
    const list = document.querySelector('#dash-recent-projects');
    if (!list) return;
    const sites = (data?.sites || []).filter(s => !s.archived);
    const ranked = [...sites].sort((a, b) => {
      const ap = mystack.state.pinnedSites.has(a.name) ? 1 : 0;
      const bp = mystack.state.pinnedSites.has(b.name) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return String(b.lastOpenedAt || '').localeCompare(String(a.lastOpenedAt || ''));
    }).slice(0, 6);
    if (!ranked.length) {
      list.replaceChildren(mystack.progress.emptyState({
        title: 'Chưa có dự án nào',
        desc: 'Tạo nhanh dự án đầu tiên để bắt đầu làm việc.',
        actionLabel: '⚡ Tạo nhanh dự án',
        onAction: () => mystack.modules.scaffold?.open()
      }));
      return;
    }
    list.replaceChildren(...ranked.map(site => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      const btn = mystack.makeEl('button', 'item-name__link', `${mystack.state.pinnedSites.has(site.name) ? '★ ' : ''}${site.host}`);
      btn.type = 'button';
      btn.addEventListener('click', () => mystack.modules.projectDetail?.open(site.name));
      const meta = mystack.makeEl('span', 'activity-item__meta', `${site.type.toUpperCase()} · ${site.php}${site.dbName ? ' · DB: ' + site.dbName : ''}`);
      body.append(btn, meta);
      const time = mystack.makeEl('span', 'activity-item__time', site.lastOpenedAt ? mystack.timeAgo(site.lastOpenedAt) : '—');
      li.append(body, time);
      return li;
    }));
  }

  async function renderAlerts(data) {
    const list = document.querySelector('#dash-alerts-list');
    if (!list) return;
    const issues = (data?.health?.results || []).filter(r => !r.ok).map(r => ({
      title: r.title,
      detail: r.detail,
      severity: 'warn'
    }));
    const portsRes = await window.api.telemetryPorts().catch(() => null);
    if (portsRes?.ok && Array.isArray(portsRes.data)) {
      const apacheRunning = data?.services?.find(s => s.id === 'apache')?.state === 'running';
      const dbRunning = data?.services?.find(s => s.id === data.settings.databaseServer)?.state === 'running';
      for (const p of portsRes.data) {
        if (p.port === Number(data?.settings?.apachePort) && apacheRunning) continue;
        if (p.port === Number(data?.settings?.mysqlPort) && dbRunning) continue;
        if ([80, 443, 3306, Number(data?.settings?.apachePort), Number(data?.settings?.mysqlPort)].includes(p.port)) {
          issues.push({
            title: `Cổng ${p.port} đang mở`,
            detail: `PID ${p.pid}${p.processName ? ' (' + p.processName + ')' : ''}`,
            severity: 'warn'
          });
        }
      }
    }
    if (!issues.length) {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', 'Hệ thống ổn định'),
        mystack.makeEl('span', 'activity-item__meta', 'Không phát hiện lỗi sức khỏe hoặc xung đột cổng.')
      );
      li.append(body, mystack.makeEl('span', 'tag-badge tag-badge--success', 'OK'));
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...issues.slice(0, 6).map(issue => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', issue.title),
        mystack.makeEl('span', 'activity-item__meta', issue.detail)
      );
      const ask = mystack.button('Hỏi AI', () => mystack.askAi(`Kiểm tra giúp lỗi: ${issue.title} - ${issue.detail}`), false, 'quiet');
      li.append(body, ask);
      return li;
    }));
  }

  async function renderActivity() {
    const list = document.querySelector('#dash-activity-list');
    if (!list) return;
    const res = await window.api.activityList(12).catch(() => null);
    const items = res?.ok ? res.data : [];
    if (!items.length) {
      const li = mystack.makeEl('li', 'activity-item');
      li.append(mystack.makeEl('span', 'activity-item__meta', 'Chưa có lịch sử thao tác nào.'));
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...items.map(item => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', `${item.action}${item.target ? ' · ' + item.target : ''}`),
        mystack.makeEl('span', 'activity-item__meta', item.detail || item.category)
      );
      li.append(body, mystack.makeEl('span', 'activity-item__time', mystack.timeAgo(item.at)));
      return li;
    }));
  }

  async function refreshMetrics(forceStorage = false) {
    const sysRes = await window.api.telemetrySystem().catch(() => null);
    if (sysRes?.ok && sysRes.data) {
      const s = sysRes.data;
      document.querySelector('#dash-cpu-cores').textContent = `${s.cpu.cores} nhân`;
      document.querySelector('#dash-cpu-val').textContent = `${s.cpu.percent}%`;
      document.querySelector('#dash-cpu-sub').textContent = s.cpu.percent > 80 ? 'Tải CPU cao' : 'Hoạt động bình thường';
      setBar(document.querySelector('#dash-cpu-bar'), s.cpu.percent);

      document.querySelector('#dash-ram-pct').textContent = `${s.ram.percent}%`;
      document.querySelector('#dash-ram-val').textContent = mystack.formatBytes(s.ram.usedBytes);
      document.querySelector('#dash-ram-sub').textContent = `Tổng ${mystack.formatBytes(s.ram.totalBytes)}`;
      setBar(document.querySelector('#dash-ram-bar'), s.ram.percent);

      document.querySelector('#dash-disk-pct').textContent = `${s.disk.percent}%`;
      document.querySelector('#dash-disk-val').textContent = mystack.formatBytes(s.disk.freeBytes);
      document.querySelector('#dash-disk-sub').textContent = `Trống / ${mystack.formatBytes(s.disk.totalBytes)}`;
      setBar(document.querySelector('#dash-disk-bar'), s.disk.percent);
    }

    if (forceStorage || Date.now() - lastStorageAt > 60000) {
      lastStorageAt = Date.now();
      const stRes = await window.api.telemetryStorage(forceStorage).catch(() => null);
      if (stRes?.ok && stRes.data) {
        const d = stRes.data;
        document.querySelector('#dash-storage-sub').textContent =
          `www: ${mystack.formatBytes(d.wwwBytes)} · DB: ${mystack.formatBytes(d.databaseBytes)} · Backup: ${mystack.formatBytes(d.backupsBytes)}`;
      }
    }
  }

  async function refresh(forceStorage = false) {
    const data = mystack.state.current;
    if (!data) return;
    renderServiceStrip(data);
    renderRecentProjects(data);
    document.querySelector('#dash-php-default').textContent = (data.settings.phpRuntime || 'php').toUpperCase();
    const dbCount = mystack.state.databases.length;
    document.querySelector('#dash-counts-val').textContent = `${(data.sites || []).length} dự án${dbCount ? ' · ' + dbCount + ' DB' : ''}`;
    await Promise.all([refreshMetrics(forceStorage), renderAlerts(data), renderActivity(), refreshJobs()]);
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => {
      if (mystack.state.activeView === 'dashboard' && !document.hidden) {
        refreshMetrics(false);
      }
    }, 3000);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function init() {
    document.querySelector('#dash-refresh-btn')?.addEventListener('click', () => refresh(true));
    document.querySelector('#dash-create-project')?.addEventListener('click', () => mystack.modules.scaffold?.open());
    document.querySelector('#dash-view-all-sites')?.addEventListener('click', () => mystack.showView('sites'));
    document.querySelector('#dash-ask-ai')?.addEventListener('click', () => mystack.askAi('/check'));
    document.querySelector('#dash-jobs-refresh')?.addEventListener('click', refreshJobs);
    document.querySelector('#dash-jobs-clear')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.jobsClear());
      if (res) renderJobs(res);
    });
    document.querySelector('#dash-clear-activity')?.addEventListener('click', async () => {
      await mystack.request(() => window.api.activityClear(), 'Đã xóa lịch sử hoạt động.');
      renderActivity();
    });
    document.querySelectorAll('[data-dash-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.dashAction;
        if (act === 'scaffold') mystack.modules.scaffold?.open();
        else if (act === 'phpmyadmin') {
          const port = mystack.state.current?.settings?.apachePort || 80;
          mystack.request(() => window.api.openUrl(`http://127.0.0.1:${port}/phpmyadmin/`));
        } else {
          mystack.showView(act);
        }
      });
    });
    window.api.onJobsUpdate?.(items => {
      if (mystack.state.activeView === 'dashboard') {
        renderJobs(items);
      }
    });
  }

  mystack.modules.dashboard = { init, refresh, refreshJobs, renderJobs, startPolling, stopPolling, renderServiceStrip, renderRecentProjects };
})();
