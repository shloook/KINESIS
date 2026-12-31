// Cross-platform Chromium/CEF 156 host for Windows and Linux using CEF Views (Alloy style).
// Shares KinesisClient, ShieldMatcher, LoopbackStaticServer, and platform abstractions
// with the macOS host.

#if !defined(__APPLE__)

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <unordered_set>
#include <vector>

#if defined(_WIN32)
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  // Include winsock2.h before windows.h so windows.h doesn't pull in winsock.h v1.1.
  #include <winsock2.h>
  #include <ws2tcpip.h>
  #include <windows.h>
#else
  #include <fcntl.h>
  #include <signal.h>
  #include <sys/wait.h>
  #include <unistd.h>
#endif

#include "include/base/cef_callback.h"
#include "include/cef_app.h"
#include "include/cef_browser.h"
#include "include/cef_browser_process_handler.h"
#include "include/cef_command_line.h"
#include "include/cef_parser.h"
#include "include/cef_request_context.h"
#include "include/cef_task.h"
#include "include/cef_version.h"
#include "include/views/cef_browser_view.h"
#include "include/views/cef_browser_view_delegate.h"
#include "include/views/cef_window.h"
#include "include/views/cef_window_delegate.h"
#include "include/wrapper/cef_closure_task.h"
#include "kinesis_browser.h"
#include "kinesis_loopback.h"
#include "kinesis_platform.h"
#include "kinesis_shared.h"

namespace kinesis {

namespace {

double GetNumber(CefRefPtr<CefDictionaryValue> dict, const char* key, double fallback) {
  if (!dict || !dict->HasKey(key)) return fallback;
  auto t = dict->GetType(key);
  if (t == VTYPE_DOUBLE) return dict->GetDouble(key);
  if (t == VTYPE_INT) return static_cast<double>(dict->GetInt(key));
  return fallback;
}

class KinesisAlloyViewDelegate : public CefBrowserViewDelegate {
 public:
  cef_runtime_style_t GetBrowserRuntimeStyle() override { return CEF_RUNTIME_STYLE_ALLOY; }
 private:
  IMPLEMENT_REFCOUNTING(KinesisAlloyViewDelegate);
};

class KinesisPdfCallback : public CefPdfPrintCallback {
 public:
  explicit KinesisPdfCallback(bool openAfter) : openAfter_(openAfter) {}
  void OnPdfPrintFinished(const CefString& path, bool ok) override {
    if (ok && openAfter_) platform::OpenFileExternal(path.ToString());
  }
 private:
  bool openAfter_;
  IMPLEMENT_REFCOUNTING(KinesisPdfCallback);
};

class KinesisFileDialogCallback : public CefRunFileDialogCallback {
 public:
  using Handler = std::function<void(const std::vector<std::string>&)>;
  explicit KinesisFileDialogCallback(Handler h) : handler_(std::move(h)) {}
  void OnFileDialogDismissed(const std::vector<CefString>& file_paths) override {
    std::vector<std::string> paths;
    paths.reserve(file_paths.size());
    for (const auto& p : file_paths) paths.push_back(p.ToString());
    if (handler_) handler_(paths);
  }
 private:
  Handler handler_;
  IMPLEMENT_REFCOUNTING(KinesisFileDialogCallback);
};

struct LayoutInsets {
  double top = 110;
  double left = 64;
  double right = 0;
  double bottom = 0;
};

#if defined(_WIN32)
static std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return L"";
  int len = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return L"";
  std::wstring out(static_cast<size_t>(len), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), len);
  return out;
}
#endif

}  // namespace

class CrossHostController : public HostBridgeCallbacks {
 public:
  std::shared_ptr<std::atomic<bool>> alive = std::make_shared<std::atomic<bool>>(true);
  CefRefPtr<CefWindow> window;
  CefRefPtr<CefBrowserView> shellView;
  CefRefPtr<CefBrowser> shellBrowser;
  std::map<std::string, CefRefPtr<CefBrowserView>> tabViews;
  std::map<std::string, CefRefPtr<CefBrowser>> tabBrowsers;
  std::map<std::string, std::string> lastPdfDownloadUrl;
  std::map<std::string, CefRefPtr<CefDownloadItemCallback>> activeDownloads;
  std::map<std::string, std::string> tabWorkspaces;
  std::map<std::string, CefRefPtr<CefRequestContext>> workspaceContexts;
  CefRefPtr<CefBrowserView> whatsAppView;
  CefRefPtr<CefBrowser> whatsAppBrowser;

  std::mutex shieldMutex;
  std::shared_ptr<const std::unordered_set<std::string>> sharedEasylist;
  std::map<std::string, ShieldMatcher> shieldMatchers;

  std::string activeTabId;
  bool activeTabIsInternal = true;
  bool overlayActive = false;
  bool whatsAppOpen = false;
  LayoutInsets insets;

  std::string fpScript;
  std::string adScript;
  std::string ttScript;
  std::string resourcesDir;
  std::string userDataDir;
  std::string bridgeJs;
  bool smokeMode = false;
  uint16_t port = 0;

  std::unique_ptr<LoopbackStaticServer> staticServer;
  std::atomic<bool> daemonRunning{false};
  std::thread daemonReaderThread;
  std::mutex stdinMutex;

#if defined(_WIN32)
  HANDLE childStdinWrite = nullptr;
  HANDLE childStdoutRead = nullptr;
  HANDLE childProcess = nullptr;
#else
  int childStdinWrite = -1;
  int childStdoutRead = -1;
  pid_t childPid = -1;
#endif

  void SendJsonLineToDaemon(const std::string& rawJson) {
    std::string line = rawJson + "\n";
    std::lock_guard<std::mutex> lock(stdinMutex);
#if defined(_WIN32)
    if (!childStdinWrite) return;
    DWORD written = 0;
    WriteFile(childStdinWrite, line.data(), static_cast<DWORD>(line.size()), &written, nullptr);
#else
    if (childStdinWrite < 0) return;
    size_t off = 0;
    while (off < line.size()) {
      ssize_t n = write(childStdinWrite, line.data() + off, line.size() - off);
      if (n <= 0) break;
      off += static_cast<size_t>(n);
    }
#endif
  }

  void SendEventToDaemon(const std::string& eventName, CefRefPtr<CefDictionaryValue> payload) {
    auto root = CefDictionaryValue::Create();
    root->SetString("event", eventName);
    root->SetDictionary("payload", payload ? payload : CefDictionaryValue::Create());
    auto val = CefValue::Create();
    val->SetDictionary(root);
    std::string json = CefWriteJSON(val, JSON_WRITER_DEFAULT);
    if (!json.empty()) SendJsonLineToDaemon(json);
  }

  void StartDaemon() {
    std::string nodeBin = platform::FindNodeExecutable(resourcesDir);
    std::string daemonScript = resourcesDir + "/dist-host/engine-daemon.cjs";
    std::string mediaBase = "http://127.0.0.1:" + std::to_string(port) + "/__kinesis_media/";
    std::string chromeVer = std::to_string(CHROME_VERSION_MAJOR) + "." +
                            std::to_string(CHROME_VERSION_MINOR) + "." +
                            std::to_string(CHROME_VERSION_BUILD) + "." +
                            std::to_string(CHROME_VERSION_PATCH);

#if defined(_WIN32)
    SetEnvironmentVariableW(L"KINESIS_USER_DATA_DIR", Utf8ToWide(userDataDir).c_str());
    SetEnvironmentVariableW(L"KINESIS_MEDIA_BASE_URL", Utf8ToWide(mediaBase).c_str());
    SetEnvironmentVariableW(L"KINESIS_RESOURCES_PATH", Utf8ToWide(resourcesDir).c_str());
    SetEnvironmentVariableW(L"KINESIS_HOST_ENGINE", L"cef");
    SetEnvironmentVariableW(L"KINESIS_CHROME_VERSION", Utf8ToWide(chromeVer).c_str());

    SECURITY_ATTRIBUTES sa{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    HANDLE inRead = nullptr, outWrite = nullptr;
    if (!CreatePipe(&inRead, &childStdinWrite, &sa, 0) ||
        !CreatePipe(&childStdoutRead, &outWrite, &sa, 0)) {
      return;
    }
    SetHandleInformation(childStdinWrite, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(childStdoutRead, HANDLE_FLAG_INHERIT, 0);

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = inRead;
    si.hStdOutput = outWrite;
    si.hStdError = GetStdHandle(STD_ERROR_HANDLE);

    PROCESS_INFORMATION pi{};
    std::wstring cmdLine = L"\"" + Utf8ToWide(nodeBin) + L"\" \"" + Utf8ToWide(daemonScript) + L"\"";
    if (!CreateProcessW(nullptr, cmdLine.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW,
                        nullptr, nullptr, &si, &pi)) {
      CloseHandle(inRead);
      CloseHandle(outWrite);
      return;
    }
    CloseHandle(inRead);
    CloseHandle(outWrite);
    CloseHandle(pi.hThread);
    childProcess = pi.hProcess;
#else
    int inPipe[2];
    int outPipe[2];
    if (pipe(inPipe) != 0 || pipe(outPipe) != 0) return;

    pid_t pid = fork();
    if (pid < 0) return;
    if (pid == 0) {
      dup2(inPipe[0], STDIN_FILENO);
      dup2(outPipe[1], STDOUT_FILENO);
      close(inPipe[0]);
      close(inPipe[1]);
      close(outPipe[0]);
      close(outPipe[1]);
      setenv("KINESIS_USER_DATA_DIR", userDataDir.c_str(), 1);
      setenv("KINESIS_MEDIA_BASE_URL", mediaBase.c_str(), 1);
      setenv("KINESIS_RESOURCES_PATH", resourcesDir.c_str(), 1);
      setenv("KINESIS_HOST_ENGINE", "cef", 1);
      setenv("KINESIS_CHROME_VERSION", chromeVer.c_str(), 1);
      if (nodeBin == "/usr/bin/env") {
        execl("/usr/bin/env", "env", "node", daemonScript.c_str(), nullptr);
      } else {
        execl(nodeBin.c_str(), nodeBin.c_str(), daemonScript.c_str(), nullptr);
      }
      _exit(127);
    }
    close(inPipe[0]);
    close(outPipe[1]);
    childStdinWrite = inPipe[1];
    childStdoutRead = outPipe[0];
    childPid = pid;
#endif

    daemonRunning = true;
    daemonReaderThread = std::thread([this]() { ReadDaemonLoop(); });
  }

  void ReadDaemonLoop() {
    std::string pending;
    char buf[8192];
    while (daemonRunning) {
      int n = 0;
#if defined(_WIN32)
      DWORD readBytes = 0;
      if (!ReadFile(childStdoutRead, buf, sizeof(buf), &readBytes, nullptr) || readBytes == 0) break;
      n = static_cast<int>(readBytes);
#else
      n = static_cast<int>(read(childStdoutRead, buf, sizeof(buf)));
      if (n <= 0) break;
#endif
      pending.append(buf, static_cast<size_t>(n));
      size_t nl;
      while ((nl = pending.find('\n')) != std::string::npos) {
        std::string line = pending.substr(0, nl);
        pending.erase(0, nl + 1);
        std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
        CefPostTask(TID_UI, base::BindOnce([](CrossHostController* self,
                                              std::shared_ptr<std::atomic<bool>> a,
                                              std::string l) {
                      if (!a->load()) return;
                      self->HandleDaemonMessage(l);
                    },
                                           this, aliveFlag, std::move(line)));
      }
    }
  }

  void HandleDaemonMessage(const std::string& line) {
    CefString err;
    auto rootVal = CefParseJSONAndReturnError(line, JSON_PARSER_ALLOW_TRAILING_COMMAS, err);
    if (!rootVal || rootVal->GetType() != VTYPE_DICTIONARY) return;
    auto obj = rootVal->GetDictionary();
    const std::string type = obj->GetString("type");

    if (type == "res" && shellBrowser && shellBrowser->GetMainFrame()) {
      int id = obj->GetInt("id");
      bool ok = obj->GetBool("ok");
      auto resVal = ok ? obj->GetValue("result") : obj->GetValue("error");
      std::string payloadJson = "null";
      if (resVal) {
        auto wrap = CefListValue::Create();
        wrap->SetValue(0, resVal->Copy());
        auto wrapVal = CefValue::Create();
        wrapVal->SetList(wrap);
        std::string arr = CefWriteJSON(wrapVal, JSON_WRITER_DEFAULT);
        if (!arr.empty()) payloadJson = "(" + arr + ")[0]";
      }
      std::string js = "window.__kinesisResolve && window.__kinesisResolve(" +
                       std::to_string(id) + ", " + (ok ? "true" : "false") + ", " +
                       payloadJson + ");";
      shellBrowser->GetMainFrame()->ExecuteJavaScript(js, shellBrowser->GetMainFrame()->GetURL(), 1);
      return;
    }

    if (type == "event" && shellBrowser && shellBrowser->GetMainFrame()) {
      std::string ev = obj->GetString("event");
      auto pval = obj->GetValue("payload");
      std::string payloadJson = "null";
      if (pval) {
        auto wrap = CefListValue::Create();
        wrap->SetValue(0, pval->Copy());
        auto wrapVal = CefValue::Create();
        wrapVal->SetList(wrap);
        std::string arr = CefWriteJSON(wrapVal, JSON_WRITER_DEFAULT);
        if (!arr.empty()) payloadJson = "(" + arr + ")[0]";
      }
      std::string js = "window.__kinesisEmit && window.__kinesisEmit(" +
                       JsonEncodeString(ev) + ", " + payloadJson + ");";
      shellBrowser->GetMainFrame()->ExecuteJavaScript(js, shellBrowser->GetMainFrame()->GetURL(), 1);
      return;
    }

    if (type == "cmd") {
      HandleDaemonCommand(obj->GetString("cmd"), obj->GetDictionary("payload"));
    }
  }

  CefRefPtr<CefRequestContext> GetOrCreateWorkspaceContext(const std::string& wsId) {
    auto it = workspaceContexts.find(wsId);
    if (it != workspaceContexts.end()) return it->second;
    std::string cachePath = userDataDir + "/cef-root/ws-" + wsId;
    platform::EnsureDirectoryExists(cachePath);
    CefRequestContextSettings ctxSettings;
    CefString(&ctxSettings.cache_path) = cachePath;
    auto ctx = CefRequestContext::CreateContext(ctxSettings, nullptr);
    workspaceContexts[wsId] = ctx;
    return ctx;
  }

  void SyncTabVisibilityAndLayout() {
    if (!window) return;
    CefRect wb = window->GetClientAreaBoundsInScreen();
    if (shellView) {
      shellView->SetBounds(CefRect(0, 0, wb.width, wb.height));
      shellView->SetVisible(true);
    }
    int left = std::max(0, static_cast<int>(insets.left));
    int top = std::max(0, static_cast<int>(insets.top));
    int right = std::max(0, static_cast<int>(insets.right));
    int bottom = std::max(0, static_cast<int>(insets.bottom));
    int w = std::max(1, wb.width - left - right);
    int h = std::max(1, wb.height - top - bottom);
    WhatsAppLayout wa = ComputeWhatsAppLayout(left, top, w, h);

    for (auto& kv : tabViews) {
      bool show = (kv.first == activeTabId) && !activeTabIsInternal && !overlayActive && !whatsAppOpen;
      kv.second->SetVisible(show);
      if (show) {
        kv.second->SetBounds(CefRect(left, top, w, h));
      }
    }
    if (whatsAppView) {
      bool showWa = whatsAppOpen && !overlayActive;
      whatsAppView->SetVisible(showWa);
      if (showWa) {
        whatsAppView->SetBounds(CefRect(wa.x, wa.y, wa.width, wa.height));
      }
    }
  }

  void CreateShellBrowser(CefRefPtr<CefWindow> win) {
    window = win;
    CefBrowserSettings bsettings;
    bsettings.background_color = CefColorSetARGB(255, 0x12, 0x14, 0x1a);

    auto extra = CefDictionaryValue::Create();
    extra->SetBool("isShell", true);
    extra->SetString("bridgeJs", bridgeJs);

    std::string shellUrl = "http://127.0.0.1:" + std::to_string(port) + "/index.html";
    CefRefPtr<KinesisClient> client(new KinesisClient(this, alive, "__shell__", "personal", true));
    shellView = CefBrowserView::CreateBrowserView(
        client, shellUrl, bsettings, extra, nullptr, new KinesisAlloyViewDelegate());
    window->AddChildView(shellView);
    SyncTabVisibilityAndLayout();
  }

  void EnsureTabBrowser(const std::string& tabId,
                        const std::string& wsId,
                        const std::string& initialUrl) {
    if (!window || tabViews.count(tabId) > 0) return;
    CefBrowserSettings bsettings;
    bsettings.background_color = CefColorSetARGB(255, 0x12, 0x14, 0x1a);

    auto extra = CefDictionaryValue::Create();
    extra->SetBool("isShell", false);
    extra->SetString("tabId", tabId);
    extra->SetString("fpScript", fpScript);
    extra->SetString("adScript", adScript);
    extra->SetString("ttScript", ttScript);

    auto ctx = GetOrCreateWorkspaceContext(wsId);
    CefRefPtr<KinesisClient> client(new KinesisClient(this, alive, tabId, wsId, false));
    auto view = CefBrowserView::CreateBrowserView(
        client, initialUrl, bsettings, extra, ctx, new KinesisAlloyViewDelegate());
    tabWorkspaces[tabId] = wsId;
    tabViews[tabId] = view;
    view->SetVisible(false);
    window->AddChildView(view);
    SyncTabVisibilityAndLayout();
  }

  void EnsureWhatsAppBrowser() {
    if (!window || whatsAppView) return;
    CefBrowserSettings bsettings;
    auto extra = CefDictionaryValue::Create();
    extra->SetBool("isShell", false);
    extra->SetString("tabId", "__whatsapp__");
    extra->SetString("fpScript", fpScript);
    extra->SetString("ttScript", "");

    auto ctx = GetOrCreateWorkspaceContext("whatsapp");
    CefRefPtr<KinesisClient> client(new KinesisClient(this, alive, "__whatsapp__", "whatsapp", false));
    whatsAppView = CefBrowserView::CreateBrowserView(
        client, "https://web.whatsapp.com", bsettings, extra, ctx, new KinesisAlloyViewDelegate());
    whatsAppView->SetVisible(whatsAppOpen);
    window->AddChildView(whatsAppView);
    SyncTabVisibilityAndLayout();
  }

  void HandleDaemonCommand(const std::string& cmd, CefRefPtr<CefDictionaryValue> payload) {
    if (cmd == "shell.setLayout" && payload) {
      insets.top = GetNumber(payload, "top", 110);
      insets.left = GetNumber(payload, "left", 64);
      insets.right = GetNumber(payload, "right", 0);
      insets.bottom = GetNumber(payload, "bottom", 0);
      SyncTabVisibilityAndLayout();
    } else if (cmd == "shell.setOverlay" && payload) {
      overlayActive = payload->GetBool("active");
      SyncTabVisibilityAndLayout();
    } else if (cmd == "shell.navigateTab" && payload) {
      std::string tabId = payload->GetString("tabId");
      std::string wsId = payload->GetString("workspaceId");
      std::string url = payload->GetString("url");
      auto it = tabBrowsers.find(tabId);
      if (it != tabBrowsers.end()) it->second->GetMainFrame()->LoadURL(url);
      else EnsureTabBrowser(tabId, wsId, url);
    } else if (cmd == "shell.activateTab" && payload) {
      activeTabId = payload->GetString("tabId");
      activeTabIsInternal = payload->GetBool("isInternal");
      if (!activeTabIsInternal && !activeTabId.empty() && payload->HasKey("url") &&
          tabViews.count(activeTabId) == 0) {
        EnsureTabBrowser(activeTabId, payload->GetString("workspaceId"), payload->GetString("url"));
      }
      SyncTabVisibilityAndLayout();
    } else if (cmd == "shell.closeTab" && payload) {
      std::string tabId = payload->GetString("tabId");
      auto vit = tabViews.find(tabId);
      if (vit != tabViews.end()) {
        if (window) window->RemoveChildView(vit->second);
        tabViews.erase(vit);
      }
      auto bit = tabBrowsers.find(tabId);
      if (bit != tabBrowsers.end()) {
        bit->second->GetHost()->CloseBrowser(true);
        tabBrowsers.erase(bit);
      }
      tabWorkspaces.erase(tabId);
      lastPdfDownloadUrl.erase(tabId);
    } else if (cmd == "shell.goBack" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end() && it->second->CanGoBack()) it->second->GoBack();
    } else if (cmd == "shell.goForward" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end() && it->second->CanGoForward()) it->second->GoForward();
    } else if (cmd == "shell.reloadTab" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        if (payload->GetBool("hard")) it->second->ReloadIgnoreCache();
        else it->second->Reload();
      }
    } else if (cmd == "shell.stopTab" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) it->second->StopLoad();
    } else if (cmd == "shell.setZoom" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        double factor = std::max(0.25, std::min(5.0, GetNumber(payload, "factor", 1.0)));
        it->second->GetHost()->SetZoomLevel(std::log(factor) / std::log(1.2));
      }
    } else if (cmd == "shell.setMuted" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) it->second->GetHost()->SetAudioMuted(payload->GetBool("muted"));
    } else if (cmd == "shell.find" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      std::string q = payload->GetString("query");
      if (it != tabBrowsers.end() && !q.empty()) it->second->GetHost()->Find(q, true, false, true);
    } else if (cmd == "shell.stopFind" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) it->second->GetHost()->StopFinding(true);
    } else if (cmd == "shell.openDevTools" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        CefWindowInfo dtInfo;
        dtInfo.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
        CefBrowserSettings dtSettings;
        it->second->GetHost()->ShowDevTools(dtInfo, nullptr, dtSettings, CefPoint());
      }
    } else if (cmd == "shell.evalInTab" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      std::string evalId = payload->HasKey("id") ? payload->GetString("id").ToString() : "";
      if (it != tabBrowsers.end() && it->second->GetMainFrame()) {
        std::string rawCode = payload->GetString("code");
        if (!evalId.empty()) {
          std::string expr = rawCode;
          while (!expr.empty() &&
                 (expr.back() == ' ' || expr.back() == '\t' || expr.back() == '\r' ||
                  expr.back() == '\n' || expr.back() == ';')) {
            expr.pop_back();
          }
          std::string idJson = JsonEncodeString(evalId);
          std::string wrapped =
              "(function(){try{const __v=(" + expr + ");"
              "if(__v&&typeof __v.then==='function'){"
              "__v.then(r=>window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:true,value:r},'*'))"
              ".catch(e=>window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:false,error:String(e)},'*'));"
              "}else{window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:true,value:__v},'*');}"
              "}catch(e){window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:false,error:String(e)},'*');}})();";
          it->second->GetMainFrame()->ExecuteJavaScript(wrapped, it->second->GetMainFrame()->GetURL(), 1);
        } else {
          it->second->GetMainFrame()->ExecuteJavaScript(rawCode, it->second->GetMainFrame()->GetURL(), 1);
        }
      } else if (!evalId.empty()) {
        auto out = CefDictionaryValue::Create();
        out->SetString("id", evalId);
        out->SetBool("ok", false);
        out->SetString("error", "Target browser tab is not ready.");
        SendEventToDaemon("host.evalResult", out);
      }
    } else if (cmd == "shell.downloadAction" && payload) {
      std::string act = payload->GetString("action");
      std::string dlId = payload->GetString("id");
      std::string savePath = payload->GetString("savePath");
      if (act == "open") platform::OpenFileExternal(savePath);
      else if (act == "reveal") platform::RevealFileExternal(savePath);
      else if (act == "cancel") {
        auto it = activeDownloads.find(dlId);
        if (it != activeDownloads.end() && it->second) {
          it->second->Cancel();
          activeDownloads.erase(it);
        }
      }
    } else if (cmd == "shell.injectCss" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end() && it->second->GetMainFrame()) {
        std::string cssJson = JsonEncodeString(payload->GetString("css"));
        std::string js = "(function(){const s=document.createElement('style');s.textContent=" +
                         cssJson + ";document.head.appendChild(s);})();";
        it->second->GetMainFrame()->ExecuteJavaScript(js, it->second->GetMainFrame()->GetURL(), 1);
      }
    } else if (cmd == "shell.syncShieldRules" && payload) {
      fpScript = payload->GetString("fpScript");
      adScript = payload->HasKey("adScript") ? payload->GetString("adScript").ToString() : "";
      ttScript = payload->GetString("ttScript");
      const bool blockEasylist = payload->HasKey("blockEasylist") ? payload->GetBool("blockEasylist") : true;
      std::shared_ptr<const std::unordered_set<std::string>> nextEasylist = sharedEasylist;
      if (payload->HasKey("easylistDomains")) {
        nextEasylist = ParseEasylistSet(payload->GetList("easylistDomains"));
      }
      std::map<std::string, ShieldMatcher> nextMatchers;
      if (auto policies = payload->GetList("policies")) {
        for (size_t i = 0; i < policies->GetSize(); ++i) {
          auto p = policies->GetDictionary(i);
          if (!p) continue;
          std::string wsId = p->GetString("workspaceId");
          ShieldMatcher m = ParseShieldMatcher(p->GetDictionary("matcher"));
          m.blockEasylist = blockEasylist;
          m.sharedEasylist = nextEasylist;
          m.thirdPartyCookieBlocking = p->HasKey("thirdPartyCookieBlocking") ? p->GetBool("thirdPartyCookieBlocking") : true;
          nextMatchers[wsId] = std::move(m);
        }
      }
      {
        std::lock_guard<std::mutex> lock(shieldMutex);
        sharedEasylist = std::move(nextEasylist);
        for (auto& kv : nextMatchers) {
          shieldMatchers[kv.first] = std::move(kv.second);
        }
      }
      for (auto& kv : tabBrowsers) {
        auto msg = CefProcessMessage::Create("kinesis:updateScripts");
        msg->GetArgumentList()->SetString(0, fpScript);
        msg->GetArgumentList()->SetString(1, ttScript);
        msg->GetArgumentList()->SetString(2, adScript);
        kv.second->GetMainFrame()->SendProcessMessage(PID_RENDERER, msg);
      }
    } else if (cmd == "shell.setTheme" && payload && window) {
      std::string hex = payload->GetString("bgPrimary");
      if (hex.size() == 7 && hex[0] == '#') {
        unsigned int val = 0;
        std::istringstream(hex.substr(1)) >> std::hex >> val;
        window->SetBackgroundColor(CefColorSetARGB(
            255, (val >> 16) & 0xFF, (val >> 8) & 0xFF, val & 0xFF));
      }
    } else if (cmd == "shell.windowAction" && payload && window) {
      std::string act = payload->GetString("action");
      if (act == "minimize") window->Minimize();
      else if (act == "maximize") {
        if (window->IsMaximized()) window->Restore();
        else window->Maximize();
      } else if (act == "close") {
        window->Close();
      }
    } else if (cmd == "shell.setWhatsApp" && payload) {
      whatsAppOpen = payload->GetBool("open");
      if (whatsAppOpen) EnsureWhatsAppBrowser();
      SyncTabVisibilityAndLayout();
    } else if (cmd == "shell.reloadWhatsApp") {
      if (whatsAppBrowser) whatsAppBrowser->Reload();
    } else if (cmd == "shell.print" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) it->second->GetHost()->Print();
    } else if (cmd == "shell.printPdf" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        CefPdfPrintSettings pdfSettings;
        pdfSettings.print_background = 1;
        if (auto opts = payload->GetDictionary("options")) {
          pdfSettings.landscape = opts->GetBool("landscape") ? 1 : 0;
          pdfSettings.print_background = opts->GetBool("printBackground") ? 1 : 0;
        }
        std::string savePath = payload->GetString("savePath");
        bool openAfter = savePath.empty();
        if (openAfter) savePath = platform::GetTempDir() + "/Kinesis-Print.pdf";
        it->second->GetHost()->PrintToPDF(savePath, pdfSettings, new KinesisPdfCallback(openAfter));
      }
    } else if ((cmd == "shell.openFileDialog" || cmd == "shell.saveFileDialog") && payload && shellBrowser) {
      std::string id = payload->GetString("id");
      bool isSave = (cmd == "shell.saveFileDialog");
      std::string title = payload->GetString("title");
      std::string defaultName = isSave ? payload->GetString("defaultName").ToString() : "";
      cef_file_dialog_mode_t mode = isSave
                                        ? FILE_DIALOG_SAVE
                                        : (payload->GetBool("canChooseDirectories")
                                               ? FILE_DIALOG_OPEN_FOLDER
                                               : FILE_DIALOG_OPEN);
      std::vector<CefString> filters;
      if (auto exts = payload->GetList("extensions")) {
        for (size_t i = 0; i < exts->GetSize(); ++i) {
          filters.emplace_back("." + exts->GetString(i).ToString());
        }
      }
      std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
      shellBrowser->GetHost()->RunFileDialog(
          mode, title, defaultName, filters,
          new KinesisFileDialogCallback([this, aliveFlag, id](const std::vector<std::string>& paths) {
            if (!aliveFlag->load()) return;
            auto out = CefDictionaryValue::Create();
            out->SetString("id", id);
            auto arr = CefListValue::Create();
            for (size_t i = 0; i < paths.size(); ++i) arr->SetString(i, paths[i]);
            out->SetList("paths", arr);
            this->SendEventToDaemon("host.dialogResult", out);
          }));
    } else if (cmd == "shell.clearWorkspaceData" && payload) {
      auto it = workspaceContexts.find(payload->GetString("workspaceId"));
      if (it != workspaceContexts.end()) {
        if (auto cm = it->second->GetCookieManager(nullptr)) cm->DeleteCookies("", "", nullptr);
      }
    }
  }

  void Shutdown() {
    if (!alive->exchange(false)) return;
    daemonRunning = false;
    // Close daemon stdin first so engine-daemon receives EOF and flushes SQLite/JSON cleanly.
#if defined(_WIN32)
    if (childStdinWrite) { CloseHandle(childStdinWrite); childStdinWrite = nullptr; }
    if (childProcess) {
      DWORD waitRes = WaitForSingleObject(childProcess, 1500);
      if (waitRes == WAIT_TIMEOUT) {
        TerminateProcess(childProcess, 0);
        WaitForSingleObject(childProcess, 500);
      }
      CloseHandle(childProcess);
      childProcess = nullptr;
    }
    if (childStdoutRead) { CloseHandle(childStdoutRead); childStdoutRead = nullptr; }
#else
    if (childStdinWrite >= 0) { close(childStdinWrite); childStdinWrite = -1; }
    if (childPid > 0) {
      int status = 0;
      auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(1500);
      bool exited = false;
      while (std::chrono::steady_clock::now() < deadline) {
        pid_t r = waitpid(childPid, &status, WNOHANG);
        if (r == childPid || r < 0) { exited = true; break; }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
      }
      if (!exited) {
        kill(childPid, SIGTERM);
        auto termDeadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(500);
        while (std::chrono::steady_clock::now() < termDeadline) {
          pid_t r = waitpid(childPid, &status, WNOHANG);
          if (r == childPid || r < 0) { exited = true; break; }
          std::this_thread::sleep_for(std::chrono::milliseconds(20));
        }
      }
      if (!exited) {
        kill(childPid, SIGKILL);
        waitpid(childPid, &status, 0);
      }
      childPid = -1;
    }
    if (childStdoutRead >= 0) { close(childStdoutRead); childStdoutRead = -1; }
#endif
    if (daemonReaderThread.joinable()) daemonReaderThread.join();
    if (staticServer) staticServer->Stop();

    activeDownloads.clear();
    for (auto& kv : tabBrowsers) {
      if (kv.second && kv.second->GetHost()) kv.second->GetHost()->CloseBrowser(true);
    }
    tabBrowsers.clear();
    tabViews.clear();
    if (whatsAppBrowser && whatsAppBrowser->GetHost()) {
      whatsAppBrowser->GetHost()->CloseBrowser(true);
    }
    whatsAppBrowser = nullptr;
    whatsAppView = nullptr;
    if (shellBrowser && shellBrowser->GetHost()) {
      shellBrowser->GetHost()->CloseBrowser(true);
    }
    shellBrowser = nullptr;
    shellView = nullptr;
    workspaceContexts.clear();
    tabWorkspaces.clear();
    lastPdfDownloadUrl.clear();
    window = nullptr;
  }

  // HostBridgeCallbacks
  void OnShellRpc(const std::string& json) override { SendJsonLineToDaemon(json); }

  void OnTabPostMessage(const std::string& tabId, const std::string& json) override {
    CefString err;
    auto val = CefParseJSONAndReturnError(json, JSON_PARSER_ALLOW_TRAILING_COMMAS, err);
    if (!val || val->GetType() != VTYPE_DICTIONARY) return;
    auto obj = val->GetDictionary();
    if (obj->GetString("__kinesis_shield__") == "fingerprint") {
      auto payload = CefDictionaryValue::Create();
      payload->SetString("tabId", tabId);
      payload->SetString("api", obj->GetString("api"));
      payload->SetString("host", obj->GetString("host"));
      SendEventToDaemon("host.fingerprintEvent", payload);
      return;
    }
    if (obj->GetString("__kinesis_shield__") == "blocked") {
      auto payload = CefDictionaryValue::Create();
      payload->SetString("tabId", tabId);
      auto wsIt = tabWorkspaces.find(tabId);
      payload->SetString("workspaceId", wsIt != tabWorkspaces.end() ? wsIt->second : "personal");
      payload->SetString("url", obj->GetString("url"));
      payload->SetString("resourceType", obj->HasKey("resourceType") ? obj->GetString("resourceType").ToString() : "ad-skip");
      payload->SetString("category", obj->HasKey("category") ? obj->GetString("category").ToString() : "ad");
      payload->SetString("rule", obj->HasKey("rule") ? obj->GetString("rule").ToString() : "shield:ad-skip");
      SendEventToDaemon("host.blockedRequest", payload);
      return;
    }
    if (obj->HasKey("__kinesis_eval__") && obj->GetBool("__kinesis_eval__")) {
      auto payload = CefDictionaryValue::Create();
      payload->SetString("id", obj->GetString("id"));
      payload->SetBool("ok", obj->GetBool("ok"));
      if (obj->HasKey("value")) payload->SetValue("value", obj->GetValue("value")->Copy());
      if (obj->HasKey("error")) payload->SetString("error", obj->GetString("error"));
      SendEventToDaemon("host.evalResult", payload);
      return;
    }
    std::string tt = obj->GetString("__kinesis_tt__");
    if (tt == "baseline" && obj->HasKey("baseline")) {
      auto payload = CefDictionaryValue::Create();
      payload->SetString("tabId", tabId);
      payload->SetValue("baseline", obj->GetValue("baseline")->Copy());
      SendEventToDaemon("host.ttBaseline", payload);
    } else if (tt == "batch" && obj->HasKey("events")) {
      auto payload = CefDictionaryValue::Create();
      payload->SetString("tabId", tabId);
      payload->SetValue("events", obj->GetValue("events")->Copy());
      SendEventToDaemon("host.ttBatch", payload);
    }
  }

  void OnBrowserCreated(const std::string& tabId, bool isShell, CefRefPtr<CefBrowser> browser) override {
    if (isShell) {
      shellBrowser = browser;
      auto ready = CefDictionaryValue::Create();
      auto printers = CefListValue::Create();
      int i = 0;
      for (const auto& name : platform::GetSystemPrinters()) printers->SetString(i++, name);
      ready->SetList("printers", printers);
      std::string vaultKeyB64 = platform::LoadOrCreateOsVaultKeyBase64(userDataDir, smokeMode);
      if (!vaultKeyB64.empty()) ready->SetString("vaultKeyB64", vaultKeyB64);
      SendEventToDaemon("host.ready", ready);
      if (smokeMode) {
        // Lightweight CI startup verification: confirms CEF, shell view, and daemon IPC initialize.
        std::printf("KINESIS_CROSS_SMOKE_OK platform=%s\n", platform::GetPlatformName());
        std::fflush(stdout);
        std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
        CefPostDelayedTask(
            TID_UI,
            base::BindOnce([](CrossHostController* self, std::shared_ptr<std::atomic<bool>> a) {
              if (!a->load()) return;
              self->Shutdown();
              CefQuitMessageLoop();
            }, this, aliveFlag),
            1200);
      }
    } else if (tabId == "__whatsapp__") {
      whatsAppBrowser = browser;
    } else {
      tabBrowsers[tabId] = browser;
    }
    SyncTabVisibilityAndLayout();
  }

  void OnBrowserClosed(const std::string& tabId, bool isShell) override {
    if (isShell) {
      shellBrowser = nullptr;
      CefQuitMessageLoop();
    } else if (tabId == "__whatsapp__") {
      whatsAppBrowser = nullptr;
    } else {
      tabBrowsers.erase(tabId);
      lastPdfDownloadUrl.erase(tabId);
    }
  }

  void OnTabLoading(const std::string& tabId,
                    bool loading,
                    bool canGoBack,
                    bool canGoForward,
                    const std::string& url) override {
    auto p = CefDictionaryValue::Create();
    p->SetString("tabId", tabId);
    p->SetBool("loading", loading);
    p->SetBool("canGoBack", canGoBack);
    p->SetBool("canGoForward", canGoForward);
    SendEventToDaemon("host.tabLoading", p);
    if (!loading && !url.empty()) {
      auto nav = CefDictionaryValue::Create();
      nav->SetString("tabId", tabId);
      nav->SetString("url", url);
      nav->SetBool("canGoBack", canGoBack);
      nav->SetBool("canGoForward", canGoForward);
      SendEventToDaemon("host.tabNavigated", nav);
    }
  }

  void OnTabTitle(const std::string& tabId, const std::string& title) override {
    auto p = CefDictionaryValue::Create();
    p->SetString("tabId", tabId);
    p->SetString("title", title);
    SendEventToDaemon("host.tabTitle", p);
  }

  void OnTabConsole(const std::string& tabId,
                    const std::string& level,
                    const std::string& message,
                    const std::string& source,
                    int line) override {
    auto p = CefDictionaryValue::Create();
    p->SetString("tabId", tabId);
    p->SetString("level", level);
    p->SetString("message", message);
    p->SetString("source", source);
    p->SetInt("line", line);
    SendEventToDaemon("host.tabConsole", p);
  }

  void OnBlockedRequest(const std::string& tabId,
                        const std::string& workspaceId,
                        const std::string& url,
                        const std::string& resourceType,
                        const std::string& category,
                        const std::string& rule) override {
    auto p = CefDictionaryValue::Create();
    p->SetString("tabId", tabId);
    p->SetString("workspaceId", workspaceId);
    p->SetString("url", url);
    p->SetString("resourceType", resourceType);
    p->SetString("category", category);
    p->SetString("rule", rule);
    SendEventToDaemon("host.blockedRequest", p);
  }

  void OnShellConsoleMarker(const std::string& message) override {
    std::printf("%s\n", message.c_str());
    std::fflush(stdout);
    Shutdown();
    CefQuitMessageLoop();
  }

  void OnOpenUrlInNewTab(const std::string& workspaceId, const std::string& url) override {
    const std::string lower = ToLowerASCII(url);
    if (lower.rfind("http://", 0) != 0 && lower.rfind("https://", 0) != 0) return;
    auto rpc = CefDictionaryValue::Create();
    rpc->SetInt("id", 900000 + static_cast<int>(std::rand() % 99999));
    rpc->SetString("method", "tabs.create");
    auto args = CefListValue::Create();
    args->SetString(0, url);
    auto opts = CefDictionaryValue::Create();
    opts->SetString("workspaceId", workspaceId);
    opts->SetBool("fromRemoteTab", true);
    args->SetDictionary(1, opts);
    rpc->SetList("args", args);
    auto val = CefValue::Create();
    val->SetDictionary(rpc);
    SendJsonLineToDaemon(CefWriteJSON(val, JSON_WRITER_DEFAULT));
  }

  BlockMatchResult MatchShield(const std::string& workspaceId,
                               const std::string& url,
                               const std::string& topUrl) override {
    std::lock_guard<std::mutex> lock(shieldMutex);
    auto it = shieldMatchers.find(workspaceId);
    if (it == shieldMatchers.end()) return {};
    return MatchBlockedUrl(it->second, url, topUrl);
  }

  bool ShouldBlockThirdPartyCookie(const std::string& workspaceId,
                                   const std::string& url,
                                   const std::string& topUrl) override {
    std::lock_guard<std::mutex> lock(shieldMutex);
    auto it = shieldMatchers.find(workspaceId);
    if (it == shieldMatchers.end() || !it->second.enabled || !it->second.thirdPartyCookieBlocking) {
      return false;
    }
    if (IsHostAllowlisted(it->second, topUrl) || IsHostAllowlisted(it->second, url)) return false;
    return IsThirdPartyRequest(url, topUrl);
  }

  bool IsShieldActiveForUrl(const std::string& workspaceId, const std::string& topUrl) override {
    std::lock_guard<std::mutex> lock(shieldMutex);
    auto it = shieldMatchers.find(workspaceId);
    if (it == shieldMatchers.end() || !it->second.enabled) return false;
    return !IsHostAllowlisted(it->second, topUrl);
  }

  bool RequestMediaPermission(const std::string& /*tabId*/,
                              bool isShell,
                              const std::string& origin,
                              uint32_t requestedPermissions,
                              CefRefPtr<CefMediaAccessCallback> callback) override {
    if ((requestedPermissions & CEF_MEDIA_PERMISSION_DEVICE_AUDIO_CAPTURE) == 0) return false;
    if (!isShell && origin.find("http://") != 0 && origin.find("https://") != 0) {
      callback->Cancel();
      return true;
    }
    // Windows & Linux rely on OS-level mic privacy settings; allow audio capture inside browser.
    callback->Continue(requestedPermissions);
    return true;
  }

  bool ShowPermissionPrompt(const std::string& /*tabId*/,
                            bool isShell,
                            const std::string& origin,
                            uint32_t requestedPermissions,
                            CefRefPtr<CefPermissionPromptCallback> callback) override {
    if ((requestedPermissions & CEF_PERMISSION_TYPE_MIC_STREAM) == 0) return false;
    bool allow = isShell || origin.find("http://") == 0 || origin.find("https://") == 0;
    callback->Continue(allow ? CEF_PERMISSION_RESULT_ACCEPT : CEF_PERMISSION_RESULT_DENY);
    return true;
  }

  std::string ResolveDownloadPath(const std::string& suggestedName, bool isPdf) override {
    std::string base = suggestedName;
    auto slash = base.find_last_of("/\\");
    if (slash != std::string::npos) base = base.substr(slash + 1);
    if (base.empty()) base = isPdf ? "document.pdf" : "download.bin";
    std::string dir = isPdf ? (userDataDir + "/pdf-cache") : platform::GetDefaultDownloadsDir();
    platform::EnsureDirectoryExists(dir);
    return dir + "/" + base;
  }

  void OnDownloadUpdatedEvent(uint32_t downloadId,
                              const std::string& workspaceId,
                              const std::string& url,
                              const std::string& filePath,
                              const std::string& suggestedName,
                              int64_t totalBytes,
                              int64_t receivedBytes,
                              const std::string& state,
                              CefRefPtr<CefDownloadItemCallback> callback) override {
    std::string idStr = std::to_string(downloadId);
    if (state == "progressing" && callback) activeDownloads[idStr] = callback;
    else activeDownloads.erase(idStr);
    auto p = CefDictionaryValue::Create();
    p->SetString("id", idStr);
    p->SetString("workspaceId", workspaceId);
    p->SetString("url", url);
    p->SetString("savePath", filePath);
    p->SetString("suggestedName", suggestedName);
    p->SetDouble("totalBytes", static_cast<double>(totalBytes));
    p->SetDouble("receivedBytes", static_cast<double>(receivedBytes));
    p->SetString("state", state);
    SendEventToDaemon("host.downloadUpdated", p);
  }

  void OnPdfDownloaded(const std::string& tabId, const std::string& filePath) override {
    lastPdfDownloadUrl.erase(tabId);
    auto p = CefDictionaryValue::Create();
    p->SetString("tabId", tabId);
    p->SetString("filePath", filePath);
    SendEventToDaemon("host.pdfDownloaded", p);
  }

  void OnPdfResponseDetected(const std::string& tabId, const std::string& url) override {
    if (url.empty() || lastPdfDownloadUrl[tabId] == url) return;
    lastPdfDownloadUrl[tabId] = url;
    auto it = tabBrowsers.find(tabId);
    if (it != tabBrowsers.end()) {
      it->second->StopLoad();
      it->second->GetHost()->StartDownload(url);
    }
  }
};

enum ShortcutCommandId {
  kCmdBack = 1001,
  kCmdForward = 1002,
  kCmdReload = 1003,
  kCmdNewTab = 1004,
  kCmdCloseTab = 1005,
  kCmdFocusOmnibox = 1006,
  kCmdFind = 1007,
  kCmdReloadF5 = 1008,
};

class KinesisWindowDelegate : public CefWindowDelegate {
 public:
  explicit KinesisWindowDelegate(CrossHostController* ctrl) : ctrl_(ctrl) {}

  void OnWindowCreated(CefRefPtr<CefWindow> window) override {
    window->SetTitle("Kinesis");
    window->SetBackgroundColor(CefColorSetARGB(255, 0x12, 0x14, 0x1a));
    // Register baseline shortcuts matching macOS menu equivalents (VKEY codes).
    window->SetAccelerator(kCmdBack, 0x25 /* VK_LEFT */, false, false, true, false);
    window->SetAccelerator(kCmdForward, 0x27 /* VK_RIGHT */, false, false, true, false);
    window->SetAccelerator(kCmdReload, 'R', false, true, false, false);
    window->SetAccelerator(kCmdReloadF5, 0x74 /* VK_F5 */, false, false, false, false);
    window->SetAccelerator(kCmdNewTab, 'T', false, true, false, true);
    window->SetAccelerator(kCmdCloseTab, 'W', false, true, false, true);
    window->SetAccelerator(kCmdFocusOmnibox, 'L', false, true, false, true);
    window->SetAccelerator(kCmdFind, 'F', false, true, false, false);

    ctrl_->StartDaemon();
    ctrl_->CreateShellBrowser(window);
    window->CenterWindow(CefSize(1360, 860));
    window->Show();
  }

  bool OnAccelerator(CefRefPtr<CefWindow> /*window*/, int command_id) override {
    auto emitShortcut = [this](const char* action) {
      auto p = CefDictionaryValue::Create();
      p->SetString("action", action);
      ctrl_->SendEventToDaemon("host.shortcut", p);
      return true;
    };

    switch (command_id) {
      case kCmdBack: {
        auto it = ctrl_->tabBrowsers.find(ctrl_->activeTabId);
        if (it != ctrl_->tabBrowsers.end() && it->second->CanGoBack()) it->second->GoBack();
        return true;
      }
      case kCmdForward: {
        auto it = ctrl_->tabBrowsers.find(ctrl_->activeTabId);
        if (it != ctrl_->tabBrowsers.end() && it->second->CanGoForward()) it->second->GoForward();
        return true;
      }
      case kCmdReload:
      case kCmdReloadF5: {
        auto it = ctrl_->tabBrowsers.find(ctrl_->activeTabId);
        if (it != ctrl_->tabBrowsers.end()) it->second->Reload();
        return true;
      }
      case kCmdNewTab: return emitShortcut("new-tab");
      case kCmdCloseTab: return emitShortcut("close-tab");
      case kCmdFocusOmnibox: return emitShortcut("focus-omnibox");
      case kCmdFind: return emitShortcut("find-in-page");
      default: return false;
    }
  }

  void OnWindowBoundsChanged(CefRefPtr<CefWindow> window, const CefRect& /*new_bounds*/) override {
    ctrl_->SyncTabVisibilityAndLayout();
  }

  void OnWindowDestroyed(CefRefPtr<CefWindow> /*window*/) override {
    ctrl_->Shutdown();
    CefQuitMessageLoop();
  }

  CefSize GetPreferredSize(CefRefPtr<CefView> /*view*/) override { return CefSize(1360, 860); }
  CefSize GetMinimumSize(CefRefPtr<CefView> /*view*/) override { return CefSize(900, 620); }
  cef_runtime_style_t GetWindowRuntimeStyle() override { return CEF_RUNTIME_STYLE_ALLOY; }

 private:
  CrossHostController* ctrl_;
  IMPLEMENT_REFCOUNTING(KinesisWindowDelegate);
};

class KinesisCrossApp : public CefApp, public CefBrowserProcessHandler {
 public:
  explicit KinesisCrossApp(CrossHostController* ctrl, std::string userDataDir)
      : ctrl_(ctrl), userDataDir_(std::move(userDataDir)) {}
  CefRefPtr<CefBrowserProcessHandler> GetBrowserProcessHandler() override { return this; }

  void OnBeforeCommandLineProcessing(const CefString& process_type,
                                     CefRefPtr<CefCommandLine> command_line) override {
    if (!process_type.empty() || !command_line) return;
    if (IsHardwareAccelerationDisabled(userDataDir_)) {
      command_line->AppendSwitch("disable-gpu");
      command_line->AppendSwitch("disable-gpu-compositing");
    }
    for (const auto& sw : ParseGpuSwitchesFromEnv()) {
      if (sw.second.empty()) command_line->AppendSwitch(sw.first);
      else command_line->AppendSwitchWithValue(sw.first, sw.second);
    }
  }

  void OnContextInitialized() override {
    CefWindow::CreateTopLevelWindow(new KinesisWindowDelegate(ctrl_));
  }

 private:
  CrossHostController* ctrl_;
  std::string userDataDir_;
  IMPLEMENT_REFCOUNTING(KinesisCrossApp);
};

}  // namespace kinesis

static int RunKinesisCrossHost(const CefMainArgs& main_args) {
#if !defined(_WIN32)
  std::signal(SIGPIPE, SIG_IGN);
#endif
  kinesis::CrossHostController ctrl;
  ctrl.resourcesDir = kinesis::platform::GetResourcesDir();
  ctrl.userDataDir = kinesis::platform::GetDefaultUserDataDir();
#if defined(KINESIS_ALLOW_TEST_ENV) || !defined(NDEBUG)
  const char* envSmoke = std::getenv("KINESIS_SMOKE_TEST");
  ctrl.smokeMode = (envSmoke && std::string(envSmoke) == "1");
#else
  ctrl.smokeMode = false;
#endif

  std::string mediaDir = ctrl.userDataDir + "/wallpapers";
  std::string cefRootCache = ctrl.userDataDir + "/cef-root";
  kinesis::platform::EnsureDirectoryExists(mediaDir);
  kinesis::platform::EnsureDirectoryExists(cefRootCache);

  std::ifstream bridgeFile(ctrl.resourcesDir + "/dist-host/cef-bridge.js");
  if (bridgeFile) {
    std::ostringstream ss;
    ss << bridgeFile.rdbuf();
    ctrl.bridgeJs = ss.str();
  }

  ctrl.staticServer = std::make_unique<kinesis::LoopbackStaticServer>(
      ctrl.resourcesDir + "/dist", mediaDir, ctrl.smokeMode);
  ctrl.port = ctrl.staticServer->Start();
  if (ctrl.port == 0) {
    std::fprintf(stderr, "Failed to start loopback static server.\n");
    return 1;
  }

  CefRefPtr<kinesis::KinesisCrossApp> app(new kinesis::KinesisCrossApp(&ctrl, ctrl.userDataDir));
  CefSettings settings;
#if defined(_WIN32)
  // CEF M138+/156 removed cef_sandbox.lib on Windows; standalone .exe builds pass
  // windows_sandbox_info = nullptr, which requires no_sandbox until CEF_USE_BOOTSTRAP
  // (bootstrap.exe + client DLL exporting RunWinMain) is adopted post-beta.
  settings.no_sandbox = true;
  std::fprintf(stderr, "[kinesis] Windows standalone build: sandbox disabled (post-beta CEF_USE_BOOTSTRAP migration).\n");
#else
  // Sandbox enabled by default on Linux; opt out explicitly with KINESIS_DISABLE_SANDBOX=1.
  const char* envDisableSandbox = std::getenv("KINESIS_DISABLE_SANDBOX");
  settings.no_sandbox = (envDisableSandbox && std::string(envDisableSandbox) == "1");
  if (settings.no_sandbox) {
    std::fprintf(stderr, "[kinesis] Chromium sandbox disabled via KINESIS_DISABLE_SANDBOX=1.\n");
  }
#endif
  settings.log_severity = LOGSEVERITY_WARNING;
  CefString(&settings.root_cache_path) = cefRootCache;
  CefString(&settings.accept_language_list) = "en-US,en";
  CefString(&settings.user_agent) = kinesis::platform::GetDefaultUserAgent();

  const std::filesystem::path exeDir(kinesis::platform::GetExecutableDir());
#if defined(_WIN32)
  const std::filesystem::path rawHelperPath = exeDir / "KinesisCefHelper.exe";
#else
  const std::filesystem::path rawHelperPath = exeDir / "KinesisCefHelper";
#endif
  std::error_code helperEc;
  const std::filesystem::path helperPath =
      std::filesystem::weakly_canonical(rawHelperPath, helperEc);
  CefString(&settings.browser_subprocess_path) =
      (helperEc ? rawHelperPath : helperPath).string();

  if (!CefInitialize(main_args, settings, app, nullptr)) {
    std::fprintf(stderr, "CefInitialize failed.\n");
    return 1;
  }

  CefRunMessageLoop();
  ctrl.Shutdown();
  CefShutdown();
  return 0;
}

#if defined(_WIN32)
int APIENTRY wWinMain(HINSTANCE hInstance, HINSTANCE, LPWSTR, int) {
  CefMainArgs main_args(hInstance);
  return RunKinesisCrossHost(main_args);
}
#else
int main(int argc, char* argv[]) {
  CefMainArgs main_args(argc, argv);
  return RunKinesisCrossHost(main_args);
}
#endif

#endif  // !__APPLE__
