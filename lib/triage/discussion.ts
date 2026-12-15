import type { Comment, Snapshot } from '../types'
import {
  extract,
  versionSummary,
  versionFields,
  type Facts,
  type Requirement,
  type Material,
} from './material'

type Request = {
  fields: Map<Requirement, Comment>
  reply?: Comment
}

function answer(facts: Facts, field: Requirement) {
  return field === 'version' ? versionSummary(facts) : facts[field]
}

function askedFor(voice: string): Requirement[] {
  const prompt =
    /\b(?:could you|can you|would you|please|provide|share|post|attach|need|what|which|send|can we get)\b|请|能否|可以.{0,6}[吗么]|可否|需要|提供|补充|什么版本|哪个版本/i
  const negative =
    /\b(?:do(?:es)?(?: not|n['’]t)|no need|not (?:needed|required|necessary)|unnecessary|without)\b|请勿|不用|不必|不需|无需|不要|不再需要/i
  return voice.split(/[。！？!?;；]|\.(?=\s)/).flatMap((sentence) => {
    if (!prompt.test(sentence)) return []
    return sentence
      .split(/[,，\n]|\b(?:but|instead)\b|但是|但请/i)
      .filter((part) => !negative.test(part))
      .flatMap(requestFields)
  })
}

function requestFields(text: string): Requirement[] {
  const fields: Requirement[] = []
  if (
    /\brepro(?:duction|ducer)?\b(?!\s+steps?\b)|minimal (?:example|demo|sample|repo|project)|codesandbox|stackblitz|最小.{0,3}(?:复现|重现|示例)(?!步骤)|复现(?:项目|链接|示例)/i.test(
      text,
    )
  )
    fields.push('repro')
  if (/\bsteps?\b|how to reproduce|步骤|复现方法|启动命令/i.test(text)) fields.push('steps')
  if (/\bversions?\b|版本/i.test(text)) fields.push(...versionFields(text))
  if (/\b(?:environment|OS|browser)\b|环境|操作系统|浏览器/i.test(text)) fields.push('env')
  if (/\blogs?\b|stack trace|error message|日志|堆栈|报错信息/i.test(text)) fields.push('logs')
  if (/\bexpect(?:ed)?\b|预期|期望/i.test(text)) fields.push('expected')
  if (/\bactual(?:ly)?\b|实际表现|实际结果/i.test(text)) fields.push('actual')
  return fields
}

const edited =
  /(?:updated|edited|changed|added).{0,40}(?:initial|original|first|description|issue body)|(?:initial post|original (?:post|issue)|first post|description|issue body).{0,30}(?:updated|edited|changed)|(?:已更新|已改|已补充|更新了|修改了).{0,6}(?:首帖|原文|正文|原帖|描述)|(?:首帖|原帖|正文|描述).{0,6}(?:更新|修改|补充)/i
const thanksOnly =
  /^(?:(?:ok(?:ay)?|thanks?(?: a lot)?|thank you|got it|收到|好的|谢谢|感谢|明白)[\s,，。.!！]*)+$/i
const trustedBot = /^(?:github-actions(?:\[bot\])?|vscodebot|vue-bot)$/i

export function readDiscussion(snapshot: Snapshot, initial: Material) {
  const facts: Facts = { ...initial.facts }
  const comments = [...snapshot.comments].sort((a, b) => a.created.localeCompare(b.created) || a.id - b.id)
  let request: Request | undefined
  const sources = new Map<Requirement, Comment>()
  let answered: Comment | undefined
  let revision: Comment | undefined
  let conflict: Comment | undefined
  let maintainer: Comment | undefined
  for (const c of comments) {
    const member = c.role === 'member'
    if (member) maintainer = c
    if (
      !member &&
      c.role !== 'author' &&
      c.role !== 'other' &&
      !(c.role === 'bot' && trustedBot.test(c.author))
    )
      continue
    const { facts: supplied, voice, hasAttachment } = extract(c.body, 'comment')
    if (member || c.role === 'bot') {
      const asked = askedFor(voice)
      if (asked.length) {
        // An earlier update cannot satisfy a new request made after it.
        revision = undefined
        conflict = undefined
        request ??= { fields: new Map() }
        for (const field of asked) {
          if (member || !request.fields.has(field)) request.fields.set(field, c)
        }
        request.reply = undefined
      }
      continue
    }
    if (c.role === 'other') {
      // Never attribute a second reporter's version to the first.
      if (request && /same (?:issue|problem|error)|同样|也遇到/i.test(voice)) {
        const theirs = versionSummary(supplied)
        const original = versionSummary(facts)
        if (theirs && original && theirs !== original) conflict = c
      }
      continue
    }

    if (edited.test(voice)) {
      revision = c
      if (request && snapshot.previousBody !== undefined) {
        const before = extract(snapshot.previousBody).facts
        for (const [field, prompt] of request.fields) {
          const current = answer(initial.facts, field)
          if (current && current !== answer(before, field)) {
            answered = prompt
            request.fields.delete(field)
          }
        }
      }
    }
    const suppliedFields = Object.keys(supplied) as Requirement[]
    if (suppliedFields.length) {
      Object.assign(facts, supplied)
      for (const field of suppliedFields) sources.set(field, c)
    }
    if (!request) continue
    if (!suppliedFields.length && !hasAttachment && thanksOnly.test(voice.trim())) continue
    for (const [field, prompt] of request.fields) {
      if (!answer(supplied, field)) continue
      answered = prompt
      request.fields.delete(field)
    }
    if (!request.fields.size) {
      request = undefined
      conflict = undefined
    } else if (voice.trim() || hasAttachment || suppliedFields.length) {
      request.reply = c
    }
  }
  // Combine versions only for display, after merging each author's updates.
  const versions = versionSummary(facts)
  if (versions) facts.version = versions
  // Preserve the material that enables reproduction when later replies add metadata.
  const supplements = new Set<Comment>()
  const trigger = sources.get('repro') ?? sources.get('steps')
  if (trigger) supplements.add(trigger)
  for (const source of Array.from(sources.values()).reverse()) supplements.add(source)
  return { facts, sources, request, supplements: [...supplements], answered, revision, conflict, maintainer }
}
