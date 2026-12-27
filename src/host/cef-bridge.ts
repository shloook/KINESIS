import { installKinesisBridge } from './bridge-factory';

interface CefBridgeTarget {
  __kinesisCefSend?: (json: string) => void;
}

const win = window as unknown as CefBridgeTarget;

installKinesisBridge({
  errorLabel: 'CEF host call failed.',
  unavailableLabel: 'Kinesis Chromium/CEF bridge unavailable for',
  send: (payload) => {
    const send = win.__kinesisCefSend;
    if (typeof send !== 'function') return false;
    send(JSON.stringify(payload));
    return true;
  },
});
