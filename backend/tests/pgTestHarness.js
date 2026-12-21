import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const migrationsDir = path.resolve(__dirname, '../prisma/migrations');

async function loadAllMigrationsSql() {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const folders = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  const chunks = [];
  for (const folder of folders) {
    const sqlPath = path.join(migrationsDir, folder, 'migration.sql');
    const exists = await fs
      .access(sqlPath)
      .then(() => true)
      .catch(() => false);
    if (exists) {
      chunks.push(await fs.readFile(sqlPath, 'utf8'));
    }
  }
  return chunks.join('\n;\n');
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export async function startTestPostgres() {
  if (process.env.TEST_DATABASE_URL) {
    return {
      databaseUrl: process.env.TEST_DATABASE_URL,
      async stop() {},
    };
  }

  const db = new PGlite();
  const migrationSql = await loadAllMigrationsSql();
  await db.exec(migrationSql);

  const port = await getFreePort();
  const socketServer = new PGLiteSocketServer({
    db,
    port,
    host: '127.0.0.1',
    maxConnections: 10,
  });
  await socketServer.start();

  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;

  return {
    databaseUrl,
    db,
    async stop() {
      await socketServer.stop().catch(() => {});
      await db.close().catch(() => {});
    },
  };
}
