# 本地维护版变更

## 0.2.2

- Add optional allow-all mode: first-time senders pass the permission check and their userid is recorded in the channel member list.
- The panel, snapshot, persistence, and inbound card callbacks support the mode; the existing allowlist behavior remains unchanged when it is off.

## 0.2.1

- 使用官方 manifest 图标、封面、截图、简介和作者字段，新增原创桥形图标与实际面板的离线演示截图。
- README 展示图文功能介绍；明确演示数据、不代表真实连接，以及图片格式和本地导入展示限制。
- 源码包收录 assets 下静态图片，校验图片尺寸、资源路径与 README 相对链接；截图脚本不访问在线插件。
- 运行功能、成员授权、附件安全规则和三种消息模式保持原有行为。

## 0.2.0

维护者：cyrin.zhou。基于 congqiu/orca-wecom-bot 与本地既有功能演进，不宣称上游实现为原创；许可证与归属见 [NOTICE](../NOTICE)。

- 新产品名称企微助手桥 / WeCom Agent Bridge，独立 `local.wecom-agent-bridge` 身份、运行目录及全新本地 Git 历史；不附带远端地址。
- 保留单通道附件目录显式授权、空配置默认拒绝、owner 同约束、敏感路径/realpath/链接/20 MiB 检查及入口一致性。
- 保留仅最终结果、公开过程消息、同气泡进度最终覆盖三种模式与协议边界处理，不转发私有推理或原始工具日志。
- 面板使用中文响应式卡片、清晰状态/分区、键盘操作、未保存修改保护、保存中/成功/错误反馈和危险操作确认。
- 更新安装、数据迁移、归属、回退与测试文档；可生成不含凭据、缓存、用户配置或业务文件的本地源码包。

修改仅发生于新源码目录，未安装、卸载、重启或替换在线插件。检查/打包不代表线上已生效。模式与上游事件能力限制见 [RESULT-DELIVERY](../RESULT-DELIVERY.md)。
