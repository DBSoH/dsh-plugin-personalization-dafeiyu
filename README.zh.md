# dsh-plugin-personalization-dafeiyu

[English](README.md) | 简体中文

一个轻量、原生风格的 **DeepSeek Harness（`dsh`）** 个性化插件，用于**选择助手要记住的内容及其回复方式**——支持**多套人设预设下拉切换**、**主对话 / 全局生效范围选择**，并从架构上保护 **KV Cache** 命中率。

## 特性

- **原生设置页（`设置 → 个性化`）**：直接挂载到 DSH 设置弹窗左侧导航栏，完全使用 DSH 原生主题变量，自动适配深色/浅色主题，零外部依赖。
- **多套人设预设管理**：支持下拉快速切换、新建、重命名、复制、删除预设；切换预设时保留未保存草稿，统一保存原子生效。
- **生效范围可控（`仅主对话` / `全局（含子代理）`）**：
  - **仅主对话（默认）**：精确识别 `session.header.origin === 'subagent'` 并跳过子代理（不影响 rewind/fork 等主会话分支），让后台子代理保持干净的可复用缓存前缀与任务专注度。
  - **全局（含子代理）**：对主对话及所有子代理统一注入当前人设。
- **不破坏 KV Cache 的注入设计**：
  - 通过 `ctx.systemPrompt.section` 挂载在系统提示词尾部（**`order: 10250`**，位于所有内置身份、工具策略与部署后缀之后），修改或切换人设**不会破坏**前面数千 token 的内置系统指令前缀缓存。
  - 全部配置采用 `.volatile()` 热更新字段，保存后通过 DSH 原生 append-only delta 机制在**下一轮对话即时生效**，无需重启 DSH，也不破坏已有对话历史前缀缓存。
  - 固定开启 `interpolate: false`，任意 `{{花括号}}`、`【PERSONA_CONFIG】`、Markdown 或代码片段均按字面量保留，不会触发模板变量报错。
- **与 `AGENTS.md` 和平共存**：不修改 `$DSH_HOME/AGENTS.md` 或项目级 `AGENTS.md`。

## 安装方式

要求 **DeepSeek Harness `>= 0.3.0-rc.1`**（`engines.dsh: "^0.3.0-rc.1"`）。

### 方式一：在 DSH 桌面端从 GitHub 直接安装

1. 打开 DeepSeek Harness 桌面端。
2. 进入 **插件（Plugins）** → **添加插件（Add plugin）**。
3. 输入仓库地址：
   ```text
   github:DBSoH/dsh-plugin-personalization-dafeiyu
   ```
4. 安装完成后确认启用即可。

### 方式二：通过 DSH CLI 安装

```bash
dsh plugin add github:DBSoH/dsh-plugin-personalization-dafeiyu
```

### 方式三：使用 Release 打包成品（`.tgz`）离线/直接安装

前往 [GitHub Releases](https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu/releases) 下载 `dsh-plugin-personalization-dafeiyu-<version>.tgz`，在 **插件 → 添加插件** 中选择该 `.tgz` 压缩包，或执行：

```bash
dsh plugin add ./dsh-plugin-personalization-dafeiyu-0.1.0.tgz
```

### 方式四：从本地目录安装

克隆本仓库后，在 **插件 → 添加插件** 中直接选择本地目录即可，或执行：

```bash
dsh plugin add /你的绝对路径/dsh-plugin-personalization-dafeiyu
```

## 使用方法

1. 打开 DeepSeek Harness 的 **设置（Settings）**，点击左侧导航栏中的 **个性化**。
2. 按需开关 **启用个性化指令**（关闭后仅停止注入，不会删除已保存的预设）。
3. 在 **生效范围** 中选择 **仅主对话** 或 **全局（含子代理）**。
4. 在 **人设预设** 下拉框中切换预设，或通过右侧按钮新建、重命名、复制、删除预设。
5. 在文本框中编辑需要助手记住的内容与回复方式，点击 **保存**（或按 `Ctrl+S` / `Cmd+S`），下一轮对话立即生效。

## 配置项说明

插件行标识为 `personalization-dafeiyu`，所有字段均为热更新（`.volatile()`），可在设置页中直接可视化修改：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | 是否启用个性化指令注入 |
| `scope` | `'main-only' \| 'global'` | `'main-only'` | 生效范围：仅主对话或全局（含子代理） |
| `activePresetId` | `string` | `'default'` | 当前激活的预设 ID |
| `presets` | `Array<{ id, name, instructions }>` | `[{ id: 'default', name: '默认预设', instructions: '' }]` | 已保存的人设预设列表 |

## 开发与打包

本插件零外部依赖、无需构建步骤：

```bash
# 运行单元测试与插件清单校验
npm test

# 生成可供 DSH 直接安装的 .tgz 打包成品
npm pack
```

## 开源协议

基于 [MIT License](LICENSE) 开源 © 2026 DBSoH
