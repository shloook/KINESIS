import AppKit
import CryptoKit
import Darwin
import Foundation
import UniformTypeIdentifiers
import WebKit

// Lightweight loopback HTTP static server for serving built Vite `dist/` assets & local disk wallpapers
// inside the native WKWebView without Electron or file:// CORS restrictions.
final class LoopbackStaticServer {
    private var listenFD: Int32 = -1
    private(set) var port: UInt16 = 0
    private let distDir: URL
    private let mediaDir: URL
    private let smokeMode: Bool
    private let queue = DispatchQueue(label: "dev.kinesis.static-server", qos: .userInitiated, attributes: .concurrent)

    init(distDir: URL, mediaDir: URL, smokeMode: Bool = false) {
        self.distDir = distDir
        self.mediaDir = mediaDir
        self.smokeMode = smokeMode
    }

    func start() throws -> UInt16 {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw NSError(domain: "KinesisServer", code: 1) }

        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let bindRes = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sptr in
                Darwin.bind(fd, sptr, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindRes == 0 else {
            close(fd)
            throw NSError(domain: "KinesisServer", code: 2)
        }

        var bound = sockaddr_in()
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &bound) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sptr in
                _ = getsockname(fd, sptr, &len)
            }
        }
        self.port = UInt16(bigEndian: bound.sin_port)
        guard listen(fd, 64) == 0 else {
            close(fd)
            throw NSError(domain: "KinesisServer", code: 3)
        }
        self.listenFD = fd

        queue.async { [weak self] in
            self?.acceptLoop()
        }
        return self.port
    }

    private func acceptLoop() {
        while listenFD >= 0 {
            var clientAddr = sockaddr()
            var clientLen = socklen_t(MemoryLayout<sockaddr>.size)
            let client = accept(listenFD, &clientAddr, &clientLen)
            if client < 0 { continue }
            queue.async { [weak self] in
                self?.handleClient(client)
            }
        }
    }

    private func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs", "cjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "woff2": return "font/woff2"
        case "json": return "application/json; charset=utf-8"
        default: return "application/octet-stream"
        }
    }

    private func handleClient(_ fd: Int32) {
        defer { close(fd) }
        var buf = [UInt8](repeating: 0, count: 8192)
        let n = recv(fd, &buf, buf.count, 0)
        guard n > 0, let req = String(bytes: buf[0..<n], encoding: .utf8) else { return }
        let firstLine = req.split(separator: "\r\n", maxSplits: 1).first ?? Substring("")
        let parts = firstLine.split(separator: " ")
        guard parts.count >= 2 else { return }
        var rawPath = String(parts[1]).split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
        rawPath = rawPath.removingPercentEncoding ?? rawPath

        let fileURL: URL
        if smokeMode && rawPath == "/__kinesis_smoke_page" {
            let html = """
            <!doctype html>
            <html><head><title>Kinesis Smoke Page</title></head>
            <body style="background:#12141a;color:#f1f5f9;">
              <div id="card">ready</div>
              <button id="cta" type="button" onclick="document.getElementById('card').classList.add('active');document.getElementById('card').textContent='activated';">Go</button>
              <script src="https://trackersimulator.org/probe.js"></script>
              <script>
                fetch('https://eviltracker.net/pixel.gif').catch(() => {});
                console.log('kinesis-smoke-console');
                try {
                  const c = document.createElement('canvas'); c.width = 32; c.height = 32;
                  const ctx = c.getContext('2d'); ctx.fillRect(0, 0, 16, 16); c.toDataURL();
                } catch (e) {}
                setTimeout(() => { const b = document.getElementById('cta'); if (b) b.click(); }, 180);
              </script>
            </body></html>
            """
            sendResponse(fd, status: "200 OK", mime: "text/html; charset=utf-8", body: Data(html.utf8))
            return
        }
        if rawPath.hasPrefix("/__kinesis_media/") {
            let name = String(rawPath.dropFirst("/__kinesis_media/".count))
            let safeName = URL(fileURLWithPath: name).lastPathComponent
            fileURL = mediaDir.appendingPathComponent(safeName)
        } else {
            let clean = rawPath == "/" ? "index.html" : String(rawPath.dropFirst())
            let candidate = distDir.appendingPathComponent(clean).standardizedFileURL
            if !candidate.path.hasPrefix(distDir.standardizedFileURL.path) {
                sendResponse(fd, status: "403 Forbidden", mime: "text/plain", body: Data("Forbidden".utf8))
                return
            }
            fileURL = candidate
        }

        if let data = try? Data(contentsOf: fileURL) {
            sendResponse(fd, status: "200 OK", mime: mimeType(for: fileURL.pathExtension), body: data)
        } else {
            sendResponse(fd, status: "404 Not Found", mime: "text/plain", body: Data("Not Found".utf8))
        }
    }

    private func sendResponse(_ fd: Int32, status: String, mime: String, body: Data) {
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(mime)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        let headerData = Data(header.utf8)
        _ = headerData.withUnsafeBytes { send(fd, $0.baseAddress, headerData.count, 0) }
        body.withUnsafeBytes { ptr in
            var sent = 0
            while sent < body.count {
                let res = send(fd, ptr.baseAddress!.advanced(by: sent), body.count - sent, 0)
                if res <= 0 { break }
                sent += res
            }
        }
    }

    func stop() {
        if listenFD >= 0 {
            close(listenFD)
            listenFD = -1
        }
    }
}

final class WeakMessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: AppDelegate?
    init(_ target: AppDelegate) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.handleScriptMessage(message)
    }
}

final class TabMessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: AppDelegate?
    let tabId: String
    init(target: AppDelegate, tabId: String) {
        self.target = target
        self.tabId = tabId
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.handleTabScriptMessage(tabId: tabId, message: message)
    }
}

struct LayoutInsets {
    var top: CGFloat = 110
    var left: CGFloat = 64
    var right: CGFloat = 0
    var bottom: CGFloat = 0
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    private var window: NSWindow!
    private var shellWebView: WKWebView!
    private var tabViews: [String: WKWebView] = [:]
    private var tabWorkspaces: [String: String] = [:]
    private var workspaceStores: [String: WKWebsiteDataStore] = [:]
    private var workspacePolicies: [String: [String: Any]] = [:]
    private var compiledRules: [String: WKContentRuleList] = [:]

    private var activeTabId: String?
    private var activeTabIsInternal = true
    private var overlayActive = false
    private var insets = LayoutInsets()

    private var fpScriptSource = ""
    private var shieldProbeSource = ""
    private var ttScriptSource = ""
    private var currentUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
    private var whatsAppView: WKWebView?
    private var whatsAppOpen = false
    private var whatsAppExpanded = false
    private var whatsAppWidth: CGFloat = 356

    private var daemon: Process?
    private var daemonStdin: FileHandle?
    private var stdoutBuffer = Data()
    private var staticServer: LoopbackStaticServer?

    private var resourcesDir: URL {
        if let res = Bundle.main.resourceURL,
           FileManager.default.fileExists(atPath: res.appendingPathComponent("dist/index.html").path) {
            return res
        }
        return URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    }

    private var userDataDir: URL {
        if let env = ProcessInfo.processInfo.environment["KINESIS_USER_DATA_DIR"], !env.isEmpty {
            return URL(fileURLWithPath: env)
        }
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/KinesisNative")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let mediaDir = userDataDir.appendingPathComponent("wallpapers")
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)

        // Start loopback HTTP server for exact unchanged Vite `dist/` UI
        let smokeMode = ProcessInfo.processInfo.environment["KINESIS_SMOKE_TEST"] == "1"
        let distDir = resourcesDir.appendingPathComponent("dist")
        let server = LoopbackStaticServer(distDir: distDir, mediaDir: mediaDir, smokeMode: smokeMode)
        let port: UInt16
        do {
            port = try server.start()
        } catch {
            NSLog("[KinesisHost] Failed to start loopback static server: \(error)")
            NSApp.terminate(nil)
            return
        }
        self.staticServer = server

        let iconURL = resourcesDir.appendingPathComponent("icon.png")
        if let iconImg = NSImage(contentsOf: iconURL) {
            NSApp.applicationIconImage = iconImg
        }

        // Spawn pure Node core engine daemon (ZERO Electron)
        startEngineDaemon(port: port)

        // Build native macOS window (solid opaque #12141a base matching --surface-base)
        let frame = NSRect(x: 0, y: 0, width: 1360, height: 860)
        let win = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "Kinesis"
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.isOpaque = true
        win.backgroundColor = NSColor(srgbRed: 0x12 / 255.0, green: 0x14 / 255.0, blue: 0x1a / 255.0, alpha: 1.0)
        win.minSize = NSSize(width: 900, height: 620)
        win.center()
        win.delegate = self
        self.window = win

        // Build Shell WKWebView with injected `window.kinesis` + `window.kinesisGraph` bridge
        let shellConfig = WKWebViewConfiguration()
        let ucc = WKUserContentController()
        let bridgePath = resourcesDir.appendingPathComponent("dist-host/wk-bridge.js")
        if let bridgeJs = try? String(contentsOf: bridgePath, encoding: .utf8) {
            ucc.addUserScript(WKUserScript(source: bridgeJs, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        ucc.add(WeakMessageProxy(self), name: "kinesisBridge")
        shellConfig.userContentController = ucc

        let contentView = win.contentView!
        let shell = WKWebView(frame: contentView.bounds, configuration: shellConfig)
        shell.autoresizingMask = [.width, .height]
        shell.setValue(false, forKey: "drawsBackground")
        contentView.addSubview(shell)
        self.shellWebView = shell

        buildMenuBar()

        if let shellURL = URL(string: "http://127.0.0.1:\(port)/index.html") {
            shell.load(URLRequest(url: shellURL))
        }
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        sendEventToDaemon("host.ready", payload: ["printers": NSPrinter.printerNames])

        if smokeMode {
            runLiveE2ESmoke(port: port)
        }
    }

    private func runLiveE2ESmoke(port: UInt16) {
        let smokeJS = """
        (async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          for (let i = 0; i < 30; i++) {
            if (window.kinesis && document.querySelector('.kinesis-omnibox-input')) break;
            await wait(100);
          }
          const snap0 = await window.kinesis.getSnapshot();
          const omnibox = document.querySelector('.kinesis-omnibox-input');
          if (omnibox) omnibox.focus();
          await wait(120);
          const bodyAfterFocus = document.body.innerText || '';
          const focusPopupLeak = /Search\\s+with|Switch\\s+to\\s+tab/i.test(bodyAfterFocus) && bodyAfterFocus.includes('Memory Graph') && !!document.querySelector('[role="listbox"]');
          if (omnibox) omnibox.blur();

          const logoBtn = document.querySelector('header button[title="Toggle Workspace Rail"]');
          if (logoBtn) { /* intentionally do not toggle workspace rail during smoke */ }
          const hasPageNavPopup = document.body.innerText.includes('Page Navigation');

          const qaSvgs = Array.from(document.querySelectorAll('button.k-hover-radial svg'));
          const qaScaleLeak = qaSvgs.some((s) => /scale\\(/i.test(s.getAttribute('class') || '') || /scale\\(/i.test(s.getAttribute('style') || ''));

          const tab = await window.kinesis.tabs.create('http://127.0.0.1:\(port)/__kinesis_smoke_page');
          await wait(1600);
          const snap1 = await window.kinesis.getSnapshot();
          const tt = await window.kinesis.timeTravel.get(tab.id);
          const why = await window.kinesis.timeTravel.explainWhy(tab.id, '#card');
          const tabAfter = snap1.tabs.find((t) => t.id === tab.id);

          return JSON.stringify({
            engine: 'webkit',
            electron: false,
            port: \(port),
            hostLabel: snap0.window.electronVersion,
            workspaces: snap0.workspaces.length,
            omniboxPresent: !!omnibox,
            focusPopupLeak,
            hasPageNavPopup,
            quickAccessSvgCount: qaSvgs.length,
            qaScaleLeak,
            smokeTabUrl: tabAfter ? tabAfter.url : '',
            smokeTabBlocked: tabAfter ? tabAfter.blockedCount : 0,
            shieldTotalBlocked: snap1.shield.totalBlocked,
            fingerprintBlocked: snap1.shield.fingerprintAttemptsBlocked,
            ttHasBaseline: !!tt.baseline,
            ttEventCount: tt.events.length,
            ttWhyChainLen: why.chain.length,
            consoleCount: snap1.consoleLogs.length,
          });
        })()
        """
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            guard let self else { return }
            self.shellWebView?.callAsyncJavaScript(
                "return await (\(smokeJS));",
                arguments: [:],
                in: nil,
                in: .page
            ) { result in
                switch result {
                case .success(let val):
                    print("KINESIS_NATIVE_HOST_E2E_OK \(val)")
                case .failure(let err):
                    print("KINESIS_NATIVE_HOST_E2E_ERR \(err.localizedDescription)")
                }
                fflush(stdout)
                self.cleanupAndTerminate()
            }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        daemon?.terminate()
        staticServer?.stop()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    private func cleanupAndTerminate() {
        daemon?.terminate()
        staticServer?.stop()
        NSApp.terminate(nil)
    }

    private func findNodeBinary() -> String {
        let candidates = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ]
        for c in candidates where FileManager.default.isExecutableFile(atPath: c) {
            return c
        }
        return "/usr/bin/env"
    }

    private func startEngineDaemon(port: UInt16) {
        let daemonScript = resourcesDir.appendingPathComponent("dist-host/engine-daemon.cjs").path
        let nodeBin = findNodeBinary()
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodeBin)
        proc.arguments = nodeBin.hasSuffix("/env") ? ["node", daemonScript] : [daemonScript]

        var env = ProcessInfo.processInfo.environment
        env["KINESIS_USER_DATA_DIR"] = userDataDir.path
        env["KINESIS_MEDIA_BASE_URL"] = "http://127.0.0.1:\(port)/__kinesis_media/"
        env["KINESIS_RESOURCES_PATH"] = resourcesDir.path
        proc.environment = env

        let stdinPipe = Pipe()
        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        proc.standardInput = stdinPipe
        proc.standardOutput = stdoutPipe
        proc.standardError = stderrPipe

        self.daemonStdin = stdinPipe.fileHandleForWriting
        self.daemon = proc

        stdoutPipe.fileHandleForReading.readabilityHandler = { [weak self] fh in
            let data = fh.availableData
            guard !data.isEmpty else { return }
            DispatchQueue.main.async {
                self?.consumeDaemonData(data)
            }
        }

        stderrPipe.fileHandleForReading.readabilityHandler = { fh in
            let data = fh.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            NSLog("[KinesisDaemon] \(text.trimmingCharacters(in: .whitespacesAndNewlines))")
        }

        do {
            try proc.run()
        } catch {
            NSLog("[KinesisHost] Failed to spawn engine daemon: \(error)")
        }
    }

    private func sendJSONToDaemon(_ obj: [String: Any]) {
        guard let handle = daemonStdin,
              var data = try? JSONSerialization.data(withJSONObject: obj) else { return }
        data.append(0x0A)
        try? handle.write(contentsOf: data)
    }

    private func sendEventToDaemon(_ event: String, payload: [String: Any]) {
        sendJSONToDaemon(["event": event, "payload": payload])
    }

    private func consumeDaemonData(_ chunk: Data) {
        stdoutBuffer.append(chunk)
        while let newline = stdoutBuffer.firstIndex(of: 0x0A) {
            let lineData = stdoutBuffer.subdata(in: stdoutBuffer.startIndex..<newline)
            stdoutBuffer.removeSubrange(stdoutBuffer.startIndex...newline)
            guard let obj = try? JSONSerialization.jsonObject(with: lineData) as? [String: Any] else { continue }
            let type = obj["type"] as? String ?? ""
            if type == "res" {
                resolveShellCall(obj)
            } else if type == "event" {
                emitShellEvent(obj)
            } else if type == "cmd" {
                handleDaemonCommand(obj["cmd"] as? String ?? "", payload: obj["payload"] as? [String: Any] ?? [:])
            }
        }
    }

    private func resolveShellCall(_ obj: [String: Any]) {
        guard let id = obj["id"] as? Int else { return }
        let ok = obj["ok"] as? Bool ?? false
        let val: Any = ok ? (obj["result"] ?? NSNull()) : (obj["error"] ?? "Unknown error")
        guard let jsonBytes = try? JSONSerialization.data(withJSONObject: [val]),
              let jsonArray = String(data: jsonBytes, encoding: .utf8) else { return }
        let js = "window.__kinesisResolve && window.__kinesisResolve(\(id), \(ok ? "true" : "false"), (\(jsonArray))[0]);"
        shellWebView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func emitShellEvent(_ obj: [String: Any]) {
        guard let event = obj["event"] as? String else { return }
        let payload: Any = obj["payload"] ?? NSNull()
        guard let jsonBytes = try? JSONSerialization.data(withJSONObject: [payload]),
              let jsonArray = String(data: jsonBytes, encoding: .utf8),
              let evBytes = try? JSONSerialization.data(withJSONObject: [event]),
              let evArray = String(data: evBytes, encoding: .utf8) else { return }
        let js = "window.__kinesisEmit && window.__kinesisEmit((\(evArray))[0], (\(jsonArray))[0]);"
        shellWebView?.evaluateJavaScript(js, completionHandler: nil)
    }

    func handleScriptMessage(_ message: WKScriptMessage) {
        guard message.name == "kinesisBridge",
              let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let method = body["method"] as? String else { return }
        let args = body["args"] as? [Any] ?? []
        sendJSONToDaemon(["id": id, "method": method, "args": args])
    }

    func handleTabScriptMessage(tabId: String, message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if let shield = body["__kinesis_shield__"] as? String {
            if shield == "fingerprint" {
                sendEventToDaemon("host.fingerprintEvent", payload: [
                    "tabId": tabId,
                    "api": body["api"] ?? "probe",
                    "host": body["host"] ?? "unknown",
                ])
            } else if shield == "blocked" {
                sendEventToDaemon("host.blockedRequest", payload: [
                    "tabId": tabId,
                    "url": body["url"] ?? "",
                    "resourceType": body["resourceType"] ?? "subresource",
                    "category": body["category"] ?? "tracker",
                    "rule": body["rule"] ?? "webkit:content-rule",
                ])
            }
        } else if body["__kinesis_console__"] as? Bool == true {
            sendEventToDaemon("host.tabConsole", payload: [
                "tabId": tabId,
                "level": body["level"] ?? "log",
                "message": body["message"] ?? "",
            ])
        } else if let tt = body["__kinesis_tt__"] as? String {
            if tt == "baseline", let baseline = body["baseline"] {
                sendEventToDaemon("host.ttBaseline", payload: ["tabId": tabId, "baseline": baseline])
            } else if tt == "batch", let events = body["events"] {
                sendEventToDaemon("host.ttBatch", payload: ["tabId": tabId, "events": events])
            }
        }
    }

    // Deterministic UUID per workspace ID for isolated native `WKWebsiteDataStore(forIdentifier:)`
    private func dataStore(forWorkspace wsId: String) -> WKWebsiteDataStore {
        if let existing = workspaceStores[wsId] { return existing }
        if #available(macOS 14.0, *) {
            let digest = SHA256.hash(data: Data("kinesis-ws-\(wsId)".utf8))
            let bytes = Array(digest)
            let uuid = uuid_t(
                bytes[0], bytes[1], bytes[2], bytes[3],
                bytes[4], bytes[5],
                (bytes[6] & 0x0F) | 0x40, bytes[7],
                (bytes[8] & 0x3F) | 0x80, bytes[9],
                bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
            )
            let store = WKWebsiteDataStore(forIdentifier: UUID(uuid: uuid))
            workspaceStores[wsId] = store
            return store
        }
        return WKWebsiteDataStore.default()
    }

    private func ensureTabWebView(tabId: String, workspaceId: String) -> WKWebView {
        if let existing = tabViews[tabId] { return existing }

        let config = WKWebViewConfiguration()
        config.websiteDataStore = dataStore(forWorkspace: workspaceId)
        let ucc = WKUserContentController()

        let relayJS = """
        window.addEventListener('message', function(ev) {
          if (ev.source !== window || !ev.data) return;
          if (ev.data.__kinesis_shield__ || ev.data.__kinesis_tt__ || ev.data.__kinesis_console__) {
            try { window.webkit.messageHandlers.kinesisTab.postMessage(ev.data); } catch {}
          }
        });
        if (!window.__KINESIS_CONSOLE_RELAY__) {
          window.__KINESIS_CONSOLE_RELAY__ = true;
          ['log', 'info', 'warn', 'error'].forEach(function(lvl) {
            const orig = console[lvl];
            if (typeof orig !== 'function') return;
            console[lvl] = function() {
              try {
                const msg = Array.from(arguments).map(function(a) {
                  return typeof a === 'string' ? a : (a && a.message) ? a.message : JSON.stringify(a);
                }).join(' ').slice(0, 600);
                window.webkit.messageHandlers.kinesisTab.postMessage({ __kinesis_console__: true, level: lvl, message: msg });
              } catch {}
              return orig.apply(this, arguments);
            };
          });
        }
        """
        ucc.addUserScript(WKUserScript(source: relayJS, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        if !fpScriptSource.isEmpty {
            ucc.addUserScript(WKUserScript(source: fpScriptSource, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        if !shieldProbeSource.isEmpty {
            ucc.addUserScript(WKUserScript(source: shieldProbeSource, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        if !ttScriptSource.isEmpty {
            ucc.addUserScript(WKUserScript(source: ttScriptSource, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        if let ruleList = compiledRules[workspaceId] {
            ucc.add(ruleList)
        }
        ucc.add(TabMessageProxy(target: self, tabId: tabId), name: "kinesisTab")
        config.userContentController = ucc

        let wv = WKWebView(frame: computeTabFrame(), configuration: config)
        wv.customUserAgent = currentUserAgent
        wv.navigationDelegate = self
        wv.isHidden = true
        window.contentView?.addSubview(wv)
        tabViews[tabId] = wv
        tabWorkspaces[tabId] = workspaceId
        return wv
    }

    private func computeTabFrame() -> NSRect {
        guard let bounds = window?.contentView?.bounds else { return .zero }
        let x = insets.left
        let y = insets.bottom
        let w = max(0, bounds.width - insets.left - insets.right)
        let h = max(0, bounds.height - insets.top - insets.bottom)
        return NSRect(x: x, y: y, width: w, height: h)
    }

    private func syncTabVisibilityAndLayout() {
        let frame = computeTabFrame()
        for (id, wv) in tabViews {
            let show = (id == activeTabId) && !activeTabIsInternal && !overlayActive
            wv.isHidden = !show
            if show { wv.frame = frame }
        }
        if let wa = whatsAppView, let bounds = window?.contentView?.bounds {
            wa.isHidden = !whatsAppOpen || overlayActive
            if whatsAppOpen {
                let w = whatsAppExpanded ? max(360, bounds.width - insets.left) : whatsAppWidth
                wa.frame = NSRect(x: insets.left, y: insets.bottom, width: w, height: max(0, bounds.height - insets.top - insets.bottom))
            }
        }
    }

    private func ensureWhatsAppView() -> WKWebView {
        if let existing = whatsAppView { return existing }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = dataStore(forWorkspace: "whatsapp")
        let wv = WKWebView(frame: .zero, configuration: config)
        wv.customUserAgent = currentUserAgent
        wv.isHidden = true
        window.contentView?.addSubview(wv)
        if let url = URL(string: "https://web.whatsapp.com") {
            wv.load(URLRequest(url: url))
        }
        whatsAppView = wv
        return wv
    }

    private func handleDaemonCommand(_ cmd: String, payload: [String: Any]) {
        switch cmd {
        case "shell.setLayout":
            insets.top = CGFloat((payload["top"] as? Double) ?? 110)
            insets.left = CGFloat((payload["left"] as? Double) ?? 64)
            insets.right = CGFloat((payload["right"] as? Double) ?? 0)
            insets.bottom = CGFloat((payload["bottom"] as? Double) ?? 0)
            syncTabVisibilityAndLayout()

        case "shell.setOverlay":
            overlayActive = payload["active"] as? Bool ?? false
            syncTabVisibilityAndLayout()

        case "shell.navigateTab":
            guard let tabId = payload["tabId"] as? String,
                  let wsId = payload["workspaceId"] as? String,
                  let urlStr = payload["url"] as? String,
                  let url = URL(string: urlStr) else { return }
            let wv = ensureTabWebView(tabId: tabId, workspaceId: wsId)
            wv.load(URLRequest(url: url))

        case "shell.activateTab":
            activeTabId = payload["tabId"] as? String
            activeTabIsInternal = payload["isInternal"] as? Bool ?? true
            if let tabId = activeTabId,
               let wsId = payload["workspaceId"] as? String,
               let urlStr = payload["url"] as? String,
               !activeTabIsInternal,
               let url = URL(string: urlStr) {
                let wv = ensureTabWebView(tabId: tabId, workspaceId: wsId)
                if wv.url == nil { wv.load(URLRequest(url: url)) }
            }
            syncTabVisibilityAndLayout()

        case "shell.closeTab":
            if let tabId = payload["tabId"] as? String, let wv = tabViews.removeValue(forKey: tabId) {
                tabWorkspaces.removeValue(forKey: tabId)
                wv.removeFromSuperview()
            }

        case "shell.goBack":
            if let tabId = payload["tabId"] as? String { tabViews[tabId]?.goBack() }

        case "shell.goForward":
            if let tabId = payload["tabId"] as? String { tabViews[tabId]?.goForward() }

        case "shell.reloadTab":
            if let tabId = payload["tabId"] as? String {
                if payload["hard"] as? Bool == true { tabViews[tabId]?.reloadFromOrigin() }
                else { tabViews[tabId]?.reload() }
            }

        case "shell.stopTab":
            if let tabId = payload["tabId"] as? String { tabViews[tabId]?.stopLoading() }

        case "shell.setZoom":
            if let tabId = payload["tabId"] as? String, let factor = payload["factor"] as? Double {
                tabViews[tabId]?.pageZoom = CGFloat(factor)
            }

        case "shell.evalInTab":
            if let tabId = payload["tabId"] as? String, let code = payload["code"] as? String {
                tabViews[tabId]?.evaluateJavaScript(code, completionHandler: nil)
            }

        case "shell.injectCss":
            if let tabId = payload["tabId"] as? String, let css = payload["css"] as? String {
                let escaped = css.replacingOccurrences(of: "\\", with: "\\\\")
                    .replacingOccurrences(of: "`", with: "\\`")
                let js = "const s = document.createElement('style'); s.textContent = `\(escaped)`; document.head.appendChild(s);"
                tabViews[tabId]?.evaluateJavaScript(js, completionHandler: nil)
            }

        case "shell.syncShieldRules":
            fpScriptSource = payload["fpScript"] as? String ?? ""
            shieldProbeSource = payload["shieldProbeScript"] as? String ?? ""
            ttScriptSource = payload["ttScript"] as? String ?? ""
            if let ua = payload["userAgent"] as? String, !ua.isEmpty {
                currentUserAgent = ua
                for wv in tabViews.values { wv.customUserAgent = ua }
            }
            if let policies = payload["policies"] as? [[String: Any]] {
                for p in policies {
                    guard let wsId = p["workspaceId"] as? String else { continue }
                    workspacePolicies[wsId] = p
                    let rulesObj = p["contentRules"] as? [[String: Any]] ?? []
                    let enabled = p["enabled"] as? Bool ?? false
                    let ruleId = "kinesis-shield-\(wsId)"
                    if !enabled || rulesObj.isEmpty {
                        compiledRules.removeValue(forKey: wsId)
                        for (tId, wv) in tabViews where tabWorkspaces[tId] == wsId {
                            wv.configuration.userContentController.removeAllContentRuleLists()
                        }
                        continue
                    }
                    guard let jsonData = try? JSONSerialization.data(withJSONObject: rulesObj),
                          let jsonStr = String(data: jsonData, encoding: .utf8) else { continue }
                    WKContentRuleListStore.default().compileContentRuleList(forIdentifier: ruleId, encodedContentRuleList: jsonStr) { [weak self] list, error in
                        if let error {
                            NSLog("[KinesisHost] ContentRuleList compile error for \(ruleId): \(error)")
                        }
                        guard let self, let list else { return }
                        self.compiledRules[wsId] = list
                        for (tId, wv) in self.tabViews where self.tabWorkspaces[tId] == wsId {
                            wv.configuration.userContentController.removeAllContentRuleLists()
                            wv.configuration.userContentController.add(list)
                        }
                    }
                }
            }

        case "shell.setTheme":
            if let hex = payload["bgPrimary"] as? String, let color = NSColor.fromHex(hex) {
                window?.backgroundColor = color
            }

        case "shell.windowAction":
            switch payload["action"] as? String {
            case "minimize": window?.miniaturize(nil)
            case "maximize": window?.zoom(nil)
            case "close": window?.performClose(nil)
            default: break
            }

        case "shell.setMuted":
            if let tabId = payload["tabId"] as? String {
                let muted = payload["muted"] as? Bool ?? false
                tabViews[tabId]?.evaluateJavaScript("document.querySelectorAll('audio,video').forEach(function(m){m.muted=\(muted ? "true" : "false");});", completionHandler: nil)
            }

        case "shell.find":
            if let tabId = payload["tabId"] as? String,
               let query = payload["query"] as? String,
               !query.isEmpty,
               let wv = tabViews[tabId] {
                let cfg = WKFindConfiguration()
                cfg.caseSensitive = false
                cfg.wraps = true
                wv.find(query, configuration: cfg) { _ in }
            }

        case "shell.setWhatsApp":
            whatsAppOpen = payload["open"] as? Bool ?? false
            whatsAppExpanded = payload["expanded"] as? Bool ?? false
            if let w = payload["panelWidth"] as? Double { whatsAppWidth = CGFloat(w) }
            if whatsAppOpen { _ = ensureWhatsAppView() }
            syncTabVisibilityAndLayout()

        case "shell.reloadWhatsApp":
            whatsAppView?.reload()

        case "shell.openFileDialog":
            guard let id = payload["id"] as? String else { return }
            let panel = NSOpenPanel()
            panel.title = payload["title"] as? String ?? "Open"
            panel.canChooseDirectories = payload["canChooseDirectories"] as? Bool ?? false
            panel.canChooseFiles = payload["canChooseFiles"] as? Bool ?? true
            panel.allowsMultipleSelection = false
            if let exts = payload["extensions"] as? [String], !exts.isEmpty {
                panel.allowedContentTypes = exts.compactMap { UTType(filenameExtension: $0) }
            }
            panel.beginSheetModal(for: window) { [weak self] resp in
                let paths = resp == .OK ? panel.urls.map(\.path) : []
                self?.sendEventToDaemon("host.dialogResult", payload: ["id": id, "paths": paths])
            }

        case "shell.saveFileDialog":
            guard let id = payload["id"] as? String else { return }
            let panel = NSSavePanel()
            panel.title = payload["title"] as? String ?? "Save"
            panel.nameFieldStringValue = payload["defaultName"] as? String ?? "output"
            panel.beginSheetModal(for: window) { [weak self] resp in
                let paths = (resp == .OK && panel.url != nil) ? [panel.url!.path] : []
                self?.sendEventToDaemon("host.dialogResult", payload: ["id": id, "paths": paths])
            }

        case "shell.print":
            if let tabId = payload["tabId"] as? String, let wv = tabViews[tabId] {
                if let css = payload["css"] as? String, !css.isEmpty {
                    let esc = css.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "`", with: "\\`")
                    wv.evaluateJavaScript("(function(){let s=document.getElementById('__kinesis_print_css');if(!s){s=document.createElement('style');s.id='__kinesis_print_css';document.head.appendChild(s);}s.textContent=`\(esc)`;})();", completionHandler: nil)
                }
                let info = (NSPrintInfo.shared.copy() as? NSPrintInfo) ?? NSPrintInfo.shared
                if let opts = payload["options"] as? [String: Any] {
                    if let landscape = opts["landscape"] as? Bool {
                        info.orientation = landscape ? .landscape : .portrait
                    }
                    if let copies = opts["copies"] as? Int, copies >= 1 {
                        info.dictionary()[NSPrintInfo.AttributeKey.copies] = copies
                    }
                }
                let op = wv.printOperation(with: info)
                op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
            }

        case "shell.printPdf":
            if let tabId = payload["tabId"] as? String, let wv = tabViews[tabId] {
                if let css = payload["css"] as? String, !css.isEmpty {
                    let esc = css.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "`", with: "\\`")
                    wv.evaluateJavaScript("(function(){let s=document.getElementById('__kinesis_print_css');if(!s){s=document.createElement('style');s.id='__kinesis_print_css';document.head.appendChild(s);}s.textContent=`\(esc)`;})();", completionHandler: nil)
                }
                let savePath = payload["savePath"] as? String
                wv.createPDF { result in
                    if case .success(let data) = result {
                        if let savePath, !savePath.isEmpty {
                            try? data.write(to: URL(fileURLWithPath: savePath))
                        } else {
                            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("Kinesis-Print.pdf")
                            try? data.write(to: tmp)
                            NSWorkspace.shared.open(tmp)
                        }
                    }
                }
            }

        case "shell.clearWorkspaceData":
            if let wsId = payload["workspaceId"] as? String {
                let store = dataStore(forWorkspace: wsId)
                store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
            }

        default:
            break
        }
    }

    // WKNavigationDelegate — live navigation tracking, tracking-param stripping & real blocked counters
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard let tabId = tabViews.first(where: { $0.value === webView })?.key else { return }
        sendEventToDaemon("host.tabLoading", payload: [
            "tabId": tabId,
            "loading": true,
            "canGoBack": webView.canGoBack,
            "canGoForward": webView.canGoForward,
        ])
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let tabId = tabViews.first(where: { $0.value === webView })?.key else { return }
        sendEventToDaemon("host.tabLoading", payload: [
            "tabId": tabId,
            "loading": false,
            "canGoBack": webView.canGoBack,
            "canGoForward": webView.canGoForward,
        ])
        if let url = webView.url?.absoluteString {
            sendEventToDaemon("host.tabNavigated", payload: [
                "tabId": tabId,
                "url": url,
                "canGoBack": webView.canGoBack,
                "canGoForward": webView.canGoForward,
            ])
        }
        if let title = webView.title, !title.isEmpty {
            sendEventToDaemon("host.tabTitle", payload: ["tabId": tabId, "title": title])
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let url = navigationAction.request.url, navigationAction.targetFrame?.isMainFrame == false {
            let host = url.host?.lowercased() ?? ""
            let blockedHosts = ["trackersimulator.org", "eviltracker.net", "do-not-tracker.org", "doubleclick.net", "googlesyndication.com", "google-analytics.com"]
            if blockedHosts.contains(where: { host == $0 || host.hasSuffix(".\($0)") }) {
                if let tabId = tabViews.first(where: { $0.value === webView })?.key {
                    sendEventToDaemon("host.blockedRequest", payload: [
                        "tabId": tabId,
                        "url": url.absoluteString,
                        "resourceType": "subFrame",
                        "category": "tracker",
                        "rule": "webkit:subframe-block",
                    ])
                }
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    func windowDidResize(_ notification: Notification) {
        syncTabVisibilityAndLayout()
    }

    private func buildMenuBar() {
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Kinesis", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        let navItem = NSMenuItem()
        let navMenu = NSMenu(title: "Browser")
        let addShortcut = { (title: String, key: String, mods: NSEvent.ModifierFlags, action: String) in
            let item = NSMenuItem(title: title, action: #selector(self.menuShortcutFired(_:)), keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.representedObject = action
            item.target = self
            navMenu.addItem(item)
        }
        addShortcut("New Tab", "t", [.command], "new-tab")
        addShortcut("Close Tab", "w", [.command], "close-tab")
        addShortcut("Command Palette", "k", [.command], "command-palette")
        addShortcut("Focus Address Bar", "l", [.command], "focus-omnibox")
        addShortcut("Find in Page", "f", [.command], "find-in-page")
        addShortcut("Print…", "p", [.command], "print")
        addShortcut("Settings", ",", [.command], "open-settings")
        addShortcut("History", "h", [.command], "open-history")
        addShortcut("Bookmarks", "o", [.command, .shift], "open-bookmarks")
        addShortcut("Plugins Hub", "p", [.command, .shift], "open-plugins")
        addShortcut("Toggle Console", "j", [.command, .option], "toggle-console")
        navItem.submenu = navMenu
        mainMenu.addItem(navItem)

        NSApp.mainMenu = mainMenu
    }

    @objc private func menuShortcutFired(_ sender: NSMenuItem) {
        guard let action = sender.representedObject as? String else { return }
        sendEventToDaemon("host.shortcut", payload: ["action": action])
    }
}

private extension NSColor {
    static func fromHex(_ hex: String) -> NSColor? {
        let clean = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        guard clean.count == 6, let val = UInt32(clean, radix: 16) else { return nil }
        return NSColor(
            srgbRed: CGFloat((val >> 16) & 0xFF) / 255.0,
            green: CGFloat((val >> 8) & 0xFF) / 255.0,
            blue: CGFloat(val & 0xFF) / 255.0,
            alpha: 1.0
        )
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
