---
name: leaseos-source-usage
description: Look up a LeaseOS external data source's recorded licence decision and attribution for inspection, commercial operations, redistribution, or an offline package.
---

Use the source key from the registry and the intended use. The supported intents are `inspect`, `operational_decision`, `redistribute`, and `offline_package`.

For a deployed registry, call the Secretary tool `read.sourceUsage` under the `source_licence_lookup` task with `sourceKey` and `intent`. Its backing query is `sourceRegistry.usage`. Use the signed-in caller's permissions. If access is refused, report that the deployed decision is unavailable.

For a question about the repository defaults, run this from the LeaseOS root with the project dependencies installed:

```sh
pnpm exec tsx .agents/skills/leaseos-source-usage/scripts/lookup.ts tc_vehicle_recalls offline_package
```

Report the source key, intent, and `decision.permitted` with its reason or required attribution. Identify whether the answer comes from a deployed row or a repository seed. A reviewer can change the deployed row. The integration state describes commercial licensing. A live fetch also needs registry approval, and a route or safety decision needs current, fit-for-purpose evidence. Include any source caveat or share-alike obligation relevant to the question.
