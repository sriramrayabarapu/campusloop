# CampusLoop: The Lost & Found Detective

Campuses, events, and public venues record lost and found items separately. CampusLoop connects those reports, asks the claimant about private identifying details, and coordinates collection at a staffed pickup point. The Cloud Run edition extends the existing CampusLoop theme and direct finder-response flow. It runs independently of the private Sites deployment and does not copy its reports.

## Run the demo

Requires Node 24 and npm.

```sh
npm ci
npm test
npm start
```

Open `http://localhost:8080`. The first visit seeds eight fictional reports in a private browser session with its own SQLite board. Start in **Lost reporter**, open **Activity**, and review the headphones match. Use **yellow star**, **silver crescent**, and **red** for the seeded questions. Close the match and switch to **Finder** in the **Demo role** selector. Approve and propose pickup. Switch back to **Lost reporter**, accept a time, and confirm collection. The timeline records each stage. Use `STAFF_TOKEN` in a local `.env` to enable the staff page. Never reuse real identifying details in the public demo.

`make run`, `make test`, and `make deploy` wrap the npm commands.

## Architecture and data

```mermaid
flowchart LR
  UI[Browser] --> API[Node HTTP API]
  API --> O[Workflow orchestrator]
  O --> I[Intake]
  O --> M[Matching]
  O --> V[Verification]
  O --> N[Notifications]
  O --> R[Recovery]
  I & M & V --> G[Gemini API when configured]
  O --> D[(SQLite or Firestore)]
  I --> P[(Local disk or Cloud Storage)]
```

`app/agents/` isolates classifier, comparison, verification, notification, and pickup responsibilities. Prompts in `app/prompts/` are versioned. `app/models.mjs` validates intake and files, and `app/api/` validates commands and builds audience-specific views. The vanilla UI is in `app/static/`. Cloud Run uses this code path. The existing `worker/` and `dist/` retain the private Sites build and tests.

The repository stores reports, matches, notifications, rate-limit counters, and append-only audit records. Photos are stored separately under random keys. The matching key is the lost report ID joined to the found report ID, so retried processing cannot insert the same pair twice. Neither answers nor raw private data are written to the audit log. SQLite uses transactions and Firestore uses per-board transactions with a revision lock and individual record documents.

### API

| Route | Purpose |
| --- | --- |
| `GET /healthz`, `GET /api/config` | Read readiness and enabled configuration |
| `GET /api/reports`, `GET /api/reports/:id` | Paginated browse and participant-aware report details |
| `POST /api/reports`, `POST /api/reports/:id/edit` | Create or edit an eligible report and trigger comparisons |
| `GET /api/reports/:id/photo` | Read an authorized, sanitized image |
| `GET /api/activity`, `GET /api/matches/:id` | Paginated account activity, score evidence, and timeline |
| `POST /api/notifications/read` | Mark your alerts read |
| `POST /api/actions/:id/:action` | Answer, self-recover, propose, confirm, collect, review, or override |
| `GET /api/staff`, `POST /api/staff/sweep` | Token-protected review, simulated reminders, and expiry |

### Matching

Opposite types, compatible categories, adjacent geographic zones, and the interval from 24 hours before the loss through 30 days after are checked first. Free-text locations are compared when coordinates are unavailable. The weighted average uses semantic similarity (32%), attributes (28%), image similarity (19%), exponential time decay (10%), and haversine location proximity (11%). Unavailable signals are omitted and weights renormalized. Candidates above the threshold are sorted and up to three receive a Gemini final evaluation. When available, the final score blends 75% signal score with 25% Gemini judgment. Direct finder responses appear independently of the similarity threshold and are visible to the participants.

### Ownership and recovery

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> MATCH_PROPOSED
  MATCH_PROPOSED --> VERIFICATION_PENDING
  MATCH_PROPOSED --> VERIFIED: staff review
  VERIFICATION_PENDING --> VERIFIED
  VERIFICATION_PENDING --> LOCKED_OUT
  LOCKED_OUT --> VERIFIED: staff review
  LOCKED_OUT --> REJECTED
  VERIFIED --> HANDOVER_SCHEDULED
  HANDOVER_SCHEDULED --> RECOVERED
  MATCH_PROPOSED --> EXPIRED
  VERIFIED --> EXPIRED
```

Two correct answers with no contradictions are required. Skipped questions provide no evidence. Three failed tries send the match to staff. Reports with insufficient private clues also need staff review. Only the verified claimant and finder see the proposed staffed pickup plan. The finder proposes the plan, the claimant accepts a window, and the claimant confirms collection. The staff sweep endpoint triggers a reminder once per pending match and expires stale reports.

### Security and privacy

The API enforces signed sessions or verified Firebase ID tokens, checks participant roles before access, and requires same-origin mutations. Uploads validate type and magic bytes, enforce 5 MB and decoder pixel limits, and are re-encoded without EXIF. Gemini prompts treat all inputs as untrusted, use structured output, and constrain results before writing data. Recognized contact information and identifiers are removed from public text. Photos with suspected sensitive content or unavailable vision screening stay restricted to their owner. Staff access requires a separate token plus the normal session. A public Cloud Run URL does not enable unauthenticated access to a Firebase campus board.

## Google services used and why

- **Gemini API** extracts item attributes and sensitivity flags from text and images, embeds summaries, evaluates top-ranked pairs, drafts neutral prompts, and grades paraphrases. Without a key, CampusLoop uses deterministic matching and normalized answer checks.
- **Cloud Run** runs the non-root Node container, listens on `PORT`, and exposes `/healthz`.
- **Firestore** supplies durable shared records and transaction isolation when `USE_FIRESTORE=true`.
- **Cloud Storage** stores sanitized images in a private bucket if `GCS_BUCKET` is set. Access is mediated by the application.
- **Firebase Authentication** verifies Google sign-in tokens when `FIREBASE_WEB_CONFIG` is supplied. Public demo sessions use a signed, same-site cookie and fictional personas instead.
- **Secret Manager** can inject `GEMINI_API_KEY`, `STAFF_TOKEN`, and `SESSION_SECRET` without placing them in Git. The Google SDKs use the Cloud Run service identity through Application Default Credentials.

## Deploy to Cloud Run

With an authenticated Google Cloud CLI and an existing project with billing and Cloud Run/Cloud Build enabled:

```sh
gcloud config set project YOUR_PROJECT_ID
npm run deploy
```

The command deploys a public, credential-free demo in `us-central1`. To select another region, pass the region to `gcloud run deploy` directly. To enable the shared campus board, provision Firestore, a private Cloud Storage bucket, and Firebase Google sign-in. Grant the runtime service account only the requisite database, bucket, authentication, and runtime secret access. Use the standard Firebase auth domain and add the Cloud Run domain to the Firebase authorized domains. Configure non-secret settings with an ignored env-vars file and secret names with Cloud Run secret bindings.

```sh
gcloud run deploy campusloop --source . --allow-unauthenticated --region us-central1 \
  --env-vars-file cloud-env.yaml \
  --set-secrets GEMINI_API_KEY=campusloop-gemini:latest,STAFF_TOKEN=campusloop-staff:latest,SESSION_SECRET=campusloop-session:latest
```

Set `GOOGLE_CLOUD_PROJECT`, `USE_FIRESTORE=true`, `GCS_BUCKET`, and `FIREBASE_WEB_CONFIG` in the environment file. Optional model IDs, `PUBLIC_ORIGIN`, and local settings are listed in `.env.example`. Keep the bucket private. For a local container smoke test, use `docker build -t campusloop .` and `docker run --rm -p 8080:8080 campusloop`.

Google references: [Gemini documentation](https://ai.google.dev/gemini-api/docs), [Cloud Run source deployment](https://docs.cloud.google.com/run/docs/quickstarts/build-and-deploy/deploy-nodejs-service), [Cloud Run service identity](https://docs.cloud.google.com/run/docs/securing/service-identity), [Firebase Admin setup](https://firebase.google.com/docs/admin/setup).

## Deploy the demo on Vercel

Import this repository from GitHub. Select **Container**, leave the root at `./`, and keep the build, output, and install overrides off so Vercel uses the root Dockerfile. Add `PORT=8080` and `DEPLOY_TARGET=vercel` under Environment Variables, then deploy and check `/healthz`. The demo uses temporary container storage. For stable session signatures across instances, set a private, randomly generated `SESSION_SECRET` in Vercel. Durable reports and photos require Firestore and Cloud Storage. Vercel demo uploads are limited to 3 MB per photo to fit the request limit.

## Known limits

- Cloud Run SQLite demo data is temporary and resets with instance replacement. Use the Google storage configuration for persistent campus data.
- The database layout targets a small campus pilot. The board is capped at 250 reports, Firestore transactions read the board, and the match process runs inline with report submission. Larger deployments should use scoped queries and background jobs.
- The in-app notification center works without an email provider. Log-only delivery is the default. Set `SENDGRID_API_KEY`, `NOTIFICATION_FROM`, and `PUBLIC_ORIGIN` with Firebase enabled to send generic alerts to verified account emails. Automatic runs of the staff sweep require a scheduler.
- PII removal is best effort. Vision screening is restricted by model availability and can miss details. Review flags before allowing sensitive data on real campus boards.
- Gemini uses the REST API in the existing Node stack. API calls are mocked in tests. Cloud credentials are required to verify the live Google integrations. No formal WCAG conformance assessment has been performed.
