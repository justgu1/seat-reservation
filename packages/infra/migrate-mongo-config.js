const { join } = require('node:path');
const { loadMongoUri } = require('./dist/config/config');

const url = loadMongoUri(process.env);

module.exports = {
  mongodb: { url, databaseName: decodeURIComponent(new URL(url).pathname.slice(1)) },
  migrationsDir: join(__dirname, 'migrations'),
  changelogCollectionName: 'changelog',
  lockCollectionName: 'changelog_lock',
  lockTtl: 0,
  migrationFileExtension: '.js',
  useFileHash: false,
  moduleSystem: 'commonjs',
};
