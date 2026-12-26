(() => {
  const mystack = window.MyStack;
  let pollTimer = null;
  let lastStorageAt = 0;
  let activeFeed = 'alerts';

  const JOB_STATUS_LABELS = {
    queued: { text: 'Chờ', cls: 'status--queued' },
    running: { text: 'Chạy', cls: 'status--running' },
    completed: { text: 'Xong', cls: 'status--installed' },
    failed: { text: 'Lỗi', cls: 'status--danger' },
    cancelled: { text: 'Hủy', cls: 'status--stopped' },
    interrupted: { text: 'Dừng giữa', cls: 'status--warning' }
  };

  const JOB_TYPE_LABELS = {
    backup: 'Backup',
    backup_test: 'Test backup',
    deploy: 'Deploy',
    deploy_sync_db: 'Sync DB',
    deploy_rollback: 'Rollback',
    nasani_batch_scan: 'Quét NASANI'
  };

  function setBar(el, percent) {
    if (!el) return;
    const pct = Math.max(0, Math.min(100, Number(percent || 0)));
    el.style.inlineSize = `${pct}%`;
    el.className = 'meter__fill ' + (pct >= 85 ? 'meter__fill--danger' : pct >= 65 ? 'meter__fill--warning' : 'meter__fill--success');
  }

  function switchFeedTab(tab) {
    activeFeed = ['alerts', 'jobs', 'activity'].includes(tab) ? tab : 'alerts';
    document.querySelectorAll('[data-dash-feed]').forEach(btn => {
      const active = btn.dataset.dashFeed === activeFeed;
      btn.classList.toggle('dash-feed-tab--active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const panes = {
      alerts: document.querySelector('#dash-feed-alerts'),
      jobs: document.querySelector('#dash-feed-jobs'),
      activity: document.querySelector('#dash-feed-activity')
    };
    Object.entries(panes).forEach(([k, el]) => {
      if (el) el.hidden = k !== activeFeed;
    });
    const aiBtn = document.querySelector('#dash-ask-ai');
    const clearJobsBtn = document.querySelector('#dash-jobs-clear');
    const clearActBtn = document.querySelector('#dash-clear-activity');
    if (aiBtn) aiBtn.hidden = activeFeed !== 'alerts';
    if (clearJobsBtn) clearJobsBtn.hidden = activeFeed !== 'jobs';
    if (clearActBtn) clearActBtn.hidden = activeFeed !== 'activity';
  }

  function renderJobs(items = []) {
    const list = document.querySelector('#dash-jobs-list');
    const countEl = document.querySelector('#dash-jobs-count');
    if (!list) return;
    const jobs = Array.isArray(items) ? items : [];
    const activeCount = jobs.filter(j => j.status === 'running' || j.status === 'queued').length;
    if (countEl) {
      countEl.textContent = String(activeCount || jobs.length);
      countEl.hidden = !jobs.length;
    }
    if (!jobs.length) {
      const li = mystack.makeEl('li', 'dash-empty');
      li.append(mystack.makeEl('span', 'dash-empty__text', 'Chưa có tác vụ'));
      list.replaceChildren(li);
      return;
    }

    list.replaceChildren(...jobs.slice(0, 15).map(job => {
      const li = mystack.makeEl('li', 'job-row');
      const top = mystack.makeEl('div', 'job-row__top');
      const info = mystack.makeEl('div', 'job-row__info');
      const stInfo = JOB_STATUS_LABELS[job.status] || { text: job.status, cls: '' };
      info.append(
        mystack.makeEl('span', 'tag-badge tag-badge--accent', JOB_TYPE_LABELS[job.type] || job.type),
        mystack.makeEl('strong', 'job-row__title', job.project || job.label || job.id),
        mystack.makeEl('span', `status ${stInfo.cls}`, stInfo.text)
      );

      const actions = mystack.makeEl('div', 'job-row__actions');
      actions.append(mystack.button('Log', async () => {
        const logs = await mystack.invokeData(() => window.api.jobsLogs(job.id));
        if (!logs) return;
        mystack.modal.openDetailReport({
          title: `Tác vụ: ${job.label || job.id}`,
          rows: [
            { label: 'Loại', value: JOB_TYPE_LABELS[job.type] || job.type },
            { label: 'Dự án', value: job.project || '—' },
            { label: 'Trạng thái', value: stInfo.text },
            { label: 'Bắt đầu', value: job.startedAt ? mystack.timeAgo(job.startedAt) : '—' }
          ],
          logText: logs.length ? logs.join('\n') : 'Trống.'
        });
      }, false, 'quiet'));

      if (job.status === 'queued' || (job.status === 'running' && job.cancellable)) {
        actions.append(mystack.button('Hủy', async () => {
          await mystack.request(() => window.api.jobsCancel(job.id), 'Đã gửi yêu cầu hủy.');
          refreshJobs();
        }, false, 'danger'));
      }

      if ((job.status === 'interrupted' || job.status === 'failed') && job.requiresConfirmToRetry) {
        actions.append(mystack.button('Mở lại', () => {
          if (job.project) mystack.modules.deploy?.openForSite(job.project);
          else mystack.showView('deploy');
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
      } else if (job.finishedAt) {
        li.append(mystack.makeEl('span', 'job-row__meta', mystack.timeAgo(job.finishedAt)));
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
    const anyRunning = runnable.some(s => s.state === 'running');
    const toggleAllBtn = document.querySelector('#dash-toggle-all');
    if (toggleAllBtn) {
      toggleAllBtn.textContent = anyRunning ? '■ Dừng tất cả' : '▶ Chạy tất cả';
      toggleAllBtn.dataset.mode = anyRunning ? 'stop' : 'start';
      toggleAllBtn.classList.toggle('button--danger', anyRunning);
    }

    const dbServer = data.settings?.databaseServer || 'mariadb';
    const featured = runnable.filter(svc => svc.installed || svc.id === 'apache' || svc.id === dbServer);

    const pills = featured.map(svc => {
      const running = svc.state === 'running';
      const pill = mystack.makeEl('div', running ? 'service-pill service-pill--live' : 'service-pill');
      const dot = mystack.makeEl('span', running ? 'service-pill__dot service-pill__dot--live' : 'service-pill__dot');
      const info = mystack.makeEl('div', 'service-pill__info');
      const port = svc.id === 'apache'
        ? `:${data.settings.apachePort}`
        : ['mysql', 'mariadb'].includes(svc.id)
          ? `:${data.settings.mysqlPort}`
          : svc.id === 'mailpit' ? ':8025' : (svc.installed ? '' : 'chưa cài');
      info.append(mystack.makeEl('strong', 'service-pill__name', svc.name));
      if (port) info.append(mystack.makeEl('span', 'service-pill__port', port));

      const btn = mystack.makeEl('button', running ? 'service-pill__btn service-pill__btn--stop' : 'service-pill__btn', svc.installed ? (running ? '■' : '▶') : '+');
      btn.type = 'button';
      btn.title = svc.installed ? (running ? `Dừng ${svc.name}` : `Chạy ${svc.name}`) : `Cài ${svc.name}`;
      btn.addEventListener('click', () => {
        if (!svc.installed) {
          mystack.showView('services');
          return;
        }
        if (running) mystack.mutate(() => window.api.stop(svc.id), `Đã dừng ${svc.name}.`);
        else mystack.mutate(() => window.api.start(svc.id), `Đã chạy ${svc.name}.`);
      });

      pill.append(dot, info, btn);
      return pill;
    });

    const more = mystack.makeEl('button', 'service-pill service-pill--more', 'Dịch vụ →');
    more.type = 'button';
    more.addEventListener('click', () => mystack.showView('services'));
    pills.push(more);

    strip.replaceChildren(...pills);
  }

  function renderRecentProjects(data) {
    const list = document.querySelector('#dash-recent-projects');
    const countEl = document.querySelector('#dash-projects-count');
    if (!list) return;
    const sites = (data?.sites || []).filter(s => !s.archived);
    if (countEl) countEl.textContent = String(sites.length);
    const ranked = [...sites].sort((a, b) => {
      const ap = mystack.state.pinnedSites.has(a.name) ? 1 : 0;
      const bp = mystack.state.pinnedSites.has(b.name) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return String(b.lastOpenedAt || '').localeCompare(String(a.lastOpenedAt || ''));
    }).slice(0, 6);
    if (!ranked.length) {
      const li = mystack.makeEl('li', 'dash-empty');
      const btn = mystack.button('+ Tạo dự án đầu tiên', () => mystack.modules.scaffold?.open(), false, 'primary');
      li.append(mystack.makeEl('span', 'dash-empty__text', 'Chưa có dự án'), btn);
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...ranked.map(site => {
      const li = mystack.makeEl('li', 'dash-project-row');
      const main = mystack.makeEl('div', 'dash-project-row__main');
      const dot = mystack.makeEl('span', site.enabled !== false ? 'service-pill__dot service-pill__dot--live' : 'service-pill__dot');
      const link = mystack.makeEl('button', 'dash-project-row__name', `${mystack.state.pinnedSites.has(site.name) ? '★ ' : ''}${site.host}`);
      link.type = 'button';
      link.addEventListener('click', () => mystack.modules.projectDetail?.open(site.name));
      const meta = mystack.makeEl('div', 'dash-project-row__meta');
      meta.append(
        mystack.makeEl('span', 'tag-badge', site.php || ''),
        mystack.makeEl('span', 'tag-badge', (site.type || 'php').toUpperCase())
      );
      main.append(dot, link, meta);

      const actions = mystack.makeEl('div', 'dash-project-row__actions');
      actions.append(mystack.button('Làm việc', () => mystack.modules.projects?.openWorkspaceLaunch(site.name), false, 'compact'));
      const openBtn = mystack.makeEl('button', 'button button--quiet button--compact', '↗');
      openBtn.type = 'button';
      openBtn.title = 'Mở website';
      openBtn.addEventListener('click', () => {
        const port = site.https ? data.settings.apacheSslPort : data.settings.apachePort;
        const url = `${site.https ? 'https://' : 'http://'}${site.host}:${port}`;
        window.api.projectMarkOpened(site.name);
        mystack.request(() => window.api.openUrl(url));
      });
      actions.append(openBtn);
      li.append(main, actions);
      return li;
    }));
  }

  async function renderAlerts(data) {
    const list = document.querySelector('#dash-alerts-list');
    const countEl = document.querySelector('#dash-alerts-count');
    if (!list) return;
    const issues = (data?.health?.results || []).filter(r => !r.ok).map(r => ({
      title: r.title,
      detail: r.detail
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
            title: `Cổng ${p.port} bận`,
            detail: `${p.processName || 'PID'} ${p.pid}`
          });
        }
      }
    }
    if (countEl) {
      countEl.textContent = String(issues.length);
      countEl.hidden = !issues.length;
    }
    if (!issues.length) {
      const li = mystack.makeEl('li', 'dash-empty');
      li.append(
        mystack.makeEl('span', 'service-pill__dot service-pill__dot--live'),
        mystack.makeEl('span', 'dash-empty__text', 'Ổn định')
      );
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
      const ask = mystack.button('AI', () => mystack.askAi(`Kiểm tra lỗi: ${issue.title} - ${issue.detail}`), false, 'quiet');
      li.append(body, ask);
      return li;
    }));
  }

  async function renderActivity() {
    const list = document.querySelector('#dash-activity-list');
    if (!list) return;
    const res = await window.api.activityList(10).catch(() => null);
    const items = res?.ok ? res.data : [];
    if (!items.length) {
      const li = mystack.makeEl('li', 'dash-empty');
      li.append(mystack.makeEl('span', 'dash-empty__text', 'Chưa có hoạt động'));
      list.replaceChildren(li);
      return;
    }
    list.replaceChildren(...items.map(item => {
      const li = mystack.makeEl('li', 'activity-item');
      const body = mystack.makeEl('div', 'activity-item__body');
      body.append(
        mystack.makeEl('strong', 'activity-item__title', item.target || item.action),
        mystack.makeEl('span', 'activity-item__meta', item.action)
      );
      li.append(body, mystack.makeEl('span', 'activity-item__time', mystack.timeAgo(item.at)));
      return li;
    }));
  }

  async function refreshMetrics(forceStorage = false) {
    const sysRes = await window.api.telemetrySystem().catch(() => null);
    if (sysRes?.ok && sysRes.data) {
      const s = sysRes.data;
      document.querySelector('#dash-cpu-cores').textContent = `${s.cpu.cores}c`;
      document.querySelector('#dash-cpu-val').textContent = `${s.cpu.percent}%`;
      setBar(document.querySelector('#dash-cpu-bar'), s.cpu.percent);

      document.querySelector('#dash-ram-pct').textContent = `${s.ram.percent}%`;
      document.querySelector('#dash-ram-val').textContent = mystack.formatBytes(s.ram.usedBytes);
      document.querySelector('#dash-ram-sub').textContent = `/ ${mystack.formatBytes(s.ram.totalBytes)}`;
      setBar(document.querySelector('#dash-ram-bar'), s.ram.percent);

      document.querySelector('#dash-disk-pct').textContent = `${s.disk.percent}%`;
      document.querySelector('#dash-disk-val').textContent = mystack.formatBytes(s.disk.freeBytes);
      document.querySelector('#dash-disk-sub').textContent = `trống`;
      setBar(document.querySelector('#dash-disk-bar'), s.disk.percent);
    }

    if (forceStorage || Date.now() - lastStorageAt > 60000) {
      lastStorageAt = Date.now();
      const stRes = await window.api.telemetryStorage(forceStorage).catch(() => null);
      if (stRes?.ok && stRes.data) {
        const d = stRes.data;
        document.querySelector('#dash-storage-sub').textContent =
          `www ${mystack.formatBytes(d.wwwBytes)} · DB ${mystack.formatBytes(d.databaseBytes)}`;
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
    document.querySelector('#dash-counts-val').textContent = String((data.sites || []).length);
    document.querySelector('#dash-db-count').textContent = `${dbCount} DB`;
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
    document.querySelector('#dash-toggle-all')?.addEventListener('click', event => {
      const mode = event.currentTarget.dataset.mode;
      if (mode === 'stop') mystack.mutate(() => window.api.stopAll(), 'Đã dừng tất cả dịch vụ.');
      else mystack.mutate(() => window.api.startAll(), 'Đã chạy tất cả dịch vụ.');
    });
    document.querySelectorAll('[data-dash-feed]').forEach(btn => {
      btn.addEventListener('click', () => switchFeedTab(btn.dataset.dashFeed));
    });
    document.querySelector('#dash-jobs-clear')?.addEventListener('click', async () => {
      const res = await mystack.invokeData(() => window.api.jobsClear());
      if (res) renderJobs(res);
    });
    document.querySelector('#dash-clear-activity')?.addEventListener('click', async () => {
      await mystack.request(() => window.api.activityClear(), 'Đã xóa lịch sử.');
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
        if (Array.isArray(items) && items.some(j => j.status === 'running')) {
          switchFeedTab('jobs');
        }
      }
    });
    switchFeedTab('alerts');
  }

  mystack.modules.dashboard = { init, refresh, refreshJobs, renderJobs, startPolling, stopPolling, renderServiceStrip, renderRecentProjects };
})();
