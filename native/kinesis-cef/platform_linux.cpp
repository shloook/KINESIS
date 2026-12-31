#include "kinesis_platform.h"

#if defined(__linux__)

#include "include/cef_version.h"

#include <fcntl.h>
#include <limits.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <vector>

#ifdef KINESIS_HAVE_LIBSECRET
#include <libsecret/secret.h>
#endif

namespace fs = std::filesystem;

namespace kinesis {
namespace platform {

namespace {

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

bool GenerateRandomBytes(uint8_t* out, size_t len) {
  int fd = open("/dev/urandom", O_RDONLY);
  if (fd < 0) return false;
  size_t off = 0;
  while (off < len) {
    ssize_t n = read(fd, out + off, len - off);
    if (n <= 0) break;
    off += static_cast<size_t>(n);
  }
  close(fd);
  return off == len;
}

bool SpawnDetached(const std::vector<std::string>& args) {
  if (args.empty()) return false;
  pid_t pid = fork();
  if (pid < 0) return false;
  if (pid == 0) {
    setsid();
    std::vector<char*> argv;
    argv.reserve(args.size() + 1);
    for (const auto& s : args) argv.push_back(const_cast<char*>(s.c_str()));
    argv.push_back(nullptr);
    execvp(argv[0], argv.data());
    _exit(127);
  }
  return true;
}

#ifdef KINESIS_HAVE_LIBSECRET
const SecretSchema* GetVaultSchema() {
  static const SecretSchema schema = []() {
    SecretSchema s{};
    s.name = "dev.kinesis.browser.vault";
    s.flags = SECRET_SCHEMA_NONE;
    s.attributes[0].name = "account";
    s.attributes[0].type = SECRET_SCHEMA_ATTRIBUTE_STRING;
    return s;
  }();
  return &schema;
}
#endif

}  // namespace

std::string GetDefaultUserDataDir() {
  const char* envData = std::getenv("KINESIS_USER_DATA_DIR");
  if (envData && envData[0]) return envData;
  const char* xdg = std::getenv("XDG_CONFIG_HOME");
  if (xdg && xdg[0]) return std::string(xdg) + "/kinesis";
  const char* home = std::getenv("HOME");
  if (home && home[0]) return std::string(home) + "/.config/kinesis";
  return "/tmp/kinesis";
}

std::string GetDefaultDownloadsDir() {
  const char* xdgDl = std::getenv("XDG_DOWNLOAD_DIR");
  if (xdgDl && xdgDl[0]) return xdgDl;
  const char* home = std::getenv("HOME");
  if (home && home[0]) return std::string(home) + "/Downloads";
  return "/tmp";
}

bool EnsureDirectoryExists(const std::string& dirPath) {
  if (dirPath.empty()) return false;
  std::error_code ec;
  fs::create_directories(fs::path(dirPath), ec);
  return fs::exists(fs::path(dirPath), ec);
}

std::string FindNodeExecutable(const std::string& resourcesDir) {
  std::string bundled = resourcesDir + "/bin/node";
  if (access(bundled.c_str(), X_OK) == 0) return bundled;
  const char* cands[] = {"/usr/local/bin/node", "/usr/bin/node", "/snap/bin/node"};
  for (const char* c : cands) {
    if (access(c, X_OK) == 0) return c;
  }
  return "/usr/bin/env";
}

std::string LoadOrCreateOsVaultKeyBase64(const std::string& userDataDir, bool skipVault) {
  if (skipVault) return "";

#ifdef KINESIS_HAVE_LIBSECRET
  {
    GError* err = nullptr;
    gchar* stored = secret_password_lookup_sync(
        GetVaultSchema(), nullptr, &err, "account", "local-vault-key-v1", nullptr);
    if (stored) {
      std::string val(stored);
      secret_password_free(stored);
      if (!val.empty()) return val;
    }
    if (err) g_error_free(err);

    uint8_t keyBytes[32];
    if (GenerateRandomBytes(keyBytes, sizeof(keyBytes))) {
      std::string b64 = Base64Encode(keyBytes, sizeof(keyBytes));
      std::memset(keyBytes, 0, sizeof(keyBytes));
      GError* storeErr = nullptr;
      gboolean ok = secret_password_store_sync(
          GetVaultSchema(), SECRET_COLLECTION_DEFAULT,
          "Kinesis Local Vault Key", b64.c_str(), nullptr, &storeErr,
          "account", "local-vault-key-v1", nullptr);
      if (storeErr) g_error_free(storeErr);
      if (ok) return b64;
    }
  }
#endif

  // Headless / no-keyring fallback: mode-0600 file inside XDG user config dir
  EnsureDirectoryExists(userDataDir);
  std::string keyPath = userDataDir + "/vault.key";
  if (access(keyPath.c_str(), R_OK) == 0) {
    std::ifstream ifs(keyPath);
    std::string val;
    if (std::getline(ifs, val) && !val.empty()) return val;
  }
  uint8_t keyBytes[32];
  if (!GenerateRandomBytes(keyBytes, sizeof(keyBytes))) return "";
  std::string b64 = Base64Encode(keyBytes, sizeof(keyBytes));
  std::memset(keyBytes, 0, sizeof(keyBytes));
  int fd = open(keyPath.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
  if (fd >= 0) {
    size_t off = 0;
    while (off < b64.size()) {
      ssize_t n = write(fd, b64.data() + off, b64.size() - off);
      if (n <= 0) break;
      off += static_cast<size_t>(n);
    }
    close(fd);
    if (off == b64.size()) return b64;
    unlink(keyPath.c_str());
  }
  return "";
}

bool OpenFileExternal(const std::string& filePath) {
  if (filePath.empty()) return false;
  return SpawnDetached({"xdg-open", filePath});
}

bool RevealFileExternal(const std::string& filePath) {
  if (filePath.empty()) return false;
  std::string dir = fs::path(filePath).parent_path().string();
  if (dir.empty()) dir = ".";
  return SpawnDetached({"xdg-open", dir});
}

std::vector<std::string> GetSystemPrinters() {
  std::vector<std::string> out;
  FILE* pipe = popen("lpstat -a 2>/dev/null", "r");
  if (!pipe) return out;
  char line[512];
  while (fgets(line, sizeof(line), pipe)) {
    std::istringstream iss(line);
    std::string name;
    if (iss >> name && !name.empty()) out.push_back(name);
  }
  pclose(pipe);
  return out;
}

std::string GetDefaultUserAgent() {
  return "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
         std::to_string(CHROME_VERSION_MAJOR) + ".0.0.0 Safari/537.36";
}

std::string GetExecutableDir() {
  char buf[PATH_MAX];
  ssize_t len = readlink("/proc/self/exe", buf, sizeof(buf) - 1);
  if (len <= 0) return fs::current_path().string();
  buf[len] = '\0';
  fs::path parent = fs::path(buf).parent_path();
  std::error_code ec;
  fs::path canonical = fs::weakly_canonical(parent, ec);
  return (ec ? parent : canonical).string();
}

std::string GetResourcesDir() {
  fs::path dir(GetExecutableDir());
  fs::path res = dir / "resources";
  std::error_code ec;
  if (fs::exists(res, ec)) return res.string();
  return dir.string();
}

std::string GetTempDir() {
  const char* tmp = std::getenv("TMPDIR");
  std::string out = (tmp && tmp[0]) ? tmp : "/tmp";
  while (out.size() > 1 && out.back() == '/') out.pop_back();
  return out;
}

const char* GetPlatformName() {
  return "linux";
}

}  // namespace platform
}  // namespace kinesis

#endif  // __linux__
