import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const ref = { repo: 'sample/editor', number: 7 }
const signal = new AbortController().signal
const created = '2026-01-01T00:00:00Z'
const user = { id: 1, login: 'reporter', type: 'User' }
function issue(number = ref.number, body = '### Description\nCrashes on save.') {
  return {
    number,
    id: number,
    user,
    body,
    comments: 0,
    type: { name: 'Bug' },
    title: 'Crashes on save',
    html_url: 'https://github.com/sample/editor/issues/' + number,
    state: 'open',
    locked: false,
    created_at: created,
    updated_at: created,
    labels: [],
  }
}

const fetcher = vi.fn<typeof fetch>()
let github: typeof import('../../lib/github')
beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('fetch', fetcher.mockReset())
  github = await import('../../lib/github')
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it('刷新尚未返回时，普通读者应等待同一响应', async () => {
  fetcher.mockResolvedValueOnce(Response.json(issue()))
  await github.loadSnapshot(ref, signal)
  fetcher.mockResolvedValueOnce(Response.json(issue(7, 'Revised')))
  const refresh = github.loadSnapshot(ref, signal, true)
  const follow = github.loadSnapshot(ref, signal)
  const [updated, reopened] = await Promise.all([refresh, follow])
  expect(updated.issue.body).toBe('Revised')
  expect(reopened).toEqual(updated)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('中止刷新后不复用旧报告，保留正文比较依据与其他 Issue 缓存', async () => {
  const other = { ...ref, number: 8 }
  fetcher.mockResolvedValueOnce(Response.json(issue())).mockResolvedValueOnce(Response.json(issue(8)))
  await github.loadSnapshot(ref, signal)
  await github.loadSnapshot(other, signal)
  const abort = new AbortController()
  const pending = github.loadSnapshot(ref, abort.signal, true)
  abort.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect((await github.loadSnapshot(other, signal)).issue.number).toBe(8)
  fetcher.mockResolvedValueOnce(Response.json(issue(7, 'Updated')))
  const recovered = await github.loadSnapshot(ref, signal)
  expect(recovered.issue.body).toBe('Updated')
  expect(recovered.previousBody).toBe(issue().body)
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('同一时间戳和评论数下，刷新首页失败后重试不得拼入旧末页', async () => {
  const detail = { ...issue(), comments: 2 }
  const comment = (id: number, body: string) => ({
    id,
    user,
    body,
    created_at: created,
    updated_at: created,
    html_url: detail.html_url + '#issuecomment-' + id,
  })
  const link =
    '<https://api.github.com/repos/sample/editor/issues/7/comments?per_page=100&page=2>; rel="next"'
  const first = () => Response.json([comment(1, 'first')], { headers: { link } })
  fetcher
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(first())
    .mockResolvedValueOnce(Response.json([comment(2, 'old')]))
  expect((await github.loadSnapshot(ref, signal)).comments[1]?.body).toBe('old')
  fetcher
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
  expect((await github.loadSnapshot(ref, signal, true)).complete).toBe(false)
  fetcher.mockResolvedValueOnce(first()).mockResolvedValueOnce(Response.json([comment(2, 'new')]))
  const result = await github.loadSnapshot(ref, signal)
  expect(result.complete).toBe(true)
  expect(result.comments[1]?.body).toBe('new')
  expect(fetcher).toHaveBeenCalledTimes(7)
})

it('正文没有可匹配的标题时，不消耗额外的仓库读取次数', async () => {
  const body = 'Crash on save.\n\n~~~md\n### Description\n~~~\n\n> ### Version'
  fetcher.mockResolvedValueOnce(Response.json(issue(7, body))).mockResolvedValueOnce(Response.json([]))
  const result = await github.loadSnapshot(ref, signal)
  expect(await github.loadTemplate(result.issue, signal)).toBeUndefined()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('忽略示例和引用中的提案标题，仍能根据真实 Markdown 标题选出匹配的缺陷表单', async () => {
  const body = '### Description\nCrash on save.\n\n~~~md\n### Proposed solution\n~~~\n\n> ### Feature'
  const file = {
    name: 'bug.yml',
    path: '.github/ISSUE_TEMPLATE/bug.yml',
    size: 100,
    type: 'file',
    sha: 'abc',
    html_url: 'https://github.com/sample/editor/blob/main/.github/ISSUE_TEMPLATE/bug.yml',
  }
  const form =
    'body:\n  - type: textarea\n    attributes: {label: Description}\n    validations: {required: true}'
  fetcher
    .mockResolvedValueOnce(Response.json(issue(7, body)))
    .mockResolvedValueOnce(Response.json([file]))
    .mockResolvedValueOnce(
      Response.json({ ...file, encoding: 'base64', content: Buffer.from(form).toString('base64') }),
    )
  const result = await github.loadSnapshot(ref, signal)
  expect(await github.loadTemplate(result.issue, signal)).toEqual({
    url: file.html_url,
    required: ['Description'],
  })
})
