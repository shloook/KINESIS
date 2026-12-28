#ifndef KINESIS_CEF_SHARED_H_
#define KINESIS_CEF_SHARED_H_

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "include/cef_values.h"

namespace kinesis {

struct DomainRule {
  std::string host;
  std::string category;
};

struct PathRule {
  std::string needle;
  std::string category;
};

struct ShieldMatcher {
  bool enabled = false;
  bool blockEasylist = true;
  bool thirdPartyCookieBlocking = true;
  std::vector<std::string> allowlist;
  std::unordered_map<std::string, std::string> domainMap;
  std::shared_ptr<const std::unordered_set<std::string>> sharedEasylist;
  std::vector<PathRule> paths;
  std::vector<std::string> allowSubstrings;
  std::vector<std::string> blockSubstrings;
};

struct BlockMatchResult {
  bool blocked = false;
  std::string category;
  std::string rule;
};

inline std::string ToLowerASCII(std::string s) {
  for (char& c : s) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + ('a' - 'A'));
  }
  return s;
}

inline std::string ExtractHostLower(const std::string& url) {
  size_t schemeEnd = url.find("://");
  size_t start = (schemeEnd == std::string::npos) ? 0 : schemeEnd + 3;
  size_t end = url.find_first_of("/:?#", start);
  std::string authority = (end == std::string::npos) ? url.substr(start) : url.substr(start, end - start);
  size_t at = authority.rfind('@');
  if (at != std::string::npos) authority = authority.substr(at + 1);
  if (!authority.empty() && authority.front() == '[') {
    size_t close = authority.find(']');
    if (close != std::string::npos) return ToLowerASCII(authority.substr(0, close + 1));
  }
  size_t colon = authority.find(':');
  if (colon != std::string::npos) authority = authority.substr(0, colon);
  return ToLowerASCII(authority);
}

inline bool HostMatchesSuffix(const std::string& host, const std::string& suffix) {
  if (host == suffix) return true;
  if (host.size() > suffix.size() + 1 &&
      host.compare(host.size() - suffix.size(), suffix.size(), suffix) == 0 &&
      host[host.size() - suffix.size() - 1] == '.') {
    return true;
  }
  return false;
}

inline std::string RegistrableDomain(const std::string& host) {
  if (host.empty()) return "";
  std::vector<std::string> parts;
  size_t start = 0;
  while (start < host.size()) {
    size_t dot = host.find('.', start);
    if (dot == std::string::npos) {
      parts.push_back(host.substr(start));
      break;
    }
    parts.push_back(host.substr(start, dot - start));
    start = dot + 1;
  }
  if (parts.size() <= 2) return host;
  const std::string& tld = parts.back();
  const std::string& sld = parts[parts.size() - 2];
  if (tld.size() == 2 && (sld == "co" || sld == "org" || sld == "net" || sld == "gov" || sld == "ac" || sld == "edu") &&
      parts.size() >= 3) {
    return parts[parts.size() - 3] + "." + sld + "." + tld;
  }
  return sld + "." + tld;
}

inline bool IsThirdPartyRequest(const std::string& reqUrl, const std::string& topUrl) {
  std::string reqHost = ExtractHostLower(reqUrl);
  std::string topHost = ExtractHostLower(topUrl);
  if (reqHost.empty() || topHost.empty()) return false;
  if (reqHost == "127.0.0.1" || reqHost == "localhost" || topHost == "127.0.0.1" || topHost == "localhost") {
    return false;
  }
  return RegistrableDomain(reqHost) != RegistrableDomain(topHost);
}

inline bool IsHostAllowlisted(const ShieldMatcher& m, const std::string& url) {
  std::string host = ExtractHostLower(url);
  if (host.empty()) return false;
  for (const auto& allowed : m.allowlist) {
    if (HostMatchesSuffix(host, allowed)) return true;
  }
  return false;
}

inline BlockMatchResult MatchBlockedUrl(const ShieldMatcher& m,
                                        const std::string& url,
                                        const std::string& topUrl) {
  if (!m.enabled) return {};
  std::string lowerUrl = ToLowerASCII(url);
  if (lowerUrl.rfind("http://", 0) != 0 && lowerUrl.rfind("https://", 0) != 0) {
    return {};
  }
  std::string topHost = ExtractHostLower(topUrl);
  for (const auto& allowed : m.allowlist) {
    if (!topHost.empty() && HostMatchesSuffix(topHost, allowed)) return {};
  }
  std::string reqHost = ExtractHostLower(lowerUrl);
  for (const auto& allowed : m.allowlist) {
    if (!reqHost.empty() && HostMatchesSuffix(reqHost, allowed)) return {};
  }
  for (const auto& allowSub : m.allowSubstrings) {
    if (!allowSub.empty() && lowerUrl.find(allowSub) != std::string::npos) return {};
  }
  // O(labels) hash lookup against compact built-in map + shared immutable EasyList set
  if (!reqHost.empty()) {
    size_t pos = 0;
    while (true) {
      std::string cand = reqHost.substr(pos);
      auto found = m.domainMap.find(cand);
      if (found != m.domainMap.end()) {
        return {true, found->second, "||" + cand + "^"};
      }
      if (m.blockEasylist && m.sharedEasylist && m.sharedEasylist->find(cand) != m.sharedEasylist->end()) {
        return {true, "ad", "||" + cand + "^"};
      }
      size_t dot = reqHost.find('.', pos);
      if (dot == std::string::npos) break;
      pos = dot + 1;
    }
  }
  for (const auto& p : m.paths) {
    if (lowerUrl.find(p.needle) != std::string::npos) {
      return {true, p.category, p.needle};
    }
  }
  for (const auto& sub : m.blockSubstrings) {
    if (!sub.empty() && lowerUrl.find(sub) != std::string::npos) {
      return {true, "custom", sub};
    }
  }
  return {};
}

inline std::shared_ptr<const std::unordered_set<std::string>> ParseEasylistSet(
    CefRefPtr<CefListValue> list) {
  auto set = std::make_shared<std::unordered_set<std::string>>();
  if (!list) return set;
  set->reserve(list->GetSize());
  for (size_t i = 0; i < list->GetSize(); ++i) {
    std::string h = ToLowerASCII(list->GetString(i));
    if (!h.empty()) set->emplace(std::move(h));
  }
  return set;
}

inline ShieldMatcher ParseShieldMatcher(CefRefPtr<CefDictionaryValue> dict) {
  ShieldMatcher m;
  if (!dict) return m;
  m.enabled = dict->GetBool("enabled");
  if (auto list = dict->GetList("allowlist")) {
    for (size_t i = 0; i < list->GetSize(); ++i) m.allowlist.push_back(ToLowerASCII(list->GetString(i)));
  }
  if (auto list = dict->GetList("domains")) {
    m.domainMap.reserve(list->GetSize());
    for (size_t i = 0; i < list->GetSize(); ++i) {
      if (auto item = list->GetDictionary(i)) {
        m.domainMap[ToLowerASCII(item->GetString("host"))] = item->GetString("category");
      }
    }
  }
  if (auto list = dict->GetList("paths")) {
    for (size_t i = 0; i < list->GetSize(); ++i) {
      if (auto item = list->GetDictionary(i)) {
        m.paths.push_back({ToLowerASCII(item->GetString("needle")), item->GetString("category")});
      }
    }
  }
  if (auto list = dict->GetList("allowSubstrings")) {
    for (size_t i = 0; i < list->GetSize(); ++i) m.allowSubstrings.push_back(ToLowerASCII(list->GetString(i)));
  }
  if (auto list = dict->GetList("blockSubstrings")) {
    for (size_t i = 0; i < list->GetSize(); ++i) m.blockSubstrings.push_back(ToLowerASCII(list->GetString(i)));
  }
  return m;
}

// Pure C++ JSON string encoder with zero CEF dependency (safe before CefInitialize).
inline std::string JsonEncodeString(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 2);
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
  return out;
}

// Lightweight pre-CefInitialize check for settings.hardwareAcceleration == false.
inline bool IsHardwareAccelerationDisabled(const std::string& userDataDir) {
  if (userDataDir.empty()) return false;
  std::ifstream ifs(userDataDir + "/storage/kinesis-state.json");
  if (!ifs) return false;
  std::ostringstream ss;
  ss << ifs.rdbuf();
  const std::string json = ss.str();
  size_t pos = json.find("\"hardwareAcceleration\"");
  if (pos == std::string::npos) return false;
  size_t colon = json.find(':', pos);
  if (colon == std::string::npos) return false;
  size_t start = json.find_first_not_of(" \t\r\n", colon + 1);
  if (start == std::string::npos) return false;
  return json.compare(start, 5, "false") == 0;
}

// Parses optional space-separated GPU/ANGLE override switches from KINESIS_GPU_FLAGS.
inline std::vector<std::pair<std::string, std::string>> ParseGpuSwitchesFromEnv() {
  std::vector<std::pair<std::string, std::string>> out;
  const char* raw = std::getenv("KINESIS_GPU_FLAGS");
  if (!raw || !raw[0]) return out;
  std::istringstream iss(raw);
  std::string token;
  while (iss >> token) {
    while (!token.empty() && token.front() == '-') token.erase(token.begin());
    if (token.empty()) continue;
    size_t eq = token.find('=');
    if (eq == std::string::npos) {
      out.emplace_back(token, "");
    } else {
      out.emplace_back(token.substr(0, eq), token.substr(eq + 1));
    }
  }
  return out;
}

// Shared WhatsApp desktop full-width geometry (identical across macOS, Windows, and Linux).
inline constexpr int kWhatsAppHeaderHeight = 34;

struct WhatsAppLayout {
  int x;
  int y;
  int width;
  int height;
  int headerHeight;
};

inline WhatsAppLayout ComputeWhatsAppLayout(int availLeft,
                                            int availTop,
                                            int availWidth,
                                            int availHeight) {
  const int safeW = (availWidth > 0) ? availWidth : 1;
  const int safeH = (availHeight > 0) ? availHeight : 1;
  const int headerH = (safeH > kWhatsAppHeaderHeight) ? kWhatsAppHeaderHeight : (safeH - 1);
  const int bodyH = (safeH - headerH > 0) ? (safeH - headerH) : 1;
  return {availLeft, availTop + headerH, safeW, bodyH, headerH};
}

}  // namespace kinesis

#endif  // KINESIS_CEF_SHARED_H_
