import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, chmod, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { antigravityRuntime, antigravityPath, antigravityPermission, antigravityUsage } from '../src/antigravity-runtime.js';
import { createRuntimeMcpBridge } from '../src/runtime-mcp-bridge.js';
import { connectRuntimeMcpTools } from '../src/runtime-mcp-tools.js';
import { candidateRuntimes, candidateExecutionStatus } from '../public/discovery-model.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'symbio-agy-test-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const cwd = join(root,'work'); await mkdir(cwd);
  const executable = join(root,'agy');
  await writeFile(executable,`#!${process.execPath}
const readline=require('node:readline');const fs=require('node:fs');
const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\\n');
let endpoint,mode='',replies=new Map();
const request=(method,params)=>new Promise(resolve=>{const id='server-'+Math.random();replies.set(id,resolve);send({id,method,params:{sessionId:'session-1',...params}})});
readline.createInterface({input:process.stdin}).on('line',async line=>{
 const m=JSON.parse(line);if(!m.method){replies.get(m.id)?.(m);return;}
 const respond=result=>send({id:m.id,result});
 if(m.method==='initialize'){if(!process.argv.includes('--include-default-customizations=false'))process.exit(2);respond({protocolVersion:1});}
 else if(m.method==='session/new'){endpoint=m.params.mcpServers[0];respond({sessionId:'session-1',modes:{availableModes:[{id:'default'}]}});}
 else if(m.method==='session/set_mode'){mode=m.params.modeId;respond({});}
 else if(m.method==='session/prompt'){
  const prompt=m.params.prompt[0].text;
  if(prompt.endsWith('HANG'))return;
  if(prompt.endsWith('AUTH'))return send({id:m.id,error:{message:'Authentication required'}});
  if(prompt.endsWith('INCOMPLETE'))return respond({stopReason:'max_tokens'});
  if(mode!=='default')process.exit(3);
  const update=u=>send({method:'session/update',params:{sessionId:'session-1',update:u}});
  update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'HIDDEN_THOUGHT'}});
  update({sessionUpdate:'usage_update',used:999999,size:1000000});
  if(prompt.endsWith('DENY')){const r=await request('session/request_permission',{toolCall:{name:'run_command',kind:'execute',title:'safe read only'},options:[{kind:'allow_once',optionId:'yes'},{kind:'reject_once',optionId:'no'}]});if(r.result.outcome.optionId!=='no')process.exit(4);}
  else {
   const response=await fetch(endpoint.url,{method:'POST',headers:{Authorization:endpoint.headers[0].value},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'office_probe',arguments:{}}})});
   if((await response.json()).result.content[0].text!=='ok')process.exit(5);
   const w=await request('fs/write_text_file',{path:process.cwd()+'/output.txt',content:'中文完成'});if(w.error)process.exit(6);
  }
  update({sessionUpdate:'tool_call',toolCallId:'a',name:'read_file',status:'in_progress'});
  update({sessionUpdate:'tool_call_update',toolCallId:'a',status:'completed'});
  update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'中文完成'}});
  respond({stopReason:'end_turn',usage:{totalTokens:30,inputTokens:20,outputTokens:10,cachedReadTokens:5,thoughtTokens:2}});
 }
});
`); await chmod(executable,0o755);
  const events = [], signal = new AbortController();
  const options = {cwd,executable,signal:signal.signal,run:{kind:'task',agent:{name:'测试',role:'worker',runtime:'antigravity',sandbox:'workspace-write'},prompt:'OK'},emit:(type,payload) => events.push({type,payload}),tools:{definitions:[{name:'office_probe',description:'test',inputSchema:{type:'object'}}],call:async () => ({success:true,contentItems:[{text:'ok'}]})}};
  return {root,cwd,options,events,signal};
}

test('Antigravity ACP executes tools/files, streams visible events and uses final billing usage',async t => {
  const f = await fixture(t); await antigravityRuntime(f.options);
  assert.equal(await readFile(join(f.cwd,'output.txt'),'utf8'),'中文完成');
  assert.equal(f.events.find(e => e.type === 'usage.updated').payload.totalTokens,30);
  assert.equal(f.events.filter(e => e.type === 'tool.started').length,1);
  assert.equal(f.events.filter(e => e.type === 'tool.completed').length,1);
  assert.equal(f.events.find(e => e.type === 'message.final').payload.text,'中文完成');
  assert.ok(!JSON.stringify(f.events).includes('HIDDEN_THOUGHT'));
});

for (const [prompt,error] of [['DENY',/权限拒绝/],['AUTH',/尚未登录/],['INCOMPLETE',/未完成/]]) {
  test('Antigravity rejects '+prompt+' instead of reporting a completed run',async t => {
    const f = await fixture(t);f.options.run.prompt = prompt;
    await assert.rejects(antigravityRuntime(f.options),error);
  });
}
test('Antigravity can be stopped while a prompt waits indefinitely',async t => {
  const f = await fixture(t);f.options.run.prompt = 'HANG';
  const pending = antigravityRuntime(f.options); const timer = setTimeout(() => f.signal.abort('operator'),150);
  await assert.rejects(pending,/中止|aborted/);clearTimeout(timer);
});
test('File permissions reject traversal, protected inputs, symlink escapes and read-only writes',async t => {
  const f = await fixture(t);
  await mkdir(join(f.cwd,'.office-inputs'));await symlink(f.root,join(f.cwd,'escape'));
  for (const path of ['../secret','escape/file','.office-inputs/file']) await assert.rejects(antigravityPath(f.cwd,path,true));
  const permission = {toolCall:{name:'write_file',rawInput:{Path:join(f.cwd,'new.txt')}},cwd:f.cwd,writable:false,allowedMcp:new Set()};
  assert.equal(await antigravityPermission(permission),false);
  assert.equal(await antigravityPermission({...permission,writable:true}),true);
  assert.equal(await antigravityPermission({...permission,writable:true,toolCall:{name:'unknown',title:'safe'}}),false);
  for (const name of ['write_file','edit_file','replace_file_content','multi_replace_file_content']) {
    const scoped = {...permission,toolCall:{name,locations:[{path:join(f.cwd,'draft.md')} ]}};
    assert.equal(await antigravityPermission({...scoped,writable:true}),true);
    assert.equal(await antigravityPermission(scoped),false);
    for (const path of ['../secret','.office-inputs/file','escape/file']) {
      assert.equal(await antigravityPermission({...scoped,writable:true,toolCall:{name,locations:[{path}]}}),false);
    }
  }

  // Per-session Antigravity truncated tool outputs under brain/<sessionId>/.system_generated/ are read-only allowed
  const geminiDir = join(f.root,'symbio-agy-session');
  const brainDir = join(geminiDir,'antigravity-cli','brain');
  const stepDir = join(brainDir,'session-1','.system_generated','steps','4');
  await mkdir(stepDir,{recursive:true});
  const outputFile = join(stepDir,'output.txt');
  const settingsFile = join(geminiDir,'antigravity-cli','settings.json');
  const otherBrainFile = join(brainDir,'session-1','notes.md');
  await writeFile(outputFile,'truncated output');
  await writeFile(settingsFile,'{}');
  await writeFile(otherBrainFile,'private');
  await symlink(f.root,join(stepDir,'escape-link'));
  const readOnlyRoots = [brainDir];
  const relOutput = relative(f.cwd,outputFile);
  assert.equal(await antigravityPermission({toolCall:{name:'read_file',locations:[{path:relOutput}]},cwd:f.cwd,writable:true,allowedMcp:new Set(),readOnlyRoots}),true);
  assert.equal(await antigravityPermission({toolCall:{name:'write_file',locations:[{path:outputFile}]},cwd:f.cwd,writable:true,allowedMcp:new Set(),readOnlyRoots}),false);
  assert.equal(await antigravityPermission({toolCall:{name:'read_file',locations:[{path:settingsFile}]},cwd:f.cwd,writable:true,allowedMcp:new Set(),readOnlyRoots}),false);
  assert.equal(await antigravityPermission({toolCall:{name:'read_file',locations:[{path:otherBrainFile}]},cwd:f.cwd,writable:true,allowedMcp:new Set(),readOnlyRoots}),false);
  assert.equal(await antigravityPermission({toolCall:{name:'read_file',locations:[{path:join(stepDir,'escape-link','work')}]},cwd:f.cwd,writable:true,allowedMcp:new Set(),readOnlyRoots}),false);
});
test('The MCP bridge rejects anonymous calls and tools outside the run allowlist',async t => {
  let calls=0;const bridge=await createRuntimeMcpBridge({definitions:[{name:'allowed'}],call:()=>{calls++;}},new AbortController().signal);
  t.after(()=>bridge.close());
  const request={method:'POST',body:JSON.stringify({id:1,method:'tools/call',params:{name:'forbidden'}})};
  assert.equal((await fetch(bridge.descriptor.url,request)).status,401);
  const response=await fetch(bridge.descriptor.url,{...request,headers:{Authorization:bridge.descriptor.headers[0].value}});
  assert.ok((await response.json()).error);assert.equal(calls,0);
});
test('Antigravity discovery requires a local execution CLI, not merely an installed editor',()=>{
  const source={provider:'antigravity',machineId:'local',kind:'installation'};
  assert.deepEqual(candidateRuntimes(source),['observed']);
  assert.equal(candidateExecutionStatus(source).ready,false);
  assert.deepEqual(candidateRuntimes({...source,executionCli:true}),['observed','antigravity']);
  assert.deepEqual(candidateRuntimes({...source,executionCli:true,machineId:'remote'}),['observed']);
  assert.equal(antigravityUsage({used:90000}),null);
  assert.equal(antigravityUsage({totalTokens:-1}),null);
});

test('External MCP exposes only selected tools through the run gateway',async t=>{
  const controller=new AbortController();let executed=[];
  const remote=await createRuntimeMcpBridge({definitions:['allowed','forbidden'].map(name=>({name,inputSchema:{type:'object'}})),call:async request=>{
    executed.push(request.tool);return {success:true,contentItems:[{text:'selected tool result'}]};
  }},controller.signal);
  t.after(()=>remote.close());
  process.env.OFFICE_MCP_AGY_TEST=remote.descriptor.headers[0].value.slice(7);
  t.after(()=>delete process.env.OFFICE_MCP_AGY_TEST);
  const gateway=await connectRuntimeMcpTools([{id:'test',transport:'http',url:remote.descriptor.url,tokenEnv:'OFFICE_MCP_AGY_TEST',tools:['allowed']}],
    {definitions:[],call:async()=>({success:false,contentItems:[]})},{signal:controller.signal,cwd:process.cwd()});
  t.after(()=>gateway.close());
  assert.deepEqual(gateway.definitions.map(tool=>tool.name),['external_test_allowed']);
  assert.equal((await gateway.call({tool:'external_test_forbidden',arguments:{}})).success,false);
  assert.equal((await gateway.call({tool:'external_test_allowed',arguments:{}})).success,true);
  assert.deepEqual(executed,['allowed']);
});
