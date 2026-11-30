import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { parseEnv } from 'node:util';
import { createInterface } from 'node:readline';
import { createAcpClient } from './acp-client.js';
import { antigravityUsage } from './antigravity-runtime.js';
import { createRuntimeMcpBridge } from './runtime-mcp-bridge.js';
import { connectRuntimeMcpTools } from './runtime-mcp-tools.js';
import { workspaceTools } from './runtime-workspace-tools.js';
import { acpUpdates, runtimeOutput } from './runtime-streams.js';
import { runtimeInstructions, redact } from './runtimes.js';

function cliEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:PATH|HOME|USERPROFILE|SystemRoot|TMPDIR|TEMP|TMP|LANG|LC_[A-Z_]+|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)$/i.test(key)));
}

async function managedCli(options, runCli) {
  const {signal, cwd, emit, run, tools, mcpServers = []} = options;
  signal.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(),'symbio-cli-'));
  const output = runtimeOutput(emit);
  let mcp, bridge, child;
  const stop = () => {
    if (!child?.pid || child.exitCode !== null) return;
    try { if (process.platform !== 'win32') process.kill(-child.pid,'SIGKILL'); else child.kill('SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') child.kill('SIGKILL'); }
  };
  try {
    mcp = await connectRuntimeMcpTools(mcpServers,workspaceTools(tools,{run,cwd,signal}),{signal,cwd});
    bridge = await createRuntimeMcpBridge(mcp,signal);
    const start = (args, env) => {
      signal.throwIfAborted();
      child = spawn(options.executable,args,{cwd:directory,env,stdio:['pipe','pipe','pipe'],detached:process.platform !== 'win32'});
      // Preserve only safe error categories from CLI stderr, never raw provider diagnostics.
      let authError = false;
      child.stderr.setEncoding('utf8');
      child.stderr.on('data',chunk => { authError ||= /\b(?:401|403|unauthorized|authentication failed|invalid api key)\b/i.test(chunk); });
      child.authError = () => authError;
      signal.addEventListener('abort',stop,{once:true});
      return child;
    };
    await runCli({directory,output,server:bridge.descriptor,start,env:cliEnvironment()});
  } finally {
    signal.removeEventListener('abort',stop);
    if (child) {
      const closed = child.exitCode === null && child.signalCode === null && child.pid
        ? new Promise(resolve => child.once('close',resolve)) : null;
      stop();
      await closed;
    }
    output.flush();
    await bridge?.close();
    await mcp?.close();
    await rm(directory,{recursive:true,force:true});
  }
}

function claudeUsage(usage) {
  const values = [usage?.input_tokens,usage?.output_tokens,usage?.cache_read_input_tokens ?? 0,usage?.cache_creation_input_tokens ?? 0];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0)) return null;
  const [input,outputTokens,cachedInputTokens,cacheWriteInputTokens] = values;
  return {totalTokens:input+outputTokens+cachedInputTokens+cacheWriteInputTokens,
    inputTokens:input+cachedInputTokens+cacheWriteInputTokens,outputTokens,cachedInputTokens,cacheWriteInputTokens};
}

export function claudeRuntime(options) { return printRuntime(options,'claude'); }
export function workbuddyRuntime(options) { return printRuntime(options,'workbuddy'); }

async function printRuntime(options, runtime) {
  const {emit,signal,run} = options;
  const claude = runtime === 'claude';
  const label = claude ? 'Claude Code' : 'WorkBuddy';
  if (run.agent.model?.startsWith('-')) throw new Error(`${label} 模型名称不能以短横线开头`);
  return managedCli(options,async ({directory,output,server,start,env}) => {
    const instructionFile = join(directory,'instructions.txt');
    const mcpFile = join(directory,'mcp.json');
    await writeFile(instructionFile,run.instructions ?? runtimeInstructions(run,runtime),{mode:0o600});
    await writeFile(mcpFile,JSON.stringify({mcpServers:{[server.name]:{type:'http',url:server.url,
      headers:Object.fromEntries(server.headers.map(({name,value}) => [name,value])),
      ...(claude ? {} : {defer_loading:false})}}}),{mode:0o600});
    const instructionsFlag = claude ? '--append-system-prompt-file' : '--system-prompt-file';
    const args = ['--print','--output-format','stream-json','--verbose','--include-partial-messages',
      '--setting-sources','','--tools',claude ? '' : 'ToolSearch,DeferExecuteTool','--allowedTools',
      ...(claude ? [] : ['ToolSearch','DeferExecuteTool']),'mcp__symbio_office__*',
      '--strict-mcp-config','--mcp-config',mcpFile,'--settings',JSON.stringify({disableAllHooks:true}),
      instructionsFlag,instructionFile];
    if (claude) args.push('--restricted','--disable-slash-commands','--no-chrome','--no-session-persistence','--permission-mode','dontAsk');
    else args.push('--permission-mode','default');
    if (run.agent.model) args.push('--model',run.agent.model);
    // Keep the system account's client login. Model credentials stay with the CLI.
    const child = start(args,claude ? {...env,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'}
      : {...env,CODEBUDDY_REMOTE_CONFIG_DISABLED:'1',CODEBUDDY_DEFERRED_TOOLS_MCP_READY_WAIT_MS:'5000'});
    const exit = new Promise(resolve => {
      child.once('error',error => resolve(error.code ?? 'error'));
      child.once('close',code => resolve(code ?? 'signal'));
    });
    child.stdin.on('error',() => {});
    const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
    emit('runtime.input',{});
    child.stdin.end(run.prompt);
    let result, streamed = false;
    const calls = new Map();
    for await (const line of lines) {
      if (!line.trim()) continue;
      if (Buffer.byteLength(line) > 4_000_000) throw new Error(`${label} 输出事件过大`);
      const message = JSON.parse(line);
      if (message.type === 'result') result = message;
      if (message.type === 'stream_event' && message.event?.delta?.type === 'text_delta') {
        streamed = true;
        output.text(message.event.delta.text);
      }
      for (const block of message.message?.content ?? []) {
        if (message.type === 'assistant' && block.type === 'tool_use' && !calls.has(block.id)) {
          const tool = {id:block.id,label:redact(block.name),status:'in_progress'};
          calls.set(block.id,tool);
          emit('tool.started',tool);
        } else if (message.type === 'user' && block.type === 'tool_result' && calls.has(block.tool_use_id)) {
          const tool = calls.get(block.tool_use_id);
          calls.delete(block.tool_use_id);
          emit(block.is_error ? 'tool.failed' : 'tool.completed',{...tool,status:block.is_error ? 'failed' : 'completed'});
        }
      }
    }
    const code = await exit;
    signal.throwIfAborted();
    const usage = claudeUsage(result?.usage);
    if (usage) emit('usage.updated',usage);
    if (code !== 0 || result?.is_error || result?.subtype !== 'success') {
      const detail = [result?.result,...(Array.isArray(result?.errors) ? result.errors : [])].join(' ');
      if (child.authError() || /auth|api.?key|unauthorized|login/i.test(detail)) throw new Error(`${label} 鉴权失败，请在服务账号下登录客户端`);
      throw new Error(`${label} 执行未完成（${redact(result?.subtype ?? String(code)).slice(0,80)}）`);
    }
    if (!streamed) output.text(result.result);
    if (!output.final()) throw new Error(`${label} 未返回交付正文`);
  });
}

export async function opencodeRuntime(options) {
  const {emit,signal,run} = options;
  if (run.agent.model && !/^[\w.@:-]+\/[\w./@:-]+$/.test(run.agent.model)) throw new Error('OpenCode 模型应填写 provider/model');
  return managedCli(options,async ({directory,output,server,start,env}) => {
    const dataHome = join(directory,'data');
    const credentials = join(process.env.XDG_DATA_HOME || join(homedir(),'.local','share'),'opencode','auth.json');
    await mkdir(join(dataHome,'opencode'),{recursive:true,mode:0o700});
    const provider = run.agent.model?.split('/')[0];
    const saved = await readFile(credentials,'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') throw new Error('OpenCode 凭据文件无法读取，请检查服务账号的登录');
      return {};
    });
    const activeCredentials = Object.fromEntries(Object.entries(saved).filter(([id]) => !provider || provider === id));
    const expired = entry => entry?.type === 'oauth' && Number.isFinite(entry.expires) && entry.expires <= Date.now();
    if (provider && expired(activeCredentials[provider])) throw new Error('OpenCode 的模型登录已过期，请在服务账号下重新登录');
    for (const [id,entry] of Object.entries(activeCredentials)) if (expired(entry)) delete activeCredentials[id];
    await writeFile(join(dataHome,'opencode','auth.json'),JSON.stringify(activeCredentials),{mode:0o600});
    const config = {
      ...(run.agent.model ? {model:run.agent.model} : {}),
      autoupdate:false, share:'disabled', permission:{'*':'deny','symbio_office_*':'allow'},
      mcp:{[server.name]:{type:'remote',url:server.url,oauth:false,headers:Object.fromEntries(server.headers.map(({name,value}) => [name,value]))}},
    };
    const settings = join(directory,'opencode.json');
    await writeFile(settings,JSON.stringify(config),{mode:0o600});
    const child = start(['--print-logs','acp','--cwd',directory],{...env,HOME:directory,USERPROFILE:directory,XDG_CONFIG_HOME:join(directory,'config'),
      XDG_DATA_HOME:dataHome,XDG_STATE_HOME:join(directory,'state'),XDG_CACHE_HOME:join(directory,'cache'),
      OPENCODE_CONFIG:settings,OPENCODE_DISABLE_PROJECT_CONFIG:'true',OPENCODE_DISABLE_DEFAULT_PLUGINS:'true',
      OPENCODE_DISABLE_AUTOUPDATE:'true'});
    const update = acpUpdates(emit,output);
    let sessionId;
    const rpc = createAcpClient(child,{label:'OpenCode',notification(method,params) {
      if (method === 'session/update' && params.sessionId === sessionId) update(params.update);
    },request(method) {
      if (method === 'session/request_permission') return {outcome:{outcome:'cancelled'}};
      throw new Error('OpenCode 请求未授权');
    }});
    const init = await rpc.call('initialize',{protocolVersion:1,clientCapabilities:{terminal:false,fs:{readTextFile:false,writeTextFile:false}}});
    if (init.protocolVersion !== 1) throw new Error('OpenCode 不支持 ACP v1');
    ({sessionId} = await rpc.call('session/new',{cwd:directory,mcpServers:[]}));
    if (!sessionId) throw new Error('OpenCode 未返回执行会话');
    signal.throwIfAborted();
    emit('runtime.input',{});
    const result = await rpc.call('session/prompt',{sessionId,prompt:[{type:'text',
      text:[run.instructions ?? runtimeInstructions(run,'opencode'),run.prompt].filter(Boolean).join('\n\n')}]},0);
    const usage = antigravityUsage(result?.usage);
    if (usage) emit('usage.updated',usage);
    if (result?.stopReason !== 'end_turn') throw new Error('OpenCode 执行未正常结束');
    if (!output.final()) {
      if (child.authError()) throw new Error('OpenCode 模型鉴权失败，请检查服务账号登录、API Key 和模型权限');
      throw new Error('OpenCode 未返回交付正文，请检查模型配置与网络');
    }
  });
}

const dshDisabledPlugins = [
  'tool-bash','tool-pwsh','tool-jobs','tool-fs','tool-fs-search','tool-working-directory',
  'tool-web','tool-skill','tool-agent-team','tool-subagent','tool-subagent-fork','tool-subagent-control',
  'tool-workflow','workflow-ptc','tool-executor-ptc','session-log-deepseek','session-telemetry-otel',
];

export async function deepseekRuntime(options) {
  const {emit,signal,run} = options;
  return managedCli(options,async ({directory,output,server,start,env}) => {
    const dshHome = join(directory,'dsh');
    const installedHome = resolve(process.env.OFFICE_DEEPSEEK_HOME || process.env.DSH_HOME || join(homedir(),'.dsh'));
    await mkdir(dshHome,{mode:0o700});
    await copyFile(join(installedHome,'.credentials.yaml'),join(dshHome,'.credentials.yaml')).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    // Load client credentials only. Do not load arbitrary profile plugins or inherited project config.
    const savedEnvironment = await readFile(join(installedHome,'.env'),'utf8').then(parseEnv).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return {};
    });
    const clientCredentials = Object.fromEntries(['DEEPSEEK_API_KEY','DEEPSEEK_BASE_URL'].filter(key => savedEnvironment[key])
      .map(key => [key,savedEnvironment[key]]));
    const patch = join(directory,'permission.patch.yml');
    await writeFile(patch,dshDisabledPlugins.map(id => `- id: ${id}\n  disabled: true\n`).join(''),{mode:0o600});
    const node = process.env.OFFICE_DEEPSEEK_NODE_BIN;
    const child = start(['--profile','acp','--patch',patch],{...env,...clientCredentials,DSH_HOME:dshHome,
      DSH_PERMISSION_MODE:'read-only',PATH:node ? dirname(resolve(node))+delimiter+(env.PATH ?? '') : env.PATH});
    const update = acpUpdates(emit,output);
    let sessionId;
    const rpc = createAcpClient(child,{label:'DeepSeek Harness',notification(method,params) {
      if (method === 'session/update' && params.sessionId === sessionId) update(params.update);
    },request(method) {
      if (method === 'session/request_permission') return {outcome:{outcome:'cancelled'}};
      throw new Error('DeepSeek Harness 请求未授权');
    }});
    try {
      const init = await rpc.call('initialize',{protocolVersion:1,clientCapabilities:{terminal:false,fs:{readTextFile:false,writeTextFile:false}}});
      if (init.protocolVersion !== 1 || !init.agentCapabilities?.mcpCapabilities?.http) {
        throw new Error('请安装支持 ACP HTTP MCP 的 DeepSeek Harness 客户端');
      }
      const session = await rpc.call('session/new',{cwd:directory,mcpServers:[server]});
      sessionId = session.sessionId;
      if (!sessionId) throw new Error('DeepSeek Harness 未返回执行会话');
      if (run.agent.model) {
        const model = session.configOptions?.find(option => option.category === 'model');
        const choices = (model?.options ?? []).flatMap(option => option.options ?? [option]);
        const matching = choices.filter(option => option.value === run.agent.model || option.name === run.agent.model);
        if (matching.length !== 1) throw new Error('DeepSeek Harness 未找到唯一的指定模型，请检查客户端模型配置或留空');
        if (matching[0].value !== model.currentValue) await rpc.call('session/set_config_option',{
          sessionId,configId:model.id,value:matching[0].value,
        });
      }
      signal.throwIfAborted();
      emit('runtime.input',{});
      const result = await rpc.call('session/prompt',{sessionId,prompt:[{type:'text',
        text:[run.instructions ?? runtimeInstructions(run,'deepseek'),run.prompt].filter(Boolean).join('\n\n')}]},0);
      const usage = antigravityUsage(result?.usage);
      if (usage) emit('usage.updated',usage);
      if (result?.stopReason !== 'end_turn' || !output.final()) throw new Error('DeepSeek Harness 未返回完整交付，请检查客户端登录与模型配置');
    } catch (error) {
      if (child.authError() || /credential|unauthorized|api.?key|auth_required/i.test(error.message)) {
        throw new Error('DeepSeek Harness 鉴权失败，请在客户端配置模型凭据');
      }
      throw error;
    } finally {
      if (sessionId && !signal.aborted) await rpc.call('session/close',{sessionId},1000).catch(() => {});
    }
  });
}
