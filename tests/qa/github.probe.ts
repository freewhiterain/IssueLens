import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { analyze } from '../../lib/triage'

// Offline acceptance probes. Every response comes from this file.
const ref = { repo: 'demo/parser', number: 71 }
const html = 'https://github.com/demo/parser/issues/71'
const start = '2026-05-12T12:00:00Z'
const author = { id: 3, login: 'reporter', type: 'User' }
const issue = {
  number: ref.number,
  id: 811,
  user: author,
  html_url: html,
  created_at: start,
  updated_at: start,
  title: 'Parser crashes on save',
  body: 'Click Save and the parser crashes.',
  state: 'open',
  locked: false,
  labels: ['bug'],
  type: { name: 'Bug' },
  comments: 0,
}
function comment(id: number, body = 'Also happens here.') {
  return {
    id,
    html_url: html + '#issuecomment-' + id,
    created_at: start,
    updated_at: start,
    user: { id: 12, login: 'maintainer', type: 'User' },
    author_association: 'MEMBER',
    body,
  }
}
const fake = vi.fn<typeof fetch>()
const signal = new AbortController().signal
const enqueue = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  fake.mockResolvedValueOnce(Response.json(data, { status, headers }))
let api: typeof import('../../lib/github')
const read = (force = false) => api.loadSnapshot(ref, signal, force)
beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers({ now: new Date(start) })
  vi.stubGlobal('fetch', fake.mockReset())
  api = await import('../../lib/github')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('重新打开、刷新与恢复', () => {
  it('G01 详情刷新返回 404 后，重新进入不能把先前的开放报告恢复为可用快照', async () => {
    enqueue(issue)
    expect(analyze(await read(), []).action).toBe('reproduce')
    vi.advanceTimersByTime(2000)
    enqueue({}, 404)
    await expect(read(true)).rejects.toMatchObject({ status: 404 })
    enqueue({}, 404)
    await expect(read()).rejects.toMatchObject({ status: 404 })
  })

  it('G02 强制刷新评论失败，重开时若仍失败，不能把旧评论当作已完整读取', async () => {
    const withComments = { ...issue, comments: 1 }
    enqueue(withComments)
    enqueue([comment(4, 'Please provide a minimal reproduction.')])
    expect(analyze(await read(), []).action).toBe('wait_for_author')
    vi.advanceTimersByTime(2000)
    enqueue(withComments)
    enqueue({}, 503)
    const refreshed = await read(true)
    expect(refreshed.complete).toBe(false)
    expect(analyze(refreshed, []).action).toBe('check_context')
    enqueue({}, 503)
    const reopened = await read()
    expect({ complete: reopened.complete, action: analyze(reopened, []).action }).toEqual({
      complete: false,
      action: 'check_context',
    })
  })

  it('G03 首次读取评论失败后重试可恢复，保留首帖缓存', async () => {
    enqueue({ ...issue, comments: 1 })
    enqueue({}, 503)
    expect((await read()).complete).toBe(false)
    enqueue([comment(4)])
    expect((await read()).complete).toBe(true)
    expect(fake).toHaveBeenCalledTimes(3)
  })

  it('G04 多人共用在途请求，取消一份不影响其他读者', async () => {
    enqueue({ ...issue, comments: 1 })
    enqueue([comment(1)])
    const ctrl = new AbortController()
    const first = api.loadSnapshot(ref, ctrl.signal)
    const others = Array.from({ length: 6 }, () => read())
    ctrl.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect((await Promise.all(others)).every((s) => s.complete && s.comments.length === 1)).toBe(true)
    expect(fake).toHaveBeenCalledTimes(2)
  })

  it('G05 第二页返回重复评论时不可宣称读满 101 条', async () => {
    enqueue({ ...issue, comments: 101 })
    const link =
      '<https://api.github.com/repos/demo/parser/issues/71/comments?page=2&per_page=100>; rel="next"'
    enqueue(
      Array.from({ length: 100 }, (_, i) => comment(i + 1)),
      200,
      { link },
    )
    enqueue([comment(100)])
    const snapshot = await read()
    expect(snapshot.comments).toHaveLength(100)
    expect(snapshot.complete).toBe(false)
    expect(analyze(snapshot, []).action).toBe('check_context')
  })

  it('G06 成功读完最后一次配额后保留缓存，但强制刷新必须等到恢复时刻', async () => {
    enqueue(issue, 200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.now() / 1000 + 90) })
    await read()
    vi.advanceTimersByTime(20_000)
    expect((await read()).complete).toBe(true)
    await expect(read(true)).rejects.toMatchObject({ status: 429 })
    expect(fake).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(70_000)
    enqueue({ ...issue, state: 'closed' })
    expect((await read()).issue.state).toBe('closed')
  })
})

async function formReview(body: string, fields: string[]) {
  const path = '.github/ISSUE_TEMPLATE/bug.yml'
  const file = {
    name: 'bug.yml',
    type: 'file',
    path,
    sha: 'abc',
    size: 340,
    html_url: 'https://github.com/demo/parser/blob/main/' + path,
  }
  const yaml = [
    'name: Bug',
    'description: Report a bug',
    'body:',
    ...fields.map(
      (label) => '  - type: input\n    attributes: {label: ' + label + '}\n    validations: {required: true}',
    ),
  ].join('\n')
  enqueue({ ...issue, body })
  const snapshot = await read()
  enqueue([file])
  enqueue({ ...file, encoding: 'base64', content: Buffer.from(yaml).toString('base64') })
  const template = await api.loadTemplate(snapshot.issue, signal)
  return { template, action: analyze({ ...snapshot, template }, []).action }
}

describe('表单和实际初审的连贯性', () => {
  it('G07 真实标题匹配表单时，追问缺失的必填版本', async () => {
    const result = await formReview('### Description\n' + issue.body, ['Description', 'Vite version'])
    expect(result.template?.required).toContain('Vite version')
    expect(result.action).toBe('ask_for_info')
  })
  it('G08 Markdown 代码块中的示例标题不属于报告表单', async () => {
    const result = await formReview(issue.body + '\n\n```md\n### Description\nExample content\n```', [
      'Description',
      'Vite version',
    ])
    expect(result).toEqual({ template: undefined, action: 'reproduce' })
  })
  it('G09 表单同时要求 Node 和 Vite 版本时，仅提供 Node 仍缺 Vite 版本', async () => {
    const result = await formReview(
      '### Description\n' + issue.body + '\n### Node version\n22.11.0\n### Vite version\n_No response_',
      ['Description', 'Node version', 'Vite version'],
    )
    expect(result.template?.required).toContain('Vite version')
    expect(result.action).toBe('ask_for_info')
  })
  it('G10 Node 与 Vite 版本都填写后可以复测', async () => {
    const result = await formReview(
      '### Description\n' + issue.body + '\n### Node version\n22.11.0\n### Vite version\n5.1.0',
      ['Description', 'Node version', 'Vite version'],
    )
    expect(result.template?.required).toContain('Vite version')
    expect(result.action).toBe('reproduce')
  })
})
