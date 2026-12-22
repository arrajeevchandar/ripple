import { mkdir, writeFile, readFile, rename, mkdtemp } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { dataPath, gitText, type Repository } from './git';

const features = [
  ['checkout', 'Checkout', 'Cart'],
  ['profile', 'Account', 'Settings'],
  ['orders', 'OrderHistory'],
];
type CustomerField = 'userId' | 'customerId';
export function storefront(
  field: CustomerField | CustomerField[],
  consumer: CustomerField = 'userId',
) {
  const fields = Array.isArray(field) ? field : [field];
  const files: Record<string, string> = {
    'package.json': '{"type":"module","name":"orbit-store","private":true}\n',
    'api/users.js': `import { lookup } from '../services/accounts.js'

export function register(app) {
  app.get('/api/users/me', (request, response) => {
    const user = lookup(request)
    return response.json({
      ${fields.map((name) => name + ': user.id,').join('\n      ')}
      name: user.name,
    })
  })
}
`,
    'services/accounts.js': `export function lookup(request) {
  return request.user
}
`,
    'tests/request.js': `import { register } from '../api/users.js'

export function start() {
  register({
    get(path, handle) {
      globalThis.fetch = async url => {
        if (url !== path) throw Error('Route mismatch')
        return handle({ user: { id: '42', name: 'Sam' } }, {
          json: data => ({ json: async () => data })
        })
      }
    }
  })
}
`,
  };
  for (const [area, ...pages] of features) {
    const hook = 'use' + area[0].toUpperCase() + area.slice(1);
    files['hooks/' + hook + '.js'] = `export async function ${hook}() {
  const response = await fetch('/api/users/me')
  const user = await response.json()
  return user.${consumer}
}
`;
    for (const page of pages)
      files['views/' + page + '.jsx'] = `import { ${hook} } from '../hooks/${hook}.js'

export async function ${page}() {
  const id = await ${hook}()
  return <section data-user={id}>${page}</section>
}
`;
    files['tests/' + area + '.test.js'] = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './request.js'
import { ${hook} } from '../hooks/${hook}.js'

test('${area} resolves the current customer', async () => {
  start()
  assert.equal(await ${hook}(), '42')
})
`;
  }
  for (const area of [
    'products',
    'reviews',
    'payments',
    'shipping',
    'discounts',
    'inventory',
    'returns',
    'search',
  ]) {
    files['services/' + area + '.js'] =
      `export const list = records => records.filter(item => item.active)\n`;
    files['api/' + area + '.js'] = `import { list } from '../services/${area}.js'
export function register(router) {
  router.get('/api/${area}', (req, res) => res.json({ records: list(req.records) }))
}
`;
    files['client/' + area + '.js'] = `export async function load() {
  const res = await fetch('/api/${area}')
  return (await res.json()).records
}
`;
  }
  return files;
}
export async function materialize(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    const filename = join(dir, path);
    await mkdir(dirname(filename), { recursive: true });
    await writeFile(filename, text);
  }
}
export async function demo(root = dataPath): Promise<Repository> {
  const dir = join(root, 'orbit-v1');
  const repo = {
    dir,
    id: 'orbit',
    name: 'orbit-store',
    location: 'Built-in Git example',
    sample: true,
  };
  await mkdir(root, { recursive: true });
  if (await readFile(join(dir, '.git/HEAD'), 'utf8').catch(() => null)) return repo;
  const temp = await mkdtemp(join(root, 'seed-'));
  const run = (...args: string[]) => gitText(temp, ...args);
  await run('init', '-b', 'main');
  async function commit(message: string) {
    await run('add', '.');
    await run(
      '-c',
      'user.name=Ripple',
      '-c',
      'user.email=demo@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      message,
    );
  }
  const original = storefront('userId');
  await materialize(
    temp,
    Object.fromEntries(
      Object.entries(original).filter(([p]) => !p.includes('views/') && !p.startsWith('tests/')),
    ),
  );
  await commit('Set up storefront routes and clients');
  await materialize(temp, original);
  await commit('Connect customer views and regression tests');
  await run('switch', '-c', 'feat/customer-id');
  await materialize(temp, storefront('customerId'));
  await commit('Rename userId to customerId in the user response');
  await run('switch', '-c', 'fix/consumers');
  await materialize(temp, storefront('customerId', 'customerId'));
  await commit('Migrate all consumers to customerId');
  await run('switch', 'main');
  await rename(temp, dir);
  return repo;
}
