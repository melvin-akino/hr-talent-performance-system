import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const;

function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, SCRYPT_OPTIONS, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

// Precomputed valid salt:hash format (random 16-byte salt + 64-byte dummy key)
// used when an account lookup misses so login timing matches failed passwords.
const DUMMY_COMBINED_HASH =
  '00112233445566778899aabbccddeeff:' +
  '0123456789abcdef'.repeat(8);

/**
 * Derives a secure password hash asynchronously using scrypt with a random 16-byte salt.
 * Formatted as salt:hash
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = await scryptAsync(password, salt, 64);
  return `${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Validates a password against an existing salt:hash string using timing-safe comparison.
 */
export async function verifyPassword(password: string, combinedHash: string): Promise<boolean> {
  if (!combinedHash || !password) return false;
  const parts = combinedHash.split(':');
  if (parts.length !== 2) return false;
  const salt = parts[0];
  const key = parts[1];
  if (!salt || !key) return false;

  try {
    const keyBuffer = Buffer.from(key, 'hex');
    const derivedKey = await scryptAsync(password, salt, 64);
    if (keyBuffer.length !== derivedKey.length) return false;
    return timingSafeEqual(keyBuffer, derivedKey);
  } catch {
    return false;
  }
}

/**
 * Verifies a password in constant work even when the user record is missing
 * (prevents account enumeration via scrypt response latency).
 */
export async function verifyPasswordConstantTime(
  password: string,
  combinedHash: string | null | undefined,
): Promise<boolean> {
  if (!combinedHash) {
    await verifyPassword(password || 'dummy', DUMMY_COMBINED_HASH);
    return false;
  }
  return verifyPassword(password, combinedHash);
}
