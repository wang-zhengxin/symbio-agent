import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Proxy selected tools instead of giving the CLI unrestricted MCP server connections.
export async function connectRuntimeMcpTools(servers, base, {signal, cwd}) {
  const clients = [], routes = new Map(), definitions = [...base.definitions];
  const close = () => Promise.allSettled(clients.map(client => client.close()));
  try {
    for (const server of servers) {
      signal.throwIfAborted();
      const client = new Client({name:'symbio-runtime',version:'1.0.0'},{capabilities:{}});
      clients.push(client);
      const headers = {};
      if (server.tokenEnv) {
        const value = process.env[server.tokenEnv]?.trim();
        if (!value) throw new Error('缺少 MCP 环境变量 '+server.tokenEnv);
        headers.Authorization = 'Bearer '+value;
      }
      const transport = server.transport === 'stdio'
        ? new StdioClientTransport({command:server.command,args:server.args,cwd,stderr:'ignore',maxBufferSize:4_000_000})
        : new StreamableHTTPClientTransport(new URL(server.url),{requestInit:{headers}});
      await client.connect(transport,{signal,timeout:20_000});
      let cursor, pages = 0;
      do {
        const list = await client.listTools(cursor ? {cursor} : {},{signal,timeout:20_000});
        for (const tool of list.tools) {
          if (!server.tools.includes(tool.name)) continue;
          const name = 'external_'+server.id.replaceAll('-','').slice(0,8)+'_'+tool.name;
          if (routes.has(name)) continue;
          routes.set(name,{client,tool:tool.name});
          definitions.push({name,description:tool.description ?? tool.name,inputSchema:tool.inputSchema});
        }
        cursor = list.nextCursor;
        if (++pages > 20) throw new Error('MCP 工具列表分页超过上限');
      } while (cursor);
    }
    return {close, definitions, async call(request) {
      signal.throwIfAborted();
      const route = routes.get(request.tool);
      if (!route) return base.call(request);
      const result = await route.client.callTool({name:route.tool,arguments:request.arguments},undefined,{signal,timeout:60_000});
      return {success:!result.isError,contentItems:[{type:'inputText',text:JSON.stringify(result.content)}]};
    }};
  } catch (error) { await close(); throw error; }
}
