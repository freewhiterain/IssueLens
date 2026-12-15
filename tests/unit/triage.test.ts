import { describe, expect, it } from 'vitest'
import { analyze, inferKind } from '../../lib/triage'
import type { Comment, Issue, Match, Snapshot } from '../../lib/types'

const t = '2026-01-01T00:00:00Z'
const issue: Issue = {
  repo: 'example/project',
  number: 63,
  title: '无法保存文件',
  type: 'Bug',
  author: 'a',
  state: 'open',
  locked: false,
  count: 0,
  updated: t,
  created: t,
  labels: [],
  body: '### 复现步骤\n暂无\n### 实际结果\n保存时抛出异常\n### 系统信息\nLinux, Node v22.1.0',
}

const comment = (id: number, role: Comment['role'], body: string): Comment => ({
  id,
  role,
  body,
  author: role,
  updated: t,
  created: t,
})
const question = comment(1, 'member', 'Could you please provide a minimal reproduction?')
const sample = comment(5, 'author', '复现项目 https://github.com/test/demo ，运行 npm run dev，点击保存')
const duplicate: Match = {
  issue: { ...issue, number: 42 },
  tier: 'compare',
  matches: ['保存时异常'],
  differences: [],
}
function snapshot(...comments: Comment[]): Snapshot {
  return { issue: { ...issue, count: comments.length }, comments, complete: true }
}
const check = (s: Snapshot) => analyze(s, [])

describe('初审优先级', () => {
  it('忽略开头的 HTML 截图标签并保留后续故障描述', () => {
    const s = snapshot()
    s.issue.body =
      '<img src="https://github.com/example/demo" width="342" alt="screenshot" />\n\nThe placeholder model appears during loading.'
    const result = check(s)
    expect(result.summary).toBe('The placeholder model appears during loading.')
    expect(result.evidence[0]?.excerpt).toBe(result.summary)
    expect(result.fields.find((row) => row.name === '复现示例')?.status).toBe('missing')
  })

  it('功能提案优先展示明确目标，跳过无实际信息的开场白', () => {
    const s = snapshot()
    s.issue.type = 'Feature'
    s.issue.body =
      'Like the title\n\nCurrent output is English.\n\n### Proposed solution\nSupport other languages.'
    expect(check(s).summary).toBe('Support other languages.')
    s.issue.body = '如题。\n\n希望增加语言选项。'
    expect(check(s).summary).toBe('希望增加语言选项。')
  })

  it('仓库的分类优于代码示例里的孤立告警', () => {
    expect(
      inferKind({ ...issue, type: 'Enhancement', title: 'Extend input', body: '`Error: Duplicate`' }),
    ).toBe('feature')
    expect(inferKind({ ...issue, type: undefined, title: 'How do I configure extensions?' })).toBe('question')
    expect(inferKind({ ...issue, labels: ['feature request'] })).toBe('unknown')
    expect(inferKind({ ...issue, type: undefined, title: 'Test', body: '' })).toBe('unknown')
  })

  it('历史或锁定的优先级最高，避免指认未证实的原单和版本', () => {
    const s = snapshot(question)
    s.issue.state = 'closed'
    s.issue.reason = 'duplicate'
    s.complete = false
    const result = analyze(s, [duplicate], undefined, 42)
    expect(result.action).toBe('review_history')
    expect(result.draft).toBeUndefined()
    expect(result.reason + result.headline).not.toMatch(/42|修复|已发布/)
    s.issue.state = 'open'
    s.issue.locked = true
    expect(check(s).action).toBe('review_history')
    expect(check(s).headline).toContain('锁定')
  })

  it('评论缺页时不追问，也不判重', () => {
    const s = { ...snapshot(), complete: false }
    const result = analyze(s, [duplicate])
    expect(result.action).toBe('check_context')
    expect(result.draft).toBeUndefined()
    expect(result.fields.some((f) => f.status === 'missing')).toBe(false)
  })

  it('仅优先核对的候选可确认并生成关联草稿', () => {
    expect(analyze(snapshot(), [{ ...duplicate, tier: 'reference' }]).action).toBe('ask_for_info')
    expect(analyze(snapshot(), [duplicate], undefined, 789).draft).toBeUndefined()
    const compared = analyze(snapshot(), [duplicate], undefined, 42)
    expect(compared.action).toBe('compare_issue')
    expect(compared.draft?.en).toContain('#42')
    expect(compared.draft?.en).not.toMatch(/duplicate of|@/i)
    expect(compared.evidence.some((e) => e.url.endsWith('/42'))).toBe(true)
  })

  it('关联候选时不会把后续评论中的报错标为首帖引文', () => {
    const s = snapshot(comment(6, 'author', 'Error: EACCES'))
    const { evidence } = analyze(s, [duplicate])
    expect(evidence[0]).toMatchObject({ label: '原始报告', excerpt: '保存时抛出异常' })
  })

  it('支持用户手动纠正类型', () => {
    expect(analyze(snapshot(), [], 'feature').action).toBe('review_proposal')
    expect(analyze(snapshot(), [], 'question').action).toBe('route_question')
    expect(analyze(snapshot(), [], 'unknown').action).toBe('check_context')
  })
})

describe('跟进与草稿', () => {
  it('仅询问必要缺口，已有信息不重问', () => {
    const { draft, action } = check(snapshot())
    expect(action).toBe('ask_for_info')
    expect(draft?.zh).toContain('复现')
    expect(draft?.en).toMatch(/reproduc/i)
    expect(draft?.en).not.toMatch(/version|system|OS\b/)
  })

  it('模板明确要求时会核对所需项并给出来源', () => {
    const s = snapshot(sample)
    s.template = {
      url: 'https://github.com/example/project/blob/main/.github/ISSUE_TEMPLATE/bug.yml',
      required: ['Logs'],
    }
    s.issue.body = 'There was a problem saving.'
    const { action, evidence, draft } = check(s)
    expect(action).toBe('ask_for_info')
    expect(evidence.some((e) => e.url === s.template?.url)).toBe(true)
    expect(draft?.en).toMatch(/log/i)
  })

  it('引用问题、代码示例和未知机器人不会触发等待', () => {
    const s = snapshot(
      comment(1, 'member', '> 请提供一个最小复现'),
      comment(2, 'member', '```txt\nPlease provide your version\n```'),
      comment(3, 'bot', 'Please provide your version'),
    )
    expect(check(s).action).toBe('ask_for_info')
  })

  it('作者已被追问时等待，遮蔽强候选，感谢不改变状态', () => {
    const s = snapshot(question, comment(2, 'author', 'Thanks!'))
    expect(analyze(s, [duplicate]).action).toBe('wait_for_author')
    expect(check(s).draft).toBeUndefined()
  })

  it('后来的复现材料满足请求，引用作者评论', () => {
    const result = check(snapshot(question, sample))
    expect(result.action).toBe('reproduce')
    expect(result.draft?.purpose).toBe('checklist')
    expect(result.evidence.some((e) => e.url.endsWith('#issuecomment-5'))).toBe(true)
    expect(
      check(snapshot(question, comment(2, 'author', '![screenshot](https://example.org/abc.jpg)'))).action,
    ).toBe('check_context')
  })

  it('版本和复现请求只解决部分时需核对', () => {
    const request = comment(1, 'member', 'Please share a minimal reproduction and your Node version.')
    const s = snapshot(request, sample)
    s.issue.body = 'Crash at startup'
    expect(check(s).action).toBe('check_context')
    s.comments.push(comment(6, 'author', 'Node v22.0.0'))
    s.issue.count++
    expect(check(s).action).toBe('reproduce')
  })

  it('回改正文需要有新材料可核对', () => {
    const s = snapshot(question, comment(2, 'author', 'Updated the original post.'))
    s.issue.body += '\n' + sample.body
    expect(check(s).action).toBe('check_context')
    s.previousBody = issue.body
    expect(check(s).action).toBe('reproduce')
  })

  it('旧的首帖修改不能回答随后才出现的请求', () => {
    const s = snapshot(
      question,
      comment(2, 'author', 'Updated the original post.'),
      comment(3, 'member', 'Please provide a stack trace.'),
    )
    s.previousBody = issue.body
    s.issue.body += '\n' + sample.body
    const result = check(s)
    expect(result.action).toBe('wait_for_author')
    expect(result.reason).toContain('报错与日志')
    expect(result.evidence.some((e) => e.url.endsWith('#issuecomment-3'))).toBe(true)
  })

  it('仓库成员询问版本时，作者给出其他依赖的版本不能补齐', () => {
    const s = snapshot(
      comment(1, 'member', 'Please provide the Node version.'),
      comment(2, 'author', 'Vite 5.3.1'),
    )
    s.issue.body = 'Cannot save'
    expect(check(s).action).toBe('check_context')
    s.comments.push(comment(3, 'author', 'Node v22.0.0'))
    s.issue.count++
    expect(check(s).action).toBe('ask_for_info')
    expect(check(s).draft?.en).not.toMatch(/version/i)
  })

  it('首帖只含链接或操作，没有实际异常时不声称具备复测条件', () => {
    const s = snapshot()
    s.issue.title = '[Bug] Test project'
    s.issue.body = '### Reproduction\nhttps://github.com/test/demo\n### Steps to reproduce\nRun pnpm dev'
    expect(check(s).action).toBe('ask_for_info')
    expect(check(s).draft?.zh).toContain('实际发生的情况')
  })

  it('保留引用里的报错，忽略注释和空占位符', () => {
    const s = snapshot()
    s.issue.body =
      '<!-- https://github.com/test/demo -->\n> TypeError: not a function\n\n### Reproduction\n_No response_\n### System Info\nN/A'
    const result = check(s)
    expect(result.action).toBe('ask_for_info')
    expect(result.fields.some((f) => f.status === 'present' && f.detail?.includes('TypeError'))).toBe(true)
  })
})
