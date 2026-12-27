#ifndef KINESIS_PLATFORM_H_
#define KINESIS_PLATFORM_H_

#include <string>
#include <vector>

namespace kinesis {
namespace platform {

/** Returns OS-standard app data directory (e.g. Application Support, %LOCALAPPDATA%, XDG_CONFIG_HOME). */
std::string GetDefaultUserDataDir();

/** Returns OS-standard user Downloads directory. */
std::string GetDefaultDownloadsDir();

/** Creates a directory (and missing parents). Returns true if directory exists afterwards. */
bool EnsureDirectoryExists(const std::string& dirPath);

/** Resolves the bundled Node.js executable inside resourcesDir/bin, falling back to system PATH. */
std::string FindNodeExecutable(const std::string& resourcesDir);

/**
 * Loads or creates a 32-byte master key protected by the OS secret vault:
 *   - macOS: Security.framework Keychain (kSecClassGenericPassword)
 *   - Windows: DPAPI (CryptProtectData / CryptUnprotectData)
 *   - Linux: libsecret (when compiled with KINESIS_HAVE_LIBSECRET) or 0600 file in XDG dir
 * Returns base64-encoded 32-byte key, or empty string if unavailable / skipVault is true.
 */
std::string LoadOrCreateOsVaultKeyBase64(const std::string& userDataDir, bool skipVault);

/** Opens a file with the OS default application. */
bool OpenFileExternal(const std::string& filePath);

/** Reveals a file in Finder / File Explorer / desktop file manager. */
bool RevealFileExternal(const std::string& filePath);

/** Enumerates installed system printers. */
std::vector<std::string> GetSystemPrinters();

/** Returns platform-consistent Chromium User-Agent string. */
std::string GetDefaultUserAgent();

/** Returns current executable's directory (canonical absolute path when available). */
std::string GetExecutableDir();

/** Returns current executable's bundled resources directory. */
std::string GetResourcesDir();

/** Returns OS temporary directory (with trailing separator removed). */
std::string GetTempDir();

/** Returns a simple human-readable platform identifier for diagnostics. */
const char* GetPlatformName();

}  // namespace platform
}  // namespace kinesis

#endif  // KINESIS_PLATFORM_H_
