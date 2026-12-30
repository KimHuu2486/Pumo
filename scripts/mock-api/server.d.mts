/** Purpose: Provide TypeScript declarations for importing the local Node.js mock HTTP server in Vitest integration tests. */
export interface MockApiServerOptions {
  host?: string;
  port?: number;
  scenario?: string;
  now?: string | null;
  webhookKey?: string;
  quiet?: boolean;
}

export interface MockApiServerInstance {
  host: string;
  port: number;
  baseUrl: string;
  webhookKey: string;
  store: {
    accounts: Map<
      string,
      {
        id: string;
        email: string;
        name: string;
        password: string;
        role: 'User' | 'Mod';
        locked: boolean;
        googleSubject?: string | null;
        zaloSubject?: string | null;
      }
    >;
    otpChallenges: readonly {
      email: string;
      purpose: 'register' | 'reset';
      code?: string;
      warning?: boolean;
      used: boolean;
    }[];
    modHistory: readonly {
      modId: string;
      userId: string;
      locked: boolean;
      reason: string;
      createdAt: string;
    }[];
    userActivities: {
      id: string;
      accountId: string;
      event: string;
      category: string;
      occurredAt: string;
      device: string;
      ipAddress: string;
    }[];
    modAlerts: {
      id: string;
      accountId: string;
      kind: string;
      count: number;
      firstSeenAt: string;
      lastSeenAt: string;
      status: 'pending' | 'locked' | 'dismissed';
      resolvedByModId: string | null;
      resolutionReason: string | null;
      resolvedAt: string | null;
    }[];
    googleClientId: string | null;
    googleTokens: Map<
      string,
      {
        subject: string;
        email: string;
        name?: string;
        emailVerified?: boolean;
        authoritative?: boolean;
      }
    >;
    zaloEnabled: boolean;
    zaloCodes: Map<string, { subject: string; name?: string }>;
    zaloBotEnabled: boolean;
    zaloBotLinks: Map<
      string,
      { displayName?: string | null; linkedAt: string; alertsEnabled?: boolean }
    >;
    zaloBotLinkCodes: Map<string, { code: string; expiresAt: string }>;
    telegramBotEnabled: boolean;
    telegramBotLinks: Map<
      string,
      { displayName?: string | null; linkedAt: string }
    >;
    telegramBotLinkCodes: Map<string, { code: string; expiresAt: string }>;
    zaloStates: Map<
      string,
      {
        mode: 'login' | 'link';
        ownerId: string | null;
        redirectUri: string;
        codeVerifier: string;
      }
    >;
    nowIso(): string;
  };
  close(): Promise<void>;
}

/** Starts the local Node.js mock HTTP server.
 * @param options Optional server configuration overrides.
 * @returns Running mock server handle.
 */
export function createMockApiServer(
  options?: MockApiServerOptions,
): Promise<MockApiServerInstance>;
