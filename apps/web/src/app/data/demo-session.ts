/** Purpose: Persist a demo login marker without retaining passwords. */
import type { PrototypeStorage } from './local-prototype-repository';
export const SESSION_KEY = 'pumo.prototype.session.v1';
export class DemoSession {
  /** Bind browser storage. @param storage Storage port. @returns Session manager. */
  constructor(private readonly storage: PrototypeStorage) {}
  /** Read the demo identity marker. @returns Whether authenticated. */
  read(): boolean {
    return this.storage.getItem(SESSION_KEY) === 'demo-kim-huu';
  }
  /** Validate public demo credentials and save a marker. @param email Email input. @param password Password input. @returns Whether credentials match. */
  login(email: string, password: string): boolean {
    if (
      email.trim().toLowerCase() !== 'kimhuu@example.com' ||
      password !== 'PumoDemo!2026'
    )
      return false;
    try {
      this.storage.setItem(SESSION_KEY, 'demo-kim-huu');
    } catch {
      throw new Error('Chưa thể lưu phiên đăng nhập. Vui lòng thử lại');
    }
    return true;
  }
  /** End the local session while preserving financial data. @returns Nothing. */
  logout(): void {
    this.storage.removeItem(SESSION_KEY);
  }
}
