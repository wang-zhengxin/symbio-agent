import { StringDecoder } from 'node:string_decoder';

// ACP v1 uses newline-delimited JSON-RPC, not Content-Length framing.
export function createAcpClient(child, {notification, request, timeout = 60_000, label = 'Antigravity'}) {
  let buffer = '', sequence = 0, closed = false;
  const decoder = new StringDecoder('utf8');
  const pending = new Map();
  function fail(error) {
    if (closed) return;
    closed = true;
    for (const call of pending.values()) { clearTimeout(call.timer); call.reject(error); }
    pending.clear();
  }
  function send(message) {
    if (closed || child.stdin.destroyed) throw new Error(`${label} ACP 连接已关闭`);
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
  }
  async function dispatch(message) {
    if (message.method && message.id !== undefined) {
      try { send({id:message.id,result:await request(message.method,message.params ?? {})}); }
      catch (error) { if (!closed) send({id:message.id,error:{code:-32603,message:error.message}}); }
    } else if (message.method) await notification(message.method,message.params ?? {});
    else {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id); clearTimeout(call.timer);
      if (message.error) call.reject(new Error(message.error.message ?? `${label} ACP 请求失败`));
      else call.resolve(message.result);
    }
  }
  child.stdout.on('data', chunk => {
    buffer += decoder.write(chunk);
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      if (index > 4_000_000) return fail(new Error(`${label} ACP 消息超过大小上限`));
      const line = buffer.slice(0,index); buffer = buffer.slice(index+1);
      if (!line.trim()) continue;
      try { dispatch(JSON.parse(line)).catch(fail); }
      catch { return fail(new Error(`${label} ACP 返回了无效 JSON`)); }
    }
    if (Buffer.byteLength(buffer) > 4_000_000) fail(new Error(`${label} ACP 消息超过大小上限`));
  });
  child.on('error',fail);
  child.stdin.on('error',fail);
  child.once('close',code => fail(new Error(`${label} 进程退出（${code ?? '信号'}）`)));
  return {
    fail,
    notify:(method,params) => send({method,params}),
    call(method,params,wait = timeout) {
      if (closed) return Promise.reject(new Error(`${label} ACP 连接已关闭`));
      const id = ++sequence;
      return new Promise((resolve,reject) => {
        const timer = wait ? setTimeout(() => { pending.delete(id); reject(new Error(`${label} ${method} 超时，请检查 CLI 登录和网络`)); },wait) : undefined;
        pending.set(id,{resolve,reject,timer});
        try { send({id,method,params}); } catch (error) { fail(error); }
      });
    },
  };
}
