import type { Comment, Issue, Scenario, Snapshot } from './types'

// Redacted, condensed reconstructions. Timestamps identify the visible cutoff of
// each discussion. The matching engine gets only the snapshot and candidates.
function report(repo: string, number: number, created: string, title: string, body: string): Issue {
  return {
    repo,
    number,
    title,
    body,
    created,
    updated: created,
    author: 'reporter',
    count: 0,
    state: 'open',
    labels: [],
    locked: false,
  }
}

function comment(
  id: number,
  role: Comment['role'],
  created: string,
  body: string,
  updated = created,
): Comment {
  const author = role === 'author' ? 'reporter' : role === 'bot' ? 'github-actions[bot]' : 'maintainer'
  return { id, role, author, created, updated, body }
}

function snapshot(issue: Issue, comments: Comment[] = []): Snapshot {
  const updated = comments.at(-1)?.updated ?? issue.updated
  return { issue: { ...issue, count: comments.length, updated }, comments, complete: true }
}

const vite = 'vitejs/vite'
const vue = 'vuejs/core'
const desktop = 'desktop/desktop'

const interop = report(
  vue,
  15120,
  '2026-07-20T02:32:24Z',
  '[Vapor] Prop updates from a VDOM parent do not reach a vapor child after mount',
  `### Vue version
3.6.0-rc.1
### Steps to reproduce
Mount a VDOM parent with a Vapor child. Click the button to change the show prop.
### What is expected?
The child should receive the new value.
### What is actually happening?
The parent changes but the watcher fires only once. The modal stays closed.`,
)

const waiting: Comment[] = [
  comment(5018331687, 'author', '2026-07-20T02:55:37Z', 'The prop stays stale without a console warning.'),
  comment(
    5019319406,
    'member',
    '2026-07-20T06:16:36Z',
    'I cannot reproduce this in the playground. Could you please provide a minimal reproduction?',
    '2026-07-20T06:50:11Z',
  ),
]

const sample = comment(
  5022698016,
  'author',
  '2026-07-20T13:19:19Z',
  `Minimal reproduction with vue@3.6.0-rc.1 and @vitejs/plugin-vue@6.0.8, in three files.
### Steps to reproduce
Click the toggle button twice.
Expected: watchCalls=3. Actual: watchCalls=1, show=false.
\`\`\`ts
// main.ts
import { createApp, vaporInteropPlugin } from 'vue'
import App from './App.vue'
createApp(App).use(vaporInteropPlugin).mount('#app')
\`\`\`
\`\`\`vue
<!-- App.vue -->
<script setup>
import { ref } from 'vue'
import VaporChild from './VaporChild.vue'
const open = ref(false)
</script>
<template><button @click="open = !open">toggle</button><VaporChild :show="open" /></template>
\`\`\`
\`\`\`vue
<!-- VaporChild.vue -->
<script setup vapor>
import { ref, watch } from 'vue'
const props = defineProps(['show'])
const calls = ref(0)
watch(() => props.show, () => calls.value++, { immediate: true })
</script>
<template>show={{ props.show }} | watchCalls={{ calls }}</template>
\`\`\``,
)

const warning = report(
  vite,
  17517,
  '2024-06-18T19:45:48Z',
  'Massive indecipherable error message',
  `### Describe the bug
During build I get a warning with a very long list of files.
> "Sprite" and "CubeTexture" are imported from external module "three" but never used in "lib/revision.js", "lib/camera.js" …

### Reproduction
https://github.com/benmccann/vite-warning-bug
### Steps to reproduce
Run pnpm install and pnpm build.
### System Info
Vite 5.3.1, Rollup 4.18.0
### Logs
No response`,
)

export const scenarios: Scenario[] = [
  {
    id: 'vite-missing',
    title: '双服务启动失败',
    note: 'Vite · 刚收到报告',
    snapshot: snapshot(
      report(
        vite,
        15594,
        '2024-01-12T22:50:25Z',
        'The build was canceled',
        `### Describe the bug
Starting a second Vite server after a custom SSR server cancels the build. This worked on Vite 4. Possibly related to #12358.
\`\`\`text
WebSocket server error: Port is already in use
[ERROR] The build was canceled
\`\`\`
### Reproduction
N/A
### Steps to reproduce
No response
### System Info
macOS 12.6 · Node 18.18.2 · Vite 5.0.11
### Logs
No response`,
      ),
    ),
    candidates: [],
    outcome: '维护者添加了 needs reproduction 标签，机器人随后询问最小复现项目。报告已有版本和报错。',
  },
  {
    id: 'vue-waiting',
    title: '组件更新 · 追问后',
    note: 'Vue · 7 月 20 日 07:00 UTC',
    snapshot: snapshot(interop, waiting),
    candidates: [],
    outcome: '成员已经问过最小示例。当天稍后作者补齐材料，可切换到“组件更新 · 补充后”查看。',
  },
  {
    id: 'vue-replied',
    title: '组件更新 · 补充后',
    note: 'Vue · 7 月 20 日 14:00 UTC',
    snapshot: snapshot(interop, [...waiting, sample]),
    candidates: [],
    outcome: '作者补齐三个文件与预期结果。次日成员仍未复现，附上在线示例后关闭了报告。',
  },
  {
    id: 'vite-warning',
    title: '构建警告与历史报告',
    note: 'Vite · 初始标题',
    snapshot: snapshot(warning),
    candidates: [
      report(
        vite,
        14048,
        '2023-08-09T00:00:00Z',
        'Vite SSR imports do not load constructors',
        `### Describe the bug
TypeError: GameMetadata is not a constructor
### Logs
"Game" is imported from external module "lib" but never used in "components" …
### System Info
Vite 4.4.9`,
      ),
      report(
        vite,
        15890,
        '2024-02-12T00:00:00Z',
        'False positive unused variable warning',
        `### Describe the bug
A build warning lists many files.
"omit" is imported from external module "lodash-es" but never used in "dropdown.svelte", "stores/assets.ts" …
### System Info
Vite 5.1.1`,
      ),
    ],
    outcome:
      '维护者将这条报告标为 #15890 的重复项。#14048 的主要故障是构造函数异常，警告只在附加日志中出现。',
  },
  {
    id: 'desktop-pin',
    title: '让常用仓库置顶',
    note: 'Desktop · 可切换检索词',
    snapshot: snapshot(
      report(
        desktop,
        22312,
        '2026-06-14T09:47:56Z',
        'An option to pin repos in the desktop app',
        `# Feature Request: Repository Pinning in Sidebar
## Summary
Allow users to pin specific repositories to the top of the repository list, regardless of recent use.
## Proposed solution
Keep the selected repositories at the top of the list.`,
      ),
    ),
    candidates: [
      report(
        desktop,
        16561,
        '2023-04-19T22:26:57Z',
        'Pinned repos, sort repos, or repos used most',
        '### The feature request\nThe list of recent repositories is too short. Consider pinning, sorting or tracking frequency.',
      ),
    ],
    more: [
      report(
        desktop,
        9156,
        '2020-02-21T22:36:36Z',
        'Setting to hide recent repositories',
        'The top of the list repeats repositories shown below. I want to hide the recent section.',
      ),
      report(
        desktop,
        8183,
        '2019-08-29T07:40:08Z',
        'Feature request: Favorite repositories',
        'Let me mark selected repositories as a favorite so they always appear at the top of the list.',
      ),
    ],
    outcome: '维护者指向 #8183 的收藏功能并按重复关闭。#9156 希望隐藏最近访问列表，目标不同。',
  },
  {
    id: 'vue-proposal',
    title: '为组件提供默认值',
    note: 'Vue · 功能提案',
    snapshot: snapshot(
      report(
        vue,
        8418,
        '2023-05-26T06:29:27Z',
        'Using inject for defineProps object syntax',
        `### What problem does this feature solve?
A component library needs project-wide default props to avoid duplicate code. Calling inject outside setup produces an error: [Vue warn] inject() can only be used inside setup().
### What does the proposed API look like?
Allow inject to supply default values to defineProps.`,
      ),
    ),
    candidates: [],
    outcome: '项目以 feature request 分类，最终按不计划处理关闭。提案提到警告，同时也描述了希望增加的 API。',
  },
  {
    id: 'vite-edited',
    title: '作者已修改首帖',
    note: 'Vite · 缺少修改前的快照',
    snapshot: snapshot(
      report(
        vite,
        9238,
        '2022-07-20T04:13:08Z',
        'Module "events" has been externalized for browser compatibility',
        `### Describe the bug
The dev server crashes after upgrading to Vite 3.0.2.
### Reproduction
https://stackblitz.com/edit/react-rj6cc2
### Steps to reproduce
Run npm run dev.`,
      ),
      [
        comment(
          1190318120,
          'member',
          '2022-07-20T13:54:28Z',
          'Could you provide a minimal repro instead of the entire project?',
        ),
        comment(
          1190318495,
          'bot',
          '2022-07-20T13:54:47Z',
          'Please provide a minimal reproduction using GitHub or StackBlitz.',
        ),
        comment(
          1190686690,
          'author',
          '2022-07-20T19:46:41Z',
          '> Could you provide a minimal repro?\n\nThe initial post has been updated.',
        ),
      ],
    ),
    candidates: [],
    outcome: '作者说明首帖已经更新，现有正文包含 StackBlitz 链接。维护者随后移除了需要复现的标签。',
  },
  {
    id: 'vite-closed',
    title: '构建警告 · 结案后',
    note: 'Vite · 关闭信息',
    snapshot: snapshot({
      ...warning,
      title: 'Unused import from external module prints massive indecipherable warning message',
      state: 'closed',
      reason: 'duplicate',
      locked: true,
      updated: '2026-07-25T00:39:04Z',
    }),
    candidates: [],
    outcome: '网页时间线显示原单为 #15890。本例仅提供关闭状态，无法从该状态推断原单编号。',
  },
]
