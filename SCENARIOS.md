# CampusLoop demo scenarios

Use fictional items and ownership details. The live demo preserves reports and claims within the browser that created them.

| Scenario | Try it | Expected result |
| --- | --- | --- |
| Search by item or place | Search for `headphones library`, then select Found | The North Library headphones appear |
| Wording varies | Search for `rucksack` | The olive canvas backpack appears |
| No results | Search for an unlisted item | The empty state offers to clear search and filters |
| Lost report finds an existing item | Report lost black wireless headphones at North Library with a date on or before the sample's found date, within 30 days | The confirmation links to My activity, where the alert opens the found report |
| Found report matches an existing loss | Report a found olive canvas backpack at Student Union with a date on or after the sample's lost date, within 30 days | My activity shows the ranked match and opens the found report |
| Reports conflict | Try a different category or a found date before the lost date. For the same date, enter both times with the found time earlier | The pair is excluded |
| Photo unavailable | Submit a report without a photo | Text, location, and date still contribute to matching |
| Photo available | Use two similar photos of the same fictional item | Photo similarity can strengthen the score. It uses an image color grid and can miss different angles or lighting |
| Ownership check fails | Enter an incorrect answer | The claim stays open and pickup details stay hidden |
| Ownership check passes | Enter the expected answer for the found report | Pickup details appear. If you arrived from a match, the lost report also shows pickup pending |
| Pickup completed | Select Mark as collected | The found report closes and its linked lost report becomes Recovered |
| Owner finds the item independently | Open your own lost report and select I found it myself | The lost report moves to Recovered in My activity |

Run the regression checks with `node --test tests/recovery.test.cjs`.

## Deployment scope

The demo uses rule-based matching, in-app alerts, finder-written questions, and simulated desk pickup. Answer checks happen in the browser and serve as a demonstration. A shared campus deployment needs an authenticated database, protected photo storage, server-side ownership checks and staff review, notifications across user accounts, and real desk handoff records. Independent AI agents and model-based image understanding are outside this demo.
