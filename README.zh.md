# dsh-plugin-personalization-dafeiyu

[English](README.md) | 简体中文

![无文字示意图：左侧是叠放的三张人设预设卡片，选中的预设连接到右侧系统提示词卡片末尾的高亮区块，前面的提示词区块保持锁定以便复用缓存](docs/preview.svg)

一个轻量、原生风格的 **DeepSeek Harness（`dsh`）** 个性化插件，用于**选择助手要记住的内容及其回复方式**——支持**多套人设预设下拉切换**、**主对话 / 全局生效范围选择**，并从架构上保护 **KV Cache** 命中率。

## 特性

- **原生设置页（`设置 → 个性化`）**：使用宿主设置壳、现行 `--dsw-alias-*` 主题 token、双语界面与独立侧栏图标；运行时零外部依赖、无需构建。
- **多套人设预设管理**：支持下拉快速切换、新建、重命名、复制、删除预设；所有修改先进入草稿，点击保存后统一原子生效。只剩一个预设时会禁用删除按钮。
- **生效范围可控（`仅主对话` / `全局（含子代理）`）**
  - **仅主对话（默认）**：只对主对话生效（`session.header.origin !== 'subagent'`），委派出的子代理保持干净的可复用缓存前缀与任务专注度；侧边会话、rewind 会话仍视为主对话并正常注入。
  - **全局（含子代理）**：对主对话以及委派出的所有子代理统一生效。
- **不破坏 KV Cache 的注入设计**
  - 通过 `ctx.systemPrompt.section()` 挂在系统提示词尾部；顺序取运行时的 `ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 50`（无法取得时回退 `10250`），位于内置身份、工具策略与部署后缀之后。修改或切换人设不会改动前面的内置系统提示词 section；实际缓存复用仍取决于模型提供方与适配器是否保留该前缀。
  - 全部用户配置字段均为 `.volatile()` 热更新字段并实时读取。保存后由系统提示词的 append-only delta 机制在**下一次模型请求**生效，无需重启 DSH，也不改写既有对话历史。
  - 固定开启 `interpolate: false`，`{{花括号}}`、`【PERSONA_CONFIG】`、Markdown、代码片段均按字面量保留，不会触发模板变量错误。
- **准确的变更通知**：替换通知会告诉模型遵循下方的最新指令；当开关关闭或指令被清空、下方没有指令时，通知会明确说明先前的个性化指令不再适用，不会把它误称为“新的指令”。卸载插件时会发送停用通知。
- **安全的草稿编辑**：当 Host 发布新修订时，本地尚未保存的草稿会被保留；保存时使用**开始编辑前读到的修订号**作为栅栏，因此并发修改会收到失败提示，而不会被旧草稿静默覆盖。点击**放弃更改**可载入最新 Host 配置。保存进行中会禁用所有可编辑入口；焦点位于个性化页面内时，按 `Ctrl+S` / `Cmd+S` 可保存。
- **可访问性与唯一 DOM id**：原生按钮、`role="switch"` 与 `aria-checked`、带标签且支持方向键与 roving tab stop 的单选组、带标签的文本域与可见焦点环，并通过 `useId()` 为每个实例生成唯一 id。
- **与 `AGENTS.md` 和平共存**：不修改全局或项目级 `AGENTS.md`。
- **本机存储、数据流可预期**：预设仅保存在你的 DSH profile 中；生效指令会作为系统提示词的一部分发送给你配置的模型提供方，插件本身不发起任何额外网络请求。

## 环境要求

要求 **DeepSeek Harness `>= 0.3.0-rc.2`**（`engines.dsh: "^0.3.0-rc.2"`），已按 DSH `0.3.0-rc.2` 验证。

## 安装方式

### 方式一：在 DSH 桌面端从 GitHub 直接安装

1. 打开 DeepSeek Harness 桌面端。
2. 进入 **插件（Plugins）** → **添加插件（Add plugin）**。
3. 输入仓库地址：
   ```text
   github:DBSoH/dsh-plugin-personalization-dafeiyu
   ```
4. 如未自动启用，请启用插件，然后在 **设置** 中确认出现 **个性化** 页面。

### 方式二：通过 DSH CLI 安装

请使用实际运行的 profile（桌面端默认是 `desktop`，其他 profile 请替换名称）：

```bash
dsh plugin --profile desktop add github:DBSoH/dsh-plugin-personalization-dafeiyu
```

### 方式三：使用 Release 打包成品（`.tgz`）离线/直接安装

前往 [GitHub Releases](https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu/releases) 下载 `dsh-plugin-personalization-dafeiyu-0.2.0.tgz`，在 **插件 → 添加插件** 中选择该 `.tgz` 压缩包，或执行：

```bash
dsh plugin --profile desktop add ./dsh-plugin-personalization-dafeiyu-0.2.0.tgz
```

### 方式四：从本地目录安装

克隆本仓库后，在 **插件 → 添加插件** 中直接选择本地目录即可，或执行：

```bash
dsh plugin --profile desktop add /你的绝对路径/dsh-plugin-personalization-dafeiyu
```

## 在插件页面直接获取更新

本仓库自带一份 DSH 插件索引。只要插件是从这份索引安装的，之后就可以直接在插件页面更新，无需复制文件或执行 CLI：

1. 打开 **插件 → 发现**。如果没有“发现”标签，请先在 **实验性插件** 中启用 **自定义插件索引**。
2. 打开索引菜单，选择 **管理索引源…**，添加：

   ```text
   https://raw.githubusercontent.com/DBSoH/dsh-plugin-personalization-dafeiyu/main/plugin-index.json
   ```

3. 选择 **大肥鱼个性化插件更新** 索引，打开 **个性化**，点击 **安装**。索引会固定到一个确切的 Git 提交。
4. 发布新版本后，**发现** 页的卡片会显示 **有新版本** 与 **更新** 按钮，详情页也会列出可安装的版本。点击 **更新** 并确认，就会替换为该版本的固定 Git 提交；已保存的预设和 DSH 配置保持不变。

只有通过这份索引的固定 Git 提交安装的副本才能从索引更新；本地目录、本地 link、tarball 或分支安装属于其他来源，不会出现更新按钮。若将来把同一插件发布到 npm 并从 npm 安装，**已安装** 页面的详情里也会出现 **版本** 区域与更新入口。

维护者发版步骤：修改版本号并提交、推送代码，然后运行 `npm run build:index`，提交 `plugin-index.json` 并推送。旧版本会保留在索引中，仍可安装或回滚。

## 使用方法

1. 打开 DeepSeek Harness 的 **设置（Settings）**，点击左侧导航栏中的 **个性化**。也可以从 **插件** 页面中本插件的条目进入同一个设置页。
2. 按需开关 **启用个性化指令**。关闭后仅停止后续注入，已保存的预设仍会保留。
3. 在 **生效范围** 中选择 **仅主对话** 或 **全局（含子代理）**。
4. 在 **人设预设** 下拉框中切换预设，或使用右侧按钮新建、重命名、复制、删除预设；使用 **清空当前** 可清空当前预设的指令文本。
5. 在 **自定义指令** 文本框中编辑内容，然后点击 **保存**，或在焦点位于个性化页面内时按 `Ctrl+S` / `Cmd+S`。更改会在下一次模型请求时生效。

## 配置项说明

插件行标识为 `personalization-dafeiyu`。所有用户字段都是热更新（`.volatile()`）字段，可在 **设置 → 个性化** 中直接可视化修改（也可在 profile 的 `cordis.patch.yml` 中配置）：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | 是否启用个性化指令注入 |
| `scope` | `'main-only' \| 'global'` | `'main-only'` | 生效范围：仅主对话或全局（含子代理） |
| `activePresetId` | `string` | `'default'` | 当前激活的预设 ID |
| `presets` | `Array<{ id, name, instructions }>` | `[{ id: 'default', name: '默认预设', instructions: '' }]` | 已保存的人设预设列表；指令文本按字面量注入 |

## 行为说明与限制

- 既有对话历史里可能仍保留先前的系统提示词消息。当个性化内容变为不同文本（包括清空或关闭开关）时，DSH 会追加一条替换通知与当前 section 文本；如果关闭或为空，通知会告诉模型先前的个性化指令不再适用。卸载插件时会向曾接收过该 section 的会话发送停用通知。
- **仅主对话** 范围判断 `session.header.origin === 'subagent'`；fork / rewind / 侧边主会话仍会收到预设。
- 设置界面与展示元数据提供简体中文与英文；其他界面语言会沿宿主语言链回退到英文。
- 校验失败或并发冲突时，你的草稿会被保留。失败提示会建议先点击**放弃更改**载入最新配置再重新编辑；传输层临时错误可直接用**保存**重试。

## 开发与打包

本插件无需构建步骤或运行时 npm 依赖。测试使用 Node.js 内置测试运行器及 hook 能力（需要 Node.js 22.15+）：

```bash
# 运行单元测试、Host API、Client 交互与元数据校验
npm test

# 在版本提交后刷新 plugin-index.json（固定 HEAD，供「发现」页更新）
npm run build:index

# 生成可供 DSH 直接安装的 .tgz 打包成品
npm pack
```

## 开源协议

基于 [MIT License](LICENSE) 开源 © 2026 DBSoH
