import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, realpath, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, dirname, sep } from 'node:path';
import { createAcpClient } from './acp-client.js';
import { createRuntimeMcpBridge } from './runtime-mcp-bridge.js';
import { connectRuntimeMcpTools } from './runtime-mcp-tools.js';
import { runtimeInstructions, redact } from './runtimes.js';
import { runnerEnvironment } from './github-auth.js';

const clip = (value, size = 1800) => redact(value).slice(0,size);
const inside = (root, path) => { const rel = relative(root,path); return rel === '' || (rel !== '..' && !rel.startsWith('..'+sep) && !rel.startsWith(sep)); };

async function assertNoSymlinkEscape(root, target, write) {
  let parent = target;
  while (parent !== root) {
    const info = await lstat(parent).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (info) {
      if (!inside(root,await realpath(parent))) throw new Error('符号链接超出任务工作目录');
      // Reject symlinks for writes, including links into protected inputs.
      if (write && info.isSymbolicLink()) throw new Error('不能通过符号链接写入');
    }
    parent = dirname(parent);
  }
}

export async function antigravityPath(cwd, path, write = false, {readOnlyRoots = []} = {}) {
  if (typeof path !== 'string' || !path || path.includes('\0')) throw new Error('文件路径无效');
  const root = await realpath(cwd), requested = resolve(cwd,path);
  const target = inside(resolve(cwd),requested) ? resolve(root,relative(resolve(cwd),requested)) : requested;
  if (inside(root,target)) {
    const rel = relative(root,target);
    if (write && ['.office-inputs','.office-skills','.git','.gemini','.agents'].includes(rel.split(sep)[0])) throw new Error('此目录只读');
    await assertNoSymlinkEscape(root,target,write);
    return target;
  }
  if (!write && readOnlyRoots.length) {
    for (const extra of readOnlyRoots) {
      const extraRoot = await realpath(extra).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!extraRoot) continue;
      const resolvedExtra = resolve(extra);
      const candidate = inside(resolvedExtra,requested) ? resolve(extraRoot,relative(resolvedExtra,requested)) : requested;
      if (!inside(extraRoot,candidate)) continue;
      const parts = relative(extraRoot,candidate).split(sep).filter(Boolean);
      if (parts.length < 2 || parts[1] !== '.system_generated') continue;
      await assertNoSymlinkEscape(extraRoot,candidate,false);
      return candidate;
    }
  }
  throw new Error('文件超出任务工作目录');
}

export async function antigravityPermission({toolCall, cwd, writable, allowedMcp, readOnlyRoots = []}) {
  const call = toolCall ?? {}, args = call.rawInput ?? call.args ?? {};
  if (allowedMcp.has(call.name)) return true;
  if (call.name === 'call_mcp_tool' && args.ServerName === 'symbio_office' && allowedMcp.has('mcp_symbio_office_' + args.ToolName)) return true;
  // Never infer authority from the natural-language title or the model's claim of safety.
  if (!['read_file','view_file','list_dir','find_by_name','grep_search','write_file','edit_file','replace_file_content','multi_replace_file_content'].includes(call.name)) return false;
  const write = ['write_file','edit_file','replace_file_content','multi_replace_file_content'].includes(call.name);
  if (write && !writable) return false;
  const paths = [...(call.locations ?? []).map(item => item.path), ...['Path','TargetFile','AbsolutePath','DirectoryPath','SearchDirectory','SearchPath'].flatMap(key => args[key] ? [args[key]] : [])];
  if (!paths.length) return false;
  try { for (const path of paths) await antigravityPath(cwd,path,write,{readOnlyRoots}); return true; } catch { return false; }
}

export function antigravityUsage(usage) {
  if (!Number.isSafeInteger(usage?.totalTokens) || usage.totalTokens < 0) return null;
  const fields = {totalTokens:'totalTokens',inputTokens:'inputTokens',outputTokens:'outputTokens',cachedInputTokens:'cachedReadTokens',cacheWriteInputTokens:'cachedWriteTokens',reasoningOutputTokens:'thoughtTokens'};
  return Object.fromEntries(Object.entries(fields).filter(([,key]) => Number.isSafeInteger(usage[key]) && usage[key] >= 0).map(([key,source]) => [key,usage[source]]));
}

export async function antigravityRuntime({emit, signal, run, cwd, tools, executable = 'agy', mcpServers = []}) {
  signal.throwIfAborted();
  const writable = run.kind === 'task' && run.agent.sandbox === 'workspace-write' && !['hr','finance'].includes(run.agent.role);
  const directory = await mkdtemp(join(tmpdir(),'symbio-agy-'));
  const readOnlyRoots = [join(directory,'antigravity-cli','brain')];
  let child, rpc, bridge, mcp, sessionId, killTimer, stderr = '', finalText = '', firstOutput = false;
  let denied = false;
  const calls = new Map(), allowedMcp = new Set();
  function stop() {
    if (sessionId) { try { rpc.notify('session/cancel',{sessionId}); } catch {} }
    rpc?.fail(new Error('Antigravity 执行已中止'));
    kill();
    killTimer = setTimeout(() => kill('SIGKILL'),1500);
  }
  function kill(signalName = 'SIGTERM') {
    if (!child?.pid) return;
    try { if (process.platform !== 'win32') process.kill(-child.pid,signalName); else child.kill(signalName); } catch {}
  }
  try {
    // A clean Gemini directory prevents global MCP servers, hooks and remembered approvals
    // from widening employee permissions. ACP reuses the OS cached login independently.
    await mkdir(join(directory,'antigravity-cli'),{recursive:true});
    await writeFile(join(directory,'antigravity-cli','settings.json'),JSON.stringify({agentMode:'',
      allowNonWorkspaceAccess:false,toolPermission:'strict',permissions:{allow:[],ask:['read_file(*)','write_file(*)','command(*)','mcp(*)'],deny:['unsandboxed(*)']}}),{mode:0o600});
    mcp = await connectRuntimeMcpTools(mcpServers,tools,{signal,cwd});
    bridge = await createRuntimeMcpBridge(mcp,signal);
    for (const tool of mcp.definitions) allowedMcp.add('mcp_symbio_office_' + tool.name);
    const servers = [bridge.descriptor];
    const env = runnerEnvironment();
    if (process.env.OFFICE_ANTIGRAVITY_PROXY) {
      const proxy = new URL(process.env.OFFICE_ANTIGRAVITY_PROXY);
      if (!['http:','https:','socks5:'].includes(proxy.protocol)) throw new Error('Antigravity 代理协议无效');
      env.HTTPS_PROXY = env.HTTP_PROXY = proxy.href;
      env.NO_PROXY = 'localhost,127.0.0.1,::1';
    }
    child = spawn(executable,['acp','--process-per-session','--include-default-customizations=false','--gemini-dir',directory,'--sandbox','--disable-telemetry'],
      {cwd,env,detached:process.platform !== 'win32',stdio:['pipe','pipe','pipe']});
    child.stderr.on('data',chunk => { stderr = (stderr + chunk).slice(-3000); });
    rpc = createAcpClient(child,{
      async request(method,params) {
        if (signal.aborted || params.sessionId !== sessionId) throw new Error('执行会话无效或已停止');
        if (method === 'session/request_permission') {
          const allowed = await antigravityPermission({toolCall:params.toolCall,cwd,writable,allowedMcp,readOnlyRoots});
          const option = params.options?.find(item => item.kind === (allowed ? 'allow_once' : 'reject_once'));
          if (!allowed) {
            denied = true;
            emit('runtime.warning',{summary:'平台权限拒绝：'+clip(params.toolCall?.name ?? '未知工具',120)});
          }
          return {outcome:option ? {outcome:'selected',optionId:option.optionId} : {outcome:'cancelled'}};
        }
        if (method === 'fs/read_text_file') {
          const path = await antigravityPath(cwd,params.path,false,{readOnlyRoots});
          const info = await lstat(path);
          if (info.size > 2_000_000) throw new Error('文件超过读取大小上限');
          const content = await readFile(path,'utf8');
          const start = Math.max(0,(params.line ?? 1)-1);
          return {content:content.split('\n').slice(start,params.limit === undefined ? undefined : start+Math.max(0,params.limit)).join('\n')};
        }
        if (method === 'fs/write_text_file') {
          if (!writable) throw new Error('当前文件授权为只读');
          const path = await antigravityPath(cwd,params.path,true);
          if (typeof params.content !== 'string' || Buffer.byteLength(params.content) > 2_000_000) throw new Error('写入内容超过大小上限');
          await mkdir(dirname(path),{recursive:true}); await writeFile(path,params.content); return {};
        }
        throw new Error('平台不允许此 ACP 请求：'+method);
      },
      notification(method,params) {
        if (method !== 'session/update' || params.sessionId !== sessionId) return;
        const update = params.update ?? {};
        if (update.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
          if (!firstOutput) { firstOutput = true; emit('runtime.first_output',{}); }
          const text = clip(update.content.text,48_000);
          finalText = (finalText + text).slice(-48_000); emit('message.delta',{text});
        } else if (update.sessionUpdate === 'agent_thought_chunk') {
          // Show the phase, never persist hidden model reasoning.
          emit('run.activity',{label:'分析任务',phase:'thinking'});
        } else if (['tool_call','tool_call_update'].includes(update.sessionUpdate)) {
          const before = calls.get(update.toolCallId) ?? {};
          const call = {...before,...update}; calls.set(call.toolCallId,call);
          const terminal = ['completed','failed'].includes(call.status);
          if (!before.started || (terminal && !before.ended)) {
            emit(terminal ? (call.status === 'failed' ? 'tool.failed' : 'tool.completed') : 'tool.started',
              {id:call.toolCallId,label:clip(call.name || call.kind || '执行工具',120),status:call.status,
                summary:clip(call.title ?? '',1000)});
          }
          call.started = true; call.ended = terminal;
        } else if (update.sessionUpdate === 'plan') {
          emit('plan.updated',{plan:(update.entries ?? []).map(entry => ({step:clip(entry.content,1200),status:entry.status === 'in_progress' ? 'inProgress' : entry.status}))});
        }
        // ACP usage_update.used is context occupancy, not billable token usage.
      },
    });
    signal.addEventListener('abort',stop,{once:true});
    signal.throwIfAborted();
    emit('run.activity',{label:'连接 Antigravity',phase:'initializing'});
    const init = await rpc.call('initialize',{protocolVersion:1,clientInfo:{name:'symbio',version:'0.1.0'},clientCapabilities:{fs:{readTextFile:true,writeTextFile:true},terminal:false}});
    if (init.protocolVersion !== 1) throw new Error('不支持的 Antigravity ACP 协议版本');
    const session = await rpc.call('session/new',{cwd,mcpServers:servers});
    sessionId = session.sessionId;
    if (!sessionId || !session.modes?.availableModes?.some(mode => mode.id === 'default')) throw new Error('Antigravity 未提供受控执行模式，请升级 agy');
    await rpc.call('session/set_mode',{sessionId,modeId:'default'});
    if (run.agent.model) await rpc.call('session/set_model',{sessionId,modelId:run.agent.model});
    emit('runtime.input',{});
    emit('run.activity',{label:'等待模型响应',phase:'turn_started'});
    const result = await rpc.call('session/prompt',{sessionId,prompt:[{type:'text',text:[run.instructions ?? runtimeInstructions(run,'antigravity'),run.prompt].filter(Boolean).join('\n\n')}]},0);
    const usage = antigravityUsage(result.usage);
    if (usage) emit('usage.updated',usage);
    if (finalText) emit('message.final',{text:finalText});
    signal.throwIfAborted();
    if (result.stopReason !== 'end_turn') throw new Error('Antigravity 执行未完成：'+clip(result.stopReason));
    if (denied) throw new Error('Antigravity 有操作被平台权限拒绝，请检查执行日志后重试');
    return usage;
  } catch (error) {
    const message = clip(error.message);
    if (/Authentication required/i.test(message)) throw new Error('Antigravity CLI 尚未登录，请在服务所在账号下运行 agy 登录后重试');
    throw new Error(message + (stderr ? '；'+clip(stderr,800) : ''));
  } finally {
    signal.removeEventListener('abort',stop); clearTimeout(killTimer);
    rpc?.fail(new Error('Antigravity 会话已结束'));
    kill('SIGKILL');
    await bridge?.close();
    await mcp?.close();
    await rm(directory,{recursive:true,force:true});
  }
}
