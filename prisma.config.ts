/** Purpose: Configure optional database tooling. Input: DATABASE_URL. Output: Prisma configuration. */
import { defineConfig } from 'prisma/config';
export default defineConfig({
  schema: 'database/schema.prisma',
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
