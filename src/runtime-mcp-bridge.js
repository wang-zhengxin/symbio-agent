import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';

// A run-scoped MCP endpoint. Credentials stay in the child configuration, never in prompts.
export async function createRuntimeMcpBridge(tools, signal) {
  const token = randomBytes(32).toString('hex');
  const names = new Set(tools.definitions.map(tool => tool.name));
  const server = createServer(async (req, res) => {
    const send = (status, value) => { res.writeHead(status, {'Content-Type':'application/json'}); res.end(value === undefined ? '' : JSON.stringify(value)); };
    if (signal.aborted || req.headers.authorization !== 'Bearer ' + token) return send(401);
    if (req.url !== '/mcp' || req.method !== 'POST') return send(405);
    let message;
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 1_500_000) return send(413);
      }
      message = JSON.parse(body);
      if (!message.method || Array.isArray(message)) return send(400);
      if (message.id === undefined) return send(202);
      let result;
      switch (message.method) {
        case 'initialize': result = {protocolVersion:'2024-11-05', capabilities:{tools:{}}, serverInfo:{name:'symbio-office',version:'1.0.0'}}; break;
        case 'ping': result = {}; break;
        case 'tools/list': result = {tools:tools.definitions.map(({name,description,inputSchema}) => ({name,description,inputSchema}))}; break;
        case 'tools/call': {
          if (!names.has(message.params?.name)) throw new Error('未授权的公司工具');
          const response = await tools.call({callId:randomUUID(), tool:message.params.name, arguments:message.params.arguments ?? {}});
          result = {isError:!response.success, content:response.contentItems.map(item => ({type:'text',text:item.text}))};
          break;
        }
        default: throw new Error('不支持的 MCP 方法');
      }
      send(200, {jsonrpc:'2.0',id:message.id,result});
    } catch {
      send(200, {jsonrpc:'2.0',id:message?.id ?? null,error:{code:-32602,message:'MCP 请求失败或未授权'}});
    }
  });
  server.requestTimeout = 70_000;
  await new Promise((resolve, reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  return {descriptor:{type:'http',name:'symbio_office',url:`http://127.0.0.1:${server.address().port}/mcp`,
    headers:[{name:'Authorization',value:'Bearer '+token}]},
  close:() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })};
}
