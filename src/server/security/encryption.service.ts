// ==============================================================================
// JK-PAYROLL: ENCRYPTION & DATA MASKING SERVICE
// AES-256-GCM Authenticated Encryption for Sensitive Identifiers (TIN, EIN, SSN)
// File: src/server/security/encryption.service.ts
// ==============================================================================

import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // Standard 96-bit IV for GCM
const CURRENT_KEY_VERSION = 'v1';
const MIN_KEY_LENGTH = 32;

const PLACEHOLDER_PATTERNS = [
  /placeholder/i,
  /^your[-_]/i,
  /^replace[-_]/i,
  /^changeme$/i,
  /^paypulse-statutory-encryption-key-fallback$/i,
];

function isInvalidKeyMaterial(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (trimmed.length < MIN_KEY_LENGTH) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export interface EncryptionServiceOptions {
  /**
   * Optional explicit statutory encryption key (primarily for isolated testing).
   * When omitted, reads process.env.STATUTORY_ENCRYPTION_KEY dynamically.
   * Never falls back to JWT_SECRET or any hardcoded default.
   */
  encryptionKey?: string;
}

export class EncryptionService {
  private readonly explicitKey?: string;

  constructor(options?: EncryptionServiceOptions) {
    if (options && 'encryptionKey' in options) {
      this.explicitKey = options.encryptionKey;
      // Validate immediately when an explicit key option is passed
      this.resolveMasterKey();
    }
  }

  /**
   * Resolves a 256-bit (32-byte) AES key strictly from STATUTORY_ENCRYPTION_KEY.
   * Fails closed if missing, blank, placeholder, shorter than 32 characters,
   * or identical to JWT_SECRET.
   */
  private resolveMasterKey(): Buffer {
    const rawKey =
      this.explicitKey !== undefined
        ? this.explicitKey
        : process.env.STATUTORY_ENCRYPTION_KEY;

    if (isInvalidKeyMaterial(rawKey)) {
      throw new Error(
        'Configuration Error: STATUTORY_ENCRYPTION_KEY must be explicitly configured with a dedicated secret of at least 32 characters.'
      );
    }

    const trimmedKey = rawKey!.trim();
    const jwtSecret = (process.env.JWT_SECRET || '').trim();
    if (jwtSecret && trimmedKey === jwtSecret) {
      throw new Error(
        'Configuration Error: STATUTORY_ENCRYPTION_KEY must be independent from JWT_SECRET and must not reuse the JWT signing secret.'
      );
    }

    // Preserve existing SHA-256 32-byte key derivation for AES-256-GCM compatibility
    return crypto.createHash('sha256').update(trimmedKey).digest();
  }

  /**
   * Encrypts plaintext using AES-256-GCM.
   * Returns encrypted payload containing IV, AuthTag, and Ciphertext in hex.
   */
  public encrypt(plaintext: string): {
    encryptedValue: string;
    keyVersion: string;
    maskedValue: string;
  } {
    if (!plaintext || typeof plaintext !== 'string') {
      throw new Error('Plaintext must be a non-empty string');
    }

    const masterKey = this.resolveMasterKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, masterKey, iv);

    let ciphertext = cipher.update(plaintext, 'utf8', 'hex');
    ciphertext += cipher.final('hex');

    const authTag = cipher.getAuthTag();

    // Format: iv:authTag:ciphertext
    const encryptedValue = `${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext}`;
    const maskedValue = this.mask(plaintext);

    return {
      encryptedValue,
      keyVersion: CURRENT_KEY_VERSION,
      maskedValue,
    };
  }

  /**
   * Decrypts an AES-256-GCM encrypted payload.
   */
  public decrypt(encryptedPayload: string, keyVersion = CURRENT_KEY_VERSION): string {
    if (!encryptedPayload) {
      throw new Error('Encrypted payload is required');
    }

    const parts = encryptedPayload.split(':');
    if (parts.length !== 3) {
      // If legacy or unformatted plaintext was passed, return as-is
      return encryptedPayload;
    }

    const masterKey = this.resolveMasterKey();
    const [ivHex, authTagHex, ciphertextHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');

    const decipher = crypto.createDecipheriv(ALGORITHM, masterKey, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(ciphertextHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  }

  /**
   * Masks sensitive identifier preserving standard readability.
   * Shows only the last 4 characters (or bullets if shorter).
   */
  public mask(value: string): string {
    if (!value) return '';
    const trimmed = value.trim();
    if (trimmed.length <= 4) {
      return '•'.repeat(trimmed.length);
    }
    const visibleLength = 4;
    const maskedLength = trimmed.length - visibleLength;
    return '•'.repeat(maskedLength) + trimmed.slice(-visibleLength);
  }
}

export const encryptionService = new EncryptionService();
