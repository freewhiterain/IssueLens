import { useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { Analysis } from '../../lib/types'
import { endpoint, inputFor, localOrigin, organize, type Notes } from '../../lib/ai'

function normalizeDraft(value: string) {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(?<=\p{Script=Han}) | (?=\p{Script=Han})/gu, '')
}

export function Assistant({
  model,
  lang,
  analysis,
  currentDraft,
  apply,
}: {
  model: string
  lang: 'zh' | 'en'
  analysis: Analysis
  currentDraft: string
  apply: (v: string) => void
}) {
  const [notes, setNotes] = useState<Notes>()
  const [error, fail] = useState('')
  const [busy, loading] = useState(false)
  const ctrl = useRef<AbortController | null>(null)
  const input = inputFor(analysis, lang)
  // Keep manual edits local. Compare them only when presenting the response.
  const proposed = normalizeDraft(notes?.draft ?? '')
  const unchanged = proposed === normalizeDraft(input.draft)
  const matchesEditor = proposed === normalizeDraft(currentDraft)
  useEffect(() => () => ctrl.current?.abort(), [])
  async function run() {
    fail('')
    setNotes(undefined)
    loading(true)
    const task = new AbortController()
    ctrl.current = task
    try {
      const granted = await chrome.permissions.request({ origins: [localOrigin] })
      if (task.signal.aborted) return
      if (!granted) {
        fail('未授权访问本机服务，仍可使用规则建议。')
        return
      }
      const n = await organize(input, model, task.signal)
      if (!task.signal.aborted) setNotes(n)
    } catch (e) {
      if (!task.signal.aborted) fail(e instanceof Error ? e.message : '本机模型不可用')
    } finally {
      if (!task.signal.aborted) loading(false)
    }
  }
  return (
    <div className="ai">
      <p>
        {model || '请在设置中填写模型名'} · {new URL(endpoint).host}
      </p>
      <p className="muted">将摘要、证据片段和适用的基础草稿交给本机 Ollama。请先确认本机已关闭云功能。</p>
      <details>
        <summary>预览发送内容</summary>
        <pre>{JSON.stringify(input, null, 2)}</pre>
      </details>
      {busy ? (
        <button
          className="secondary"
          onClick={() => {
            ctrl.current?.abort()
            loading(false)
          }}
        >
          取消整理
        </button>
      ) : (
        <button className="secondary" disabled={!model} onClick={run}>
          <Sparkles />用 AI 整理
        </button>
      )}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {notes && (
        <div className="ai">
          <b>AI 整理 · 需核对</b>
          <p>{notes.summary}</p>
          {notes.points.map((point, i) => (
            <p key={i}>
              {point.text}{' '}
              {point.evidenceIds.map((id) => {
                const e = analysis.evidence.find((x) => x.id === id)!
                return (
                  <a key={id} href={e.url} target="_blank" rel="noreferrer">
                    {e.label}{' '}
                  </a>
                )
              })}
            </p>
          ))}
          {notes.draft &&
            (unchanged || matchesEditor ? (
              <p className="muted" role="status">
                {unchanged ? 'AI 草稿与原稿一致。' : 'AI 草稿与当前草稿一致。'}
              </p>
            ) : (
              <>
                <p>{notes.draft}</p>
                <button className="secondary" onClick={() => apply(notes.draft)}>
                  替换当前草稿
                </button>
              </>
            ))}
        </div>
      )}
    </div>
  )
}
