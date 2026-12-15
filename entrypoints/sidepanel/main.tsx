import { createRoot } from 'react-dom/client'
import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  ExternalLink,
  Link2,
  Settings2,
  X,
  Radio,
  Check,
} from 'lucide-react'
import { parseIssue, useSource } from '../../lib/browser/context'
import { scenarios } from '../../lib/examples'
import type { Ref } from '../../lib/types'
import { Workspace } from './Workspace'
import './style.css'

export type Prefs = { theme: 'light' | 'dark' | 'system'; language: 'en' | 'zh'; model: string }
const defaults: Prefs = { theme: 'system', language: 'en', model: 'qwen3-vl:8b' }

function Address({ open }: { open: (ref: Ref) => void }) {
  const [url, set] = useState('')
  const [failed, fail] = useState(false)
  function submit(event: FormEvent) {
    event.preventDefault()
    const ref = parseIssue(url)
    fail(!ref)
    if (ref) open(ref)
  }
  return (
    <form onSubmit={submit}>
      <div className="bar">
        <Link2 size={16} />
        <input
          aria-label="公开 Issue 链接"
          placeholder="粘贴公开 Issue 链接"
          value={url}
          onChange={(e) => {
            set(e.target.value)
            fail(false)
          }}
        />
        <button className="square solid" aria-label="分析链接" title="分析链接" disabled={!url.trim()}>
          <ArrowRight />
        </button>
      </div>
      {failed && (
        <p className="warning" role="alert">
          请输入完整的 github.com/组织/仓库/issues/编号 地址，包含 https://。
        </p>
      )}
    </form>
  )
}

function Home({
  denied,
  open,
  replay,
}: {
  denied?: boolean
  open: (ref: Ref) => void
  replay: (id: string) => void
}) {
  return (
    <main className="home">
      <div className="motif" aria-hidden="true">
        <svg viewBox="0 0 320 78" fill="none">
          <path
            d="M16 16H93Q105 16 118 30T143 44H298M16 44H143M16 70H80Q96 70 110 57T143 44"
            stroke="currentColor"
            strokeWidth="1.7"
          />
          {[16, 44, 70].map((y, i) => (
            <circle
              key={y}
              cx={29 + i * 15}
              cy={y}
              r="5"
              stroke="currentColor"
              fill="var(--bg)"
              strokeWidth="2"
            />
          ))}
          <circle cx="196" cy="44" r="22" fill="var(--bg)" stroke="var(--blue)" strokeWidth="3" />
          <circle cx="196" cy="44" r="7" fill="var(--blue)" />
          <path d="M212 60L225 73" stroke="var(--blue)" strokeWidth="5" strokeLinecap="round" />
          <path d="M289 36L298 44L289 52" stroke="currentColor" strokeWidth="2" />
        </svg>
      </div>
      <h1>从一条 Issue 开始</h1>
      <p>
        {denied
          ? '在 GitHub 的 Issue 页面点击扩展图标，或在下方粘贴公开链接。'
          : '打开 GitHub Issue 详情页，查看下一步建议、原文依据和同仓历史报告。'}
      </p>
      <Address open={open} />
      <div className="examples">
        <div className="between">
          <h2>体验历史回放</h2>
          <span className="muted">离线可用</span>
        </div>
        {['vite-missing', 'vue-replied', 'vite-warning', 'desktop-pin'].map((id) => {
          const s = scenarios.find((ex) => ex.id === id)!
          return (
            <button className="scenario" key={id} onClick={() => replay(id)}>
              <CircleDot />
              <span>
                {s.title}
                <small>
                  {s.snapshot.issue.repo} #{s.snapshot.issue.number}
                </small>
              </span>
              <ChevronRight />
            </button>
          )
        })}
      </div>
      <p className="muted">仅读取公开资料，不会自动评论或操作仓库。</p>
    </main>
  )
}

function App() {
  const ctx = useSource()
  const [prefs, setPrefs] = useState(defaults)
  const [settings, show] = useState(false)
  const [address, setAddress] = useState(false)
  useEffect(() => {
    void chrome.storage.local.get('preferences').then(({ preferences }) => {
      if (preferences) setPrefs({ ...defaults, ...preferences })
    })
  }, [])
  function save(p: Partial<Prefs>) {
    const value = { ...prefs, ...p }
    setPrefs(value)
    void chrome.storage.local.set({ preferences: value })
  }
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const sync = () => {
      document.documentElement.dataset.theme =
        prefs.theme === 'system' ? (media.matches ? 'dark' : 'light') : prefs.theme
    }
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [prefs.theme])
  const source = ctx.source
  const demo = source.mode === 'demo' ? scenarios.find((s) => s.id === source.id) : undefined
  const ref = demo?.snapshot.issue ?? ctx.ref
  const pos = demo ? scenarios.indexOf(demo) : 0
  const replay = (id: string) => ctx.setSource({ mode: 'demo', id })
  const open = (ref: Ref) => {
    setAddress(false)
    ctx.setSource({ mode: 'manual', ref })
  }
  const active = () => {
    setAddress(false)
    ctx.setSource({ mode: 'active' })
    void ctx.check()
  }
  useEffect(() => {
    window.scrollTo(0, 0)
    setAddress(false)
  }, [ctx.id])

  return (
    <>
      <header className="mast">
        <button className="brand" aria-label="IssueLens 当前页" onClick={active}>
          <img alt="" src="/icon/48.png" />
          IssueLens
        </button>
        <div className="tools">
          <button
            className="toggle"
            aria-pressed={!!demo}
            onClick={() => (demo ? active() : replay(scenarios[0]!.id))}
          >
            {demo ? <Radio /> : <BookOpen />}
            {demo ? '当前页' : '历史回放'}
          </button>
          <button
            className="square"
            title="设置"
            aria-label="设置"
            aria-expanded={settings}
            onClick={() => show(!settings)}
          >
            {settings ? <X /> : <Settings2 />}
          </button>
        </div>
      </header>
      {settings && (
        <section className="settings">
          <div className="between">
            <h2>偏好设置</h2>
            <span className="muted">
              <Check size={12} /> 自动保存
            </span>
          </div>
          <label>
            外观
            <select value={prefs.theme} onChange={(e) => save({ theme: e.target.value as Prefs['theme'] })}>
              <option value="system">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
          </label>
          <label>
            默认草稿语言
            <select
              value={prefs.language}
              onChange={(e) => save({ language: e.target.value as Prefs['language'] })}
            >
              <option value="en">英文</option>
              <option value="zh">中文</option>
            </select>
          </label>
          <label>
            Ollama 模型
            <input value={prefs.model} maxLength={90} onChange={(e) => save({ model: e.target.value })} />
          </label>
          <p className="muted">
            仅在点击整理时请求本机服务。请使用本地模型并关闭云功能，将以下扩展来源加入 OLLAMA_ORIGINS。
          </p>
          <code>{location.origin}</code>
          <a href="https://docs.ollama.com/faq" target="_blank" rel="noreferrer">
            查看配置说明 <ExternalLink />
          </a>
        </section>
      )}
      {demo && (
        <section className="switcher">
          <div className="between">
            <span className="eyebrow">历史回放</span>
            <div className="step">
              <button
                className="square"
                aria-label="上一个案例"
                onClick={() => replay(scenarios[(pos + scenarios.length - 1) % scenarios.length]!.id)}
              >
                <ChevronLeft />
              </button>
              <span>
                {pos + 1} / {scenarios.length}
              </span>
              <button
                className="square"
                aria-label="下一个案例"
                onClick={() => replay(scenarios[(pos + 1) % scenarios.length]!.id)}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <select aria-label="历史案例" value={demo.id} onChange={(e) => replay(e.target.value)}>
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <p className="muted">{demo.note} · 精简重构</p>
        </section>
      )}
      {!demo && ref && (
        <div className="source">
          <div className="between">
            <span className="muted">
              {source.mode === 'manual' ? '独立查看 · 已固定链接' : '跟随当前标签页'}
            </span>
            <span className="tools">
              {source.mode === 'manual' && (
                <button className="link" onClick={active}>
                  当前页
                </button>
              )}
              <button className="link" onClick={() => setAddress(!address)}>
                {address ? '收起' : '其他链接'}
              </button>
            </span>
          </div>
          {address && <Address open={open} />}
        </div>
      )}
      {ref ? (
        <Workspace
          key={ctx.id}
          target={ref}
          demo={demo}
          prefs={prefs}
          visible={ctx.visible}
          verify={ctx.verify}
          checking={ctx.checking && source.mode === 'active'}
        />
      ) : ctx.checking ? (
        <p className="pad">正在确认页面…</p>
      ) : (
        <Home denied={ctx.denied} open={open} replay={replay} />
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
