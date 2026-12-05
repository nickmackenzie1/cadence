# Cadence

A self-hosted to-do app with Work and Life spaces, running in Docker on the user's Synology NAS.
`docs/HANDOFF.md` has the user's rules and the open backlog. `docs/PLUGINS.md` covers the plugin and theme API.

## Rules (from the user, these override everything)
- **No Tailscale, no Cloudflare, no Let's Encrypt HTTP challenge.** The one way in from outside is **our own WireGuard
  VPN** (user, 2026-12-04; replaces the Cloudflare Tunnel + Access decision of 2026-12-02): wg-easy on the TV box, one
  router port (UDP 51820) forwarded to it, the Synology's DDNS name for the address. Desk's own port is never forwarded
  and nothing else may be reachable from the internet. Desk keeps its own password (`server/lib/house.js`); its
  Cloudflare Access check is unused now.
- **Secrets stay on the NAS only:** `.env`, `certs/`, `.mkcert-ca/`, `data/`. Never commit them or send them to the browser.
- **Every push gets a new release number:** run `npm run bump` (or `npm run bump minor` for a big batch) before committing.
- **Calm, anxiety-safe UI:** no alarming red, no countdown pressure, no badge counts. Use plain labels.
- **No emoji in the UI.** Use Lucide icons via `api.ui.icon(name)`. To add icons: `node scripts/build-icons.mjs /tmp/lu/package <names>`.
- **Themes:** the user lifted the theme rules (2026-11-18): any look, real logos, film and show themes. Claude itself still doesn't draw, copy or download copyrighted characters, stills, artwork or quotes, or redraw a logo; it shows logos from the brand's own site, credited free-licence photos (Wikimedia Commons) and images or sounds the user adds.
- **Look:** Desk is a room in the House. Its default look follows `docs/DESIGN.md` and `design/tokens.css` in `nickmackenzie1/lifesuite-hub`, delivered as a theme (the House theme). Never rewrite `core.css`'s base styles to restyle, and never change or remove an existing theme.
- When the user mentions an idea, add it to the bottom of `docs/HANDOFF.md`.

## Layout
- `public/core.js` + `core.css`: the app core (one IIFE). `public/plugins/*.js`: everything else, registered with
  `Cadence.registerPlugin({id, name, setup(api)})`. Themes: `CadenceThemes.register({...})`.
- `server.js` + `server/`: Node 22, no npm dependencies. Storage is `node:sqlite` (`server/lib/storage.js`).
  `server/lib/bundle.js` serves one `bundle.js` with only the enabled plugins (`ALWAYS` lists ones always included).
- `public/sw.js`: offline app shell. It never caches `/api/*`, login, or audio/video.
- Outbound fetches go through `safeFetch` (public hosts only).

## Deploy
Push to `main` → CI (Playwright) → if green, fast-forwarded to `stable` and tagged → the NAS `deploy.sh` follows `stable`
every 5 minutes. It test-builds first, rolls back if the new container isn't healthy, and recreates the container when
`.env` is edited by hand. The container starts as root only to check permissions, then runs as `node` (`entrypoint.sh`).
Check `deploy.log` on the NAS when something doesn't arrive.
Each promotion to `stable` also publishes the image as `ghcr.io/nickmackenzie1/cadence:stable` (and `:v<version>`), for
machines that pull instead of build (the TV box, via Arcane).

## Tests
- `npm run typecheck` (seconds, runs first in CI): plugin API misuse and undefined names, via `types/cadence.d.ts`.
  When you add to `makeApi()` in core.js, declare it there too.
- `npx playwright test` (about 5 minutes). Run single files while working: `npx playwright test tests/x.spec.mjs`.
- Each spec starts its own server on a free port with a temp `DATA_DIR`. Specs in one file share that server,
  so don't assume a fresh database (count what's there instead of hard-coding).
- Wait for async things with `expect.poll` or locator assertions, never a single read straight after an action.
- Docker Hub is blocked in the agent workspace, so image builds can't be tested here; the NAS precheck build catches failures.

## Commits
Commit to `main` with a one-line message saying what changed for the user. Keep reformatting in its own commit.
