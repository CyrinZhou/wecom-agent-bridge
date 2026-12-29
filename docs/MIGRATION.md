# 身份与兼容性迁移

| 项目 | 原项目 | 企微助手桥 0.2.0 |
| --- | --- | --- |
| 插件 key | `congqiu.wecom-bot`（部分旧本地包为 `local.wecom-bot`） | `local.wecom-agent-bridge` |
| npm/manifest id | `wecom-bot` | `wecom-agent-bridge` |
| 命令与面板 RPC 前缀 | `wecom-bot.*` | `wecom-agent-bridge.*` |
| 默认运行目录 | `~/.orca-wecom-bot` | `~/.wecom-agent-bridge` |
| 运行目录变量 | `ORCA_WECOM_BOT_HOME` | `WECOM_AGENT_BRIDGE_HOME` 优先；旧名仅显式兼容 |
| MCP runtime 变量 | `ORCA_WECOM_BOT_RUNTIME` | `WECOM_AGENT_BRIDGE_RUNTIME` 优先；旧名仅显式兼容 |
| 默认 Bot 变量 | `ORCA_WECOM_NOTIFY_BOT` | `WECOM_AGENT_BRIDGE_NOTIFY_BOT` 优先；旧名仅显式兼容 |
| MCP 工具/挂载名 | `wecom_notify` / `wecom-notify` | 保留，避免破坏调用契约 |
| 附件文本标记 | `[[wecom:file:...]]` | 保留 |
| storage 字段 | `wecomBot.*` | 保留字段语义，但由新 key 隔离存储 |

企业微信 `aibot_*` 协议、内部 `WeComBotService` 导出和已有字段不是产品文案，保留以减少不必要兼容风险。默认新运行目录避免覆盖旧插件的 MCP 描述符；手工设置旧环境变量可能使两者指向同一位置，因此不要并行运行或共享 runtime 文件。

代理兼容开关 `ORCA_WECOM_FORCE_PROXY` 保持原名和行为，既有部署无需因品牌改名改动网络设置。

源码来自原项目当前工作目录的完整源码快照，而非重写原仓库。新目录通过 `git init` 建立独立历史，不继承旧 remote；初始提交使用本机已有 Git 身份，产品维护者元数据独立标为 cyrin.zhou。原目录、历史与产物保留。

执行迁移前阅读 [LOCAL-INSTALL](LOCAL-INSTALL.md)。没有自动凭据复制、跨 key 配置迁移或线上替换。现有第三方自动化若调用旧命令/RPC，需要改为新前缀；MCP 工具名不变，但入口路径必须从新面板重新挂载。
