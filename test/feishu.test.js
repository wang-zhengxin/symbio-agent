import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.js';
import {createOffice} from '../src/office.js';
import {createSettings} from '../src/settings.js';
import {createFeishuIntegration} from '../src/integrations/feishu.js';
import {createFeishuClient} from '../src/integrations/feishu-client.js';

async function setup(t){
  const directory=await mkdtemp(join(tmpdir(),'feishu-test-')),store=openStore(':memory:');
  const settings=createSettings(store),office=createOffice(store,settings);
  const actor={id:'admin',username:'boss',name:'老板',role:'admin',status:'active',email:'boss@example.com'};
  store.tx(()=>store.put('user',actor));
  const first=office.saveManagedAgent({name:'研发负责人',role:'lead',runtime:'demo',personality:'负责',scope:'研发协调'});
  const second=office.saveManagedAgent({name:'开发工程师',role:'worker',runtime:'demo',personality:'严谨',scope:'开发'});
  const deliveries=[],clients=[];let failures=0;
  const clientFactory=options=>{
    const client={verify:async()=>({botOpenId:'ou_bot',botName:'测试机器人'}),start:async()=>{},status:()=>client.closed?'idle':'connected',
      reply:async row=>{if(failures-->0)throw Error('secret should never leak');deliveries.push({...row});return 'om_sent_'+deliveries.length;},
      send:async row=>{if(failures-->0)throw Error('secret should never leak');deliveries.push({...row});return 'om_push_'+deliveries.length;},
      close(){client.closed=true;},options};
    clients.push(client);return client;
  };
  const integration=createFeishuIntegration({store,office,settings,directory,clientFactory});integration.start();
  const integrations=[integration];
  t.after(async()=>{for(const current of integrations)await current.close();store.close();await rm(directory,{recursive:true,force:true});});
  const add=(agent=first,extra={})=>integration.save({name:agent.name,agentId:agent.id,appId:agent.id===first.id?'cli_aaaaaaaaaaaaaaaa':'cli_bbbbbbbbbbbbbbbb',
    appSecret:'test-application-secret',allowedOpenIds:['ou_boss'],allowedChatIds:['oc_group'],enabled:true,autoRun:false,...extra},actor);
  const message=(text,id='om_one',extra={})=>({sender:{sender_type:'user',sender_id:{open_id:'ou_boss'}},message:{message_id:id,chat_id:'oc_private',chat_type:'p2p',message_type:'text',content:JSON.stringify({text}),...extra}});
  const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));await integration.flush();};
  const restart=()=>{const current=createFeishuIntegration({store,office,settings,directory,clientFactory});integrations.push(current);current.start();return current;};
  return {store,office,actor,first,second,integration,deliveries,clients,add,message,flush,directory,restart,failNext:()=>{failures=1;}};
}

test('Feishu credentials are encrypted, bindings are unique and only workspace admins can configure them',async t=>{
  const f=await setup(t),bot=f.add();await f.flush();
  assert.equal(f.integration.read().bots[0].connection,'connected');
  assert.ok(!JSON.stringify(f.store.list('feishu-bot')).includes('test-application-secret'));
  assert.ok(!JSON.stringify(f.integration.read()).includes('test-application-secret'));
  assert.equal((await readFile(join(f.directory,'secrets/feishu.key'))).length,32);
  assert.throws(()=>f.add(),/只能绑定一个/);
  assert.throws(()=>f.integration.save({}, {id:'unknown'}),{status:403});
  const record=f.integration.read().bots[0];
  const changed=f.integration.save({...record,appSecret:'',name:'新名称'},f.actor);assert.equal(changed.version,2);
  assert.throws(()=>f.integration.save({...record,appSecret:''},f.actor),{status:409});
  assert.equal(changed.secret,undefined);assert.equal(bot.hasSecret,true);
});

test('One bot routes to one employee, repeated events create one task, and execution results return to the source chat',async t=>{
  const f=await setup(t),bot=f.add(),other=f.add(f.second);await f.flush();
  const input=f.message('调研 Agent 知识图谱');f.integration.receive(bot.id,input);f.integration.receive(bot.id,input);await f.flush();
  assert.equal(f.store.list('task').length,1);assert.equal(f.store.list('run').length,0);
  const task=f.store.list('task')[0];assert.equal(task.assigneeId,f.first.id);assert.equal(task.description,'调研 Agent 知识图谱');
  f.integration.receive(other.id,f.message('编写接口','om_other'));await f.flush();assert.equal(f.store.list('task')[1].assigneeId,f.second.id);
  f.integration.receive(bot.id,f.message('执行 AG-'+task.number,'om_run'));await f.flush();
  const run=f.store.list('run')[0];assert.equal(run.taskId,task.id);
  f.office.startRun(run.id);f.office.report(run.id,'message.final',{text:'调研结果已完成'});f.office.finish(run.id,'completed');await f.flush();
  assert.ok(f.deliveries.some(row=>row.botId===bot.id&&row.text.includes('调研结果已完成')));
  assert.ok(!f.deliveries.some(row=>row.botId===other.id&&row.text.includes('调研结果已完成')));
  assert.equal(f.store.get('task',task.id).status,'review');
  const sent=f.deliveries.length;await f.flush();assert.equal(f.deliveries.length,sent);
});

test('Unknown senders, unapproved groups, bot senders and other employees tasks cannot run commands',async t=>{
  const f=await setup(t),bot=f.add();await f.flush();
  const unknown=f.message('创建危险任务');unknown.sender.sender_id.open_id='ou_unknown';f.integration.receive(bot.id,unknown);
  const app=f.message('机器人回声','om_bot');app.sender.sender_type='app';f.integration.receive(bot.id,app);
  f.integration.receive(bot.id,f.message('未提及','om_without_at',{chat_type:'group',chat_id:'oc_group'}));
  f.integration.receive(bot.id,f.message('@_user_1 不允许群','om_bad_group',{chat_type:'group',chat_id:'oc_other',mentions:[{key:'@_user_1',id:{open_id:'ou_bot'}}]}));
  await f.flush();assert.equal(f.store.list('task').length,0);assert.equal(f.deliveries.length,0);
  assert.ok(f.integration.read().recent.some(row=>row.senderId==='ou_unknown'&&row.status==='rejected'));
  const task=f.office.saveTask({title:'其他员工任务',assigneeId:f.second.id});
  f.integration.receive(bot.id,f.message('执行 AG-'+task.number,'om_wrong_owner'));await f.flush();assert.equal(f.store.list('run').length,0);
  assert.match(f.deliveries.at(-1).text,/不属于/);
  f.integration.receive(bot.id,f.message('@_user_1 正确群需求','om_good_group',{chat_type:'group',chat_id:'oc_group',mentions:[{key:'@_user_1',id:{open_id:'ou_bot'}}]}));
  await f.flush();assert.equal(f.store.list('task').at(-1).description,'正确群需求');
});

test('Thread replies become comments, reply only through the bound employee, and preserve the forum history',async t=>{
  const f=await setup(t),bot=f.add();await f.flush();
  f.integration.receive(bot.id,f.message('/task 设计调研','om_create'));await f.flush();
  const task=f.store.list('task')[0];assert.equal(task.title,'设计调研');
  const replyId=f.store.list('feishu-outbox')[0].sentId;
  f.integration.receive(bot.id,f.message('补充：@开发工程师 请先考虑移动端','om_reply',{parent_id:replyId}));await f.flush();
  assert.equal(f.store.list('task').length,1);
  const comment=f.store.list('comment')[0];assert.equal(comment.taskId,task.id);assert.equal(comment.author,'老板');
  assert.deepEqual(comment.mentions.map(row=>row.key),['agent:'+f.first.id]);
  const run=f.store.list('run')[0];assert.equal(run.kind,'comment');
  f.office.startRun(run.id);f.office.report(run.id,'message.final',{text:'已补充移动端方案'});f.office.finish(run.id,'completed');await f.flush();
  assert.equal(f.store.list('comment').length,2);assert.equal(f.deliveries.filter(row=>row.text.includes('已补充移动端方案')).length,1);
  f.office.commentTask(task.id,{text:'工作台补充：优先登录页',mentions:[],emailMentions:false},null,f.actor);await f.flush();
  assert.ok(f.deliveries.some(row=>row.text.includes('工作台补充：优先登录页')));
});

test('Malformed text is rejected without breaking event handling, and persisted messages recover without replaying uncertain work',async t=>{
  const f=await setup(t),bot=f.add();await f.flush();
  f.integration.receive(bot.id,f.message(null,'om_malformed',{mentions:[{key:'@_user_1',id:{open_id:'ou_bot'}}]}));await f.flush();
  assert.equal(f.store.list('task').length,0);assert.match(f.integration.read().recent[0].error,/文字内容无效/);
  f.integration.receive(bot.id,f.message('已有需求','om_created'));await f.flush();await f.integration.close();
  const source=f.store.list('feishu-inbox').find(row=>row.messageId==='om_created');
  f.store.tx(()=>{
    f.store.put('feishu-inbox',{...source,id:'queued',messageId:'om_queued',status:'queued',text:'尚未处理的需求',taskId:null});
    f.store.put('feishu-inbox',{...source,id:'uncertain',messageId:'om_uncertain',status:'processing',text:'中断中的需求',taskId:null});
  });
  const resumed=f.restart();await new Promise(resolve=>setImmediate(resolve));await resumed.flush();
  assert.equal(f.store.list('task').length,2);assert.equal(f.store.get('feishu-inbox','uncertain').status,'failed');
  assert.ok(f.deliveries.some(row=>row.text.includes('服务重启中断')));
  resumed.receive(bot.id,f.message('已有需求','om_created'));await resumed.flush();assert.equal(f.store.list('task').length,2);
  assert.equal(resumed.read().bots[0].connection,'connected');
});

test('Retries use a stable id; revoked authorization prevents queued actions and stops delivery',async t=>{
  const f=await setup(t),bot=f.add();await f.flush();f.failNext();
  f.integration.receive(bot.id,f.message('帮助'));await f.flush();
  const pending=f.store.list('feishu-outbox')[0];assert.equal(pending.attempts,1);assert.doesNotMatch(pending.error,/secret/);
  f.store.tx(()=>f.store.put('feishu-outbox',{...pending,nextAttemptAt:0}));await f.flush();assert.equal(f.deliveries[0].id,pending.id);
  f.integration.receive(bot.id,f.message('不可执行','om_revoke'));
  f.store.tx(()=>f.store.put('user',{...f.actor,status:'disabled'}));await f.flush();
  assert.equal(f.store.list('task').length,0);assert.equal(f.integration.read().recent[0].status,'rejected');
});

test('An explicitly enabled auto-run starts a task, and removing its binding cancels future outbound delivery',async t=>{
  const f=await setup(t),bot=f.add(f.first,{autoRun:true});await f.flush();
  f.integration.receive(bot.id,f.message('自动执行测试'));await f.flush();assert.equal(f.store.list('run').length,1);
  f.integration.remove({id:bot.id,version:bot.version},f.actor);
  const sent=f.deliveries.length,run=f.store.list('run')[0];
  f.office.startRun(run.id);f.office.report(run.id,'message.final',{text:'不应再回传'});f.office.finish(run.id,'completed');await f.flush();
  assert.equal(f.deliveries.length,sent);assert.equal(f.store.list('task').length,1);
});

test('Official API transport authenticates server-side, escapes output as structured text and does not expose upstream secrets',async()=>{
  const requests=[];
  const client=createFeishuClient({appId:'cli_aaaaaaaaaaaaaaaa',appSecret:'private-secret',fetcher:async(url,options)=>{
    requests.push({url,options});
    return new Response(JSON.stringify(url.includes('tenant_access_token')?{code:0,tenant_access_token:'private-token',expire:7200}
      :url.endsWith('/info')?{code:0,bot:{open_id:'ou_bot',app_name:'Agent'}}:{code:0,data:{message_id:'om_sent'}}));
  }});
  assert.equal((await client.verify()).botOpenId,'ou_bot');
  await client.reply({id:'dedupe',messageId:'om_origin',chatType:'p2p',text:'<at user_id="all">hi</at>'});
  const payload=JSON.parse(requests.at(-1).options.body);assert.equal(payload.msg_type,'post');assert.equal(payload.uuid,'dedupe');
  assert.equal(JSON.parse(payload.content).zh_cn.content[0][0].tag,'text');
  assert.equal(requests.at(-1).options.headers.Authorization,'Bearer private-token');
  await client.send({id:'push-dedupe',receiveIdType:'chat_id',receiveId:'oc_group_1',title:'[会议室讨论] 方案评审',text:'同意方案 A'});
  assert.match(requests.at(-1).url,/\/open-apis\/im\/v1\/messages\?receive_id_type=chat_id$/);
  const pushBody=JSON.parse(requests.at(-1).options.body);assert.equal(pushBody.receive_id,'oc_group_1');assert.equal(pushBody.uuid,'push-dedupe');
  assert.equal(JSON.parse(pushBody.content).zh_cn.title,'[会议室讨论] 方案评审');
  client.close();
  const bad=createFeishuClient({appId:'cli_aaaaaaaaaaaaaaaa',appSecret:'private-secret',fetcher:async()=>new Response(JSON.stringify({code:10003,msg:'private-secret'}))});
  await assert.rejects(bad.verify(),error=>!error.message.includes('private-secret'));bad.close();
});

test('Proactive push switches deliver workspace conversation speeches and tasks to target chat without duplicating replies',async t=>{
  const f=await setup(t);
  // First bot has conversation push enabled targeting allowedChatIds[0] (oc_group); second bot has push OFF
  const leadBot=f.add(f.first,{pushConversations:true,pushTasks:true});
  const devBot=f.add(f.second,{pushConversations:false,pushTasks:false});
  await f.flush();

  // Start a workspace conversation between lead and dev
  const conv=f.office.startConversation({topic:'架构方案讨论',participantIds:[f.first.id,f.second.id],rounds:1});
  const run1=f.store.list('run').find(r=>r.conversationId===conv.id&&r.agentId===f.first.id);
  f.office.startRun(run1.id);f.office.report(run1.id,'message.final',{text:'建议先完成接口契约'});f.office.finish(run1.id,'completed');
  await f.flush();
  const run2=f.store.list('run').find(r=>r.conversationId===conv.id&&r.agentId===f.second.id);
  f.office.startRun(run2.id);f.office.report(run2.id,'message.final',{text:'开发侧收到'});f.office.finish(run2.id,'completed');
  await f.flush();

  // Only leadBot (pushConversations: true) proactively pushes to oc_group; devBot (false) stays silent
  const convPushes=f.deliveries.filter(d=>d.mode==='send'&&d.pushKind==='conversation');
  assert.equal(convPushes.length,1);
  assert.equal(convPushes[0].botId,leadBot.id);
  assert.equal(convPushes[0].receiveId,'oc_group');
  assert.equal(convPushes[0].receiveIdType,'chat_id');
  assert.match(convPushes[0].title,/架构方案讨论/);
  assert.match(convPushes[0].text,/建议先完成接口契约/);

  // Workspace-created task (not originating from Feishu) pushes proactively when pushTasks is true
  const wsTask=f.office.saveTask({title:'接口联调',assigneeId:f.first.id});
  const taskRun=f.office.enqueueTask(wsTask.id);
  f.office.startRun(taskRun.id);f.office.report(taskRun.id,'message.final',{text:'联调已完成'});f.office.finish(taskRun.id,'completed');
  await f.flush();
  const taskPushes=f.deliveries.filter(d=>d.mode==='send'&&d.pushKind==='task'&&d.taskId===wsTask.id);
  assert.equal(taskPushes.length,1);
  assert.match(taskPushes[0].text,/联调已完成/);

  // Feishu-originated task in the same group (oc_group) replies once without duplicate proactive push
  f.integration.receive(leadBot.id,f.message('@_user_1 群里新建需求','om_grp_req',{chat_type:'group',chat_id:'oc_group',mentions:[{key:'@_user_1',id:{open_id:'ou_bot'}}]}));
  await f.flush();
  const grpTask=f.store.list('task').find(row=>row.description==='群里新建需求');
  const grpRun=f.office.enqueueTask(grpTask.id);
  f.office.startRun(grpRun.id);f.office.report(grpRun.id,'message.final',{text:'群任务交付'});f.office.finish(grpRun.id,'completed');
  await f.flush();
  const grpResultDeliveries=f.deliveries.filter(d=>d.taskId===grpTask.id&&d.text.includes('群任务交付'));
  assert.equal(grpResultDeliveries.length,1);
  assert.equal(grpResultDeliveries[0].mode,'reply');

  // Toggling push OFF via togglePush stops subsequent conversation pushes cleanly
  const toggled=f.integration.togglePush({id:leadBot.id,pushConversations:false},f.actor);
  assert.equal(toggled.pushConversations,false);
  const devEnabled=f.integration.togglePush({id:devBot.id,pushConversations:true},f.actor);
  assert.equal(devEnabled.pushConversations,true);
  const conv2=f.office.startConversation({topic:'二次评审',participantIds:[f.first.id,f.second.id],rounds:1});
  const r2a=f.store.list('run').find(r=>r.conversationId===conv2.id&&r.agentId===f.first.id);
  f.office.startRun(r2a.id);f.office.report(r2a.id,'message.final',{text:'不该推送'});f.office.finish(r2a.id,'completed');
  await f.flush();
  const r2b=f.store.list('run').find(r=>r.conversationId===conv2.id&&r.agentId===f.second.id);
  f.office.startRun(r2b.id);f.office.report(r2b.id,'message.final',{text:'开发主动推送测试'});f.office.finish(r2b.id,'completed');
  await f.flush();
  assert.ok(!f.deliveries.some(d=>d.text.includes('不该推送')));
  assert.ok(f.deliveries.some(d=>d.botId===devBot.id&&d.mode==='send'&&d.text.includes('开发主动推送测试')));
});
