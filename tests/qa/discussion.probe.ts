import { describe, expect, it } from 'vitest'
import { analyze } from '../../lib/triage'
import type { Comment, Snapshot } from '../../lib/types'

// Synthetic discussions only. These checks describe expected behavior, including
// cases where the published version is known to return a different result.
const report = 'Saving a file crashes the app.'
const ready = '### Steps to reproduce\nPress Save.\n### Actual behavior\n' + report
const demo = 'https://github.com/sample/save-demo'
const ask = 'Could you provide a minimal reproduction?'
const askBoth = 'Please provide a minimal reproduction and your Node version.'
const time = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()

function post(
  id: number,
  role: Comment['role'],
  body: string,
  author = role === 'author' ? 'reporter' : role + '-' + id,
): Comment {
  return { id, role, body, author, created: time(id), updated: time(id) }
}

function review(body: string, ...comments: Comment[]) {
  const snapshot: Snapshot = {
    issue: {
      repo: 'sample/editor',
      number: 42,
      title: 'Crash on save',
      type: 'Bug',
      body,
      author: 'reporter',
      created: time(0),
      updated: time(comments.length),
      state: 'open',
      locked: false,
      labels: [],
      count: comments.length,
    },
    comments,
    complete: true,
  }
  return analyze(snapshot, [])
}

const commentIds = (result: ReturnType<typeof review>) =>
  result.evidence.map((e) => e.url.split('#issuecomment-')[1]).filter(Boolean)

describe('回复中有致谢时，仍按实际附带的材料判断', () => {
  const request = post(1, 'member', ask)

  it('D01 只有致谢则等待', () => {
    const result = review(report, request, post(2, 'author', 'Thanks!'))
    expect(result.action).toBe('wait_for_author')
    expect(result.draft).toBeUndefined()
  })

  it('D02 单独提供复现仓库则转复测', () => {
    const result = review(report, request, post(2, 'author', demo))
    expect(result.action).toBe('reproduce')
    expect(commentIds(result)).toContain('2')
  })

  it('D03 同一个复现仓库前加 Thanks 仍算已提供', () => {
    const result = review(report, request, post(2, 'author', 'Thanks!\n\n' + demo))
    expect(result.fields.find((f) => f.name === '复现示例')?.detail).toBe(demo)
    expect(result.action).toBe('reproduce')
    expect(result.draft?.zh).toContain('复现示例')
    expect(result.draft?.en).toMatch(/reproduction/i)
    expect(result.draft?.en).not.toContain('https://')
  })

  it('D04 致谢并附截图时应人工核对', () => {
    const result = review(
      report,
      request,
      post(2, 'author', '谢谢！\n\n![截图](https://example.org/shot.png)'),
    )
    expect(result.action).toBe('check_context')
  })
})

describe('区分说话人、提问与陈述', () => {
  it('D05 旁观者的示例不能代替作者回复', () => {
    const result = review(report, post(1, 'member', ask), post(2, 'other', demo))
    expect(result.action).toBe('wait_for_author')
    expect(commentIds(result)).toEqual(['1'])
  })

  it('D06 已识别的仓库机器人应显示来源', () => {
    const result = review(report, post(1, 'bot', ask, 'github-actions[bot]'))
    expect(result.action).toBe('wait_for_author')
    expect(result.evidence.find((e) => e.label === '仓库机器人')?.url).toMatch(/#issuecomment-1$/)
  })

  it('D07 未知机器人和成员转引的话不算新的追问', () => {
    const result = review(ready, post(1, 'bot', ask, 'external[bot]'), post(2, 'member', '> ' + ask))
    expect(result.action).toBe('reproduce')
  })

  it.each([
    ['D08', "We don't need logs. I can reproduce it."],
    ['D09', '请勿上传日志，我已在本地复现。'],
  ])('%s 明确不需要日志时不能提示已有成员索要日志', (_id, body) => {
    const result = review(ready, post(1, 'member', body))
    expect(result.action, result.reason).not.toBe('wait_for_author')
  })

  it('D10 引用成员的旧日志且作者明确说没有新日志时，不能认定已经补齐', () => {
    const result = review(
      ready,
      post(1, 'member', 'Please share your logs. Mine say Error: ENOENT.'),
      post(2, 'author', '> Mine say Error: ENOENT.\n\nI cannot provide my logs yet.'),
    )
    expect(result.action).toBe('check_context')
  })
})

describe('按请求对象核对步骤与版本', () => {
  it('D11 中文请求步骤，作者交付步骤后复测', () => {
    const result = review(report, post(1, 'member', '请补充操作步骤。'), post(2, 'author', '点击保存。'))
    expect(result.action).toBe('reproduce')
  })

  it('D12 英文 reproduction steps 只要求步骤，不额外要求示例项目', () => {
    const result = review(
      report,
      post(1, 'member', 'Please share the reproduction steps.'),
      post(2, 'author', 'Press Save.'),
    )
    expect(result.action, result.reason).toBe('reproduce')
  })

  it('D13 只提供非目标依赖版本时请人工核对', () => {
    const result = review(
      ready,
      post(1, 'member', 'Please share the Node version.'),
      post(2, 'author', 'Vite 5.3.1'),
    )
    expect(result.action).toBe('check_context')
  })

  it('D14 一条回复里包含请求的 Node 版本，即使排在 Vite 之后', () => {
    const result = review(
      ready,
      post(1, 'member', 'Please share the Node version.'),
      post(2, 'author', 'Vite 5.3.1\nNode v22.0.0'),
    )
    expect(result.action, result.reason).toBe('reproduce')
  })

  it('D15 成员分别问 Node 和 Vite，作者只回答 Vite 时仍缺少 Node', () => {
    const result = review(
      ready,
      post(1, 'member', 'Please share the Node version.'),
      post(2, 'member', 'Please share your Vite version.'),
      post(3, 'author', 'Vite 5.3.1'),
    )
    expect(result.action).toBe('check_context')
  })
})

describe('跨多条评论保留支撑当前建议的证据', () => {
  const first = post(1, 'member', ask)
  const second = post(2, 'member', '请提供日志。')
  it('D16 两个待答字段都应有可核对的成员来源', () => {
    const result = review(report, first, second)
    expect(result.reason).toMatch(/复现示例.*日志/)
    expect(commentIds(result)).toEqual(expect.arrayContaining(['1', '2']))
  })

  it('D17 日志已补，剩余复现请求应链接到索要复现的第一位成员', () => {
    const result = review(report, first, second, post(3, 'author', 'Error: ENOENT'))
    expect(result.action).toBe('check_context')
    expect(result.reason).toContain('复现示例')
    expect(result.reason).not.toContain('日志')
    expect(commentIds(result)).toContain('1')
  })

  it('D18 作者分两次补交示例和版本，给出复测建议时仍可直达示例', () => {
    const result = review(
      report,
      post(1, 'member', askBoth),
      post(2, 'author', demo),
      post(3, 'author', 'Node v22.0.0'),
    )
    expect(result.action).toBe('reproduce')
    expect(commentIds(result)).toContain('2')
  })
})
