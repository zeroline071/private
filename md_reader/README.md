# Markdown Reader（md 阅读器）

> **说明：本项目由 AI 生成（AI-generated）。** 作者：acupofbottle。代码、文档与样式均在 AI 编码助手协助下完成。

Windows 桌面 Markdown 阅读器：**可视化、易读**。支持目录大纲、代码高亮、数学公式、流程图，以及明暗主题、字号调整、编辑+实时预览。可把 `.md` / `.markdown` 设为默认打开方式。

> 技术形态：本地 Node 服务 + 系统 Edge/Chrome 的「无地址栏应用窗口（`--app`）」打开，观感接近独立应用，稳定轻量，不依赖 Electron。

## 快速开始

运行时只依赖 **Node.js** 和系统自带的 **Edge/Chrome**，**无需 `npm install`**（前端库已预构建在 `renderer/vendor/`）。

1. 确认已安装 Node.js（`node -v` 能输出版本）。
2. 双击 `launch.vbs`（或 `启动 Markdown Reader.bat`）启动。
3. （可选）双击 `安装文件关联.bat`，把 `.md` / `.markdown` 设为默认用本阅读器打开。


## 功能

- **渲染**：标题、列表、任务列表、表格、引用、图片、链接、代码块
- **代码高亮**：highlight.js（GitHub 亮/暗配色随主题切换）
- **数学公式**：KaTeX（行内 `$...$`，块级 `$$...$$`）
- **流程图**：Mermaid（```mermaid 代码块）
- **目录大纲**：左侧下部标题大纲，点击跳转、滚动高亮当前章节
- **文件夹浏览**：左侧上部为**资源管理器式树形文件浏览器**——点文件夹展开/折叠（▶/▾）逐层浏览，点击文件直接阅读；📂 弹出**系统原生选目录对话框**作为根；路径可直接粘贴回车；支持筛选（仅 Markdown / 全文件 / 指定扩展名如 `c,cpp,py`）；左侧上下两块可**拖动分隔条**自由调整比例
- **主题**：亮色 / 暗色一键切换（Ctrl+T）
- **字号**：增大/减小阅读字号
- **编辑 + 实时预览**：多种布局切换（见下）
- **布局切换**（工具栏「布局 ▾」或 Ctrl+E 循环）：仅渲染 / 仅源码 / 左右分栏 / 上下分栏；分栏可拖中间分隔条调比例，也可选 7:3、5:5、3:7
- **拖拽打开**：把 md 文件拖到应用窗口里即可直接渲染阅读
- **文件关联**：双击 `.md` / `.markdown` 用本阅读器打开

## 运行与打开

- **双击 `launch.vbs`**（推荐，后台起服务并打开应用窗口）
- 或双击 `启动 Markdown Reader.bat`
- **打开某个文件**：直接**双击已关联的 md 文件**，或把 md 文件**拖到应用窗口里**，或用「打开」按钮
- 拖到浏览器/Edge 窗口里看到的是源码——那是浏览器自己的行为；要"拖入即阅读"，请拖到**本应用窗口**内
- 手动：在目录里 `node server.js`，浏览器访问 `http://127.0.0.1:38999/`

## 设为默认打开方式

双击 **`安装文件关联.bat`**（写当前用户 HKCU，通常无需管理员）。

或命令行：
```
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-association.ps1
```
卸载：
```
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-association.ps1 -Uninstall
```

> 关联写在 `HKEY_CURRENT_USER\Software\Classes`，只影响当前用户。
> 若未立即生效，注销一次或重启资源管理器 Explorer。

## 目录结构

```
md_reader/
├── server.js               本地 HTTP 服务（静态资源 + 文件读写 API + 拉起 Edge 应用窗口）
├── renderer/
│   ├── index.html          界面骨架
│   ├── styles.css          亮/暗主题样式
│   ├── app.js              渲染、大纲、主题、编辑预览逻辑
│   ├── http-api.js         用 HTTP 实现 window.mdReader（替代 Electron preload）
│   └── vendor/             marked / highlight.js / KaTeX / Mermaid / DOMPurify
├── assets/                 图标（md.ico / md.png）
├── launch.vbs              静默启动器（起服务 + 打开应用窗口）
├── 启动 Markdown Reader.bat 启动器（调用 launch.vbs；也便于排查）
├── install-association.ps1 文件关联安装/卸载
├── 安装文件关联.bat        双击安装关联
├── sample/demo.md          示例文档
└── _test/                  渲染冒烟测试（jsdom，含 HTTP 端到端）
```

## 开发说明

- **运行无需 `npm install`**：`server.js` 只用 Node 内置模块；前端库已在 `renderer/vendor/` 预构建。
- 如需重新构建前端 vendor（可选，开发者用）：`npm install` 后按需重新打包；`esbuild`/`jsdom` 仅用于构建与测试。
- 冒烟测试：
  - `node _test/smoke.cjs`（本地文件加载渲染）
  - 先在目录 `set MD_READER_NO_BROWSER=1 && node server.js`，再 `node _test/http-smoke.cjs http://127.0.0.1:38999/ <demo.md 绝对路径>`（HTTP 端到端）
- 技术栈：Node（本地服务）+ marked + highlight.js + KaTeX + Mermaid + DOMPurify，前端在系统 Edge/Chrome 的 app 模式运行。
- 样式取自 DeepSeek Harness（DSH）的 Markdown 设计语言（`renderer/vendor/dsh-*.css`）。

## 免责

本项目由 **AI 生成**，仅供学习与个人使用；请自行评估风险。
