# CampusLoop recovery scenarios

CampusLoop stores shared reports in Sites D1 and uses the signed-in Sites account to identify each reporter. Existing reports from the earlier browser-only demo are separate from the shared board. The published Site retains its configured access policy.

## Run the workflow

Use two authorized accounts and fictional item details.

| Case | Action | Expected result |
| --- | --- | --- |
| Search | Submit an olive canvas backpack, then search for `rucksack student union` | Matching records appear with optional category and status filters |
| Lost report first | Report an olive rucksack at Student Union. From a second account, report a matching found backpack later that day | Both accounts see a ranked match in My activity |
| Found report first | Submit the same reports in the opposite order | The same match appears when the second report is submitted |
| Respond to a specific lost report | From another signed-in account, open the report, select I found this item, and send details | The reporter sees a private finder response even if automatic similarity is low |
| Conflicting evidence | Try an earlier found date or a different category | The pair is excluded |
| No photo | Leave the photo field blank | Matching still uses descriptions, item names, locations, dates, and times |
| Similar photos | Attach similar images to both reports | Their visual color signatures can increase the score |
| Ownership challenge | Open the match from the lost reporter’s activity and try an incorrect answer | The claim remains open and pickup stays locked |
| Verified ownership | Answer the finder’s question correctly | Only the claimant sees a handoff code. Both participants see pickup pending |
| Handoff | As the finder, confirm the code shared at collection | The found report becomes Collected and the linked lost report becomes Recovered |
| Self-recovery | As the lost reporter, select I found it myself | That report closes and no longer matches new finds |

## Implementation and checks

Run `node --test tests/recovery.test.cjs` with Node 24. The integration suite runs the Worker against SQLite with D1-compatible queries and exercises separate accounts. Run `node worker/build.mjs` to build the deployable Worker.

The matcher uses terminology normalization and a reproducible similarity score. For photos, it compares downsampled RGB signatures. The website refreshes in-app match notifications while open. It uses finder-provided ownership questions and a server-checked handoff code. Matching, notifications, verification, and pickup are coordinated application stages. This implementation has no external vision model, independent LLM agents, email, SMS, or institutional desk integration.
