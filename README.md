# IssueLens

在 GitHub Issue 旁边，给维护者一条有依据的下一步建议。比如项目成员已经索要过最小复现，侧栏会提醒等待。作者补齐材料后，建议随之变成一份可编辑的复测清单。

**Chrome Manifest V3 · 公开仓库只读 · 无需账号、令牌或模型 · 8 个离线回放**

[下载 Chrome 插件](https://github.com/freewhiterain/IssueLens/releases/latest) · [安装与演示](#安装与演示) · [技术方案](./技术方案.md) · [开发文档](./开发文档.md) · [验证记录](./docs/验证记录.md)

## 安装与演示

**直接试用** 时，从 [Releases](https://github.com/freewhiterain/IssueLens/releases/latest) 下载文件名以 `-chrome.zip` 结尾的扩展包，先解压。在 Chrome 打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的目录。清单声明的最低版本为 Chrome 116。

**从源码构建** 时，用 Node.js 24 和 pnpm 11.7.0，在项目根目录执行下列命令。安装时会自动运行 `wxt prepare`。

```sh
pnpm install --frozen-lockfile
pnpm build
```

在扩展管理页加载 `.output/chrome-mv3/`。执行 `pnpm zip` 会重新构建，并生成 `.output/issuelens-0.2.3-chrome.zip`。

1. 打开 [Vue #15120](https://github.com/vuejs/core/issues/15120)，在扩展菜单中点击 **IssueLens**。先对照仓库、编号和已读评论数，再查看建议和引用。已关闭的 Issue 会显示处理记录。
2. 点击 **历史回放**，选「组件更新 · 追问后」，再点右箭头切到「组件更新 · 补充后」。观察同一条报告的建议如何随对话变化。
3. 切到「让常用仓库置顶」，点击 **换一种搜法**。对照 #8183 的相同点与差异，点击 **确认关联并起草**，再展开「对照真实处理」查看历史结局。

回放使用经过精简的历史材料和固定候选。实时查询会读到今天的标题、正文和结案状态。两种模式共用同一套判断规则，结果可能不同。

| 只问缺失的材料 | 追问后收到补充 | 核对相似报告 |
| --- | --- | --- |
| <img src="./docs/missing.png" width="280" alt="双服务端口冲突，询问最小示例和启动配置"> | <img src="./docs/replied.png" width="280" alt="Vue 作者补充材料后生成复测清单"> | <img src="./docs/compare.png" width="237" alt="暗色侧栏中核对报错和依赖版本"> |

## 维护者可以做什么

- **核对讨论**。沿原文链接查看首帖、项目成员提问和作者回复。讨论缺页、作者提到已改首帖但无法确认改动时，先提示人工核对。点类型下拉框可手动纠正分类。
- **判断是否要追问**。缺陷报告会检查复现、步骤、环境、版本和实际表现等信息。展开「报告信息」可按需匹配仓库的 YAML Issue Forms。功能提案优先比较使用场景和希望达到的效果。
- **查找同仓旧单**。在有检索线索且当前动作适用时，自动查一次。可以修改关键词补搜一次。每轮最多读取 20 条，合并去重后展示最多 3 条并列出差异。忽略某项会重新计算建议。
- **编辑后复制**。中英文草稿分开编辑。读取失败或实时内容超过 60 秒时，复制前需成功刷新。刷新会保留手改内容，依据有变时请选择「使用新草稿」或「保留我的编辑」再复制。切换到另一条 Issue 或关闭侧栏会清除本次编辑。扩展不会代发评论、打标签或关闭 Issue。

## 数据范围与限制

| 范围 | 实际行为 |
| --- | --- |
| 页面 | 通过 `activeTab` 和 `sidePanel` 跟随已授权的当前标签页，不注入网页脚本。新标签页看不到内容时，重新点击扩展图标或粘贴完整的 `https://github.com/组织/仓库/issues/编号`。粘贴后进入独立查看，点「当前页」恢复跟随。 |
| GitHub | 只向 `https://api.github.com` 发匿名 GET，搜索时会传入仓库、时间范围和关键词。仅支持公开 Issue。私有仓库、独立部署的企业实例和 Pull Request 不在支持范围。 |
| 读取量 | 评论优先读取第一页和末页，每页最多 100 条。数量不符或缺页时会显示警告。普通读取与搜索分别处理[匿名访问额度](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)，触发限流后可用离线回放。 |
| 本地数据 | 主题、默认草稿语言和模型名写入 `chrome.storage.local`。限流恢复时间存于会话中。正文、评论、检索结果只在侧栏内存中缓存，缓存上限 8 MiB。 |
| 判断边界 | 规则依据 Markdown 结构、关键词和评论角色作出判断，可能漏掉隐含表达、图片中的线索或自定义模板。候选需要维护者核对。GitHub 的关闭原因本身无法给出原单编号。 |

### 可选的本机 AI

核心路径不依赖模型。需要额外整理时，先按 [Ollama 配置说明](https://docs.ollama.com/faq)关闭云功能，将侧栏设置里显示的扩展来源加入 `OLLAMA_ORIGINS`，并在设置填写已安装的本地模型名，默认值为 `qwen3-vl:8b`。

实时模式下展开「用本机 AI 整理」，预览拟发送的摘要、证据片段和适用的基础草稿。复测时还会列出对应来源中的操作步骤、预期与实际结果。程序尝试遮盖常见敏感内容，仍需自行核对预览。点击后才请求本机访问权限，目标固定为 `http://127.0.0.1:11434/api/generate`。

手工编辑只保存在当前工作区。模型返回的草稿与原稿或编辑区内容相同时，侧栏会提示一致并隐藏替换按钮。取消、超时、关键引文缺失或模型不可用时保留规则建议。请对照原文核实模型表述。实测情况见[验证记录](./docs/验证记录.md)。

## 开发与测试

```sh
pnpm dev
pnpm format:check
pnpm typecheck
pnpm test:run
pnpm test:qa
pnpm zip
pnpm exec playwright install chromium
pnpm test:e2e
pnpm test:panel
```

`pnpm dev` 用于日常开发。`pnpm test:qa` 运行 53 项离线专项测试。测试生产扩展时先执行 `pnpm build` 或 `pnpm zip`，再执行浏览器测试。`pnpm test:panel` 用合成材料验证 17 条交互流程，把操作记录和截图写入 `test-results/panel/`。已有 Playwright Chromium 时，可通过环境变量 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定可执行文件。

| 按需执行 | 用途 |
| --- | --- |
| `pnpm test:toolbar` | 在独立 Chromium 实例触发工具栏，调用公开 API，核对原生侧栏、导航和内容清理 |
| `pnpm test:live` | 用两条公开 Issue 验证检索链路，打印各轮命中情况和排名 |
| `pnpm test:review` | 读取 VS Code、GitHub Desktop 和 Vue 的公开讨论，核对检索前的动作、引文和草稿约束 |
| `pnpm test:local` | 用精简样例调用已启动的本机 Ollama，可用 `ISSUELENS_MODEL` 调整模型名 |

[自动检查工作流](./.github/workflows/ci.yml)包含安装、格式检查、类型检查、单元测试、生产打包和离线浏览器测试。公开接口与本机模型测试均为按需执行。

## 代码入口

| 模块 | 主要职责 |
| --- | --- |
| [后台](./entrypoints/background.ts) 与 [侧栏](./entrypoints/sidepanel/) | 打开原生侧栏，管理当前页、独立链接、回放和编辑状态 |
| [页面上下文](./lib/browser/context.ts) 与 [GitHub 客户端](./lib/github/) | URL 校验、请求取消、分页、缓存、限流与表单匹配 |
| [初审](./lib/triage/) 与 [检索](./lib/search/) | 还原讨论、选择下一步动作、对比缺陷和提案 |
| [草稿检查](./lib/drafts/check.ts) 与 [本机 AI](./lib/ai/) | 提醒可能触发的操作，校验模型的结构化输出及证据引用 |
| [回放材料](./lib/examples.ts) 与 [预期结果](./tests/unit/triage-replay.test.ts) | 复现各时点可见的信息，独立验证动作和引文 |
