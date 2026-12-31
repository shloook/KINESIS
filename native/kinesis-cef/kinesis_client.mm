#include "kinesis_browser.h"

#include "include/base/cef_callback.h"
#include "include/cef_task.h"
#include "include/wrapper/cef_closure_task.h"

namespace kinesis {

namespace {

#if defined(_WIN32)
constexpr const char* kChUaPlatformHeader = "\"Windows\"";
#elif defined(__APPLE__)
constexpr const char* kChUaPlatformHeader = "\"macOS\"";
#else
constexpr const char* kChUaPlatformHeader = "\"Linux\"";
#endif

const char* ResourceTypeName(CefRequest::ResourceType type) {
  switch (type) {
    case RT_MAIN_FRAME: return "mainFrame";
    case RT_SUB_FRAME: return "subFrame";
    case RT_STYLESHEET: return "stylesheet";
    case RT_SCRIPT: return "script";
    case RT_IMAGE: return "image";
    case RT_FONT_RESOURCE: return "font";
    case RT_MEDIA: return "media";
    case RT_XHR: return "xhr";
    default: return "subresource";
  }
}

const char* LogSeverityName(cef_log_severity_t lvl) {
  switch (lvl) {
    case LOGSEVERITY_ERROR:
    case LOGSEVERITY_FATAL:
      return "error";
    case LOGSEVERITY_WARNING:
      return "warn";
    case LOGSEVERITY_INFO:
      return "info";
    default:
      return "log";
  }
}

}  // namespace

KinesisCookieAccessFilter::KinesisCookieAccessFilter(HostBridgeCallbacks* cb,
                                                     std::shared_ptr<std::atomic<bool>> alive,
                                                     std::string workspaceId)
    : cb_(cb), alive_(std::move(alive)), workspaceId_(std::move(workspaceId)) {}

bool KinesisCookieAccessFilter::CanSendCookie(CefRefPtr<CefBrowser> browser,
                                              CefRefPtr<CefFrame> frame,
                                              CefRefPtr<CefRequest> request,
                                              const CefCookie& cookie) {
  if (!cb_ || (alive_ && !alive_->load()) || !request) return true;
  std::string topUrl;
  if (browser && browser->GetMainFrame()) topUrl = browser->GetMainFrame()->GetURL();
  return !cb_->ShouldBlockThirdPartyCookie(workspaceId_, request->GetURL(), topUrl);
}

bool KinesisCookieAccessFilter::CanSaveCookie(CefRefPtr<CefBrowser> browser,
                                              CefRefPtr<CefFrame> frame,
                                              CefRefPtr<CefRequest> request,
                                              CefRefPtr<CefResponse> response,
                                              const CefCookie& cookie) {
  if (!cb_ || (alive_ && !alive_->load()) || !request) return true;
  std::string topUrl;
  if (browser && browser->GetMainFrame()) topUrl = browser->GetMainFrame()->GetURL();
  return !cb_->ShouldBlockThirdPartyCookie(workspaceId_, request->GetURL(), topUrl);
}

KinesisResourceRequestHandler::KinesisResourceRequestHandler(HostBridgeCallbacks* cb,
                                                             std::shared_ptr<std::atomic<bool>> alive,
                                                             std::string tabId,
                                                             std::string workspaceId)
    : cb_(cb),
      alive_(std::move(alive)),
      tabId_(std::move(tabId)),
      workspaceId_(std::move(workspaceId)) {}

CefRefPtr<CefCookieAccessFilter> KinesisResourceRequestHandler::GetCookieAccessFilter(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefRefPtr<CefRequest> request) {
  if (!cb_ || (alive_ && !alive_->load())) return nullptr;
  return new KinesisCookieAccessFilter(cb_, alive_, workspaceId_);
}

CefResourceRequestHandler::ReturnValue KinesisResourceRequestHandler::OnBeforeResourceLoad(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefRefPtr<CefRequest> request,
    CefRefPtr<CefCallback> callback) {
  if (!cb_ || (alive_ && !alive_->load()) || !request) return RV_CONTINUE;
  const std::string url = request->GetURL();
  std::string topUrl;
  if (browser && browser->GetMainFrame()) {
    topUrl = browser->GetMainFrame()->GetURL();
  }

  // Normalize privacy & client-hint headers when Shield is active for this site.
  // Never pass empty strings to SetHeaderByName — CEF emits empty headers which
  // fail CORS preflight (e.g. X-Client-Data on Facebook/YouTube CDNs). Only call
  // SetHeaderMap when a header is actually removed to avoid per-request copies.
  if (cb_->IsShieldActiveForUrl(workspaceId_, topUrl.empty() ? url : topUrl)) {
    CefRequest::HeaderMap headers;
    request->GetHeaderMap(headers);
    bool removedAny = false;
    for (auto it = headers.begin(); it != headers.end();) {
      std::string k = ToLowerASCII(it->first.ToString());
      if (k == "x-client-data" ||
          k == "sec-ch-ua-full-version-list" ||
          k == "sec-ch-ua-model" ||
          k == "sec-ch-ua-platform-version" ||
          k == "sec-ch-ua-arch") {
        it = headers.erase(it);
        removedAny = true;
      } else {
        ++it;
      }
    }
    if (removedAny) {
      request->SetHeaderMap(headers);
    }

    const auto rtypeHdr = request->GetResourceType();
    if (rtypeHdr == RT_MAIN_FRAME || rtypeHdr == RT_SUB_FRAME) {
      request->SetHeaderByName("DNT", "1", true);
      request->SetHeaderByName("Sec-GPC", "1", true);
      request->SetHeaderByName(
          "Sec-CH-UA",
          "\"Chromium\";v=\"134\", \"Not-A.Brand\";v=\"24\", \"Google Chrome\";v=\"134\"",
          true);
      request->SetHeaderByName("Sec-CH-UA-Mobile", "?0", true);
      request->SetHeaderByName("Sec-CH-UA-Platform", kChUaPlatformHeader, true);
    }
  }

  const auto rtype = request->GetResourceType();
  if (rtype == RT_MAIN_FRAME) return RV_CONTINUE;

  const BlockMatchResult hit = cb_->MatchShield(workspaceId_, url, topUrl);
  if (hit.blocked) {
    HostBridgeCallbacks* cb = cb_;
    const std::string tid = tabId_;
    const std::string wid = workspaceId_;
    const std::string rname = ResourceTypeName(rtype);
    const std::string cat = hit.category;
    const std::string rule = hit.rule;
    CefPostTask(TID_UI, base::BindOnce([](HostBridgeCallbacks* c,
                                          std::shared_ptr<std::atomic<bool>> a,
                                          std::string t,
                                          std::string w,
                                          std::string u,
                                          std::string rt,
                                          std::string ct,
                                          std::string rl) {
                  if (!c || (a && !a->load())) return;
                  c->OnBlockedRequest(t, w, u, rt, ct, rl);
                },
                                       cb, alive_, tid, wid, url, rname, cat, rule));
    return RV_CANCEL;
  }
  return RV_CONTINUE;
}

bool KinesisResourceRequestHandler::OnResourceResponse(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefRefPtr<CefRequest> request,
    CefRefPtr<CefResponse> response) {
  if (!cb_ || (alive_ && !alive_->load()) || !browser || !request || !response) return false;
  if (request->GetResourceType() != RT_MAIN_FRAME) return false;
  if (frame && !frame->IsMain()) return false;
  const std::string mime = ToLowerASCII(response->GetMimeType().ToString());
  if (mime.find("application/pdf") != std::string::npos) {
    const std::string url = request->GetURL().ToString();
    HostBridgeCallbacks* cb = cb_;
    const std::string tid = tabId_;
    CefPostTask(TID_UI, base::BindOnce([](HostBridgeCallbacks* c,
                                          std::shared_ptr<std::atomic<bool>> a,
                                          std::string t,
                                          std::string u) {
                  if (!c || (a && !a->load())) return;
                  c->OnPdfResponseDetected(t, u);
                },
                                       cb, alive_, tid, url));
  }
  return false;
}

KinesisClient::KinesisClient(HostBridgeCallbacks* cb,
                             std::shared_ptr<std::atomic<bool>> alive,
                             std::string tabId,
                             std::string workspaceId,
                             bool isShell)
    : cb_(cb),
      alive_(std::move(alive)),
      tabId_(std::move(tabId)),
      workspaceId_(std::move(workspaceId)),
      isShell_(isShell) {}

void KinesisClient::OnAfterCreated(CefRefPtr<CefBrowser> browser) {
  if (cb_ && (!alive_ || alive_->load())) cb_->OnBrowserCreated(tabId_, isShell_, browser);
}

bool KinesisClient::DoClose(CefRefPtr<CefBrowser> browser) {
  // Prevent closing a child tab CefBrowser from issuing [NSWindow close] to the host window.
  return !isShell_;
}

void KinesisClient::OnBeforeClose(CefRefPtr<CefBrowser> browser) {
  if (cb_ && (!alive_ || alive_->load())) cb_->OnBrowserClosed(tabId_, isShell_);
}

bool KinesisClient::OnBeforePopup(CefRefPtr<CefBrowser> browser,
                                  CefRefPtr<CefFrame> frame,
                                  int popup_id,
                                  const CefString& target_url,
                                  const CefString& target_frame_name,
                                  CefLifeSpanHandler::WindowOpenDisposition target_disposition,
                                  bool user_gesture,
                                  const CefPopupFeatures& popupFeatures,
                                  CefWindowInfo& windowInfo,
                                  CefRefPtr<CefClient>& client,
                                  CefBrowserSettings& settings,
                                  CefRefPtr<CefDictionaryValue>& extra_info,
                                  bool* no_javascript_access) {
  if (cb_ && (!alive_ || alive_->load()) && !target_url.empty()) {
    const std::string lower = ToLowerASCII(target_url.ToString());
    if (lower.rfind("http://", 0) == 0 || lower.rfind("https://", 0) == 0) {
      cb_->OnOpenUrlInNewTab(workspaceId_, target_url);
    }
  }
  return true;  // Route popups cleanly into managed Kinesis tabs
}

void KinesisClient::OnLoadingStateChange(CefRefPtr<CefBrowser> browser,
                                         bool isLoading,
                                         bool canGoBack,
                                         bool canGoForward) {
  if (!cb_ || (alive_ && !alive_->load()) || isShell_ || !browser) return;
  std::string url;
  if (auto mainFrame = browser->GetMainFrame()) url = mainFrame->GetURL();
  cb_->OnTabLoading(tabId_, isLoading, canGoBack, canGoForward, url);
}

void KinesisClient::OnTitleChange(CefRefPtr<CefBrowser> browser, const CefString& title) {
  if (!cb_ || (alive_ && !alive_->load()) || isShell_) return;
  cb_->OnTabTitle(tabId_, title);
}

bool KinesisClient::OnConsoleMessage(CefRefPtr<CefBrowser> browser,
                                     cef_log_severity_t level,
                                     const CefString& message,
                                     const CefString& source,
                                     int line) {
  if (!cb_ || (alive_ && !alive_->load())) return false;
  const std::string msg = message;
  if (isShell_) {
    if (msg.rfind("KINESIS_NATIVE_HOST_E2E_", 0) == 0) {
      cb_->OnShellConsoleMarker(msg);
      return true;
    }
    return false;
  }
  cb_->OnTabConsole(tabId_, LogSeverityName(level), msg, source, line);
  return false;
}

bool KinesisClient::OnBeforeDownload(CefRefPtr<CefBrowser> browser,
                                     CefRefPtr<CefDownloadItem> download_item,
                                     const CefString& suggested_name,
                                     CefRefPtr<CefBeforeDownloadCallback> callback) {
  if (!cb_ || (alive_ && !alive_->load())) return false;
  std::string name = suggested_name.ToString();
  if (name.empty()) name = "document.pdf";
  const std::string mime = ToLowerASCII(download_item->GetMimeType().ToString());
  const std::string lowerName = ToLowerASCII(name);
  const std::string lowerUrl = ToLowerASCII(download_item->GetURL().ToString());
  const bool isPdf =
      mime.find("application/pdf") != std::string::npos ||
      (lowerName.size() >= 4 && lowerName.compare(lowerName.size() - 4, 4, ".pdf") == 0) ||
      (lowerUrl.find(".pdf") != std::string::npos);
  const std::string dest = cb_->ResolveDownloadPath(name, isPdf);
  callback->Continue(dest, false);
  return true;
}

void KinesisClient::OnDownloadUpdated(CefRefPtr<CefBrowser> browser,
                                      CefRefPtr<CefDownloadItem> download_item,
                                      CefRefPtr<CefDownloadItemCallback> callback) {
  if (!cb_ || (alive_ && !alive_->load()) || !download_item) return;
  const std::string fullPath = download_item->GetFullPath().ToString();
  const std::string suggested = download_item->GetSuggestedFileName().ToString();
  const std::string url = download_item->GetURL().ToString();
  const std::string state = download_item->IsComplete()
                                ? "completed"
                                : download_item->IsCanceled()
                                      ? "cancelled"
                                      : download_item->IsInProgress()
                                            ? "progressing"
                                            : "interrupted";
  cb_->OnDownloadUpdatedEvent(download_item->GetId(),
                              workspaceId_,
                              url,
                              fullPath,
                              suggested,
                              download_item->GetTotalBytes(),
                              download_item->GetReceivedBytes(),
                              state,
                              callback);

  if (!download_item->IsComplete()) return;
  const std::string mime = ToLowerASCII(download_item->GetMimeType().ToString());
  const std::string lowerPath = ToLowerASCII(fullPath);
  const bool isPdf =
      mime.find("application/pdf") != std::string::npos ||
      (lowerPath.size() >= 4 && lowerPath.compare(lowerPath.size() - 4, 4, ".pdf") == 0);
  if (isPdf && !fullPath.empty()) {
    cb_->OnPdfDownloaded(tabId_, fullPath);
  }
}

bool KinesisClient::OnRequestMediaAccessPermission(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    const CefString& requesting_origin,
    uint32_t requested_permissions,
    CefRefPtr<CefMediaAccessCallback> callback) {
  if (!cb_ || (alive_ && !alive_->load())) return false;
  return cb_->RequestMediaPermission(
      tabId_, isShell_, requesting_origin.ToString(), requested_permissions, callback);
}

bool KinesisClient::OnShowPermissionPrompt(
    CefRefPtr<CefBrowser> browser,
    uint64_t prompt_id,
    const CefString& requesting_origin,
    uint32_t requested_permissions,
    CefRefPtr<CefPermissionPromptCallback> callback) {
  if (!cb_ || (alive_ && !alive_->load())) return false;
  return cb_->ShowPermissionPrompt(
      tabId_, isShell_, requesting_origin.ToString(), requested_permissions, callback);
}

bool KinesisClient::OnBeforeBrowse(CefRefPtr<CefBrowser> browser,
                                   CefRefPtr<CefFrame> frame,
                                   CefRefPtr<CefRequest> request,
                                   bool user_gesture,
                                   bool is_redirect) {
  if (!isShell_ && browser && request && browser->GetMainFrame()) {
    const std::string targetLower = ToLowerASCII(request->GetURL().ToString());
    const std::string currentLower = ToLowerASCII(browser->GetMainFrame()->GetURL().ToString());
    const bool currentIsRemote =
        currentLower.rfind("http://", 0) == 0 || currentLower.rfind("https://", 0) == 0;
    if (currentIsRemote && targetLower.rfind("file:", 0) == 0) {
      return true;  // Block remote web origins from navigating to local file:// URLs.
    }
  }
  return false;
}

bool KinesisClient::OnOpenURLFromTab(CefRefPtr<CefBrowser> browser,
                                     CefRefPtr<CefFrame> frame,
                                     const CefString& target_url,
                                     CefRequestHandler::WindowOpenDisposition target_disposition,
                                     bool user_gesture) {
  if (cb_ && (!alive_ || alive_->load()) && !isShell_ && !target_url.empty()) {
    const std::string lower = ToLowerASCII(target_url.ToString());
    if (lower.rfind("http://", 0) != 0 && lower.rfind("https://", 0) != 0) {
      return true;  // Block file://, javascript:, data:, and custom schemes from remote tabs.
    }
    if (target_disposition == CEF_WOD_NEW_FOREGROUND_TAB ||
        target_disposition == CEF_WOD_NEW_BACKGROUND_TAB ||
        target_disposition == CEF_WOD_NEW_POPUP ||
        target_disposition == CEF_WOD_NEW_WINDOW) {
      cb_->OnOpenUrlInNewTab(workspaceId_, target_url);
      return true;
    }
  }
  return false;
}

CefRefPtr<CefResourceRequestHandler> KinesisClient::GetResourceRequestHandler(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefRefPtr<CefRequest> request,
    bool is_navigation,
    bool is_download,
    const CefString& request_initiator,
    bool& disable_default_handling) {
  if (isShell_ || is_download || !cb_ || (alive_ && !alive_->load())) return nullptr;
  return new KinesisResourceRequestHandler(cb_, alive_, tabId_, workspaceId_);
}

bool KinesisClient::OnProcessMessageReceived(CefRefPtr<CefBrowser> browser,
                                             CefRefPtr<CefFrame> frame,
                                             CefProcessId source_process,
                                             CefRefPtr<CefProcessMessage> message) {
  if (!cb_ || (alive_ && !alive_->load())) return false;
  const std::string name = message->GetName();
  auto args = message->GetArgumentList();
  if (name == "kinesis:shellRpc" && args->GetSize() >= 1) {
    cb_->OnShellRpc(args->GetString(0));
    return true;
  }
  if (name == "kinesis:tabMsg" && args->GetSize() >= 1 && !isShell_) {
    cb_->OnTabPostMessage(tabId_, args->GetString(0));
    return true;
  }
  return false;
}

}  // namespace kinesis
