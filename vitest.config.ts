/** Purpose: Configure unit tests. Input: test sources. Output: Node test suite. */
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['apps/**/*.test.ts', 'packages/**/*.test.ts'],
    environment: 'node',
  },
});
