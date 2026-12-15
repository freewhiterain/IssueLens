import { describe, expect, it } from 'vitest'
import { rank, suggest } from '../../lib/search'
import type { Issue } from '../../lib/types'

function report(title: string, body = '', number = 2): Issue {
  const created = '2026-10-0' + number + 'T00:00:00Z'
  return {
    repo: 'sample/review',
    number,
    title,
    body,
    created,
    updated: created,
    author: 'example',
    state: 'open',
    locked: false,
    count: 0,
    labels: [],
  }
}

describe('报错的局部上下文', () => {
  it('保留同一行的结构化代码，避免把普通大写单词当作诊断码', () => {
    const a = report('Failed to connect', 'EXPORT: JSON\n[ERROR] ERR_NETWORK_TIMEOUT')
    expect(suggest(a, 'bug')?.terms).toBe('ERR_NETWORK_TIMEOUT')
    expect(suggest(report('Compiler failure', 'ERROR TS2307'), 'bug')?.terms).toBe('TS2307')
    expect(suggest(report('File open failed', 'Error: EIO'), 'bug')?.terms).toBe('EIO')
  })

  it('优先匹配主报错所在阶段，忽略同一行较早出现的启动命令', () => {
    const a = report('Sync fails', 'npm run dev started, but during build: ENOSPC')
    const b = report('Sync fails', 'Dev server: ENOSPC', 1)
    expect(rank(a, [b], 'bug')[0]?.tier).toBe('reference')
    const c = report('Sync fails', 'At runtime: ENOSPC. npm run build succeeds.')
    expect(rank(c, [{ ...b, body: 'At runtime: ENOSPC' }], 'bug')[0]?.tier).toBe('compare')
  })
})

describe('提案的对象和方向', () => {
  it('补搜时把列表名中的对象与位置分开，背景段不参与选词', () => {
    const summary = '## Summary\nPin selected repositories to the top of the repository list.'
    const context = '\n## Context\nCurrently, we sort files by name.'
    for (const body of [summary, summary + context]) {
      const query = suggest(report('Pin repos', body), 'feature', true)
      expect(query?.terms).toBe('repositories "top of the list"')
    }
    const branches = report('Pin branches', 'Pin branches at the top of the branch list.')
    expect(suggest(branches, 'feature', true)?.terms).toBe('branches "top of the list"')
  })

  it('按直接宾语检索，位置或归属限定词不占用对象', () => {
    for (const title of ['Export repository files as JSON', 'Export files from repository as JSON']) {
      expect(suggest(report(title), 'feature')?.terms).toBe('export files')
    }
    expect(suggest(report('将仓库的评论复制到剪贴板'), 'feature')?.terms).toBe('复制 评论')
    expect(suggest(report('Export repositories as JSON'), 'feature')?.terms).toBe('export repositories')
  })

  it('同样禁止导出的请求可以相互核对，正反方向不能混用', () => {
    const a = report('Disable JSON export for comments')
    const b = report('禁止将评论导出为 JSON', '', 1)
    const positive = report('Export comments as JSON', '', 1)
    expect(rank(a, [b], 'feature')[0]?.tier).toBe('compare')
    expect(rank(a, [positive], 'feature')).toEqual([])
    expect(rank(report(positive.title), [b], 'feature')).toEqual([])
  })

  it('not only 不会把正向需求反转', () => {
    const a = report('Not only export comments as JSON, but also print them')
    const b = report('Export comments as JSON', '', 1)
    expect(rank(a, [b], 'feature')[0]?.tier).toBe('compare')
  })

  it('跳过背景中的相反方案，保留后续独立章节', () => {
    const body = '## 背景\n不要将评论导出为 CSV。\n## 解决方案\n将文件导出为 JSON。'
    const b = report('改进备份', body, 1)
    expect(rank(report('Export files as JSON'), [b], 'feature')[0]?.tier).toBe('compare')
  })
})
