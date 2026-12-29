# 图标、预览与插件描述

企微助手桥 0.2.1，维护者 cyrin.zhou。图片仅包含原创几何图案和本项目面板，没有使用企业微信或其他产品的商标图形。界面截图来自当前 `ui/panel.html` 离线预览；全部 Bot 名称、userid、群、连接状态和路径输入均为演示，不含真实凭据或业务数据。截图中的 `E:/exports` 是未保存输入示例，不表示默认授权。

## 官方字段与规格

核查依据为[官方 manifest v2 schema](https://raw.githubusercontent.com/stablyai/orca/main/docs/schemas/plugins/orca-plugin.v2.schema.json)，并与本机 Orca `out/shared/plugins/images/plugin-image-fields.js`、`plugin-image-format.js`、`catalog/plugin-detail-fields.js` 和实际 `plugin validate` 核对。

| 字段 | 实际配置 | 官方规格及作用 |
| --- | --- | --- |
| `icon` | `assets/icon.png` | 插件名称旁的方形静态 PNG/WebP；至少 128×128、≤256 KiB；本图 256×256 |
| `cover.path` / `cover.alt` | `assets/cover.png` 与中文替代文本 | 插件页顶部封面；静态 PNG/JPEG/WebP，至少 800×500、≤1 MiB；本图 1600×1000 |
| `screenshots[].path/alt/caption` | 两张面板 PNG、中文替代文本及图注 | 插件页截图，最多 6 张；每张至少 1280×800、≤1.5 MiB；本图均 1600×1000 |
| `description` | 连接、消息模式和目录安全的简短说明 | 插件列表简介，最多 4096 字符 |
| `author.name` | `cyrin.zhou` | 维护者显示名，无虚构主页或邮箱 |

所有图像合计不超过 8 MiB，单边上限 4096 像素；相对路径须位于插件内部，不得使用 `..` 等逃逸路径。封面/截图字段自 Orca 1.4.245 起支持，本项目最低版本仍为 1.4.248。manifest 未声明 `theme`，不限制截图只在亮色/暗色主题显示。

官方 schema 没有 `longDescription`、`previewImage`、`readme` 这样的 manifest 字段，本项目没有添加它们。详细介绍放在 README，使用相对图片路径；本机实现的仓库 README 链接针对可信 GitHub/GitLab 仓库及 release commit，本项目无远端，不能保证本地导入时详情页直接展示完整 README。图标/封面/截图属于官方支持的插件页资源，但本任务未安装在线实例，不将通过离线校验等同于已实测在线详情页。

## 文件与复现

- `assets/icon.svg`：可编辑的原创桥形/对话几何图案；manifest 使用兼容格式 `icon.png`，不直接引用 SVG。
- `assets/icon.png`：256×256，无第三方 logo。
- `assets/cover.png`：1600×1000，功能概要与当前面板截图合成。源布局是 `scripts/preview-artwork.html`。
- `assets/panel-overview.png`：1600×1000，通道与成员概览、默认禁止附件、消息模式。
- `assets/panel-delivery.png`：1600×1000，第三种消息模式、授权目录输入、未保存状态。

在仓库目录用已核实的 Orca 可执行文件运行：

```powershell
node scripts/capture-preview.mjs 'C:/path/to/orca.exe'
```

脚本仅打开本地 HTML 的独立浏览器页、设置离线表单、截图，不安装或启动插件，不调用企业微信。Orca 内置浏览器阻止本地页面直接加载相邻文件时，脚本将已知 assets 图片分块注入预览页供渲染，不改变插件配置。生成的 PNG 无 EXIF、凭据或用户配置。编辑 HTML 重新截图后执行 `npm run check`、`npm test` 和官方 `orca plugin validate`。

`scripts/package-local.mjs` 明确收录 assets 静态图片，仍排除凭据、缓存、用户配置、业务文件及目录链接。源码 ZIP 先解压，再将其中 `current/plugin` 作为官方导入目标。校验资源并不向市场发布，也不创建远端；现有安装保持不变。迁移和回退见 [LOCAL-INSTALL](LOCAL-INSTALL.md)。

原创素材与代码按项目 Apache-2.0 许可证提供，上游归属和第三方声明继续保留在 [NOTICE](../NOTICE)。
