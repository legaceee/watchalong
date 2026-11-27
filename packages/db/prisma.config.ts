import dotenv from 'dotenv';
import path from 'path';

// Load env from multiple locations (packages/db, repo root, apps/api)
dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../apps/api/.env') });

import { defineConfig } from '@prisma/config';

const connectionString =
  process.env.DATABASE_URL;

// Use pooler URL for both migrations and runtime (Neon pooler supports DDL operations)
// Note: channel_binding=require needs to be removed for Prisma migrate compatibility
const migrationUrl = connectionString?.replace('&channel_binding=require', '').replace('channel_binding=require&', '');

export default defineConfig({
  schema: './prisma/schema.prisma',
  datasource: {
    url: migrationUrl,
  },
});
