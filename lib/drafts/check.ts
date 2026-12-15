// Run both after generation and after manual changes. Never auto-post.
export function draftRisk(text: string, allowed?: number): string | undefined {
  if (/\bduplicate\s+of\b|^\s*[\/\\][a-z][\w-]*/im.test(text)) return '可能触发 GitHub 判重或机器人命令'
  if (/(^|[^\w])@[\w-]+/u.test(text)) return '包含账号提及'
  if (/[a-z][\w+.-]*:\/\/|www\.|\]\s*\(|<[^>]+>/i.test(text)) return '包含外部链接或标记'
  if (/[\w-]+\/[\w.-]+#\d+/.test(text)) return '包含其他仓库的编号'
  for (const match of text.matchAll(/#(\d+)/g)) {
    if (match[1] !== String(allowed)) return '包含未确认的编号'
  }
}
