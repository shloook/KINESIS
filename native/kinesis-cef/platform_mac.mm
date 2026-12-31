#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#import <Security/Security.h>

#include "kinesis_platform.h"

#include <cstdlib>
#include <string>

#include "include/cef_version.h"

namespace kinesis {
namespace platform {

namespace {
NSString* const kVaultService = @"dev.kinesis.browser.chromium";
NSString* const kVaultAccount = @"local-vault-key-v1";
}  // namespace

std::string GetDefaultUserDataDir() {
  const char* envData = std::getenv("KINESIS_USER_DATA_DIR");
  if (envData && envData[0]) return envData;
  return std::string(NSHomeDirectory().UTF8String) + "/Library/Application Support/KinesisChromium";
}

std::string GetDefaultDownloadsDir() {
  return std::string(NSHomeDirectory().UTF8String) + "/Downloads";
}

bool EnsureDirectoryExists(const std::string& dirPath) {
  if (dirPath.empty()) return false;
  NSString* nsPath = [NSString stringWithUTF8String:dirPath.c_str()];
  return [[NSFileManager defaultManager] createDirectoryAtPath:nsPath
                                   withIntermediateDirectories:YES
                                                    attributes:nil
                                                         error:nil] == YES;
}

std::string FindNodeExecutable(const std::string& resourcesDir) {
  NSFileManager* fm = [NSFileManager defaultManager];
  NSString* bundled = [NSString stringWithUTF8String:(resourcesDir + "/bin/node").c_str()];
  if ([fm isExecutableFileAtPath:bundled]) {
    return bundled.UTF8String;
  }
  for (NSString* cand in @[@"/opt/homebrew/bin/node", @"/usr/local/bin/node", @"/usr/bin/node"]) {
    if ([fm isExecutableFileAtPath:cand]) {
      return cand.UTF8String;
    }
  }
  return "/usr/bin/env";
}

std::string LoadOrCreateOsVaultKeyBase64(const std::string& /*userDataDir*/, bool skipVault) {
#if defined(__APPLE__) && (defined(KINESIS_ALLOW_TEST_ENV) || !defined(NDEBUG))
  const char* envMockKc = std::getenv("KINESIS_MOCK_KEYCHAIN");
  if (skipVault || (envMockKc && std::string(envMockKc) == "1")) return "";
#else
  if (skipVault) return "";
#endif

  NSDictionary* query = @{
    (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService: kVaultService,
    (__bridge id)kSecAttrAccount: kVaultAccount,
    (__bridge id)kSecReturnData: @YES,
    (__bridge id)kSecMatchLimit: (__bridge id)kSecMatchLimitOne,
  };
  CFTypeRef outData = nullptr;
  OSStatus st = SecItemCopyMatching((__bridge CFDictionaryRef)query, &outData);
  if (st == errSecSuccess && outData) {
    NSData* data = (__bridge_transfer NSData*)outData;
    if (data.length == 32) {
      return [data base64EncodedStringWithOptions:0].UTF8String;
    }
  }
  // Never overwrite an existing Keychain entry on auth/ACL errors or user cancellation.
  if (st != errSecItemNotFound) {
    fprintf(stderr, "[kinesis-vault] Keychain lookup returned OSStatus %d; preserving existing key.\n", static_cast<int>(st));
    return "";
  }

  uint8_t keyBytes[32];
  if (SecRandomCopyBytes(kSecRandomDefault, sizeof(keyBytes), keyBytes) != errSecSuccess) {
    return "";
  }
  NSData* newData = [NSData dataWithBytes:keyBytes length:sizeof(keyBytes)];
  NSDictionary* addQuery = @{
    (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService: kVaultService,
    (__bridge id)kSecAttrAccount: kVaultAccount,
    (__bridge id)kSecAttrAccessible: (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    (__bridge id)kSecValueData: newData,
  };
  OSStatus addStatus = SecItemAdd((__bridge CFDictionaryRef)addQuery, nullptr);
  if (addStatus != errSecSuccess) {
    fprintf(stderr, "[kinesis-vault] Keychain add returned OSStatus %d.\n", static_cast<int>(addStatus));
    return "";
  }
  return [newData base64EncodedStringWithOptions:0].UTF8String;
}

bool OpenFileExternal(const std::string& filePath) {
  if (filePath.empty()) return false;
  NSString* nsPath = [NSString stringWithUTF8String:filePath.c_str()];
  if (![[NSFileManager defaultManager] fileExistsAtPath:nsPath]) return false;
  NSURL* url = [NSURL fileURLWithPath:nsPath];
  return [[NSWorkspace sharedWorkspace] openURL:url] == YES;
}

bool RevealFileExternal(const std::string& filePath) {
  if (filePath.empty()) return false;
  NSString* nsPath = [NSString stringWithUTF8String:filePath.c_str()];
  if (![[NSFileManager defaultManager] fileExistsAtPath:nsPath]) return false;
  NSURL* url = [NSURL fileURLWithPath:nsPath];
  [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[url]];
  return true;
}

std::vector<std::string> GetSystemPrinters() {
  std::vector<std::string> out;
  for (NSString* name in NSPrinter.printerNames) {
    if (name.UTF8String) out.emplace_back(name.UTF8String);
  }
  return out;
}

std::string GetDefaultUserAgent() {
  return "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
         std::to_string(CHROME_VERSION_MAJOR) + ".0.0.0 Safari/537.36";
}

std::string GetExecutableDir() {
  NSString* exePath = [[NSBundle mainBundle] executablePath];
  if (exePath && exePath.UTF8String) {
    NSString* dir = [exePath stringByDeletingLastPathComponent];
    if (dir && dir.UTF8String) return dir.UTF8String;
  }
  return [[NSFileManager defaultManager] currentDirectoryPath].UTF8String;
}

std::string GetResourcesDir() {
  NSString* resPath = [[NSBundle mainBundle] resourcePath];
  if (resPath && resPath.UTF8String) return resPath.UTF8String;
  return [[NSFileManager defaultManager] currentDirectoryPath].UTF8String;
}

std::string GetTempDir() {
  NSString* tmp = NSTemporaryDirectory();
  std::string out = tmp ? tmp.UTF8String : "/tmp";
  while (out.size() > 1 && out.back() == '/') out.pop_back();
  return out;
}

const char* GetPlatformName() {
  return "darwin";
}

}  // namespace platform
}  // namespace kinesis
