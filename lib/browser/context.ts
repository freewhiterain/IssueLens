import { useCallback, useEffect, useRef, useState } from 'react'
import type { Ref } from '../types'

export function parseIssue(raw?: string): Ref | undefined {
  if (!raw || /[\\\u0000-\u001f]/.test(raw) || /(?:^|\/)\.{1,2}(?:\/|$)|%2e/i.test(raw.split(/[?#]/)[0]!))
    return
  try {
    const url = new URL(raw.trim())
    const match = /^\/([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100})\/issues\/([1-9]\d*)\/?$/i.exec(url.pathname)
    if (url.origin !== 'https://github.com' || url.username || url.password || !match) return
    const number = Number(match[3])
    if (Number.isSafeInteger(number)) return { repo: match[1] + '/' + match[2], number }
  } catch {
    return
  }
}

export const issueUrl = (ref: Ref) => 'https://github.com/' + ref.repo + '/issues/' + ref.number
export type Source = { mode: 'active' } | { mode: 'manual'; ref: Ref } | { mode: 'demo'; id: string }
type Tab = { id?: number; ref?: Ref; denied?: boolean }

export function useSource() {
  const [source, setSource] = useState<Source>({ mode: 'active' })
  const [tab, setTab] = useState<Tab>({})
  const [visible, setVisible] = useState(!document.hidden)
  const [checking, setChecking] = useState(true)
  const sequence = useRef(0)
  const ownWindow = useRef<number | undefined>(undefined)
  const currentTab = useRef<number | undefined>(undefined)

  const check = useCallback(async () => {
    const seq = ++sequence.current
    setChecking(true)
    let next: Tab = {}
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (active) {
        next = { id: active.id, ref: parseIssue(active.url), denied: !active.url }
        if (seq === sequence.current) ownWindow.current = active.windowId
      }
    } catch {
      next = { denied: true }
    }
    if (seq !== sequence.current) return
    currentTab.current = next.id
    setTab(next)
    setChecking(false)
    return next
  }, [])

  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void check()
    }
    const activated = (info: { tabId: number; windowId: number }) => {
      if (ownWindow.current === undefined || ownWindow.current === info.windowId) {
        if (currentTab.current !== info.tabId) setTab({})
        refresh()
      }
    }
    const updated = (id: number, change: { url?: string; status?: string }, t: chrome.tabs.Tab) => {
      if (
        (id === currentTab.current || (t.active && t.windowId === ownWindow.current)) &&
        (change.url !== undefined || change.status !== undefined)
      )
        refresh()
    }
    const removed = (id: number) => {
      if (id === currentTab.current) {
        setTab({})
        refresh()
      }
    }
    const hidden = () => {
      sequence.current++
      setVisible(false)
    }
    const shown = () => {
      if (document.hidden) hidden()
      else {
        setVisible(true)
        refresh()
      }
    }
    const message = (msg: { type?: string; windowId?: number }, sender: chrome.runtime.MessageSender) => {
      if (
        sender.id === chrome.runtime.id &&
        msg?.type === 'focus-active-issue' &&
        msg.windowId === ownWindow.current
      ) {
        setSource({ mode: 'active' })
        refresh()
      }
    }

    document.addEventListener('visibilitychange', shown)
    window.addEventListener('pagehide', hidden)
    window.addEventListener('pageshow', shown)
    chrome.tabs.onActivated.addListener(activated)
    chrome.tabs.onUpdated.addListener(updated)
    chrome.tabs.onRemoved.addListener(removed)
    chrome.runtime.onMessage.addListener(message)
    refresh()
    return () => {
      sequence.current++
      document.removeEventListener('visibilitychange', shown)
      window.removeEventListener('pagehide', hidden)
      window.removeEventListener('pageshow', shown)
      chrome.tabs.onActivated.removeListener(activated)
      chrome.tabs.onUpdated.removeListener(updated)
      chrome.tabs.onRemoved.removeListener(removed)
      chrome.runtime.onMessage.removeListener(message)
    }
  }, [check])

  const ref = source.mode === 'manual' ? source.ref : tab.ref
  const id =
    source.mode === 'demo'
      ? source.id
      : source.mode + ':' + (source.mode === 'active' ? tab.id : '') + ':' + (ref ? issueUrl(ref) : '')
  async function verify() {
    if (document.hidden) return false
    if (source.mode !== 'active') return true
    const latest = await check()
    return !!(latest?.ref && ref && latest.id === tab.id && issueUrl(latest.ref) === issueUrl(ref))
  }
  return { source, setSource, ref, id, visible, checking, denied: tab.denied, verify, check }
}
