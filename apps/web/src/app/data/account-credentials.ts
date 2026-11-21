/** Purpose: Hash local prototype credentials with built-in Web Crypto; never retain plaintext. */
import type { PasswordVerifier } from '../models/index';
const ITERATIONS = 100000;
/** Encode bytes as hexadecimal. @param bytes Binary input. @returns Hexadecimal text. */
function hex(bytes: Uint8Array): string {
  return Array.from(
    bytes,
    /** Encode one byte. @param byte Byte value. @returns Two hex characters. */ (
      byte,
    ) => byte.toString(16).padStart(2, '0'),
  ).join('');
}
/** Derive a password verifier. @param password Ephemeral submitted password. @param salt Random hexadecimal salt. @returns PBKDF2 verifier. */
async function derive(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(salt),
      iterations: ITERATIONS,
    },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}
/** Create a salted credential. @param password Ephemeral password. @returns Serializable verifier without plaintext. */
export async function createPasswordVerifier(
  password: string,
): Promise<PasswordVerifier> {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return {
    salt,
    iterations: ITERATIONS,
    verifier: await derive(password, salt),
  };
}
/** Compare a submitted password with a stored verifier. @param password Submitted value. @param credential Stored verifier. @returns Whether they match. */
export async function verifyPassword(
  password: string,
  credential: PasswordVerifier | null,
): Promise<boolean> {
  return (
    credential !== null &&
    (await derive(password, credential.salt)) === credential.verifier
  );
}
/** Validate the approved password policy. @param password Submitted value. @returns Error text or null. */
export function passwordPolicyError(password: string): string | null {
  return password.length >= 8 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^a-zA-Z0-9]/.test(password)
    ? null
    : 'Mật khẩu cần ít nhất 8 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.';
}
/** Produce an OTP digest scoped to one challenge. @param id Challenge ID. @param code Ephemeral OTP. @returns SHA-256 hexadecimal digest. */
export async function digestOtp(id: string, code: string): Promise<string> {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${id}:${code}`),
      ),
    ),
  );
}
