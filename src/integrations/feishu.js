import {createHash,randomUUID} from 'node:crypto';
import {fail,string,ids} from '../input.js';
import {createFeishuVault} from './feishu-vault.js';
import {createFeishuClient} from './feishu-client.js';

const now=()=>new Date().toISOString();
const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,32);
const validId=value=>typeof value==='string'&&/^[\w-]{1,160}$/.test(value);
const statuses={todo:'待办',in_progress:'进行中',review:'待验收',done:'已完成',blocked:'已阻塞',cancelled:'已取消',backlog:'待规划'};
export const feishuHelp='发送文字或「新建 需求内容」创建任务。\n状态 AG-12：查询任务\n执行 AG-12：启动任务\n评论 AG-12 内容：补充需求并让 Agent 回复\n帮助：查看本说明\n普通文字默认仅创建任务；是否自动执行由管理员配置。引用已关联消息回复，会进入同一任务的评论。';
const safeError=error=>error.safe||error.status?error.message:'处理失败，请在工作台查看配置和任务记录';

export function createFeishuIntegration({store,office,settings,directory,clientFactory=createFeishuClient}){
  const {get,list,put,remove,tx,event}=store;
  const vault=createFeishuVault(directory),connections=new Map(),rates=new Map();
  let closed=false,timer,busy,startPending=new Set();
  const bots=()=>list('feishu-bot');
  const taskKey=task=>settings.read('workspace').taskPrefix+'-'+task.number;
  const admin=id=>{const user=get('user',id);return user?.status==='active'&&user.role==='admin'&&user.email?user:null;};
  const assertAdmin=actor=>{if(!admin(actor?.id))fail('需要有效的管理员账号',403);};
  const requireBot=id=>{const bot=get('feishu-bot',id);if(!bot)fail('飞书机器人不存在',404);return bot;};
  const permitted=(bot,row)=>bot?.enabled&&bot.agentId===row.agentId&&bot.appId===row.appId&&bot.ownerId===row.ownerId&&admin(bot.ownerId)&&
    bot.allowedOpenIds.includes(row.senderId)&&(row.chatType==='p2p'||bot.allowedChatIds.includes(row.chatId));
  function resolvePushTarget(bot){
    if(!bot)return null;
    if(bot.pushTargetId){
      const isUser=bot.pushTargetId.startsWith('ou_');
      return {receiveIdType:isUser?'open_id':'chat_id',receiveId:bot.pushTargetId,chatId:bot.pushTargetId,chatType:isUser?'p2p':'group'};
    }
    if(bot.allowedChatIds?.length){
      return {receiveIdType:'chat_id',receiveId:bot.allowedChatIds[0],chatId:bot.allowedChatIds[0],chatType:'group'};
    }
    if(bot.allowedOpenIds?.length){
      return {receiveIdType:'open_id',receiveId:bot.allowedOpenIds[0],chatId:bot.allowedOpenIds[0],chatType:'p2p'};
    }
    return null;
  }
  const canPush=(bot,row)=>{
    if(!bot?.enabled||bot.agentId!==row.agentId||bot.appId!==row.appId||bot.ownerId!==row.ownerId||!admin(bot.ownerId))return false;
    if(row.pushKind==='conversation'&&!bot.pushConversations)return false;
    if(row.pushKind==='task'&&!bot.pushTasks)return false;
    const target=resolvePushTarget(bot);
    return Boolean(target&&target.receiveId===row.receiveId&&target.receiveIdType===row.receiveIdType);
  };
  const publicBot=({secret,...bot})=>{
    const resolvedPush=resolvePushTarget(bot);
    return {pushConversations:false,pushTasks:false,pushTargetId:'',...bot,
      resolvedPushTarget:resolvedPush?.receiveId||'',resolvedPushType:resolvedPush?.receiveIdType||'',
      hasSecret:Boolean(secret),connection:!bot.enabled?'disabled':
        connections.get(bot.id)?.client?.status()||connections.get(bot.id)?.state||'idle',
      connectionError:connections.get(bot.id)?.error||'',
      pendingMessages:list('feishu-outbox').filter(row=>row.botId===bot.id&&row.status==='pending').length,
      failedMessages:list('feishu-outbox').filter(row=>row.botId===bot.id&&row.status==='failed').length};
  };
  function read(){return {bots:bots().map(publicBot),recent:list('feishu-inbox').slice(-30).reverse().map(({text,...row})=>row)};}
  function stateChanged(botId,state,error=''){
    if(closed||!connections.has(botId))return;
    Object.assign(connections.get(botId),{state,error});
    tx(()=>event('feishu.connection',{botId,state}));
  }
  function disconnect(id){const connection=connections.get(id);connections.delete(id);connection?.client?.close();}
  function connect(bot){
    disconnect(bot.id);
    if(!bot.enabled||closed)return;
    const connection={state:'connecting',version:bot.version};connections.set(bot.id,connection);
    const job=(async()=>{
      try {
        const client=clientFactory({appId:bot.appId,appSecret:vault.open(bot.secret,bot.id),
          onMessage:data=>{if(connections.get(bot.id)===connection)return receive(bot.id,data);},onState:(state,error)=>{if(connections.get(bot.id)===connection)stateChanged(bot.id,state,error);}});
        connection.client=client;
        const info=await client.verify();
        if(closed||connections.get(bot.id)!==connection){client.close();return;}
        tx(()=>{const current=requireBot(bot.id);put('feishu-bot',{...current,...info,verifiedAt:now()});event('feishu.verified',{botId:bot.id,name:bot.name});});
        await client.start();
      }catch(error){if(connections.get(bot.id)===connection){connection.client?.close();connection.client=null;stateChanged(bot.id,'failed',safeError(error));}}
    })();
    startPending.add(job);job.finally(()=>startPending.delete(job));
  }
  function save(input,actor){
    assertAdmin(actor);
    const before=input.id?requireBot(input.id):null;
    if(before&&input.version!==before.version)fail('机器人配置已更新，请刷新后重试',409);
    const id=before?.id||randomUUID(),appId=string(input.appId,'App ID',80);
    if(!/^cli_[0-9a-fA-F]{16}$/.test(appId))fail('请输入飞书自建应用的 App ID（cli_ 开头）');
    const agent=get('agent',input.agentId);if(!agent)fail('请选择绑定的 Agent');
    if(bots().some(bot=>bot.id!==id&&(bot.appId===appId||bot.agentId===agent.id)))fail('每个应用和 Agent 只能绑定一个飞书身份',409);
    const projectId=input.projectId||null;if(projectId&&!get('project',projectId))fail('项目不存在');
    const allowedOpenIds=ids(input.allowedOpenIds??[],'允许的飞书用户',50),allowedChatIds=ids(input.allowedChatIds??[],'允许的飞书群',50);
    if(allowedOpenIds.some(id=>!/^ou_[\w-]{1,120}$/.test(id))||allowedChatIds.some(id=>!/^oc_[\w-]{1,120}$/.test(id)))fail('用户 ID 应以 ou_ 开头，群 ID 应以 oc_ 开头');
    if(typeof input.enabled!=='boolean'||typeof input.autoRun!=='boolean')fail('启用和自动执行选项无效');
    const pushConversations=input.pushConversations===undefined?Boolean(before?.pushConversations):input.pushConversations;
    const pushTasks=input.pushTasks===undefined?Boolean(before?.pushTasks):input.pushTasks;
    if(typeof pushConversations!=='boolean'||typeof pushTasks!=='boolean')fail('主动推送开关选项无效');
    const pushTargetId=string(input.pushTargetId??before?.pushTargetId??'','主动推送目标',160,true);
    if(pushTargetId&&!/^(?:oc|ou)_[\w-]{1,120}$/.test(pushTargetId))fail('主动推送目标应为群 ID（oc_ 开头）或用户 Open ID（ou_ 开头）');
    if((pushConversations||pushTasks)&&!pushTargetId&&!allowedChatIds.length&&!allowedOpenIds.length){
      fail('开启主动推送前，请先填写推送目标或配置允许的群 ID / 用户 Open ID');
    }
    const appSecret=string(input.appSecret,'App Secret',512,true);
    if(!appSecret&&!before?.secret)fail('请填写 App Secret');
    if(before&&appId!==before.appId&&!appSecret)fail('更换应用时必须重新填写 App Secret');
    const bot={id,name:string(input.name,'身份名称',120),appId,agentId:agent.id,projectId,allowedOpenIds,allowedChatIds,
      ownerId:before?.ownerId||actor.id,enabled:input.enabled,autoRun:input.autoRun,
      pushConversations,pushTasks,pushTargetId,
      secret:appSecret?vault.seal(appSecret,id):before.secret,version:(before?.version||0)+1,
      createdAt:before?.createdAt||now(),updatedAt:now(),
      ...(appId===before?.appId?{botOpenId:before.botOpenId,botName:before.botName,verifiedAt:before.verifiedAt}: {})};
    tx(()=>{put('feishu-bot',bot);event('feishu.saved',{botId:id,name:bot.name,operator:actor.username,agentId:agent.id});});
    connect(bot);wake();return publicBot(bot);
  }
  function togglePush(input,actor){
    assertAdmin(actor);
    const bot=requireBot(input.id);
    const pushConversations=input.pushConversations===undefined?Boolean(bot.pushConversations):input.pushConversations;
    const pushTasks=input.pushTasks===undefined?Boolean(bot.pushTasks):input.pushTasks;
    if(typeof pushConversations!=='boolean'||typeof pushTasks!=='boolean')fail('主动推送开关选项无效');
    if((pushConversations||pushTasks)&&!resolvePushTarget(bot)){
      fail('开启主动推送前，请先在「编辑绑定」中填写推送目标或允许的群 ID / 用户 Open ID');
    }
    const updated={...bot,pushConversations,pushTasks,version:(bot.version||0)+1,updatedAt:now()};
    tx(()=>{
      put('feishu-bot',updated);
      event('feishu.push_toggled',{botId:bot.id,name:bot.name,operator:actor.username,pushConversations,pushTasks});
    });
    wake();
    return publicBot(updated);
  }
  function removeBot(input,actor){
    assertAdmin(actor);const bot=requireBot(input.id);
    if(input.version!==bot.version)fail('配置已更新，请刷新后重试',409);
    disconnect(bot.id);
    tx(()=>{remove('feishu-bot',bot.id);for(const row of list('feishu-outbox'))if(row.botId===bot.id&&row.status==='pending')put('feishu-outbox',{...row,status:'cancelled',text:''});
      event('feishu.deleted',{botId:bot.id,name:bot.name,operator:actor.username});});
    return {id:bot.id};
  }
  function reconnect(input,actor){assertAdmin(actor);const bot=requireBot(input.id);if(!bot.enabled)fail('请先启用机器人');connect(bot);return {id:bot.id};}
  function retry(input,actor){assertAdmin(actor);const bot=requireBot(input.id);tx(()=>{for(const row of list('feishu-outbox'))if(row.botId===bot.id&&row.status==='failed')put('feishu-outbox',{...row,status:'pending',attempts:0,nextAttemptAt:0});});wake();return {id:bot.id};}
  function outbox(source,text,suffix){
    const id=hash(source.botId+':'+source.messageId+':'+suffix);
    if(get('feishu-outbox',id))return;
    put('feishu-outbox',{id,mode:'reply',botId:source.botId,appId:source.appId,agentId:source.agentId,ownerId:source.ownerId,
      senderId:source.senderId,chatId:source.chatId,chatType:source.chatType,messageId:source.messageId,taskId:source.taskId,
      text:text.slice(0,6000),status:'pending',attempts:0,nextAttemptAt:0,createdAt:now()});
  }
  function pushOutbox(bot,target,{pushKind,title='',text,taskId=null,conversationId=null,suffix}){
    const id=hash('push:'+bot.id+':'+target.receiveId+':'+suffix);
    if(get('feishu-outbox',id))return;
    put('feishu-outbox',{id,mode:'send',pushKind,botId:bot.id,appId:bot.appId,agentId:bot.agentId,ownerId:bot.ownerId,
      receiveIdType:target.receiveIdType,receiveId:target.receiveId,chatId:target.chatId,chatType:target.chatType,
      taskId,conversationId,title:title.slice(0,200),text:text.slice(0,6000),status:'pending',attempts:0,nextAttemptAt:0,createdAt:now()});
  }
  function receive(botId,data){
    const bot=get('feishu-bot',botId),message=data?.message,sender=data?.sender;
    if(closed||!bot?.enabled||sender?.sender_type!=='user'||!validId(message?.message_id)||!validId(message?.chat_id)||!validId(sender?.sender_id?.open_id))return;
    if(!['p2p','group'].includes(message.chat_type))return;
    if(message.chat_type==='group'&&!(message.mentions||[]).some(item=>item.id?.open_id===bot.botOpenId))return;
    const id=hash(bot.appId+':'+message.message_id);if(get('feishu-inbox',id))return;
    const source={id,botId,appId:bot.appId,agentId:bot.agentId,ownerId:bot.ownerId,messageId:message.message_id,
      rootId:validId(message.root_id)?message.root_id:null,parentId:validId(message.parent_id)?message.parent_id:null,
      senderId:sender.sender_id.open_id,chatId:message.chat_id,chatType:message.chat_type,createdAt:now()};
    let text='',error='';
    if(!permitted(bot,source))error='发送者或群聊尚未授权，未执行任务';
    else if(message.message_type!=='text')error='目前仅支持文字消息，请发送文字需求或“帮助”';
    else {
      try {text=JSON.parse(message.content).text;if(typeof text!=='string'||text.length>8000)throw Error();}
      catch{text='';error='文字内容无效或超过 8000 字';}
      for(const item of message.mentions||[])if(typeof item.key==='string')text=text.replaceAll(item.key,'');
      text=text.trim();if(!text&&!error)error='请发送文字需求或“帮助”';
    }
    const rate=rates.get(botId)||{since:Date.now(),count:0};if(Date.now()-rate.since>60000){rate.since=Date.now();rate.count=0;}rate.count++;rates.set(botId,rate);
    if(rate.count>60)return;
    tx(()=>{put('feishu-inbox',{...source,text:error?'':text,status:error?'rejected':'queued',error});
      event('feishu.received',{botId,status:error?'rejected':'queued'});
      if(error&&permitted(bot,source))outbox(source,error,'rejected');});
    wake();
  }
  function lookup(bot,ref){
    const task=list('task').find(task=>task.id===ref||taskKey(task).toUpperCase()===ref.toUpperCase());
    if(!task||task.assigneeId!==bot.agentId||(bot.projectId&&task.projectId!==bot.projectId))fail('任务不存在或不属于此机器人绑定的 Agent / 项目',404);
    return task;
  }
  function link(source,task,commentId){
    const {text,...metadata}=source;
    tx(()=>put('feishu-task',{...metadata,taskId:task.id,commentId}));
  }
  function processMessage(row){
    const bot=get('feishu-bot',row.botId);
    if(!permitted(bot,row)){tx(()=>put('feishu-inbox',{...row,status:'rejected',text:'',error:'授权或绑定已变化，未处理消息'}));return;}
    tx(()=>put('feishu-inbox',{...row,status:'processing'}));
    let task,reply;
    try{
      const text=row.text;
      if(/^(?:帮助|help|\/help)$/i.test(text))reply=feishuHelp;
      else {
        const command=text.match(/^(?:\/)?(状态|执行|评论|status|run|comment)\s+(\S+)(?:\s+([\s\S]*))?$/i);
        const references=[row.parentId,row.rootId].filter(Boolean);
        for(const message of list('feishu-outbox'))if(message.botId===row.botId&&message.chatId===row.chatId&&references.includes(message.sentId))references.push(message.messageId);
        const prior=list('feishu-task').find(item=>item.botId===row.botId&&item.chatId===row.chatId&&references.includes(item.messageId));
        if(command){
          task=lookup(bot,command[2]);const action=command[1].toLowerCase();
          if(['状态','status'].includes(action)){link(row,task);reply=`${taskKey(task)} · ${task.title}\n状态：${statuses[task.status]||task.status}`;}
          else if(['执行','run'].includes(action)){
            office.enqueueTask(task.id);link(row,task);reply=`${taskKey(task)} 已进入执行队列。执行结束后会在这里汇报。`;
          }else{
            if(!command[3]?.trim())fail('用法：评论 AG-12 需要补充的内容');
            const comment=office.commentTask(task.id,{text:command[3],mentions:['agent:'+bot.agentId],parseMentions:false,emailMentions:false},null,admin(bot.ownerId));
            link(row,task,comment.id);reply=`已将补充内容同步到 ${taskKey(task)}，等待 Agent 回复。`;
          }
        }else if(prior){
          task=lookup(bot,prior.taskId);
          const comment=office.commentTask(task.id,{text,mentions:['agent:'+bot.agentId],parseMentions:false,emailMentions:false},null,admin(bot.ownerId));
          link(row,task,comment.id);reply=`已同步到 ${taskKey(task)} 的评论，等待 Agent 回复。`;
        }else if((text.startsWith('/')&&!/^\/task\s+/i.test(text))||/^(?:状态|执行|评论|status|run|comment)(?:\s|$)/i.test(text))reply=feishuHelp;
        else {
          const requirement=text.replace(/^(?:新建|创建任务|\/task)\s+/i,'').trim();
          task=office.saveTask({title:requirement.split('\n')[0].slice(0,200),description:requirement,assigneeId:bot.agentId,projectId:bot.projectId});
          link(row,task);
          reply=`已创建 ${taskKey(task)} · ${task.title}\n负责人：${get('agent',bot.agentId)?.name}\n`;
          if(bot.autoRun){try{office.enqueueTask(task.id);reply+='已进入执行队列，结束后汇报。';}catch(error){reply+='任务已保留，未能启动：'+safeError(error);}}
          else reply+=`当前为待办。发送“执行 ${taskKey(task)}”启动，或在工作台确认后执行。`;
        }
      }
      tx(()=>{put('feishu-inbox',{...row,status:'processed',text:'',taskId:task?.id,processedAt:now()});outbox({...row,taskId:task?.id},reply,'reply');
        event('feishu.command',{botId:bot.id,name:bot.name,senderId:row.senderId,operator:admin(bot.ownerId)?.username,taskId:task?.id}, {taskId:task?.id,agentId:bot.agentId});});
    }catch(error){tx(()=>{const reason=safeError(error);put('feishu-inbox',{...row,status:'failed',text:'',taskId:task?.id,error:reason});outbox(row,reason,'failure');});}
  }
  function collectEvents(){
    let cursor=get('feishu-cursor','main')?.seq??store.cursor();
    for(let batch=0;batch<20;batch++){
      const events=store.since(cursor);if(!events.length)break;
      tx(()=>{
        for(const item of events){
          cursor=item.seq;
          if(item.type==='conversation.message'&&item.conversation_id){
            const conversation=get('conversation',item.conversation_id);
            const speakerId=item.payload?.agentId;
            if(!conversation||!speakerId)continue;
            const bot=bots().find(row=>row.agentId===speakerId);
            if(!bot?.enabled||!bot.pushConversations||!admin(bot.ownerId))continue;
            const target=resolvePushTarget(bot);
            if(!target)continue;
            const entry=conversation.messages?.find(msg=>msg.runId===item.payload.runId);
            const run=item.payload.runId&&get('run',item.payload.runId);
            const speech=(entry?.text||run?.output||'').trim();
            if(!speech)continue;
            const linkedTask=conversation.taskId&&get('task',conversation.taskId);
            const modeLabel=conversation.mode==='meeting_room'?'会议室讨论':'双人交流';
            const title=`[${modeLabel}] ${conversation.topic}${linkedTask?' · '+taskKey(linkedTask):''}`;
            pushOutbox(bot,target,{pushKind:'conversation',title,text:speech.slice(0,4500),
              taskId:conversation.taskId||null,conversationId:conversation.id,suffix:'conv:'+item.seq});
            continue;
          }
          if(!item.task_id||!['run.completed','run.failed','run.interrupted','run.cancelled','task.status','task.comment'].includes(item.type))continue;
          const task=get('task',item.task_id);if(!task)continue;
          const run=item.run_id&&get('run',item.run_id);
          const comment=item.type==='task.comment'&&get('comment',item.payload.id);
          if(comment&&(run?.kind==='comment'||list('feishu-task').some(source=>source.commentId===comment.id)))continue;
          if(run&&run.kind==='conversation')continue;
          if(item.type==='task.status'&&!['done','cancelled'].includes(item.payload.status))continue;
          const commentBody=comment?[comment.text?.slice(0,4500),comment.images?.length?`[附 ${comment.images.length} 张图片]`:''].filter(Boolean).join('\n'):'';
          const text=comment?`${taskKey(task)} · ${task.title}\n${comment.author} 评论：\n${commentBody}`:run?`${taskKey(task)} · ${task.title}\n${run.status==='completed'?(run.kind==='comment'?'Agent 回复':'执行完成，待验收'):'执行'+({failed:'失败',interrupted:'中断',cancelled:'取消'}[run.status]||run.status)}\n${(run.status==='completed'?run.output:run.error||'请在工作台查看执行记录').slice(0,4500)}`
            :`${taskKey(task)} · ${task.title}\n状态：${statuses[task.status]||task.status}`;
          const channels=new Map();
          for(const source of list('feishu-task').filter(source=>source.taskId===task.id)){
            const bot=get('feishu-bot',source.botId);
            if(permitted(bot,source)&&task.assigneeId===bot.agentId&&(!bot.projectId||task.projectId===bot.projectId))channels.set(source.botId+':'+source.chatId,source);
          }
          for(const source of channels.values()){
            outbox(source,text,'event:'+item.seq);
          }
          if(task.assigneeId){
            const assignedBot=bots().find(row=>row.agentId===task.assigneeId);
            if(assignedBot?.enabled&&assignedBot.pushTasks&&admin(assignedBot.ownerId)&&(!assignedBot.projectId||task.projectId===assignedBot.projectId)){
              const target=resolvePushTarget(assignedBot);
              if(target&&!channels.has(assignedBot.id+':'+target.chatId)){
                pushOutbox(assignedBot,target,{pushKind:'task',text,taskId:task.id,suffix:'task:'+item.seq});
              }
            }
          }
        }
        put('feishu-cursor',{id:'main',seq:cursor});
      });
      if(events.length<200)break;
    }
  }
  async function deliver(){
    const due=list('feishu-outbox').filter(row=>row.status==='pending'&&row.nextAttemptAt<=Date.now()).slice(0,10);
    for(const row of due){
      if(closed)return;
      const bot=get('feishu-bot',row.botId);
      const task=row.taskId&&get('task',row.taskId);
      const isPush=row.mode==='send';
      const allowed=isPush
        ? canPush(bot,row)&&(row.pushKind!=='task'||(task&&task.assigneeId===bot.agentId&&(!bot.projectId||task.projectId===bot.projectId)))
        : permitted(bot,row)&&(!row.taskId||(task&&task.assigneeId===bot.agentId&&(!bot.projectId||task.projectId===bot.projectId)));
      if(!allowed){tx(()=>put('feishu-outbox',{...row,status:'cancelled',text:''}));continue;}
      const client=connections.get(row.botId)?.client;if(!client)continue;
      try{
        const sentId=isPush?await client.send(row):await client.reply(row);
        if(closed)return;
        tx(()=>{put('feishu-outbox',{...row,status:'sent',text:'',sentId,sentAt:now()});event('feishu.sent',{botId:row.botId,mode:isPush?'send':'reply'});});
      }catch(error){
        if(closed)return;
        const attempts=row.attempts+1;
        tx(()=>{put('feishu-outbox',{...row,attempts,status:attempts>=6?'failed':'pending',error:safeError(error),nextAttemptAt:Date.now()+Math.min(60000,1000*2**attempts)});
          event('feishu.delivery_failed',{botId:row.botId,attempts});});
      }
      // Remain below the shared per-chat bot rate limit.
      await new Promise(resolve=>setTimeout(resolve,250));
    }
  }
  async function tick(){
    if(closed)return;
    for(const row of list('feishu-inbox').filter(row=>row.status==='queued').slice(0,20)){if(closed)break;processMessage(row);}
    collectEvents();await deliver();
  }
  function wake(){if(closed||busy)return;busy=Promise.resolve().then(tick).catch(()=>{console.error('[feishu] 消息处理异常，请检查数据存储；后续轮询将重试。');}).finally(()=>{busy=null;});}
  function start(){
    if(timer||closed)return;
    tx(()=>{if(!get('feishu-cursor','main'))put('feishu-cursor',{id:'main',seq:store.cursor()});
      for(const row of list('feishu-inbox'))if(row.status==='processing'){
        put('feishu-inbox',{...row,status:'failed',text:'',error:'服务在处理消息时中断，请先检查工作台任务，避免重复创建'});
        outbox(row,'上次消息处理被服务重启中断，请先检查工作台中的任务，再决定是否重新发送。','interrupted');
      }});
    bots().forEach(connect);timer=setInterval(wake,1500);wake();
  }
  async function close(){closed=true;clearInterval(timer);for(const id of connections.keys())disconnect(id);await Promise.allSettled([...startPending,busy].filter(Boolean));}
  return {read,save,remove:removeBot,reconnect,retry,togglePush,receive,start,close,flush:async()=>{wake();await busy;}};
}
