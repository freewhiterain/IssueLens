import type { Analysis, Comment, Evidence, Issue, Kind, Match, Snapshot } from '../types'
import { sanitizeChecklist } from '../drafts/check'
import { readDiscussion } from './discussion'
import {
  aliasOf,
  classify,
  compact,
  extract,
  fieldLabel,
  isToolVersion,
  labels,
  versionFields,
  type Facts,
  type Field,
  type Material,
  type Requirement,
} from './material'

export function inferKind(issue: Issue): Kind {
  return classify(issue, extract(issue.body))
}

type Draft = NonNullable<Analysis['draft']>
type Row = Analysis['fields'][number]

function url(issue: Issue) {
  return (
    'https://github.com/' +
    issue.repo.split('/').map(encodeURIComponent).join('/') +
    '/issues/' +
    issue.number
  )
}

const requests: Record<Field, [string, string]> = {
  repro: ['一个能复现问题的最小示例', 'a minimal reproduction'],
  steps: ['具体的操作步骤或运行命令', 'the steps or commands that trigger this behavior'],
  env: ['运行环境', 'your runtime environment'],
  version: ['受影响的版本号', 'the affected version'],
  logs: ['去除敏感内容后的错误日志', 'the relevant logs with sensitive information removed'],
  expected: ['预期的结果', 'the expected result'],
  actual: ['实际发生的情况', 'what actually happens'],
}

function question(fields: Requirement[], text: string): Draft {
  const items = fields
    .slice(0, 2)
    .map((field) => (isToolVersion(field) ? [fieldLabel(field) + '号', 'the ' + field] : requests[field]))
  if (fields.includes('steps') && /(?:second|two|另一个|第二个|两个).{0,18}(?:server|服务)/i.test(text)) {
    items[fields.indexOf('steps')] = [
      '两个服务的启动命令和端口配置',
      'the startup commands and port settings for both servers',
    ]
  }
  return {
    purpose: 'reply',
    zh: '谢谢反馈！为了在本地验证这个问题，能否补充' + items.map(([zh]) => zh).join('以及') + '？',
    en:
      'Thanks for the report! To help us reproduce this locally, could you share ' +
      items.map(([, en]) => en).join(' and ') +
      '?',
  }
}

function checklist(facts: Facts): Draft {
  const items: [Field, string][] = [
    ['env', 'Environment'],
    ['version', 'Version'],
    ['repro', 'Example'],
    ['steps', 'Steps'],
    ['expected', 'Expected'],
    ['actual', 'Reported'],
  ]
  // Plain checklist only. Do not turn user-provided URLs or snippets into executable commands.
  const rows = items.flatMap(([field, en]) => {
    const raw = facts[field]
    if (!raw) return []
    if (field === 'repro') {
      if (facts.steps) return []
      return [
        [
          '- 在原帖或作者回复中查看复现示例，核对能否重现报告中的现象。',
          '- Review the author’s reproduction in the issue and check whether the reported behavior occurs.',
        ],
      ]
    }
    const text = raw.replace(/https?:\/\/\S+/gi, '')
    const value = sanitizeChecklist(
      field === 'version' ? text.replace(/(\w)@(?=v?\d+\.\d)/g, '$1 ') : text,
    ).trim()
    if (!value || /duplicate of/i.test(value)) return []
    return [['- ' + labels[field] + '　' + value, '- ' + en + '  ' + value]]
  })
  return {
    purpose: 'checklist',
    zh: [...rows.map(([zh]) => zh), '- 记录本地复测结果，与原报告对照。'].join('\n'),
    en: [...rows.map(([, en]) => en), '- Record the result and compare it with the original report.'].join(
      '\n',
    ),
  }
}

function association(number: number, kind: Kind): Draft {
  const ref = '#' + number
  return {
    purpose: 'reply',
    zh:
      kind === 'feature'
        ? '感谢建议！' + ref + ' 中也讨论过类似的使用场景，值得对照两份提案的预期效果。'
        : '谢谢反馈！这个现象与 ' + ref + ' 的报告相似，建议一起核对触发条件与环境。',
    en:
      kind === 'feature'
        ? 'Thanks for the suggestion! ' +
          ref +
          ' describes a related use case. It would be useful to compare the desired outcomes.'
        : 'Thanks for the report! This looks related to ' +
          ref +
          '. It would be helpful to compare the environments and reproduction steps.',
  }
}

function requiredFields(initial: Material, snapshot: Snapshot) {
  const required = new Set<Requirement>()
  for (const name of snapshot.template?.required ?? []) {
    const field = aliasOf(name)
    if (!field || initial.sections.has(name.toLowerCase().trim())) continue
    if (field === 'version') {
      for (const key of versionFields(name)) required.add(key)
    } else required.add(field)
  }
  return required
}

function describeFields(kind: Kind, facts: Facts, initial: Material, complete: boolean): Row[] {
  const row = (name: string, detail?: string): Row => ({
    name,
    status: detail ? 'present' : complete ? 'missing' : 'uncertain',
    detail,
  })
  if (kind === 'feature') {
    const entries = [...initial.sections]
    const useCase = entries.find(([h]) => /problem|context|summary|use case|使用场景|场景|背景/.test(h))
    const proposal = entries.find(([h]) => /proposal|proposed|solution|suggested|方案|建议|预期/.test(h))
    return [
      row('使用场景', useCase?.[1] || compact(initial.voice)),
      row('预期效果', proposal?.[1]),
      { name: labels.repro, status: 'not_applicable' },
    ]
  }
  if (kind === 'question' || kind === 'unknown') return [row('问题描述', compact(initial.voice))]
  return (Object.keys(labels) as Field[]).map((field) => row(labels[field], facts[field]))
}

export function analyze(snapshot: Snapshot, matches: Match[], override?: Kind, confirmed?: number): Analysis {
  const { issue } = snapshot
  const initial = extract(issue.body)
  const kind = override ?? classify(issue, initial)
  const {
    facts,
    sources: fieldSources,
    request,
    supplements,
    answered,
    conflict,
    maintainer,
    revision,
  } = readDiscussion(snapshot, initial)
  const complete = snapshot.complete && snapshot.comments.length === issue.count
  const fields = describeFields(kind, facts, initial, complete)
  const proposed = kind === 'feature' ? fields.find((f) => f.name === '预期效果')?.detail : undefined
  const intro =
    proposed ||
    initial.sections.get('describe the bug') ||
    initial.facts.actual ||
    initial.voice
      .split('\n')
      .find(
        (line) =>
          line.trim() &&
          !/^(?:v?\d+(?:\.\d+)+(?:[-+][\w.-]+)?|(?:like|as in|see|same as) (?:the )?title|如题|同标题)[.!。！]?$/i.test(
            line.trim(),
          ),
      ) ||
    issue.title
  const summary = compact(intro, 175)
  const original: Evidence = { id: 'issue', url: url(issue), label: '原始报告', excerpt: compact(intro) }
  const comment = (c: Comment, label: string): Evidence => ({
    id: 'c' + c.id,
    url: original.url + '#issuecomment-' + c.id,
    label,
    excerpt: compact(
      c.body
        .replace(/^>.*$/gm, '')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/`/g, '') || c.body,
    ),
  })
  const prompt = (c: Comment) => comment(c, c.role === 'bot' ? '仓库机器人' : '项目成员')
  function result(
    action: Analysis['action'],
    headline: string,
    reason: string,
    sources: Evidence[],
    draft?: Draft,
  ): Analysis {
    const evidence = [...new Map(sources.map((e) => [e.id, e])).values()].slice(0, 3)
    return { kind, action, summary, headline, reason, evidence, fields, ...(draft && { draft }) }
  }

  if (issue.state === 'closed' || issue.locked) {
    const why: Record<string, string> = {
      duplicate: '以重复问题关闭。原单编号请在 GitHub 时间线中核对。',
      not_planned: '关闭原因为「不计划处理」，请结合讨论核对具体原因。',
      completed: 'GitHub 标记为「已完成」。是否修复或发布需要其他证据。',
    }
    const reason =
      issue.state === 'open'
        ? '讨论已锁定，Issue 仍处于开放状态。'
        : (why[issue.reason ?? ''] ?? '未获得明确的关闭原因，请查看 GitHub 时间线。')
    const state = {
      ...original,
      label: 'GitHub 状态',
      excerpt: [issue.state, issue.reason, issue.locked ? 'locked' : ''].filter(Boolean).join(' · '),
    }
    return result(
      'review_history',
      issue.state === 'open' ? '讨论已锁定' : '查看关闭记录',
      reason,
      maintainer ? [state, comment(maintainer, '成员评论')] : [state],
    )
  }
  if (!complete) {
    return result('check_context', '先核对未读内容', '未能完整读取讨论，先确认作者是否已补充材料。', [
      original,
    ])
  }
  if (kind === 'unknown') {
    return result('check_context', '先确认问题类型', '可用线索不足或相互冲突，请核对原文后选择类型。', [
      original,
    ])
  }
  if (request) {
    const prompts = [...new Set(request.fields.values())].map(prompt)
    const missing = [...request.fields.keys()].map(fieldLabel).join('、')
    if (revision || request.reply || conflict) {
      const c = revision ?? request.reply ?? conflict!
      return result(
        'check_context',
        revision ? '核对首帖的改动' : '核对补充材料',
        (revision ? '作者提到修改了首帖。' : '讨论中出现了新信息。') +
          '请核对' +
          missing +
          '是否已补齐，暂缓追问。',
        [...prompts.slice(0, 2), comment(c, c.role === 'author' ? '作者回复' : '其他用户'), original],
      )
    }
    return result(
      'wait_for_author',
      '等待作者补充',
      '已有人询问' + missing + '，暂时无需再次追问。',
      prompts.length < 3 ? [original, ...prompts] : prompts,
    )
  }
  const candidate =
    matches.find((m) => m.tier === 'compare' && m.issue.number === confirmed) ??
    matches.find((m) => m.tier === 'compare')
  if (candidate && (kind === 'feature' || kind === 'bug')) {
    const other = candidate.issue
    const clue = candidate.matches[0] ?? (kind === 'feature' ? '目标相近' : '错误信息相似')
    return result(
      'compare_issue',
      '优先核对 #' + other.number,
      compact(clue, 95) + '。请先核对差异，再决定是否关联。',
      [
        initial.facts.logs ? { ...original, label: '当前报错', excerpt: initial.facts.logs } : original,
        {
          id: 'r' + other.number,
          label: '相关报告 #' + other.number,
          excerpt: compact(other.title),
          url: url(other),
        },
      ],
      other.number === confirmed ? association(other.number, kind) : undefined,
    )
  }
  if (kind === 'feature') {
    return result('review_proposal', '评估功能提案', '核对用户想解决的限制、预期效果和现有替代方案。', [
      original,
    ])
  }
  if (kind === 'question') {
    return result('route_question', '确认咨询入口', '查看仓库指南与已有文档，再决定是否引导到讨论区。', [
      original,
    ])
  }

  const evidence = [original]
  if (supplements.length) evidence.push(...supplements.slice(0, 2).map((c) => comment(c, '作者补充')))
  if (facts.logs && !supplements.length) {
    evidence[0] = { ...original, label: '当前报错', excerpt: facts.logs }
  }

  const needed = new Set<Requirement>()
  if (!facts.steps && !facts.repro) {
    needed.add('repro')
    needed.add('steps')
  }
  // An example repository or a command alone doesn't explain what went wrong.
  const symptom =
    /\b(?:error|fails?|failure|failed|broken|crash(?:es)?|cannot|can't|does not|doesn't|not working|unexpected|incorrect|ignored|missing|hangs?)\b|崩溃|无法|失败|异常|报错|错误|闪退|无效|不生效|卡死/i
  const narrative = initial.voice
    .split('\n')
    .some((line) => line.trim() && !Object.values(facts).includes(compact(line)))
  if (!facts.actual && !narrative && !symptom.test(issue.title + '\n' + initial.voice)) needed.add('actual')
  const missingRequired = [...requiredFields(initial, snapshot)].filter((field) => !facts[field])
  if (snapshot.template && missingRequired.length) {
    for (const field of missingRequired) needed.add(field)
    evidence.splice(1, 0, {
      id: 'template',
      label: '仓库必填项',
      excerpt: snapshot.template.required.join(' · '),
      url: snapshot.template.url,
    })
  }
  if (needed.size) {
    const fields = [...needed].slice(0, 2)
    const list = fields.map(fieldLabel).join('、')
    return result(
      'ask_for_info',
      fields.includes('repro') ? '请作者提供最小复现' : '请作者补充关键信息',
      '在已读内容中未找到' + list + '。建议先补齐这些信息。',
      evidence,
      question(fields, initial.voice),
    )
  }
  if (answered && supplements.length < 2) evidence.splice(1, 0, prompt(answered))
  // Keep each detail with the post that supplied it. Never fall back to
  // citing the issue for a comment outside the displayed evidence list.
  for (const field of ['repro', 'steps', 'expected', 'actual'] as const) {
    const detail = facts[field]
    if (!detail) continue
    const source = fieldSources.get(field)
    const id = source ? 'c' + source.id : 'issue'
    const item = evidence.find((e) => e.id === id)
    if (!item) continue
    item.reproduction ??= {}
    if (field === 'repro') item.reproduction.example = true
    else item.reproduction[field] = detail
  }
  return result(
    'reproduce',
    supplements.length || answered ? '用补充材料复测' : '按报告尝试复现',
    '已有可供验证的材料。记录实际表现，并与作者的预期对照。',
    evidence,
    checklist(facts),
  )
}
