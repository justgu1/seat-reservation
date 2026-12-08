const { join } = require('node:path');

const url = process.env.MONGODB_URI;
if (!url) throw new Error('Invalid configuration: MONGODB_URI is required');

module.exports = {
  mongodb: { url, databaseName: new URL(url).pathname.slice(1) },
  migrationsDir: join(__dirname, 'migrations'),
  changelogCollectionName: 'changelog',
  lockCollectionName: 'changelog_lock',
  lockTtl: 0,
  migrationFileExtension: '.js',
  useFileHash: false,
  moduleSystem: 'commonjs',
};
