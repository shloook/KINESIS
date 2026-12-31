#include <map>
#include <string>

#include "include/cef_app.h"
#include "include/cef_render_process_handler.h"
#include "include/cef_v8.h"
#if defined(__APPLE__)
#include "include/cef_sandbox_mac.h"
#include "include/wrapper/cef_library_loader.h"
#elif defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif

namespace {

struct BrowserMeta {
  bool isShell = false;
  std::string tabId;
  std::string bridgeJs;
  std::string fpScript;
  std::string adScript;
  std::string ttScript;
};

class KinesisV8Handler : public CefV8Handler {
 public:
  KinesisV8Handler(CefRefPtr<CefBrowser> browser, const std::string& msgName)
      : browser_(browser), msgName_(msgName) {}

  bool Execute(const CefString& name,
               CefRefPtr<CefV8Value> object,
               const CefV8ValueList& arguments,
               CefRefPtr<CefV8Value>& retval,
               CefString& exception) override {
    if (arguments.size() >= 1 && arguments[0]->IsString()) {
      auto msg = CefProcessMessage::Create(msgName_);
      msg->GetArgumentList()->SetString(0, arguments[0]->GetStringValue());
      auto ctx = CefV8Context::GetCurrentContext();
      if (ctx) {
        auto frame = ctx->GetFrame();
        if (frame) {
          frame->SendProcessMessage(PID_BROWSER, msg);
        }
      }
      retval = CefV8Value::CreateBool(true);
      return true;
    }
    return false;
  }

 private:
  CefRefPtr<CefBrowser> browser_;
  std::string msgName_;
  IMPLEMENT_REFCOUNTING(KinesisV8Handler);
};

class KinesisHelperApp : public CefApp, public CefRenderProcessHandler {
 public:
  CefRefPtr<CefRenderProcessHandler> GetRenderProcessHandler() override {
    return this;
  }

  void OnBrowserCreated(CefRefPtr<CefBrowser> browser,
                        CefRefPtr<CefDictionaryValue> extra_info) override {
    BrowserMeta meta;
    if (extra_info) {
      meta.isShell = extra_info->GetBool("isShell");
      meta.tabId = extra_info->GetString("tabId");
      meta.bridgeJs = extra_info->GetString("bridgeJs");
      meta.fpScript = extra_info->GetString("fpScript");
      meta.adScript = extra_info->GetString("adScript");
      meta.ttScript = extra_info->GetString("ttScript");
    }
    meta_[browser->GetIdentifier()] = std::move(meta);
  }

  void OnBrowserDestroyed(CefRefPtr<CefBrowser> browser) override {
    meta_.erase(browser->GetIdentifier());
  }

  void OnContextCreated(CefRefPtr<CefBrowser> browser,
                        CefRefPtr<CefFrame> frame,
                        CefRefPtr<CefV8Context> context) override {
    auto it = meta_.find(browser->GetIdentifier());
    if (it == meta_.end()) return;
    const auto& meta = it->second;
    auto global = context->GetGlobal();

    if (meta.isShell && frame->IsMain()) {
      auto handler = new KinesisV8Handler(browser, "kinesis:shellRpc");
      auto fn = CefV8Value::CreateFunction("__kinesisCefSend", handler);
      global->SetValue("__kinesisCefSend", fn, V8_PROPERTY_ATTRIBUTE_NONE);
      if (!meta.bridgeJs.empty()) {
        frame->ExecuteJavaScript(meta.bridgeJs, frame->GetURL(), 1);
      }
      return;
    }

    if (!meta.isShell) {
      const std::string frameUrl = frame->GetURL().ToString();
      // Skip non-http(s) subframes (e.g. YouTube sandboxed about:blank helper iframes),
      // but allow main-frame document_start injection even if frame URL is temporarily
      // empty before commit so MAIN-world hooks install ahead of inline scripts.
      if (!frame->IsMain() &&
          frameUrl.rfind("http://", 0) != 0 &&
          frameUrl.rfind("https://", 0) != 0) {
        return;
      }
      if (frame->IsMain() &&
          !frameUrl.empty() &&
          frameUrl != "about:blank" &&
          frameUrl.rfind("http://", 0) != 0 &&
          frameUrl.rfind("https://", 0) != 0) {
        return;
      }
      // Register tab postMessage relay into Chromium browser process
      auto tabHandler = new KinesisV8Handler(browser, "kinesis:tabMsg");
      auto fn = CefV8Value::CreateFunction("__kinesisTabSend", tabHandler);
      global->SetValue("__kinesisTabSend", fn, V8_PROPERTY_ATTRIBUTE_NONE);

      const std::string relayJs =
          "if (!window.__KINESIS_CEF_RELAY__) {"
          "  window.__KINESIS_CEF_RELAY__ = true;"
          "  window.addEventListener('message', function(ev) {"
          "    if (ev.source !== window || !ev.data) return;"
          "    if (ev.data.__kinesis_shield__ || ev.data.__kinesis_tt__ || ev.data.__kinesis_eval__) {"
          "      try { window.__kinesisTabSend(JSON.stringify(ev.data)); } catch (e) {}"
          "    }"
          "  });"
          "}";
      frame->ExecuteJavaScript(relayJs, frame->GetURL(), 1);

      if (!meta.fpScript.empty()) {
        frame->ExecuteJavaScript(meta.fpScript, frame->GetURL(), 1);
      }
      if (frame->IsMain() && !meta.adScript.empty()) {
        frame->ExecuteJavaScript(meta.adScript, frame->GetURL(), 1);
      }
      if (frame->IsMain() && !meta.ttScript.empty()) {
        frame->ExecuteJavaScript(meta.ttScript, frame->GetURL(), 1);
      }
    }
  }

  bool OnProcessMessageReceived(CefRefPtr<CefBrowser> browser,
                                CefRefPtr<CefFrame> frame,
                                CefProcessId source_process,
                                CefRefPtr<CefProcessMessage> message) override {
    if (message->GetName() == "kinesis:updateScripts") {
      auto args = message->GetArgumentList();
      auto it = meta_.find(browser->GetIdentifier());
      if (it != meta_.end() && args->GetSize() >= 2) {
        it->second.fpScript = args->GetString(0);
        it->second.ttScript = args->GetString(1);
        if (args->GetSize() >= 3) it->second.adScript = args->GetString(2);
      }
      return true;
    }
    return false;
  }

 private:
  std::map<int, BrowserMeta> meta_;
  IMPLEMENT_REFCOUNTING(KinesisHelperApp);
};

}  // namespace

#if defined(_WIN32)
int APIENTRY wWinMain(HINSTANCE hInstance, HINSTANCE, LPWSTR, int) {
  CefMainArgs main_args(hInstance);
  CefRefPtr<KinesisHelperApp> app(new KinesisHelperApp());
  return CefExecuteProcess(main_args, app, nullptr);
}
#else
int main(int argc, char* argv[]) {
#if defined(__APPLE__)
  // Initialize macOS sandbox before loading the CEF framework into helper processes.
  CefScopedSandboxContext sandbox_context;
  if (!sandbox_context.Initialize(argc, argv)) {
    return 1;
  }
  CefScopedLibraryLoader library_loader;
  if (!library_loader.LoadInHelper()) {
    return 1;
  }
#endif
  CefMainArgs main_args(argc, argv);
  CefRefPtr<KinesisHelperApp> app(new KinesisHelperApp());
  return CefExecuteProcess(main_args, app, nullptr);
}
#endif
