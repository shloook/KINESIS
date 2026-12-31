#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <Cocoa/Cocoa.h>
#import <Speech/Speech.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <csignal>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#include "include/cef_app.h"
#include "include/cef_application_mac.h"
#include "include/cef_browser.h"
#include "include/cef_browser_process_handler.h"
#include "include/cef_command_line.h"
#include "include/cef_parser.h"
#include "include/cef_request_context.h"
#include "include/cef_version.h"
#include "include/wrapper/cef_library_loader.h"
#include "kinesis_browser.h"
#include "kinesis_loopback.h"
#include "kinesis_platform.h"
#include "kinesis_shared.h"

// Required macOS NSApplication subclass conforming to CefAppProtocol
@interface KinesisApplication : NSApplication <CefAppProtocol> {
  BOOL handlingSendEvent_;
}
@end

@implementation KinesisApplication
- (BOOL)isHandlingSendEvent {
  return handlingSendEvent_;
}
- (void)setHandlingSendEvent:(BOOL)handlingSendEvent {
  handlingSendEvent_ = handlingSendEvent;
}
- (void)sendEvent:(NSEvent*)event {
  CefScopedSendingEvent sendingEventScoper;
  [super sendEvent:event];
}
@end

namespace kinesis {

static double GetNumber(CefRefPtr<CefDictionaryValue> dict, const char* key, double fallback) {
  if (!dict || !dict->HasKey(key)) return fallback;
  auto t = dict->GetType(key);
  if (t == VTYPE_DOUBLE) return dict->GetDouble(key);
  if (t == VTYPE_INT) return static_cast<double>(dict->GetInt(key));
  return fallback;
}

class KinesisPdfCallback : public CefPdfPrintCallback {
 public:
  explicit KinesisPdfCallback(bool openAfter) : openAfter_(openAfter) {}
  void OnPdfPrintFinished(const CefString& path, bool ok) override {
    if (ok && openAfter_) {
      NSString* nsPath = [NSString stringWithUTF8String:path.ToString().c_str()];
      dispatch_async(dispatch_get_main_queue(), ^{
        [[NSWorkspace sharedWorkspace] openURL:[NSURL fileURLWithPath:nsPath]];
      });
    }
  }

 private:
  bool openAfter_;
  IMPLEMENT_REFCOUNTING(KinesisPdfCallback);
};

struct LayoutInsets {
  double top = 110;
  double left = 64;
  double right = 0;
  double bottom = 0;
};

class KinesisHostController : public HostBridgeCallbacks {
 public:
  std::shared_ptr<std::atomic<bool>> alive = std::make_shared<std::atomic<bool>>(true);
  NSWindow* window = nil;
  NSView* contentView = nil;
  CefRefPtr<CefBrowser> shellBrowser;
  std::map<std::string, CefRefPtr<CefBrowser>> tabBrowsers;
  std::set<std::string> pendingTabIds;
  std::map<std::string, std::string> pendingTabUrls;
  std::map<std::string, std::string> lastPdfDownloadUrl;
  std::map<std::string, CefRefPtr<CefDownloadItemCallback>> activeDownloads;
  std::set<std::string> closedWhilePending;
  std::map<std::string, std::string> tabWorkspaces;
  std::map<std::string, CefRefPtr<CefRequestContext>> workspaceContexts;
  CefRefPtr<CefBrowser> whatsAppBrowser;
  bool pendingWhatsApp = false;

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
  bool smokeShutdownScheduled = false;
  bool closing = false;
  uint16_t port = 0;

  // Native live AVAudioEngine + SFSpeechAudioBufferRecognitionRequest voice state (main queue)
  AVAudioEngine* liveAudioEngine = nil;
  SFSpeechRecognizer* liveRecognizer = nil;
  SFSpeechAudioBufferRecognitionRequest* liveRequest = nil;
  SFSpeechRecognitionTask* liveTask = nil;
  NSTimer* liveWatchdog = nil;
  std::string liveSessionId;
  std::atomic<bool> liveActive{false};
  std::atomic<bool> liveEnding{false};
  std::atomic<bool> liveDoneSent{false};
  std::atomic<bool> liveHeardSpeech{false};
  std::atomic<bool> liveWasSpeaking{false};
  std::atomic<double> liveLastLoudAt{0.0};
  std::atomic<double> liveLastLevelEmit{0.0};
  double liveStartedAt = 0.0;
  NSString* liveLatestText = @"";

  NSTask* daemon = nil;
  NSFileHandle* daemonStdin = nil;
  NSMutableData* stdoutBuf = [NSMutableData data];
  std::unique_ptr<LoopbackStaticServer> staticServer;

  void SendJsonLineToDaemon(const std::string& rawJson) {
    if (!daemonStdin) return;
    std::string line = rawJson + "\n";
    NSData* data = [NSData dataWithBytes:line.data() length:line.size()];
    @try {
      [daemonStdin writeData:data];
    } @catch (NSException*) {
    }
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
    std::string daemonScript = resourcesDir + "/dist-host/engine-daemon.cjs";
    std::string resolvedNode = platform::FindNodeExecutable(resourcesDir);
    NSString* nodeBin = [NSString stringWithUTF8String:resolvedNode.c_str()];
    daemon = [[NSTask alloc] init];
    daemon.executableURL = [NSURL fileURLWithPath:nodeBin];
    NSString* nsScript = [NSString stringWithUTF8String:daemonScript.c_str()];
    daemon.arguments = [nodeBin hasSuffix:@"/env"] ? @[@"node", nsScript] : @[nsScript];

    NSMutableDictionary* env = [NSMutableDictionary dictionaryWithDictionary:NSProcessInfo.processInfo.environment];
    env[@"KINESIS_USER_DATA_DIR"] = [NSString stringWithUTF8String:userDataDir.c_str()];
    env[@"KINESIS_MEDIA_BASE_URL"] = [NSString stringWithFormat:@"http://127.0.0.1:%u/__kinesis_media/", port];
    env[@"KINESIS_RESOURCES_PATH"] = [NSString stringWithUTF8String:resourcesDir.c_str()];
    env[@"KINESIS_HOST_ENGINE"] = @"cef";
    env[@"KINESIS_CHROME_VERSION"] = [NSString stringWithFormat:@"%d.%d.%d.%d",
                                      CHROME_VERSION_MAJOR, CHROME_VERSION_MINOR,
                                      CHROME_VERSION_BUILD, CHROME_VERSION_PATCH];
    if (smokeMode) {
      env[@"KINESIS_NO_TCC_PROMPT"] = @"1";
    } else {
      [env removeObjectForKey:@"KINESIS_NO_TCC_PROMPT"];
    }
    daemon.environment = env;

    NSPipe* inPipe = [NSPipe pipe];
    NSPipe* outPipe = [NSPipe pipe];
    NSPipe* errPipe = [NSPipe pipe];
    daemon.standardInput = inPipe;
    daemon.standardOutput = outPipe;
    daemon.standardError = errPipe;
    daemonStdin = inPipe.fileHandleForWriting;

    std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
    outPipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle* fh) {
      NSData* chunk = [fh availableData];
      if (chunk.length == 0) return;
      dispatch_async(dispatch_get_main_queue(), ^{
        if (!aliveFlag->load()) return;
        this->ConsumeDaemonChunk(chunk);
      });
    };

    errPipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle* fh) {
      NSData* chunk = [fh availableData];
      if (chunk.length == 0) return;
      NSString* text = [[NSString alloc] initWithData:chunk encoding:NSUTF8StringEncoding];
      if (text.length > 0) {
        NSLog(@"[KinesisDaemon] %@", [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]]);
      }
    };

    NSError* err = nil;
    if (![daemon launchAndReturnError:&err]) {
      NSLog(@"[KinesisCef] Failed to launch engine daemon: %@", err);
    }
  }

  void ConsumeDaemonChunk(NSData* chunk) {
    [stdoutBuf appendData:chunk];
    while (true) {
      const uint8_t* bytes = static_cast<const uint8_t*>(stdoutBuf.bytes);
      NSUInteger len = stdoutBuf.length;
      NSUInteger nl = NSNotFound;
      for (NSUInteger i = 0; i < len; ++i) {
        if (bytes[i] == '\n') {
          nl = i;
          break;
        }
      }
      if (nl == NSNotFound) break;
      NSData* lineData = [stdoutBuf subdataWithRange:NSMakeRange(0, nl)];
      [stdoutBuf replaceBytesInRange:NSMakeRange(0, nl + 1) withBytes:nullptr length:0];
      std::string line(static_cast<const char*>(lineData.bytes), lineData.length);
      HandleDaemonMessage(line);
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
    [[NSFileManager defaultManager]
        createDirectoryAtPath:[NSString stringWithUTF8String:cachePath.c_str()]
  withIntermediateDirectories:YES
                   attributes:nil
                        error:nil];
    CefRequestContextSettings ctxSettings;
    CefString(&ctxSettings.cache_path) = cachePath;
    auto ctx = CefRequestContext::CreateContext(ctxSettings, nullptr);
    workspaceContexts[wsId] = ctx;
    return ctx;
  }

  NSRect ComputeTabFrameForSuperview(NSView* superview) {
    NSView* ref = superview ? superview : contentView;
    NSRect bounds = ref ? ref.bounds : NSZeroRect;
    CGFloat top = std::max<CGFloat>(0, insets.top);
    CGFloat left = std::max<CGFloat>(0, insets.left);
    CGFloat right = std::max<CGFloat>(0, insets.right);
    CGFloat bottom = std::max<CGFloat>(0, insets.bottom);
    CGFloat w = std::max<CGFloat>(0, bounds.size.width - left - right);
    CGFloat h = std::max<CGFloat>(0, bounds.size.height - top - bottom);
    CGFloat y = (ref && ref.isFlipped) ? top : bottom;
    return NSMakeRect(left, y, w, h);
  }

  void SyncTabVisibilityAndLayout() {
    NSRect bounds = contentView ? contentView.bounds : NSZeroRect;
    if (shellBrowser) {
      NSView* sv = (__bridge NSView*)shellBrowser->GetHost()->GetWindowHandle();
      if (sv) {
        sv.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        sv.frame = bounds;
      }
    }
    const int availLeft = std::max(0, static_cast<int>(insets.left));
    const int availTop = std::max(0, static_cast<int>(insets.top));
    const int availRight = std::max(0, static_cast<int>(insets.right));
    const int availBottom = std::max(0, static_cast<int>(insets.bottom));
    const int availW = std::max(1, static_cast<int>(bounds.size.width) - availLeft - availRight);
    const int availH = std::max(1, static_cast<int>(bounds.size.height) - availTop - availBottom);
    const WhatsAppLayout wa = ComputeWhatsAppLayout(availLeft, availTop, availW, availH);

    for (auto& kv : tabBrowsers) {
      NSView* v = (__bridge NSView*)kv.second->GetHost()->GetWindowHandle();
      if (!v) continue;
      bool show = (kv.first == activeTabId) && !activeTabIsInternal && !overlayActive && !whatsAppOpen;
      v.autoresizingMask = NSViewNotSizable;
      v.hidden = !show;
      if (show) {
        v.frame = ComputeTabFrameForSuperview(v.superview);
        [v setNeedsLayout:YES];
        kv.second->GetHost()->WasResized();
      }
    }
    if (whatsAppBrowser) {
      NSView* wv = (__bridge NSView*)whatsAppBrowser->GetHost()->GetWindowHandle();
      if (wv) {
        NSView* ref = wv.superview ? wv.superview : contentView;
        NSRect refBounds = ref ? ref.bounds : bounds;
        const bool showWa = whatsAppOpen && !overlayActive;
        wv.autoresizingMask = NSViewNotSizable;
        wv.hidden = !showWa;
        if (showWa) {
          const CGFloat y = (ref && ref.isFlipped)
                                ? wa.y
                                : (refBounds.size.height - wa.y - wa.height);
          wv.frame = NSMakeRect(wa.x, y, wa.width, wa.height);
          [wv setNeedsLayout:YES];
          whatsAppBrowser->GetHost()->WasResized();
        }
      }
    }
  }

  void CreateShellBrowser() {
    NSRect bounds = contentView.bounds;
    CefWindowInfo info;
    info.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
    info.SetAsChild((__bridge CefWindowHandle)contentView,
                    CefRect(0, 0, static_cast<int>(bounds.size.width), static_cast<int>(bounds.size.height)));

    CefBrowserSettings bsettings;
    bsettings.background_color = CefColorSetARGB(255, 0x12, 0x14, 0x1a);

    auto extra = CefDictionaryValue::Create();
    extra->SetBool("isShell", true);
    extra->SetString("bridgeJs", bridgeJs);

    std::string shellUrl = "http://127.0.0.1:" + std::to_string(port) + "/index.html";
    CefRefPtr<KinesisClient> client(new KinesisClient(this, alive, "__shell__", "personal", true));
    CefBrowserHost::CreateBrowser(info, client, shellUrl, bsettings, extra, nullptr);
  }

  CefRefPtr<CefBrowser> EnsureTabBrowser(const std::string& tabId,
                                         const std::string& wsId,
                                         const std::string& initialUrl) {
    auto it = tabBrowsers.find(tabId);
    if (it != tabBrowsers.end()) return it->second;
    if (pendingTabIds.count(tabId) > 0) {
      // Avoid creating duplicate stacked CefBrowser views while async creation is in flight.
      pendingTabUrls[tabId] = initialUrl;
      closedWhilePending.erase(tabId);
      return nullptr;
    }

    NSRect bounds = contentView ? contentView.bounds : NSZeroRect;
    int top = std::max(0, static_cast<int>(insets.top));
    int left = std::max(0, static_cast<int>(insets.left));
    int right = std::max(0, static_cast<int>(insets.right));
    int bottom = std::max(0, static_cast<int>(insets.bottom));
    int w = std::max(1, static_cast<int>(bounds.size.width) - left - right);
    int h = std::max(1, static_cast<int>(bounds.size.height) - top - bottom);

    CefWindowInfo info;
    info.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
    // CEF SetAsChild uses top-left origin relative to parent view.
    info.SetAsChild((__bridge CefWindowHandle)contentView, CefRect(left, top, w, h));
    info.hidden = true;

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
    tabWorkspaces[tabId] = wsId;
    pendingTabIds.insert(tabId);
    CefBrowserHost::CreateBrowser(info, client, initialUrl, bsettings, extra, ctx);
    return nullptr;
  }

  void EnsureWhatsAppBrowser() {
    if (whatsAppBrowser || pendingWhatsApp) return;
    pendingWhatsApp = true;
    NSRect bounds = contentView ? contentView.bounds : NSZeroRect;
    int top = std::max(0, static_cast<int>(insets.top));
    int left = std::max(0, static_cast<int>(insets.left));
    int right = std::max(0, static_cast<int>(insets.right));
    int bottom = std::max(0, static_cast<int>(insets.bottom));
    int availW = std::max(1, static_cast<int>(bounds.size.width) - left - right);
    int availH = std::max(1, static_cast<int>(bounds.size.height) - top - bottom);
    WhatsAppLayout wa = ComputeWhatsAppLayout(left, top, availW, availH);

    CefWindowInfo info;
    info.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
    info.SetAsChild((__bridge CefWindowHandle)contentView,
                    CefRect(wa.x, wa.y, wa.width, wa.height));
    info.hidden = !whatsAppOpen;

    CefBrowserSettings bsettings;
    auto extra = CefDictionaryValue::Create();
    extra->SetBool("isShell", false);
    extra->SetString("tabId", "__whatsapp__");
    extra->SetString("fpScript", fpScript);
    extra->SetString("ttScript", "");

    auto ctx = GetOrCreateWorkspaceContext("whatsapp");
    CefRefPtr<KinesisClient> client(new KinesisClient(this, alive, "__whatsapp__", "whatsapp", false));
    CefBrowserHost::CreateBrowser(info, client, "https://web.whatsapp.com", bsettings, extra, ctx);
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
      if (it != tabBrowsers.end()) {
        it->second->GetMainFrame()->LoadURL(url);
      } else {
        EnsureTabBrowser(tabId, wsId, url);
      }
    } else if (cmd == "shell.activateTab" && payload) {
      activeTabId = payload->GetString("tabId");
      activeTabIsInternal = payload->GetBool("isInternal");
      if (!activeTabIsInternal && !activeTabId.empty() && payload->HasKey("url")) {
        auto it = tabBrowsers.find(activeTabId);
        if (it == tabBrowsers.end()) {
          EnsureTabBrowser(activeTabId, payload->GetString("workspaceId"), payload->GetString("url"));
        }
      }
      SyncTabVisibilityAndLayout();
    } else if (cmd == "shell.closeTab" && payload) {
      std::string tabId = payload->GetString("tabId");
      if (pendingTabIds.count(tabId) > 0) {
        closedWhilePending.insert(tabId);
      }
      auto it = tabBrowsers.find(tabId);
      if (it != tabBrowsers.end()) {
        NSView* v = (__bridge NSView*)it->second->GetHost()->GetWindowHandle();
        if (v) {
          v.hidden = YES;
          [v removeFromSuperview];
        }
        it->second->GetHost()->CloseBrowser(true);
        tabBrowsers.erase(it);
      }
      tabWorkspaces.erase(tabId);
      pendingTabUrls.erase(tabId);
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
        double level = std::log(factor) / std::log(1.2);
        it->second->GetHost()->SetZoomLevel(level);
      }
    } else if (cmd == "shell.setMuted" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        it->second->GetHost()->SetAudioMuted(payload->GetBool("muted"));
      }
    } else if (cmd == "shell.find" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      std::string q = payload->GetString("query");
      if (it != tabBrowsers.end() && !q.empty()) {
        it->second->GetHost()->Find(q, true, false, true);
      }
    } else if (cmd == "shell.stopFind" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        it->second->GetHost()->StopFinding(true);
      }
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
          // Execute directly without eval() so strict CSP / Trusted Types pages (Facebook, YouTube) allow it.
          std::string wrapped =
              "(function(){try{const __v=(" + expr + ");"
              "if(__v&&typeof __v.then==='function'){"
              "__v.then(r=>window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:true,value:r},'*'))"
              ".catch(e=>window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:false,error:String(e)},'*'));"
              "}else{window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:true,value:__v},'*');}"
              "}catch(e){window.postMessage({__kinesis_eval__:true,id:" + idJson + ",ok:false,error:String(e)},'*');}})();";
          it->second->GetMainFrame()->ExecuteJavaScript(
              wrapped, it->second->GetMainFrame()->GetURL(), 1);
        } else {
          it->second->GetMainFrame()->ExecuteJavaScript(
              rawCode, it->second->GetMainFrame()->GetURL(), 1);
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
      if (act == "open") {
        platform::OpenFileExternal(savePath);
      } else if (act == "reveal") {
        platform::RevealFileExternal(savePath);
      } else if (act == "cancel") {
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
      // Parse shared EasyList domain set outside the lock so network IO never stalls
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
    } else if (cmd == "shell.setTheme" && payload) {
      std::string hex = payload->GetString("bgPrimary");
      if (hex.size() == 7 && hex[0] == '#') {
        unsigned int val = 0;
        std::istringstream(hex.substr(1)) >> std::hex >> val;
        window.backgroundColor = [NSColor colorWithSRGBRed:((val >> 16) & 0xFF) / 255.0
                                                     green:((val >> 8) & 0xFF) / 255.0
                                                      blue:(val & 0xFF) / 255.0
                                                     alpha:1.0];
      }
    } else if (cmd == "shell.windowAction" && payload) {
      std::string act = payload->GetString("action");
      if (act == "minimize") [window miniaturize:nil];
      else if (act == "maximize") [window zoom:nil];
      else if (act == "close") [window performClose:nil];
    } else if (cmd == "shell.setWhatsApp" && payload) {
      whatsAppOpen = payload->GetBool("open");
      if (whatsAppOpen) EnsureWhatsAppBrowser();
      SyncTabVisibilityAndLayout();
    } else if (cmd == "shell.reloadWhatsApp") {
      if (whatsAppBrowser) whatsAppBrowser->Reload();
    } else if (cmd == "shell.print" && payload) {
      auto it = tabBrowsers.find(payload->GetString("tabId"));
      if (it != tabBrowsers.end()) {
        if (payload->HasKey("css")) {
          std::string cssJson = JsonEncodeString(payload->GetString("css"));
          std::string js = "(function(){let s=document.getElementById('__kinesis_print_css');"
                           "if(!s){s=document.createElement('style');s.id='__kinesis_print_css';document.head.appendChild(s);}"
                           "s.textContent=" + cssJson + ";})();";
          it->second->GetMainFrame()->ExecuteJavaScript(js, it->second->GetMainFrame()->GetURL(), 1);
        }
        it->second->GetHost()->Print();
      }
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
        if (openAfter) {
          savePath = platform::GetTempDir() + "/Kinesis-Print.pdf";
        }
        it->second->GetHost()->PrintToPDF(savePath, pdfSettings, new KinesisPdfCallback(openAfter));
      }
    } else if (cmd == "shell.openFileDialog" && payload) {
      std::string id = payload->GetString("id");
      NSOpenPanel* panel = [NSOpenPanel openPanel];
      panel.title = [NSString stringWithUTF8String:payload->GetString("title").ToString().c_str()];
      panel.canChooseDirectories = payload->GetBool("canChooseDirectories");
      panel.canChooseFiles = payload->HasKey("canChooseFiles") ? payload->GetBool("canChooseFiles") : YES;
      panel.allowsMultipleSelection = NO;
      if (auto exts = payload->GetList("extensions")) {
        NSMutableArray<UTType*>* types = [NSMutableArray array];
        for (size_t i = 0; i < exts->GetSize(); ++i) {
          NSString* e = [NSString stringWithUTF8String:exts->GetString(i).ToString().c_str()];
          UTType* t = [UTType typeWithFilenameExtension:e];
          if (t) [types addObject:t];
        }
        if (types.count > 0) panel.allowedContentTypes = types;
      }
      [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse resp) {
        auto out = CefDictionaryValue::Create();
        out->SetString("id", id);
        auto arr = CefListValue::Create();
        if (resp == NSModalResponseOK) {
          int idx = 0;
          for (NSURL* u in panel.URLs) arr->SetString(idx++, u.path.UTF8String);
        }
        out->SetList("paths", arr);
        this->SendEventToDaemon("host.dialogResult", out);
      }];
    } else if (cmd == "shell.saveFileDialog" && payload) {
      std::string id = payload->GetString("id");
      NSSavePanel* panel = [NSSavePanel savePanel];
      panel.title = [NSString stringWithUTF8String:payload->GetString("title").ToString().c_str()];
      panel.nameFieldStringValue = [NSString stringWithUTF8String:payload->GetString("defaultName").ToString().c_str()];
      [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse resp) {
        auto out = CefDictionaryValue::Create();
        out->SetString("id", id);
        auto arr = CefListValue::Create();
        if (resp == NSModalResponseOK && panel.URL) arr->SetString(0, panel.URL.path.UTF8String);
        out->SetList("paths", arr);
        this->SendEventToDaemon("host.dialogResult", out);
      }];
    } else if (cmd == "shell.clearWorkspaceData" && payload) {
      std::string wsId = payload->GetString("workspaceId");
      auto it = workspaceContexts.find(wsId);
      if (it != workspaceContexts.end()) {
        if (auto cm = it->second->GetCookieManager(nullptr)) {
          cm->DeleteCookies("", "", nullptr);
        }
      }
    } else if (cmd == "shell.transcribeSpeech" && payload) {
      std::string reqId = payload->GetString("id");
      std::string wavPath = payload->GetString("wavPath");
      std::string localeId = payload->HasKey("locale") ? payload->GetString("locale").ToString() : "en-US";
      TranscribeSpeechInProcess(reqId, wavPath, localeId);
    } else if (cmd == "shell.voiceStart" && payload) {
      std::string sessionId = payload->GetString("sessionId");
      std::string localeId = payload->HasKey("locale") ? payload->GetString("locale").ToString() : "en-US";
      StartLiveSpeechSession(sessionId, localeId);
    } else if (cmd == "shell.voiceStop" && payload) {
      std::string sessionId = payload->GetString("sessionId");
      if (sessionId == liveSessionId) FinishLiveSpeechSession();
    } else if (cmd == "shell.voiceCancel" && payload) {
      std::string sessionId = payload->GetString("sessionId");
      if (sessionId.empty() || sessionId == liveSessionId) TeardownLiveSpeechSession();
    }
  }

  static double MonotonicNowSec() {
    using namespace std::chrono;
    return duration<double>(steady_clock::now().time_since_epoch()).count();
  }

  static float ComputeGoertzelBand(const float* samples,
                                   AVAudioFrameCount count,
                                   double sampleRate,
                                   double freqHz) {
    if (count == 0 || sampleRate <= 0.0) return 0.0f;
    const double omega = 2.0 * M_PI * freqHz / sampleRate;
    const double coeff = 2.0 * cos(omega);
    double s1 = 0.0;
    double s2 = 0.0;
    for (AVAudioFrameCount i = 0; i < count; ++i) {
      double s0 = static_cast<double>(samples[i]) + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    double power = std::max(0.0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
    double mag = sqrt(power) / (static_cast<double>(count) * 0.5);
    return static_cast<float>(std::min(1.0, mag * 6.0));
  }

  void EmitVoiceEvent(const std::string& sessionId,
                      const std::string& type,
                      CefRefPtr<CefDictionaryValue> extra = nullptr) {
    CefRefPtr<CefDictionaryValue> out = extra ? extra : CefDictionaryValue::Create();
    out->SetString("sessionId", sessionId);
    out->SetString("type", type);
    SendEventToDaemon("host.voiceEvent", out);
  }

  void EmitLiveVoiceDone(const std::string& sessionId,
                         bool ok,
                         const std::string& text,
                         const std::string& code) {
    if (liveDoneSent.exchange(true)) return;
    auto out = CefDictionaryValue::Create();
    out->SetBool("ok", ok);
    if (!text.empty()) out->SetString("text", text);
    if (!code.empty()) out->SetString("code", code);
    EmitVoiceEvent(sessionId, "done", out);
    TeardownLiveSpeechSession();
  }

  void TeardownLiveSpeechSession() {
    liveActive.store(false);
    liveEnding.store(false);
    if (liveWatchdog) {
      [liveWatchdog invalidate];
      liveWatchdog = nil;
    }
    if (liveAudioEngine) {
      @try {
        [liveAudioEngine.inputNode removeTapOnBus:0];
        [liveAudioEngine stop];
      } @catch (NSException*) {
      }
      liveAudioEngine = nil;
    }
    if (liveRequest) {
      @try {
        [liveRequest endAudio];
      } @catch (NSException*) {
      }
      liveRequest = nil;
    }
    if (liveTask) {
      [liveTask cancel];
      liveTask = nil;
    }
    liveRecognizer = nil;
    liveLatestText = @"";
    liveHeardSpeech.store(false);
    liveWasSpeaking.store(false);
  }

  void FinishLiveSpeechSession() {
    if (!liveActive.load() || liveEnding.exchange(true)) return;
    const std::string sid = liveSessionId;
    if (liveWatchdog) {
      [liveWatchdog invalidate];
      liveWatchdog = nil;
    }
    if (liveAudioEngine) {
      @try {
        [liveAudioEngine.inputNode removeTapOnBus:0];
        [liveAudioEngine stop];
      } @catch (NSException*) {
      }
      liveAudioEngine = nil;
    }
    auto lvl = CefDictionaryValue::Create();
    lvl->SetBool("speaking", false);
    lvl->SetDouble("rms", 0.0);
    auto zeros = CefListValue::Create();
    for (int i = 0; i < 5; ++i) zeros->SetDouble(i, 0.0);
    lvl->SetList("bands", zeros);
    EmitVoiceEvent(sid, "level", lvl);

    if (liveRequest) {
      [liveRequest endAudio];
    }
    KinesisHostController* self = this;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(4500 * NSEC_PER_MSEC)),
                   dispatch_get_main_queue(), ^{
                     if (self->liveSessionId != sid || self->liveDoneSent.load()) return;
                     NSString* trimmed = [self->liveLatestText
                         stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                     if (trimmed.length > 0) {
                       self->EmitLiveVoiceDone(sid, true, trimmed.UTF8String, "");
                     } else {
                       self->EmitLiveVoiceDone(sid, false, "", "TIMEOUT");
                     }
                   });
  }

  void BeginLiveAudioCapture(const std::string& sessionId, const std::string& localeId) {
    if (sessionId != liveSessionId) return;
    NSString* localeStr = localeId.empty() ? @"en-US" : [NSString stringWithUTF8String:localeId.c_str()];
    SFSpeechRecognizer* recognizer =
        [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:localeStr]];
    if (!recognizer) recognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"en-US"]];
    if (!recognizer) recognizer = [[SFSpeechRecognizer alloc] init];
    if (!recognizer || !recognizer.isAvailable) {
      NSLog(@"[KinesisLiveVoice] recognizer unavailable for locale=%@", localeStr);
      EmitLiveVoiceDone(sessionId, false, "", "UNSUPPORTED");
      return;
    }

    AVAudioEngine* engine = [[AVAudioEngine alloc] init];
    AVAudioInputNode* inputNode = engine.inputNode;
    AVAudioFormat* hwFormat = [inputNode outputFormatForBus:0];
    if (!hwFormat || hwFormat.sampleRate <= 0.0 || hwFormat.channelCount == 0) {
      NSLog(@"[KinesisLiveVoice] invalid input format");
      EmitLiveVoiceDone(sessionId, false, "", "NO_MIC");
      return;
    }

    SFSpeechAudioBufferRecognitionRequest* req = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
    req.shouldReportPartialResults = YES;
    req.taskHint = SFSpeechRecognitionTaskHintSearch;

    liveAudioEngine = engine;
    liveRecognizer = recognizer;
    liveRequest = req;
    liveLatestText = @"";
    liveDoneSent.store(false);
    liveEnding.store(false);
    liveHeardSpeech.store(false);
    liveWasSpeaking.store(false);
    liveStartedAt = MonotonicNowSec();
    liveLastLoudAt.store(liveStartedAt);
    liveLastLevelEmit.store(0.0);
    liveActive.store(true);

    KinesisHostController* self = this;
    const std::string sid = sessionId;
    liveTask = [recognizer recognitionTaskWithRequest:req
                                        resultHandler:^(SFSpeechRecognitionResult* result, NSError* error) {
                                          dispatch_async(dispatch_get_main_queue(), ^{
                                            if (self->liveSessionId != sid || self->liveDoneSent.load()) return;
                                            if (result) {
                                              NSString* raw = result.bestTranscription.formattedString ?: @"";
                                              NSString* trimmed = [raw stringByTrimmingCharactersInSet:
                                                  [NSCharacterSet whitespaceAndNewlineCharacterSet]];
                                              if (trimmed.length > 0 && ![trimmed isEqualToString:self->liveLatestText]) {
                                                self->liveLatestText = trimmed;
                                                self->liveHeardSpeech.store(true);
                                                self->liveLastLoudAt.store(MonotonicNowSec());
                                                auto p = CefDictionaryValue::Create();
                                                p->SetString("text", trimmed.UTF8String);
                                                self->EmitVoiceEvent(sid, "partial", p);
                                              }
                                              if (result.isFinal) {
                                                if (trimmed.length > 0) {
                                                  NSLog(@"[KinesisLiveVoice] final chars=%lu", (unsigned long)trimmed.length);
                                                  self->EmitLiveVoiceDone(sid, true, trimmed.UTF8String, "");
                                                } else {
                                                  self->EmitLiveVoiceDone(sid, false, "", "NO_SPEECH");
                                                }
                                                return;
                                              }
                                            }
                                            if (error) {
                                              NSString* best = [self->liveLatestText stringByTrimmingCharactersInSet:
                                                  [NSCharacterSet whitespaceAndNewlineCharacterSet]];
                                              if (best.length > 0) {
                                                NSLog(@"[KinesisLiveVoice] recovering partial chars=%lu", (unsigned long)best.length);
                                                self->EmitLiveVoiceDone(sid, true, best.UTF8String, "");
                                              } else {
                                                NSLog(@"[KinesisLiveVoice] err=%@ (%ld)", error.domain, (long)error.code);
                                                self->EmitLiveVoiceDone(sid, false, "", "EXIT");
                                              }
                                            }
                                          });
                                        }];

    @try {
      [inputNode removeTapOnBus:0];
      [inputNode installTapOnBus:0
                      bufferSize:1024
                          format:hwFormat
                           block:^(AVAudioPCMBuffer* buffer, AVAudioTime* when) {
                             if (!self->liveActive.load() || self->liveEnding.load()) return;
                             [req appendAudioPCMBuffer:buffer];
                             if (!buffer.floatChannelData || buffer.frameLength == 0) return;
                             const float* samples = buffer.floatChannelData[0];
                             const AVAudioFrameCount n = buffer.frameLength;
                             double sumSq = 0.0;
                             for (AVAudioFrameCount i = 0; i < n; ++i) {
                               double s = static_cast<double>(samples[i]);
                               sumSq += s * s;
                             }
                             double rms = sqrt(sumSq / static_cast<double>(n));
                             double now = MonotonicNowSec();
                             if (rms > 0.008) {
                               self->liveHeardSpeech.store(true);
                               self->liveLastLoudAt.store(now);
                             }
                             const bool speaking = rms > 0.015;
                             const bool prevSpeaking = self->liveWasSpeaking.load();
                             const double lastEmit = self->liveLastLevelEmit.load();
                             if ((!speaking && prevSpeaking) || (now - lastEmit >= 0.045 && (speaking || prevSpeaking))) {
                               self->liveWasSpeaking.store(speaking);
                               self->liveLastLevelEmit.store(now);
                               float b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0;
                               if (speaking) {
                                 const double sr = buffer.format.sampleRate;
                                 const float boost = static_cast<float>(std::min(1.5, 0.75 + (rms - 0.015) * 14.0));
                                 b0 = std::min(1.0f, ComputeGoertzelBand(samples, n, sr, 220.0) * boost);
                                 b1 = std::min(1.0f, ComputeGoertzelBand(samples, n, sr, 480.0) * boost);
                                 b2 = std::min(1.0f, ComputeGoertzelBand(samples, n, sr, 950.0) * boost);
                                 b3 = std::min(1.0f, ComputeGoertzelBand(samples, n, sr, 1750.0) * boost);
                                 b4 = std::min(1.0f, ComputeGoertzelBand(samples, n, sr, 3100.0) * boost);
                               }
                               dispatch_async(dispatch_get_main_queue(), ^{
                                 if (self->liveSessionId != sid || !self->liveActive.load()) return;
                                 auto lvl = CefDictionaryValue::Create();
                                 lvl->SetBool("speaking", speaking);
                                 lvl->SetDouble("rms", speaking ? rms : 0.0);
                                 auto arr = CefListValue::Create();
                                 arr->SetDouble(0, b0);
                                 arr->SetDouble(1, b1);
                                 arr->SetDouble(2, b2);
                                 arr->SetDouble(3, b3);
                                 arr->SetDouble(4, b4);
                                 lvl->SetList("bands", arr);
                                 self->EmitVoiceEvent(sid, "level", lvl);
                               });
                             }
                           }];
      [engine prepare];
      NSError* startErr = nil;
      if (![engine startAndReturnError:&startErr]) {
        NSLog(@"[KinesisLiveVoice] start failed: %@", startErr);
        EmitLiveVoiceDone(sessionId, false, "", "START_FAILED");
        return;
      }
    } @catch (NSException* ex) {
      NSLog(@"[KinesisLiveVoice] exception: %@", ex.name);
      EmitLiveVoiceDone(sessionId, false, "", "EXCEPTION");
      return;
    }

    NSLog(@"[KinesisLiveVoice] listening sr=%.0f ch=%u locale=%@",
          hwFormat.sampleRate, hwFormat.channelCount, localeStr);
    EmitVoiceEvent(sessionId, "listening");

    liveWatchdog = [NSTimer scheduledTimerWithTimeInterval:0.15
                                                   repeats:YES
                                                     block:^(NSTimer* timer) {
                                                       if (self->liveSessionId != sid || !self->liveActive.load()) {
                                                         [timer invalidate];
                                                         return;
                                                       }
                                                       double now = MonotonicNowSec();
                                                       bool hadSpeech = self->liveHeardSpeech.load() || self->liveLatestText.length > 0;
                                                       if (now - self->liveStartedAt > 15.0) {
                                                         self->FinishLiveSpeechSession();
                                                       } else if (hadSpeech &&
                                                                  now - self->liveStartedAt > 0.8 &&
                                                                  now - self->liveLastLoudAt.load() > 1.35) {
                                                         self->FinishLiveSpeechSession();
                                                       }
                                                     }];
  }

  void StartLiveSpeechSession(const std::string& sessionId, const std::string& localeId) {
    TeardownLiveSpeechSession();
    liveSessionId = sessionId;
    liveDoneSent.store(false);

    KinesisHostController* self = this;
    const std::string sid = sessionId;
    const std::string loc = localeId;

    auto ensureSpeechThenStart = ^{
      SFSpeechRecognizerAuthorizationStatus spStatus = [SFSpeechRecognizer authorizationStatus];
      if (spStatus == SFSpeechRecognizerAuthorizationStatusAuthorized) {
        self->BeginLiveAudioCapture(sid, loc);
      } else if (spStatus == SFSpeechRecognizerAuthorizationStatusNotDetermined && !self->smokeMode) {
        [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus next) {
          dispatch_async(dispatch_get_main_queue(), ^{
            if (self->liveSessionId != sid) return;
            if (next == SFSpeechRecognizerAuthorizationStatusAuthorized) {
              self->BeginLiveAudioCapture(sid, loc);
            } else {
              self->EmitLiveVoiceDone(sid, false, "", "NOT_ALLOWED");
            }
          });
        }];
      } else {
        self->EmitLiveVoiceDone(sid, false, "", "NOT_ALLOWED");
      }
    };

    AVAuthorizationStatus micStatus = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if (micStatus == AVAuthorizationStatusAuthorized) {
      ensureSpeechThenStart();
    } else if (micStatus == AVAuthorizationStatusNotDetermined && !smokeMode) {
      [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
                               completionHandler:^(BOOL granted) {
                                 dispatch_async(dispatch_get_main_queue(), ^{
                                   if (self->liveSessionId != sid) return;
                                   if (granted) ensureSpeechThenStart();
                                   else self->EmitLiveVoiceDone(sid, false, "", "MIC_DENIED");
                                 });
                               }];
    } else {
      EmitLiveVoiceDone(sid, false, "", "MIC_DENIED");
    }
  }

  void SendTranscribeResult(const std::string& reqId,
                            bool ok,
                            const std::string& text,
                            const std::string& code,
                            const std::string& error,
                            bool fallbackAllowed) {
    auto out = CefDictionaryValue::Create();
    out->SetString("id", reqId);
    out->SetBool("ok", ok);
    if (!text.empty()) out->SetString("text", text);
    if (!code.empty()) out->SetString("code", code);
    if (!error.empty()) out->SetString("error", error);
    out->SetBool("fallbackAllowed", fallbackAllowed);
    SendEventToDaemon("host.transcribeResult", out);
  }

  void RunSpeechRecognitionAttempt(const std::string& reqId,
                                   AVAudioPCMBuffer* pcmBuffer,
                                   NSString* localeStr,
                                   BOOL preferOnDevice,
                                   BOOL triedLocaleFallback,
                                   BOOL isProbeMode = NO) {
    NSLocale* chosen = [NSLocale localeWithLocaleIdentifier:localeStr];
    SFSpeechRecognizer* recognizer = [[SFSpeechRecognizer alloc] initWithLocale:chosen];
    if (!recognizer) {
      recognizer = [[SFSpeechRecognizer alloc] init];
    }
    if (!recognizer) {
      FinishTranscribe(reqId, false, "", "UNSUPPORTED",
                       "No macOS speech recognizer is available for this locale.", true, isProbeMode);
      return;
    }
    if (!recognizer.isAvailable) {
      if (!triedLocaleFallback && ![localeStr isEqualToString:@"en-US"]) {
        RunSpeechRecognitionAttempt(reqId, pcmBuffer, @"en-US", preferOnDevice, YES, isProbeMode);
        return;
      }
      FinishTranscribe(reqId, false, "", "UNSUPPORTED",
                       "macOS speech recognizer is currently unavailable.", true, isProbeMode);
      return;
    }

    SFSpeechAudioBufferRecognitionRequest* request =
        [[SFSpeechAudioBufferRecognitionRequest alloc] init];
    request.shouldReportPartialResults = YES;
    request.taskHint = SFSpeechRecognitionTaskHintSearch;
    BOOL usingOnDevice = (preferOnDevice && recognizer.supportsOnDeviceRecognition);
    if (usingOnDevice) {
      request.requiresOnDeviceRecognition = YES;
    }

    __block BOOL completed = NO;
    __block NSString* latestText = @"";
    __block SFSpeechRecognitionTask* task = nil;
    __block SFSpeechRecognizer* retainedRecognizer = recognizer;
    KinesisHostController* self = this;

    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(6500 * NSEC_PER_MSEC)),
                   dispatch_get_main_queue(), ^{
                     if (completed) return;
                     completed = YES;
                     if (task) {
                       [task cancel];
                       task = nil;
                     }
                     retainedRecognizer = nil;
                     NSString* trimmed = [latestText
                         stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                     if (trimmed.length > 0) {
                       self->FinishTranscribe(reqId, true, trimmed.UTF8String, "", "", false, isProbeMode);
                     } else {
                       self->FinishTranscribe(reqId, false, "", "TIMEOUT",
                                              "Local speech recognition timed out.", true, isProbeMode);
                     }
                   });

    task = [recognizer recognitionTaskWithRequest:request
                                    resultHandler:^(SFSpeechRecognitionResult* result, NSError* error) {
                                      dispatch_async(dispatch_get_main_queue(), ^{
                                        if (completed) return;
                                        if (result) {
                                          NSString* candidate = result.bestTranscription.formattedString ?: @"";
                                          NSString* trimmed = [candidate
                                              stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                                          if (trimmed.length > 0) latestText = trimmed;
                                          if (result.isFinal) {
                                            completed = YES;
                                            task = nil;
                                            retainedRecognizer = nil;
                                            if (trimmed.length > 0) {
                                              self->FinishTranscribe(reqId, true, trimmed.UTF8String, "", "", false, isProbeMode);
                                            } else {
                                              self->FinishTranscribe(reqId, false, "", "EXIT",
                                                                     "No speech detected in audio clip.", true, isProbeMode);
                                            }
                                            return;
                                          }
                                        }
                                        if (error) {
                                          completed = YES;
                                          task = nil;
                                          retainedRecognizer = nil;
                                          NSString* best = [latestText
                                              stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                                          if (best.length > 0) {
                                            self->FinishTranscribe(reqId, true, best.UTF8String, "", "", false, isProbeMode);
                                            return;
                                          }
                                          NSLog(@"[KinesisSpeech] attempt failed (onDevice=%d locale=%@): %@ (%ld)",
                                                usingOnDevice, localeStr, error.domain, (long)error.code);
                                          if (usingOnDevice) {
                                            self->RunSpeechRecognitionAttempt(reqId, pcmBuffer, localeStr, NO, triedLocaleFallback, isProbeMode);
                                            return;
                                          }
                                          if (!triedLocaleFallback && ![localeStr isEqualToString:@"en-US"]) {
                                            self->RunSpeechRecognitionAttempt(reqId, pcmBuffer, @"en-US", NO, YES, isProbeMode);
                                            return;
                                          }
                                          std::string msg = error.localizedDescription
                                                                ? error.localizedDescription.UTF8String
                                                                : "Speech recognition failed.";
                                          self->FinishTranscribe(reqId, false, "", "EXIT", msg, true, isProbeMode);
                                        }
                                      });
                                    }];

    [request appendAudioPCMBuffer:pcmBuffer];
    [request endAudio];
  }

  void FinishTranscribe(const std::string& reqId,
                        bool ok,
                        const std::string& text,
                        const std::string& code,
                        const std::string& error,
                        bool fallbackAllowed,
                        bool isProbeMode) {
    if (isProbeMode) {
      NSDictionary* dict = @{
        @"ok": @(ok),
        @"text": [NSString stringWithUTF8String:text.c_str()] ?: @"",
        @"code": [NSString stringWithUTF8String:code.c_str()] ?: @"",
        @"error": [NSString stringWithUTF8String:error.c_str()] ?: @"",
      };
      NSData* data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:nil];
      NSString* json = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"{}";
      printf("KINESIS_SPEECH_PROBE_RESULT %s\n", json.UTF8String);
      fflush(stdout);
      exit(ok ? 0 : 1);
    }
    SendTranscribeResult(reqId, ok, text, code, error, fallbackAllowed);
  }

  void TranscribeSpeechInProcess(const std::string& reqId,
                                 const std::string& wavPath,
                                 const std::string& localeId,
                                 bool isProbeMode = false) {
    NSString* nsPath = [NSString stringWithUTF8String:wavPath.c_str()];
    if (!nsPath || ![[NSFileManager defaultManager] fileExistsAtPath:nsPath]) {
      FinishTranscribe(reqId, false, "", "INVALID_AUDIO", "Audio file does not exist.", false, isProbeMode);
      return;
    }
    NSDictionary* attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:nsPath error:nil];
    if (!attrs || [attrs fileSize] <= 44) {
      FinishTranscribe(reqId, false, "", "INVALID_AUDIO",
                       "Recorded audio clip was empty. Try speaking closer to the mic.", false, isProbeMode);
      return;
    }
    NSURL* audioURL = [NSURL fileURLWithPath:nsPath];
    NSError* fileErr = nil;
    AVAudioFile* audioFile = [[AVAudioFile alloc] initForReading:audioURL error:&fileErr];
    if (!audioFile || audioFile.length <= 0) {
      std::string errMsg = fileErr && fileErr.localizedDescription
                               ? fileErr.localizedDescription.UTF8String
                               : "Audio file contains zero PCM frames.";
      FinishTranscribe(reqId, false, "", "INVALID_AUDIO", errMsg, false, isProbeMode);
      return;
    }
    double sr = audioFile.processingFormat.sampleRate;
    if (sr < 8000.0 || sr > 48000.0) {
      FinishTranscribe(reqId, false, "", "INVALID_AUDIO", "Unsupported WAV sample rate.", false, isProbeMode);
      return;
    }

    AVAudioFrameCount frameCount = static_cast<AVAudioFrameCount>(
        std::min<AVAudioFramePosition>(audioFile.length, static_cast<AVAudioFramePosition>(sr * 20.0)));
    AVAudioPCMBuffer* pcmBuffer =
        [[AVAudioPCMBuffer alloc] initWithPCMFormat:audioFile.processingFormat
                                      frameCapacity:frameCount];
    NSError* readErr = nil;
    if (!pcmBuffer || ![audioFile readIntoBuffer:pcmBuffer frameCount:frameCount error:&readErr] ||
        pcmBuffer.frameLength == 0) {
      std::string errMsg = readErr && readErr.localizedDescription
                               ? readErr.localizedDescription.UTF8String
                               : "Unable to decode WAV PCM samples.";
      FinishTranscribe(reqId, false, "", "INVALID_AUDIO", errMsg, false, isProbeMode);
      return;
    }

    // Measure amplitude & gently normalize quiet laptop microphone captures so ASR locks on cleanly.
    float peak = 0.0f;
    double sumSq = 0.0;
    uint32_t totalSamples = pcmBuffer.frameLength * pcmBuffer.format.channelCount;
    if (pcmBuffer.floatChannelData) {
      for (uint32_t ch = 0; ch < pcmBuffer.format.channelCount; ++ch) {
        float* data = pcmBuffer.floatChannelData[ch];
        for (AVAudioFrameCount i = 0; i < pcmBuffer.frameLength; ++i) {
          float v = fabsf(data[i]);
          if (v > peak) peak = v;
          sumSq += static_cast<double>(data[i]) * static_cast<double>(data[i]);
        }
      }
      if (peak > 0.001f && peak < 0.45f) {
        float gain = std::min(8.0f, 0.70f / peak);
        for (uint32_t ch = 0; ch < pcmBuffer.format.channelCount; ++ch) {
          float* data = pcmBuffer.floatChannelData[ch];
          for (AVAudioFrameCount i = 0; i < pcmBuffer.frameLength; ++i) {
            data[i] = std::max(-1.0f, std::min(1.0f, data[i] * gain));
          }
        }
      }
    }
    double rms = totalSamples > 0 ? sqrt(sumSq / totalSamples) : 0.0;
    NSLog(@"[KinesisSpeech] wav frames=%u sr=%.0f ch=%u peak=%.4f rms=%.4f",
          pcmBuffer.frameLength, sr, pcmBuffer.format.channelCount, peak, rms);

    NSString* localeStr = localeId.empty()
                              ? @"en-US"
                              : [NSString stringWithUTF8String:localeId.c_str()];
    if (!localeStr || localeStr.length == 0) localeStr = @"en-US";

    SFSpeechRecognizerAuthorizationStatus status = [SFSpeechRecognizer authorizationStatus];
    if (status == SFSpeechRecognizerAuthorizationStatusAuthorized) {
      RunSpeechRecognitionAttempt(reqId, pcmBuffer, localeStr, YES, NO, isProbeMode);
      return;
    }
    if (status == SFSpeechRecognizerAuthorizationStatusNotDetermined && !smokeMode) {
      KinesisHostController* self = this;
      [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus newStatus) {
        dispatch_async(dispatch_get_main_queue(), ^{
          if (newStatus == SFSpeechRecognizerAuthorizationStatusAuthorized) {
            self->RunSpeechRecognitionAttempt(reqId, pcmBuffer, localeStr, YES, NO, isProbeMode);
          } else {
            self->FinishTranscribe(
                reqId, false, "", "NOT_ALLOWED",
                "Speech recognition permission denied. Enable System Settings → Privacy & Security → Speech Recognition → Kinesis.",
                true, isProbeMode);
          }
        });
      }];
      return;
    }
    FinishTranscribe(
        reqId, false, "", "NOT_ALLOWED",
        status == SFSpeechRecognizerAuthorizationStatusNotDetermined
            ? "Speech recognition permission has not been granted yet for Kinesis."
            : "Speech recognition permission denied. Enable System Settings → Privacy & Security → Speech Recognition → Kinesis.",
        true, isProbeMode);
  }

  void RunSmokeTestWhenReady() {
    if (!smokeMode || !shellBrowser) return;
    std::string smokeJS =
        "(async () => {"
        "  try {"
        "    const wait = (ms) => new Promise((r) => setTimeout(r, ms));"
        "    for (let i = 0; i < 40; i++) {"
        "      if (window.kinesis && document.querySelector('.kinesis-omnibox-input')) break;"
        "      await wait(100);"
        "    }"
        "    const snap0 = await window.kinesis.getSnapshot();"
        "    const omnibox = document.querySelector('.kinesis-omnibox-input');"
        "    if (omnibox) omnibox.focus();"
        "    await wait(120);"
        "    const focusPopupLeak = !!document.querySelector('[role=\"listbox\"]');"
        "    if (omnibox) omnibox.blur();"
        "    const hasPageNavPopup = (document.body.innerText || '').includes('Page Navigation');"
        "    const qaSvgs = Array.from(document.querySelectorAll('button.k-hover-radial svg'));"
        "    const qaScaleLeak = qaSvgs.some((s) => /scale\\(/i.test(s.getAttribute('class') || '') || /scale\\(/i.test(s.getAttribute('style') || ''));"
        "    const micBtn = document.querySelector('button.mic-btn');"
        "    const micIdleState = micBtn ? micBtn.getAttribute('data-mic-state') : null;"
        "    const pdfTab = await window.kinesis.tabs.create('http://127.0.0.1:" + std::to_string(port) + "/__kinesis_smoke.pdf');"
        "    let pdfRoutedUrl = '';"
        "    let pdfCanvasW = 0;"
        "    let pdfCanvasH = 0;"
        "    let pdfErrorText = '';"
        "    for (let i = 0; i < 25; i++) {"
        "      await wait(180);"
        "      const s = await window.kinesis.getSnapshot();"
        "      const pt = s.tabs.find((t) => t.id === pdfTab.id);"
        "      if (pt) pdfRoutedUrl = pt.url;"
        "      const canvas = document.querySelector('[data-pdf-native=\"true\"] canvas');"
        "      if (canvas && canvas.width > 0 && canvas.height > 0) {"
        "        pdfCanvasW = canvas.width; pdfCanvasH = canvas.height; break;"
        "      }"
        "      const errEl = document.querySelector('[data-pdf-native=\"true\"]');"
        "      if (errEl && /failed to|error/i.test(errEl.innerText || '')) { pdfErrorText = (errEl.innerText || '').slice(0, 140); }"
        "    }"
        "    await window.kinesis.tabs.close(pdfTab.id);"
        "    const tab = await window.kinesis.tabs.create('http://127.0.0.1:" + std::to_string(port) + "/__kinesis_smoke_page');"
        "    await wait(2200);"
        "    const snap1 = await window.kinesis.getSnapshot();"
        "    const tt = await window.kinesis.timeTravel.get(tab.id);"
        "    const why = await window.kinesis.timeTravel.explainWhy(tab.id, '#card');"
        "    const tabAfter = snap1.tabs.find((t) => t.id === tab.id);"
        "    const voiceStartupLogs = snap1.consoleLogs.filter((l) => l.source === 'voice-engine').map((l) => l.message);"
        "    console.log('KINESIS_NATIVE_HOST_E2E_OK ' + JSON.stringify({"
        "      engine: 'chromium-cef',"
        "      electron: false,"
        "      chromiumVersion: snap0.window.chromeVersion,"
        "      hostLabel: snap0.window.electronVersion,"
        "      workspaces: snap0.workspaces.length,"
        "      omniboxPresent: !!omnibox,"
        "      focusPopupLeak,"
        "      hasPageNavPopup,"
        "      quickAccessSvgCount: qaSvgs.length,"
        "      qaScaleLeak,"
        "      micBtnPresent: !!micBtn,"
        "      micIdleState,"
        "      pdfRoutedUrl,"
        "      pdfCanvasW,"
        "      pdfCanvasH,"
        "      pdfErrorText,"
        "      voiceStartupLogsCount: voiceStartupLogs.length,"
        "      voiceStartupLog: voiceStartupLogs[0] || '',"
        "      smokeTabUrl: tabAfter ? tabAfter.url : '',"
        "      smokeTabBlocked: tabAfter ? tabAfter.blockedCount : 0,"
        "      shieldTotalBlocked: snap1.shield.totalBlocked,"
        "      fingerprintBlocked: snap1.shield.fingerprintAttemptsBlocked,"
        "      ttHasBaseline: !!tt.baseline,"
        "      ttEventCount: tt.events.length,"
        "      ttWhyChainLen: why.chain.length,"
        "      consoleCount: snap1.consoleLogs.length"
        "    }));"
        "  } catch (e) {"
        "    console.log('KINESIS_NATIVE_HOST_E2E_ERR ' + String(e));"
        "  }"
        "})();";
    std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(1.5 * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
                     if (!aliveFlag->load()) return;
                     if (this->shellBrowser && this->shellBrowser->GetMainFrame()) {
                       this->shellBrowser->GetMainFrame()->ExecuteJavaScript(
                           smokeJS, this->shellBrowser->GetMainFrame()->GetURL(), 1);
                     }
                   });
  }

  void StopDaemonAndServer() {
    TeardownLiveSpeechSession();
    // Detach readability handlers and send EOF before terminate so the daemon flushes cleanly.
    if (daemon) {
      if (auto outPipe = (NSPipe*)daemon.standardOutput) {
        if ([outPipe isKindOfClass:[NSPipe class]]) {
          outPipe.fileHandleForReading.readabilityHandler = nil;
        }
      }
      if (auto errPipe = (NSPipe*)daemon.standardError) {
        if ([errPipe isKindOfClass:[NSPipe class]]) {
          errPipe.fileHandleForReading.readabilityHandler = nil;
        }
      }
    }
    if (daemonStdin) {
      @try {
        [daemonStdin closeFile];
      } @catch (NSException*) {
      }
      daemonStdin = nil;
    }
    if (daemon && daemon.running) {
      [daemon terminate];
      const double deadline = MonotonicNowSec() + 1.5;
      while (daemon.running && MonotonicNowSec() < deadline) {
        usleep(20000);
      }
    }
    daemon = nil;
    stdoutBuf = nil;
    if (staticServer) staticServer->Stop();
  }

  // Defer browser teardown out of Chromium callbacks and let OnBeforeClose drain
  // inside CefRunMessageLoop() before CefShutdown() executes.
  void BeginGracefulClose() {
    if (closing) return;
    closing = true;
    StopDaemonAndServer();
    activeDownloads.clear();
    std::vector<CefRefPtr<CefBrowser>> toClose;
    for (auto& kv : tabBrowsers) {
      if (kv.second) toClose.push_back(kv.second);
    }
    if (whatsAppBrowser) toClose.push_back(whatsAppBrowser);
    for (auto& b : toClose) {
      if (b->GetHost()) b->GetHost()->CloseBrowser(true);
    }
    if (shellBrowser && shellBrowser->GetHost()) {
      shellBrowser->GetHost()->CloseBrowser(true);
      std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
      KinesisHostController* self = this;
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(2.0 * NSEC_PER_SEC)),
                     dispatch_get_main_queue(), ^{
                       if (!aliveFlag->load()) return;
                       self->Shutdown();
                       CefQuitMessageLoop();
                     });
    } else {
      Shutdown();
      CefQuitMessageLoop();
    }
  }

  void Shutdown() {
    if (!alive->exchange(false)) return;
    closing = true;
    StopDaemonAndServer();

    // Close and release any remaining browser/context references before inner autorelease pool drains & CefShutdown runs.
    activeDownloads.clear();
    for (auto& kv : tabBrowsers) {
      if (kv.second && kv.second->GetHost()) kv.second->GetHost()->CloseBrowser(true);
    }
    tabBrowsers.clear();
    if (whatsAppBrowser && whatsAppBrowser->GetHost()) {
      whatsAppBrowser->GetHost()->CloseBrowser(true);
    }
    whatsAppBrowser = nil;
    if (shellBrowser && shellBrowser->GetHost()) {
      shellBrowser->GetHost()->CloseBrowser(true);
    }
    shellBrowser = nil;
    workspaceContexts.clear();
    pendingTabIds.clear();
    pendingTabUrls.clear();
    lastPdfDownloadUrl.clear();
    closedWhilePending.clear();
    tabWorkspaces.clear();
    contentView = nil;
    window = nil;
  }

  // HostBridgeCallbacks
  void OnShellRpc(const std::string& json) override {
    SendJsonLineToDaemon(json);
  }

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
      for (const auto& name : platform::GetSystemPrinters()) {
        printers->SetString(i++, name);
      }
      ready->SetList("printers", printers);
      std::string vaultKeyB64 = platform::LoadOrCreateOsVaultKeyBase64(userDataDir, smokeMode);
      if (!vaultKeyB64.empty()) {
        ready->SetString("vaultKeyB64", vaultKeyB64);
      }

      AVAuthorizationStatus micSt = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
      std::string micName = "notDetermined";
      if (micSt == AVAuthorizationStatusAuthorized) micName = "authorized";
      else if (micSt == AVAuthorizationStatusDenied) micName = "denied";
      else if (micSt == AVAuthorizationStatusRestricted) micName = "restricted";
      ready->SetString("micAuth", micName);

      SFSpeechRecognizerAuthorizationStatus spSt = [SFSpeechRecognizer authorizationStatus];
      std::string spName = "notDetermined";
      if (spSt == SFSpeechRecognizerAuthorizationStatusAuthorized) spName = "authorized";
      else if (spSt == SFSpeechRecognizerAuthorizationStatusDenied) spName = "denied";
      else if (spSt == SFSpeechRecognizerAuthorizationStatusRestricted) spName = "restricted";
      ready->SetString("speechAuth", spName);

      SendEventToDaemon("host.ready", ready);
      RunSmokeTestWhenReady();
    } else if (tabId == "__whatsapp__") {
      pendingWhatsApp = false;
      whatsAppBrowser = browser;
    } else {
      pendingTabIds.erase(tabId);
      if (closedWhilePending.erase(tabId) > 0) {
        NSView* v = (__bridge NSView*)browser->GetHost()->GetWindowHandle();
        if (v) {
          v.hidden = YES;
          [v removeFromSuperview];
        }
        browser->GetHost()->CloseBrowser(true);
        return;
      }
      tabBrowsers[tabId] = browser;
      auto purl = pendingTabUrls.find(tabId);
      if (purl != pendingTabUrls.end()) {
        std::string nextUrl = purl->second;
        pendingTabUrls.erase(purl);
        if (!nextUrl.empty() && browser->GetMainFrame() &&
            browser->GetMainFrame()->GetURL().ToString() != nextUrl) {
          browser->GetMainFrame()->LoadURL(nextUrl);
        }
      }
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
    if (smokeMode && message.rfind("KINESIS_NATIVE_HOST_E2E_OK ", 0) == 0) {
      NSRect bounds = contentView ? contentView.bounds : NSZeroRect;
      int subviewCount = contentView ? static_cast<int>(contentView.subviews.count) : 0;
      NSString* layoutInfo = @"{}";
      auto it = tabBrowsers.find(activeTabId);
      if (it != tabBrowsers.end()) {
        NSView* v = (__bridge NSView*)it->second->GetHost()->GetWindowHandle();
        if (v) {
          NSRect f = v.frame;
          NSView* sup = v.superview;
          BOOL flipped = sup ? sup.isFlipped : NO;
          double topClear = flipped ? f.origin.y : (bounds.size.height - (f.origin.y + f.size.height));
          bool controlsUncovered = (insets.top >= 60.0) && (topClear >= insets.top - 2.0) && (f.origin.x >= insets.left - 2.0) && (subviewCount <= 2);
          layoutInfo = [NSString stringWithFormat:
              @"{\"subviews\":%d,\"boundsW\":%.0f,\"boundsH\":%.0f,\"tabX\":%.0f,\"tabY\":%.0f,\"tabW\":%.0f,\"tabH\":%.0f,\"insetTop\":%.0f,\"insetLeft\":%.0f,\"topClear\":%.0f,\"controlsUncovered\":%s}",
              subviewCount, bounds.size.width, bounds.size.height,
              f.origin.x, f.origin.y, f.size.width, f.size.height,
              insets.top, insets.left, topClear,
              controlsUncovered ? "true" : "false"];
        }
      }
      printf("%s\nKINESIS_LAYOUT_CHECK %s\n", message.c_str(), layoutInfo.UTF8String);
    } else {
      printf("%s\n", message.c_str());
    }
    fflush(stdout);
    if (smokeShutdownScheduled) return;
    smokeShutdownScheduled = true;
    std::shared_ptr<std::atomic<bool>> aliveFlag = alive;
    KinesisHostController* self = this;
    dispatch_async(dispatch_get_main_queue(), ^{
      if (!aliveFlag->load()) return;
      self->BeginGracefulClose();
    });
  }

  void OnOpenUrlInNewTab(const std::string& workspaceId, const std::string& url) override {
    const std::string lower = ToLowerASCII(url);
    if (lower.rfind("http://", 0) != 0 && lower.rfind("https://", 0) != 0) return;
    auto rpc = CefDictionaryValue::Create();
    rpc->SetInt("id", 900000 + static_cast<int>(rand() % 99999));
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

  bool IsShieldActiveForUrl(const std::string& workspaceId,
                            const std::string& topUrl) override {
    std::lock_guard<std::mutex> lock(shieldMutex);
    auto it = shieldMatchers.find(workspaceId);
    if (it == shieldMatchers.end() || !it->second.enabled) return false;
    return !IsHostAllowlisted(it->second, topUrl);
  }

  static void FinishAudioPermission(KinesisHostController* self,
                                    const std::string& tabId,
                                    uint32_t requestedPermissions,
                                    bool granted,
                                    CefRefPtr<CefMediaAccessCallback> callback) {
    if (granted) {
      callback->Continue(requestedPermissions);
    } else {
      self->OnTabConsole(
          tabId,
          "warn",
          "[voice.permission] macOS microphone access denied. Enable System Settings → Privacy & Security → Microphone.",
          "voice-engine",
          0);
      callback->Cancel();
    }
  }

  std::string ResolveDownloadPath(const std::string& suggestedName, bool isPdf) override {
    std::string base = suggestedName;
    auto slash = base.rfind('/');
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
    if (state == "progressing" && callback) {
      activeDownloads[idStr] = callback;
    } else {
      activeDownloads.erase(idStr);
    }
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
    if (url.empty()) return;
    if (lastPdfDownloadUrl[tabId] == url) return;
    lastPdfDownloadUrl[tabId] = url;
    auto it = tabBrowsers.find(tabId);
    if (it != tabBrowsers.end()) {
      it->second->StopLoad();
      it->second->GetHost()->StartDownload(url);
    }
  }

  bool RequestMediaPermission(const std::string& tabId,
                              bool isShell,
                              const std::string& origin,
                              uint32_t requestedPermissions,
                              CefRefPtr<CefMediaAccessCallback> callback) override {
    const bool wantsAudio = (requestedPermissions & CEF_MEDIA_PERMISSION_DEVICE_AUDIO_CAPTURE) != 0;
    if (!wantsAudio) return false;
    // Allow voice search microphone access inside the Kinesis shell and explicit tab requests
    // after verifying macOS TCC authorization.
    if (!isShell && origin.find("http://") != 0 && origin.find("https://") != 0) {
      callback->Cancel();
      return true;
    }

    AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if (status == AVAuthorizationStatusAuthorized) {
      callback->Continue(requestedPermissions);
      return true;
    }
    if (status == AVAuthorizationStatusDenied || status == AVAuthorizationStatusRestricted) {
      FinishAudioPermission(this, tabId, requestedPermissions, false, callback);
      return true;
    }
    if (smokeMode) {
      FinishAudioPermission(this, tabId, requestedPermissions, false, callback);
      return true;
    }

    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
                             completionHandler:^(BOOL granted) {
                               dispatch_async(dispatch_get_main_queue(), ^{
                                 FinishAudioPermission(this, tabId, requestedPermissions, granted == YES, callback);
                               });
                             }];
    return true;
  }

  bool ShowPermissionPrompt(const std::string& tabId,
                            bool isShell,
                            const std::string& origin,
                            uint32_t requestedPermissions,
                            CefRefPtr<CefPermissionPromptCallback> callback) override {
    if ((requestedPermissions & CEF_PERMISSION_TYPE_MIC_STREAM) == 0) return false;
    if (!isShell && origin.find("http://") != 0 && origin.find("https://") != 0) {
      callback->Continue(CEF_PERMISSION_RESULT_DENY);
      return true;
    }
    AVAuthorizationStatus status = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if (status == AVAuthorizationStatusAuthorized) {
      callback->Continue(CEF_PERMISSION_RESULT_ACCEPT);
      return true;
    }
    if (status == AVAuthorizationStatusDenied || status == AVAuthorizationStatusRestricted || smokeMode) {
      callback->Continue(CEF_PERMISSION_RESULT_DENY);
      return true;
    }
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
                             completionHandler:^(BOOL granted) {
                               dispatch_async(dispatch_get_main_queue(), ^{
                                 callback->Continue(granted ? CEF_PERMISSION_RESULT_ACCEPT : CEF_PERMISSION_RESULT_DENY);
                               });
                             }];
    return true;
  }
};

class KinesisMainApp : public CefApp, public CefBrowserProcessHandler {
 public:
  explicit KinesisMainApp(std::string userDataDir = "") : userDataDir_(std::move(userDataDir)) {}
  CefRefPtr<CefBrowserProcessHandler> GetBrowserProcessHandler() override { return this; }
  void OnBeforeCommandLineProcessing(const CefString& process_type,
                                     CefRefPtr<CefCommandLine> command_line) override {
    if (!process_type.empty() || !command_line) return;
#if defined(__APPLE__) && (defined(KINESIS_ALLOW_TEST_ENV) || !defined(NDEBUG))
    const char* envSmoke = getenv("KINESIS_SMOKE_TEST");
    const char* envMockKc = getenv("KINESIS_MOCK_KEYCHAIN");
    if ((envSmoke && std::string(envSmoke) == "1") ||
        (envMockKc && std::string(envMockKc) == "1")) {
      command_line->AppendSwitch("use-mock-keychain");
    }
#endif
    if (IsHardwareAccelerationDisabled(userDataDir_)) {
      command_line->AppendSwitch("disable-gpu");
      command_line->AppendSwitch("disable-gpu-compositing");
    }
    for (const auto& sw : ParseGpuSwitchesFromEnv()) {
      if (sw.second.empty()) command_line->AppendSwitch(sw.first);
      else command_line->AppendSwitchWithValue(sw.first, sw.second);
    }
  }

 private:
  std::string userDataDir_;
  IMPLEMENT_REFCOUNTING(KinesisMainApp);
};

}  // namespace kinesis

@interface KinesisWindowDelegate : NSObject <NSWindowDelegate> {
  kinesis::KinesisHostController* ctrl_;
}
- (instancetype)initWithController:(kinesis::KinesisHostController*)ctrl;
@end

@implementation KinesisWindowDelegate
- (instancetype)initWithController:(kinesis::KinesisHostController*)ctrl {
  if ((self = [super init])) ctrl_ = ctrl;
  return self;
}
- (void)windowDidResize:(NSNotification*)notification {
  if (ctrl_) ctrl_->SyncTabVisibilityAndLayout();
}
- (void)windowWillClose:(NSNotification*)notification {
  if (ctrl_) {
    ctrl_->Shutdown();
    CefQuitMessageLoop();
  }
}
@end

@interface KinesisMenuTarget : NSObject {
  kinesis::KinesisHostController* ctrl_;
}
- (instancetype)initWithController:(kinesis::KinesisHostController*)ctrl;
- (void)onShortcut:(NSMenuItem*)sender;
@end

@implementation KinesisMenuTarget
- (instancetype)initWithController:(kinesis::KinesisHostController*)ctrl {
  if ((self = [super init])) ctrl_ = ctrl;
  return self;
}
- (void)onShortcut:(NSMenuItem*)sender {
  if (!ctrl_ || !sender.representedObject) return;
  auto p = CefDictionaryValue::Create();
  p->SetString("action", [sender.representedObject UTF8String]);
  ctrl_->SendEventToDaemon("host.shortcut", p);
}
@end

static void BuildMenuBar(KinesisMenuTarget* target) {
  NSMenu* mainMenu = [[NSMenu alloc] init];
  NSMenuItem* appItem = [[NSMenuItem alloc] init];
  NSMenu* appMenu = [[NSMenu alloc] init];
  [appMenu addItemWithTitle:@"Quit Kinesis" action:@selector(terminate:) keyEquivalent:@"q"];
  appItem.submenu = appMenu;
  [mainMenu addItem:appItem];

  NSMenuItem* navItem = [[NSMenuItem alloc] init];
  NSMenu* navMenu = [[NSMenu alloc] initWithTitle:@"Browser"];
  auto addItem = ^(NSString* title, NSString* key, NSEventModifierFlags mods, NSString* action) {
    NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title action:@selector(onShortcut:) keyEquivalent:key];
    item.keyEquivalentModifierMask = mods;
    item.representedObject = action;
    item.target = target;
    [navMenu addItem:item];
  };
  addItem(@"New Tab", @"t", NSEventModifierFlagCommand, @"new-tab");
  addItem(@"Close Tab", @"w", NSEventModifierFlagCommand, @"close-tab");
  addItem(@"Command Palette", @"k", NSEventModifierFlagCommand, @"command-palette");
  addItem(@"Focus Address Bar", @"l", NSEventModifierFlagCommand, @"focus-omnibox");
  addItem(@"Find in Page", @"f", NSEventModifierFlagCommand, @"find-in-page");
  addItem(@"Print…", @"p", NSEventModifierFlagCommand, @"print");
  addItem(@"Settings", @",", NSEventModifierFlagCommand, @"open-settings");
  addItem(@"History", @"h", NSEventModifierFlagCommand, @"open-history");
  addItem(@"Bookmarks", @"o", NSEventModifierFlagCommand | NSEventModifierFlagShift, @"open-bookmarks");
  addItem(@"Plugins Hub", @"p", NSEventModifierFlagCommand | NSEventModifierFlagShift, @"open-plugins");
  addItem(@"Toggle Console", @"j", NSEventModifierFlagCommand | NSEventModifierFlagOption, @"toggle-console");
  navItem.submenu = navMenu;
  [mainMenu addItem:navItem];
  NSApp.mainMenu = mainMenu;
}

int main(int argc, char* argv[]) {
  std::signal(SIGPIPE, SIG_IGN);
  CefScopedLibraryLoader library_loader;
  if (!library_loader.LoadInMain()) {
    fprintf(stderr, "Failed to load Chromium Embedded Framework.\n");
    return 1;
  }

  bool initializedCef = false;
  @autoreleasepool {
    [KinesisApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];

    const std::string userDataDir = kinesis::platform::GetDefaultUserDataDir();
    CefMainArgs main_args(argc, argv);
    CefRefPtr<kinesis::KinesisMainApp> app(new kinesis::KinesisMainApp(userDataDir));

    const char* envSpeechProbe = getenv("KINESIS_SPEECH_PROBE_WAV");
    if (envSpeechProbe && envSpeechProbe[0]) {
      kinesis::KinesisHostController ctrl;
      ctrl.resourcesDir = kinesis::platform::GetResourcesDir();
      ctrl.userDataDir = userDataDir;
      ctrl.smokeMode = false;
      std::string probeWav = envSpeechProbe;
      kinesis::KinesisHostController* ctrlPtr = &ctrl;
      std::shared_ptr<std::atomic<bool>> aliveFlag = ctrl.alive;
      dispatch_async(dispatch_get_main_queue(), ^{
        if (!aliveFlag->load()) return;
        ctrlPtr->TranscribeSpeechInProcess("probe", probeWav, "en-US", true);
      });
      [[NSRunLoop mainRunLoop] run];
      ctrl.Shutdown();
      return 0;
    }

    CefSettings settings;
    // Sandbox enabled by default; opt out explicitly with KINESIS_DISABLE_SANDBOX=1.
    const char* envDisableSandbox = getenv("KINESIS_DISABLE_SANDBOX");
    settings.no_sandbox = (envDisableSandbox && std::string(envDisableSandbox) == "1");
    if (settings.no_sandbox) {
      fprintf(stderr, "[kinesis] Chromium sandbox disabled via KINESIS_DISABLE_SANDBOX=1.\n");
    }
    settings.multi_threaded_message_loop = false;
    settings.external_message_pump = false;
    settings.log_severity = LOGSEVERITY_WARNING;
    std::string cefRootCache = userDataDir + "/cef-root";
    kinesis::platform::EnsureDirectoryExists(cefRootCache);
    CefString(&settings.root_cache_path) = cefRootCache;
    CefString(&settings.accept_language_list) = "en-US,en";
    CefString(&settings.user_agent) = kinesis::platform::GetDefaultUserAgent();

    if (!CefInitialize(main_args, settings, app, nullptr)) {
      fprintf(stderr, "CefInitialize failed.\n");
      return 1;
    }
    initializedCef = true;

    // Inner autorelease pool drains all AppKit/CEF Obj-C wrappers strictly BEFORE CefShutdown().
    @autoreleasepool {
      kinesis::KinesisHostController ctrl;
      ctrl.resourcesDir = kinesis::platform::GetResourcesDir();
      ctrl.userDataDir = userDataDir;
#if defined(KINESIS_ALLOW_TEST_ENV) || !defined(NDEBUG)
      const char* envSmoke = getenv("KINESIS_SMOKE_TEST");
      ctrl.smokeMode = (envSmoke && std::string(envSmoke) == "1");
#else
      ctrl.smokeMode = false;
#endif

      std::string mediaDir = ctrl.userDataDir + "/wallpapers";
      kinesis::platform::EnsureDirectoryExists(mediaDir);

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
        fprintf(stderr, "Failed to start loopback static server.\n");
        ctrl.Shutdown();
        return 1;
      }

      NSString* iconPath = [NSString stringWithUTF8String:(ctrl.resourcesDir + "/icon.png").c_str()];
      NSImage* iconImg = [[NSImage alloc] initWithContentsOfFile:iconPath];
      if (iconImg) NSApp.applicationIconImage = iconImg;

      NSRect frame = NSMakeRect(0, 0, 1360, 860);
      NSWindow* win = [[NSWindow alloc]
          initWithContentRect:frame
                    styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                               NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable |
                               NSWindowStyleMaskFullSizeContentView)
                      backing:NSBackingStoreBuffered
                        defer:NO];
      win.title = @"Kinesis";
      win.titleVisibility = NSWindowTitleHidden;
      win.titlebarAppearsTransparent = YES;
      win.opaque = YES;
      win.backgroundColor = [NSColor colorWithSRGBRed:0x12 / 255.0 green:0x14 / 255.0 blue:0x1a / 255.0 alpha:1.0];
      win.minSize = NSMakeSize(900, 620);
      [win center];

      KinesisWindowDelegate* winDel = [[KinesisWindowDelegate alloc] initWithController:&ctrl];
      win.delegate = winDel;
      KinesisMenuTarget* menuTarget = [[KinesisMenuTarget alloc] initWithController:&ctrl];
      BuildMenuBar(menuTarget);

      ctrl.window = win;
      ctrl.contentView = win.contentView;
      ctrl.StartDaemon();
      ctrl.CreateShellBrowser();

      [win makeKeyAndOrderFront:nil];
      [NSApp activateIgnoringOtherApps:YES];

      CefRunMessageLoop();

      ctrl.Shutdown();
      win.delegate = nil;
      NSApp.mainMenu = nil;
      [win orderOut:nil];
      [win close];
      menuTarget = nil;
      winDel = nil;
      win = nil;
      iconImg = nil;
    }

    if (initializedCef) {
      CefShutdown();
    }
  }
  return 0;
}
