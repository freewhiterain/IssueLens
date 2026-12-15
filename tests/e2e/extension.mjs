import { chromium } from 'playwright'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const folder = resolve('.output/chrome-mv3')
const manifest = JSON.parse(await readFile(resolve(folder, 'manifest.json'), 'utf8'))
assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'sidePanel', 'storage'])
assert.deepEqual(manifest.host_permissions, ['https://api.github.com/*'])
assert.deepEqual(manifest.optional_host_permissions, ['http://127.0.0.1/*'])
assert(!manifest.content_scripts && !manifest.action.default_popup && manifest.side_panel)
await mkdir('test-results', { recursive: true })
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  headless: true,
  args: ['--disable-extensions-except=' + folder, '--load-extension=' + folder],
  viewport: { width: 378, height: 840 },
  locale: 'zh-CN',
})
const errors = [],
  traffic = []
let page
try {
  const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 10000 }))
  const origin = new URL(worker.url()).host
  console.log('IssueLens production ID', origin)
  page = await ctx.newPage()
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) traffic.push([r.method(), r.url()])
  })
  const open = () => page.goto('chrome-extension://' + origin + '/sidepanel.html')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const example = async (id) => {
    await page.getByLabel('历史案例').selectOption(id)
    await page.locator('.next h2').waitFor()
  }
  async function shot(name) {
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.evaluate(() => document.fonts.ready)
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'horizontal overflow ' + name,
    )
    await page.screenshot({ path: 'test-results/' + name + '.png', fullPage: true })
  }
  await open()
  await page.locator('.home').waitFor()
  await shot('home')
  const address = page.getByLabel('公开 Issue 链接')
  await address.fill('https://github.com/example/demo/pull/2')
  await button('分析链接').click()
  await page.getByRole('alert').waitFor()
  await button('历史回放').click()
  await page.locator('textarea').waitFor()
  const text = page.getByLabel('可编辑草稿')
  assert.match(await text.inputValue(), /both servers/)
  await button('中文').click()
  assert.match(await text.inputValue(), /端口/)
  await shot('missing')
  await text.fill('我的回复')
  await button('EN').click()
  await button('中文').click()
  assert.equal(await text.inputValue(), '我的回复')
  await text.fill('Duplicate of #88')
  await page.getByText(/可能触发/).waitFor()
  await button('恢复原稿').click()
  await button('复制草稿').click()
  await button('已复制').waitFor()
  await example('vue-waiting')
  assert.equal(await text.count(), 0)
  await page.getByText('等待作者补充').waitFor()
  await button('下一个案例').click()
  await button('复制清单').waitFor()
  assert.match(await text.inputValue(), /watchCalls/)
  await shot('replied')
  await example('vite-warning')
  await page.getByText('优先核对 #15890').waitFor()
  await button('确认关联并起草').first().click()
  assert.match(await text.inputValue(), /#15890/)
  await button('忽略').first().click()
  await button('恢复忽略项').click()
  await example('desktop-pin')
  await button('换一种搜法').click()
  await page.getByText('优先核对 #8183').waitFor()
  await page.locator('summary').filter({ hasText: '对照真实处理' }).click()
  await page.getByText(/维护者指向/).waitFor()
  await shot('desktop')
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  for (const id of [
    'vite-missing',
    'vue-waiting',
    'vue-replied',
    'vite-warning',
    'desktop-pin',
    'vue-proposal',
    'vite-edited',
    'vite-closed',
  ]) {
    await example(id)
    await shot('dark-' + id)
  }
  assert.equal(await text.count(), 0)
  assert.deepEqual(traffic, [])
  console.log('Passed: 8 offline cases, bilingual edits, clipboard, compare, 320px dark, no network')
  await button('当前页').click()
  await page.setViewportSize({ width: 378, height: 840 })
  await page.emulateMedia({ colorScheme: 'light' })
  const item = (n) => ({
    id: n,
    number: n,
    title: 'Server fails to start',
    body: '### Describe the bug\nServer exits with EADDRINUSE.\n### Steps to reproduce\n_No response_',
    user: { id: 11, login: 'tester', type: 'User' },
    html_url: 'https://github.com/example/project/issues/' + n,
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    labels: [],
    comments: 0,
    locked: false,
    state: 'open',
    type: { name: 'Bug' },
  })
  let searched = 0,
    reads = 0
  await ctx.route('https://api.github.com/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/search/issues') {
      searched++
      if (searched === 2) return route.fulfill({ status: 422, json: {} })
      return route.fulfill({ json: { items: [], total_count: 0, incomplete_results: false } })
    }
    if (url.pathname.includes('/contents/')) return route.fulfill({ status: 404, json: {} })
    const num = Number(url.pathname.split('/').pop())
    reads++
    const report = item(num)
    if (reads === 2) {
      report.updated_at = '2026-02-02T00:00:00Z'
      report.title = 'Updated title'
      report.body += '\n### System Info\nNode 22.13.0'
    }
    return route.fulfill({ json: report, headers: { 'Cache-Control': 'max-age=3600' } })
  })
  await address.fill('https://github.com/example/project/issues/123')
  await button('分析链接').click()
  await button('复制草稿').waitFor()
  await page.getByText(/检索 1/).waitFor()
  assert.equal(searched, 1)
  await text.fill('保留编辑')
  await page.getByLabel('补搜关键词').fill('ports')
  await button('换一种搜法').click()
  await page.getByText(/精简关键词/).waitFor()
  await page.getByText(/检索 1/).waitFor()
  assert.equal(searched, 2)
  await button('刷新').click()
  await page.getByText('Updated title').waitFor()
  assert.equal(await text.inputValue(), '保留编辑')
  await button('保留我的编辑').click()
  await page.locator('summary').filter({ hasText: '报告信息' }).click()
  await button('检查仓库表单').click()
  await page.getByText(/继续使用通用检查/).waitFor()
  assert.equal(reads, 2)
  // Pasting another link starts a new review even if the previous fetch is slow.
  const a = 'https://github.com/example/project/issues/123'
  const b = 'https://github.com/example/project/issues/456'
  const slow = 'https://api.github.com/repos/example/project/issues/456'
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  await ctx.route(slow, async (route) => {
    await gate
    await route.fulfill({ json: { ...item(456), title: 'Late response for B' } }).catch(() => {})
  })
  const switchTo = async (url) => {
    await button('其他链接').click()
    await address.fill(url)
    await button('分析链接').click()
  }
  const pendingB = page.waitForRequest(slow)
  await switchTo(b)
  await pendingB
  assert.equal(await text.count(), 0)
  const cancelled = page.waitForEvent('requestfailed', (r) => r.url() === slow)
  await switchTo(a)
  release()
  await cancelled
  await page.getByText('Updated title').waitFor()
  assert.equal(await page.getByText('Late response for B').count(), 0)
  assert.notEqual(await text.inputValue(), '保留编辑')
  await page.getByText(/检索 1/).waitFor()
  assert.equal(reads, 2)
  await page.clock.setFixedTime(new Date(Date.now() + 65_000))
  await button('复制草稿').click()
  await page.getByText(/内容可能已过期/).waitFor()
  console.log('Passed: slow A → B → A, cancellation, draft isolation and stale copy guard')
  assert(traffic.every(([m, url]) => m === 'GET' && url.startsWith('https://api.github.com/')))
  assert.deepEqual(errors, [])
  console.log(
    'Passed: GET only, manual URL, failed secondary search, refresh, draft retention, template fallback',
  )
} catch (e) {
  if (page) console.error((await page.locator('body').innerText()).slice(0, 1200), errors)
  throw e
} finally {
  await ctx.close()
}
