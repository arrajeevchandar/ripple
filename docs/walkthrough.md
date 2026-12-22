# From a one-line diff to a release decision

[Back to Ripple](../README.md) · [Run locally](../README.md#run-locally) · [View the graph](impact.png) · [View the deployment matrix](migration.png)

A customer leaves a checkout tab open. While they're away, the server starts sending `customerId` where it used to send `userId`. Would the old tab still find the customer when they return?

## Reproduce it in 90 seconds

| Time | Action | What to check |
| --- | --- | --- |
| 0–15 s | Select **orbit-store** and compare `main` → `feat/customer-id`. | One source changed. The inspector shows the removed response property. |
| 15–30 s | Select `useCheckout.js` and open its source. | The hook still reads `user.userId`. Cart and Checkout both depend on that hook. |
| 30–45 s | Open **Test impact**. | Checkout, orders and profile are suggested. Their shared request helper is a dependency, not a fourth suite. |
| 45–65 s | Change the target to `fix/consumers`. Open **Release plan**. | Both matching versions pass the modeled checks. The two mixed versions have three conflicts each. |
| 65–90 s | Run `npm run demo:test` from the project root. | The command exercises both rollout orders and a temporary API that serves both keys. Save the comparison and reopen it under **Reports**. |

## Check the recommendation

The definitive question for the example is whether each hook returns the fixture's customer ID, `'42'`. The [verification script](../server/demo-check.ts) selects three test files using the graph. It writes only the bundled [storefront fixture](../server/demo.ts) to a temporary directory and runs the actual hooks and handler with Node's test runner. The fixture replaces the network transport with an in-process adapter. The test never runs code from a repository you import.

| Client reads | API returns | Predicted conflicting callers | Failing suites |
| --- | --- | ---: | ---: |
| `userId` | `userId` | 0 | 0/3 |
| `userId` | `customerId` | 3 | 3/3 |
| `customerId` | `userId` | 3 | 3/3 |
| `customerId` | `customerId` | 0 | 0/3 |
| `userId` | Both keys | 0 | 0/3 |
| `customerId` | Both keys | 0 | 0/3 |

The two mixed deployments return `undefined`. The temporary response lets both generations read the same ID. Ship both keys, migrate readers, confirm the old readers have retired, then remove `userId`. These counts agree because each fixture hook has one test. Real projects can have many tests per caller or none at all.

## Trace one request through the stack

```mermaid
flowchart LR
    UI["React comparison"] -->|POST /analyze| API["Express + Zod"]
    API -->|Resolve refs| Git["Git"]
    API -->|Project and SHA| DB[("MongoDB")]
    Git -->|Blobs on cache miss| DB
    API -->|Two snapshots| Parse["Source parsers"]
    Parse --> Graph["Impact and version checks"]
    Graph -->|Analysis JSON| UI
    API -. Progress events .-> UI
```

1. [React](../client/main.tsx) sends the base and target refs to [Express](../server/api.ts). The API validates the request with Zod. Socket.IO reports progress separately from the HTTP response.
2. [Git](../server/git.ts) resolves both names to commit IDs. The server uses the project ID and commit ID as a cache key. A cache miss reads the files in a batch, without switching branches.
3. [Babel](../server/parse.ts) turns JS and TS into syntax trees. A literal `fetch('/api/users/me')` matches the Express route by method and path. That connects the hook and handler without an import between them. [parse5 and PostCSS](../server/web.ts) supply HTML and CSS links.
4. [The analyzer](../server/analysis.ts) collects changed paths and contract findings. It combines links from both revisions so that removing a provider does not erase all evidence of the callers that relied on it.
5. Each stored link points from consumer to provider. Starting at the changed provider, a breadth-first traversal follows the reverse links to consumers. A visited map stops cycles and retains a shortest path. Once the graph is built, traversal takes linear time in the reachable files and links, plus matching findings for direct callers.
6. [React Flow](../client/Graph.tsx) displays the impact direction. The [inspector](../client/Inspector.tsx) fetches source for the selected path. The [release view](../client/Views.tsx) checks old and new callers against both provider versions.
7. **Save report** sends the resolved commit IDs and optional simulation back to Express. The server computes the result and stores a named document. Reopening reads that document. Deleting the report keeps the cached source available for other comparisons.

## Four questions to test your understanding

<details>
<summary>Why can the graph show eight affected files and only three conflicts?</summary>

Three hooks directly read the missing property. Five screens depend on those hooks. A dependency path shows possible impact, while a conflict describes a specific missing contract. Test files and helpers are counted separately.

</details>

<details>
<summary>Why can a changed HTML page have zero affected files?</summary>

An HTML page may load a script and a stylesheet. Those are its providers. Changing the page does not by itself change either provider. In the opposite direction, changing a stylesheet can affect every page that loads it.

</details>

<details>
<summary>What happens when a large file crosses the analysis budget?</summary>

If either snapshot skips a path, Ripple excludes that path from both sides of the comparison. This avoids a false deletion or addition. The Partial indicator shows that coverage is incomplete. A future version could store blobs separately and let users select a smaller subgraph.

</details>

<details>
<summary>How could a valid change still be flagged?</summary>

The parser records response keys and property reads at file scope. A hook might also read `userId` from local state unrelated to the HTTP response. That can produce a false positive. Check the indicated line and run the relevant regression test. Tracking the origin of individual values would improve precision.

</details>

## Verify a claim independently

With Ripple running, execute the following in PowerShell.

```powershell
$body = @{ base = 'main'; head = 'fix/consumers' } | ConvertTo-Json
$result = Invoke-RestMethod -Method Post -ContentType 'application/json' -Body $body -Uri 'http://127.0.0.1:4173/api/projects/orbit/analyze'
$result.versions.oldNew | Select-Object from, to, names
$result.versions.newOld | Select-Object from, to, names
$result.versions.newNew.Count
```

Old clients miss `userId`. New clients on the old API miss `customerId`. The final line should print zero. Compare the returned paths with the clickable conflicts in [Release plan](migration.png).

For isolated tests, run `npm test`. The [API tests](../tests/api.test.ts) create a temporary Git repository and a uniquely named MongoDB database. They cover concurrent reads, rejected imports, cache reuse and report persistence. The [analyzer tests](../tests/analysis.test.ts) work with small in-memory snapshots so that an edge case can be reproduced without a network request.
