import { installKinesisBridge } from './bridge-factory';

interface WebKitBridgeTarget {
  webkit?: {
    messageHandlers?: {
      kinesisBridge?: { postMessage: (msg: unknown) => void };
    };
  };
}

const win = window as unknown as WebKitBridgeTarget;

installKinesisBridge({
  errorLabel: 'Native host call failed.',
  unavailableLabel: 'Kinesis native host bridge unavailable for',
  send: (payload) => {
    const handler = win.webkit?.messageHandlers?.kinesisBridge;
    if (!handler) return false;
    handler.postMessage(payload);
    return true;
  },
});
