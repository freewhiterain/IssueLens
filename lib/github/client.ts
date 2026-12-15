/** Shared only within a panel. Never persist response bodies. */
const API = 'https://api.github.com'
const VERSION = '2026-03-10'
const MAX_BYTES = 8 * 1024 * 1024
type Bucket = 'core' | 'search'
type Options = { signal: AbortSignal; force?: boolean; revision?: string; seconds?: number }
type Pending = { controller: AbortController; promise: Promise<unknown>; users: number }

const pending = new Map<string, Pending>()
const cache = new Map<string, { value: unknown; bytes: number; expires: number }>()
let size = 0

function keyFor(path: string, revision = '') {
  return [VERSION, path, revision].join('|')
}

// A previous snapshot can be used as a diff baseline even after its TTL.
export function peek<T>(path: string): T | undefined {
  return cache.get(keyFor(path))?.value as T | undefined
}

function retain(key: string, value: unknown, seconds: number) {
  const bytes = new TextEncoder().encode(JSON.stringify(value)).length
  if (cache.has(key)) remove(key)
  if (bytes > MAX_BYTES) return
  while (size + bytes > MAX_BYTES) remove(cache.keys().next().value!)
  cache.set(key, { value, bytes, expires: Date.now() + seconds * 1000 })
  size += bytes
}

function remove(key: string) {
  size -= cache.get(key)!.bytes
  cache.delete(key)
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message)
  }
}

const limits: Record<Bucket, number> = { core: 0, search: 0 }
const session = () => (typeof chrome !== 'undefined' ? chrome.storage?.session : undefined)

async function checkLimit(bucket: Bucket) {
  const key = 'githubUntil:' + bucket
  const shared = await session()
    ?.get(key)
    .catch(() => undefined)
  const until = shared?.[key]
  if (typeof until === 'number') limits[bucket] = Math.max(limits[bucket], until)
  if (limits[bucket] > Date.now()) throw limitError(bucket)
}

function limitError(bucket: Bucket) {
  const time = new Date(limits[bucket]).toLocaleTimeString('zh-CN', { hour12: false })
  return new GitHubError(
    `GitHub ${bucket === 'search' ? '搜索' : '读取'}额度受限，请在 ${time} 后重试。`,
    429,
  )
}

async function handleStatus(response: Response, fallback: Bucket) {
  const h = response.headers
  const resource = h.get('x-ratelimit-resource')
  const bucket = resource === 'search' || resource === 'core' ? resource : fallback
  const exhausted = h.get('x-ratelimit-remaining') === '0'
  const retry = Number(h.get('retry-after')) || 0
  const status = response.status
  const message = status === 403 ? await response.text() : ''
  const blocked =
    status === 429 ||
    (status === 403 && (exhausted || retry > 0 || /rate limit|abuse detection/i.test(message)))
  if (blocked || exhausted) {
    const reset = exhausted ? Number(h.get('x-ratelimit-reset')) * 1000 : 0
    const until = Math.max(reset || 0, Date.now() + 1000 * retry)
    limits[bucket] = Math.max(limits[bucket], until > Date.now() ? until : Date.now() + 60_000)
    await session()
      ?.set({ ['githubUntil:' + bucket]: limits[bucket] })
      .catch(() => undefined)
    if (blocked) throw limitError(bucket)
  }
  if (response.ok) return
  const messages: Record<number, string> = {
    403: 'GitHub 拒绝访问。请确认仓库允许公开读取。',
    404: '无法公开读取，内容可能已转移、删除或属于私有仓库。',
    422: 'GitHub 无法处理这组查询条件，请精简关键词后重试。',
  }
  throw new GitHubError(messages[status] ?? `GitHub 请求失败（HTTP ${status}），请稍后重试。`, status)
}

async function request<T>(
  path: string,
  controller: AbortController,
  parse: (value: unknown, headers: Headers) => T,
) {
  if (!path.startsWith('/repos/') && !path.startsWith('/search/issues?'))
    throw new GitHubError('无效的 GitHub 接口。')
  const bucket = path.startsWith('/search/') ? 'search' : 'core'
  await checkLimit(bucket)
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    controller.signal.throwIfAborted()
    const response = await fetch(API + path, {
      method: 'GET',
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': VERSION },
    })
    await handleStatus(response, bucket)
    const raw: unknown = await response.json()
    controller.signal.throwIfAborted()
    try {
      return parse(raw, response.headers)
    } catch (error) {
      if (error instanceof GitHubError) throw error
      throw new GitHubError('GitHub 的数据格式与预期不符，无法安全读取。')
    }
  } catch (error) {
    if (controller.signal.aborted) throw new GitHubError('GitHub 请求超时，请检查网络后重试。')
    if (error instanceof GitHubError) throw error
    throw new GitHubError('无法连接 GitHub，请检查网络或确认页面地址未变更。')
  } finally {
    clearTimeout(timeout)
  }
}

// Cancellation is per subscriber. A late response cannot revive an abandoned run.
function subscribe<T>(job: Pending, signal: AbortSignal): Promise<T> {
  job.users++
  return new Promise<T>((resolve, reject) => {
    function abort() {
      if (--job.users === 0) job.controller.abort()
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    job.promise
      .then((value) => resolve(value as T), reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}

export async function get<T>(
  path: string,
  opts: Options,
  parse: (value: unknown, headers: Headers) => T,
): Promise<T> {
  opts.signal.throwIfAborted()
  const key = keyFor(path, opts.revision)
  const cached = cache.get(key)
  // Expire before starting a refresh. Concurrent readers join it, and a
  // failure or cancellation leaves the old value available only to peek().
  if (opts.force && cached) cached.expires = 0
  if (cached && cached.expires > Date.now()) {
    cache.delete(key)
    cache.set(key, cached)
    return cached.value as T
  }
  const existing = pending.get(key)
  if (existing && !existing.controller.signal.aborted) return subscribe<T>(existing, opts.signal)
  const controller = new AbortController()
  const promise = request(path, controller, parse)
    .then((value) => {
      if (!controller.signal.aborted) retain(key, value, opts.seconds ?? 60)
      return value
    })
    .finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key)
    })
  const job = { controller, promise, users: 0 }
  pending.set(key, job)
  return subscribe<T>(job, opts.signal)
}
