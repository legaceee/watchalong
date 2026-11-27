import { PrismaClient } from '@prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';
import dotenv from 'dotenv';
import path from 'path';

// Load dotenv from multiple possible locations
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../apps/api/.env') });

export * from '@prisma/client';

const getPrismaClient = () => {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) throw new Error('Set DATABASE_URL to your Neon PostgreSQL connection string.');

  // Use PrismaNeonHttp adapter for Neon database over HTTP/HTTPS (stateless & serverless friendly)
  const adapter = new PrismaNeonHttp(connectionString, {});
  return new PrismaClient({ adapter });
};

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? getPrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
