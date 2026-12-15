import { z } from 'zod'
import type { Comment, Issue, Ref, SearchPage, SearchSpec, Snapshot } from '../types'
import { get, GitHubError, peek } from './client'
import { repoPath } from './repo'

export async function loadTemplate(issue: Issue, signal: AbortSignal): Promise<Snapshot['template']> {
  const provider = await import('./template')
  signal.throwIfAborted()
  return provider.loadTemplate(issue, signal)
}

const userSchema = z.object({ id: z.int().positive(), login: z.string(), type: z.string() }).nullable()
const post = z.object({
  id: z.int().positive(),
  user: userSchema,
  body: z.string().nullish(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  html_url: z.string(),
})
const issueSchema = post.extend({
  number: z.int().positive(),
  title: z.string(),
  state: z.enum(['open', 'closed']),
  state_reason: z.string().nullish(),
  locked: z.boolean(),
  comments: z.int().nonnegative(),
  labels: z.array(z.union([z.string(), z.object({ name: z.string() })])),
  type: z.object({ name: z.string() }).nullish(),
  pull_request: z.unknown().optional(),
})
const commentSchema = post.extend({ author_association: z.string().optional() })
const resultsSchema = z.object({
  items: z.array(z.unknown()).max(20),
  total_count: z.int().nonnegative(),
  incomplete_results: z.boolean(),
})

function issueLink(repo: string, number: number) {
  return 'https://github.com/' + repo.toLowerCase() + '/issues/' + number
}

function normalize(raw: z.infer<typeof issueSchema>, repo: string): Issue {
  return {
    repo,
    number: raw.number,
    title: raw.title,
    body: raw.body ?? '',
    author: raw.user?.login ?? 'ghost',
    created: raw.created_at,
    updated: raw.updated_at,
    state: raw.state,
    reason: raw.state_reason ?? undefined,
    locked: raw.locked,
    count: raw.comments,
    labels: raw.labels.map((x) => (typeof x === 'string' ? x : x.name)),
    type: raw.type?.name,
  }
}

function readIssue(value: unknown, ref: Ref) {
  const raw = issueSchema.parse(value)
  if (raw.pull_request !== undefined) throw new GitHubError('这是 Pull Request，请打开一条 Issue。')
  if (raw.number !== ref.number || raw.html_url.toLowerCase() !== issueLink(ref.repo, ref.number)) {
    throw new GitHubError('返回的 Issue 与请求地址不符，请重新打开页面。')
  }
  return { issue: normalize(raw, ref.repo), authorId: raw.user?.id }
}

// Only reuse the page index. A Link header can never supply the request origin or path.
function follow(link: string | null, path: string) {
  if (!link) return
  const urls = new Map([...link.matchAll(/<([^>]+)>;\s*rel="(last|next)"/gi)].map((m) => [m[2], m[1]]))
  for (const rel of ['last', 'next']) {
    const href = urls.get(rel)
    if (!href) continue
    let url: URL
    try {
      url = new URL(href)
    } catch {
      continue
    }
    const page = Number(url.searchParams.get('page'))
    // GitHub also emits /repositories/{numeric ID}/issues/{n}/comments in Link.
    const samePath =
      url.pathname.toLowerCase() === path.toLowerCase() ||
      (/^\/repositories\/\d+\/issues\/\d+\/comments$/.test(url.pathname) &&
        url.pathname.endsWith(path.slice(path.lastIndexOf('/issues/'))))
    if (
      url.origin === 'https://api.github.com' &&
      samePath &&
      Number.isSafeInteger(page) &&
      page > 1 &&
      url.searchParams.get('per_page') === '100'
    )
      return page
  }
}

// All comment pages must belong to the same successful detail request.
// Even a refresh within one second can change a comment without changing the count.
let nextRevision = 0

export async function loadSnapshot(ref: Ref, signal: AbortSignal, force = false): Promise<Snapshot> {
  const path = repoPath(ref) + '/issues/' + ref.number
  // Store the comparison text with this revision so cache hits return the same evidence.
  const { issue, authorId, previousBody, readAt, revision } = await get(path, { signal, force }, (value) => {
    const current = readIssue(value, ref)
    const before = peek<ReturnType<typeof readIssue> & { previousBody?: string }>(path)
    const sameRevision =
      before?.issue.updated === current.issue.updated && before.issue.count === current.issue.count
    const baseline =
      before?.issue.body !== current.issue.body
        ? before?.issue.body
        : sameRevision
          ? before.previousBody
          : undefined
    return { ...current, previousBody: baseline, readAt: Date.now(), revision: String(++nextRevision) }
  })
  signal.throwIfAborted()
  if (!issue.count) return { issue, comments: [], complete: true, previousBody, readAt }

  const comments = new Map<number, Comment>()
  const base = path + '/comments'
  const opts = { signal, revision }
  const page = async (index: number) => {
    const url = base + '?per_page=100' + (index > 1 ? '&page=' + index : '')
    return get(url, opts, (value, headers) => {
      const rows = z.array(commentSchema).max(100).parse(value)
      const entries = rows.map((row): Comment => {
        if (row.html_url.toLowerCase() !== issueLink(ref.repo, ref.number) + '#issuecomment-' + row.id) {
          throw new GitHubError('评论地址与当前 Issue 不符。')
        }
        const member = ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(row.author_association ?? '')
        const bot = row.user?.type === 'Bot' || row.user?.login.endsWith('[bot]')
        return {
          id: row.id,
          body: row.body ?? '',
          author: row.user?.login ?? 'ghost',
          role: bot ? 'bot' : authorId && row.user?.id === authorId ? 'author' : member ? 'member' : 'other',
          created: row.created_at,
          updated: row.updated_at,
        }
      })
      return { entries, next: follow(headers.get('link'), base) }
    })
  }
  let warning: string | undefined
  try {
    const first = await page(1)
    for (const row of first.entries) comments.set(row.id, row)
    if (first.next) {
      const tail = await page(first.next)
      for (const row of tail.entries) comments.set(row.id, row)
      if (first.next > 2 || tail.next) warning = '仅展示部分评论，请到原帖核对其余讨论。'
    }
    if (!warning && comments.size !== issue.count) warning = '评论数量发生变化或未读全，请刷新核对。'
  } catch (error) {
    signal.throwIfAborted()
    warning = '评论读取不完整。' + (error instanceof GitHubError ? error.message : '请稍后刷新。')
  }
  signal.throwIfAborted()
  return {
    issue,
    comments: [...comments.values()].sort((a, b) => a.id - b.id),
    complete: !warning,
    warning,
    previousBody,
    readAt,
  }
}

function buildQuery(issue: Issue, spec: SearchSpec) {
  repoPath(issue)
  const terms = spec.terms.trim().replace(/ +/g, ' ')
  const valid =
    /^(?:"[\p{L}\p{N}_+. -]+"|[\p{L}\p{N}_.+][\p{L}\p{N}_.+-]*)(?: (?:"[\p{L}\p{N}_+. -]+"|[\p{L}\p{N}_.+][\p{L}\p{N}_.+-]*))*$/u
  if (
    !['title', 'body', 'title,body'].includes(spec.scope) ||
    terms.length > 120 ||
    !valid.test(terms) ||
    !/[\p{L}\p{N}]/u.test(terms) ||
    /(?:^| )(?:AND|OR|NOT)(?: |$)/.test(terms) ||
    /(?:github_pat_|gh[pousr]_)[\w-]{8,}/i.test(terms) ||
    !z.iso.datetime().safeParse(issue.created).success
  ) {
    throw new GitHubError('请使用简短的普通关键词或双引号短语，移除查询条件和敏感内容。')
  }
  return `repo:${issue.repo} is:issue in:${spec.scope} ${terms} created:<${issue.created}`
}

export async function searchIssues(
  issue: Issue,
  spec: SearchSpec,
  signal: AbortSignal,
  force = false,
): Promise<SearchPage> {
  const query = buildQuery(issue, spec)
  const path = '/search/issues?' + new URLSearchParams({ q: query, per_page: '20' })
  return get(path, { signal, force, seconds: 300 }, (value) => {
    const raw = resultsSchema.parse(value)
    const items = new Map<number, Issue>()
    let incomplete = raw.incomplete_results
    for (const item of raw.items) {
      const result = issueSchema.safeParse(item)
      if (!result.success) {
        incomplete = true
        continue
      }
      const row = result.data
      if (
        row.pull_request !== undefined ||
        row.number === issue.number ||
        row.html_url.toLowerCase() !== issueLink(issue.repo, row.number) ||
        Date.parse(row.created_at) >= Date.parse(issue.created)
      )
        continue
      items.set(row.id, normalize(row, issue.repo))
    }
    return { query, items: [...items.values()], total: raw.total_count, incomplete }
  })
}
