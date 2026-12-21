import express from 'express';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { MongoClient } from 'mongodb';
import { Server } from 'socket.io';
import { api } from './api';

const port = Number(process.env.PORT || 4173);
const app = express();
const server = createServer(app);
const local = (host?: string) => !!host && ['localhost', '127.0.0.1'].includes(host.split(':')[0]);
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (
    !local(req.headers.host) ||
    (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) ||
    req.headers['sec-fetch-site'] === 'cross-site'
  ) {
    res.status(403).json({ error: 'Use Ripple from its local address.' });
    return;
  }
  next();
});
const io = new Server(server, {
  allowRequest: (req, cb) =>
    cb(
      null,
      local(req.headers.host) &&
        (!req.headers.origin || req.headers.origin === 'http://' + req.headers.host),
    ),
});
const client = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/ripple', {
  serverSelectionTimeoutMS: 5000,
});
try {
  await client.connect();
  app.use('/api', await api(client.db(), (id, step) => io.to(id).emit('progress', step)));
  if (process.argv.includes('--dev')) {
    const { createServer: createVite } = await import('vite');
    const vite = await createVite({
      server: {
        middlewareMode: true,
        hmr: { server },
        fs: { deny: ['.env*', '**/.git/**', '**/.ripple/**'] },
      },
    });
    app.use(vite.middlewares);
  } else app.use(express.static(resolve('dist')));
  server.listen(port, '127.0.0.1', () => console.log('Ripple ready at http://127.0.0.1:' + port));
} catch (error) {
  console.error(
    'Startup failed. Verify local MongoDB, Git and the project directory.',
    error instanceof Error ? error.message : '',
  );
  await client.close();
  process.exit(1);
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    io.close();
    await client.close();
    process.exit();
  });
