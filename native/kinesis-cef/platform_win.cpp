#include "kinesis_platform.h"

#if defined(_WIN32)

#include "include/cef_version.h"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <bcrypt.h>
#include <shlobj.h>
#include <shellapi.h>
#include <wincrypt.h>
#include <winspool.h>

#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <vector>

namespace fs = std::filesystem;

namespace kinesis {
namespace platform {

namespace {

std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return L"";
  int len = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return L"";
  std::wstring out(static_cast<size_t>(len), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), len);
  return out;
}

std::string WideToUtf8(const std::wstring& w) {
  if (w.empty()) return "";
  int len = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return "";
  std::string out(static_cast<size_t>(len), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), out.data(), len, nullptr, nullptr);
  return out;
}

std::string Base64Encode(const uint8_t* data, size_t len) {
  static constexpr char kTable[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((len + 2) / 3) * 4);
  for (size_t i = 0; i < len; i += 3) {
    uint32_t v = static_cast<uint32_t>(data[i]) << 16;
    if (i + 1 < len) v |= static_cast<uint32_t>(data[i + 1]) << 8;
    if (i + 2 < len) v |= static_cast<uint32_t>(data[i + 2]);
    out.push_back(kTable[(v >> 18) & 0x3F]);
    out.push_back(kTable[(v >> 12) & 0x3F]);
    out.push_back(i + 1 < len ? kTable[(v >> 6) & 0x3F] : '=');
    out.push_back(i + 2 < len ? kTable[v & 0x3F] : '=');
  }
  return out;
}

std::string GetKnownFolderUtf8(REFKNOWNFOLDERID id) {
  PWSTR raw = nullptr;
  if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &raw)) && raw) {
    std::string out = WideToUtf8(raw);
    CoTaskMemFree(raw);
    return out;
  }
  return "";
}

}  // namespace

std::string GetDefaultUserDataDir() {
  wchar_t envBuf[1024];
  DWORD envLen = GetEnvironmentVariableW(L"KINESIS_USER_DATA_DIR", envBuf, 1024);
  if (envLen > 0 && envLen < 1024) return WideToUtf8(std::wstring(envBuf, envLen));
  std::string localApp = GetKnownFolderUtf8(FOLDERID_LocalAppData);
  if (!localApp.empty()) return localApp + "\\Kinesis";
  return ".\\kinesis-data";
}

std::string GetDefaultDownloadsDir() {
  std::string dl = GetKnownFolderUtf8(FOLDERID_Downloads);
  if (!dl.empty()) return dl;
  return GetDefaultUserDataDir() + "\\Downloads";
}

bool EnsureDirectoryExists(const std::string& dirPath) {
  if (dirPath.empty()) return false;
  std::error_code ec;
  fs::create_directories(fs::path(Utf8ToWide(dirPath)), ec);
  return fs::exists(fs::path(Utf8ToWide(dirPath)), ec);
}

std::string FindNodeExecutable(const std::string& resourcesDir) {
  std::error_code ec;
  fs::path bundled = fs::path(Utf8ToWide(resourcesDir)) / L"bin" / L"node.exe";
  if (fs::exists(bundled, ec)) return WideToUtf8(bundled.wstring());

  const wchar_t* cands[] = {
      L"C:\\Program Files\\nodejs\\node.exe",
      L"C:\\Program Files (x86)\\nodejs\\node.exe",
  };
  for (const wchar_t* c : cands) {
    if (fs::exists(fs::path(c), ec)) return WideToUtf8(c);
  }
  return "node.exe";
}

std::string LoadOrCreateOsVaultKeyBase64(const std::string& userDataDir, bool skipVault) {
  if (skipVault) return "";
  EnsureDirectoryExists(userDataDir);
  std::wstring keyPath = Utf8ToWide(userDataDir + "\\vault.key.dpapi");

  if (fs::exists(fs::path(keyPath))) {
    std::ifstream ifs(keyPath, std::ios::binary);
    if (ifs) {
      std::vector<uint8_t> enc((std::istreambuf_iterator<char>(ifs)),
                               std::istreambuf_iterator<char>());
      if (!enc.empty()) {
        DATA_BLOB inBlob{static_cast<DWORD>(enc.size()), enc.data()};
        DATA_BLOB outBlob{};
        if (CryptUnprotectData(&inBlob, nullptr, nullptr, nullptr, nullptr, 0, &outBlob)) {
          std::string b64;
          if (outBlob.cbData == 32) {
            b64 = Base64Encode(outBlob.pbData, outBlob.cbData);
          }
          SecureZeroMemory(outBlob.pbData, outBlob.cbData);
          LocalFree(outBlob.pbData);
          if (!b64.empty()) return b64;
        }
      }
    }
  }

  uint8_t keyBytes[32];
  if (BCryptGenRandom(nullptr, keyBytes, sizeof(keyBytes), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
    return "";
  }
  DATA_BLOB inBlob{sizeof(keyBytes), keyBytes};
  DATA_BLOB outBlob{};
  if (!CryptProtectData(&inBlob, L"Kinesis Local Vault", nullptr, nullptr, nullptr, 0, &outBlob)) {
    SecureZeroMemory(keyBytes, sizeof(keyBytes));
    return "";
  }
  std::ofstream ofs(keyPath, std::ios::binary | std::ios::trunc);
  if (ofs) {
    ofs.write(reinterpret_cast<const char*>(outBlob.pbData), outBlob.cbData);
  }
  LocalFree(outBlob.pbData);
  std::string b64 = Base64Encode(keyBytes, sizeof(keyBytes));
  SecureZeroMemory(keyBytes, sizeof(keyBytes));
  return b64;
}

bool OpenFileExternal(const std::string& filePath) {
  if (filePath.empty()) return false;
  std::wstring wPath = Utf8ToWide(filePath);
  HINSTANCE res = ShellExecuteW(nullptr, L"open", wPath.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
  return reinterpret_cast<intptr_t>(res) > 32;
}

bool RevealFileExternal(const std::string& filePath) {
  if (filePath.empty()) return false;
  std::wstring args = L"/select,\"" + Utf8ToWide(filePath) + L"\"";
  HINSTANCE res = ShellExecuteW(nullptr, L"open", L"explorer.exe", args.c_str(), nullptr, SW_SHOWNORMAL);
  return reinterpret_cast<intptr_t>(res) > 32;
}

std::vector<std::string> GetSystemPrinters() {
  std::vector<std::string> out;
  DWORD needed = 0, returned = 0;
  EnumPrintersW(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS, nullptr, 4, nullptr, 0, &needed, &returned);
  if (needed == 0) return out;
  std::vector<uint8_t> buf(needed);
  if (EnumPrintersW(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS, nullptr, 4, buf.data(), needed, &needed, &returned)) {
    auto* info = reinterpret_cast<PRINTER_INFO_4W*>(buf.data());
    for (DWORD i = 0; i < returned; ++i) {
      if (info[i].pPrinterName) out.push_back(WideToUtf8(info[i].pPrinterName));
    }
  }
  return out;
}

std::string GetDefaultUserAgent() {
  return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
         std::to_string(CHROME_VERSION_MAJOR) + ".0.0.0 Safari/537.36";
}

std::string GetExecutableDir() {
  wchar_t exePath[MAX_PATH];
  DWORD len = GetModuleFileNameW(nullptr, exePath, MAX_PATH);
  if (len == 0) return WideToUtf8(fs::current_path().wstring());
  fs::path parent = fs::path(std::wstring(exePath, len)).parent_path();
  std::error_code ec;
  fs::path canonical = fs::weakly_canonical(parent, ec);
  return WideToUtf8((ec ? parent : canonical).wstring());
}

std::string GetResourcesDir() {
  fs::path dir(Utf8ToWide(GetExecutableDir()));
  fs::path res = dir / L"resources";
  std::error_code ec;
  if (fs::exists(res, ec)) return WideToUtf8(res.wstring());
  return WideToUtf8(dir.wstring());
}

std::string GetTempDir() {
  wchar_t buf[MAX_PATH];
  DWORD len = GetTempPathW(MAX_PATH, buf);
  if (len == 0) return ".";
  std::string out = WideToUtf8(std::wstring(buf, len));
  while (out.size() > 1 && (out.back() == '\\' || out.back() == '/')) out.pop_back();
  return out;
}

const char* GetPlatformName() {
  return "win32";
}

}  // namespace platform
}  // namespace kinesis

#endif  // _WIN32
