const enableActionPanel = () => {
  if (!chrome.sidePanel) return
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
    // Older Edge builds expose sidePanel without setPanelBehavior.
  })
}

enableActionPanel()
chrome.runtime.onInstalled.addListener(enableActionPanel)
