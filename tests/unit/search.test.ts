import { describe, expect, it } from 'vitest'
import { scenarios } from '../../lib/examples'
import { rank, suggest } from '../../lib/search'
import type { Issue } from '../../lib/types'

function scenario(id: string) {
  const item = scenarios.find((s) => s.id === id)
  if (!item) throw new Error('Missing scenario ' + id)
  return item
}

const current: Issue = {
  ...scenario('vite-missing').snapshot.issue,
  repo: 'demo/sample',
  created: '2026-10-01T00:00:00Z',
  number: 50,
  title: 'Cannot open source map in loadConfig',
  body: 'During build on Linux\nError: ENOENT',
}

const older: Issue = { ...current, number: 20, state: 'closed', created: '2026-09-01T00:00:00Z' }

describe('检索建议与回放', () => {
  it('保留引用块中的编译器警告，只检索稳定片段', () => {
    const { snapshot, candidates } = scenario('vite-warning')
    expect(suggest(snapshot.issue, 'bug')).toEqual({
      scope: 'body',
      terms: '"imported from external module" "but never used in"',
    })
    const matches = rank(snapshot.issue, candidates, 'bug')
    expect(matches[0]).toMatchObject({ issue: { number: 15890 }, tier: 'compare' })
    expect(matches[0]?.differences.join(' ')).toMatch(/three.*lodash-es.*5\.3\.1.*5\.1\.1/)
    expect(matches.some((m) => m.issue.number === 14048 && m.tier === 'compare')).toBe(false)
  })

  it('提案首轮按对象和操作检索，次轮以预期结果补搜并排除反例', () => {
    const {
      snapshot: { issue },
      candidates,
      more = [],
    } = scenario('desktop-pin')
    expect(suggest(issue, 'feature')).toEqual({ scope: 'title', terms: 'pin repos' })
    expect(suggest(issue, 'feature', true)).toEqual({
      scope: 'title,body',
      terms: 'repositories "top of the list"',
    })
    expect(rank(issue, candidates, 'feature').some((m) => m.tier === 'compare')).toBe(false)
    const found = rank(issue, [...candidates, ...more], 'feature')
    expect(found[0]).toMatchObject({ issue: { number: 8183 }, tier: 'compare' })
    expect(found.some((m) => m.issue.number === 9156)).toBe(false)
  })

  it('不会因孤立错误码、同名功能或缺少目标把提案升级为强候选', () => {
    expect(rank(current, [older], 'feature').some((m) => m.tier === 'compare')).toBe(false)
    const {
      snapshot: { issue },
    } = scenario('desktop-pin')
    const star: Issue = {
      ...older,
      repo: issue.repo,
      created: '2024-01-01',
      title: 'Favorite repositories',
      body: 'Add a star to the repo.',
    }
    expect(rank(issue, [star], 'feature').some((m) => m.tier === 'compare')).toBe(false)
  })

  it('对不同语言的相同对象、操作和目标给出证据', () => {
    const a = { ...current, title: '将评论复制到剪贴板', body: '' }
    const b = { ...older, title: 'Copy comments to the clipboard', body: '' }
    expect(rank(a, [b], 'feature')[0]).toMatchObject({ tier: 'compare' })
  })

  it('明确要求持续置顶时，保留同一约束的候选应排在仅要求置顶的候选之前', () => {
    const {
      snapshot: { issue },
    } = scenario('desktop-pin')
    const pin = {
      ...older,
      repo: issue.repo,
      created: '2024-01-01',
      title: 'Pin repos',
      body: 'Put repos on top.',
    }
    const star = { ...pin, number: 11, title: 'Favorite repositories', body: 'Keep favorites always on top.' }
    const result = rank(issue, [pin, star], 'feature')
    expect(result[0]?.issue.number).toBe(11)
    expect(result[0]?.matches).toContain('明确要求持续置顶')
  })

  it('提取运行错误，清理个人路径、地址、密钥与查询修饰符', () => {
    expect(suggest(current, 'bug')).toEqual({ scope: 'body', terms: 'ENOENT' })
    const secrets = {
      ...current,
      title: 'loadConfig /home/admin/private/p.json user@company.org ghp_secret',
      body: '',
    }
    expect(suggest(secrets, 'bug')?.terms).toBe('loadConfig')
    for (const title of ['###', '<!-- example -->', 'Error: token=abc123', 'https://example.org/data']) {
      expect(suggest({ ...current, title, body: '' }, 'bug')).toBeUndefined()
    }
    expect(
      suggest({ ...current, title: 'loadConfig repo:other/test is:pr OR', body: '' }, 'bug')?.terms,
    ).not.toMatch(/:|\bOR\b/)
  })

  it('错误码相同，发生阶段冲突时仍降为参考', () => {
    const runtime = { ...older, body: 'At runtime on Windows\nError: ENOENT' }
    const matches = rank(current, [runtime, older], 'bug')
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ tier: 'reference' })
    expect(matches[0]?.differences.join(' ')).toMatch(/构建.*运行.*Linux.*Windows/)
  })

  it('候选仅为日志附带命中时不升级', () => {
    const logOnly = { ...older, body: 'Only empty files were generated.\n### Logs\nENOENT' }
    expect(rank(current, [logOnly], 'bug').some((m) => m.tier === 'compare')).toBe(false)
  })

  it('显示同一依赖的版本差异，避免将 Node 和 Vite 版本横向比较', () => {
    const {
      snapshot: { issue },
    } = scenario('vite-warning')
    const body =
      '"x" is imported from external module "@org/library" but never used in "index".\n' +
      '### System Info\nNode: 20.11.0\nVite: ^5.0.12 => 5.0.16'
    const result = rank(issue, [{ ...older, repo: issue.repo, created: '2024-01-01', body }], 'bug')[0]
    expect(result?.tier).toBe('compare')
    expect(result?.differences.join(' ')).toContain('5.0.16')
    expect(result?.differences.join(' ')).not.toContain('20.11.0')
  })

  it('过滤自身、跨仓、同秒与未来报告，已关闭报告仍有价值', () => {
    const candidates = [
      { ...older, number: current.number },
      { ...older, repo: 'demo/other' },
      { ...older, created: current.created },
      { ...older, created: 'invalid' },
      { ...older, created: '2026-10-02T00:00:00Z' },
      older,
      { ...older },
    ]
    const matches = rank(current, candidates, 'bug')
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ issue: older, tier: 'compare' })
  })

  it('限制输出数量、同分保持检索顺序，不改变输入候选', () => {
    const rows = [9, 3, 12, 2].map((number) => ({ ...older, number }))
    const copy = structuredClone(rows)
    expect(rank(current, rows, 'bug').map((m) => m.issue.number)).toEqual([9, 3, 12])
    expect(rows).toEqual(copy)
  })

  it('只有明确分类的故障和提案参与查重', () => {
    for (const kind of ['unknown', 'question'] as const) {
      expect(suggest(current, kind)).toBeUndefined()
      expect(rank(current, [older], kind)).toEqual([])
    }
  })
})
