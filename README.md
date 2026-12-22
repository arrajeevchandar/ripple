# Ripple

**What breaks if this change ships first?** Ripple is a local MERN application for reviewing changes across JavaScript and TypeScript repositories. It connects a Git diff to the code that depends on it, suggests regression tests, and checks what happens when clients and servers deploy at different times.

In the included storefront, a developer renames a single JSON field. The Git diff spans one file. Three hooks still read the old field, and five screens depend on those hooks. Ripple follows those connections from the API to the UI.

![Ripple displaying the affected hooks and screens beside the response diff](docs/impact.png)

[90-second walkthrough](docs/walkthrough.md) · [Setup](#run-locally) · [Tests](#verify-the-results) · [Code0 development log](#ai-development-experience) · [Dark theme](docs/dark.png) · [Phone layout](docs/mobile.png)

**Quick verification.** With Node.js installed, run `npm ci` and `npm run demo:test` from the cloned repository. The command compares Ripple's predictions with actual Node test results across six client and API combinations. This check runs without MongoDB or a running web server.

## Run locally

Install Node.js 22.14 or later with npm, Git 2.30 or later, and MongoDB Community Server. Start the local MongoDB service. Development was tested on Windows with MongoDB 8. Use a separate database for Ripple.

```sh
git clone https://github.com/arrajeevchandar/ripple.git
cd ripple
npm ci
npm run build
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The server creates the sample Git history, collections and indexes at startup. The first launch takes a few seconds. No seed command, GitHub account, API key or AI service is required.

For development, stop the production server with Ctrl+C and run `npm run dev`. Vite serves the React client through the same Express server. Restart the server after changing backend code.

| Optional environment variable | Default | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/ripple` | MongoDB connection including the database name |
| `PORT` | `4173` | Local HTTP port |
| `RIPPLE_URL` | `http://127.0.0.1:4173` | Browser test target |
| `BROWSER_CHANNEL` | `chrome` | Installed browser for the browser tests, also supports `msedge` |

Set overrides in the shell before launching, for example `$env:PORT = '4180'` in PowerShell or `export PORT=4180` in a POSIX shell. If startup fails, check that `git --version` works, MongoDB is accepting connections at the configured address and the port is free.

## Try the storefront

1. **Inspect the change.** Ripple opens the built-in `orbit-store` repository on `main` → `feat/customer-id`. Select `users.js` and open **View full diff**. The `GET /api/users/me` response now returns `customerId`.
2. **Follow a reader.** Select `useCheckout.js` and inspect its source. It still reads `user.userId`. Follow its links to Cart and Checkout. The default graph shows one changed file and eight affected application files. Test helpers are hidden from this count.
3. **Check the prediction.** Open **Test impact** for the three suggested suites. Run `npm run demo:test` in another terminal to reproduce the failure and recovery. Open [Release plan](docs/release.png) to see which callers are missing a field.
4. **Try the fix.** Click the revision pair, keep `main` as the base, select `fix/consumers` as the target and click **Compare**. Reopen **Release plan**. The updated clients work with the updated API. Both mixed deployments still fail the static checks. A browser tab left open through a deployment could keep calling the new API with old client code.
5. **Plan a safe transition.** Return both field names for one release, migrate the readers, then remove the old name once those readers have retired. Use **Save report** to keep the analysis in MongoDB or **Export JSON** to download it.

![After the migration, only the mixed versions have conflicts](docs/migration.png)

### Explore another change

- **Add repository** accepts an absolute path to a local Git root or a `https://github.com/owner/repo` URL. Ripple compares HEAD with the first parent of the most recent supported source change, skipping documentation-only commits. When there is no usable parent, it opens HEAD for exploration. The tab remembers the selected project on reload.
- **Private GitHub projects** require an existing [GitHub CLI](https://cli.github.com/) sign-in with read access. Check `gh auth status` and select **Use GitHub CLI** when adding the URL. Ripple uses the CLI credential helper only for that project's GitHub operations, including refresh and PR fetches. It stores the choice in MongoDB and keeps credentials out of the repository URL. A local checkout works without the CLI.
- **Compare revisions** accepts branch names, commit IDs and revisions such as `HEAD~2`. For a GitHub import, enter a pull request number such as `#42` to fetch its head. You choose the comparison base.
- **History** opens a single commit or compares it against the current target. Search across hidden files, toggle test visibility, drag nodes and double-click to inspect source.
- **Simulate change** removes a file or removes or renames a detected contract in memory. It evaluates the target revision against the proposed edit. Exit to return to the comparison. Simulation leaves the Git working tree untouched.
- **Reports** reopens saved results by revision, even if a branch advances. Deleting a report requires confirmation.

## Architecture

| Area | Implementation |
| --- | --- |
| [Client](client) | React 19 and TypeScript, React Flow with Dagre for graph layout, a lazily loaded Monaco diff editor, responsive CSS and locally bundled fonts |
| [HTTP and events](server/index.ts) | Node.js, Express 5, Zod request validation, Socket.IO progress events and Vite during development |
| [Repository reader](server/git.ts) | Git subprocesses with argument arrays and timeouts. `ls-tree` enumerates eligible blobs and `cat-file --batch` reads them without changing the checkout. |
| [Parser](server/parse.ts) | Babel syntax trees for JS, JSX, TS and TSX. Extracts relative imports, re-exports, CommonJS references, routes, HTTP calls, response fields, schema keys, exported function parameters and environment reads. |
| [Web dependencies](server/web.ts) | parse5 reads local scripts and stylesheet links from HTML. PostCSS follows CSS imports. Inline scripts and dynamically created elements are outside this analysis. |
| [Analyzer](server/analysis.ts) | Compares contracts, walks dependencies, computes version conflicts and applies hypothetical edits to a copy of the graph |
| [Persistence](server/api.ts) | Official MongoDB Node driver. `repositories` stores project locations, `snapshots` caches source by project and commit SHA, and `reports` stores named results indexed by project and date. |
| [Shared types](shared/model.ts) | Request and result data structures shared by the client and server |

### How Ripple reaches a conclusion

The parser records links from callers to providers. For example, a hook that calls `fetch('/api/users/me')` links to a matching Express handler even without a JavaScript import between them. Ripple compares the old and new contracts, then follows links in reverse from every changed file. The graph displays this direction so the affected callers appear to the right.

The traversal uses a breadth-first queue and a visited map. Each reachable file gets a shortest explanation path, and cycles terminate. Once the adjacency list is built, the traversal visits each reachable vertex and edge once, with additional work to match findings at the changed files. Combining links from both versions preserves evidence when an endpoint or import disappears.

The **release matrix** checks each version's callers against each version's providers. It looks for missing files, imported names, HTTP routes and inferred JSON properties. A missing target contract triggers high risk. Incomplete parsing raises a warning. Mixed-version conflicts flag rollout risk. A possible rename is reported when a removed symbol has a single newly introduced candidate of the same kind in its file.

### API

All endpoints use the `/api` prefix. Analyze a revision pair directly with the following request.

```sh
curl -X POST http://127.0.0.1:4173/api/projects/orbit/analyze \
  -H "Content-Type: application/json" \
  -d '{"base":"main","head":"feat/customer-id"}'
```

| Method | Path | Result |
| --- | --- | --- |
| GET / POST | `/projects` | List projects or register a `location`. Optional boolean `useGitHubCLI` defaults to false. A repeated location returns the existing project. |
| GET | `/projects/:id` | Branches and recent commits |
| POST | `/projects/:id/refresh` | Refresh Git metadata and fetch GitHub branches |
| POST | `/projects/:id/analyze` | Send `base` and `head`, optionally `simulation`, `socket` or a `save` title. Returns an analysis or a saved report with HTTP 201. |
| GET | `/projects/:id/source?sha=…&path=…` | Source for a cached revision |
| GET | `/projects/:id/reports` | Report summaries, newest first |
| GET / DELETE | `/reports/:id` | Read a report or delete it with HTTP 204 |

Invalid bodies return 400. Unknown endpoints and missing reports return 404. Invalid revisions and unsupported inputs return 422. Duplicate writes can return 409. Unexpected failures produce a generic 500 response and a server log entry.

## Verify the results

| Command | What it checks |
| --- | --- |
| `npm run build` | Strict TypeScript checks and a Vite production build |
| `npm test` | Eleven analyzer and file selection tests and seven API tests using Vitest, Supertest, real Git and MongoDB. Requires permission to create and drop a uniquely named `ripple_test_*` database. |
| `npm run demo:test` | Checks test selection on the single-file break and the completed migration, then executes three suites across six combinations in a temporary directory |
| `npm run test:browser` | With the app running and Chrome installed, exercises the graph, diff, simulation, invalid revision recovery, test selection, release comparisons, download, report persistence and deletion, theme, mobile layout and history |

The demo verifier checks **18 outcomes**. The six executions across the two mixed deployments must fail with a missing ID. The twelve executions with matching versions or an API that serves both keys must pass. An unexpected result fails the verifier. See the [results and reproducible API check](docs/walkthrough.md#check-the-recommendation). Only the bundled [fixture](server/demo.ts) runs. Ripple does not run tests or install dependencies from imported code.

The API tests check concurrent snapshot caching, duplicate imports, unsupported repositories, invalid inputs and an exact save/read round trip. The browser suite also checks that no graph cards overlap at a 390-pixel viewport. Set `RIPPLE_SCREENSHOTS=1` in the shell to regenerate the images in `docs/` during the browser run.

Set `RIPPLE_TEST_REPOSITORY` to a GitHub URL or absolute Git path to exercise import, refresh and tab reload in the browser suite. For a private GitHub test, also set `RIPPLE_TEST_GH=1`. The test registers the project in the running workspace. Use a dedicated test workspace if necessary.

## AI development experience

[Code0 for VS Code](https://marketplace.visualstudio.com/items?itemName=frigga.code0) v2.3.6 was used for repository inspection and code review through its Git Tree, Diff and Blame views. Codex assisted with implementation, debugging and test automation. The Code0 activities below used the extension's Git features. No Code0 model or chat output was used.

| Development activity | How Code0 helped | Independent check and outcome |
| --- | --- | --- |
| Check the scope of a real comparison | Git Tree showed nine files in [the backend change](https://github.com/arrajeevchandar/ripple/compare/707b790...5484069), including `tsconfig.json`. | Compared `git diff --name-only 707b790 5484069` with Ripple's API on the public repository. Eight JS/TS files matched. The Changes page now lists all supported formats, including HTML and CSS. |
| Review API validation | The committed diff of [server/api.ts](https://github.com/arrajeevchandar/ripple/blob/5484069/server/api.ts) exposed the comparison input schema and the order of repository registration. | Constrained socket IDs and validated HEAD before insertion. Supertest checks invalid IDs and refs. An empty Git commit returns 422 and leaves zero project records. |
| Trace an inflated test count | Git Tree and Blame located the directory-based test classification in [the earlier parser](https://github.com/arrajeevchandar/ripple/blob/5484069/server/parse.ts#L30). | The UI counted four suites while only three were runnable. Split helpers from test files, added a regression case for `tests/request.js` and verified three suites in Chrome and the demo runner. |
| Review MongoDB serialization | Refreshed the working tree in Code0 and inspected the report insertion diff with `ignoreUndefined`. | A round-trip test exposed omitted properties coming back as `null`. The [fix](https://github.com/arrajeevchandar/ripple/commit/40b61211f47b402a65c4ede2ab40969ea5816275) preserves the original JSON shape. The reopened and freshly saved analyses now compare equal. |
| Protect the single-file demo during a test refactor | Code0 Diff showed that the new verifier selected tests from the completed migration. The [original version](https://github.com/arrajeevchandar/ripple/blob/5e3470a/server/demo-check.ts) selected tests from the API-only break. Changing all the hooks could hide a missed HTTP link. | The [revised verifier](server/demo-check.ts) checks all three direct field references, then verifies that the API-only break and migration both select the checkout, orders and profile suites. All six client and provider combinations matched the expected runtime behavior. |

## Scope and limitations

- **Local use only.** The server binds to IPv4 loopback and checks request origins. It has no user authentication or tenant isolation. Keep it off public networks. Use trusted local repositories. MongoDB retains imported source snapshots and project paths. GitHub clones live under `.ripple/`. Deleting a report leaves the source cache intact.
- **Committed sources only.** Ripple reads JS, TS, HTML and CSS and skips common generated directories. History lists up to 80 commits. GitHub clones use depth 40, omit tags and require network access. Each Git command has a 60-second timeout.
- **Partial analysis.** Each revision uses one MongoDB document. To limit memory, parsing work and graph layout cost, Ripple takes up to 600 supported files in Git tree order with a 512 KiB per-file and 6 MiB total budget. Larger projects open with a **Partial** indicator when at least one source fits. Open the indicator for details. If a path is skipped on either side, the comparison excludes it on both sides to avoid false deletions. Changes outside this selection can be missed.
- **Static analysis has gaps.** Runtime-generated paths, path aliases, router mounting prefixes, external packages, complex re-exports and indirect data flows can escape detection. Property reads and response keys are inferred at file scope. Unrelated fields can create false positives. Check analysis notes and confirm findings against the source.
- **Release guidance is advisory.** Test paths show graph connectivity. They cannot establish assertion coverage. The matrix does not model deployment infrastructure, database migrations or runtime semantics. Simulation changes one contract at a time and leaves callers unchanged. Run the relevant tests and verify mixed deployments in staging.
