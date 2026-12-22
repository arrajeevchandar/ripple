import { beforeAll, afterAll, it, expect } from 'vitest';
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { api } from '../server/api';
import { gitText, githubOptions } from '../server/git';

const mongo = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/ripple', {
  serverSelectionTimeoutMS: 4000,
});
const db = mongo.db('ripple_test_' + randomUUID().replaceAll('-', ''));
const app = express();
let dir: string;
beforeAll(async () => {
  await mongo.connect();
  dir = await mkdtemp(join(tmpdir(), 'ripple-test-'));
  app.use('/api', await api(db, undefined, dir));
}, 60000);
afterAll(async () => {
  if (dir) {
    await db.dropDatabase();
    await rm(dir, { recursive: true, force: true });
  }
  await mongo.close();
}, 20000);
const url = '/api/projects/orbit';
const analyze = url + '/analyze';
const payload = { base: 'main', head: 'feat/customer-id' };

it('limits the GitHub credential helper to explicit opt-in and rejects invalid access options', async () => {
  expect(githubOptions()).toEqual(['-c', 'credential.helper=']);
  expect(githubOptions(true)).toContain(
    'credential.https://github.com.helper=!gh auth git-credential',
  );
  await request(app)
    .post('/api/projects')
    .send({ location: join(dir, 'orbit-v1'), useGitHubCLI: 'yes' })
    .expect(400);
  await request(app)
    .post('/api/projects')
    .send({ location: 'https://example.com/org/repo', useGitHubCLI: true })
    .expect(422);
});

it('finds the last source change behind docs-only commits and imports a small web project', async () => {
  const location = await mkdtemp(join(dir, 'web-'));
  const run = (...args: string[]) => gitText(location, ...args);
  await run('init', '-b', 'main');
  async function commit(message: string) {
    await run('add', '.');
    await run(
      '-c',
      'user.name=Ripple',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--no-gpg-sign',
      '-m',
      message,
    );
  }
  await writeFile(
    join(location, 'index.html'),
    '<link rel="stylesheet" href="site.css"><script src="app.js"></script>',
  );
  await writeFile(join(location, 'site.css'), 'body {color: red}');
  await writeFile(join(location, 'app.js'), 'const n = 1');
  await commit('First page');
  const base = await run('rev-parse', 'HEAD');
  await writeFile(join(location, 'site.css'), 'body {color: blue}');
  await commit('Change stylesheet');
  await writeFile(join(location, 'README.md'), 'Help');
  await commit('Docs');
  const { body: project } = await request(app).post('/api/projects').send({ location }).expect(201);
  expect(project.suggestedBase).toEqual(base);
  const path = '/api/projects/' + project.id;
  const { body: a } = await request(app)
    .post(path + '/analyze')
    .send({ base: project.suggestedBase, head: 'HEAD' })
    .expect(200);
  expect(a.changed).toEqual(['site.css']);
  expect(a.graph.modules).toHaveLength(3);
  expect(a.graph.links).toHaveLength(2);
  expect(a.impacts[1].path).toBe('index.html');
  await request(app)
    .post(path + '/refresh')
    .expect(200);
  await writeFile(join(location, 'generated.js'), ' '.repeat(512 * 1024 + 1));
  await commit('Add oversized file');
  const partial = await request(app)
    .post(path + '/analyze')
    .send({ base, head: 'HEAD' })
    .expect(200);
  expect(partial.body.omittedCount).toBe(1);
  expect(partial.body.changed).toEqual(['site.css']);
  expect(partial.body.graph.modules).toHaveLength(3);
}, 30000);

it('loads the real demo Git history and accepts local imports', async () => {
  const meta = await request(app).get(url).expect(200);
  expect(meta.body.commits).toHaveLength(4);
  const location = join(dir, 'orbit-v1');
  const local = await request(app).post('/api/projects').send({ location }).expect(201);
  const again = await request(app).post('/api/projects').send({ location }).expect(200);
  expect(local.body.id).toEqual(again.body.id);
}, 30000);
it('rejects a repository without supported sources before registering it', async () => {
  const location = await mkdtemp(join(dir, 'empty-'));
  await gitText(location, 'init', '-b', 'main');
  await gitText(
    location,
    '-c',
    'user.name=Ripple',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--no-gpg-sign',
    '--allow-empty',
    '-m',
    'Empty project',
  );
  const result = await request(app).post('/api/projects').send({ location }).expect(422);
  expect(result.body.error).toContain('No JavaScript or TypeScript');
  expect(await db.collection('repositories').countDocuments({ location })).toBe(0);
}, 15000);
it('caches one snapshot per revision during concurrent analyses and serves sources', async () => {
  const [a, b] = await Promise.all(
    [1, 2].map(() => request(app).post(analyze).send(payload).expect(200)),
  );
  expect(a.body).toEqual(b.body);
  expect(a.body.changed).toEqual(['api/users.js']);
  expect(await db.collection('snapshots').countDocuments({ project: 'orbit' })).toBe(2);
  const source = await request(app)
    .get(url + '/source')
    .query({ sha: a.body.head, path: 'api/users.js' })
    .expect(200);
  expect(source.body.text).toContain('customerId');
}, 30000);
it('persists an immutable report, lists it and deletes it', async () => {
  const saved = await request(app)
    .post(analyze)
    .send({ ...payload, save: 'Release review' })
    .expect(201);
  const { id } = saved.body;
  const list = await request(app)
    .get(url + '/reports')
    .expect(200);
  expect(list.body).toMatchObject([{ id, title: 'Release review' }]);
  const report = await request(app)
    .get('/api/reports/' + id)
    .expect(200);
  expect(report.body.analysis).toEqual(saved.body.analysis);
  await request(app)
    .delete('/api/reports/' + id)
    .expect(204);
  await request(app)
    .get('/api/reports/' + id)
    .expect(404);
}, 15000);
it('rejects malformed input, invalid ref arguments, bad simulations and arbitrary URLs', async () => {
  await request(app).post(analyze).send({}).expect(400);
  await request(app)
    .post(analyze)
    .send({ ...payload, socket: 'bad room' })
    .expect(400);
  await request(app)
    .post(analyze)
    .send({ ...payload, save: '  ' })
    .expect(400);
  await request(app)
    .post(analyze)
    .send({ ...payload, head: '--help' })
    .expect(422);
  await request(app)
    .post(analyze)
    .send({ ...payload, simulation: { kind: 'file', path: 'unknown', name: 'unknown' } })
    .expect(422);
  await request(app)
    .post('/api/projects')
    .send({ location: 'https://untrusted.example/repo' })
    .expect(422);
  await request(app).get('/api/missing').expect(404);
}, 15000);
