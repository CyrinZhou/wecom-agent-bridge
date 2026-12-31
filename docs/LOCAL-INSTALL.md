# 本地导入、迁移与回退

本次交付仅准备本地源码和导入包，不执行远端推送或市场发布。版本 0.2.2 的身份是 `local.wecom-agent-bridge`。维护者 cyrin.zhou；上游归属见 [NOTICE](../NOTICE)。不要直接修改已安装插件的内容哈希目录，完整性校验会拒绝被修改的代码。

## 制作和检查

```powershell
npm run check
npm test
node scripts/package-local.mjs
```

产物位于 `dist/wecom-agent-bridge-0.2.2-<时间>/`，包含 `current/plugin`、`current.zip`、`rollback/plugin`、`rollback.zip` 和逐文件 SHA-256 清单 `PACKAGE-INFO.json`。ZIP 需先解压；官方导入目标是其中有 `orca-plugin.json` 的目录。`rollback` 是打包时 Git HEAD 快照；新仓库首次打包时与 `current` 相同，它不是旧 `congqiu.wecom-bot`。原项目目录和其既有包另行保留，不修改。

This 0.2.2 delivery was packaged while Git HEAD contained the 0.2.1 source state, so rollback preserves 0.2.1. The actual baseline is recorded in PACKAGE-INFO.json; later packages can use --baseline-package when an explicit verified baseline is required.

```powershell
orca plugin validate 'E:/path/to/current/plugin' --json
orca plugin inspect 'E:/path/to/current/plugin' --json
orca plugin install 'E:/path/to/current/plugin' --json
```

官方 `install --help` 确认支持本地目录。代码插件会先返回 `approval_required` 和精确指纹，不写入安装；审查身份、权限、文件后，执行返回的 `--approve <fingerprint>` 命令。不要复用旧指纹。检查通过不等于已安装，本次开发任务没有运行安装、卸载或重启。

安装后通过 `orca plugin list --json` 核对新 key 及 `local-path` 来源。保留导入目录不移动，后续该本地安装的更新从其本地来源读取；不能因此宣称禁止了用户手工更换来源。未修改任何全局更新开关，也没有配置市场地址。

## 从旧插件迁移

1. 在旧面板记录非敏感设置：通道名、成员、owner、消息模式、授权目录等，安排正在运行任务完成。
2. 在旧面板断开对应通道，并用官方 `orca plugin disable congqiu.wecom-bot` 禁用旧插件，保留其数据。该命令还会暂停旧插件创建的自动化，重新启用不会自动恢复这些自动化，须单独检查。
3. 审核并导入新包，在新面板扫码或由主人手动绑定机器人；不要同时让两个插件连接同一 BotID。
4. 恢复所需非敏感设置，重新明确配置授权目录。默认空列表禁止附件，`E:/exports` 只是示例。成员白名单须单独恢复。
5. 如用主动通知，从新面板重新挂载 `wecom_notify`，核对新脚本路径与新运行目录。旧 MCP 入口不会自动转向新插件。

不同插件 key 有独立 storage/secrets。没有经核实的官方跨 key 数据迁移命令，不直接复制密文、runtime token 或 `plugins-data`。**卸载会清除插件数据，不是禁用的替代操作**；本任务没有卸载任何插件。更多兼容字段见 [MIGRATION](MIGRATION.md)。

## 回退

新旧 key 并存但不能同时连接同一 BotID。回退到旧插件时先断开新通道、禁用新插件，再启用保留的旧插件；原配置仍由旧插件管理，按原面板恢复连接。回退新插件自己的代码时，先检查 `rollback/plugin` 的版本与 SHA-256，再按同一本地目录审批流程导入；它不负责迁移旧插件数据。不要为回退卸载或清理 `plugins-data`。

本地检查不会验证真实客户端显示或连接状态。安装/切换会产生短暂中断，须在用户安排的窗口实施。
