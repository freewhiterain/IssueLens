import { defineConfig } from 'wxt'

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'IssueLens',
    minimum_chrome_version: '116',
    action: { default_title: '在 IssueLens 中分析当前页面' },
    permissions: ['activeTab', 'sidePanel', 'storage'],
    host_permissions: ['https://api.github.com/*'],
    optional_host_permissions: ['http://127.0.0.1/*'],
  },
  vite: () => ({ build: { target: 'chrome116' } }),
})
