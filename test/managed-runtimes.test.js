import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openStore } from '../src/store.js';
import { createOffice } from '../src/office.js';
import { createDiscovery } from '../src/discovery.js';
import { candidateRuntimes, candidateExecutionStatus, discoveryGroups } from '../public/discovery-model.js';
import { claudeRuntime, deepseekRuntime, opencodeRuntime, workbuddyRuntime } from '../src/managed-cli-runtimes.js';
import { workspaceTools } from '../src/runtime-workspace-tools.js';

async function fixture(t, runtime, sandbox = 'workspace-write') {
  const cwd = await mkdtemp(join(tmpdir(),'symbio-managed-test-'));
  t.after(() => rm(cwd,{recursive:true,force:true}));
  const events = [];
  return {cwd,events,signal:new AbortController().signal,emit:(type,data) => events.push({type,...data}),
    run:{id:'run-1',kind:'task',agent:{name:'研发',role:'worker',runtime,sandbox},instructions:'岗位指令',prompt:'任务正文'},
    tools:{definitions:[],call:() => ({success:false,contentItems:[{text:'not authorized'}]})}};
}

test('Only locally discovered client executables can be dispatched; old service records are disabled', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const discovery = createDiscovery(store);
  const office = createOffice(store);
  const report = {hostname:'host',platform:'darwin',processScan:'ok',processes:[],
    installed:['workbuddy','opencode','claude','deepseek'],executionCli:['opencode','claude','deepseek']};
  discovery.receive('local',report);
  const source = provider => store.list('candidate').find(value => value.provider === provider && value.machineId === 'local');
  assert.deepEqual(candidateRuntimes(source('workbuddy')),['observed']);
  assert.deepEqual(candidateRuntimes(source('opencode')),['observed','opencode']);
  assert.deepEqual(candidateRuntimes(source('claude')),['observed','claude']);
  assert.equal(candidateExecutionStatus({...source('deepseek'),kind:'service'}).label,'旧接口已停用');
  assert.deepEqual(candidateRuntimes({...source('deepseek'),kind:'service'}),['observed']);
  const legacy = {...source('deepseek'),id:'legacy',key:'service:deepseek',kind:'service',present:false};
  store.tx(() => store.put('candidate',legacy));
  assert.deepEqual(discoveryGroups([source('deepseek'),legacy],store.list('machine')).map(group => group.candidate.id),[source('deepseek').id]);
  assert.throws(() => discovery.connect(legacy.id),/旧接口已停用/);
  const {machine} = discovery.issueMachine({name:'远端'});
  discovery.receive(machine.id,{...report,executionCli:report.installed});
  const remote = store.list('candidate').filter(candidate => candidate.machineId === machine.id);
  assert.ok(remote.every(candidate => candidate.kind !== 'service' && candidateRuntimes(candidate).length === 1));
  const deepseek = discovery.connect(source('deepseek').id);
  const agent = office.saveManagedAgent({name:'DeepSeek 员工',runtime:'deepseek',runnerCandidateId:deepseek.id});
  const task = office.saveTask({title:'审核用例',assigneeId:agent.id});
  discovery.receive('local',{...report,executionCli:['opencode','claude','workbuddy']});
  assert.deepEqual(candidateRuntimes(source('workbuddy')),['observed','workbuddy']);
  assert.throws(() => office.enqueueTask(task.id),/运行器暂不可用/);
});

test('Workspace tools respect read-only roles, denied paths and artifact delivery', async t => {
  const f = await fixture(t,'deepseek');
  const api = workspaceTools(f.tools,f);
  const call = (tool,path,content) => api.call({tool,arguments:{path,content}});
  assert.equal((await call('workspace_write','deliverables/report.md','完成')).success,true);
  assert.equal((await call('workspace_write','../elsewhere','拒绝')).success,false);
  assert.equal((await call('workspace_write','.office-inputs/a','拒绝')).success,false);
  assert.equal((await call('workspace_read','deliverables/report.md')).success,true);
  const finance = workspaceTools(f.tools,{...f,run:{...f.run,agent:{...f.run.agent,role:'finance'}}});
  assert.ok(!finance.definitions.some(tool => tool.name === 'workspace_write'));
  assert.equal((await finance.call({tool:'workspace_write',arguments:{path:'x',content:'x'}})).success,false);
});

async function executable(cwd,source) {
  const path = join(cwd,'mock-cli');
  await writeFile(path,`#!${process.execPath}\n${source}`,{mode:0o700});
  return path;
}

for (const [provider,runtime,flag] of [['Claude Code',claudeRuntime,'--append-system-prompt-file'],['WorkBuddy',workbuddyRuntime,'--system-prompt-file']]) {
  test(`${provider} uses client login, passes task on stdin, and emits streamed usage`, async t => {
    const f = await fixture(t,provider === 'WorkBuddy' ? 'workbuddy' : 'claude');
    f.executable = await executable(f.cwd,`
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      const args = process.argv.slice(2);
      assert.equal(args[args.indexOf('--tools')+1],${JSON.stringify(provider === 'WorkBuddy' ? 'ToolSearch,DeferExecuteTool' : '')});
      assert.ok(!args.includes('--bare') && args.includes('--strict-mcp-config'));
      assert.ok(!process.env.ANTHROPIC_API_KEY && !process.env.OFFICE_WORKBUDDY_ACCESS_TOKEN);
      assert.equal(fs.readFileSync(args[args.indexOf(${JSON.stringify(flag)})+1],'utf8'),'岗位指令');
      assert.equal(fs.readFileSync(0,'utf8'),'任务正文');
      console.log(JSON.stringify({type:'stream_event',event:{delta:{type:'text_delta',text:'完成'}}}));
      console.log(JSON.stringify({type:'result',subtype:'success',result:'完成',usage:{input_tokens:3,output_tokens:2,cache_read_input_tokens:4}}));
    `);
    await runtime(f);
    assert.equal(f.events.find(e => e.type === 'message.final').text,'完成');
    assert.equal(f.events.find(e => e.type === 'usage.updated').totalTokens,9);
  });
}

test('OpenCode uses isolated ACP configuration and explicitly rejects permission requests', async t => {
  const f = await fixture(t,'opencode');
  f.executable = await executable(f.cwd,`
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const config = JSON.parse(fs.readFileSync(process.env.OPENCODE_CONFIG));
    assert.deepEqual(config.permission,{'*':'deny','symbio_office_*':'allow'});
    assert.equal(fs.realpathSync(process.env.HOME),fs.realpathSync(process.cwd()));
    const send = value => console.log(JSON.stringify(value));
    let prompt;
    require('node:readline').createInterface({input:process.stdin}).on('line',line => {
      const message = JSON.parse(line);
      const reply = result => send({id:message.id,result});
      if (message.method === 'initialize') reply({protocolVersion:1});
      else if (message.method === 'session/new') reply({sessionId:'session-1'});
      else if (message.method === 'session/prompt') {
        assert.equal(message.params.prompt[0].text,'岗位指令\\n\\n任务正文');
        prompt = message;
        send({id:'permission',method:'session/request_permission',params:{sessionId:'session-1'}});
      } else if (message.id === 'permission') {
        assert.equal(message.result.outcome.outcome,'cancelled');
        send({method:'session/update',params:{sessionId:'session-1',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'OpenCode 交付'}}}});
        send({id:prompt.id,result:{stopReason:'end_turn',usage:{totalTokens:4,inputTokens:3,outputTokens:1}}});
      }
    });
  `);
  await opencodeRuntime(f);
  assert.equal(f.events.find(e => e.type === 'message.final').text,'OpenCode 交付');
  assert.equal(f.events.find(e => e.type === 'usage.updated').totalTokens,4);
});

test('DeepSeek launches the local Harness, installs the restrictive profile and uses local MCP only', async t => {
  const f = await fixture(t,'deepseek');
  f.run.agent.model = 'test-model';
  f.executable = await executable(f.cwd,`
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    assert.equal(args[args.indexOf('--profile')+1],'acp');
    assert.equal(process.env.DSH_PERMISSION_MODE,'read-only');
    const patch = fs.readFileSync(args[args.indexOf('--patch')+1],'utf8');
    assert.match(patch,/id: tool-bash\\n  disabled: true/);
    assert.match(patch,/id: tool-web\\n  disabled: true/);
    const send = value => console.log(JSON.stringify(value));
    require('node:readline').createInterface({input:process.stdin}).on('line',line => {
      const m = JSON.parse(line);
      const reply = result => send({id:m.id,result});
      if (m.method==='initialize') reply({protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true}}});
      else if (m.method==='session/new') {
        assert.match(m.params.mcpServers[0].url,/^http:\\/\\/127\\.0\\.0\\.1:/);
        reply({sessionId:'dsh-1',configOptions:[{id:'model',category:'model',currentValue:'other',options:[{options:[{name:'test-model',value:'route'}]}]}]});
      } else if (m.method==='session/set_config_option') { assert.equal(m.params.value,'route');reply({}); }
      else if (m.method==='session/prompt') {
        assert.equal(m.params.prompt[0].text,'岗位指令\\n\\n任务正文');
        const update = update => send({method:'session/update',params:{sessionId:'dsh-1',update}});
        update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'隐藏的内容'}});
        update({sessionUpdate:'usage_update',used:9999});
        update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'交付完成'}});
        reply({stopReason:'end_turn'});
      } else if (m.method==='session/close') reply({});
    });
  `);
  await deepseekRuntime(f);
  assert.equal(f.events.find(e => e.type === 'message.final').text,'交付完成');
  assert.ok(!f.events.some(e => e.type === 'usage.updated'));
  assert.ok(!JSON.stringify(f.events).includes('隐藏的内容'));
});
