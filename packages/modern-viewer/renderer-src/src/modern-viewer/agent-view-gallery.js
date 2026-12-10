const modes = {
  first: '第一人称',
  third: '第三人称',
  '3dview': '3D观战',
  godview: '上帝/无人机',
  overview: '俯视图',
  submap: '全景环视',
};
const deliveries = {
  captured: '拍摄完成',
  'tool-result': '已生成工具结果',
  'host-event': '已交给宿主',
  failed: '交给宿主失败',
  discarded: '连接变化，已弃用',
};
const reviewLabels = {
  pending: 'VLM 分析中…',
  completed: 'VLM 已分析',
  failed: 'VLM 分析失败',
};

const tuple3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

export function normalizeAgentViews(payload) {
  if (payload?.schema !== 'mc-agent-views/v1' || !Array.isArray(payload.images)) return [];
  return payload.images.filter((row) => row && /^[a-f0-9-]{36}$/.test(row.id)
    && row.url === `/agent-views/${row.id}.png` && Number.isFinite(Date.parse(row.capturedAt))
    && row.position && ['x', 'y', 'z'].every((key) => Number.isFinite(row.position[key])))
    .slice(0, 8)
    .map((row) => ({
      ...row,
      focus: String(row.focus ?? '').slice(0, 200),
      reviewStatus: ['pending', 'completed', 'failed'].includes(row.reviewStatus) ? row.reviewStatus : undefined,
      reviewText: row.reviewStatus === 'completed' && typeof row.reviewText === 'string' && row.reviewText.trim()
        ? row.reviewText.trim().slice(0, 1600) : undefined,
      purpose: typeof row.purpose === 'string' && row.purpose.trim() ? row.purpose.trim().slice(0, 32) : undefined,
      layout: typeof row.layout === 'string' && row.layout.trim() ? row.layout.trim().slice(0, 16) : undefined,
      target: tuple3(row.target) ? row.target.map((n) => Math.round(n * 10) / 10) : undefined,
      cameraAt: tuple3(row.cameraAt) ? row.cameraAt.map((n) => Math.round(n * 10) / 10) : undefined,
    }));
}

export function agentViewCaption(row) {
  const modeLabel = modes[row.mode] ?? '场景照片';
  if (row.reviewStatus && reviewLabels[row.reviewStatus]) {
    const camTag = row.cameraAt ? ' · 自由机位' : '';
    return `${modeLabel}${camTag} · ${reviewLabels[row.reviewStatus]}`;
  }
  return `${modeLabel} · ${deliveries[row.delivery] ?? '投递状态未知'} · 模型接收未核验`;
}

function cleanReviewDisplay(text) {
  return String(text ?? '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatCoordLine(row) {
  const parts = [];
  if (row.cameraAt) parts.push(`机位 (${row.cameraAt.map((n) => Math.round(n)).join(',')})`);
  if (row.target) parts.push(`目标 (${row.target.map((n) => Math.round(n)).join(',')})`);
  if (!parts.length && row.position) {
    parts.push(`玩家 (${['x', 'y', 'z'].map((k) => Math.round(row.position[k])).join(',')})`);
  }
  return parts.join(' → ');
}

/** Display actual frames captured by the Agent and their live VLM review summaries. */
export function installAgentViewGallery({ document, window, socket = null, hidden = false, toolbarHidden = false, showPip = false }) {
  if (hidden) return { dispose() {} };
  const baseUrl = document.baseURI || window.location?.href || 'http://localhost/';
  const imageUrl = (row) => new URL(row.url.slice(1), baseUrl).href;
  const make = (tag, parent, text, className) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    parent.append(el);
    return el;
  };
  const listeners = [];
  const listen = (target, event, fn) => { target.addEventListener(event, fn); listeners.push([target, event, fn]); };

  // --- 1. Toolbar Lightbox Gallery (<details class="viewer-agent-views">) ---
  let root = null;
  let summary = null;
  let panel = null;
  let status = null;
  let figure = null;
  let image = null;
  let meta = null;
  let delivery = null;
  let focus = null;
  let vlmBox = null;
  let strip = null;
  let pipSetting = null;

  if (!toolbarHidden) {
    root = document.createElement('details');
    root.className = 'viewer-scene-settings viewer-agent-views';
    summary = make('summary', root, '观察照片');
    panel = make('section', root, '', 'agent-views-panel');
    panel.setAttribute('aria-label', 'Agent 实际拍摄的照片与 VLM 分析');
    const title = make('header', panel);
    make('strong', title, 'VLM 观察记录');
    pipSetting = make('button', title, '显示观察小窗');
    pipSetting.type = 'button';
    const close = make('button', title, '关闭');
    close.type = 'button';
    make('p', panel, '实时展示 Agent 实际拍摄画面与 VLM 观察结论；最近 8 条随本次连接保留。', 'agent-views-note');
    status = make('output', panel, '正在读取照片…');
    status.setAttribute('aria-live', 'polite');
    figure = make('figure', panel);
    figure.hidden = true;
    image = make('img', figure);
    const caption = make('figcaption', figure);
    meta = make('div', caption);
    delivery = make('div', caption);
    focus = make('p', caption);
    vlmBox = make('div', figure, '', 'agent-views-vlm');
    vlmBox.hidden = true;
    strip = make('div', panel, '', 'agent-views-strip');
    strip.setAttribute('aria-label', '历史照片');
    listen(close, 'click', () => { root.open = false; summary.focus(); });
    document.body.append(root);
  }

  // The gallery is opened by the viewer. Persistent PiP requires a separate opt-in.
  const COLLAPSE_KEY = 'minecraft.viewer.vlmPipCollapsed.v1';
  let pipCollapsed = false;
  try { pipCollapsed = window.sessionStorage?.getItem(COLLAPSE_KEY) === '1'; } catch {}
  const pip = make('aside', document.body, '', 'agent-vlm-pip');
  pip.id = 'agent-vlm-pip';
  pip.setAttribute('aria-label', 'Agent VLM 观察小窗');
  pip.dataset.collapsed = String(pipCollapsed);
  let pipEnabled = showPip;
  const renderPipSetting = () => {
    pip.hidden = !pipEnabled;
    if (pipSetting) {
      pipSetting.textContent = pipEnabled ? '隐藏观察小窗' : '显示观察小窗';
      pipSetting.setAttribute('aria-pressed', String(pipEnabled));
    }
  };
  renderPipSetting();

  const pipHead = make('header', pip, '', 'agent-vlm-pip-head');
  const pipTitleWrap = make('div', pipHead, '', 'agent-vlm-pip-title');
  make('strong', pipTitleWrap, 'VLM 观察');
  const pipMode = make('span', pipTitleWrap, '待触发', 'agent-vlm-pip-mode');
  const pipBadge = make('span', pipTitleWrap, '', 'agent-vlm-pip-badge');
  pipBadge.hidden = true;

  const pipControls = make('div', pipHead, '', 'agent-vlm-pip-actions');
  const pipPrev = make('button', pipControls, '‹'); pipPrev.type = 'button'; pipPrev.title = '上一条';
  const pipCounter = make('span', pipControls, '0/0', 'agent-vlm-pip-counter');
  const pipNext = make('button', pipControls, '›'); pipNext.type = 'button'; pipNext.title = '下一条';
  const pipExpand = make('button', pipControls, '大图'); pipExpand.type = 'button'; pipExpand.title = '打开历史与高清大图';
  if (toolbarHidden) pipExpand.hidden = true;
  const pipToggle = make('button', pipControls, pipCollapsed ? '展开' : '收起');
  pipToggle.type = 'button';

  const pipBody = make('div', pip, '', 'agent-vlm-pip-body');
  const pipThumbWrap = make('button', pipBody, '', 'agent-vlm-pip-thumb');
  pipThumbWrap.type = 'button';
  pipThumbWrap.title = '点击查看大图与历史记录';
  const pipImg = make('img', pipThumbWrap);
  pipImg.alt = 'Agent VLM 最新观察画面';
  const pipCoordOverlay = make('span', pipThumbWrap, '', 'agent-vlm-pip-coord');
  pipThumbWrap.hidden = true;

  const pipFocus = make('div', pipBody, '', 'agent-vlm-pip-focus');
  pipFocus.hidden = true;
  const pipText = make('div', pipBody, '等待 Agent 发起 VLM 视觉观察…', 'agent-vlm-pip-text');

  let disposed = false;
  let controller = null;
  let timer = null;
  let flashTimer = null;
  let rows = [];
  let selected = null;
  let latestSeenId = null;
  let signature = '';
  let followLatestQueued = false;

  const place = () => {
    if (!root?.open || !summary || !panel) return;
    const rect = summary.getBoundingClientRect();
    const width = Math.min(760, window.innerWidth - 24);
    panel.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
    panel.style.top = `${Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 180))}px`;
  };

  function renderSelected(row) {
    if (!row) {
      selected = null;
      if (figure) figure.hidden = true;
      image?.removeAttribute('src');
      pipImg.removeAttribute('src');
      pipThumbWrap.hidden = true;
      pipFocus.hidden = true;
      pipMode.textContent = '待触发';
      pipBadge.hidden = true;
      pip.dataset.reviewStatus = 'idle';
      pipCounter.textContent = '0/0';
      pipPrev.disabled = true;
      pipNext.disabled = true;
      pipText.textContent = '暂无 VLM 观察记录 · Agent 调用 mc_review_view 后将在此实时展示画面与结论。';
      return;
    }

    selected = row.id;
    const idx = Math.max(0, rows.findIndex((r) => r.id === selected));
    const timeStr = new Date(row.capturedAt).toLocaleTimeString('zh-CN', { hour12: false });
    const modeLabel = modes[row.mode] ?? '场景照片';

    // Update Lightbox
    if (figure && image && meta && delivery && focus && vlmBox) {
      figure.hidden = false;
      image.src = imageUrl(row);
      image.alt = `Agent ${modeLabel}照片，拍摄于 ${row.capturedAt}`;
      meta.textContent = `${new Date(row.capturedAt).toLocaleString('zh-CN', { hour12: false })} · ${row.dimension === 'overworld' ? '主世界' : row.dimension} · ${formatCoordLine(row)}`;
      delivery.textContent = agentViewCaption(row);
      focus.textContent = row.focus ? `关注：${row.focus}` : '';
      if (row.reviewText) {
        vlmBox.hidden = false;
        vlmBox.textContent = cleanReviewDisplay(row.reviewText);
      } else if (row.reviewStatus === 'pending') {
        vlmBox.hidden = false;
        vlmBox.textContent = '正在等待本地 VLM 模型分析画面…';
      } else {
        vlmBox.hidden = true;
      }
      if (strip) {
        for (const button of strip.children) {
          button.setAttribute('aria-pressed', String(button.dataset.viewId === selected));
        }
      }
    }

    // Update Live PiP Mini-Window
    pipMode.textContent = row.cameraAt ? '无人机直拍' : modeLabel;
    pip.dataset.reviewStatus = row.reviewStatus ?? 'raw';
    if (row.reviewStatus && reviewLabels[row.reviewStatus]) {
      pipBadge.hidden = false;
      pipBadge.textContent = row.reviewStatus === 'completed' ? '已分析' : row.reviewStatus === 'pending' ? '分析中…' : '失败';
    } else {
      pipBadge.hidden = false;
      pipBadge.textContent = '原图';
    }
    pipCounter.textContent = `${idx + 1}/${rows.length}`;
    pipPrev.disabled = idx >= rows.length - 1;
    pipNext.disabled = idx <= 0;

    pipThumbWrap.hidden = !pipEnabled;
    if (pipEnabled && pipImg.getAttribute('src') !== imageUrl(row)) pipImg.src = imageUrl(row);
    pipCoordOverlay.textContent = `${timeStr} · ${formatCoordLine(row)}`;

    if (row.focus) {
      pipFocus.hidden = false;
      pipFocus.textContent = `关注：${row.focus}`;
    } else {
      pipFocus.hidden = true;
    }

    if (row.reviewText) {
      pipText.textContent = cleanReviewDisplay(row.reviewText);
    } else if (row.reviewStatus === 'pending') {
      pipText.textContent = '画面已拍好，正在等待本地 VLM 输出观察结论…';
    } else {
      pipText.textContent = '已拍摄原图（未附 VLM 文本审评）。点击画面可查看高清原图。';
    }
  }

  function pulseFresh() {
    pip.dataset.fresh = 'true';
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { delete pip.dataset.fresh; }, 1600);
  }

  async function refresh({ forceFollowLatest = false } = {}) {
    if (disposed || (!pipEnabled && !root?.open)) return;
    if (controller) {
      followLatestQueued ||= forceFollowLatest;
      return;
    }
    const request = controller = new AbortController();
    const timeout = setTimeout(() => request.abort(), 4000);
    try {
      const response = await window.fetch(
        new URL('agent-views', baseUrl).href,
        { signal: request.signal, cache: 'no-store' },
      );
      if (!response.ok) throw Error(response.status === 404 ? '当前运行版本尚未提供照片记录' : '照片记录暂时不可用');
      const payload = await response.json();
      if (request.signal.aborted) return;
      rows = normalizeAgentViews(payload);
      if (status) {
        status.textContent = payload.available === false
          ? '此连接尚未接入 Agent 拍照记录；观战画面不会自动拍照或调用模型。'
          : rows.length ? '' : '这次连接还没有拍摄记录。';
      }
      const next = JSON.stringify(rows);
      if (next !== signature) {
        const hadRows = latestSeenId !== null;
        const newestId = rows[0]?.id ?? null;
        const isBrandNew = newestId !== null && newestId !== latestSeenId;
        latestSeenId = newestId;
        signature = next;
        if (strip) {
          strip.replaceChildren();
          for (const row of rows) {
            const button = make('button', strip);
            button.type = 'button';
            button.dataset.viewId = row.id;
            button.setAttribute('aria-label', `查看 ${new Date(row.capturedAt).toLocaleTimeString('zh-CN')} 的照片`);
            const thumb = make('img', button);
            thumb.src = imageUrl(row);
            thumb.alt = '';
            thumb.loading = 'lazy';
            make('span', button, new Date(row.capturedAt).toLocaleTimeString('zh-CN', { hour12: false }));
            button.addEventListener('click', () => renderSelected(row));
          }
        }
        if (rows.length) {
          const targetRow = (forceFollowLatest || isBrandNew)
            ? rows[0]
            : (rows.find((r) => r.id === selected) ?? rows[0]);
          renderSelected(targetRow);
          if (hadRows || forceFollowLatest) pulseFresh();
        } else {
          renderSelected(null);
        }
      }
    } catch (error) {
      if (error.name !== 'AbortError' && status) {
        status.textContent = `${error.message}；历史照片不代表当前现场。`;
      }
    } finally {
      clearTimeout(timeout);
      if (controller === request) controller = null;
      if (followLatestQueued) {
        followLatestQueued = false;
        void refresh({ forceFollowLatest: true });
      }
    }
  }

  if (pipSetting) listen(pipSetting, 'click', () => {
    pipEnabled = !pipEnabled;
    renderPipSetting();
    renderSelected(rows.find(row => row.id === selected) ?? rows[0]);
    if (pipEnabled) void refresh();
    else pipImg.removeAttribute('src');
  });
  listen(pipToggle, 'click', () => {
    pipCollapsed = !pipCollapsed;
    pip.dataset.collapsed = String(pipCollapsed);
    pipToggle.textContent = pipCollapsed ? '展开' : '收起';
    try { window.sessionStorage?.setItem(COLLAPSE_KEY, pipCollapsed ? '1' : '0'); } catch {}
  });

  const openLightbox = () => {
    if (!root) return;
    root.open = true;
    place();
    if (rows.length) renderSelected(rows.find((r) => r.id === selected) ?? rows[0]);
    void refresh();
  };
  listen(pipExpand, 'click', openLightbox);
  listen(pipThumbWrap, 'click', openLightbox);

  listen(pipPrev, 'click', () => {
    if (!rows.length) return;
    const idx = Math.max(0, rows.findIndex((r) => r.id === selected));
    if (idx < rows.length - 1) renderSelected(rows[idx + 1]);
  });
  listen(pipNext, 'click', () => {
    if (!rows.length) return;
    const idx = Math.max(0, rows.findIndex((r) => r.id === selected));
    if (idx > 0) renderSelected(rows[idx - 1]);
  });

  if (root) {
    listen(root, 'toggle', () => {
      if (root.open) {
        place();
        void refresh();
      }
    });
    listen(window, 'resize', place);
    listen(window, 'keydown', (event) => {
      if (event.code === 'Escape' && root.open) {
        root.open = false;
        summary?.focus();
      }
    });
  }

  const onSocketUpdate = () => { void refresh({ forceFollowLatest: true }); };
  const onSocketReset = () => {
    followLatestQueued = false;
    controller?.abort();
    rows = [];
    latestSeenId = null;
    signature = '';
    strip?.replaceChildren();
    renderSelected(null);
    if (status) status.textContent = '等待本次连接的观察记录。';
  };
  const socketListeners = [
    ['agentViewsUpdated', onSocketUpdate], ['connect', onSocketUpdate],
    ['viewerReset', onSocketReset], ['disconnect', onSocketReset],
  ];
  for (const [event, listener] of socketListeners) socket?.on?.(event, listener);

  // Initial load right away + lightweight background fallback refresh
  void refresh();
  timer = setInterval(() => {
    if (!document.hidden) void refresh();
  }, 8000);
  listen(document, 'visibilitychange', () => {
    if (!document.hidden) void refresh();
  });

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    clearTimeout(flashTimer);
    controller?.abort();
    for (const [event, listener] of socketListeners) socket?.off?.(event, listener);
    for (const [t, e, f] of listeners) t.removeEventListener(e, f);
    root?.remove();
    pip.remove();
  }
  listen(window, 'pagehide', dispose);
  return { dispose, refresh };
}
