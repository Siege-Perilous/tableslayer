---
name: web-data-patterns
description: Data-layer patterns for apps/web — apiFactory error semantics, mutationFactory/handleMutation, drizzle schema conventions, the Y.js/PartyServer realtime model (no save pipeline!), auth, R2 uploads, Stripe, email, env vars. Load when adding/changing API endpoints, queries/mutations, schema, realtime behavior, or server logic in apps/web.
---

# apps/web data & server patterns

> **Freshness**: last verified 2026-12-02 (SvelteKit 3).
> **SvelteKit 3 conventions**: import app code as `#lib/<path>.js` (explicit `.js` extension, `$lib` is gone); Kit config lives in `vite.config.ts` inside `sveltekit({...})` (no `svelte.config.js`); use `$app/env` (not `$app/environment`) and `$app/state` (not `$app/stores`); `redirect()` to an external URL needs `{ external: true }`.
> Authoritative deep-dives (verified current): `docs/yjs-sync-architecture.md`, `docs/undo-redo-architecture.md`, `docs/grid-system-architecture.md`, `docs/playwright-testing-guide.md`. Prefer them over re-deriving.
> Anchor files at the bottom — if one is missing/renamed, the code wins; update this skill.

## apiFactory (every /routes/api endpoint — CLAUDE.md C-5)

Defined in `apps/web/src/lib/factories/apiFactory.ts`. `apiFactory<Body>(handler, { validationSchema, …messages })` — zod-validates the JSON body, hands the handler `event & { body }`, JSON-serializes the return.

**Error semantics (load-bearing):**

- `throw new Error('Unauthorized')` — the **exact string** — → 401. This is the canonical auth-fail idiom inside handlers.
- `ZodError` → 400 with `errors: issues`.
- `AppError` (from `src/lib/errors.ts`) or plain `Error` → 400, message surfaced, **not** sent to Sentry.
- Anything else → 500 + `Sentry.captureException`.
- Response shape is always `{ success, status, message, errors? }` — `FormMutationError` on the client matches it.

Canonical endpoint (`src/routes/api/scenes/createScene/+server.ts`): build the schema from drizzle-zod exports (`insertSceneSchema.extend(...)`), auth-check with `await requirePartyRole(locals.user?.id, partyId)` (+ `requireGameSessionInParty` when the body carries a session id), delegate business logic to a `#lib/server/index.js` domain function.

**Exception:** the Stripe webhook (`api/stripe/webhook/+server.ts`) is a raw RequestHandler — it needs the raw body for signature verification. Internal endpoints (`/api/internal/*`) are token-guarded via `assertInternalRequest` (x-internal-token vs `INTERNAL_API_TOKEN`), no user session.

## Frontend queries/mutations (CLAUDE.md C-6)

All in `src/lib/queries/*.ts`, one file per domain. `mutationFactory` (`src/lib/factories/mutationFactory.ts`) wraps TanStack `createMutation`; two config forms: `{ endpoint, method }` (auto-fetch, throws the error JSON on `!ok`) or `{ mutationFn }` (custom work, e.g. R2 upload in `queries/file.ts`).

- **Invalidation default**: no `onSuccess` → `invalidateAll()` (full load re-run). Hooks pass `onSuccess: async () => { return; }` to **opt out** — required for realtime-doc flows so a doc write doesn't trigger a pointless reload (see `queries/scenes.ts`, `queries/gameSessions.ts`).
- Components wrap `mutation.mutateAsync` in `handleMutation({ mutation, formLoadingState, toastMessages, … })` (same file) for loading state + `addToast` feedback.
- Queries use TanStack `createQuery` directly (no factory) — see `createPartyLiveStateQuery` in `queries/realtimeActivity.ts`.

## Database (drizzle + Turso/libSQL)

- **One** app database. Schema: `src/lib/db/app/schema.ts` (~18 tables). Per-table convention: `sqliteTable` → `InsertX`/`SelectX` inferred types → `insertXSchema`/`selectXSchema`/`updateXSchema` via drizzle-zod, `.extend()`ed where needed.
- Timestamps: `integer({ mode: 'timestamp' })` = **Unix seconds** (CLAUDE.md D-5 — use `date -d @<ts>`). Booleans: `integer({ mode: 'boolean' })`. JSON: `text({ mode: 'json' }).$type<…>()`.
- Client (`src/lib/db/app/index.ts`): in production an **embedded replica** (`/app/data/turso_local.db`, syncInterval 30s) with remote fallback; dev is remote-only. Wrapped in `makeResilientClient` (`resilientClient.ts`) — a Proxy that reconnect-retries once on Hrana stream errors; transactions deliberately not retried (rationale: `spec/embedded-replica-stream-recovery.md`).
- Drizzle wraps driver errors in `DrizzleQueryError`; the SQLite detail is on `cause`, not the top-level message. Detect unique-constraint violations with `isUniqueConstraintError` (`dbErrors.ts`), never by string-matching `error.message`.
- Migrations live in `src/lib/db/app/migrations/`. **Never generate/run migrations or `pnpm run push`** — ask the user (CLAUDE.md D-3/D-4).

## Realtime (the biggest thing to internalize)

Full doc: `docs/yjs-sync-architecture.md` (current, trust it). The one-paragraph model:

PartyServer (Cloudflare Workers + Durable Objects, `apps/web/partyserver/`) + Y.js via `y-partyserver`. Two Y docs per session (`game-session` = scene content, `party` = party state; the activity/DB kind is still `'game_session'`). Client entry is `src/lib/realtime/SessionDocClient.svelte.ts`: reactive snapshot getters (pages never touch Y types), writes through origin-tagged writers, per-scene `Y.UndoManager`. The room (`partyserver/gameSession.ts`) hydrates from the DB lazily in `onStart`, keeps a chunked doc snapshot in DO storage (`docSnapshot.ts`, so Yjs item identity survives eviction and hibernation), and is the **only** writer of scene data back to the DB (y-partyserver `onSave`, debounced 2s/max 10s via `/api/internal/persistSession`; retries by alarm). Hibernation is on; never implement `webSocketMessage`/`webSocketClose`/`alarm` on the classes.

**Consequences when adding features:**

- **There is no save pipeline.** Do not add autosave, save buttons, or scene-update API mutations. Edits are doc writes; the room persists.
- Scene **create** still goes through `/api/scenes/createScene` (server computes alignment), then the client adds the row to the doc. Update/delete/reorder scenes = doc writes only (see the comment atop `queries/scenes.ts`).
- After any **direct DB write** to scene data (import, admin tooling), trigger a room `resync` (`requestGameSessionRoomResync` in `src/lib/server/realtime/`), or the live doc won't see it.
- **Write cadence is handled for you.** `queuePropertyUpdate` applies locally at once and flushes to the doc event-driven (`#lib/utils/propertyUpdateBroadcaster.ts`: 8ms leading-edge gate + trailing timer), and `SessionDocClient` coalesces remote rev bumps via `setTimeout(0)` so message backlogs drain into one rebuild. Do not bypass the broadcaster with per-event `client.write.*` calls in a gesture loop, and never schedule realtime send/receive work on `requestAnimationFrame` — rAF cadence is per-window (focus/occlusion/GPU contention) and makes sync smoothness depend on which window has scheduler priority.
- **Never write settings fields you didn't change.** The broadcaster writes field-level diffs (only fields mapped from queued paths — `sceneSettingsFieldsForPropPaths`). Writing a full settings object from local stageProps pushes stale copies of other clients' in-flight fields into the doc and rubber-bands their gestures. Same rule for any new direct `write.setSceneSettings` call: pass only the fields you actually changed.
- System writes that must not pollute user undo (e.g. thumbnails) go through `systemWrite`.

**Idle sleep** (Durable Objects bill while a room holds any socket — see spec/realtime-idle-sleep-and-usage.md):

- Both routes sleep their connections via `SleepController` (`src/lib/realtime/SleepController.svelte.ts`) driven by the pure reducer in `idlePolicy.ts` (`EDITOR_IDLE_POLICY` / `PLAY_IDLE_POLICY`). **Never hand-roll `client.connect()`/`disconnect()` from a page**; construct a controller, `bindClient`, pass `canSleep` for gestures, and `destroy` on unmount.
- `SessionDocClient` exposes `status` (real provider state), `synced`, `sleeping` (deliberate, flips before status), `onRemoteActivity`. `ready` latches so pages keep rendering while asleep.
- Two user endpoints under `api/party/`: `editorActivity` (editor ping, `editor_active` row) and `liveState` (DB-only poll for a sleeping playfield). Client side: `queries/realtimeActivity.ts` — `useEditorActivityMutation` (opts out of `invalidateAll`, silent errors) and `createPartyLiveStateQuery(partyId, enabled)` (poll pattern: `enabled` + `refetchInterval` + `refetchIntervalInBackground`, `staleTime: 0`, `gcTime: 0`, `retry: false`).

**Realtime activity** (`realtime_activity` table, usage on `/admin/usage`):

- Rooms batch `connect`/`close` (1 s) to `/api/internal/roomActivity` via `partyserver/roomActivity.ts`; never throws, never retries. Persist endpoints add `edit` / `party_state` rows. `src/lib/server/realtime/activity.ts` is the **only writer** (and the retention pruner, 90 days). The rollup (`activityRollup.ts`) is pure and tested; `usage.ts` joins metadata and is imported by path from the admin page only (not barrel-exported — see the Rolldown note under Turnstile). Optional Cloudflare gauge: `src/lib/server/cloudflare/` (`CLOUDFLARE_WORKERS_KEY` + `CLOUDFLARE_ACCOUNT_ID`, 10 min cache).
- Editor integration: `useEditorSession.svelte.ts` in `routes/(app)/[party]/[gameSession]/[[selectedScene]]/` (applies remote fog/annotation masks to the stage, idle thumbnail regen).

## Auth

Custom session-token auth (oslojs), not a library. `src/lib/server/auth.ts`: token in httpOnly `session` cookie; session id = SHA-256 of token; 30-day expiry, sliding renewal at 15 days. `hooks.server.ts` populates `locals.user`/`locals.session` (+ Sentry, prod-only).

- Page protection: the `(app)` route-group layout guard (`routes/(app)/+layout.server.ts` → redirect to /login). Everything under `(app)/` is authed.
- API protection: inline per-handler (`throw new Error('Unauthorized')`). Party-scoped endpoints use `await requirePartyRole(locals.user?.id, partyId, minimumRole)` from `lib/server/party/partyAccess.ts` (throws → 401, resolves to the user id). **Always `await` it** — `!isUserInParty(...)` without `await` is always false and silently skipped the check on 12 endpoints. When the body also carries a `gameSessionId`, add `await requireGameSessionInParty(gameSessionId, partyId)` so a caller can't pair their own party with someone else's session.
- Role defaults: `admin` for party settings, members, invites, billing and session create/update/delete; any member (viewers included — they edit scenes from the play route) for scene writes and scene/marker asset uploads; any member may remove themself.
- `apps/web/eslint.config.js` runs type-aware `no-floating-promises` / `no-misused-promises` on server files (`+server.ts`, `+*.server.ts`, `lib/server/**`, `hooks.server.ts`), so an un-awaited guard fails `pnpm run lint`.
- `updatePartySchema` and the `createParty` body are whitelists — never accept `plan`, `stripeCustomerId` or other billing columns from a client.
- Invite codes: emailed codes are stored as the bare SHA-256 and may auto-login the invited user on `/accept-invite`; codes from "Copy invite link" are stored with a `link:` prefix (`hashCopiedInviteCode`) and require a normal login. Never return a raw emailed code to a client.
- Uploads: `/api/file/generatePresignedWriteUrl` only signs keys that pass `canUserWriteFileKey` (`folder/<uuid>.<ext>`; scene/marker assets need membership of the owning party). The client sends `contentLength`; the server enforces `getMaxUploadBytes` (15MB, 100MB for video/GIF) and signs content-length and content-type into the URL (15-minute expiry), so the PUT must match both exactly.
- **User rows**: `passwordHash` and `googleId` never leave the server. Read users with `safeUserColumns` / type them as `SafeUser` (both in `schema.ts`); `locals.user`, `getUser`, `getUserByEmail` are already safe. Only `getUserCredentialsByEmail` (login) and `updateUser` read the hash. Never `db.select().from(usersTable)` into a response, and select only the columns a page needs for other users (see `getPartyMembers`).
- `updateUserSchema` is a whitelist (`name`, `email`, `avatarFileId`, `favoriteParty`, `googleId: null`). Never widen it to the full drizzle update schema — `role` and `emailVerified` live on the same row.

## Quick map: uploads, Stripe, email, env

- **Uploads (R2 via S3 API)**: client mutation → `POST /api/file/generatePresignedWriteUrl` → client PUTs blob to presigned URL → optional `/api/file/createFile` for a `filesTable` row. Throwaway assets (fog masks, thumbnails) skip the DB row and cache-bust via `incrementUrlVersion` (`src/lib/utils/fileVersion.ts`). Server: `src/lib/server/file/files.ts`.
- **Stripe**: `api/stripe/{checkout,customerPortal,webhook}`; price→plan via `STRIPE_PRICE_ID_*` envs; updates `partyTable` plan fields; gated by `isStripeEnabled()`.
- **Email (Cloudflare Email Sending, replaced Resend 2026-06)**: `src/lib/server/email/email.ts` → Cloudflare API, from `no-reply@tableslayer.com`. Dev redirects all mail to `DEV_EMAIL`; `ENV_NAME === 'preview'` skips sending.
- **Turnstile (bot check on signup)**: `src/lib/server/turnstile.ts` `verifyTurnstileToken()` (fails closed) — imported directly, NOT via the `#lib/server/index.js` barrel: a server module with a single endpoint consumer that is also barrel-re-exported makes Rolldown (Vite 8) inline it into the endpoint chunk with an extra `export { x as t }`, and SvelteKit's build fails with `Invalid export 't'`; gated by `isTurnstileEnabled()` (`TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`). Widget is `lib/components/Turnstile.svelte` (`appearance` prop: `always` outside production so it can be seen/tested, `interaction-only` in production); site key reaches the page via `signup/+page.server.ts`. CI preview uses Cloudflare's always-pass test keys.
- **Env**: `ENV_NAME ∈ production|preview|dev` drives behavior throughout. `PUBLIC_PARTYKIT_HOST` is the only public var. `CLOUDFLARE_WORKERS_KEY` (Account Analytics: Read) + `CLOUDFLARE_BILLING_CYCLE_START_DAY` are optional and only feed the admin usage gauge. See `.env-example` for the full list.
- Server business logic lives under `src/lib/server/<domain>/`, re-exported from `#lib/server/index.js` — endpoints import from there, not from deep paths.
- **Dev**: `pnpm run dev` runs vite (port 5174) + `wrangler dev` (1999) together; the worker reads no `.env`, its dev defaults live in code and `partyserver/wrangler.jsonc`. Gates: `pnpm run check` (includes `check:worker`: `wrangler types` + `tsc` for the worker), `pnpm run format-check`.

## Anchor files (freshness check)

- `apps/web/src/lib/factories/apiFactory.ts`
- `apps/web/src/lib/factories/mutationFactory.ts`
- `apps/web/src/lib/db/app/schema.ts` / `index.ts` / `resilientClient.ts` / `dbErrors.ts`
- `apps/web/src/lib/realtime/SessionDocClient.svelte.ts` / `docSchema.ts`
- `apps/web/src/lib/realtime/idlePolicy.ts` / `SleepController.svelte.ts`
- `apps/web/partyserver/gameSession.ts` / `docSnapshot.ts` / `roomActivity.ts` / `wrangler.jsonc`
- `apps/web/src/lib/server/realtime/activity.ts` / `activityRollup.ts` / `usage.ts`
- `apps/web/src/lib/server/auth.ts`, `apps/web/src/hooks.server.ts`
- `apps/web/src/routes/api/scenes/createScene/+server.ts` — canonical endpoint

## Keeping this skill current

If this document contradicts the code, trust the code and update this file in the same PR. Changes to factory signatures, the realtime persistence model, or auth flow must be reflected here (and in the relevant `/docs` file).
