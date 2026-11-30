import { open, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { antigravityPath } from './antigravity-runtime.js';
import { redact } from './runtimes.js';

const limit = 512_000;
const text = {type:'string'};
const spec = (name, description, properties) => ({name, description, inputSchema:{
  type:'object', properties, required:Object.keys(properties), additionalProperties:false,
}});

export function workspaceTools(base, {run, cwd, signal}) {
  const writable = run.kind === 'task' && run.agent.sandbox === 'workspace-write' && !['hr','finance'].includes(run.agent.role);
  const specs = [
    spec('workspace_list', '列出任务目录下的文件或目录。用 . 表示根目录。', {path:text}),
    spec('workspace_read', '读取任务目录内的 UTF-8 文件。使用相对于任务目录的路径。', {path:text}),
    ...(writable ? [spec('workspace_write', '写入任务目录内的 UTF-8 文件，交付文件放入 deliverables/。不能修改输入和技能。', {path:text, content:text})] : []),
  ];
  const reply = (success, value) => ({success, contentItems:[{type:'inputText',text:JSON.stringify(value)}]});
  return {definitions:[...base.definitions,...specs], async call(request) {
    if (!specs.some(spec => spec.name === request.tool)) return base.call(request);
    try {
      signal.throwIfAborted();
      const {path, content} = request.arguments ?? {};
      const write = request.tool === 'workspace_write';
      const target = await antigravityPath(cwd, path, write);
      if (write) {
        if (typeof content !== 'string' || Buffer.byteLength(content) > limit) throw new Error('文件内容超过 512 KB 或格式无效');
        await mkdir(dirname(target), {recursive:true});
        signal.throwIfAborted();
        const temp = join(dirname(target),'.symbio-write-'+randomUUID());
        try {
          await writeFile(temp,content,{flag:'wx',mode:0o600,signal});
          const verified = await antigravityPath(cwd, path, true);
          signal.throwIfAborted();
          await rename(temp,verified);
        } finally { await rm(temp,{force:true}); }
        return reply(true, {path});
      }
      if (request.tool === 'workspace_list') {
        const entries = await readdir(target,{withFileTypes:true});
        return reply(true, entries.filter(entry => entry.isFile() || entry.isDirectory()).slice(0,200)
          .map(entry => ({name:entry.name,directory:entry.isDirectory()})));
      }
      const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.nlink !== 1 || info.size > limit) throw new Error('只能读取不超过 512 KB 的普通文件');
        return reply(true,{path, content:await file.readFile({encoding:'utf8', signal})});
      } finally { await file.close(); }
    } catch (error) {
      return reply(false,{error:error.code ? '无法访问所选任务文件' : redact(error.message)});
    }
  }};
}
