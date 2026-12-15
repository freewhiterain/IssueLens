import { describe, expect, it } from 'vitest'
import { analyze } from '../../lib/triage'
import type { Comment, Snapshot } from '../../lib/types'

const report = '### Steps to reproduce\nClick Save.\n### Actual behavior\nThe app crashes.'
function review(messages: [Comment['role'], string][], body = report, required?: string[]) {
  const comments = messages.map(([role, text], id) => {
    const created = new Date(2026, 0, 1, 0, id).toISOString()
    return { id, role, body: text, author: role, created, updated: created }
  })
  const snapshot: Snapshot = {
    issue: {
      repo: 'example/app',
      number: 17,
      title: 'Crash on save',
      type: 'Bug',
      author: 'author',
      created: '2026-01-01T00:00:00Z',
      updated: '2026-01-01T00:00:00Z',
      state: 'open',
      locked: false,
      labels: [],
      body,
      count: comments.length,
    },
    comments,
    complete: true,
    template: required ? { url: 'https://github.com/example/app/blob/main/bug.yml', required } : undefined,
  }
  return analyze(snapshot, [])
}

describe('追问的范围和材料来源', () => {
  it('回复中的大写配置名不是错误日志，后续真实诊断码仍能补齐材料', () => {
    const messages: [Comment['role'], string][] = [
      ['member', 'Could you share the logs?'],
      ['author', 'My EDITOR is vim.'],
    ]
    expect(review(messages).action).toBe('check_context')
    expect(review([...messages, ['author', '[ERROR] ENOENT in src']]).action).toBe('reproduce')
  })

  it('同时保留产品版本和运行时版本', () => {
    const body = report + '\n### App version\n1.4.0\n### System info\nNode 22.1.0'
    const result = review([], body, ['App version'])
    expect(result.draft?.en).toContain('1.4.0')
    expect(result.draft?.en).toContain('Node 22.1.0')
  })

  it.each([
    'Please provide the reproduction steps, but do not share logs.',
    '无需提供日志，请补充操作步骤。',
  ])('否定和肯定的请求分开判断 %s', (prompt) => {
    const ask: [Comment['role'], string] = ['member', prompt]
    const pending = review([ask])
    expect(pending.reason).toContain('操作步骤')
    expect(pending.reason).not.toMatch(/示例|日志/)
    expect(review([ask, ['author', 'Press Save.']]).action).toBe('reproduce')
  })

  it('代码作为附件保留，不能被致谢语掩盖', () => {
    const result = review([
      ['member', 'Could you provide logs?'],
      ['author', 'Thanks!\n\n```txt\nservice stopped\n```'],
    ])
    expect(result.action).toBe('check_context')
  })

  it('只填 Node 版本时，明确指出还需要 Vite 版本', () => {
    const body = report + '\n### Node version\n22.1.0\n### Vite version\n_No response_'
    const form = ['Node version', 'Vite version']
    const pending = review([], body, form)
    expect(pending.draft?.en).toMatch(/vite version/i)
    expect(pending.draft?.en).not.toMatch(/node/i)
    const done = review([['author', 'Vite 5.3.1']], body, form)
    expect(done.action).toBe('reproduce')
    expect(done.draft?.en).toContain('22.1.0')
    expect(done.draft?.en).toContain('5.3.1')
  })

  it('同一句中索要两种版本时可以分次提交并分别追溯', () => {
    const messages: [Comment['role'], string][] = [
      ['member', 'What are your Node.js and Vite versions?'],
      ['author', 'Vite 5.3.1'],
    ]
    const pending = review(messages)
    expect(pending.action).toBe('check_context')
    expect(pending.reason).toMatch(/Node/i)
    const done = review([...messages, ['author', '### Node.js version\n22.1.0']])
    expect(done.action).toBe('reproduce')
    expect(done.evidence.map((e) => e.id)).toEqual(expect.arrayContaining(['c1', 'c2']))
  })

  it('在清单中按原顺序保留复现步骤，不把下一节混入操作', () => {
    const result = review([], '### 复现步骤\n1. 打开编辑器\n2. 修改标题\n3. 点击保存\n### 实际表现\n程序崩溃')
    expect(result.draft?.zh).toMatch(/操作步骤.*打开编辑器.*修改标题.*点击保存/)
    expect(result.draft?.zh).not.toMatch(/操作步骤.*程序崩溃/)
  })

  it('没有表单标题的有序步骤也应保留触发操作和依赖版本', () => {
    const result = review([], '1. Run pnpm add -D @sample/theme@2.1.0\n2. Open the view\n3. Click Apply')
    expect(result.draft?.en).toMatch(/Steps.*pnpm add -D @sample\/theme@2.1.0.*Open the view.*Click Apply/)
  })

  it('插件的版本不能充当框架的版本', () => {
    const result = review([
      ['member', 'Please share your Vue version.'],
      ['author', 'I installed @vitejs/plugin-vue@6.0.8.'],
    ])
    expect(result.action).toBe('check_context')
  })

  it('中文回复中软件名和版本标记之间可以没有空格', () => {
    const result = review([
      ['member', '请提供 Node 版本。'],
      ['author', 'Node版本：22.1.0'],
    ])
    expect(result.action).toBe('reproduce')
  })
})
