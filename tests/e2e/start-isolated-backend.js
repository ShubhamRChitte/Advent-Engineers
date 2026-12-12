const path = require('path');
const { MongoMemoryReplSet } = require(require.resolve('mongodb-memory-server', {
  paths: [path.join(__dirname, '../../Backend/node_modules')],
}));
const mongoose = require(require.resolve('mongoose', {
  paths: [path.join(__dirname, '../../Backend/node_modules')],
}));
const { seedAccuracyLimits, seedUsers } = require('../../Backend/tests/helpers/testServer');

async function boot() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });

  const mongoUri = replSet.getUri();
  process.env.NODE_ENV = 'test';
  process.env.PORT = '5099';
  process.env.MONGO_URL = mongoUri;
  process.env.SESSION_SECRET = 'e2e-session-secret-advent';
  process.env.JWT_SECRET = 'e2e-jwt-secret-advent';
  process.env.FRONTEND_URL = 'http://localhost:3100';

  const server = require('../../Backend/index');
  await server.dbReady;
  await seedAccuracyLimits();
  await seedUsers();

  console.log('[E2E Backend] Isolated MongoMemoryReplSet ready on port 5099');

  const shutdown = async () => {
    console.log('[E2E Backend] Shutting down...');
    await server.sessionStore.close();
    try {
      if (server.io) await new Promise((r) => server.io.close(() => r()));
    } catch (_) {}
    try {
      await new Promise((r) => server.close(() => r()));
    } catch (_) {}
    try {
      await mongoose.disconnect();
    } catch (_) {}
    try {
      await replSet.stop();
    } catch (_) {}
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

boot().catch((err) => {
  console.error('[E2E Backend] Boot error:', err);
  process.exit(1);
});
