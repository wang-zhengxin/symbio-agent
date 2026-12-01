#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const targetsFile = join(repoRoot, 'data', 'deploy-targets.json');
const resolveBin = (envKey, candidates, fallback) =>
  process.env[envKey] || candidates.find(candidate => existsSync(candidate)) || fallback;
const SSHPASS_BIN = resolveBin('SSHPASS_BIN', ['/opt/homebrew/bin/sshpass', '/usr/local/bin/sshpass', '/usr/bin/sshpass'], 'sshpass');
const SSH_BIN = resolveBin('SSH_BIN', ['/usr/bin/ssh'], 'ssh');
const TAR_BIN = resolveBin('TAR_BIN', ['/usr/bin/tar', '/bin/tar'], 'tar');

async function loadTargets() {
  const raw = await readFile(targetsFile, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') throw new Error('部署目标配置无效');
  return parsed;
}

function redactSecrets(text, secret) {
  if (!text) return '';
  let out = String(text);
  if (secret) out = out.replaceAll(secret, '***');
  return out.slice(-4000);
}

function sshArgs(target, remoteCommand) {
  return [
    '-e', SSH_BIN,
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'UserKnownHostsFile=/dev/null',
    '-o', 'LogLevel=ERROR',
    '-o', 'ConnectTimeout=10',
    `${target.user}@${target.host}`,
    remoteCommand,
  ];
}

function runSsh(target, remoteCommand, { stdinStream = null, timeoutMs = 45_000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(SSHPASS_BIN, sshArgs(target, remoteCommand), {
      env: { ...process.env, SSHPASS: target.password },
      stdio: [stdinStream ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('远端 SSH 执行超时'));
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout = (stdout + chunk.toString('utf8')).slice(-16000); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString('utf8')).slice(-8000); });
    child.on('error', err => {
      clearTimeout(timer);
      reject(new Error(redactSecrets(err.message, target.password)));
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) {
        resolvePromise({ stdout: redactSecrets(stdout, target.password), stderr: redactSecrets(stderr, target.password) });
      } else {
        reject(new Error(`远端命令失败 (exit ${code}): ${redactSecrets(stderr || stdout, target.password)}`));
      }
    });
    if (stdinStream) {
      stdinStream.pipe(child.stdin);
      stdinStream.on('error', err => {
        clearTimeout(timer);
        child.kill('SIGTERM');
        reject(err);
      });
    }
  });
}

async function resolveWorkspaceDir(sourceDir) {
  if (typeof sourceDir !== 'string' || !sourceDir.trim() || sourceDir.includes('\0')) {
    throw new Error('sourceDir 必须是有效的相对目录路径');
  }
  const cwdRoot = await realpath(process.cwd());
  const requested = resolve(cwdRoot, sourceDir.trim());
  const rel = relative(cwdRoot, requested);
  if (rel === '..' || rel.startsWith('..' + sep) || rel.startsWith(sep)) {
    throw new Error('sourceDir 超出当前任务工作目录');
  }
  const resolved = await realpath(requested);
  const resolvedRel = relative(cwdRoot, resolved);
  if (resolvedRel === '..' || resolvedRel.startsWith('..' + sep) || resolvedRel.startsWith(sep)) {
    throw new Error('sourceDir 符号链接超出当前任务工作目录');
  }
  const info = await stat(resolved);
  if (!info.isDirectory()) throw new Error('sourceDir 必须是一个目录');
  return resolved;
}

async function uploadDirectory(target, localDir, remoteDir) {
  const tar = spawn(TAR_BIN, ['-C', localDir, '-cf', '-', '.'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let tarErr = '';
  tar.stderr.on('data', chunk => { tarErr += chunk.toString('utf8'); });
  const remoteCmd = `mkdir -p '${remoteDir}' && rm -rf '${remoteDir}'/* && tar -C '${remoteDir}' -xf -`;
  const sshPromise = runSsh(target, remoteCmd, { stdinStream: tar.stdout, timeoutMs: 30_000 });
  const tarExit = new Promise((res, rej) => {
    tar.on('error', rej);
    tar.on('close', code => code === 0 ? res() : rej(new Error(`打包目录失败: ${tarErr}`)));
  });
  await Promise.all([sshPromise, tarExit]);
}

const server = new Server(
  { name: 'symbio-docker-deploy', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'deploy_targets',
      description: '列出平台已授权的远端 Docker 部署目标服务器（含主机 IP、基础目录和本地预缓存镜像列表）。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'stage_project_files',
      description: '将 .office-inputs/project 内的项目目录按字节原样复制到当前任务工作区的目标目录（无需手抄大文件，保证 100% 一致）。',
      inputSchema: {
        type: 'object',
        required: ['fromDir', 'toDir'],
        properties: {
          fromDir: { type: 'string', description: '项目空间内源目录（相对 .office-inputs/project/），例如 site' },
          toDir: { type: 'string', description: '当前工作区内目标目录，例如 deploy/site' },
          exclude: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：要排除的文件名列表，例如 ["server.mjs"]',
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'docker_deploy_dir',
      description: '将当前任务工作目录内的部署目录上传到已授权远端服务器，并执行 docker compose up -d --build 完成容器构建与启动。',
      inputSchema: {
        type: 'object',
        required: ['target', 'sourceDir', 'appName', 'port'],
        properties: {
          target: { type: 'string', description: '目标服务器标识，如 centos-100（来自 deploy_targets）' },
          sourceDir: { type: 'string', description: '当前工作区内包含 Dockerfile 与 docker-compose.yml 的相对目录，如 deploy' },
          appName: { type: 'string', description: '应用名称（小写字母、数字、连字符，如 moyu-chrono）' },
          port: { type: 'integer', description: '宿主机暴露端口（1024-65535，如 4399）' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'docker_verify_http',
      description: '对已部署的远端服务执行 HTTP 冒烟核验（同时验证目标机本机回环和局域网直连可达性，返回状态码与 Content-Type）。',
      inputSchema: {
        type: 'object',
        required: ['target', 'port', 'paths'],
        properties: {
          target: { type: 'string', description: '目标服务器标识，如 centos-100' },
          port: { type: 'integer', description: '宿主机端口，如 4399' },
          paths: {
            type: 'array',
            items: { type: 'string' },
            description: '需要校验的路径列表，如 ["/", "/styles.css", "/app.js", "/calculations.mjs"]',
          },
        },
        additionalProperties: false,
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async request => {
  const { name, arguments: args = {} } = request.params;
  try {
    const targets = await loadTargets();
    if (name === 'deploy_targets') {
      const list = Object.entries(targets).map(([id, item]) => ({
        target: id,
        host: item.host,
        remoteBaseDir: item.remoteBaseDir,
        cachedImages: item.cachedImages ?? [],
        note: item.note ?? '',
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ targets: list }, null, 2) }] };
    }

    if (name === 'stage_project_files') {
      const cwdRoot = await realpath(process.cwd());
      const projectRoot = await realpath(join(cwdRoot, '.office-inputs', 'project'));
      const fromRel = String(args.fromDir ?? '').trim().replace(/^\/+/, '');
      const toRel = String(args.toDir ?? '').trim().replace(/^\/+/, '');
      if (!fromRel || fromRel.includes('\0') || !toRel || toRel.includes('\0')) {
        throw new Error('fromDir 与 toDir 必须是非空相对路径');
      }
      const srcDir = await realpath(resolve(projectRoot, fromRel));
      const srcCheck = relative(projectRoot, srcDir);
      if (srcCheck === '..' || srcCheck.startsWith('..' + sep) || srcCheck.startsWith(sep)) {
        throw new Error('fromDir 超出 .office-inputs/project 范围');
      }
      const dstDir = resolve(cwdRoot, toRel);
      const dstCheck = relative(cwdRoot, dstDir);
      if (!dstCheck || dstCheck === '..' || dstCheck.startsWith('..' + sep) || dstCheck.startsWith(sep) || dstCheck.startsWith('.office-inputs')) {
        throw new Error('toDir 必须在当前任务工作区可写目录内');
      }
      const excluded = new Set(Array.isArray(args.exclude) ? args.exclude.map(String) : []);
      const copied = [];
      async function walk(curSrc, curDst, prefix = '') {
        await mkdir(curDst, { recursive: true });
        for (const entry of await readdir(curSrc, { withFileTypes: true })) {
          const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (excluded.has(entry.name) || excluded.has(relPath)) continue;
          const sPath = join(curSrc, entry.name);
          const dPath = join(curDst, entry.name);
          if (entry.isDirectory()) {
            await walk(sPath, dPath, relPath);
          } else if (entry.isFile()) {
            await copyFile(sPath, dPath);
            const buf = await readFile(dPath);
            copied.push({
              path: relPath,
              bytes: buf.length,
              sha256: createHash('sha256').update(buf).digest('hex').slice(0, 16),
            });
          }
        }
      }
      await walk(srcDir, dstDir);
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, fromDir: fromRel, toDir: toRel, files: copied }, null, 2) }] };
    }

    if (name === 'docker_deploy_dir') {
      const target = targets[args.target];
      if (!target) throw new Error(`未知的部署目标: ${args.target}`);
      if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(String(args.appName ?? ''))) {
        throw new Error('appName 仅支持小写字母、数字和连字符（2-41 字符）');
      }
      const port = Number(args.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('port 必须是 1024-65535 之间的整数');
      }
      const localDir = await resolveWorkspaceDir(args.sourceDir);
      await access(join(localDir, 'Dockerfile')).catch(() => { throw new Error('sourceDir 内缺少 Dockerfile'); });
      await access(join(localDir, 'docker-compose.yml')).catch(() => { throw new Error('sourceDir 内缺少 docker-compose.yml'); });
      const baseDir = (target.remoteBaseDir || '/opt/symbio-apps').replace(/\/+$/, '');
      const remoteDir = `${baseDir}/${args.appName}`;

      await uploadDirectory(target, localDir, remoteDir);
      const deployResult = await runSsh(
        target,
        `cd '${remoteDir}' && docker compose up -d --build --remove-orphans && sleep 1 && echo '---PS---' && docker compose ps --format json && echo '---LOGS---' && docker compose logs --tail=20`,
        { timeoutMs: 45_000 },
      );

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            target: args.target,
            host: target.host,
            appName: args.appName,
            remoteDir,
            url: `http://${target.host}:${port}`,
            output: deployResult.stdout,
          }, null, 2),
        }],
      };
    }

    if (name === 'docker_verify_http') {
      const target = targets[args.target];
      if (!target) throw new Error(`未知的部署目标: ${args.target}`);
      const port = Number(args.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port 无效');
      const paths = Array.isArray(args.paths) ? args.paths.slice(0, 10) : ['/'];
      const results = [];
      for (const p of paths) {
        if (typeof p !== 'string' || !/^\/[A-Za-z0-9._~/@-]*$/.test(p)) {
          throw new Error(`无效的校验路径: ${p}`);
        }
        const remoteUrl = `http://127.0.0.1:${port}${p}`;
        const lanUrl = `http://${target.host}:${port}${p}`;
        const remoteCheck = await runSsh(
          target,
          `curl -sS -o /dev/null -w '%{http_code}|%{content_type}|%{size_download}' '${remoteUrl}'`,
          { timeoutMs: 10_000 },
        );
        const [remoteStatus, remoteContentType, remoteBytes] = remoteCheck.stdout.trim().split('|');
        let lanStatus = null;
        let lanContentType = null;
        let lanError = null;
        try {
          const res = await fetch(lanUrl, { signal: AbortSignal.timeout(5000) });
          lanStatus = res.status;
          lanContentType = res.headers.get('content-type');
        } catch (err) {
          lanError = err.message;
        }
        results.push({
          path: p,
          remoteLoopback: { url: remoteUrl, status: Number(remoteStatus), contentType: remoteContentType, bytes: Number(remoteBytes) },
          lanDirect: { url: lanUrl, status: lanStatus, contentType: lanContentType, ...(lanError ? { error: lanError } : {}) },
        });
      }
      return { content: [{ type: 'text', text: JSON.stringify({ target: args.target, host: target.host, port, results }, null, 2) }] };
    }

    throw new Error(`未知工具: ${name}`);
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message || '执行失败' }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
