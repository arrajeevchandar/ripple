import { rm } from 'node:fs/promises';
import express from 'express';
import { randomUUID } from 'node:crypto';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { analyze, InputError } from './analysis';
import { connect, project, revision, snapshot, type Repository, git, githubOptions } from './git';
import type { Report, Snapshot } from '../shared/model';
import { demo } from './demo';

const compareInput = z.object({
  base: z.string().min(1),
  head: z.string().min(1),
  socket: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .optional(),
  simulation: z
    .object({
      path: z.string().min(1),
      kind: z.enum(['route', 'export', 'response', 'schema', 'env', 'file']),
      name: z.string().min(1),
      rename: z.string().trim().min(1).max(180).optional(),
    })
    .optional(),
  save: z.string().trim().min(1).max(100).optional(),
});
export async function api(
  db: Db,
  notify: (id: string, step: string) => void = () => {},
  root?: string,
) {
  const projects = db.collection<Repository>('repositories');
  const snapshots = db.collection<Snapshot & { project: string; format?: number }>('snapshots');
  const reports = db.collection<Report>('reports');
  const sample = await demo(root);
  await Promise.all([
    projects.createIndex({ id: 1 }, { unique: true }),
    projects.createIndex({ location: 1 }, { unique: true }),
    snapshots.createIndex({ project: 1, sha: 1 }, { unique: true }),
    reports.createIndex({ project: 1, date: -1 }),
  ]);
  await projects.updateOne({ id: sample.id }, { $set: sample }, { upsert: true });
  async function getRepo(id: string) {
    const repo = await projects.findOne({ id });
    if (!repo) throw new InputError('Repository not found.');
    return repo;
  }
  async function load(repo: Repository, sha: string) {
    const filter = { project: repo.id, sha };
    const cached = await snapshots.findOne(filter);
    if (cached?.format === 2) return cached;
    const value = await snapshot(repo, sha);
    await snapshots.updateOne(filter, { $set: { ...value, format: 2 } }, { upsert: true });
    return value;
  }
  const router = express.Router();
  router.use(express.json({ limit: '16kb' }));
  router.get('/projects', async (_req, res) => {
    res.json(
      await projects
        .find({}, { projection: { dir: 0, _id: 0 } })
        .sort({ sample: -1, _id: 1 })
        .toArray(),
    );
  });
  router.post('/projects', async (req, res) => {
    const { location, useGitHubCLI } = z
      .object({
        location: z.string().trim().min(1).max(500),
        useGitHubCLI: z.boolean().default(false),
      })
      .parse(req.body);
    const existing = await projects.findOne({ location });
    if (existing) {
      res.json(await project(existing));
      return;
    }
    const repo = await connect(location, randomUUID(), useGitHubCLI);
    let data;
    try {
      data = await project(repo);
      await snapshot(repo, await revision(repo, 'HEAD'));
    } catch (error) {
      if (location.startsWith('https://')) await rm(repo.dir, { recursive: true, force: true });
      throw error;
    }
    try {
      await projects.insertOne({ ...repo });
    } catch (error) {
      if (
        location.startsWith('https://') &&
        error instanceof Error &&
        'code' in error &&
        error.code === 11000
      )
        await rm(repo.dir, { recursive: true, force: true });
      throw error;
    }
    res.status(201).json(data);
  });
  router.get('/projects/:id', async (req, res) => {
    res.json(await project(await getRepo(req.params.id)));
  });
  router.post('/projects/:id/refresh', async (req, res) => {
    res.json(await project(await getRepo(req.params.id), true));
  });
  router.post('/projects/:id/analyze', async (req, res) => {
    const body = compareInput.parse(req.body);
    const repo = await getRepo(req.params.id);
    function progress(message: string) {
      if (body.socket) notify(body.socket, message);
    }
    async function resolveRef(ref: string) {
      const pr = /^#([1-9]\d{0,8})$/.exec(ref);
      if (pr) {
        if (!repo.location.startsWith('https://'))
          throw new InputError('PR numbers require an imported GitHub URL.');
        const target = 'refs/ripple/pr/' + pr[1];
        await git(repo.dir, [
          ...githubOptions(repo.useGitHubCLI),
          'fetch',
          '--depth=1',
          'origin',
          '+refs/pull/' + pr[1] + '/head:' + target,
        ]);
        return revision(repo, target);
      }
      return revision(repo, ref);
    }
    progress('Resolving Git revisions');
    const head = await resolveRef(body.head);
    const base = body.simulation || body.base === body.head ? head : await resolveRef(body.base);
    progress('Reading source snapshots');
    const before = await load(repo, base);
    const after = base === head ? before : await load(repo, head);
    progress('Resolving dependencies');
    const analysis = analyze(before, after, body.simulation);
    if (body.save) {
      const report = {
        id: randomUUID(),
        date: new Date().toISOString(),
        project: repo.id,
        title: body.save,
        analysis,
      };
      await reports.insertOne(report, { ignoreUndefined: true });
      res.status(201).json(report);
      return;
    }
    res.json(analysis);
  });
  router.get('/projects/:id/source', async (req, res) => {
    const { sha, path } = z
      .object({ sha: z.string().regex(/^[a-f0-9]{40,64}$/), path: z.string().min(1) })
      .parse(req.query);
    const cached = await snapshots.findOne(
      { project: req.params.id, sha },
      { projection: { files: { $elemMatch: { path } } } },
    );
    if (!cached) {
      res.status(404).json({ error: 'Snapshot unavailable. Analyze the revision first.' });
      return;
    }
    res.json({ text: cached.files?.[0]?.text ?? '' });
  });
  router.get('/projects/:id/reports', async (req, res) => {
    res.json(
      await reports
        .find({ project: req.params.id }, { projection: { _id: 0, analysis: 0 } })
        .sort({ date: -1 })
        .toArray(),
    );
  });
  router.get('/reports/:id', async (req, res) => {
    const doc = await reports.findOne({ id: req.params.id });
    if (!doc) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    res.json(doc);
  });
  router.delete('/reports/:id', async (req, res) => {
    await reports.deleteOne({ id: req.params.id });
    res.status(204).end();
  });
  router.use((_req, res) => {
    res.status(404).json({ error: 'Unknown API endpoint.' });
  });
  const errors: express.ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof z.ZodError || err instanceof SyntaxError || err.status === 413) {
      res.status(400).json({ error: 'Invalid request. Check the fields and try again.' });
      return;
    }
    if (err instanceof InputError) {
      res.status(422).json({ error: err.message });
      return;
    }
    if (err.code === 11000) {
      res.status(409).json({ error: 'Already saved. Refresh and try again.' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Operation failed. Check MongoDB and the Ripple server log.' });
  };
  router.use(errors);
  return router;
}
