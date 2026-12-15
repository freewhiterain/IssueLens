// Exercise a real toolbar action in an isolated temporary Chromium profile.
// The github.com tab is a static stand-in. Only the extension calls the live REST API.
import { chromium } from 'playwright'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const folder = resolve('.output/chrome-mv3')
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  headless: true,
  args: [
    '--disable-extensions-except=' + folder,
    '--load-extension=' + folder,
    '--enable-unsafe-extension-debugging',
  ],
  viewport: { width: 1280, height: 900 },
  locale: 'zh-CN',
})
async function until(fn, label) {
  const end = Date.now() + 20000
  while (Date.now() < end) {
    const value = await fn()
    if (value) return value
    await delay(150)
  }
  throw new Error('Timed out: ' + label)
}

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 6000 }))
  const id = new URL(sw.url()).host
  const tab = ctx.pages()[0]
  await ctx.route('https://github.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Test tab</h1>' }),
  )
  await tab.goto('https://github.com/vuejs/core/issues/15120')
  const client = await ctx.browser().newBrowserCDPSession()
  const { targetInfos } = await client.send('Target.getTargets', { filter: [{ type: 'tab' }] })
  const targetId = targetInfos.find((t) => t.url === tab.url()).targetId
  await client.send('Extensions.triggerAction', { id, targetId })
  const panel = await until(
    async () =>
      (await client.send('Target.getTargets')).targetInfos.find(
        (t) => t.url === 'chrome-extension://' + id + '/sidepanel.html',
      ),
    'open side panel',
  )
  // Native side panels are not part of context.pages(). Read visible text on our extension page.
  const { sessionId } = await client.send('Target.attachToTarget', {
    targetId: panel.targetId,
    flatten: false,
  })
  let seq = 0
  const text = (expression = 'document.body?.innerText') =>
    new Promise((resolve, reject) => {
      const req = ++seq
      const timer = setTimeout(() => reject(Error('Panel is not responding')), 4000)
      function receive(e) {
        if (e.sessionId !== sessionId) return
        const msg = JSON.parse(e.message)
        if (msg.id !== req) return
        clearTimeout(timer)
        client.off('Target.receivedMessageFromTarget', receive)
        resolve(msg.result?.result?.value || '')
      }
      client.on('Target.receivedMessageFromTarget', receive)
      const message = JSON.stringify({
        id: req,
        method: 'Runtime.evaluate',
        params: {
          expression,
          returnByValue: true,
        },
      })
      client.send('Target.sendMessageToTarget', { sessionId, message }).catch(reject)
    })
  async function expectReport(key, word) {
    const body = await until(
      async () => {
        const current = await text()
        if (current.includes('额度受限') || current.includes('无法连接')) throw Error(current)
        const match = typeof word === 'string' ? current.includes(word) : word.test(current)
        return current.includes(key) && match && current
      },
      key + ' ' + word,
    )
    console.log('Passed:', key, word)
    return body
  }
  const complete = /已读 ([1-9]\d*)\/\1\b/
  await expectReport('vuejs/core #15120', complete)
  await tab.evaluate(() => history.pushState({}, '', '/vitejs/vite/issues/17517'))
  const updated = await expectReport('vitejs/vite #17517', '重复')
  assert(!updated.includes('vuejs/core #15120'))
  await tab.evaluate(() => history.back())
  await expectReport('vuejs/core #15120', complete)
  await tab.evaluate(() => history.pushState({}, '', '/vuejs/core/issues'))
  await expectReport('从一条 Issue 开始', '历史回放')
  // The home page offers Vue #15120 as a replay, even with no active issue.
  assert.equal(
    await text("String(document.querySelectorAll('.workspace,.source,.decision,textarea').length)"),
    '0',
  )
  console.log('Native toolbar, same-origin navigation and clearing old issue passed.')
} finally {
  await ctx.close()
}
