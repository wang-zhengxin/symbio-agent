const states = {disabled: '已停用', idle: '未连接', connecting: '连接中', connected: '已连接', reconnecting: '重连中', failed: '连接失败'};

export function feishuSummary(data) {
  const integration = data.feishu;
  const bots = integration?.bots ?? [];
  const connectedBots = bots.filter(bot => bot.connection === 'connected').length;
  const failedMessages = bots.reduce((sum, bot) => sum + (bot.failedMessages || 0), 0);
  const unboundUsers = bots.filter(bot => !bot.allowedOpenIds?.length).length;
  const failedBots = bots.filter(bot => bot.connection === 'failed').length;
  const pushEnabledBots = bots.filter(bot => bot.pushConversations || bot.pushTasks).length;
  const totalBots = bots.length;
  const connected = totalBots > 0;

  let statusText = '未配置';
  let statusTone = '';
  if (totalBots > 0) {
    if (failedBots > 0) {
      statusText = `${connectedBots}/${totalBots} 已连接 · ${failedBots} 异常`;
      statusTone = 'warn';
    } else if (connectedBots > 0) {
      statusText = `${connectedBots} 个连接正常${unboundUsers ? ` · ${unboundUsers} 个待授权` : ''}`;
      statusTone = unboundUsers ? 'warn' : 'green';
    } else {
      statusText = `已配置 ${totalBots} 个（待连接）`;
      statusTone = 'warn';
    }
  }

  let metricText = '尚未绑定机器人身份';
  if (totalBots > 0) {
    const parts = [`${totalBots} 个身份`];
    if (failedMessages) parts.push(`${failedMessages} 条投递失败`);
    else if (unboundUsers) parts.push(`${unboundUsers} 个待加白名单`);
    else if (pushEnabledBots) parts.push(`${pushEnabledBots} 个已开启主动推送`);
    else parts.push('主动推送未开启');
    metricText = parts.join(' · ');
  }

  return {
    connected,
    totalBots,
    connectedBots,
    failedMessages,
    unboundUsers,
    pushEnabledBots,
    attentionCount: failedMessages + failedBots + (unboundUsers > 0 ? 1 : 0),
    statusText,
    statusTone,
    metricText,
  };
}

export function feishuSettings(data, {escape, settingsPanel, btn, dangerBtn, actions, empty}, activeTab = 'identities') {
  const integration = data.feishu;
  if (!integration) return settingsPanel('飞书', empty('请重启服务以加载飞书接入。'));
  const agents = new Map(data.agents.map(agent => [agent.id, agent.name]));
  const bots = integration.bots ?? [];
  const recentRows = integration.recent ?? [];
  const unboundCount = bots.filter(bot => !bot.allowedOpenIds.length).length;
  const tab = ['identities', 'recent', 'guide'].includes(activeTab) ? activeTab : 'identities';

  const tabBar = `<div class="integration-subtabs">
    <div class="symbio-tabs" role="tablist" aria-label="飞书配置分页">
      <button type="button" data-action="integration-feishu-tab" data-id="identities" aria-current="${tab === 'identities'}">已绑定身份 ${bots.length}</button>
      <button type="button" data-action="integration-feishu-tab" data-id="recent" aria-current="${tab === 'recent'}">最近收信 ${recentRows.length}</button>
      <button type="button" data-action="integration-feishu-tab" data-id="guide" aria-current="${tab === 'guide'}">接入指南</button>
    </div>
  </div>`;

  if (tab === 'recent') {
    const recentBody = recentRows.length
      ? `<div class="table"><table><thead><tr><th>机器人 / 时间</th><th>飞书身份</th><th>处理结果</th></tr></thead><tbody>${recentRows.map(row => `<tr>
          <td>${escape(bots.find(bot => bot.id === row.botId)?.name || '已移除')}<br><small>${escape(new Date(row.createdAt).toLocaleString())}</small></td>
          <td><code>${escape(row.senderId)}</code><br><small>${row.chatType === 'group' ? '群聊' : '私聊'} · <code>${escape(row.chatId)}</code></small></td>
          <td>${escape(({queued: '待处理', processing: '处理中', processed: '已处理', rejected: '未接收', failed: '处理失败'})[row.status] || row.status)}
            ${row.error ? `<p class="description">${escape(row.error)}</p>` : ''}${row.taskId ? btn('task-view', '查看任务', row.taskId) : ''}</td></tr>`).join('')}</tbody></table></div>`
      : empty('暂无消息。启用机器人并完成飞书发布后，先私聊机器人发送“帮助”确认连接。');
    return tabBar + settingsPanel('最近收信记录', recentBody, `<span class="symbio-muted">共 ${recentRows.length} 条记录</span>`);
  }

  if (tab === 'guide') {
    return tabBar + settingsPanel('接入与使用指南', `<div class="feishu-guide-panel">
      <ol>
        <li>在飞书开放平台创建企业自建应用，开启机器人能力，设置该员工的名称与头像。每个独立 Agent 身份对应一个应用。</li>
        <li>开通 <code>im:message.p2p_msg:readonly</code>、<code>im:message.group_at_msg:readonly</code>、<code>im:message:send_as_bot</code> 权限。</li>
        <li>点击右上角「绑定飞书机器人」，填写 App ID、App Secret、绑定员工和默认项目，启用连接。工作台通过长连接收信，不需要公网回调地址。</li>
        <li>在飞书“事件与回调”选择长连接，订阅 <code>im.message.receive_v1</code>；创建并发布应用版本，设置可用范围。将需要的机器人加入工作群。</li>
        <li>先私聊机器人发“帮助”。在「最近收信」复制发送者 Open ID，加入允许名单后，该用户的指令才会被处理。群聊还需加入群 ID 并 @ 对应机器人。</li>
        <li>允许名单中的用户可管理此机器人所绑定 Agent 的任务，沿用绑定创建者的管理员授权；可用默认项目进一步限制任务范围。</li>
        <li>发送文字或“新建 需求内容”创建待办；“执行 AG-12”启动；“状态 AG-12”查询；“评论 AG-12 内容”补充需求并让 Agent 回复。引用关联消息回复也会进入任务评论。</li>
        <li>执行结果和评论回复回到原会话。如需将工作台发起的「聊天/会议发言」或「工作台新建任务」主动推送到指定飞书群或私聊，可在机器人卡片上直接开启「对话主动推送 / 任务主动推送」，并在编辑绑定中填写推送目标（留空默认取首个允许群或允许用户）。</li>
      </ol>
      <div class="integration-guide-notes">
        <p class="description">当前版本支持文字消息与任务协作；附件、语音、审批卡片按钮和任意闲聊尚未接入。</p>
        <p class="description">备份时请同时保存数据库与 <code>data/secrets/feishu.key</code>；仅恢复数据库无法解密凭据。</p>
      </div>
      <a class="space-link" href="https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events" target="_blank" rel="noopener noreferrer">查看飞书官方长连接文档 ↗</a>
    </div>`);
  }

  const noticeBanner = unboundCount
    ? `<div class="integration-callout">
        <div>
          <strong>有 ${unboundCount} 个飞书身份尚未配置允许用户白名单</strong>
          <p class="description">连接正常不代表已允许处理指令。先私聊机器人发送“帮助”，首次未授权时会记录收信但不回复。再到「最近收信」复制发送者 Open ID 填入编辑绑定，保存后重新发送“帮助”验证。</p>
        </div>
        ${btn('integration-feishu-tab', '查看最近收信 →', 'recent')}
      </div>`
    : '';

  const cards = bots.map(bot => {
    const scopeEmpty = !bot.allowedOpenIds.length;
    const tone = bot.connection === 'connected' ? (scopeEmpty ? 'warn' : 'green') : ['failed', 'reconnecting'].includes(bot.connection) ? 'warn' : '';
    const connectionLabel = bot.connection === 'connected' && scopeEmpty ? '连接正常 · 待授权' : states[bot.connection] || bot.connection;
    const removeBtn = dangerBtn ? dangerBtn('feishu-remove', '移除', bot.id) : btn('feishu-remove', '移除', bot.id);
    const pushTargetLabel = bot.resolvedPushTarget
      ? (bot.resolvedPushType === 'chat_id' ? '群 ' : '私聊 ') + bot.resolvedPushTarget.slice(0, 16) + (bot.resolvedPushTarget.length > 16 ? '…' : '')
      : '未配置推送目标';
    return `<article class="feishu-identity">
      <div class="card-head">
        <div>
          <h3>${escape(bot.name)}</h3>
          <p class="description">${escape(agents.get(bot.agentId) || '员工已不存在')} · ${escape(bot.botName || '待验证机器人')}</p>
        </div>
        <span class="symbio-label ${tone}">${escape(connectionLabel)}</span>
      </div>
      <dl class="feishu-identity-meta">
        <div><dt>App ID</dt><dd><code>${escape(bot.appId)}</code></dd></div>
        <div><dt>消息范围</dt><dd class="${scopeEmpty ? 'feishu-meta-warn' : ''}">${bot.allowedOpenIds.length} 位用户 · ${bot.allowedChatIds.length} 个群${scopeEmpty ? '（待授权）' : ''}</dd></div>
        <div><dt>收到需求</dt><dd>${bot.autoRun ? '创建后自动执行' : '创建待办，手动启动'}</dd></div>
        <div><dt>消息投递</dt><dd>${bot.pendingMessages} 待发 · ${bot.failedMessages} 失败</dd></div>
      </dl>
      <div class="feishu-push-bar">
        <div class="feishu-push-switches">
          <button type="button" class="feishu-push-toggle" data-action="feishu-toggle-push" data-id="${escape(bot.id)}:conversations" aria-pressed="${Boolean(bot.pushConversations)}">
            <span class="feishu-switch-dot" aria-hidden="true"></span>对话主动推送
          </button>
          <button type="button" class="feishu-push-toggle" data-action="feishu-toggle-push" data-id="${escape(bot.id)}:tasks" aria-pressed="${Boolean(bot.pushTasks)}">
            <span class="feishu-switch-dot" aria-hidden="true"></span>任务主动推送
          </button>
        </div>
        <small class="feishu-push-target" title="${escape(bot.resolvedPushTarget || '请在编辑绑定中配置群 ID 或用户 Open ID')}">推送目标：${escape(pushTargetLabel)}</small>
      </div>
      ${bot.connectionError ? `<p class="error">${escape(bot.connectionError)}</p>` : ''}
      ${actions(
        btn('feishu-edit', '编辑绑定', bot.id),
        bot.enabled ? btn('feishu-reconnect', '重新连接', bot.id) : '',
        bot.failedMessages ? btn('feishu-retry', '重试失败消息', bot.id) : '',
        removeBtn,
      )}
    </article>`;
  }).join('');

  return tabBar + noticeBanner + settingsPanel(
    '已绑定身份',
    cards ? `<div class="feishu-identities">${cards}</div>` : empty('先在飞书开放平台创建应用机器人，再点击上方「绑定飞书机器人」关联对应 Agent。'),
    bots.length ? `<span class="symbio-muted">共 ${bots.length} 个机器人</span>` : '',
  );
}
