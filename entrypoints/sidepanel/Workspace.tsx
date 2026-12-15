import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  CircleCheck,
  CircleDot,
  CircleHelp,
  CircleMinus,
  Copy,
  FileCheck2,
  GitCompareArrows,
  ListChecks,
  LoaderCircle,
  LockKeyhole,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react'
import type { Analysis, Kind, Ref, Scenario } from '../../lib/types'
import { issueUrl } from '../../lib/browser/context'
import { draftRisk } from '../../lib/drafts/check'
import { useReview, type Review } from './useReview'
import type { Prefs } from './main'
import { Assistant } from './Assistant'

type Props = {
  target: Ref
  demo?: Scenario
  prefs: Prefs
  visible: boolean
  verify: () => Promise<boolean>
  checking: boolean
}
const kinds: Record<Kind, string> = {
  bug: '缺陷报告',
  feature: '功能提案',
  question: '使用咨询',
  unknown: '待确认',
}
const labels = { present: '已提供', missing: '未找到', not_applicable: '不适用', uncertain: '待核对' }
const marks = {
  present: CircleCheck,
  missing: CircleMinus,
  not_applicable: CircleMinus,
  uncertain: CircleHelp,
}

function Block({
  title,
  icon,
  children,
  hint,
}: {
  title: string
  icon: ReactNode
  children: ReactNode
  hint?: string
}) {
  return (
    <details className="block">
      <summary>
        {icon}
        {title}
        <span className="muted">{hint}</span>
        <ChevronDown className="chev" />
      </summary>
      <div className="inside">{children}</div>
    </details>
  )
}

function Related({ review, demo }: { review: Review; demo?: Scenario }) {
  const { result, pages, ignored, busy, extra, confirmed } = review
  const [terms, setTerms] = useState<string>()
  const matches = result!.matches
  const canSearch = !!(demo?.more || (!demo && ['bug', 'feature'].includes(result!.analysis.kind)))
  const query = terms ?? result!.suggested?.terms ?? ''
  return (
    <section className="related">
      <div className="between">
        <h2>
          <GitCompareArrows />
          相关 Issue
        </h2>
        {busy === 'lookup' && (
          <span className="muted">
            <LoaderCircle className="spin" /> 检索中
          </span>
        )}
        {ignored.length > 0 && (
          <button className="link" onClick={review.resetIgnored}>
            恢复忽略项
          </button>
        )}
      </div>
      {matches.map(({ issue, tier, matches: reasons, differences }) => (
        <div className="match" key={issue.number}>
          <a href={issueUrl(issue)} target="_blank" rel="noreferrer">
            #{issue.number} {issue.title} <ArrowUpRight />
          </a>
          <p className="muted">
            {issue.state === 'open' ? '开放' : '已关闭'} · {tier === 'compare' ? '优先核对' : '仅供参考'}
          </p>
          <p>{reasons.join(' · ')}</p>
          {!!differences.length && <p className="diff">差异　{differences.join(' · ')}</p>}
          <div className="tools">
            {tier === 'compare' && result!.analysis.action === 'compare_issue' && (
              <button
                className="secondary"
                aria-pressed={confirmed === issue.number}
                onClick={() => review.confirm(confirmed === issue.number ? undefined : issue.number)}
              >
                {confirmed === issue.number ? (
                  <>
                    <Check />
                    已确认关联
                  </>
                ) : (
                  '确认关联并起草'
                )}
              </button>
            )}
            <button className="link" onClick={() => review.dismiss(issue.number)}>
              忽略
            </button>
          </div>
        </div>
      ))}
      {!matches.length && busy !== 'lookup' && (
        <p className="muted">
          {ignored.length
            ? '已隐藏选中的候选。'
            : demo
              ? '本轮回放没有强匹配。'
              : pages.length
                ? '当前样本中没有符合条件的历史报告。'
                : '暂无可用的检索结果。'}
        </p>
      )}
      {pages.map((p, i) => (
        <details className="query" key={i}>
          <summary>
            检索 {i + 1} · 已读 {p.items.length}/{p.total}
            {p.incomplete ? ' · 结果不完整' : ''}
            <ChevronDown />
          </summary>
          <code>{p.query}</code>
        </details>
      ))}
      {canSearch && !extra && (
        <form
          className="searchForm"
          onSubmit={(e) => {
            e.preventDefault()
            void review.more(query)
          }}
        >
          {demo ? (
            <p className="muted">第二轮按预期效果检索 · {query}</p>
          ) : (
            <input
              value={query}
              maxLength={120}
              placeholder="模块名或关键短语"
              aria-label="补搜关键词"
              onChange={(e) => setTerms(e.target.value)}
            />
          )}
          <button disabled={!!busy || !!review.error || !query.trim()} className="secondary">
            <Search />
            换一种搜法
          </button>
        </form>
      )}
      {demo && extra && <p className="muted">已加入第二轮候选 · 按预期效果检索</p>}
    </section>
  )
}

function Checks({ review, demo }: { review: Review; demo?: Scenario }) {
  const { snapshot, result, busy } = review
  const { fields, summary } = result!.analysis
  const applicable = fields.filter((f) => f.status !== 'not_applicable')
  const hint =
    applicable.filter((f) => f.status === 'present').length + ' / ' + applicable.length + ' 项已提供'
  return (
    <Block title="报告信息" icon={<ListChecks />} hint={hint}>
      <p className="intro">{summary}</p>
      {fields.map((f) => {
        const Icon = marks[f.status]
        return (
          <div className="field" key={f.name}>
            <div className="between">
              <b>{f.name}</b>
              <span className={f.status}>
                <Icon />
                {labels[f.status]}
              </span>
            </div>
            {f.detail && <p>{f.detail}</p>}
          </div>
        )
      })}
      {snapshot?.template ? (
        <p>
          <a href={snapshot.template.url} target="_blank" rel="noreferrer">
            仓库表单 <ArrowUpRight />
          </a>
          　必填项包括 {snapshot.template.required.join('、')}
        </p>
      ) : (
        !demo && (
          <button className="secondary" disabled={!!busy || !!review.error} onClick={review.template}>
            <FileCheck2 />
            {busy === 'template' ? '正在读取表单…' : '检查仓库表单'}
          </button>
        )
      )}
    </Block>
  )
}

type Edit = { text: string; version: string }
type Lang = Prefs['language']
function revision(r: Review, lang: Lang) {
  const a = r.result?.analysis
  return JSON.stringify([r.snapshot?.issue.updated, a?.action, r.confirmed, a?.draft?.[lang], a?.evidence])
}

function Document({ review, context }: { review: Review; context: Props }) {
  const { demo, prefs, verify, checking, visible } = context
  const { snapshot, result, busy, seen } = review
  const analysis = result!.analysis
  const { draft, action } = analysis
  const [edits, setEdits] = useState<Partial<Record<Lang, Edit>>>({})
  const [language, setLang] = useState<Lang>()
  const lang = language ?? prefs.language
  const [notice, notify] = useState('')
  const edit = edits[lang]
  const text = edit?.text ?? draft?.[lang] ?? ''
  const version = revision(review, lang)
  const changed = !!edit && edit.version !== version
  const risk = draftRisk(text, review.confirmed, draft?.purpose)
  const valid = useRef(false)
  const enabled = !!draft && !!text.trim() && !changed && !busy && !review.error && visible
  useEffect(() => {
    valid.current = enabled
    return () => {
      valid.current = false
    }
  }, [enabled, version, lang, text])
  useEffect(() => {
    notify('')
  }, [text, lang, version, seen])
  useEffect(() => {
    if (notice !== '已复制') return
    const timer = setTimeout(() => notify(''), 2000)
    return () => clearTimeout(timer)
  }, [notice])
  const area = useRef<HTMLTextAreaElement>(null)
  function revise(value?: string, reviewedVersion = version) {
    setEdits((old) => ({
      ...old,
      [lang]: value === undefined ? undefined : { text: value, version: reviewedVersion },
    }))
  }
  async function copy() {
    if (!demo && (!seen || Date.now() - seen > 60000)) {
      notify('内容可能已过期，请先刷新。手工编辑会保留。')
      return
    }
    const node = area.current
    if (!enabled || !(await verify()) || !valid.current || !node?.isConnected || node.value !== text) return
    try {
      await navigator.clipboard.writeText(text)
      notify('已复制')
    } catch {
      node.focus()
      node.select()
      notify('内容已选中，请手动复制。')
    }
  }

  const historical = action === 'review_history'
  const showRelated =
    !historical &&
    (result!.matches.length > 0 ||
      review.ignored.length > 0 ||
      (demo ? !!demo.more : ['ask_for_info', 'reproduce', 'review_proposal'].includes(action)))
  const stage =
    action === 'review_history' ? '处理记录' : action === 'wait_for_author' ? '等待跟进' : '建议下一步'
  return (
    <>
      <div className="meta">
        <span className="tag">
          {snapshot!.issue.locked ? <LockKeyhole /> : historical ? <CircleCheck /> : <CircleDot />}
          {snapshot!.issue.state === 'open' ? '开放' : '已关闭'}
        </span>
        <select
          aria-label="问题类型"
          className="kind"
          value={review.override ?? ''}
          onChange={(e) => review.setOverride((e.target.value as Kind) || undefined)}
        >
          <option value="">{review.override ? '自动识别' : '自动 · ' + kinds[analysis.kind]}</option>
          {Object.entries(kinds).map(([k, n]) => (
            <option key={k} value={k}>
              {n}
            </option>
          ))}
        </select>
        <span className="muted">
          <MessageSquare /> 已读 {snapshot!.comments.length}/{snapshot!.issue.count}
        </span>
      </div>
      {snapshot?.warning && (
        <p role="alert" className="warning">
          {snapshot.warning}
        </p>
      )}
      <section className="decision" aria-live="polite">
        <div className="next">
          <span className="eyebrow">{stage}</span>
          <h2>{analysis.headline}</h2>
          <p>{analysis.reason}</p>
        </div>
        <div className="trail">
          {analysis.evidence.map((e) => (
            <div key={e.id}>
              <a href={e.url} target="_blank" rel="noreferrer">
                {e.label}
                <ArrowUpRight />
              </a>
              <p>{e.excerpt}</p>
            </div>
          ))}
        </div>
      </section>
      {review.formHint && (
        <p className="warning" role="status">
          {review.formHint}
        </p>
      )}
      {review.hint && (
        <p className="warning" role="status">
          {review.hint}
        </p>
      )}
      {showRelated && action === 'compare_issue' && <Related review={review} demo={demo} />}
      {(draft || !!Object.keys(edits).some((k) => edits[k as Lang])) && (
        <section className="writing">
          <div className="between">
            <h2>{!draft || changed ? '保留的编辑' : draft.purpose === 'reply' ? '回复草稿' : '复测清单'}</h2>
            <div className="lang">
              {(['zh', 'en'] as const).map((l) => (
                <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
                  {l === 'zh' ? '中文' : 'EN'}
                </button>
              ))}
            </div>
          </div>
          {changed && (
            <div className="warning">
              依据已更新。{draft ? '请核对新内容后再复制。' : '当前动作不需要草稿。'}
              {draft && (
                <>
                  <p>{draft[lang]}</p>
                  <button className="secondary" onClick={() => revise()}>
                    使用新草稿
                  </button>
                  <button className="link" onClick={() => revise(text)}>
                    保留我的编辑
                  </button>
                </>
              )}
            </div>
          )}
          <textarea
            ref={area}
            aria-label="可编辑草稿"
            rows={draft?.purpose === 'checklist' ? 7 : 4}
            spellCheck={false}
            value={text}
            onChange={(e) => revise(e.target.value, edit?.version)}
          />
          {risk && (
            <p role="alert" className="warning">
              {risk}，发布前请核对。
            </p>
          )}
          <div className="between">
            {edit ? (
              <button className="link" onClick={() => revise()}>
                <RotateCcw />
                {draft ? '恢复原稿' : '清除编辑'}
              </button>
            ) : (
              <span className="muted">仅复制，不自动发送</span>
            )}
            <button className="solid" disabled={!enabled || checking} onClick={copy}>
              {notice === '已复制' ? (
                <>
                  <Check />
                  已复制
                </>
              ) : (
                <>
                  <Copy />
                  {draft?.purpose === 'checklist' ? '复制清单' : '复制草稿'}
                </>
              )}
            </button>
          </div>
          {notice && notice !== '已复制' && (
            <p role="status" className="warning">
              {notice}
            </p>
          )}
        </section>
      )}
      {showRelated && action !== 'compare_issue' && <Related review={review} demo={demo} />}
      <Checks review={review} demo={demo} />
      {demo ? (
        <Block title="对照真实处理" icon={<BookOpenCheck />} hint="揭晓">
          <p>{demo.outcome}</p>
          <a href={issueUrl(snapshot!.issue)} target="_blank" rel="noreferrer">
            查看完整时间线 <ArrowUpRight />
          </a>
        </Block>
      ) : (
        visible &&
        !busy &&
        !review.error && (
          <Block title="用本机 AI 整理" icon={<Sparkles />} hint="可选">
            <Assistant
              key={version + prefs.model + lang}
              model={prefs.model}
              lang={lang}
              analysis={analysis}
              currentDraft={text}
              apply={revise}
            />
          </Block>
        )
      )}
    </>
  )
}

export function Workspace(props: Props) {
  const { target, demo, visible } = props
  const review = useReview(target, demo, visible)
  const { snapshot, seen, error, result, busy } = review
  return (
    <main className="workspace">
      <div className="between">
        <a className="repo" href={issueUrl(target)} target="_blank" rel="noreferrer">
          {target.repo} <span>#{target.number}</span> <ArrowUpRight />
        </a>
        {!demo && (
          <button
            className="square"
            disabled={!!busy}
            aria-label="刷新"
            title="刷新"
            onClick={review.refresh}
          >
            <RefreshCw className={busy === 'read' ? 'spin' : ''} />
          </button>
        )}
      </div>
      {error && (
        <div role="alert" className="warning">
          {error} {snapshot && '以下是上次读取的内容，暂不可复制。'}
          <button className="link" disabled={!!busy} onClick={review.refresh}>
            重新读取
          </button>
        </div>
      )}
      {!snapshot && !error && (
        <p role="status" className="pad">
          正在读取 Issue 和评论…
        </p>
      )}
      {snapshot && result && (
        <>
          <h1>{snapshot.issue.title}</h1>
          <Document review={review} context={props} />
          {!demo && seen && (
            <footer>
              读取于 {new Date(seen).toLocaleTimeString('zh-CN', { hour12: false })} · GitHub 只读访问
            </footer>
          )}
        </>
      )}
    </main>
  )
}
