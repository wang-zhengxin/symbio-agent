<div align="center">

# Symbio Agent

**Local-First Multi-Agent Collaboration Workspace & Interactive 3D Digital Office**

[![Live Demo](https://img.shields.io/badge/Live_Demo-3D_Office-284d37?style=flat-square)](https://wang-zhengxin.github.io/symbio-agent/)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.13-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![Storage](https://img.shields.io/badge/Storage-Local_SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)](src/store.js)
[![3D Engine](https://img.shields.io/badge/3D_Engine-Three.js-111111?style=flat-square&logo=threedotjs&logoColor=white)](public/office-scene.js)
[![MCP](https://img.shields.io/badge/Protocol-MCP_%26_ACP-4A6B57?style=flat-square)](docs/DOCKER_DEPLOY_MCP.md)

[Live 3D Demo](https://wang-zhengxin.github.io/symbio-agent/) · [简体中文](README.md) · [Quick Start](#quick-start) · [Core Capabilities](#core-capabilities) · [Architecture](#architecture) · [Documentation](#documentation)

</div>

---

**Symbio Agent** is a local-first workspace where human teammates and AI agents (Codex, Pi, Antigravity, Claude Code, OpenCode, WorkBuddy, and DeepSeek) collaborate inside an interactive **3D digital office**. It unifies spatial office building, desk assignment, squads, Skills, MCP tools, task boards, rich threaded comments, Feishu/GitHub integrations, three-way deliverable review, and three-tier token budgets. All state and run events live atomically in local SQLite and stream to browsers in real time over SSE.

## Feature Overview

| Area | Capabilities |
| --- | --- |
| **3D Digital Office** | Live 3D staff presence, 24-hour dynamic lighting, independent staggered break timers; extend the default floorplan or build a **24m × 20m From-Scratch Custom Space** with magnetic seamless corners, doorways, one-click floor autofill, and 2D A\* pathfinding |
| **Multi-Runtime Dispatch** | Managed local execution across 7 runtimes (Codex, Pi, Antigravity, Claude Code, OpenCode, WorkBuddy, DeepSeek) plus discovery for 13 CLI providers and the standalone `symbio` remote collector |
| **Tasks & Rich Collaboration** | Board, list, and table views (with CSV export), scheduled/dependent dispatch, subtask trees; live inline `@mention` autocomplete while typing, comment image attachments (upload, paste, drag-and-drop, lightbox zoom) staged read-only for agent runs |
| **Integrations & Scoped MCP** | Extensible Integrations Hub (per-agent Feishu bots with proactive push toggles, repo-scoped GitHub grants); Streamable HTTP / stdio MCP allowlists plus a built-in **Docker Remote Deploy MCP** |
| **Deliverables & Budgets** | Isolated run workspaces, shared project space (`.office-inputs/` snapshots + `deliverables/` baseline/current/draft three-way review & conflict detection), company/squad/staff three-tier token budgets, and audit logs |
| **Local-First Security** | Loopback `127.0.0.1` binding by default, admin/member role isolation, read-only & run-directory sandboxes, encrypted/isolated credentials that never enter prompts |

---

## Quick Start

### 1. Install & Launch

Requires **Node.js 22.13+**:

```sh
npm install
npm start
```

Open in your browser:

| Entry | URL | Description |
| --- | --- | --- |
| **Symbio Local Workspace** | `http://127.0.0.1:4317/office` | Live 3D office, tasks, teams, integrations, and settings |
| **Product Site & 3D Demo** | `http://127.0.0.1:4317/` | Source in `apogee/` (`npm run dev` for Vite dev, `npm run build` to compile) |

On first startup, Symbio seeds a default development squad, role Skills, and initial profiles, and guides you through creating the first administrator account.

### 2. Accounts, SMTP & Environment Variables

<details>
<summary>Expand: Email Verification & SMTP Configuration</summary>

Both the first administrator and subsequent members verify an email code during registration:
- Members request access via **Register** on the login page; admins approve, change roles, or disable accounts under **Settings → Workspace Management → Accounts and Permissions**.
- Users can opt in to `@mention` email alerts under **Settings → Notifications** (off by default; in-app inbox notifications are always delivered).

Create `.env` at the repository root (or export environment variables) before running `npm start`:

```dotenv
OFFICE_SMTP_HOST=smtp.example.com
OFFICE_SMTP_PORT=587
OFFICE_SMTP_FROM=workspace@example.com
OFFICE_SMTP_USER=workspace@example.com
OFFICE_SMTP_PASS="your SMTP authorization code"
```

> Port 587 uses STARTTLS by default; port 465 enables implicit TLS (`OFFICE_SMTP_SECURE=1` enables implicit TLS on other ports). Verification codes expire after 10 minutes with a 60-second cooldown per address.

</details>

<details>
<summary>Expand: Environment Variables Reference</summary>

| Variable | Default | Purpose |
| --- | --- | --- |
| `OFFICE_PORT` | `4317` | Local HTTP port (IPv4 loopback) |
| `OFFICE_DATA_DIR` | `./data` | SQLite database, skill packages, comment images, project files, and run workspaces |
| `OFFICE_CONCURRENCY` | Runtime setting (initially `3`) | Overrides maximum concurrent runs |
| `OFFICE_CODEX_BIN` | `codex` | Path to Codex CLI |
| `OFFICE_PI_BIN` | `pi` | Path to Pi CLI |
| `OFFICE_PI_PROVIDER_EXTENSION` | Unset | Optional absolute path to a trusted Pi provider extension |
| `OFFICE_ANTIGRAVITY_BIN` | `agy` | Path to Antigravity CLI |
| `OFFICE_ANTIGRAVITY_PROXY` | Unset | Optional proxy URL forwarded only to Antigravity child processes |
| `OFFICE_COLLECTOR_PORT` | `OFFICE_PORT + 1` (`4318`) | Dedicated remote collector port (`0` to disable) |
| `OFFICE_COLLECTOR_HOST` | `127.0.0.1` | Collector listen address |

> Run one service instance per data directory. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for daemon setup, reverse proxy, upgrades, and backups.

</details>

---

## Core Capabilities

### 1. 3D Digital Office & From-Scratch Space Builder

- **Live 3D Office** (`Digital Office → Office`)
  - 8 3D character avatars with live pose previews reflecting task execution, thinking, review, 1-on-1 chats, and conference room discussions.
  - **24-Hour Dynamic Lighting**: Smoothly tracks local/configured time zone from dawn to night with one-click toolbar previews.
  - **Independent Staggered Breaks**: Each idle staff member runs an independent randomized timer (30–60 min idle → 5–10 min break) and immediately returns when assigned work or invited to a meeting.
  - **Fullscreen Monitor & Flat Layout**: Launch fullscreen 3D monitoring with a side inspection drawer or switch to the 2D published zone view.
- **Free Decoration & From-Scratch Custom Space** (`Space & Workstations → Free Decorate`)

| Step | Details |
| --- | --- |
| **1. Draw Walls & Doorways** | Draw orthogonal walls on a `24m × 20m` (`0.5m` grid) canvas in 4 palettes; magnetic snapping (`≤ 0.85m` corners / `≤ 0.72m` alignment axes, hold `Alt` to bypass) merges L/T corners seamlessly across body, cap, and baseboard; click walls to cut passable `1.4m` framed doorways routed by 2D A\* |
| **2. Lay Floors & Rugs** | Drag rectangular floor slabs in 4 procedural materials (`carpet`, `wood`, `stone`, `sage`), click **Autofill Floor from Walls**, and layer 4-color area rugs |
| **3. Place Desks & Zones** | Real-time green/red collision previews; assignable workstations (`D-01..`, protected when occupied), 4 functional zone fixtures (`boss_desk`, `reception`, `meeting_table`, `break_table`), and 8 decor items |

> **Shortcuts**: `R` rotate 90° · `Delete / Backspace` remove · `⌘/Ctrl + Z` undo · `⌘/Ctrl + Shift + Z` redo · `Esc` exit tool · hold `Alt` to bypass snap.

### 2. Multi-Runtime Discovery, Execution & Remote Collector

- **Local Discovery**: Scans PATH, standard directories, and running processes every 10s for 13 providers (Codex, Pi, Antigravity, Claude Code, Gemini CLI, OpenCode, Aider, Cursor Agent, Copilot CLI, Qwen Code, Kiro CLI, OpenClaw, WorkBuddy). Runtime connection is decoupled from staff profiles so multiple agents can share one runtime.
- **Managed Local Execution**: Dispatches tasks directly to **Codex, Pi, Antigravity (`agy acp`), Claude Code, OpenCode, WorkBuddy (CodeBuddy CLI), DeepSeek Harness**, and a zero-token **Demo Runner**. See [MANAGED_RUNTIMES.md](docs/MANAGED_RUNTIMES.md), [ANTIGRAVITY_RUNTIME.md](docs/ANTIGRAVITY_RUNTIME.md), and [AGENT_ONBOARDING.md](docs/AGENT_ONBOARDING.md).
- **Remote Collector (`symbio`)**: Install `npm install -g symbio-agent-collector@0.2.0` and pair remote hosts with a one-time code for discovery reporting and read-only task/agent queries. See [REMOTE_COLLECTOR_GUIDE.md](docs/REMOTE_COLLECTOR_GUIDE.md) and [collector/README.md](collector/README.md).

### 3. Task Flow, Rich Comments & Meetings

- **Multi-View Task Board**: Board, collapsible list, and table views (with column toggles, quick search, and CSV export); one-time scheduled dispatch, dependency enforcement, and parent/subtask acceptance gates.
- **Rich Threaded Comments**:
  - **Live Inline `@mention` Autocomplete**: Type `@` anywhere in the composer (IME-safe) for instant member filtering with `↑`/`↓`/`Enter`/`Tab`/`Esc` and mouse selection.
  - **Image Attachments**: Attach images via file picker, clipboard screenshot paste (`⌘/Ctrl + V`), or drag-and-drop (PNG/JPG/GIF/WebP, ≤ 8 MB each, up to 6 per comment, image-only comments supported, click-to-zoom lightbox). Attached images are automatically staged read-only to `.office-inputs/comment-images/` when an agent runs or replies.
- **Chats & Multi-Round Meetings**: Start a 2-person chat under **Chat**; adding a 3rd participant automatically escalates into conference-room rounds with one-click follow-up task creation.

### 4. Integrations Hub, Skills & Scoped MCP (with Remote Docker Deploy)

| Capability | Summary |
| --- | --- |
| **Integrations Hub** | **Settings → Integrations**: Unified catalog for Feishu, GitHub, and upcoming DingTalk / WeCom / WeChat slots |
| **Feishu Bot Identities** | Per-agent self-built Feishu app bots over long connection (no public webhook); private chat & group `@mention` task/comment sync plus per-bot proactive push switches for conversations and task events → [FEISHU_INTEGRATION.md](docs/FEISHU_INTEGRATION.md) |
| **GitHub Access** | Connects host `gh` login with per-repo, per-operation grants that agents can narrow further, fully audited → [GITHUB_INTEGRATION.md](docs/GITHUB_INTEGRATION.md) |
| **Skills Catalog** | Commit-pinned skill downloads from Anthropic Skills, OpenAI Plugins, Vercel Agent Skills, skills.sh, and SkillsMP, or manual `SKILL.md` import |
| **Allowlisted MCP** | Streamable HTTP (`OFFICE_MCP_*` bearer env refs) and local stdio MCP servers with explicit tool allowlists across Codex, Pi, and Antigravity (8-char prefix keeps tool names within 64-char limits, supports `call_mcp_tool`) |
| **Docker Remote Deploy MCP** | Built-in [tools/docker-deploy-mcp.mjs](tools/docker-deploy-mcp.mjs) lets an authorized DevOps agent stage artifacts byte-for-byte, deploy via Docker Compose, and verify HTTP endpoints while keeping SSH credentials isolated in gitignored `data/deploy-targets.json` (`0600`) → [DOCKER_DEPLOY_MCP.md](docs/DOCKER_DEPLOY_MCP.md) |

> Squads, Skills, MCP servers, task labels, and custom properties all support atomic cascading deletion with audit records.

### 5. Sandboxed Runs, Shared Project Space & Three-Tier Budgets

- **Three-Way Deliverable Review**: Runs execute in isolated `data/workspaces/<run-id>` folders with read-only `.office-inputs/` snapshots; files under `deliverables/` enter **Pending Publication** for baseline/current/draft diffing and conflict interception (≤ 16 MiB per file; ≤ 100 files / 128 MiB per project).
- **HR, Finance & Budgets**: Read-only **HR** can hire new read-only staff via company tools; **Finance** inspects the ledger and adjusts allowances within the company budget; pre-run reservations enforce **Company → Squad → Staff** limits.

---

## Architecture

```mermaid
flowchart LR
  UI["Browser Workspace / 3D Office (public/)"]
  API["HTTP & SSE Server (src/server.js)"]
  DB["Local SQLite Store (src/store.js)"]
  SCHED["Scheduler Queue (src/scheduler.js)"]
  RUN["Local Runtimes (Codex / Pi / Antigravity / Claude / OpenCode / WorkBuddy / DeepSeek)"]
  EXT["Scoped Extensions (Feishu / GitHub / MCP / Remote Docker)"]

  UI -- "HTTP actions & image uploads" --> API
  API -- "Atomic transactions" --> DB
  DB -- "SSE live stream" --> UI
  DB -- "run.queued" --> SCHED
  SCHED -- "Isolated cwd + .office-inputs" --> RUN
  RUN -- "Allowlisted bridge tools" --> EXT
  RUN -- "Normalized events & token usage" --> DB
```

### Repository Layout

| Directory | Role |
| --- | --- |
| `src/` | Node.js ESM backend (HTTP/SSE, SQLite, scheduler, comment images, runtime adapters, 3D layout persistence, GitHub/Feishu/MCP/Skills/collector) |
| `public/` | Workspace web app (Three.js 3D engine, magnetic from-scratch builder, A\* pathfinder, task/comment/settings UI) |
| `apogee/` | Product landing site, interactive 3D demo & usage guide (React + Vite + Tailwind) |
| `collector/` | Standalone remote collector & read-only CLI (`symbio` / `symbio-agent-collector`) |
| `tools/` | Scoped local MCP servers ready for agent binding (e.g., `docker-deploy-mcp.mjs`) |
| `docs/` | Deployment, runtime onboarding, integration, and security guides |
| `test/` | Node built-in test runner suite |

### Build & Test

```sh
npm run typecheck
npm run build
npm test
```

> Suisse typography on the landing page is provided by [OnlineWebFonts](https://www.onlinewebfonts.com/fonts).

---

## Documentation

| Guide | Topic |
| --- | --- |
| [Deployment & Operations (ZH)](docs/DEPLOYMENT.md) | Daemon setup (`systemd` / `launchd`), reverse proxy, upgrades, backup & recovery |
| [Agent Onboarding (ZH)](docs/AGENT_ONBOARDING.md) | Runtime discovery, connecting runners, and binding agent profiles |
| [Managed Runtimes (ZH)](docs/MANAGED_RUNTIMES.md) | Credentials, capabilities, and boundaries across all 7 managed local runtimes |
| [Antigravity Runtime (ZH)](docs/ANTIGRAVITY_RUNTIME.md) | `agy acp` setup, login, proxy, sandbox rules, and MCP troubleshooting |
| [Docker Deploy MCP (ZH)](docs/DOCKER_DEPLOY_MCP.md) | Granting a DevOps agent scoped remote Docker Compose deployment & smoke testing |
| [Feishu Integration (ZH)](docs/FEISHU_INTEGRATION.md) | Per-agent Feishu bot setup, long connections, allowlists, and proactive push toggles |
| [GitHub Integration (ZH)](docs/GITHUB_INTEGRATION.md) | Local `gh` binding, repo-scoped grants, and audit logging |
| [Remote Collector Guide (ZH)](docs/REMOTE_COLLECTOR_GUIDE.md) | `symbio` CLI setup, SSH tunnels, pairing, and queries (also [collector/README.md](collector/README.md)) |
| [Development Squad Guide (ZH)](docs/DEVELOPMENT_SQUAD.md) | Default 5-agent engineering squad roles, deliverables, and collaboration workflow |
