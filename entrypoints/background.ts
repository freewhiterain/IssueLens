import { defineBackground } from 'wxt/utils/define-background'

export default defineBackground(() => {
  chrome.action.onClicked.addListener((tab) => {
    const windowId = tab.windowId
    void chrome.sidePanel
      .open({ windowId })
      .then(() => {
        // A newly created panel queries its tab itself. An existing panel may be in replay mode.
        void chrome.runtime.sendMessage({ type: 'focus-active-issue', windowId }).catch(() => {})
      })
      .catch(() => console.warn('无法打开侧栏，请重试。'))
  })
})
