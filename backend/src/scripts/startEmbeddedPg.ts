import fs from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const dataDir = path.resolve(process.cwd(), '.pgdata');

async function main(): Promise<void> {
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port: 54322,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });

  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
    console.log(`Initialising PostgreSQL cluster at ${dataDir}...`);
    await pg.initialise();
  }

  console.log('Starting PostgreSQL on 127.0.0.1:54322...');
  await pg.start();

  try {
    await pg.createDatabase('portfolio_tracker');
    console.log('Created database portfolio_tracker.');
  } catch {
    // Database already exists
  }

  console.log('PostgreSQL ready at postgresql://postgres:postgres@127.0.0.1:54322/portfolio_tracker');

  const shutdown = async () => {
    console.log('Stopping PostgreSQL...');
    await pg.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  // Keep alive
  await new Promise(() => undefined);
}

main().catch((err) => {
  console.error('Failed to start embedded PostgreSQL:', err);
  process.exit(1);
});
