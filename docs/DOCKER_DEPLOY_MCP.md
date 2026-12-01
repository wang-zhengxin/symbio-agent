# Docker 远端部署 MCP 工具接入指南

Symbio Agent 默认将 Agent 限制在隔离工作目录内，不开放无限制的终端命令或直接 SSH 访问。当需要让 **部署运维工程师** 通过平台流程将项目公共工作区的产物（如静态站点、Web 服务）打包并通过 Docker 部署到内网/测试服务器时，可通过平台内置的受控 stdio MCP 服务 [tools/docker-deploy-mcp.mjs](../tools/docker-deploy-mcp.mjs) 实现**最小权限、可审计、凭据不进提示词**的远端部署。

---

## 1. 准备工作

- 服务端宿主机已安装 `ssh`、`tar` 与 `sshpass`（macOS 可通过 `brew install hudochenkov/sshpass/sshpass` 安装，Linux 可通过 `apt/yum install sshpass` 安装）。
- 目标 Linux 服务器已安装 Docker 与 Docker Compose（`docker compose`）。

---

## 2. 配置目标服务器（`data/deploy-targets.json`）

在数据目录创建 `data/deploy-targets.json`（`/data/` 已加入 `.gitignore`，不会被提交到仓库）并限制为仅当前用户可读：

```sh
cat > data/deploy-targets.json <<'EOF'
{
  "staging-host": {
    "host": "192.168.1.100",
    "user": "deploy",
    "password": "YOUR_SSH_PASSWORD",
    "remoteBaseDir": "/opt/symbio-apps",
    "cachedImages": [
      "nginx:stable",
      "node:24-alpine"
    ],
    "note": "内网测试机；建议使用 4399 等空闲端口"
  }
}
EOF
chmod 600 data/deploy-targets.json
```

> **安全建议**：
> - `deploy_targets` 工具仅向模型返回 `target`、`host`、`remoteBaseDir`、`cachedImages` 与 `note`，**绝不返回密码**，且所有命令输出/错误都会自动脱敏。
> - 生产环境建议为部署账号配置最小权限与强密码，并限制目标机防火墙端口范围。

---

## 3. 在工作台注册并授权给运维 Agent

1. 打开工作台 **设置 → 连接与扩展 → MCP → 添加 MCP 服务**：
   - **名称**：`Docker 远端部署工具`
   - **连接方式**：`stdio`
   - **命令**：本机 `node` 绝对路径（例如 `/opt/homebrew/bin/node` 或 `/usr/bin/node`）
   - **命令参数**：`["/你的仓库绝对路径/tools/docker-deploy-mcp.mjs"]`
   - **允许的工具**：`deploy_targets stage_project_files docker_deploy_dir docker_verify_http`
2. 打开 **AI 团队 → 智能体 → 部署运维工程师 → 编辑配置**，在 **MCP 工具** 中勾选 `Docker 远端部署工具` 并保存。其他岗位员工无需勾选，保持最小权限隔离。

---

## 4. 提供的受控工具说明

| 工具名称 | 用途 | 安全边界 |
| --- | --- | --- |
| `deploy_targets` | 列出已授权目标服务器标识、主机 IP、基础目录与预缓存镜像 | 过滤敏感凭据，不暴露密码 |
| `stage_project_files` | 将 `.office-inputs/project/` 内指定目录按字节原样复制到当前任务可写目录（支持 `exclude` 排除文件），返回字节数与 SHA-256 | 严格校验源目录在 `.office-inputs/project` 内、目标目录在当前任务工作区内 |
| `docker_deploy_dir` | 将工作区内含 `Dockerfile` 和 `docker-compose.yml` 的目录同步到远端 `<remoteBaseDir>/<appName>` 并执行 `docker compose up -d --build` | 拦截路径穿越/符号链接越界；校验 `appName`（小写字母/数字/连字符）与 `port`（`1024–65535`） |
| `docker_verify_http` | 对远端部署服务同时执行目标机本机回环（`127.0.0.1:<port>`）与局域网直连（`<host>:<port>`）HTTP 冒烟校验 | 路径白名单正则校验，单次最多校验 10 个路径 |

---

## 5. 常见实战注意点

- **`.office-inputs` 只读文件权限**：项目空间快照到 `.office-inputs/` 的文件默认权限为 `0400`，通过 `stage_project_files` 复制进 `Dockerfile` 后，若容器内以非 root worker（如 `nginx`）读取静态文件可能触发 `403 Forbidden`，建议在 `Dockerfile` 中添加 `RUN chmod -R a+rX /usr/share/nginx/html`。
- **老内核宿主机（如 CentOS 7 / Linux 3.10）**：新版 Alpine 镜像（如 `nginx:stable-alpine`）在 3.10 内核上可能触发 `pwrite() "/run/nginx.pid" failed (1: Operation not permitted)`，改用 Debian 基础镜像 `nginx:stable` 即可稳定运行。
- **静态站点含 `.mjs` 模块**：确保 `nginx.conf` 引入 `include /etc/nginx/mime.types;`，并在需要时声明 `application/javascript mjs;` 以保障浏览器正常加载 ES Module。
