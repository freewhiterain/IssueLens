import { describe, expect, it } from 'vitest'
import { rank, suggest } from '../../lib/search'
import { analyze } from '../../lib/triage'
import type { Issue } from '../../lib/types'

// Synthetic reports, with no dependence on the historical replay fixtures or GitHub search index.
function report(title: string, body = '', number = 99): Issue {
  const created = number === 99 ? '2026-12-01T12:00:00Z' : '2026-11-01T12:00:00Z'
  return {
    repo: 'example/workspace',
    number,
    title,
    body,
    author: 'reporter',
    created,
    updated: created,
    state: 'open',
    locked: false,
    count: 0,
    labels: [],
  }
}

function action(issue: Issue, prior: Issue, kind: 'feature' | 'bug') {
  const matches = rank(issue, [prior], kind)
  const result = analyze({ issue, comments: [], complete: true }, matches, kind)
  const clues = matches.flatMap((m) => m.matches).join('，')
  return expect(result.action, result.headline + ' · ' + clues)
}

describe('故障的主要报错和发生阶段', () => {
  const current = report('Writing the report fails', 'Error: ENOENT')
  const older = report('Cannot save data', 'Error: ENOENT', 18)

  it('S01 同码跨标题可核对，其他仓库、未来与重复结果不占候选名额', () => {
    const rows = [
      { ...older, repo: 'example/another' },
      { ...older, created: '2026-12-02T12:00:00Z' },
      older,
      older,
    ]
    expect(rank(current, rows, 'bug').map((m) => [m.issue.number, m.tier])).toEqual([[18, 'compare']])
  })

  it('S02 同一报错用于构建与运行时，明确冲突时只作参考', () => {
    const a = report('Writing the report fails', 'During build: ENOENT')
    const b = report(a.title, 'At runtime: ENOENT', 19)
    expect(rank(a, [b], 'bug')[0]?.tier).toBe('reference')
  })

  it('S03 构建已成功、只在运行时报错，不应优先推荐仅在构建时报错的旧单', () => {
    const a = report('Export fails', 'npm run build succeeded.\nAt runtime: ENOENT')
    const b = report('Export fails', 'During build: ENOENT', 19)
    action(a, b, 'bug').not.toBe('compare_issue')
  })

  it('S04 错误级别标记不应遮住同一行稍后的错误码', () => {
    const withPrefix = { ...current, body: '[ERROR] ENOENT' }
    expect(suggest(withPrefix, 'bug')).toEqual({ scope: 'body', terms: 'ENOENT' })
  })

  it('S05 日志级别大小写变化不会让同码旧单降为参考', () => {
    const b = { ...older, body: 'ERROR: ENOENT' }
    expect(rank(current, [b], 'bug')[0]?.tier).toBe('compare')
  })

  it('S06 通用英文大写字段名不应成为两个不同故障的唯一强证据', () => {
    const a = report('Chart editor crashes', 'EDITOR: canvas\nError: EACCES')
    const b = report('Sync times out', 'EDITOR: markdown\nError: ECONNRESET', 20)
    action(a, b, 'bug').not.toBe('compare_issue')
  })

  it('S07 错误码只出现在附加日志时，不以此替换当前处理动作', () => {
    const b = report('Search is slow', 'Search takes one minute.\n### Logs\nENOENT', 19)
    expect(rank(current, [b], 'bug')[0]?.tier).toBe('reference')
  })

  it('S08 同样的错误短语，命中相同依赖的候选应排在不同依赖之前', () => {
    const a = report('Missing package', "Cannot find module 'charts'")
    const b = report('Missing package', "Cannot find module 'tables'", 20)
    const c = report('Charts unavailable', "Cannot find module 'charts'", 21)
    expect(rank(a, [b, c], 'bug').map((m) => m.issue.number)).toEqual([21, 20])
  })
})

describe('提案的真实操作、对象与期望', () => {
  const copy = report('将评论复制到剪贴板')
  const prior = report('Copy comments to the clipboard', '', 15)
  const proposal = report('Export comments as JSON')

  it('S09 中英表达等价，第一轮按操作和对象、第二轮按目标检索', () => {
    expect(suggest(copy, 'feature')?.terms).toBe('复制 评论')
    expect(suggest(copy, 'feature', true)?.terms).toBe('评论 "剪贴板"')
    expect(rank(copy, [prior], 'feature')[0]?.tier).toBe('compare')
  })

  it('S10 中文明确否定复制时不应触发关联动作', () => {
    const opposite = report('不要将评论复制到剪贴板', '请停用这个行为。', 23)
    action(copy, opposite, 'feature').toBe('review_proposal')
  })

  it('S11 英文明确禁止导出时不应优先推荐给要求导出的人', () => {
    const opposite = report('Do not export comments as JSON', 'Disable JSON export for all comments.', 24)
    action(proposal, opposite, 'feature').toBe('review_proposal')
  })

  it('S12 不同输出格式不作为同目标候选', () => {
    expect(rank(proposal, [report('Export comments as CSV', '', 25)], 'feature')).toEqual([])
  })

  it('S13 仓库只是限定词，导出评论与导出文件的对象不同', () => {
    const a = report('Export repository comments as JSON')
    const b = report('Export repository files as JSON', '', 26)
    action(a, b, 'feature').toBe('review_proposal')
  })

  it('S14 明确提案在背景之前，正确提取操作、对象和预期', () => {
    const b = report(
      'Provide an archive option',
      '### Proposed solution\nExport comments as JSON.\n### Background\nUseful for backups.',
      27,
    )
    expect(rank(proposal, [b], 'feature')[0]?.tier).toBe('compare')
  })

  it('S15 仅将背景章节移到前面，之后的提案仍应参与比较', () => {
    const b = report(
      'Provide an archive option',
      '### Background\nUseful for backups.\n### Proposed solution\nExport comments as JSON.',
      27,
    )
    expect(rank(proposal, [b], 'feature')[0]?.tier).toBe('compare')
  })
})
