#ifndef KINESIS_CEF_BROWSER_H_
#define KINESIS_CEF_BROWSER_H_

#include <atomic>
#include <functional>
#include <memory>
#include <string>

#include "include/cef_client.h"
#include "include/cef_display_handler.h"
#include "include/cef_download_handler.h"
#include "include/cef_life_span_handler.h"
#include "include/cef_load_handler.h"
#include "include/cef_permission_handler.h"
#include "include/cef_request_handler.h"
#include "include/cef_resource_request_handler.h"
#include "kinesis_shared.h"

namespace kinesis {

class HostBridgeCallbacks {
 public:
  virtual ~HostBridgeCallbacks() = default;
  virtual void OnShellRpc(const std::string& json) = 0;
  virtual void OnTabPostMessage(const std::string& tabId, const std::string& json) = 0;
  virtual void OnBrowserCreated(const std::string& tabId,
                                bool isShell,
                                CefRefPtr<CefBrowser> browser) = 0;
  virtual void OnBrowserClosed(const std::string& tabId, bool isShell) = 0;
  virtual void OnTabLoading(const std::string& tabId,
                            bool loading,
                            bool canGoBack,
                            bool canGoForward,
                            const std::string& url) = 0;
  virtual void OnTabTitle(const std::string& tabId, const std::string& title) = 0;
  virtual void OnTabConsole(const std::string& tabId,
                            const std::string& level,
                            const std::string& message,
                            const std::string& source,
                            int line) = 0;
  virtual void OnBlockedRequest(const std::string& tabId,
                                const std::string& workspaceId,
                                const std::string& url,
                                const std::string& resourceType,
                                const std::string& category,
                                const std::string& rule) = 0;
  virtual void OnShellConsoleMarker(const std::string& message) = 0;
  virtual void OnOpenUrlInNewTab(const std::string& workspaceId, const std::string& url) = 0;
  virtual BlockMatchResult MatchShield(const std::string& workspaceId,
                                       const std::string& url,
                                       const std::string& topUrl) = 0;
  virtual bool ShouldBlockThirdPartyCookie(const std::string& workspaceId,
                                           const std::string& url,
                                           const std::string& topUrl) = 0;
  virtual bool IsShieldActiveForUrl(const std::string& workspaceId,
                                    const std::string& topUrl) = 0;
  virtual bool RequestMediaPermission(const std::string& tabId,
                                      bool isShell,
                                      const std::string& origin,
                                      uint32_t requestedPermissions,
                                      CefRefPtr<CefMediaAccessCallback> callback) = 0;
  virtual bool ShowPermissionPrompt(const std::string& tabId,
                                    bool isShell,
                                    const std::string& origin,
                                    uint32_t requestedPermissions,
                                    CefRefPtr<CefPermissionPromptCallback> callback) = 0;
  virtual std::string ResolveDownloadPath(const std::string& suggestedName, bool isPdf) = 0;
  virtual void OnPdfDownloaded(const std::string& tabId, const std::string& filePath) = 0;
  virtual void OnPdfResponseDetected(const std::string& tabId, const std::string& url) = 0;
  virtual void OnDownloadUpdatedEvent(uint32_t downloadId,
                                      const std::string& workspaceId,
                                      const std::string& url,
                                      const std::string& filePath,
                                      const std::string& suggestedName,
                                      int64_t totalBytes,
                                      int64_t receivedBytes,
                                      const std::string& state,
                                      CefRefPtr<CefDownloadItemCallback> callback) = 0;
};

class KinesisCookieAccessFilter : public CefCookieAccessFilter {
 public:
  KinesisCookieAccessFilter(HostBridgeCallbacks* cb,
                            std::shared_ptr<std::atomic<bool>> alive,
                            std::string workspaceId);

  bool CanSendCookie(CefRefPtr<CefBrowser> browser,
                     CefRefPtr<CefFrame> frame,
                     CefRefPtr<CefRequest> request,
                     const CefCookie& cookie) override;
  bool CanSaveCookie(CefRefPtr<CefBrowser> browser,
                     CefRefPtr<CefFrame> frame,
                     CefRefPtr<CefRequest> request,
                     CefRefPtr<CefResponse> response,
                     const CefCookie& cookie) override;

 private:
  HostBridgeCallbacks* cb_;
  std::shared_ptr<std::atomic<bool>> alive_;
  std::string workspaceId_;
  IMPLEMENT_REFCOUNTING(KinesisCookieAccessFilter);
};

class KinesisResourceRequestHandler : public CefResourceRequestHandler {
 public:
  KinesisResourceRequestHandler(HostBridgeCallbacks* cb,
                                std::shared_ptr<std::atomic<bool>> alive,
                                std::string tabId,
                                std::string workspaceId);

  CefRefPtr<CefCookieAccessFilter> GetCookieAccessFilter(
      CefRefPtr<CefBrowser> browser,
      CefRefPtr<CefFrame> frame,
      CefRefPtr<CefRequest> request) override;
  ReturnValue OnBeforeResourceLoad(CefRefPtr<CefBrowser> browser,
                                   CefRefPtr<CefFrame> frame,
                                   CefRefPtr<CefRequest> request,
                                   CefRefPtr<CefCallback> callback) override;
  bool OnResourceResponse(CefRefPtr<CefBrowser> browser,
                          CefRefPtr<CefFrame> frame,
                          CefRefPtr<CefRequest> request,
                          CefRefPtr<CefResponse> response) override;

 private:
  HostBridgeCallbacks* cb_;
  std::shared_ptr<std::atomic<bool>> alive_;
  std::string tabId_;
  std::string workspaceId_;
  IMPLEMENT_REFCOUNTING(KinesisResourceRequestHandler);
};

class KinesisClient : public CefClient,
                      public CefLifeSpanHandler,
                      public CefLoadHandler,
                      public CefDisplayHandler,
                      public CefDownloadHandler,
                      public CefPermissionHandler,
                      public CefRequestHandler {
 public:
  KinesisClient(HostBridgeCallbacks* cb,
                std::shared_ptr<std::atomic<bool>> alive,
                std::string tabId,
                std::string workspaceId,
                bool isShell);

  CefRefPtr<CefLifeSpanHandler> GetLifeSpanHandler() override { return this; }
  CefRefPtr<CefLoadHandler> GetLoadHandler() override { return this; }
  CefRefPtr<CefDisplayHandler> GetDisplayHandler() override { return this; }
  CefRefPtr<CefDownloadHandler> GetDownloadHandler() override { return this; }
  CefRefPtr<CefPermissionHandler> GetPermissionHandler() override { return this; }
  CefRefPtr<CefRequestHandler> GetRequestHandler() override { return this; }

  // CefLifeSpanHandler
  void OnAfterCreated(CefRefPtr<CefBrowser> browser) override;
  bool DoClose(CefRefPtr<CefBrowser> browser) override;
  void OnBeforeClose(CefRefPtr<CefBrowser> browser) override;
  bool OnBeforePopup(CefRefPtr<CefBrowser> browser,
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
                     bool* no_javascript_access) override;

  // CefLoadHandler
  void OnLoadingStateChange(CefRefPtr<CefBrowser> browser,
                            bool isLoading,
                            bool canGoBack,
                            bool canGoForward) override;

  // CefDisplayHandler
  void OnTitleChange(CefRefPtr<CefBrowser> browser, const CefString& title) override;
  bool OnConsoleMessage(CefRefPtr<CefBrowser> browser,
                        cef_log_severity_t level,
                        const CefString& message,
                        const CefString& source,
                        int line) override;

  // CefDownloadHandler
  bool OnBeforeDownload(CefRefPtr<CefBrowser> browser,
                        CefRefPtr<CefDownloadItem> download_item,
                        const CefString& suggested_name,
                        CefRefPtr<CefBeforeDownloadCallback> callback) override;
  void OnDownloadUpdated(CefRefPtr<CefBrowser> browser,
                         CefRefPtr<CefDownloadItem> download_item,
                         CefRefPtr<CefDownloadItemCallback> callback) override;

  // CefPermissionHandler
  bool OnRequestMediaAccessPermission(
      CefRefPtr<CefBrowser> browser,
      CefRefPtr<CefFrame> frame,
      const CefString& requesting_origin,
      uint32_t requested_permissions,
      CefRefPtr<CefMediaAccessCallback> callback) override;
  bool OnShowPermissionPrompt(
      CefRefPtr<CefBrowser> browser,
      uint64_t prompt_id,
      const CefString& requesting_origin,
      uint32_t requested_permissions,
      CefRefPtr<CefPermissionPromptCallback> callback) override;

  // CefRequestHandler
  bool OnBeforeBrowse(CefRefPtr<CefBrowser> browser,
                      CefRefPtr<CefFrame> frame,
                      CefRefPtr<CefRequest> request,
                      bool user_gesture,
                      bool is_redirect) override;
  bool OnOpenURLFromTab(CefRefPtr<CefBrowser> browser,
                        CefRefPtr<CefFrame> frame,
                        const CefString& target_url,
                        CefRequestHandler::WindowOpenDisposition target_disposition,
                        bool user_gesture) override;
  CefRefPtr<CefResourceRequestHandler> GetResourceRequestHandler(
      CefRefPtr<CefBrowser> browser,
      CefRefPtr<CefFrame> frame,
      CefRefPtr<CefRequest> request,
      bool is_navigation,
      bool is_download,
      const CefString& request_initiator,
      bool& disable_default_handling) override;

  // Renderer -> Browser IPC
  bool OnProcessMessageReceived(CefRefPtr<CefBrowser> browser,
                                CefRefPtr<CefFrame> frame,
                                CefProcessId source_process,
                                CefRefPtr<CefProcessMessage> message) override;

  const std::string& tabId() const { return tabId_; }
  const std::string& workspaceId() const { return workspaceId_; }
  bool isShell() const { return isShell_; }

 private:
  HostBridgeCallbacks* cb_;
  std::shared_ptr<std::atomic<bool>> alive_;
  std::string tabId_;
  std::string workspaceId_;
  bool isShell_;
  IMPLEMENT_REFCOUNTING(KinesisClient);
};

}  // namespace kinesis

#endif  // KINESIS_CEF_BROWSER_H_
