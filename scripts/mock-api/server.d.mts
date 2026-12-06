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
      }
    >;
    otpChallenges: readonly {
      email: string;
      purpose: 'register' | 'reset';
      code: string;
      used: boolean;
    }[];
    modHistory: readonly {
      modId: string;
      userId: string;
      locked: boolean;
      reason: string;
      createdAt: string;
    }[];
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
