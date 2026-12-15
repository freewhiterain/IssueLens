import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { Snapshot, Ref, SearchPage, Scenario, Kind } from '../../lib/types'
import { analyze, inferKind } from '../../lib/triage'
import { rank, suggest } from '../../lib/search'
import { loadSnapshot, loadTemplate, searchIssues } from '../../lib/github'

interface Load {
  busy?: 'read' | 'lookup' | 'template'
  snapshot?: Snapshot
  seen?: number
  pages: SearchPage[]
  error?: string
  hint?: string
  formHint?: string
  extra?: boolean
}
const initial: Load = { pages: [] }
function message(error: unknown) {
  return error instanceof Error ? error.message : '暂时无法获取数据，请重试。'
}
export function useReview(ref: Ref, demo: Scenario | undefined, visible: boolean) {
  const [load, update] = useReducer((s: Load, p: Partial<Load>) => ({ ...s, ...p }), initial)
  const [version, setVersion] = useState(0)
  const [override, setOverride] = useState<Kind>()
  const [ignored, ignore] = useState<number[]>([])
  const [confirmed, confirm] = useState<number>()
  const pending = useRef<AbortController | null>(null)
  const refreshed = useRef(0)
  const checkedForm = useRef(false)
  const ready = useRef<{ kind?: Kind; readAt: number } | null>(null)
  const active = !!demo || visible
  const { repo, number } = ref

  function next() {
    pending.current?.abort()
    pending.current = new AbortController()
    return pending.current.signal
  }

  async function checkForm(snapshot: Snapshot, signal: AbortSignal): Promise<Partial<Load>> {
    try {
      const form = await loadTemplate(snapshot.issue, signal)
      if (signal.aborted) return {}
      checkedForm.current = !!form
      return form
        ? { snapshot: { ...snapshot, template: form }, formHint: undefined }
        : { formHint: '未找到与当前报告明确匹配的表单，继续使用通用检查。' }
    } catch (e) {
      return { formHint: '仓库表单检查失败，暂用通用检查。' + message(e) }
    }
  }

  useEffect(() => {
    if (!active) return
    const signal = next()
    const cancel = () => pending.current?.abort()
    const force = version !== refreshed.current
    refreshed.current = version
    // Workspace is keyed by source and issue. Briefly hiding its panel should
    // not discard an explicit comparison or restart a completed search.
    const last = ready.current
    if (!force && last && last.kind === override && Date.now() - last.readAt < 60_000) {
      update({ busy: undefined })
      return cancel
    }
    ready.current = null
    ignore([])
    confirm(undefined)
    update({ busy: 'read', hint: undefined, extra: false, pages: [] })
    async function work() {
      try {
        const fresh = demo?.snapshot ?? (await loadSnapshot({ repo, number }, signal, force))
        if (signal.aborted) return
        // Only re-match forms the user explicitly checked for this issue.
        const form = !demo && checkedForm.current ? await checkForm(fresh, signal) : {}
        if (signal.aborted) return
        const snapshot = form.snapshot ?? fresh
        const kind = override ?? inferKind(snapshot.issue)
        const local = analyze(snapshot, [], kind)
        const spec = suggest(snapshot.issue, kind)
        const allow = ['ask_for_info', 'reproduce', 'review_proposal'].includes(local.action)
        const readAt = snapshot.readAt ?? Date.now()
        update({ snapshot, seen: readAt, busy: undefined, error: undefined, formHint: form.formHint })
        if (!demo && spec && allow) {
          update({ busy: 'lookup' })
          try {
            const page = await searchIssues(snapshot.issue, spec, signal, force)
            if (!signal.aborted) update({ pages: [page] })
          } catch (e) {
            if (!signal.aborted) update({ hint: message(e) })
          }
        }
        if (!signal.aborted) ready.current = { kind: override, readAt }
      } catch (e) {
        if (!signal.aborted) update({ error: message(e) })
      } finally {
        if (!signal.aborted) update({ busy: undefined })
      }
    }
    void work()
    return cancel
  }, [repo, number, version, active, demo, override])

  const snapshot = load.snapshot
  const result = useMemo(() => {
    if (!snapshot) return
    const kind = override ?? inferKind(snapshot.issue)
    const all = demo
      ? [...demo.candidates, ...(load.extra ? (demo.more ?? []) : [])]
      : load.pages.flatMap((p) => p.items)
    const matches = rank(
      snapshot.issue,
      all.filter((i) => !ignored.includes(i.number)),
      kind,
    )
    return {
      analysis: analyze(snapshot, matches, kind, confirmed),
      matches,
      suggested: suggest(snapshot.issue, kind, true),
    }
  }, [snapshot, override, demo, load.pages, load.extra, ignored, confirmed])

  async function more(terms: string) {
    if (!snapshot || load.busy || load.error || !visible || load.extra) return
    if (demo) {
      update({ extra: true })
      return
    }
    const signal = next()
    update({ busy: 'lookup', hint: undefined })
    try {
      const page = await searchIssues(snapshot.issue, { terms, scope: 'title,body' }, signal)
      if (!signal.aborted) update({ pages: [...load.pages, page], extra: true })
    } catch (e) {
      if (!signal.aborted) update({ hint: message(e) })
    } finally {
      if (!signal.aborted) update({ busy: undefined })
    }
  }

  async function template() {
    if (!snapshot || demo || load.busy || load.error || !visible) return
    const signal = next()
    update({ busy: 'template', formHint: undefined })
    const result = await checkForm(snapshot, signal)
    if (!signal.aborted) update({ ...result, busy: undefined })
  }

  return {
    ...load,
    result,
    confirmed,
    confirm,
    more,
    template,
    override,
    setOverride,
    refresh: () => setVersion((v) => v + 1),
    ignored,
    resetIgnored: () => ignore([]),
    dismiss: (n: number) => {
      if (confirmed === n) confirm(undefined)
      ignore((old) => [...old, n])
    },
  }
}
export type Review = ReturnType<typeof useReview>
