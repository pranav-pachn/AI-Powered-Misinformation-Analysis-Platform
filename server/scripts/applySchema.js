import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { disconnectDb, getPrisma } from '../config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function applySchema() {
  const prisma = getPrisma();
  await prisma.$queryRaw`SELECT 1`;
  console.log('PostgreSQL connection verified. Use "npx prisma migrate deploy" to apply migrations.');
}

applySchema()
  .catch((error) => {
    console.error('Failed to verify database connection:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDb();
  });
