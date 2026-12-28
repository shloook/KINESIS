import type { KinesisAPI } from '@shared/ipc';

/**
 * Single typed gateway through which all renderer hooks and UI components
 * communicate with the Electron core process via the preload contextBridge.
 * UI components must import from this module (or typed hooks) rather than
 * touching `window.kinesis` or any Electron/Node API directly.
 */
function getBridge(): KinesisAPI {
  if (!window.kinesis) {
    throw new Error('Kinesis IPC bridge (window.kinesis) is unavailable in this context.');
  }
  return window.kinesis;
}

export const kinesisService: KinesisAPI = {
  getSnapshot: () => getBridge().getSnapshot(),

  window: {
    minimize: () => getBridge().window.minimize(),
    toggleMaximize: () => getBridge().window.toggleMaximize(),
    close: () => getBridge().window.close(),
    setLayoutInsets: (insets) => getBridge().window.setLayoutInsets(insets),
    setOverlayActive: (active) => getBridge().window.setOverlayActive(active),
  },

  tabs: {
    create: (url, options) => getBridge().tabs.create(url, options),
    close: (tabId) => getBridge().tabs.close(tabId),
    reopenClosed: () => getBridge().tabs.reopenClosed(),
    activate: (tabId) => getBridge().tabs.activate(tabId),
    navigate: (tabId, input) => getBridge().tabs.navigate(tabId, input),
    back: (tabId) => getBridge().tabs.back(tabId),
    forward: (tabId) => getBridge().tabs.forward(tabId),
    reload: (tabId, hard) => getBridge().tabs.reload(tabId, hard),
    stop: (tabId) => getBridge().tabs.stop(tabId),
    togglePin: (tabId) => getBridge().tabs.togglePin(tabId),
    toggleMute: (tabId) => getBridge().tabs.toggleMute(tabId),
    duplicate: (tabId) => getBridge().tabs.duplicate(tabId),
    reorder: (tabId, toIndex) => getBridge().tabs.reorder(tabId, toIndex),
    moveToWorkspace: (tabId, workspaceId) => getBridge().tabs.moveToWorkspace(tabId, workspaceId),
    setZoom: (tabId, factor) => getBridge().tabs.setZoom(tabId, factor),
    find: (tabId, query, options) => getBridge().tabs.find(tabId, query, options),
    stopFind: (tabId) => getBridge().tabs.stopFind(tabId),
    closeOthers: (tabId) => getBridge().tabs.closeOthers(tabId),
    print: (tabId, options) => getBridge().tabs.print(tabId, options),
    printToPDF: (tabId, options) => getBridge().tabs.printToPDF(tabId, options),
  },

  workspaces: {
    create: (input) => getBridge().workspaces.create(input),
    update: (id, patch) => getBridge().workspaces.update(id, patch),
    delete: (id) => getBridge().workspaces.delete(id),
    switch: (id) => getBridge().workspaces.switch(id),
    getStorageInfo: (id) => getBridge().workspaces.getStorageInfo(id),
    clearStorage: (id) => getBridge().workspaces.clearStorage(id),
  },

  bookmarks: {
    add: (input) => getBridge().bookmarks.add(input),
    update: (id, patch) => getBridge().bookmarks.update(id, patch),
    delete: (id) => getBridge().bookmarks.delete(id),
    exportJson: () => getBridge().bookmarks.exportJson(),
    importJson: (json) => getBridge().bookmarks.importJson(json),
  },

  history: {
    delete: (id) => getBridge().history.delete(id),
    clear: (workspaceId) => getBridge().history.clear(workspaceId),
  },

  settings: {
    update: (patch) => getBridge().settings.update(patch),
  },

  search: {
    setDefault: (id) => getBridge().search.setDefault(id),
    addCustom: (input) => getBridge().search.addCustom(input),
    updateCustom: (id, input) => getBridge().search.updateCustom(id, input),
    deleteCustom: (id) => getBridge().search.deleteCustom(id),
    resolveQuery: (input) => getBridge().search.resolveQuery(input),
  },

  shield: {
    updateConfig: (patch) => getBridge().shield.updateConfig(patch),
    toggleDomainAllowlist: (domain) => getBridge().shield.toggleDomainAllowlist(domain),
    addCustomRule: (rule) => getBridge().shield.addCustomRule(rule),
    removeCustomRule: (rule) => getBridge().shield.removeCustomRule(rule),
    testUrl: (url) => getBridge().shield.testUrl(url),
    resetStats: () => getBridge().shield.resetStats(),
  },

  plugins: {
    toggle: (id) => getBridge().plugins.toggle(id),
    installJson: (json) => getBridge().plugins.installJson(json),
    installFolder: () => getBridge().plugins.installFolder(),
    uninstall: (id) => getBridge().plugins.uninstall(id),
    runCommand: (pluginId, commandId) => getBridge().plugins.runCommand(pluginId, commandId),
    setTheme: (themeId) => getBridge().plugins.setTheme(themeId),
    toggleSdk: (id) => getBridge().plugins.toggleSdk(id),
    runSdkCommand: (pluginId, commandId) => getBridge().plugins.runSdkCommand(pluginId, commandId),
  },

  wallpaper: {
    pickImage: () => getBridge().wallpaper.pickImage(),
    saveBytes: (name, bytes) => getBridge().wallpaper.saveBytes(name, bytes),
    clear: () => getBridge().wallpaper.clear(),
  },

  theme: {
    broadcast: (payload) => getBridge().theme.broadcast(payload),
  },

  docs: {
    list: () => getBridge().docs.list(),
    pickAndAdd: () => getBridge().docs.pickAndAdd(),
    readBuffer: (docId) => getBridge().docs.readBuffer(docId),
    readChunk: (docId, begin, end) => getBridge().docs.readChunk(docId, begin, end),
    updateTags: (docId, tags) => getBridge().docs.updateTags(docId, tags),
    setLocked: (docId, locked) => getBridge().docs.setLocked(docId, locked),
    remove: (docId) => getBridge().docs.remove(docId),
  },

  autofill: {
    listProfiles: () => getBridge().autofill.listProfiles(),
    saveProfile: (input) => getBridge().autofill.saveProfile(input),
    deleteProfile: (id) => getBridge().autofill.deleteProfile(id),
    fillActivePage: (profileId) => getBridge().autofill.fillActivePage(profileId),
    undoLastFill: () => getBridge().autofill.undoLastFill(),
    canUndo: () => getBridge().autofill.canUndo(),
    getKeyBackend: () => getBridge().autofill.getKeyBackend(),
  },

  pageNav: {
    toggleLinkHints: () => getBridge().pageNav.toggleLinkHints(),
    getMinimap: () => getBridge().pageNav.getMinimap(),
    scrollToRatio: (ratio) => getBridge().pageNav.scrollToRatio(ratio),
    toggleReadingMode: () => getBridge().pageNav.toggleReadingMode(),
  },

  whatsapp: {
    toggle: () => getBridge().whatsapp.toggle(),
    reload: () => getBridge().whatsapp.reload(),
    getState: () => getBridge().whatsapp.getState(),
  },

  voice: {
    transcribe: (wavBytes, locale) => getBridge().voice.transcribe(wavBytes, locale),
    startLive: (locale) => getBridge().voice.startLive(locale),
    stopLive: (sessionId) => getBridge().voice.stopLive(sessionId),
    cancelLive: (sessionId) => getBridge().voice.cancelLive(sessionId),
  },

  devtools: {
    setMode: (mode) => getBridge().devtools.setMode(mode),
    clearConsole: () => getBridge().devtools.clearConsole(),
    evalInTab: (code) => getBridge().devtools.evalInTab(code),
  },

  timeTravel: {
    get: (tabId, options) => getBridge().timeTravel.get(tabId, options),
    replay: (tabId, options) => getBridge().timeTravel.replay(tabId, options),
    explainWhy: (tabId, targetOrSeq, skippedSeqs) =>
      getBridge().timeTravel.explainWhy(tabId, targetOrSeq, skippedSeqs),
    clear: (tabId) => getBridge().timeTravel.clear(tabId),
  },

  downloads: {
    open: (id) => getBridge().downloads.open(id),
    reveal: (id) => getBridge().downloads.reveal(id),
    cancel: (id) => getBridge().downloads.cancel(id),
    retry: (id) => getBridge().downloads.retry(id),
    remove: (id) => getBridge().downloads.remove(id),
    clearCompleted: () => getBridge().downloads.clearCompleted(),
    clearAll: () => getBridge().downloads.clearAll(),
  },

  print: {
    getPrinters: () => getBridge().print.getPrinters(),
    previewPdf: (tabId, options) => getBridge().print.previewPdf(tabId, options),
    execute: (tabId, options) => getBridge().print.execute(tabId, options),
    openSystemPdf: (tabId, options) => getBridge().print.openSystemPdf(tabId, options),
  },

  events: {
    onStatePatch: (listener) => getBridge().events.onStatePatch(listener),
    onShortcut: (listener) => getBridge().events.onShortcut(listener),
    onToast: (listener) => getBridge().events.onToast(listener),
    onVoiceEvent: (listener) => getBridge().events.onVoiceEvent(listener),
  },
};
