import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Issue, SearchSpec } from '../../lib/types'

const ref = { repo: 'sample/app', number: 10 }
const base = 'https://api.github.com/repos/sample/app/issues/10'
const link = 'https://github.com/sample/app/issues/'
const created = '2026-03-01T00:00:00Z'
const earlier = '2026-01-01T00:00:00Z'
const issue: Issue = {
  ...ref,
  title: 'Build fails',
  type: 'Bug',
  body: '### Description\nBuild failed',
  created,
  updated: created,
  author: 'alice',
  count: 0,
  state: 'open',
  locked: false,
  labels: [],
}
const spec: SearchSpec = { scope: 'title,body', terms: 'renderer "not a function"' }
const user = { id: 1, login: 'alice', type: 'User' }
const raw = {
  id: 123,
  number: 10,
  html_url: link + '10',
  user,
  title: issue.title,
  body: issue.body,
  created_at: created,
  updated_at: created,
  state: 'open',
  state_reason: null,
  locked: false,
  comments: 0,
  type: { name: 'Bug' },
  labels: ['bug', { name: 'pending' }],
}
function comment(id: number, author = user, association = 'NONE') {
  return {
    id,
    user: author,
    author_association: association,
    body: 'Comment ' + id,
    created_at: created,
    updated_at: created,
    html_url: link + '10#issuecomment-' + id,
  }
}
const form = {
  name: 'bug.yml',
  path: '.github/ISSUE_TEMPLATE/bug.yml',
  type: 'file',
  sha: 'abc',
  size: 345,
  html_url: 'https://github.com/sample/app/blob/main/.github/ISSUE_TEMPLATE/bug.yml',
}
const encoded = Buffer.from(
  [
    'name: Bug',
    'body:',
    '  - type: textarea',
    '    attributes: {label: Description}',
    '    validations: {required: true}',
    '  - type: input',
    '    attributes: {label: 复现地址}',
    '    validations: {required: true}',
    '  - type: checkboxes',
    '    attributes: {label: Checklist}',
    '    validations: {required: true}',
  ].join('\n'),
).toString('base64')
const file = { ...form, encoding: 'base64', content: encoded }
const signal = new AbortController().signal
const fetchMock = vi.fn<typeof fetch>()
let github: typeof import('../../lib/github')
function reply(data: unknown, options: ResponseInit = {}) {
  fetchMock.mockResolvedValueOnce(Response.json(data, options))
}

beforeEach(async () => {
  // Cache and rate-limit state belong to one open side panel.
  vi.resetModules()
  github = await import('../../lib/github')
  vi.stubGlobal('fetch', fetchMock.mockReset())
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('公共 Issue 与评论', () => {
  it('使用固定 GitHub 接口和只读匿名请求，无评论时不额外读取', async () => {
    reply(raw)
    const snapshot = await github.loadSnapshot(ref, signal)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      base,
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10' },
      }),
    )
    expect(snapshot).toMatchObject({
      issue: { ...ref, author: 'alice', type: 'Bug', labels: ['bug', 'pending'] },
      comments: [],
      complete: true,
    })
  })

  it('拒绝无效仓库、PR、错位报告及字段不全的响应', async () => {
    await expect(github.loadSnapshot({ ...ref, repo: 'example/..' }, signal)).rejects.toThrow('地址')
    expect(fetchMock).not.toHaveBeenCalled()
    reply({ ...raw, pull_request: {} })
    reply({ ...raw, html_url: link + '11' })
    reply({ ...raw, updated_at: 'unknown' })
    await expect(github.loadSnapshot(ref, signal)).rejects.toThrow('Pull Request')
    await expect(github.loadSnapshot(ref, signal)).rejects.toThrow('不符')
    await expect(github.loadSnapshot(ref, signal)).rejects.toThrow('格式')
  })

  it('优先取末页，保留原页序号，缺少中间页显式标记并按数字 ID 排序', async () => {
    reply({ ...raw, comments: 230 })
    const pages = 'https://api.github.com/repositories/12/issues/10/comments?per_page=100&page='
    reply(
      Array.from({ length: 100 }, (_, i) => comment(i + 1)),
      {
        headers: { link: '<' + pages + '2>; rel="next", <' + pages + '3>; rel="last"' },
      },
    )
    reply(Array.from({ length: 30 }, (_, i) => comment(230 - i)))
    const snapshot = await github.loadSnapshot(ref, signal)
    expect(fetchMock.mock.calls[2]?.[0]).toBe(base + '/comments?per_page=100&page=3')
    expect(snapshot.comments).toHaveLength(130)
    expect(snapshot.comments.at(-1)?.id).toBe(230)
    expect(snapshot.complete).toBe(false)
    expect(snapshot.warning).toContain('部分')
  })

  it('角色取用户 ID 而不是昵称，非作者和机器人不可替代作者', async () => {
    reply({ ...raw, comments: 4 })
    reply([
      comment(1, { ...user, login: 'renamed' }, 'MEMBER'),
      comment(2, { ...user, id: 2 }, 'COLLABORATOR'),
      comment(3, { ...user, id: 3, type: 'Bot' }, 'MEMBER'),
      comment(4, { ...user, id: 4 }),
    ])
    const result = await github.loadSnapshot(ref, signal)
    expect(result.comments.map((c) => c.role)).toEqual(['author', 'member', 'bot', 'other'])
    expect(result.complete).toBe(true)
  })

  it('无可靠分页或返回重复评论时保留正文，禁止虚报完整', async () => {
    reply({ ...raw, comments: 2 })
    reply([comment(1), comment(1)], {
      headers: {
        link: '<https://example.org/repos/sample/app/issues/10/comments?per_page=100&page=2>; rel="next"',
      },
    })
    const result = await github.loadSnapshot(ref, signal)
    expect(result.complete).toBe(false)
    expect(result.comments).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('尾页失败不丢弃已读部分', async () => {
    reply({ ...raw, comments: 2 })
    reply([comment(1)], { headers: { link: '<' + base + '/comments?per_page=100&page=2>; rel="next"' } })
    reply({}, { status: 503 })
    const result = await github.loadSnapshot(ref, signal)
    expect(result.comments).toHaveLength(1)
    expect(result.complete).toBe(false)
    expect(result.warning).toContain('503')
  })
})

describe('会话缓存与取消', () => {
  it('重新打开缓存中的报告不会延长草稿的有效期', async () => {
    vi.useFakeTimers()
    reply(raw)
    const first = await github.loadSnapshot(ref, signal)
    expect(first.readAt).toBe(Date.now())
    vi.advanceTimersByTime(59_000)
    expect((await github.loadSnapshot(ref, signal)).readAt).toBe(first.readAt)
    reply(raw)
    expect((await github.loadSnapshot(ref, signal, true)).readAt).toBe(Date.now())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('缓存有效期内复用，主动刷新同时检查正文变更和评论', async () => {
    vi.useFakeTimers()
    reply({ ...raw, comments: 1 })
    reply([comment(1)])
    await github.loadSnapshot(ref, signal)
    await github.loadSnapshot(ref, signal)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    reply({ ...raw, comments: 1, body: 'Updated' })
    reply([{ ...comment(1), body: 'New text' }])
    const updated = await github.loadSnapshot(ref, signal, true)
    expect(updated.previousBody).toBe(raw.body)
    expect(updated.comments[0]?.body).toBe('New text')
    // Reopening the same cached revision must not discard the basis of a comparison.
    expect((await github.loadSnapshot(ref, signal)).previousBody).toBe(raw.body)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(60_001)
    reply({ ...raw, body: 'Updated' })
    expect((await github.loadSnapshot(ref, signal)).previousBody).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('相同请求合并，取消一个消费者不会终止其他消费者', async () => {
    const ac = new AbortController()
    reply(raw)
    const a = github.loadSnapshot(ref, ac.signal)
    const b = github.loadSnapshot(ref, signal)
    ac.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
    await expect(b).resolves.toMatchObject({ complete: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
  })

  it('所有消费者离开时终止底层请求，重新打开后能重新读取', async () => {
    const ac = new AbortController()
    let onStart!: (signal: AbortSignal) => void
    const started = new Promise<AbortSignal>((resolve) => {
      onStart = resolve
    })
    fetchMock.mockImplementationOnce(
      (_path, opts) =>
        new Promise((_resolve, reject) => {
          const request = opts!.signal!
          onStart(request)
          request.addEventListener('abort', () => reject(request.reason))
        }),
    )
    const pending = github.loadSnapshot(ref, ac.signal)
    const request = await started
    ac.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(request.aborted).toBe(true)
    reply(raw)
    await expect(github.loadSnapshot(ref, signal)).resolves.toMatchObject({ complete: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('搜索边界与配额', () => {
  it('保留关闭的旧单，排除其他仓库、PR、自身与晚于截面的报告', async () => {
    const older = { ...raw, id: 12, number: 5, created_at: earlier, html_url: link + '5', state: 'closed' }
    const items = [
      raw,
      older,
      older,
      { ...older, id: 6, pull_request: {} },
      { ...older, id: 7, html_url: 'https://github.com/other/app/issues/5' },
      { ...older, id: 8, created_at: created },
    ]
    reply({ items, total_count: 23, incomplete_results: true })
    const result = await github.searchIssues(issue, spec, signal)
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('q')).toBe(
      'repo:sample/app is:issue in:title,body renderer "not a function" created:<' + created,
    )
    expect(result).toMatchObject({ total: 23, incomplete: true, items: [{ number: 5, state: 'closed' }] })
  })

  it('自定义词不能改写仓库或时间筛选', async () => {
    for (const terms of ['repo:other/app', 'test OR foo', 'a created:>2025', '']) {
      await expect(github.searchIssues(issue, { ...spec, terms }, signal)).rejects.toThrow('关键词')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('以较晚的 Retry-After 与 Reset 为准，搜索等待期不阻断普通读取', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(created))
    const headers = {
      'X-RateLimit-Resource': 'search',
      'Retry-After': '5',
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(Date.now() / 1000 + 10),
    }
    reply({}, { status: 403, headers })
    await expect(github.searchIssues(issue, spec, signal)).rejects.toMatchObject({ status: 429 })
    vi.advanceTimersByTime(6000)
    await expect(github.searchIssues(issue, spec, signal, true)).rejects.toThrow('搜索')
    reply(raw)
    await github.loadSnapshot(ref, signal)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(5000)
    reply({ items: [], incomplete_results: false, total_count: 0 })
    await expect(github.searchIssues(issue, spec, signal)).resolves.toMatchObject({ items: [], total: 0 })
  })

  it('普通 403 不误判限流，422 不伪造空命中', async () => {
    reply({}, { status: 403 })
    reply({}, { status: 422 })
    await expect(github.searchIssues(issue, spec, signal)).rejects.toMatchObject({ status: 403 })
    await expect(github.searchIssues(issue, spec, signal)).rejects.toMatchObject({ status: 422 })
  })
})

describe('仓库表单', () => {
  it('识别 Unicode 输入和必填字段，排除配置文件及复选框', async () => {
    reply([{ ...form, name: 'config.yml', path: '.github/ISSUE_TEMPLATE/config.yml' }, form])
    reply(file)
    const result = await github.loadTemplate(issue, signal)
    expect(result).toEqual({ url: form.html_url, required: ['Description', '复现地址'] })
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.github.com/repos/sample/app/contents/' + form.path)
    await expect(github.loadTemplate({ ...issue, body: '### Unrelated' }, signal)).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('明确为功能提案时不将唯一的 Bug 表单套用到同名通用章节', async () => {
    reply([form])
    reply(file)
    await expect(github.loadTemplate({ ...issue, type: 'Feature' }, signal)).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('模板缺失或没有合适文件时使用通用规则', async () => {
    reply({}, { status: 404 })
    await expect(github.loadTemplate(issue, signal)).resolves.toBeUndefined()
    reply([
      { ...form, type: 'symlink' },
      { ...form, size: 70_000 },
    ])
    await expect(github.loadTemplate(issue, signal)).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
