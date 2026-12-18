const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const scaffold = require('../core/scaffold');

function makeTempWww(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mystack-scaffold-'));
  const www = path.join(dir, 'www');
  fs.mkdirSync(www, { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return www;
}

test('scaffold normalizes project names, parent names and current month format', () => {
  assert.equal(scaffold.currentMonthFolder(new Date(2026, 11, 18)), '26t12');
  assert.equal(scaffold.currentMonthFolder(new Date(2026, 0, 5)), '26t1');
  assert.equal(scaffold.normalizeProjectName('  Shop Mới 26@!  '), 'shop_moi_26');
  assert.equal(scaffold.normalizeParentName('toolv2'), '');
  assert.equal(scaffold.normalizeParentName('.well-known'), '');
  assert.equal(scaffold.normalizeParentName('26t12'), '26t12');
});

test('scaffold lists parents and nested sources across www and www/<parent>', t => {
  const www = makeTempWww(t);
  fs.mkdirSync(path.join(www, 'toolv2'), { recursive: true });
  fs.writeFileSync(path.join(www, 'toolv2', 'nasani_85v2.zip'), 'zip');
  fs.writeFileSync(path.join(www, 'toolv2', 'database_null.sql'), 'CREATE TABLE t (id INT);');
  fs.mkdirSync(path.join(www, '.well-known'), { recursive: true });
  fs.mkdirSync(path.join(www, 'nasani_85v2', 'vendor'), { recursive: true });
  fs.writeFileSync(path.join(www, 'nasani_85v2', 'index.php'), '<?php');
  fs.mkdirSync(path.join(www, '26t12', 'du_an_a'), { recursive: true });
  fs.writeFileSync(path.join(www, '26t12', 'du_an_a', 'index.php'), '<?php');

  const { parents } = scaffold.listParents(www, new Date(2026, 11, 18));
  assert.equal(parents.includes('toolv2'), false);
  assert.equal(parents.includes('.well-known'), false);
  assert.equal(parents[0], '26t12');

  const sqlDir = path.join(path.dirname(www), 'data', 'sql_samples');
  fs.mkdirSync(sqlDir, { recursive: true });
  fs.writeFileSync(path.join(sqlDir, 'database_null.sql'), 'CREATE TABLE t (id INT);');
  const sources = scaffold.listSources(www, path.join(www, 'toolv2'), sqlDir);
  assert.equal(sources.folders[0].id, 'nasani_85v2');
  assert.ok(sources.folders.some(f => f.id === '26t12/du_an_a'));
  assert.equal(sources.zips[0].name, 'nasani_85v2.zip');
  assert.match(sources.defaultSql, /sql_samples[\\/]database_null\.sql$/);
});

test('scaffold renders .env preserving unrelated keys and creates turbo project with junctions and DB', async t => {
  const www = makeTempWww(t);
  const src = path.join(www, 'nasani_85v2');
  fs.mkdirSync(path.join(src, 'vendor', 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(src, 'node_modules', 'pkg'), { recursive: true });
  fs.mkdirSync(path.join(src, 'caches'), { recursive: true });
  fs.writeFileSync(path.join(src, 'caches', 'old.cache'), 'x');
  fs.writeFileSync(path.join(src, 'index.php'), '<?php echo "ok";');
  fs.writeFileSync(path.join(src, '.env'), 'ENVIRONMENT=dev\nRANDOMKEY=old\nSITE_PATH=/nasani_85v2/\nAPP_URL="https://localhost${SITE_PATH}"\nDB_HOST=localhost\nDB_PORT=3306\nDB_DATABASE="nasani_85v2"\nCUSTOM_KEEP=1\n');
  const sqlFile = path.join(www, 'database_null.sql');
  fs.writeFileSync(sqlFile, 'CREATE TABLE demo (id INT);');

  const dbCalls = [];
  const mockDbApi = {
    drop: async name => dbCalls.push(['drop', name]),
    create: async name => dbCalls.push(['create', name]),
    restore: async (name, file) => dbCalls.push(['restore', name, file])
  };

  const res = await scaffold.scaffoldProject({
    www,
    parent: '26t12',
    projectName: 'Shop Mới',
    sourceType: 'folder',
    sourcePath: src,
    speedMode: 'turbo',
    overwrite: false,
    envVars: {
      randomKey: '0123456789abcdef0123456789abcdef',
      sitePath: '/26t12/shop_moi/',
      appUrl: 'https://localhost${SITE_PATH}',
      dbHost: '127.0.0.1',
      dbPort: 3307,
      dbDatabase: '26t12_shop_moi'
    },
    dbApi: mockDbApi,
    dbName: '26t12_shop_moi',
    dbMode: 'sample',
    sqlFile
  });

  assert.equal(res.projectName, 'shop_moi');
  assert.equal(res.siteName, 'shop-moi');
  assert.equal(res.relativePath, '26t12/shop_moi');
  assert.ok(fs.existsSync(path.join(res.destDir, 'index.php')));
  assert.ok(fs.existsSync(path.join(res.destDir, 'caches')));
  assert.equal(fs.existsSync(path.join(res.destDir, 'caches', 'old.cache')), false);
  assert.ok(fs.existsSync(path.join(res.destDir, 'compiled')));
  assert.ok(fs.lstatSync(path.join(res.destDir, 'vendor')).isSymbolicLink());
  assert.ok(fs.lstatSync(path.join(res.destDir, 'node_modules')).isSymbolicLink());

  const envOut = fs.readFileSync(path.join(res.destDir, '.env'), 'utf8');
  assert.match(envOut, /RANDOMKEY=0123456789abcdef0123456789abcdef/);
  assert.match(envOut, /SITE_PATH=\/26t12\/shop_moi\//);
  assert.match(envOut, /DB_PORT=3307/);
  assert.match(envOut, /DB_DATABASE="26t12_shop_moi"/);
  assert.match(envOut, /CUSTOM_KEEP=1/);

  assert.deepEqual(dbCalls, [
    ['create', '26t12_shop_moi'],
    ['restore', '26t12_shop_moi', sqlFile]
  ]);
});

test('scaffold lists multiple SQL samples from dedicated folder and computes vhost vs path .env', t => {
  const www = makeTempWww(t);
  const sqlDir = path.join(path.dirname(www), 'data', 'sql_samples');
  const sources = scaffold.listSources(www, path.join(www, 'toolv2'), sqlDir);
  assert.ok(fs.existsSync(sqlDir));
  assert.equal(sources.sqlSamples.length, 0);

  fs.writeFileSync(path.join(sqlDir, 'shop_mau.sql'), 'CREATE TABLE s (id INT);');
  fs.writeFileSync(path.join(sqlDir, 'database_null.sql'), 'CREATE TABLE n (id INT);');
  const updated = scaffold.listSources(www, path.join(www, 'toolv2'), sqlDir);
  assert.equal(updated.sqlSamples.length, 2);
  assert.equal(updated.sqlSamples[0].name, 'database_null.sql');
  assert.equal(updated.sqlSamples[1].name, 'shop_mau.sql');

  const vhostEnv = scaffold.computeAccessEnv({
    accessMode: 'vhost',
    parent: '26t12',
    projectName: 'Shop Mới',
    tld: 'test',
    httpsAllSites: true,
    apachePort: 80,
    apacheSslPort: 443
  });
  assert.equal(vhostEnv.sitePath, '/');
  assert.equal(vhostEnv.appUrl, 'https://shop-moi.test${SITE_PATH}');
  assert.equal(vhostEnv.previewUrl, 'https://shop-moi.test/');

  const pathEnv = scaffold.computeAccessEnv({
    accessMode: 'path',
    parent: '26t12',
    projectName: 'Shop Mới',
    tld: 'test',
    httpsAllSites: true,
    apachePort: 80,
    apacheSslPort: 443
  });
  assert.equal(pathEnv.sitePath, '/26t12/shop_moi/');
  assert.equal(pathEnv.appUrl, 'http://localhost${SITE_PATH}');
  assert.equal(pathEnv.previewUrl, 'http://localhost/26t12/shop_moi/');
});
