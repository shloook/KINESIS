import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Encrypted Envelope Binary Format (AES-256-GCM):
 *   [0..3]   magic "KNGR" (4 bytes)
 *   [4]      format version = 1 (1 byte)
 *   [5..16]  random GCM IV (12 bytes)
 *   [17..32] GCM authentication tag (16 bytes)
 *   [33..]   ciphertext bytes
 *
 * AAD = header bytes [0..4] (magic + version) to prevent downgrade/tamper attacks.
 */
const MAGIC = Buffer.from('KNGR', 'ascii');
const FORMAT_VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEADER_LENGTH = MAGIC.length + 1 + IV_LENGTH + TAG_LENGTH; // 33 bytes

export interface KeyBackend {
  name: string;
  loadOrCreateKey(): Buffer;
  rotateKey(): Buffer;
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/**
 * OS keychain key manager backed by Electron `safeStorage` (macOS Keychain,
 * Windows DPAPI, Linux libsecret). Never stores plaintext keys on disk.
 */
export class SafeStorageKeyBackend implements KeyBackend {
  private readonly keyFilePath: string;
  private cachedKey: Buffer | null = null;

  constructor(
    storageDir: string,
    private readonly safeStorage?: SafeStorageLike
  ) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.keyFilePath = path.join(storageDir, 'graph-master.key.enc');
  }

  get name(): string {
    if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
      const osLabel =
        process.platform === 'darwin'
          ? 'macOS Keychain'
          : process.platform === 'win32'
            ? 'Windows DPAPI'
            : 'Linux Secret Vault';
      return `OS Keychain (${osLabel})`;
    }
    return 'Ephemeral In-Memory CSPRNG Key';
  }

  loadOrCreateKey(): Buffer {
    if (this.cachedKey) return this.cachedKey;

    if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
      if (fs.existsSync(this.keyFilePath)) {
        const encrypted = fs.readFileSync(this.keyFilePath);
        const hex = this.safeStorage.decryptString(encrypted);
        const buf = Buffer.from(hex, 'hex');
        if (buf.length !== 32) {
          throw new Error('Stored OS vault master key has invalid length.');
        }
        this.cachedKey = buf;
        return buf;
      }
      const key = crypto.randomBytes(32);
      const wrapped = this.safeStorage.encryptString(key.toString('hex'));
      atomicWriteFile(this.keyFilePath, wrapped);
      this.cachedKey = key;
      return key;
    }

    // No OS keychain available (e.g. headless CI/test): keep key strictly in RAM, never plaintext on disk.
    const ephemeral = crypto.randomBytes(32);
    this.cachedKey = ephemeral;
    return ephemeral;
  }

  rotateKey(): Buffer {
    shredFileSync(this.keyFilePath);
    this.cachedKey = null;
    return this.loadOrCreateKey();
  }
}

/**
 * In-memory key backend used cleanly in unit tests or caller-provided key flows.
 */
export class EphemeralKeyBackend implements KeyBackend {
  public readonly name = 'Ephemeral Test Key';
  private key: Buffer;

  constructor(initialKey?: Buffer) {
    this.key = initialKey ? Buffer.from(initialKey) : crypto.randomBytes(32);
  }

  loadOrCreateKey(): Buffer {
    return this.key;
  }

  rotateKey(): Buffer {
    this.key.fill(0);
    this.key = crypto.randomBytes(32);
    return this.key;
  }
}

export function encryptBuffer(plaintext: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte (256-bit) key.');
  }
  const iv = crypto.randomBytes(IV_LENGTH);
  const aad = Buffer.concat([MAGIC, Buffer.from([FORMAT_VERSION])]);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([aad, iv, authTag, ciphertext]);
}

export function decryptBuffer(envelope: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte (256-bit) key.');
  }
  if (envelope.length < HEADER_LENGTH) {
    throw new Error('Encrypted graph envelope is truncated or invalid.');
  }
  if (!envelope.subarray(0, 4).equals(MAGIC)) {
    throw new Error('Encrypted graph magic header mismatch.');
  }
  const version = envelope[4];
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported encrypted envelope version: ${version}`);
  }
  const aad = envelope.subarray(0, 5);
  const iv = envelope.subarray(5, 5 + IV_LENGTH);
  const authTag = envelope.subarray(5 + IV_LENGTH, HEADER_LENGTH);
  const ciphertext = envelope.subarray(HEADER_LENGTH);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function atomicWriteFile(filePath: string, data: Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}

/**
 * Overwrites file contents with CSPRNG bytes followed by zeros before unlinking.
 */
export function shredFileSync(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  try {
    const stat = fs.statSync(filePath);
    const size = Math.max(64, stat.size);
    const fd = fs.openSync(filePath, 'r+');
    try {
      fs.writeSync(fd, crypto.randomBytes(size), 0, size, 0);
      fs.fsyncSync(fd);
      fs.writeSync(fd, Buffer.alloc(size, 0), 0, size, 0);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Still unlink even if overwrite fails on restrictive FS
  }
  try {
    fs.unlinkSync(filePath);
  } catch {
    // ignore unlink race
  }
}

export class CryptoStore {
  public readonly dbFilePath: string;
  public lastSavedAt: number | null = null;

  constructor(
    storageDir: string,
    private readonly keyBackend: KeyBackend
  ) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.dbFilePath = path.join(storageDir, 'memory-graph.db.enc');
  }

  getKeyBackendName(): string {
    return this.keyBackend.name;
  }

  getFileSizeBytes(): number {
    try {
      return fs.existsSync(this.dbFilePath) ? fs.statSync(this.dbFilePath).size : 0;
    } catch {
      return 0;
    }
  }

  writeEncryptedJson(payload: unknown, targetPath: string = this.dbFilePath): number {
    const key = this.keyBackend.loadOrCreateKey();
    const plain = Buffer.from(JSON.stringify(payload), 'utf-8');
    const envelope = encryptBuffer(plain, key);
    atomicWriteFile(targetPath, envelope);
    if (targetPath === this.dbFilePath) {
      this.lastSavedAt = Date.now();
    }
    return envelope.length;
  }

  readEncryptedJson<T>(sourcePath: string = this.dbFilePath): { data: T | null; recoveredFromCorruption: boolean } {
    if (!fs.existsSync(sourcePath)) {
      return { data: null, recoveredFromCorruption: false };
    }
    try {
      const envelope = fs.readFileSync(sourcePath);
      const key = this.keyBackend.loadOrCreateKey();
      const plain = decryptBuffer(envelope, key);
      return { data: JSON.parse(plain.toString('utf-8')) as T, recoveredFromCorruption: false };
    } catch {
      // Only back up primary DB file on corruption; skip duplicate backups of identical bytes.
      if (sourcePath === this.dbFilePath) {
        try {
          const raw = fs.readFileSync(this.dbFilePath);
          const dir = path.dirname(this.dbFilePath);
          const base = `${path.basename(this.dbFilePath)}.corrupt-`;
          const alreadyBackedUp = fs
            .readdirSync(dir)
            .filter((name) => name.startsWith(base))
            .some((name) => {
              const cand = path.join(dir, name);
              return fs.statSync(cand).size === raw.length && fs.readFileSync(cand).equals(raw);
            });
          if (!alreadyBackedUp) {
            fs.copyFileSync(this.dbFilePath, `${this.dbFilePath}.corrupt-${Date.now()}`);
          }
        } catch {
          // ignore
        }
      }
      return { data: null, recoveredFromCorruption: true };
    }
  }

  shredAndRotate(): void {
    shredFileSync(this.dbFilePath);
    // Clean any legacy temp/WAL artifacts
    const dir = path.dirname(this.dbFilePath);
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('memory-graph.db')) {
          shredFileSync(path.join(dir, name));
        }
      }
    } catch {
      // ignore
    }
    this.keyBackend.rotateKey();
    this.lastSavedAt = null;
  }
}
