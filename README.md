# Photo Diary

A self-hosted web app for building a **printed photo diary, one per year**, and a **wall calendar**. Each open spread of the diary has a photo on the left page and a Monday–Sunday weekly planner on the right, with front-matter pages, notes pages and a designed front and back cover. The server exports print-ready **A5 PDFs** (portrait or landscape) to take to a print shop, print double-sided and coil- or wire-bind. The wall calendar is a booklet printed on folded sheets and stapled in the fold, with a photo above each month.

It is built for a household: someone non-technical on a laptop and a phone, on the home network, who will write in the diary all year. **Clarity beats features** on every screen.

> Developed with the help of Claude Code, Anthropic's coding agent.

## What it does

**Making the diary**

- **My diaries:** create a diary for any year (2020–2100), portrait or landscape, duplicate it into a new year, archive it, or delete it (a 30-day recently-deleted bin brings it back).
- **Weeks:** week 1 is the Monday-start week containing the diary's first day, so every day of the year is covered. Each week has a photo page and a planner page, with seven equal day blocks and at least three free writing lines, in every theme.
- **Photos:** upload many at once from a phone or laptop. Photos are rotated, converted to sRGB and stored in four sizes. Drag the crop circle or fit the whole photo. The editor warns about heavy crops, the wrong orientation and low resolution.
- **Dates:** birthday lists (with optional photos), events per diary, ACT public holidays and school terms built in (school calendars are editable), daylight-saving notes, and a dates file to download or import.
- **Looks:** 16 theme presets, per-diary font overrides from the Google Fonts catalogue (served from the app's own server), 40 original vector stickers, and small round or square photos inside any day.
- **Covers and front matter:** front and back cover editors, a "belongs to" page, a birthdays and key-dates page and a year-at-a-glance spread.
- **Wall calendar:** twelve month spreads (photo above, month grid below), birthdays and school terms in the day boxes, A4 or A3 sheets, and a print file with the pages in the right order for folding and stapling.
- **History:** every save keeps a revision. A History panel shows earlier versions and brings any back; a restore is itself a new version.
- **Two devices, no silent overwrites:** edits carry a revision, and a stale save gets a clear "updated on another device" message with a **Reapply my change** button.

**Printing it**

- **Export** a **proof** (4, 6 or 8 pages, with an optional print-check spread), the **full** diary, or a **cover file** for card stock.
- **Check before printing** lists pages with no photo, cut-off or soft photos, text that does not fit, missing fonts and years with no holiday data.
- **Plan B:** a command-line tool builds a complete diary PDF from a folder of photos and a dates file, with no web app or database, using the same page and PDF code.

**People**

- Named accounts with their own passwords, named devices, and one admin who manages accounts.
- Diaries and photos have owners and can be shared as **Can look** or **Can edit**. **My gallery** keeps each person's photos in albums, and birthday and school-calendar lists can be shared and ticked per diary.
- Optional remote access through a Cloudflare tunnel, with Cloudflare Access in front, recovery by email code and an authenticator app as a second step.

## How it works

| Piece | Choice |
|---|---|
| Monorepo | npm workspaces: `packages/renderer`, `apps/web`, `apps/server` |
| Language and runtime | TypeScript (strict), Node 22 |
| Server | Fastify, SQLite (`better-sqlite3`), `sharp` for photos, `@napi-rs/canvas` and `pdf-lib` for PDFs |
| Web app | React 18, Vite, Zustand, plain mobile-first CSS |
| Tests | Vitest in every workspace; Playwright end-to-end against the built container |
| Container | One image on `node:22-bookworm-slim`, non-root, `PUID`/`PGID` support |

Key ideas:

- **One renderer.** The browser preview and the server's PDF export use the same drawing code (Canvas 2D, in millimetres), and one shared font engine measures, wraps and truncates all text, so what you see is what prints.
- **The server is the source of truth.** The database and photos live in one folder, `/data`, which is easy to back up. Browsers keep no lasting copy.
- **No offline mode.** If the server cannot be reached, the app shows a banner and goes read-only; there are no queued edits.
- **Sync by revision.** Conflicting edits are never merged silently.
- **Upgrades never risk the data.** The database is copied before any migration, migrations only go forward, and each one is tested against the previous release's database.
- **Print profile.** The first profile fits a print shop's bound-document service: no bleed, no trimming, a blank printer edge and a 15 mm binding margin. Photos run to the page edge on the three outer sides.

```
packages/renderer/   shared drawing code, calendar, page structure, themes, fonts, stickers
apps/server/         API, database, images, export jobs, backup, Plan B CLI
apps/web/            the React app
e2e/                 Playwright tests
scripts/             release and image helpers
```

## Run it

Needs Node 22 and, for the full stack, Docker. On Windows, use WSL2 and keep the repository in the Linux filesystem.

```bash
npm install
npm run dev          # web (Vite) + server (tsx watch)
npm run build        # build everything
npm test             # unit tests, all workspaces
npm run test:e2e     # Playwright against the built container
npm run lint
```

A local Docker stack with demo diaries (port 8088; its data folder `.devdata` is created on first run, and secrets go in a git-ignored `.env.dev`, see `.env.dev.example`):

```bash
npm run dev:phone    # build and start, load the demo diaries if the data folder is empty
npm run dev:down
```

Other tools: `npm run render` (draw pages to PNG), `npm run proof` (a demo proof PDF), `npm run build-diary` (Plan B), `npm run seed`, `npm run stickers`.

## Deploy it

`docker-compose.yml` is a production stack that pulls a released image. Set `PHOTO_DIARY_TAG`, `APP_PASSWORD` and `SESSION_SECRET` in the stack's environment (secrets are only ever read from environment variables), and mount a folder at `/data`. Images are built with `npm run release -- <version>`; rolling back means going back to the previous tag. The app is meant for a private network; if you put it on the internet, use a tunnel with an access gate in front, as the settings in `docker-compose.yml` describe.

## Safety

- **Secrets** come only from environment variables and are never committed.
- **No secure-context-only browser APIs**, because the app runs over plain HTTP on a home network.
- **Print rules are tested:** text stays inside the safe box, nothing is drawn into the binding margin, writing lines are print-safe, and a day never has fewer than three free lines.
- **Data rules:** a photo used by a diary cannot be deleted; a restore, import or reset always asks first and can be undone; holiday data is never guessed.
- **Only the admin** can back up or restore, and a restore replaces the accounts too.

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
