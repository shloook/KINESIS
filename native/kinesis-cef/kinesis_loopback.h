#ifndef KINESIS_LOOPBACK_H_
#define KINESIS_LOOPBACK_H_

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "kinesis_shared.h"

#if defined(_WIN32)
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <winsock2.h>
  #include <ws2tcpip.h>
  using KinesisSocket = SOCKET;
  static constexpr KinesisSocket kInvalidSocket = INVALID_SOCKET;
  inline void CloseSocket(KinesisSocket s) { closesocket(s); }
  inline void ShutdownSocket(KinesisSocket s) { shutdown(s, SD_BOTH); }
#else
  #include <arpa/inet.h>
  #include <netinet/in.h>
  #include <sys/socket.h>
  #include <unistd.h>
  using KinesisSocket = int;
  static constexpr KinesisSocket kInvalidSocket = -1;
  inline void CloseSocket(KinesisSocket s) { close(s); }
  inline void ShutdownSocket(KinesisSocket s) { shutdown(s, SHUT_RDWR); }
#endif

namespace kinesis {

class LoopbackStaticServer {
 public:
  LoopbackStaticServer(std::string distDir, std::string mediaDir, bool smokeMode)
      : distDir_(std::move(distDir)), mediaDir_(std::move(mediaDir)), smokeMode_(smokeMode) {}

  ~LoopbackStaticServer() { Stop(); }

  uint16_t Start() {
#if defined(_WIN32)
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return 0;
#endif
    listenFD_ = socket(AF_INET, SOCK_STREAM, 0);
    if (listenFD_ == kInvalidSocket) return 0;

    int yes = 1;
    setsockopt(listenFD_, SOL_SOCKET, SO_REUSEADDR,
               reinterpret_cast<const char*>(&yes), sizeof(yes));

    sockaddr_in addr{};
#if defined(__APPLE__)
    addr.sin_len = sizeof(addr);
#endif
    addr.sin_family = AF_INET;
    addr.sin_port = 0;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

    if (bind(listenFD_, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
      CloseSocket(listenFD_);
      listenFD_ = kInvalidSocket;
      return 0;
    }

    sockaddr_in bound{};
    socklen_t len = sizeof(bound);
    getsockname(listenFD_, reinterpret_cast<sockaddr*>(&bound), &len);
    port_ = ntohs(bound.sin_port);

    if (listen(listenFD_, 64) != 0) {
      CloseSocket(listenFD_);
      listenFD_ = kInvalidSocket;
      return 0;
    }

    running_ = true;
    acceptThread_ = std::thread([this]() { AcceptLoop(); });
    return port_;
  }

  void Stop() {
    if (running_.exchange(false)) {
      if (listenFD_ != kInvalidSocket) {
        ShutdownSocket(listenFD_);
        CloseSocket(listenFD_);
        listenFD_ = kInvalidSocket;
      }
      if (acceptThread_.joinable()) acceptThread_.join();
      // Wait for all active request worker threads so Stop() cannot cause UAF.
      std::unique_lock<std::mutex> lock(workersMu_);
      workersCv_.wait(lock, [this]() { return activeWorkers_.load() == 0; });
    }
  }

  uint16_t port() const { return port_; }

 private:
  static std::string MimeForExt(const std::string& path) {
    auto dot = path.rfind('.');
    if (dot == std::string::npos) return "application/octet-stream";
    std::string ext = ToLowerASCII(path.substr(dot + 1));
    if (ext == "html") return "text/html; charset=utf-8";
    if (ext == "js" || ext == "mjs" || ext == "cjs") return "application/javascript; charset=utf-8";
    if (ext == "css") return "text/css; charset=utf-8";
    if (ext == "svg") return "image/svg+xml";
    if (ext == "png") return "image/png";
    if (ext == "jpg" || ext == "jpeg") return "image/jpeg";
    if (ext == "webp") return "image/webp";
    if (ext == "woff2") return "font/woff2";
    if (ext == "json") return "application/json; charset=utf-8";
    return "application/octet-stream";
  }

  static std::string UrlDecode(const std::string& in) {
    std::string out;
    out.reserve(in.size());
    for (size_t i = 0; i < in.size(); ++i) {
      if (in[i] == '%' && i + 2 < in.size()) {
        int val = 0;
        std::istringstream iss(in.substr(i + 1, 2));
        if (iss >> std::hex >> val) {
          out.push_back(static_cast<char>(val));
          i += 2;
          continue;
        }
      }
      out.push_back(in[i]);
    }
    return out;
  }

  static void SendResp(KinesisSocket fd,
                       const char* status,
                       const std::string& mime,
                       const std::string& body) {
    std::ostringstream hdr;
    hdr << "HTTP/1.1 " << status << "\r\n"
        << "Content-Type: " << mime << "\r\n"
        << "Content-Length: " << body.size() << "\r\n"
        << "X-Content-Type-Options: nosniff\r\n"
        << "Cache-Control: no-store\r\n"
        << "Connection: close\r\n\r\n";
    std::string h = hdr.str();
#if defined(MSG_NOSIGNAL)
    constexpr int kSendFlags = MSG_NOSIGNAL;
#else
    constexpr int kSendFlags = 0;
#endif
    send(fd, h.data(), static_cast<int>(h.size()), kSendFlags);
    size_t sent = 0;
    while (sent < body.size()) {
      auto chunk = static_cast<int>(std::min<size_t>(65536, body.size() - sent));
      auto n = send(fd, body.data() + sent, chunk, kSendFlags);
      if (n <= 0) break;
      sent += static_cast<size_t>(n);
    }
  }

  void AcceptLoop() {
    while (running_) {
      sockaddr clientAddr{};
      socklen_t clientLen = sizeof(clientAddr);
      KinesisSocket client = accept(listenFD_, &clientAddr, &clientLen);
      if (client == kInvalidSocket) continue;
      if (!running_) {
        CloseSocket(client);
        break;
      }
      activeWorkers_.fetch_add(1);
      std::thread([this, client]() {
        HandleClient(client);
        if (activeWorkers_.fetch_sub(1) == 1) {
          std::lock_guard<std::mutex> lock(workersMu_);
          workersCv_.notify_all();
        }
      }).detach();
    }
  }

  void HandleClient(KinesisSocket fd) {
#if defined(_WIN32)
    DWORD recvTimeoutMs = 5000;
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO,
               reinterpret_cast<const char*>(&recvTimeoutMs), sizeof(recvTimeoutMs));
#else
    timeval tv{};
    tv.tv_sec = 5;
    tv.tv_usec = 0;
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
  #if defined(SO_NOSIGPIPE)
    int noSigPipe = 1;
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe));
  #endif
#endif
    char buf[8192];
    auto n = recv(fd, buf, sizeof(buf) - 1, 0);
    if (n <= 0) {
      CloseSocket(fd);
      return;
    }
    buf[n] = '\0';
    std::string req(buf, static_cast<size_t>(n));
    size_t sp1 = req.find(' ');
    size_t sp2 = (sp1 == std::string::npos) ? std::string::npos : req.find(' ', sp1 + 1);
    if (sp1 == std::string::npos || sp2 == std::string::npos) {
      CloseSocket(fd);
      return;
    }
    std::string method = req.substr(0, sp1);
    if (method != "GET" && method != "HEAD") {
      SendResp(fd, "405 Method Not Allowed", "text/plain", "Method Not Allowed");
      CloseSocket(fd);
      return;
    }

    // Reject non-loopback Host headers to mitigate DNS-rebinding against the local shell server.
    std::string hostHeader;
    size_t hdrPos = req.find("\r\n");
    while (hdrPos != std::string::npos) {
      size_t lineStart = hdrPos + 2;
      size_t lineEnd = req.find("\r\n", lineStart);
      if (lineEnd == std::string::npos || lineEnd == lineStart) break;
      std::string line = req.substr(lineStart, lineEnd - lineStart);
      if (line.size() >= 5 && ToLowerASCII(line.substr(0, 5)) == "host:") {
        size_t valStart = line.find_first_not_of(" \t", 5);
        if (valStart != std::string::npos) hostHeader = ToLowerASCII(line.substr(valStart));
        break;
      }
      hdrPos = lineEnd;
    }
    if (!hostHeader.empty()) {
      const bool okIp = hostHeader == "127.0.0.1" || hostHeader.rfind("127.0.0.1:", 0) == 0;
      const bool okName = hostHeader == "localhost" || hostHeader.rfind("localhost:", 0) == 0;
      if (!okIp && !okName) {
        SendResp(fd, "403 Forbidden", "text/plain", "Forbidden");
        CloseSocket(fd);
        return;
      }
    }

    std::string rawPath = req.substr(sp1 + 1, sp2 - sp1 - 1);
    size_t qpos = rawPath.find('?');
    if (qpos != std::string::npos) rawPath = rawPath.substr(0, qpos);
    rawPath = UrlDecode(rawPath);
    if (rawPath.empty() || rawPath[0] != '/' ||
        rawPath.find('\0') != std::string::npos ||
        rawPath.find('\\') != std::string::npos) {
      SendResp(fd, "403 Forbidden", "text/plain", "Forbidden");
      CloseSocket(fd);
      return;
    }

    if (smokeMode_ && rawPath == "/__kinesis_smoke.pdf") {
      std::string pdf = "%PDF-1.4\n";
      std::vector<size_t> off(6, 0);
      off[1] = pdf.size(); pdf += "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n";
      off[2] = pdf.size(); pdf += "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n";
      off[3] = pdf.size(); pdf += "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>endobj\n";
      off[4] = pdf.size(); pdf += "4 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n";
      const std::string stream = "BT /F1 18 Tf 24 120 Td (Kinesis PDF OK) Tj ET\n";
      off[5] = pdf.size();
      pdf += "5 0 obj<< /Length " + std::to_string(stream.size()) + " >>stream\n" + stream + "endstream\nendobj\n";
      const size_t xrefPos = pdf.size();
      pdf += "xref\n0 6\n0000000000 65535 f \n";
      for (int i = 1; i <= 5; ++i) {
        char line[32];
        snprintf(line, sizeof(line), "%010zu 00000 n \n", off[i]);
        pdf += line;
      }
      pdf += "trailer<< /Size 6 /Root 1 0 R >>\nstartxref\n" + std::to_string(xrefPos) + "\n%%EOF\n";
      SendResp(fd, "200 OK", "application/pdf", pdf);
      CloseSocket(fd);
      return;
    }
    if (smokeMode_ && rawPath == "/__kinesis_smoke_page") {
      const std::string html =
          "<!doctype html><html><head><title>Kinesis Chromium Smoke</title></head>"
          "<body style=\"background:#12141a;color:#f1f5f9;\">"
          "<div id=\"card\">ready</div>"
          "<button id=\"cta\" type=\"button\" "
          "onclick=\"document.getElementById('card').classList.add('active');"
          "document.getElementById('card').textContent='activated';\">Go</button>"
          "<script src=\"https://trackersimulator.org/probe.js\"></script>"
          "<script>"
          "fetch('https://eviltracker.net/pixel.gif').catch(() => {});"
          "console.log('kinesis-cef-smoke-console');"
          "try { const c = document.createElement('canvas'); c.width = 32; c.height = 32;"
          "const ctx = c.getContext('2d'); ctx.fillRect(0, 0, 16, 16); c.toDataURL(); } catch (e) {}"
          "setTimeout(() => { const b = document.getElementById('cta'); if (b) b.click(); }, 180);"
          "</script></body></html>";
      SendResp(fd, "200 OK", "text/html; charset=utf-8", html);
      CloseSocket(fd);
      return;
    }

    std::string filePath;
    std::string baseDir;
    if (rawPath.rfind("/__kinesis_media/", 0) == 0) {
      std::string name = rawPath.substr(std::strlen("/__kinesis_media/"));
      if (name.empty() || name.find('/') != std::string::npos ||
          name.find('\\') != std::string::npos || name.find("..") != std::string::npos) {
        SendResp(fd, "403 Forbidden", "text/plain", "Forbidden");
        CloseSocket(fd);
        return;
      }
      baseDir = mediaDir_;
      filePath = mediaDir_ + "/" + name;
    } else {
      std::string clean = (rawPath == "/") ? "index.html" : rawPath.substr(1);
      if (clean.find("..") != std::string::npos || clean.find('\\') != std::string::npos) {
        SendResp(fd, "403 Forbidden", "text/plain", "Forbidden");
        CloseSocket(fd);
        return;
      }
      baseDir = distDir_;
      filePath = distDir_ + "/" + clean;
    }

    // Enforce canonical directory containment (blocks symlinks, encoded traversal, and prefix collisions).
    std::error_code ec;
    const auto canonBase = std::filesystem::weakly_canonical(std::filesystem::path(baseDir), ec);
    if (ec) {
      SendResp(fd, "404 Not Found", "text/plain", "Not Found");
      CloseSocket(fd);
      return;
    }
    const auto canonTarget = std::filesystem::weakly_canonical(std::filesystem::path(filePath), ec);
    if (ec || std::filesystem::is_directory(canonTarget, ec)) {
      SendResp(fd, "404 Not Found", "text/plain", "Not Found");
      CloseSocket(fd);
      return;
    }
    const auto rel = canonTarget.lexically_relative(canonBase);
    if (rel.empty() || rel.is_absolute()) {
      SendResp(fd, "403 Forbidden", "text/plain", "Forbidden");
      CloseSocket(fd);
      return;
    }
    for (const auto& part : rel) {
      if (part == "..") {
        SendResp(fd, "403 Forbidden", "text/plain", "Forbidden");
        CloseSocket(fd);
        return;
      }
    }

    std::ifstream ifs(canonTarget, std::ios::binary);
    if (!ifs) {
      SendResp(fd, "404 Not Found", "text/plain", "Not Found");
      CloseSocket(fd);
      return;
    }
    std::ostringstream ss;
    if (method == "GET") ss << ifs.rdbuf();
    SendResp(fd, "200 OK", MimeForExt(canonTarget.string()), ss.str());
    CloseSocket(fd);
  }

  std::string distDir_;
  std::string mediaDir_;
  bool smokeMode_;
  KinesisSocket listenFD_ = kInvalidSocket;
  uint16_t port_ = 0;
  std::atomic<bool> running_{false};
  std::atomic<size_t> activeWorkers_{0};
  std::mutex workersMu_;
  std::condition_variable workersCv_;
  std::thread acceptThread_;
};

}  // namespace kinesis

#endif  // KINESIS_LOOPBACK_H_
