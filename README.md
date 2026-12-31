# 企微助手桥 · WeCom Agent Bridge

将 Orca 智能体接入企业微信智能机器人，在单聊和群聊中完成问答、任务协作与受控文件交付。当前版本 **0.2.1**，项目标识 `wecom-agent-bridge`，由 **cyrin.zhou** 维护。

![企微助手桥：连接企业微信与 AI 助手，支持三种消息模式与安全文件交付；面板均为演示数据](assets/cover.png)

本项目基于 [congqiu/orca-wecom-bot](https://github.com/congqiu/orca-wecom-bot) 演进，保留 Apache-2.0 许可证及上游归属，详见 [NOTICE](NOTICE) 和 [LICENSE](LICENSE)。本次交付为本地提交和本地导入包，不包含远端推送或插件市场发布。

## 功能

- 扫码连接或手动配置企业微信机器人；每个 Orca Bot 独立通道、成员白名单、会话与连接状态。
- 可选开启“自动放行所有人”：首次发言的企微成员会直接通过权限检查，并自动记录到该通道成员列表；关闭后继续按原白名单规则执行。
- 对外/群助手、个人分身、单次问答三种会话模式；保持原有成员授权边界。
- 三种消息交付模式：仅最终结果（默认）、发送过程消息、实时进度且完成后覆盖为结果。私有推理和工具原始日志均不转发。
- 接收图片、文件、语音及引用追问；通过显式授权目录交付本机文件。未配置目录时全部禁止，包括 owner。
- 可选 `wecom_notify` MCP 主动通知与异步任务回报。正常企微对话无需挂载 MCP。
- 中文响应式配置面板，展示通道状态，提供目录编辑、保存/错误反馈、未保存修改提醒与危险操作确认。

## 面板预览

以下图片取自当前面板真实渲染的**离线预览**，全部身份、连接状态及目录输入均为演示数据，不表示已连接真实企业微信。目录示例尚未授权，正常通道仍须由主人明确保存。

![配置总览：演示通道、成员权限、三种消息模式，附件默认禁止](assets/panel-overview.png)

![交付设置：实时进度完成后保留结果、授权目录输入与保存状态](assets/panel-delivery.png)

插件 manifest 使用官方 `icon`、`cover`、`screenshots`、`description`、`author.name` 字段；没有自定义长描述字段。图片规格、归属、生成步骤及本地展示限制见 [预览资源说明](docs/PREVIEW-ASSETS.md)。

## 本地安装

要求 Orca Desktop >= 1.4.248，Node.js >= 22。在源码目录执行：

```powershell
npm run check
npm test
node scripts/package-local.mjs
```

将输出包解压后，对其中 `current/plugin` 执行 `orca plugin validate <目录> --json`、`orca plugin inspect <目录> --json`。官方支持 `orca plugin install <目录> --json`；代码插件会返回审批指纹，审核权限后按它返回的确切命令完成导入。此仓库的检查和打包不会操作在线插件。

本地身份为 **`local.wecom-agent-bridge`**，与原 **`congqiu.wecom-bot`** 分离，不会自动继承旧绑定或凭据。迁移时先停止旧通道再绑定同一 BotID，避免冲突；无需卸载旧插件。卸载会删除该插件的数据，不能用来代替禁用。详细步骤及回退见 [安装说明](docs/LOCAL-INSTALL.md) 和 [迁移说明](docs/MIGRATION.md)。

## 配置面板

从「企微助手桥：打开配置面板」命令进入，在目标通道点击「机器人设置」。

| 设置 | 作用 |
| --- | --- |
| 对话模式 | 对外/群助手隔离各人各群；个人分身仅显式 owner 单聊共用主聊天；单次问答每轮清空 |
| 过程消息模式 | 每通道 `progressMode`，默认 `final_only`；`replace` 在协议有效窗口内覆盖同一气泡 |
| 附件授权目录 | 每通道 `outboundAllowedRoots`，每行一个已存在绝对目录，最多 16 个；空值禁止全部本机附件 |
| 默认主动推送目标 | 可选 `single:userid` 或 `group:chatid`，不替代成员权限和业务授权 |
| 成员白名单/本人标记 | 决定入站访问和个人分身权限；授权文件夹不会增加成员 |
| 自动放行所有人 | 每通道 `allowAllUsers`（面板中“自动放行所有人”）；开启后自动放行并记录首次发言成员，关闭后恢复白名单判定 |

`E:/exports` 仅为输入示例，不是默认授权。由主人设置业务所需最小目录，导出写入该目录下独立任务子目录，再交付当前请求或明确指定的会话。已获主人预授权的业务导出无需逐次确认，但插件不能替代数据源权限或 Bot 的 SOUL 策略。

目录限制对 owner、单聊、群聊、单/多文件、图片、`/send`、异步回报与 MCP 一致生效。敏感系统/凭据/宿主配置黑名单优先，保留 realpath、符号链接/junction、硬链接、目录穿越、相似前缀和 Windows ADS 防护，单文件上限 20 MiB。服务端收到无效目录配置会撤销旧目录授权并显示错误，修正后须重新保存；面板能先识别的格式错误会阻止提交并保留已保存配置。不得将秘密复制进授权目录，路径检查不能识别所有文件内容。

## 消息与命令

`replace` 使用同一 `req_id` / `stream.id` 刷新当前公开进度，完成后用最终全文覆盖并 `finish=true`。约 9 分钟、断线、更新失败或超长结果时会明确降级；可能保留提示或分段消息。必要确认问题及附件单独保留，不能保证任何情况下都只有一个气泡。上游无阶段元数据时只能在轮次完成后取末条公开答复，完整限制见 [消息交付](RESULT-DELIVERY.md) 及 [协议证据](docs/STREAM-PROTOCOL.md)。

企微端支持 `/help`、`/stop`、`/new`、`/once`；`/ps` 和 `/send` 仍仅限个人分身模式下明确标记的 owner 单聊。附件标记保留 `[[wecom:file:/绝对路径]]`，MCP 工具名保持 `wecom_notify`，迁移后从新面板重新挂载正确入口。

## 开发与归属

零第三方 npm 运行依赖，`npm run check` 检查 ESM 与面板脚本语法，`npm test` 使用临时目录和模拟网关执行安全与交付回归，不发送真实企微消息。打包只包含明确允许的源码、面板、测试与文档，不收集 `.git`、缓存、凭据、用户配置或业务文件。变更记录见 [LOCAL-CHANGES](docs/LOCAL-CHANGES.md)。

保留上游致谢：[FantDing/WeBot](https://github.com/FantDing/WeBot)，以及扫码建连协议参考 [WeComTeam/wecom-cli](https://github.com/WeComTeam/wecom-cli)。
