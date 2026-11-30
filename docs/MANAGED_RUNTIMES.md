# 本机客户端任务执行

Symbio 服务启动已安装的客户端，为每个任务创建新会话。模型登录、端点和推理请求由客户端管理。远程 `symbio` 采集器继续上报安装、进程和在线状态，支持在授权范围内查询任务。

| 运行器 | 调用方式 | 客户端准备 |
| --- | --- | --- |
| Claude Code | `claude --print`，读取 `stream-json` | 在运行 Symbio 的系统账号下登录 Claude Code。需要支持 `--restricted` 的客户端。可用 `OFFICE_CLAUDE_BIN` 指定路径。 |
| OpenCode | `opencode acp` | 用 `opencode auth login` 登录。模型可填 `provider/model`。可用 `OFFICE_OPENCODE_BIN` 指定路径。 |
| WorkBuddy | 本机 `codebuddy --print`，读取 `stream-json` | 优先发现独立 CodeBuddy CLI，也可使用 macOS WorkBuddy 应用包中的 CLI。可用 `OFFICE_WORKBUDDY_BIN` 指定该 CLI 的路径。仅安装桌面启动器且无 CLI 时用于观察。 |
| DeepSeek | `dsh --profile acp` | 安装支持会话级 HTTP MCP 的官方 DeepSeek Harness。npm 版需要 Node.js 24.9 或更新版本。可用 `OFFICE_DEEPSEEK_BIN` 指定路径，`OFFICE_DEEPSEEK_NODE_BIN` 为此客户端单独指定 Node.js。 |

DeepSeek 的模型凭据在 Harness 客户端设置中管理。Symbio 启动独立的 Harness 工作目录，运行时读取客户端凭据文件和客户端 `.env` 中的 DeepSeek 配置。默认读取服务账号下的 `.dsh`，如客户端使用其他目录，可设置 `OFFICE_DEEPSEEK_HOME`。任务执行环境不加载客户端自定义插件。

文件操作通过平台工具，在任务目录内按员工权限执行。共享输入和技能目录只读，交付文件放到 `deliverables/`。使用客户端报告的可见文本、工具事件和用量。DeepSeek Harness ACP 当前可见的上下文占用不计为计费 Token。

1. 在与 Symbio 相同的机器和系统账号安装并登录客户端。
2. 打开 **发现与接入**，点击 **立即扫描本机** 和 **接入运行器**。如需修改服务环境中的可执行文件路径，先重启 Symbio。
3. 打开 **智能体**，绑定本机运行器并保存执行授权。已有旧云端绑定的员工需手动改绑。
4. 创建一条只含测试文本的任务，验证输出。需要文件交付时，再验证文件权限、MCP 和验收流程。

「已接入执行」表示平台已定位可执行客户端。模型账号是否可用，可以在客户端先完成一次对话，再在工作台派发验证。

官方客户端文档：[Claude Code](https://code.claude.com/docs/en/headless)、[OpenCode ACP](https://opencode.ai/docs/cli/acp/)、[CodeBuddy 无头模式](https://cloud.tencent.com/document/product/1831/137040)、[DeepSeek Harness ACP](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/acp/acp)。
