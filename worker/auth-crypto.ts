import { sha256Hex, timingSafeEqualHex } from './utils.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PBKDF2_ITERATIONS = 100_000;
const TOTP_PERIOD_SEC = 30;
const TOTP_DIGITS = 6;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padded = b64url.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length === 0 || hex.length % 2 !== 0) {
    return null;
  }
  const buffer = new ArrayBuffer(hex.length / 2);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function computePkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

async function deriveLegacyAesKey(masterSecret: string, salt: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${masterSecret}:${salt}`));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function deriveHkdfAesKey(masterSecret: string, context: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', encoder.encode(masterSecret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('brel-dek-v3'),
      info: encoder.encode(context),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function isCurrentSecretVersion(ciphertext: string): boolean {
  return ciphertext.startsWith('v3:');
}

export async function encryptSecret(
  plaintext: string,
  masterSecret: string,
  context = 'default',
): Promise<string> {
  const key = await deriveHkdfAesKey(masterSecret, context);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(plaintext),
  );
  return `v3:${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(ct))}`;
}

export async function decryptSecret(
  ciphertext: string,
  masterSecret: string,
  fallbackSecrets: string[] = [],
  context = 'default',
): Promise<string> {
  const parts = ciphertext.split(':');
  const version = parts[0];
  if (parts.length !== 3 || (version !== 'v3' && version !== 'v2' && version !== 'v1')) {
    throw new Error('Malformed encrypted secret.');
  }
  const iv = base64UrlToBytes(parts[1]!);
  const ct = base64UrlToBytes(parts[2]!);
  const candidates = Array.from(
    new Set([masterSecret, ...fallbackSecrets].map((s) => s.trim()).filter((s) => s.length > 0)),
  );
  for (const candidate of candidates) {
    try {
      if (version === 'v3') {
        const key = await deriveHkdfAesKey(candidate, context);
        const pt = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
          key,
          ct,
        );
        return decoder.decode(pt);
      }
      // Keep v2/v1 decryption compatibility for secrets encrypted before the v3 HKDF upgrade.
      const salt = version === 'v2' ? 'brel-field-v2' : 'linktap-field-v1';
      const key = await deriveLegacyAesKey(candidate, salt);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return decoder.decode(pt);
    } catch {
      // Try next candidate key (rotation / migration fallback).
    }
  }
  throw new Error('Failed to decrypt secret.');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256,
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 500_000) {
    return false;
  }
  const salt = hexToBytes(parts[2]!);
  const expectedHex = parts[3]!.toLowerCase();
  if (!salt || !/^[0-9a-f]{64}$/.test(expectedHex)) {
    return false;
  }
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    keyMaterial,
    256,
  );
  return timingSafeEqualHex(bytesToHex(new Uint8Array(bits)), expectedHex);
}

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return out;
}

export function base32Decode(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]!);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const buffer = new ArrayBuffer(out.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i += 1) {
    bytes[i] = out[i]!;
  }
  return bytes;
}

export function generateTotpSecretBase32(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const label = `${params.issuer}:${params.accountName}`;
  const qs = new URLSearchParams({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SEC),
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${qs.toString()}`;
}

async function hotpAtStep(secretBytes: Uint8Array<ArrayBuffer>, step: number): Promise<string> {
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const hmac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuf));
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binCode =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  const otp = binCode % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

export async function generateTotpCode(secretBase32: string, timestampMs = Date.now()): Promise<string> {
  const secretBytes = base32Decode(secretBase32);
  const step = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SEC);
  return hotpAtStep(secretBytes, step);
}

export async function verifyTotpCode(
  secretBase32: string,
  rawCode: string,
  lastUsedStep = 0,
  timestampMs = Date.now(),
): Promise<{ ok: boolean; step?: number; replayed?: boolean }> {
  const code = rawCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) {
    return { ok: false };
  }
  const secretBytes = base32Decode(secretBase32);
  if (secretBytes.byteLength < 10) {
    return { ok: false };
  }
  const baseStep = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SEC);
  const codeHex = bytesToHex(encoder.encode(code));
  for (const offset of [0, -1, 1]) {
    const candidateStep = baseStep + offset;
    if (candidateStep < 0) continue;
    const expected = await hotpAtStep(secretBytes, candidateStep);
    const expectedHex = bytesToHex(encoder.encode(expected));
    if (timingSafeEqualHex(codeHex, expectedHex)) {
      if (candidateStep <= lastUsedStep) {
        return { ok: false, replayed: true };
      }
      return { ok: true, step: candidateStep };
    }
  }
  return { ok: false };
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    let chars = '';
    for (let j = 0; j < 8; j += 1) {
      chars += RECOVERY_ALPHABET[bytes[j]! % RECOVERY_ALPHABET.length]!;
    }
    codes.push(`${chars.slice(0, 4)}-${chars.slice(4, 8)}`);
  }
  return codes;
}

export async function hashRecoveryCode(code: string): Promise<string> {
  return sha256Hex(`recovery:${normalizeRecoveryCode(code)}`);
}
