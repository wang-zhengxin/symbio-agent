import * as Lark from '@larksuiteoapi/node-sdk';

const origin='https://open.feishu.cn';
const quiet={error(){},warn(){},info(){},debug(){},trace(){}};
const failure=(message,code)=>Object.assign(new Error(message),{safe:true,code});

export function createFeishuClient({appId,appSecret,onMessage,onState=()=>{},fetcher=fetch}) {
  let token,expires=0,ws,closed=false;
  async function request(path,body,auth=false) {
    let response;
    try {
      response=await fetcher(origin+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json; charset=utf-8',...(auth?{Authorization:'Bearer '+await accessToken()}: {})},
        body:body?JSON.stringify(body):undefined});
    }catch(error){if(error.safe)throw error;throw failure('无法连接飞书，请检查服务端网络');}
    let data;
    try {
      const chunks=[];let length=0;
      for await(const chunk of response.body){length+=chunk.length;if(length>262144)throw Error();chunks.push(chunk);}
      data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }catch{throw failure('飞书响应无法读取');}
    if(!response.ok||data.code!==0){
      if(response.status===401||[99991663,99991664,99991668].includes(data.code)){token=null;expires=0;}
      throw failure(`飞书请求失败（${Number.isInteger(data.code)?data.code:response.status}），请检查应用凭据、权限和发布状态`,data.code);
    }
    return data;
  }
  async function accessToken(){
    if(token&&Date.now()<expires)return token;
    const result=await request('/open-apis/auth/v3/tenant_access_token/internal',{app_id:appId,app_secret:appSecret});
    if(typeof result.tenant_access_token!=='string')throw failure('飞书没有返回应用凭据');
    token=result.tenant_access_token;expires=Date.now()+Math.max(10,Number(result.expire||7200)-120)*1000;return token;
  }
  return {
    async verify(){
      const result=await request('/open-apis/bot/v3/info',undefined,true);
      const bot=result.bot||result.data?.bot;
      if(!/^ou_[\w-]+$/.test(bot?.open_id||''))throw failure('未找到应用机器人，请先在飞书开启机器人能力并发布应用');
      return {botOpenId:bot.open_id,botName:String(bot.app_name||'').slice(0,120)};
    },
    async start(){
      if(closed)return;
      ws=new Lark.WSClient({appId,appSecret,domain:Lark.Domain.Feishu,logger:quiet,autoReconnect:true,handshakeTimeoutMs:15000,
        onReady:()=>onState('connected'),onReconnected:()=>onState('connected'),onReconnecting:()=>onState('reconnecting'),
        onError:()=>onState('failed','飞书长连接失败，请检查应用事件订阅与网络')});
      await ws.start({eventDispatcher:new Lark.EventDispatcher({}).register({'im.message.receive_v1':onMessage})});
    },
    status(){return ws?.getConnectionStatus().state||'connecting';},
    async reply(row){
      // Structured text prevents generated output from creating @all or links.
      const result=await request('/open-apis/im/v1/messages/'+encodeURIComponent(row.messageId)+'/reply',{
        msg_type:'post',content:JSON.stringify({zh_cn:{title:'',content:[[{tag:'text',text:row.text}]]}}),
        uuid:row.id,reply_in_thread:row.chatType==='group',
      },true);
      return result.data?.message_id;
    },
    async send(row){
      const receiveIdType=row.receiveIdType==='open_id'?'open_id':'chat_id';
      const receiveId=row.receiveId||row.chatId;
      const result=await request('/open-apis/im/v1/messages?receive_id_type='+encodeURIComponent(receiveIdType),{
        receive_id:receiveId,
        msg_type:'post',content:JSON.stringify({zh_cn:{title:row.title||'',content:[[{tag:'text',text:row.text}]]}}),
        uuid:row.id,
      },true);
      return result.data?.message_id;
    },
    close(){closed=true;ws?.close({force:true});token=null;expires=0;},
  };
}
