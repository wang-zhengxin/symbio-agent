import { feishuSettings, feishuSummary } from './feishu-settings.js';

export const integrationCategories = [
  ['all', '全部'],
  ['connected', '已接入'],
  ['im', '即时通讯'],
  ['dev', '代码与研发'],
];

const brandIcons = {
  feishu: '<path d="M5.5 5.2 13.8 11l-4.2 3.4L5.5 5.2Z" fill="currentColor"/><path d="M18.6 7.4 10.6 14l4.1 4.6 3.9-11.2Z" fill="currentColor" opacity=".78"/><path d="M5.5 16.4 10 13.8l3.7 4.7-8.2-2.1Z" fill="currentColor" opacity=".55"/>',
  github: '<path d="M12 2.5a9.5 9.5 0 0 0-3 18.5c.47.09.64-.2.64-.45v-1.6c-2.61.57-3.16-1.12-3.16-1.12-.43-1.08-1.04-1.37-1.04-1.37-.85-.58.06-.57.06-.57.94.07 1.44.97 1.44.97.84 1.43 2.2 1.02 2.74.78.08-.61.33-1.02.6-1.26-2.08-.24-4.27-1.04-4.27-4.63 0-1.02.37-1.86.97-2.51-.1-.24-.42-1.2.09-2.5 0 0 .79-.25 2.6.96a9.06 9.06 0 0 1 4.74 0c1.81-1.21 2.6-.96 2.6-.96.51 1.3.19 2.26.09 2.5.6.65.97 1.49.97 2.51 0 3.6-2.19 4.39-4.28 4.62.34.29.64.86.64 1.74v2.58c0 .25.17.54.65.45A9.5 9.5 0 0 0 12 2.5Z" fill="currentColor"/>',
  dingtalk: '<path d="M12 3.2c-4.8 0-8.6 3.7-8.6 8.3 0 2.3.95 4.4 2.5 5.9l-.7 3.2 3.1-1.3c1.15.4 2.4.6 3.7.6 4.8 0 8.6-3.7 8.6-8.4S16.8 3.2 12 3.2Zm3.6 7.5-3.4 5.9c-.18.3-.62.13-.56-.21l.48-2.9h-1.85c-.36 0-.58-.38-.4-.69l2.9-4.9c.18-.3.63-.13.56.21l-.44 2.5h1.9c.36 0 .59.38.41.69Z" fill="currentColor"/>',
  wecom: '<path d="M12 3.4c-4.6 0-8.3 3.3-8.3 7.4 0 2.1.98 3.95 2.56 5.27l-.62 2.88 2.86-1.22c1.1.32 2.27.5 3.5.5 4.6 0 8.3-3.3 8.3-7.43S16.6 3.4 12 3.4Zm-2.9 6.6a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3Zm5.8 0a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3Z" fill="currentColor"/>',
  wechat: '<path d="M9.6 4.6c-3.7 0-6.6 2.5-6.6 5.6 0 1.75.95 3.32 2.45 4.35l-.6 2.15 2.25-1.1c.78.22 1.62.35 2.5.35.33 0 .66-.02.98-.06-.18-.55-.28-1.13-.28-1.74 0-3.04 2.85-5.5 6.35-5.5.25 0 .5.01.74.04C16.72 6.32 13.48 4.6 9.6 4.6Zm6.95 5.1c-3.05 0-5.45 2.02-5.45 4.55 0 2.52 2.4 4.55 5.45 4.55.68 0 1.33-.1 1.93-.28l1.82.9-.48-1.72c1.22-.84 2.03-2.1 2.03-3.45 0-2.53-2.4-4.55-5.3-4.55Z" fill="currentColor"/>',
};

const iconSvg = id => `<span class="integration-icon brand-${id}" aria-hidden="true"><svg viewBox="0 0 24 24">${brandIcons[id] ?? brandIcons.feishu}</svg></span>`;

function githubSummary(data) {
  const gh = data.github;
  if (!gh?.account) {
    return {
      connected: false,
      statusText: '未连接',
      statusTone: '',
      metricText: '连接本机 gh 登录以启用仓库授权',
      attentionCount: 0,
      reposCount: 0,
    };
  }
  const reposCount = gh.repositories?.length ?? 0;
  return {
    connected: true,
    statusText: '@' + gh.account.login,
    statusTone: 'green',
    metricText: reposCount ? `已授权 ${reposCount} 个仓库` : '已登录本机 gh · 尚未添加仓库',
    attentionCount: 0,
    reposCount,
  };
}

export const integrationCatalog = [
  {
    id: 'feishu',
    name: '飞书',
    category: 'im',
    categoryLabel: '即时通讯',
    protocol: 'WebSocket 长连接',
    available: true,
    summary: '为每个 Agent 绑定独立飞书应用机器人，支持私聊、群内 @、任务查询与执行结果回传。',
    keywords: 'feishu lark 飞书 机器人 im 通讯 消息 群聊',
    capabilities: ['独立 Agent 机器人身份', '免公网回调长连接收信', '用户与群白名单隔离', 'App Secret 本地加密'],
    summarize: feishuSummary,
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'dev',
    categoryLabel: '代码与研发',
    protocol: '本机 gh CLI',
    available: true,
    summary: '连接工作台服务账号的 GitHub CLI 登录，按仓库细粒度授权代码读取、分支、提交、Issue 与 PR。',
    keywords: 'github git 代码 仓库 pr issue 研发',
    capabilities: ['复用本机 gh 凭据', '按仓库细粒度操作授权', '智能体级范围收窄', '全量操作写入审计日志'],
    summarize: githubSummary,
  },
  {
    id: 'dingtalk',
    name: '钉钉',
    category: 'im',
    categoryLabel: '即时通讯',
    protocol: 'Stream 长连接',
    available: false,
    summary: '接入钉钉企业内部应用机器人，支持私聊与群内 @ 触发 Agent 执行、进度卡片播报与任务状态查询。',
    keywords: 'dingtalk 钉钉 机器人 im 通讯 群聊',
    capabilities: ['沿用统一 Agent 通讯身份模型', 'Stream 模式免公网回调', '组织成员与群会话白名单', '复用工作台权限与预算防线'],
    roadmapNote: '即将接入：沿用与飞书一致的独立 Agent 通讯身份与白名单架构，接入后无需配置公网域名即可使用。',
  },
  {
    id: 'wecom',
    name: '企业微信',
    category: 'im',
    categoryLabel: '即时通讯',
    protocol: '企业自建应用',
    available: false,
    summary: '连接企业微信自建应用与内部工作群，在聊天中直接建单、指派智能体并接收交付验收提醒。',
    keywords: 'wecom wework 企业微信 企微 im 通讯',
    capabilities: ['企业自建应用与群机器人绑定', '支持 @ 提及触发任务执行', '成员身份与角色权限映射', '交付验收结果自动推送'],
    roadmapNote: '即将接入：支持企业微信自建应用回调与通讯录成员映射，统一纳入工作台消息投递与重试队列。',
  },
  {
    id: 'wechat',
    name: '微信',
    category: 'im',
    categoryLabel: '即时通讯',
    protocol: '微信客服 / 服务号',
    available: false,
    summary: '打通微信客服或服务号消息入口，将外部客户咨询与需求自动沉淀为待办任务并由指定 Agent 跟进。',
    keywords: 'wechat 微信 客服 服务号 公众号 im 通讯',
    capabilities: ['微信客服与服务号消息接入', '外部需求自动归档为待办', '支持人工审核后回复客户', '会话记录与任务上下文绑定'],
    roadmapNote: '即将接入：面向外部客户协作场景，支持自动建单并由管理员确认后外发回复。',
  },
];

export function summarizeIntegrations(data) {
  const feishu = feishuSummary(data);
  const github = githubSummary(data);
  const availableCount = integrationCatalog.filter(item => item.available).length;
  const connectedCount = [feishu.connected, github.connected].filter(Boolean).length;
  const plannedCount = integrationCatalog.length - availableCount;
  const attentionTotal = feishu.attentionCount + github.attentionCount;
  return {feishu, github, availableCount, connectedCount, plannedCount, attentionTotal};
}

function plannedDetailView(item, {escape, btn}) {
  return `<section class="panel integration-hero">
      <div class="integration-hero-main">
        ${iconSvg(item.id)}
        <div>
          <div class="integration-title-row">
            <h2>${escape(item.name)}</h2>
            <span class="symbio-label">${escape(item.categoryLabel)}</span>
            <span class="symbio-label warn">即将支持</span>
          </div>
          <p class="description">${escape(item.summary)}</p>
        </div>
      </div>
      <div class="integration-hero-actions">
        ${btn('integration-open', '参考飞书接入模式 →', 'feishu')}
      </div>
    </section>
    <section class="panel">
      <div class="card-head"><h2>规划能力与接入架构</h2><span class="symbio-label">${escape(item.protocol)}</span></div>
      <p class="description">${escape(item.roadmapNote)}</p>
      <ul class="integration-roadmap-list">
        ${item.capabilities.map(cap => `<li><span class="integration-check" aria-hidden="true">✓</span><span>${escape(cap)}</span></li>`).join('')}
      </ul>
    </section>`;
}

export function renderIntegrationsHub(data, state, helpers) {
  const {escape, btn, actions, empty, renderGithub} = helpers;
  const selectedId = state.selected || '';
  const selectedItem = integrationCatalog.find(item => item.id === selectedId);

  if (selectedItem) {
    const switcher = integrationCatalog.filter(item => item.available).map(item =>
      `<button type="button" class="integration-pill" data-action="integration-open" data-id="${item.id}" aria-pressed="${item.id === selectedItem.id}">${escape(item.name)}</button>`
    ).join('');
    const topBar = `<div class="integration-detail-bar">
      <button type="button" class="integration-back-btn" data-action="integration-back">← 返回集成中心</button>
      <div class="integration-quick-switch" aria-label="快速切换已支持集成">${switcher}</div>
    </div>`;

    if (selectedItem.id === 'feishu') {
      const stats = feishuSummary(data);
      const hero = `<section class="panel integration-hero">
        <div class="integration-hero-main">
          ${iconSvg('feishu')}
          <div>
            <div class="integration-title-row">
              <h2>飞书 · Agent 通讯身份</h2>
              <span class="symbio-label ${stats.statusTone}">${escape(stats.statusText)}</span>
            </div>
            <p class="description">每个 Agent 绑定独立飞书应用机器人，支持私聊、群内 @、任务查询与结果回传，沿用现有 Agent 的执行权限。App Secret 加密保存。</p>
          </div>
        </div>
        <div class="integration-hero-actions">
          ${btn('feishu-edit', '＋ 绑定飞书机器人', '', true)}
        </div>
      </section>`;
      return `<div class="integrations-hub">${topBar}${hero}${feishuSettings(data, helpers, state.feishuTab || 'identities')}</div>`;
    }

    if (selectedItem.id === 'github') {
      const stats = githubSummary(data);
      const heroActions = data.github?.account
        ? actions(btn('github-connect', '验证连接'), btn('github-disconnect', '断开连接'), btn('github-repository', '＋ 添加仓库', '', true))
        : btn('github-connect', '连接本机 gh', '', true);
      const hero = `<section class="panel integration-hero">
        <div class="integration-hero-main">
          ${iconSvg('github')}
          <div>
            <div class="integration-title-row">
              <h2>GitHub · 仓库工作区授权</h2>
              <span class="symbio-label ${stats.statusTone}">${escape(stats.statusText)}</span>
            </div>
            <p class="description">连接工作台服务账号的 GitHub CLI 登录，按仓库细粒度授权智能体读取代码、分支、提交、Issue 与 PR，所有操作纳入审计。</p>
          </div>
        </div>
        <div class="integration-hero-actions">${heroActions}</div>
      </section>`;
      return `<div class="integrations-hub">${topBar}${hero}${renderGithub()}</div>`;
    }

    return `<div class="integrations-hub">${topBar}${plannedDetailView(selectedItem, helpers)}</div>`;
  }

  // Hub Overview
  const totals = summarizeIntegrations(data);
  const query = (state.q || '').trim().toLowerCase();
  const category = state.category || 'all';

  const entries = integrationCatalog.map(item => {
    const stats = item.available ? item.summarize(data) : {
      connected: false,
      statusText: '即将支持',
      statusTone: '',
      metricText: item.protocol + ' · 统一协议规划中',
      attentionCount: 0,
    };
    return {item, stats};
  });

  const filtered = entries.filter(({item, stats}) => {
    const catMatch = category === 'all'
      || (category === 'connected' ? stats.connected : item.category === category);
    const qMatch = !query || [item.name, item.categoryLabel, item.protocol, item.summary, item.keywords].join(' ').toLowerCase().includes(query);
    return catMatch && qMatch;
  });

  const categoryCounts = {
    all: entries.length,
    connected: entries.filter(e => e.stats.connected).length,
    im: entries.filter(e => e.item.category === 'im').length,
    dev: entries.filter(e => e.item.category === 'dev').length,
  };

  const metricsHtml = `<div class="symbio-metrics integrations-metrics">
    <article class="symbio-metric"><span>已接入集成</span><strong>${totals.connectedCount} / ${totals.availableCount}</strong>
      <small>另有 ${totals.plannedCount} 项平台即将支持</small></article>
    <article class="symbio-metric"><span>活跃通讯身份</span><strong>${totals.feishu.connectedBots} / ${totals.feishu.totalBots}</strong>
      <small>${totals.feishu.totalBots ? '即时通讯机器人在线数' : '暂未绑定机器人身份'}</small></article>
    <article class="symbio-metric"><span>授权代码仓库</span><strong>${totals.github.reposCount}</strong>
      <small>${totals.github.connected ? 'GitHub ' + escape(totals.github.statusText) : 'GitHub 尚未连接'}</small></article>
    <article class="symbio-metric"><span>连接与授权检查</span><strong>${totals.attentionTotal ? totals.attentionTotal + ' 项待处理' : '全部正常'}</strong>
      <small class="${totals.attentionTotal ? 'alert' : ''}">${totals.feishu.failedMessages ? totals.feishu.failedMessages + ' 条投递失败' : totals.feishu.unboundUsers ? totals.feishu.unboundUsers + ' 个身份待加白名单' : '无投递异常或阻断'}</small></article>
  </div>`;

  const toolbarHtml = `<div class="integrations-toolbar">
    <div class="symbio-tabs" role="tablist" aria-label="集成分类筛选">${integrationCategories.map(([id, title]) =>
      `<button type="button" data-action="integration-category" data-id="${id}" aria-current="${category === id}">${escape(title)} ${categoryCounts[id]}</button>`).join('')}
    </div>
    <input type="search" id="integration-search" value="${escape(state.q || '')}" aria-label="搜索集成" placeholder="搜索飞书、钉钉、微信、GitHub…">
  </div>`;

  const cardHtml = ({item, stats}) => {
    const footAction = item.available
      ? `<div class="integration-card-actions">
          ${item.id === 'feishu' && !stats.connected ? btn('feishu-edit', '绑定机器人', '', true) : ''}
          ${item.id === 'github' && !stats.connected ? btn('github-connect', '连接本机 gh', '', true) : ''}
          <button type="button" class="${stats.connected ? 'primary' : ''}" data-action="integration-open" data-id="${item.id}">${stats.connected ? '管理配置 →' : '查看详情 →'}</button>
        </div>`
      : `<div class="integration-card-actions">
          <button type="button" data-action="integration-open" data-id="${item.id}">查看接入规划</button>
        </div>`;

    return `<article class="panel integration-card${item.available ? '' : ' is-planned'}">
      <header class="integration-card-head">
        <div class="integration-card-brand">
          ${iconSvg(item.id)}
          <div>
            <h3>${escape(item.name)}</h3>
            <small>${escape(item.categoryLabel)} · ${escape(item.protocol)}</small>
          </div>
        </div>
        <span class="symbio-label ${stats.statusTone}">${escape(stats.statusText)}</span>
      </header>
      <p class="integration-card-desc">${escape(item.summary)}</p>
      <div class="integration-card-tags">
        ${item.capabilities.slice(0, 3).map(cap => `<span>${escape(cap)}</span>`).join('')}
      </div>
      <footer class="integration-card-foot">
        <span class="integration-card-metric${stats.attentionCount ? ' is-warn' : ''}">${escape(stats.metricText)}</span>
        ${footAction}
      </footer>
    </article>`;
  };

  const gridHtml = filtered.length
    ? `<div class="integrations-grid">${filtered.map(cardHtml).join('')}</div>`
    : `<section class="panel">${empty('没有匹配的集成，试试切换分类或清空搜索关键词。')}</section>`;

  return `<div class="integrations-hub">${metricsHtml}${toolbarHtml}${gridHtml}</div>`;
}
