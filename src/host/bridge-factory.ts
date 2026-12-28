import '../renderer/polyfills/uint8ToHex';
import type { KinesisAPI, ShortcutAction, StatePatch, VoiceLiveEvent } from '@shared/ipc';
import type { GraphDelta, KinesisGraphAPI } from '@shared/ipc-contracts';

interface BridgeWindowTarget {
  __kinesisResolve?: (id: number, ok: boolean, value: unknown) => void;
  __kinesisEmit?: (event: string, payload: unknown) => void;
  kinesis?: KinesisAPI;
  kinesisGraph?: KinesisGraphAPI;
}

export interface BridgeTransport {
  errorLabel: string;
  unavailableLabel: string;
  send: (payload: { id: number; method: string; args: unknown[] }) => boolean;
}

function encodeBytes(val: unknown): unknown {
  if (val instanceof Uint8Array) {
    const chunkSize = 0x8000;
    const parts: string[] = [];
    for (let i = 0; i < val.length; i += chunkSize) {
      const slice = val.subarray(i, Math.min(val.length, i + chunkSize));
      parts.push(String.fromCharCode(...slice));
    }
    return { __kBytes: btoa(parts.join('')) };
  }
  if (Array.isArray(val)) return val.map(encodeBytes);
  return val;
}

function decodeBytes(val: unknown): unknown {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    if (typeof obj.__kBytes === 'string' && Object.keys(obj).length === 1) {
      const bin = atob(obj.__kBytes);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
      return out;
    }
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) copy[k] = decodeBytes(v);
    return copy;
  }
  if (Array.isArray(val)) return val.map(decodeBytes);
  return val;
}

function subscribe<T>(set: Set<(payload: T) => void>, listener: (payload: T) => void): () => void {
  set.add(listener);
  return () => set.delete(listener);
}

/**
 * Shared RPC & event bridge installer reused across host transports (CEF and WebKit)
 * so the typed `window.kinesis` and `window.kinesisGraph` contracts stay single-sourced.
 */
export function installKinesisBridge(transport: BridgeTransport): void {
  const win = window as unknown as BridgeWindowTarget;
  let nextReqId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  const stateListeners = new Set<(patch: StatePatch) => void>();
  const shortcutListeners = new Set<(action: ShortcutAction) => void>();
  const toastListeners = new Set<
    (toast: { id: string; message: string; tone: 'info' | 'success' | 'warning' | 'error' }) => void
  >();
  const voiceListeners = new Set<(event: VoiceLiveEvent) => void>();
  const graphListeners = new Set<(delta: GraphDelta) => void>();

  function invoke<T>(method: string, ...args: unknown[]): Promise<T> {
    const id = nextReqId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, {
        resolve: (value) => resolve(decodeBytes(value) as T),
        reject,
      });
      const sent = transport.send({ id, method, args: args.map(encodeBytes) });
      if (!sent) {
        pending.delete(id);
        reject(new Error(`${transport.unavailableLabel} "${method}".`));
      }
    });
  }

  win.__kinesisResolve = (id, ok, value) => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(value);
    else entry.reject(new Error(typeof value === 'string' ? value : transport.errorLabel));
  };

  win.__kinesisEmit = (event, payload) => {
    const decoded = decodeBytes(payload);
    if (event === 'state-patch') {
      for (const fn of stateListeners) fn(decoded as StatePatch);
    } else if (event === 'shortcut') {
      for (const fn of shortcutListeners) fn(decoded as ShortcutAction);
    } else if (event === 'toast') {
      for (const fn of toastListeners) {
        fn(decoded as { id: string; message: string; tone: 'info' | 'success' | 'warning' | 'error' });
      }
    } else if (event === 'voice-event') {
      for (const fn of voiceListeners) fn(decoded as VoiceLiveEvent);
    } else if (event === 'graph-updated') {
      for (const fn of graphListeners) fn(decoded as GraphDelta);
    }
  };

  const api: KinesisAPI = {
    getSnapshot: () => invoke('getSnapshot'),

    window: {
      minimize: () => invoke('window.minimize'),
      toggleMaximize: () => invoke('window.toggleMaximize'),
      close: () => invoke('window.close'),
      setLayoutInsets: (insets) => invoke('window.setLayoutInsets', insets),
      setOverlayActive: (active) => invoke('window.setOverlayActive', active),
    },

    tabs: {
      create: (url, options) => invoke('tabs.create', url, options),
      close: (tabId) => invoke('tabs.close', tabId),
      reopenClosed: () => invoke('tabs.reopenClosed'),
      activate: (tabId) => invoke('tabs.activate', tabId),
      navigate: (tabId, input) => invoke('tabs.navigate', tabId, input),
      back: (tabId) => invoke('tabs.back', tabId),
      forward: (tabId) => invoke('tabs.forward', tabId),
      reload: (tabId, hard) => invoke('tabs.reload', tabId, hard),
      stop: (tabId) => invoke('tabs.stop', tabId),
      togglePin: (tabId) => invoke('tabs.togglePin', tabId),
      toggleMute: (tabId) => invoke('tabs.toggleMute', tabId),
      duplicate: (tabId) => invoke('tabs.duplicate', tabId),
      reorder: (tabId, toIndex) => invoke('tabs.reorder', tabId, toIndex),
      moveToWorkspace: (tabId, workspaceId) => invoke('tabs.moveToWorkspace', tabId, workspaceId),
      setZoom: (tabId, factor) => invoke('tabs.setZoom', tabId, factor),
      find: (tabId, query, options) => invoke('tabs.find', tabId, query, options),
      stopFind: (tabId) => invoke('tabs.stopFind', tabId),
      closeOthers: (tabId) => invoke('tabs.closeOthers', tabId),
      print: (tabId, options) => invoke('tabs.print', tabId, options),
      printToPDF: (tabId, options) => invoke('tabs.printToPDF', tabId, options),
    },

    workspaces: {
      create: (input) => invoke('workspaces.create', input),
      update: (id, patch) => invoke('workspaces.update', id, patch),
      delete: (id) => invoke('workspaces.delete', id),
      switch: (id) => invoke('workspaces.switch', id),
      getStorageInfo: (id) => invoke('workspaces.getStorageInfo', id),
      clearStorage: (id) => invoke('workspaces.clearStorage', id),
    },

    bookmarks: {
      add: (input) => invoke('bookmarks.add', input),
      update: (id, patch) => invoke('bookmarks.update', id, patch),
      delete: (id) => invoke('bookmarks.delete', id),
      exportJson: () => invoke('bookmarks.exportJson'),
      importJson: (json) => invoke('bookmarks.importJson', json),
    },

    history: {
      delete: (id) => invoke('history.delete', id),
      clear: (workspaceId) => invoke('history.clear', workspaceId),
    },

    settings: {
      update: (patch) => invoke('settings.update', patch),
    },

    search: {
      setDefault: (id) => invoke('search.setDefault', id),
      addCustom: (input) => invoke('search.addCustom', input),
      updateCustom: (id, input) => invoke('search.updateCustom', id, input),
      deleteCustom: (id) => invoke('search.deleteCustom', id),
      resolveQuery: (input) => invoke('search.resolveQuery', input),
    },

    shield: {
      updateConfig: (patch) => invoke('shield.updateConfig', patch),
      toggleDomainAllowlist: (domain) => invoke('shield.toggleDomainAllowlist', domain),
      addCustomRule: (rule) => invoke('shield.addCustomRule', rule),
      removeCustomRule: (rule) => invoke('shield.removeCustomRule', rule),
      testUrl: (url) => invoke('shield.testUrl', url),
      resetStats: () => invoke('shield.resetStats'),
    },

    plugins: {
      toggle: (id) => invoke('plugins.toggle', id),
      installJson: (json) => invoke('plugins.installJson', json),
      installFolder: () => invoke('plugins.installFolder'),
      uninstall: (id) => invoke('plugins.uninstall', id),
      runCommand: (pluginId, commandId) => invoke('plugins.runCommand', pluginId, commandId),
      setTheme: (themeId) => invoke('plugins.setTheme', themeId),
      toggleSdk: (id) => invoke('plugins.toggleSdk', id),
      runSdkCommand: (pluginId, commandId) => invoke('plugins.runSdkCommand', pluginId, commandId),
    },

    wallpaper: {
      pickImage: () => invoke('wallpaper.pickImage'),
      saveBytes: (name, bytes) => invoke('wallpaper.saveBytes', name, bytes),
      clear: () => invoke('wallpaper.clear'),
    },

    theme: {
      broadcast: (payload) => invoke('theme.broadcast', payload),
    },

    docs: {
      list: () => invoke('docs.list'),
      pickAndAdd: () => invoke('docs.pickAndAdd'),
      readBuffer: (docId) => invoke('docs.readBuffer', docId),
      readChunk: (docId, begin, end) => invoke('docs.readChunk', docId, begin, end),
      updateTags: (docId, tags) => invoke('docs.updateTags', docId, tags),
      setLocked: (docId, locked) => invoke('docs.setLocked', docId, locked),
      remove: (docId) => invoke('docs.remove', docId),
    },

    autofill: {
      listProfiles: () => invoke('autofill.listProfiles'),
      saveProfile: (input) => invoke('autofill.saveProfile', input),
      deleteProfile: (id) => invoke('autofill.deleteProfile', id),
      fillActivePage: (profileId) => invoke('autofill.fillActivePage', profileId),
      undoLastFill: () => invoke('autofill.undoLastFill'),
      canUndo: () => invoke('autofill.canUndo'),
      getKeyBackend: () => invoke('autofill.getKeyBackend'),
    },

    pageNav: {
      toggleLinkHints: () => invoke('pageNav.toggleLinkHints'),
      getMinimap: () => invoke('pageNav.getMinimap'),
      scrollToRatio: (ratio) => invoke('pageNav.scrollToRatio', ratio),
      toggleReadingMode: () => invoke('pageNav.toggleReadingMode'),
    },

    whatsapp: {
      toggle: () => invoke('whatsapp.toggle'),
      reload: () => invoke('whatsapp.reload'),
      getState: () => invoke('whatsapp.getState'),
    },

    voice: {
      transcribe: (wavBytes, locale) => invoke('voice.transcribe', wavBytes, locale),
      startLive: (locale) => invoke('voice.startLive', locale),
      stopLive: (sessionId) => invoke('voice.stopLive', sessionId),
      cancelLive: (sessionId) => invoke('voice.cancelLive', sessionId),
    },

    devtools: {
      setMode: (mode) => invoke('devtools.setMode', mode),
      clearConsole: () => invoke('devtools.clearConsole'),
      evalInTab: (code) => invoke('devtools.evalInTab', code),
    },

    timeTravel: {
      get: (tabId, options) => invoke('timeTravel.get', tabId, options),
      replay: (tabId, options) => invoke('timeTravel.replay', tabId, options),
      explainWhy: (tabId, targetOrSeq, skippedSeqs) =>
        invoke('timeTravel.explainWhy', tabId, targetOrSeq, skippedSeqs),
      clear: (tabId) => invoke('timeTravel.clear', tabId),
    },

    downloads: {
      open: (id) => invoke('downloads.open', id),
      reveal: (id) => invoke('downloads.reveal', id),
      cancel: (id) => invoke('downloads.cancel', id),
      retry: (id) => invoke('downloads.retry', id),
      remove: (id) => invoke('downloads.remove', id),
      clearCompleted: () => invoke('downloads.clearCompleted'),
      clearAll: () => invoke('downloads.clearAll'),
    },

    print: {
      getPrinters: () => invoke('print.getPrinters'),
      previewPdf: (tabId, options) => invoke('print.previewPdf', tabId, options),
      execute: (tabId, options) => invoke('print.execute', tabId, options),
      openSystemPdf: (tabId, options) => invoke('print.openSystemPdf', tabId, options),
    },

    events: {
      onStatePatch: (listener) => subscribe(stateListeners, listener),
      onShortcut: (listener) => subscribe(shortcutListeners, listener),
      onToast: (listener) => subscribe(toastListeners, listener),
      onVoiceEvent: (listener) => subscribe(voiceListeners, listener),
    },
  };

  const graphApi: KinesisGraphAPI = {
    querySubgraph: (params) => invoke('graph.querySubgraph', params),
    searchNodes: (query, filters) => invoke('graph.searchNodes', query, filters),
    getNodeContext: (nodeId) => invoke('graph.getNodeContext', nodeId),
    pinNode: (nodeId, pinned) => invoke('graph.pinNode', nodeId, pinned),
    deleteNode: (nodeId, cascadeEdges) => invoke('graph.deleteNode', nodeId, cascadeEdges),
    getStats: () => invoke('graph.getStats'),
    getSettings: () => invoke('graph.getSettings'),
    updateSettings: (patch) => invoke('graph.updateSettings', patch),
    exportEncryptedSnapshot: () => invoke('graph.exportEncrypted'),
    importEncryptedSnapshot: () => invoke('graph.importEncrypted'),
    pruneExpired: () => invoke('graph.pruneExpired'),
    shredLocalMemory: () => invoke('graph.shredLocalMemory'),
    seedSampleMemory: () => invoke('graph.seedSample'),
    onGraphUpdated: (callback) => subscribe(graphListeners, callback),
  };

  win.kinesis = api;
  win.kinesisGraph = graphApi;
}
