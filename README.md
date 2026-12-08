<div align="center">

# Symbio Agent

**人机共生 · 本地优先的多智能体协作工作台与 3D 数字办公室**

[![Live Demo](https://img.shields.io/badge/Live_Demo-3D_Office-284d37?style=flat-square)](https://wang-zhengxin.github.io/symbio-agent/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.13-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![Storage](https://img.shields.io/badge/Storage-Local_SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)](src/store.js)
[![3D Engine](https://img.shields.io/badge/3D_Engine-Three.js-111111?style=flat-square&logo=threedotjs&logoColor=white)](public/office-scene.js)
[![MCP](https://img.shields.io/badge/Protocol-MCP_%26_ACP-4A6B57?style=flat-square)](docs/DOCKER_DEPLOY_MCP.md)

[在线 3D 交互演示](https://wang-zhengxin.github.io/symbio-agent/) · [English](README.en.md) · [快速开始](#快速开始) · [核心功能](#核心功能) · [系统架构](#系统架构) · [文档中心](#文档中心)

</div>

---

**Symbio Agent** 是一套本地优先（Local-First）的多 Agent 与真人协同办公平台。它将真人成员与 Codex、Pi、Antigravity、Claude Code、OpenCode、WorkBuddy、DeepSeek 等 AI 智能体汇聚在同一座可交互的 **3D 数字办公室** 中，统一管理空间建造、工位分配、小队编排、Skills、MCP 工具、任务流转、富媒体评论、飞书/GitHub 集成、项目文件三方验收与三级 Token 预算。所有业务状态与执行事件均原子化持久化于本地 SQLite，并通过 SSE 实时同步至浏览器。

## 核心能力全景

| 维度 | 核心能力 |
| --- | --- |
| **3D 数字办公室** | 实时 3D 员工状态联动、24 小时自然光影、独立错峰休息调度；支持默认户型扩展与 **24m × 20m 从零自建空间**（磁吸无缝墙角、开门洞、一键铺地板、2D A\* 避障寻路） |
| **多运行器调度** | 支持 7 种本机托管运行器（Codex / Pi / Antigravity / Claude Code / OpenCode / WorkBuddy / DeepSeek）与 13 类 CLI 自动发现，附带跨主机采集 CLI `symbio` |
| **任务与富媒体协作** | 看板 / 列表 / 表格三视图（CSV 导出）、定时与依赖派发、子任务拆解；评论支持输入过程实时 `@` 补全、按钮/粘贴/拖拽上传图片与大图灯箱预览，图片自动挂载供 Agent 查看 |
| **集成与受控 MCP** | 可扩展集成中心（飞书每 Agent 独立机器人 + 主动推送开关、GitHub 仓库级细粒度授权）；支持 Streamable HTTP / stdio MCP 白名单，内置 **Docker 远端部署 MCP** |
| **交付验收与预算** | 隔离任务工作区、项目公共空间（`.office-inputs/` 快照 + `deliverables/` 三方对比发布与冲突拦截）、公司 / 小队 / 员工三级 Token 预留与操作审计 |
| **本地优先与安全** | 默认仅监听 `127.0.0.1` 回环地址、管理员/普通成员双角色权限隔离、只读与工作目录沙箱、敏感凭据加密存储且不进提示词 |

---

## 快速开始

### 1. 安装与启动

需要 **Node.js 22.13** 或更高版本：

```sh
npm install
npm start
```

启动后即可访问：

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| **Symbio 本机工作台** | `http://127.0.0.1:4317/office` | 3D 办公室、任务协作、团队治理与系统设置 |
| **产品说明与 3D 演示页** | `http://127.0.0.1:4317/` | 源码位于 `apogee/`（开发调试 `npm run dev`，单独构建 `npm run build`） |

首次进入工作台将引导注册首位管理员，并自动初始化默认研发小队、岗位规范 Skills 与初始员工档案。

### 2. 账号邮箱与环境变量

<details>
<summary>展开查看：邮箱验证码 / SMTP 配置说明</summary>

首位管理员及后续新成员均通过邮箱验证码完成注册与绑定：
- 成员在登录页点击 **「注册账号」** 提交申请，管理员在 **「设置 → 工作区管理 → 账号与权限」** 审批启用、调整角色或停用账号。
- 用户可在 **「设置 → 通知」** 自主开启评论 `@` 邮件提醒（默认关闭；站内收件箱始终实时同步）。

在仓库根目录创建 `.env`（或通过环境变量注入）配置 SMTP 后重启 `npm start`：

```dotenv
OFFICE_SMTP_HOST=smtp.example.com
OFFICE_SMTP_PORT=587
OFFICE_SMTP_FROM=workspace@example.com
OFFICE_SMTP_USER=workspace@example.com
OFFICE_SMTP_PASS="你的 SMTP 授权码"
```

> 默认 587 端口使用 STARTTLS，465 端口自动启用隐式 TLS，其他端口可通过 `OFFICE_SMTP_SECURE=1` 开启直接 TLS；免认证内网中继可省略用户名与密码。验证码 10 分钟内有效，同邮箱冷却 60 秒。

</details>

<details>
<summary>展开查看：常用环境变量速查表</summary>

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `OFFICE_PORT` | `4317` | 本机 HTTP 端口（仅监听 IPv4 回环地址） |
| `OFFICE_DATA_DIR` | 项目根目录 `data/` | SQLite 数据库、技能包、评论图片、项目公共工作区与执行目录 |
| `OFFICE_CONCURRENCY` | 「运行时」设置（初始 `3`） | 覆盖工作台最大并发执行数 |
| `OFFICE_CODEX_BIN` | `codex` | Codex CLI 可执行路径 |
| `OFFICE_PI_BIN` | `pi` | Pi CLI 可执行路径 |
| `OFFICE_PI_PROVIDER_EXTENSION` | 未设置 | 可选，受信任的 Pi 模型提供商扩展绝对路径 |
| `OFFICE_ANTIGRAVITY_BIN` | `agy` | Antigravity CLI 可执行路径 |
| `OFFICE_ANTIGRAVITY_PROXY` | 未设置 | 可选，仅透传给 Antigravity 子进程的代理地址 |
| `OFFICE_COLLECTOR_PORT` | `OFFICE_PORT + 1`（默认 `4318`） | 独立远程采集监听端口，设为 `0` 关闭 |
| `OFFICE_COLLECTOR_HOST` | `127.0.0.1` | 远程采集端口监听地址 |

> 同一数据目录仅运行一个服务实例。后台常驻、反向代理、升级及备份恢复见 [部署与运维手册](docs/DEPLOYMENT.md)。

</details>

---

## 核心功能

### 1. 3D 数字办公室与从零自建空间

- **实时 3D 办公场景**（`数字办公室 → 办公室`）
  - 内置 8 套 3D 角色外观（建档/编辑时可实时预览动作），实时映射任务执行、思考、待验收、双人交流与多人会议状态。
  - **24 小时自然光影**：按时区平滑演化清晨至深夜光照，支持工具栏一键预览各时段光影。
  - **独立随机错峰休息**：空闲员工拥有各自独立的休息计时（空闲 30–60 分钟后自动前往空置休息席小憩 5–10 分钟），收到任务或会议邀请立即中断休息返回工作。
  - **大屏模式与平面视图**：支持全屏 3D 大屏监控与右侧抽屉联动，也可切换平面区域视图。
- **自由布置与从零自建空间**（`空间与工位 → 自由布置`）

| 建造步骤 | 能力说明 |
| --- | --- |
| **① 绘制正交墙与门洞** | 在 `24m × 20m`（`0.5m` 网格）空白蓝图上先画外墙与隔墙（4 色板）；靠近已有墙角（`≤ 0.85m`）或远处轴线（`≤ 0.72m`）自动磁吸并三层无缝合角（按住 `Alt` 临时关闭）；点击墙面切开 `1.4m` 可通行门洞，2D A\* 寻路自动穿门避障 |
| **② 铺设地板与区域地毯** | 拖拽矩形铺设 4 种程序化纹理材质地板（编织地毯 / 暖橡木 / 浅灰石 / 灰绿砖），支持 **「一键按墙体外框铺满地板」** 与 4 色区域地毯 |
| **③ 摆放工位与功能设施** | 实时绿/红碰撞预览；支持 `工位桌椅`（自动编号 `D-01..`，入座防误删）、4 种功能区核心设施（老板办公桌、前台接待台、6 席会议长桌、6 席休息长桌）与 8 种办公摆件 |

> **常用快捷键**：`R` 旋转 90° · `Delete / Backspace` 删除 · `⌘/Ctrl + Z` 撤销 · `⌘/Ctrl + Shift + Z` 重做 · `Esc` 退出工具 · 按住 `Alt` 临时关闭磁吸。

### 2. 多运行器发现、托管执行与异机采集

- **本机自动发现**：默认每 10 秒扫描本机 PATH、常用安装目录与进程，识别 Codex、Pi、Antigravity、Claude Code、Gemini CLI、OpenCode、Aider、Cursor Agent、Copilot CLI、Qwen Code、Kiro CLI、OpenClaw、WorkBuddy 共 13 类运行器。接入与员工建档解耦，同一运行器可被多位员工复用。
- **本机托管可执行运行器**：支持直接派发 **Codex、Pi、Antigravity（`agy acp`）、Claude Code、OpenCode、WorkBuddy（CodeBuddy CLI）、DeepSeek Harness**，以及免消耗 Token 的 **演示运行器**。详细凭据、权限与代理配置见 [运行器执行配置](docs/MANAGED_RUNTIMES.md)、[Antigravity 接入指南](docs/ANTIGRAVITY_RUNTIME.md) 与 [运行器接入指南](docs/AGENT_ONBOARDING.md)。
- **跨主机采集客户端（`symbio`）**：通过 `npm install -g symbio-agent-collector@0.2.0` 与一次性配对码接入远程机器，支持远程运行器采集与只读任务查询（`symbio tasks list` / `symbio status --json`）。详见 [远程机器接入指南](docs/REMOTE_COLLECTOR_GUIDE.md) 与 [CLI 说明](collector/README.md)。

### 3. 任务流转、富媒体评论与多人会议

- **多视图任务管理**：看板、可折叠分组列表与表格三视图并自动记忆偏好，支持快速搜索、状态分组、列显隐及筛选结果 CSV 导出；支持一次性定时派发、前置依赖拦截与子任务拆解（全部子任务验收或取消后父任务方可验收）。
- **富媒体评论与实时 `@` 联动**：
  - **输入过程实时 `@` 补全**：在评论框内直接键入 `@`（兼容全角 `＠` 与中文输入法）即时弹出成员候选浮层，支持 `↑`/`↓`/`Enter`/`Tab`/`Esc` 快捷键与鼠标点选，并同步维护已提及标签。
  - **评论图片附件**：支持点击按钮上传、剪贴板 `⌘/Ctrl + V` 粘贴截图与拖拽上传（PNG / JPG / GIF / WebP，单张 ≤ 8 MB、单条最多 6 张，支持仅发图片与大图灯箱预览）；当评论触发 Agent 执行或回复时，附件图片会自动以只读副本挂载至 `.office-inputs/comment-images/`，Agent 可直接读取查验。
  - **`@` 通知与协同**：`@` 真人发送站内收件箱通知（可选邮件提醒），`@` Agent 自动入队在同线程回复并计入其预算。
- **双人交流与多人会议**：在 **「聊天」** 选择 2 名员工发起对话，加入第 3 人自动转入会议室多轮发言并可一键转派后续任务。

### 4. 集成中心、Skills 与受控 MCP（含远端 Docker 部署）

| 扩展能力 | 入口与说明 |
| --- | --- |
| **可扩展集成中心** | **设置 → 集成**：统一管理已接入与待扩展通道（飞书、GitHub 及后续钉钉/企业微信/微信扩展位） |
| **飞书通讯身份** | 为每个 Agent 绑定独立企业自建机器人（长连接，无需公网回调）；支持私聊/群内 `@` 创建执行任务、评论回传（含图片提示），并提供每机器人独立的 **「主动推送对话发言」** 与 **「主动推送任务动态」** 开关 → [飞书接入指南](docs/FEISHU_INTEGRATION.md) |
| **GitHub 仓库授权** | 绑定本机 `gh` 登录，按仓库与操作细粒度授权，员工可在权限内进一步收窄，全量操作记入审计 → [GitHub 权限说明](docs/GITHUB_INTEGRATION.md) |
| **Skills 技能市场** | 支持从 Anthropic Skills、OpenAI Plugins、Vercel Agent Skills、skills.sh、SkillsMP 按固定 Git Commit 下载完整技能包，或上传/粘贴 `SKILL.md` |
| **MCP 工具白名单** | 支持 Streamable HTTP（`OFFICE_MCP_*` 环境变量鉴权）与本机 stdio 服务，按工具名白名单授权给 Codex / Pi / Antigravity（8 位短前缀适配 64 字符工具名上限，兼容 `call_mcp_tool`） |
| **Docker 远端部署 MCP** | 仓库内置 [tools/docker-deploy-mcp.mjs](tools/docker-deploy-mcp.mjs)，可单独授权给运维 Agent；凭据隔离在 `0600` 权限且已 gitignore 的 `data/deploy-targets.json`，实现原样暂存产物、远端 Docker Compose 构建启动与 HTTP 冒烟核验 → [Docker 部署 MCP 指南](docs/DOCKER_DEPLOY_MCP.md) |

> 小队、Skills、MCP 服务、任务标签与自定义属性均支持单事务原子化级联安全删除并记录操作审计。

### 5. 项目公共工作区、三方验收与三级预算

- **隔离沙箱与三方对比交付**：每次执行运行在独立目录 `data/workspaces/<run-id>`；派单时自动快照项目文件与前置依赖到只读目录 `.office-inputs/`；交付物写入 `deliverables/` 后进入 **「待发布」**，支持 **开工基线 / 当前版本 / 本次交付** 三方差异对比与并发冲突拦截（单文件 ≤ 16 MiB，单项目当前版本合计 ≤ 100 文件 / 128 MiB）。
- **人事、财务与三级 Token 预算**：支持人事 Agent（只读，可招聘默认只读新员工）与财务 Agent（查询账本并在总额内调整额度）；执行前按 **公司 → 小队 → 员工** 三级预留 Token 额度，结束后按实际用量扣减并释放余量。

---

## 系统架构

```mermaid
flowchart LR
  UI["浏览器工作台 / 3D 办公室 (public/)"]
  API["HTTP & SSE 服务 (src/server.js)"]
  DB["本地 SQLite 事务存储 (src/store.js)"]
  SCHED["任务调度队列 (src/scheduler.js)"]
  RUN["本机托管运行器 (Codex / Pi / Antigravity / Claude / OpenCode / WorkBuddy / DeepSeek)"]
  EXT["外部扩展 (飞书长连接 / GitHub / MCP / 远端 Docker)"]

  UI -- "HTTP 操作 / 图片上传" --> API
  API -- "原子事务" --> DB
  DB -- "SSE 增量推送" --> UI
  DB -- "run.queued" --> SCHED
  SCHED -- "隔离工作目录 + .office-inputs" --> RUN
  RUN -- "受控网关与白名单工具" --> EXT
  RUN -- "统一事件与 Token 用量" --> DB
```

### 目录结构

| 目录 | 说明 |
| --- | --- |
| `src/` | Node.js ESM 服务端（HTTP/SSE、SQLite、任务调度、评论图片、运行器适配、3D 布局持久化、GitHub / 飞书 / MCP / Skills / 采集模块） |
| `public/` | Symbio 工作台前端（Three.js 3D 办公室、磁吸自建空间、A\* 寻路、看板/项目/评论富媒体/设置界面） |
| `apogee/` | 产品官网、3D 交互样板与使用说明主页（React + Vite + Tailwind，复用真实 Three.js 引擎） |
| `collector/` | 独立跨主机采集与只读查询 CLI（`symbio` / `symbio-agent-collector`） |
| `tools/` | 平台可挂载的受控本机 MCP 工具（如 `docker-deploy-mcp.mjs`） |
| `docs/` | 部署、运行器接入、集成与安全专题文档 |
| `test/` | Node 原生测试套件 |

### 构建与验证

```sh
# 校验说明主页 TypeScript 类型与生产构建
npm run typecheck
npm run build

# 运行全套单元测试
npm test
```

> 主页 Suisse 字体由 [OnlineWebFonts](https://www.onlinewebfonts.com/fonts) 提供。

---

## 文档中心

| 文档 | 内容摘要 |
| --- | --- |
| [部署与运维手册](docs/DEPLOYMENT.md) | 服务常驻（systemd / launchd）、反向代理、版本升级与数据备份恢复 |
| [运行器接入与智能体绑定](docs/AGENT_ONBOARDING.md) | 发现机制、接入运行器与员工建档授权全流程 |
| [托管运行器执行配置](docs/MANAGED_RUNTIMES.md) | Codex / Pi / Antigravity / Claude Code / OpenCode / WorkBuddy / DeepSeek 凭据与能力范围 |
| [Antigravity 原生执行接入](docs/ANTIGRAVITY_RUNTIME.md) | `agy acp` 安装、登录、代理、沙箱边界与 MCP 权限排查 |
| [Docker 远端部署 MCP 指南](docs/DOCKER_DEPLOY_MCP.md) | 通过受控 stdio MCP 授权运维 Agent 执行远端 Docker Compose 部署与核验 |
| [飞书接入与使用指南](docs/FEISHU_INTEGRATION.md) | 企业自建机器人创建、长连接、白名单与主动推送开关配置 |
| [GitHub 集成与权限说明](docs/GITHUB_INTEGRATION.md) | 本机 `gh` 绑定、仓库级细粒度操作授权与审计追踪 |
| [远程机器接入与采集指南](docs/REMOTE_COLLECTOR_GUIDE.md) | `symbio` 客户端安装、SSH 隧道、配对登录与日常命令（另见 [CLI 说明](collector/README.md)） |
| [默认研发小队协作规范](docs/DEVELOPMENT_SQUAD.md) | 默认五人研发小队角色分工、交付物约定与协作流转 |
