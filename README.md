# sitesync

A command-line tool for working on websites hosted on an FTP/SFTP server in real time.

For a short walkthrough in Spanish, see [tutorial.md](tutorial.md).

## Mission

Editing a site directly on an FTP server is slow: every change means saving, uploading, and reloading the remote page to see the result. **sitesync** removes that loop. You pull a site once, preview every change instantly in a local live-reload server, and push only the files that actually changed.

## Environments

Two environments ship configured out of the box, matching the FileZilla entries:

| Environment | Host | Protocol | Site folders live in |
|---|---|---|---|
| `live` | `pdx-ftp-prd-001.ari.network` | FTP over explicit TLS | `/WebSites` |
| `stage` | `pdx-ftp-stg-001.ari.network` | FTP over explicit TLS | `/stage` |

Both are verified against the real servers.

Every command takes the **site name**. The environment is not repeated on each
call: it comes from where the site already is.

```powershell
sitesync init fedtraining1          # a new site: stage, unless you say otherwise
sitesync init fedtraining1 --live   # from production
sitesync dev fedtraining1           # already downloaded, so it knows which one
```

Each environment keeps its own local copy, so stage and live never mix:

```
sites/
├── stage/fedtraining1/
└── live/fedtraining1/
```

If the same site is downloaded from both, the commands stop and ask for
`--stage` or `--live` instead of guessing. `SITESYNC_DEFAULT_ENV` changes which
one a brand-new site defaults to.

## What it does

| Command | What it does |
|---|---|
| `init <site>` | Downloads the site into `sites/<environment>/<site>`. If it is already there it stops and points at `pull`, so a download never silently overwrites your work. |
| `dev <site>` | Serves the local copy (default `http://127.0.0.1:3000`), opens it in Chrome, and shows your changes as you save. Markup, styles and images are patched into the page in place, without reloading it; only a change that needs one (a `.js` file, a deleted page) reloads, and even then the scroll position is kept. Nothing is ever uploaded: towards the server `dev` is read-only. |
| `upload <site>` | Uploads the files you edited: everything that changed since the last sync, new files and folders included, and nothing that is generated. When `.less` files are going up it compiles them first as a check and refuses to upload if they do not compile. Uploading to `live` always asks for confirmation. |
| `pull <site>` | Compares the site against the server, lists what changed there, and downloads it after a Y/n. `--check` only reports. |
| `status [site]` | Lists the sites you have downloaded, whether the shared platform LESS is there, and how each environment is configured. |
| `platform` | Downloads the platform LESS (`/src/less` on the live account) into `sites/_platform/less`, which `custom.less` imports. Run it once after installing; later runs only fetch what changed. |

## Installation

Requires Node.js 22.18 or later.

```powershell
cd sitesync
npm install
copy .env.example .env
```

The tool is written in TypeScript and runs **without a build step**: Node strips
the types itself, so the global `sitesync` command and `npm run dev`,
`npm run pull` and the rest all execute `src/*.ts` directly. Whatever you just
edited is what runs on the next command, with nothing to compile in between and
nothing to refresh afterwards.

`npm run dev` goes one further and runs under `node --watch`: change any file in
`src/` and the dev server restarts itself on the same port, so a change to
sitesync is live as soon as you save it.

`npm run build` compiles `dist/` and is only there in case this is ever
published to a registry, where shipping sources is not the done thing. Nothing
in day-to-day use reads `dist/`.

Then open `.env` and fill in your user and password. The hosts are already filled in, so usually this is all you need:

```ini
SITESYNC_USER=jorge.linan
SITESYNC_PASSWORD=your_password
```

`.env` holds your credentials and is listed in `.gitignore`. Do not commit it.

### The short `sitesync` command

`npm link` registers the CLI globally, so `sitesync` works from any folder:

```powershell
npm link
```

It writes `sitesync.cmd` into npm's global folder (`npm prefix -g`, normally `%APPDATA%\npm` on Windows), which the Node.js installer already puts on `PATH` — no environment variable needs to be created by hand. Check it from somewhere else:

```powershell
cd C:\; sitesync status
```

If PowerShell answers `The term 'sitesync' is not recognized`, that folder is missing from `PATH`. Add it for the current user (no admin rights needed), then reopen the shell:

```powershell
[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';' + (npm prefix -g), 'User')
```

Without `npm link`, `node src/cli.ts <command>` does exactly the same, but only from the project folder. That is the form the tool prints in its own hints, because it works on any machine. To remove the link: `npm unlink -g sitesync`.

### .env reference

| Variable | Description |
|---|---|
| `SITESYNC_USER`, `SITESYNC_PASSWORD` | User and password used by both environments |
| `LIVE_USER`, `LIVE_PASSWORD` | Override the credentials for `live` only |
| `STAGE_USER`, `STAGE_PASSWORD` | Override the credentials for `stage` only |
| `LIVE_HOST`, `STAGE_HOST` | Server addresses |
| `LIVE_PORT`, `STAGE_PORT` | Port (21 for FTP/FTPS, 22 for SFTP) |
| `LIVE_PROTOCOL`, `STAGE_PROTOCOL` | `ftps` (FTP with explicit TLS), `ftp` (no encryption) or `sftp` (over SSH) |
| `LIVE_REMOTE_ROOT`, `STAGE_REMOTE_ROOT` | Server directory that holds the site folders |
| `SITESYNC_LOCAL_ROOT` | Local directory where sites are stored (default `sites`) |
| `SITESYNC_DEFAULT_ENV` | Environment used for a site that is not downloaded yet (default `stage`) |
| `SITESYNC_PREVIEW_URL`, `STAGE_PREVIEW_URL`, `LIVE_PREVIEW_URL` | Published site the preview falls back to; `{site}` is replaced with the site name (stage default: `https://{site}.clients.dealerspike.net`, live: none) |
| `SITESYNC_ENDPOINTS_URL`, `STAGE_ENDPOINTS_URL`, `LIVE_ENDPOINTS_URL` | Site publishing the simulator endpoints that answer the backend-only blocks (default `https://fedtraining1.clients.dealerspike.net`) |
| `SITESYNC_PLATFORM_ENV` | Environment the platform LESS is downloaded from (default `live`; stage has no `/src`) |
| `SITESYNC_PLATFORM_REMOTE` | Remote folder holding the platform LESS (default `/src/less`) |
| `SITESYNC_DEV_PORT` | Port for the local dev server (default `3000`) |
| `SITESYNC_BUILD_COMMAND` | Optional command run before uploading, e.g. `npm run build` |
| `SITESYNC_IGNORE` | Comma-separated names that are never downloaded, uploaded, or watched |
| `SITESYNC_PRIVATE_KEY` | Path to an SSH private key, used instead of a password (SFTP only) |
| `SITESYNC_CA_FILE`, `LIVE_CA_FILE`, `STAGE_CA_FILE` | Path to a `.pem` with extra certificate authorities to trust (see below) |
| `SITESYNC_REJECT_UNAUTHORIZED` | Set to `false` to stop verifying the server's TLS certificate (last resort) |

An environment variable set in the terminal wins over the same key in `.env`, which is handy for a one-off run.

A legacy `config.json` is still read if present, but `.env` overrides it.

### Remote paths

`remoteRoot` is the directory that contains the site folders. Both defaults were checked against the servers: `/stage` on stage (988 folders) and `/WebSites` on live (3114 folders). The two servers do **not** have the same layout, and a site that exists on stage is not necessarily on live. Adjust `STAGE_REMOTE_ROOT` or `LIVE_REMOTE_ROOT` in `.env` if that ever changes.

### TLS: the internal certificate authority

The servers present a certificate issued by an internal authority (`OFFLINECA-ROOT-CA` → `ari-LVROCA01-CA` → `lvrosca01.ari.network Intermedate CA`). That authority is not in Node's bundled list; Node only finds it by reading the Windows certificate store, which it does from version 22.15 on, and only while that behaviour is enabled.

When a Node process does **not** read the Windows store, every connection fails with:

```
unable to get local issuer certificate
```

That is reproducible on demand: `node --no-use-system-ca` drops Node from 308 trusted authorities to its own 118 and the error appears every single time. The same thing happens with a Node older than 22.15, or with `NODE_OPTIONS=--use-openssl-ca` set in a shell profile.

So the chain is shipped with the tool instead of depending on that: `ca/ari-ca.pem` holds the root and the intermediates (exported from the Windows store), and `.env` points at it with `SITESYNC_CA_FILE=ca/ari-ca.pem`. They are **added** to whatever Node already trusts, never replacing it, so public certificates keep working. With that in place the connection succeeds even with the Windows store switched off.

The file holds only public certificates — no keys — and is safe to commit.

To regenerate it (if the authority is renewed, or on another machine):

```powershell
mkdir ca; Get-ChildItem Cert:\LocalMachine\Root, Cert:\LocalMachine\CA | Where-Object { $_.Subject -match 'OFFLINECA-ROOT-CA|LVROCA01|lvrosca01' } | ForEach-Object { "-----BEGIN CERTIFICATE-----"; [Convert]::ToBase64String($_.RawData, 'InsertLineBreaks'); "-----END CERTIFICATE-----" } | Set-Content ca\ari-ca.pem -Encoding ascii
```

To check what a given shell does, run this where the error appears:

```powershell
node -v; (Get-Command node).Source; "NODE_OPTIONS=[$env:NODE_OPTIONS]"; node -p "require('node:tls').getCACertificates('default').length"
```

Around 118 authorities means the Windows store is not being read; a version below 22.15 means that Node cannot read it at all.

`STAGE_REJECT_UNAUTHORIZED=false` remains as a last resort, but it stops verifying the certificate altogether and should not be needed.

## Usage

```powershell
# 0. Once, so the LESS can compile
sitesync platform

# 1. Download a site
sitesync init fedtraining1

# 2. Work on it: serves it locally and opens Chrome
sitesync dev fedtraining1

# 3. Upload only what you changed
sitesync upload fedtraining1

# 4. Check it against the server whenever you come back to it
sitesync pull fedtraining1
```

The site name is required on all four: nothing is remembered between calls, so a
command never acts on a site you were not naming. Which environment it talks to
is printed as the first line of every command:

```
Site: stage/fedtraining1   (stage (testing))
```

Without `npm link` (see [the short `sitesync` command](#the-short-sitesync-command)) the same commands are `node src/cli.ts init fedtraining1`, from the project folder.

Two sites can be served at once: the second `dev` finds port 3000 busy and moves
to 3001. `--port` picks one, and `--no-open` leaves the browser alone.

### Checking a site against the server

`pull` never overwrites blindly. It lists what the server changed and waits for an answer:

```
Folder fedtraining1 already exists locally, but the server has changes:
  1 new file(s):
   - nuevo.js
  2 outdated file(s):
   - index.html
   - css/main.css

  ⚠ 1 of those are files you edited locally and have not uploaded.
    Updating will overwrite your local changes in:
   - index.html

Do you want to update them? (Y/n)
```

Press Enter (or `Y`) to download only those files; `N` leaves the local folder untouched. If nothing changed, it says `Up to date with the server`.

Only the files it actually downloads are re-recorded in the manifest, so a file you edited locally and have not uploaded yet is still pending for `upload` afterwards.

| Flag | Effect |
|---|---|
| `-y`, `--yes` | Answers `Y` automatically, for scripts |
| `-n`, `--check` | Reports what changed and downloads nothing |
| `--force` (on `init`) | Downloads the whole site again from zero |

## How it works

- **init** downloads the site and writes two files inside it: `.sitesync-manifest.json`, a SHA-1 hash of every file as it was on the server, and `.sitesync-remote.json`, the size and date of every remote file at that moment. Comparing the server against `.sitesync-remote.json` is how it later knows what is outdated; comparing the local file against `.sitesync-manifest.json` is how it knows you edited it yourself.
- **pull** lists the files the server changed, marks the ones you also edited locally, and downloads only what you accept. It re-records just those files, so pending local edits stay pending for `upload`.
- **dev** answers the ASP calls that only a server could run with the simulator endpoints (`SITESYNC_ENDPOINTS_URL`): `txtRetriever("page","key")` with `snippet-html.asp`, `RenderFeatured(...)` with `inventory-json.asp` (rebuilding the carousel markup the server emits so the site's own CSS styles it), and `GetSlideShowResponsive("name")` with `slideshow-html.asp`. Relative paths inside a fragment are left alone when the data comes from the site being previewed, so local images win, and made absolute when it comes from another site, where those paths do not exist locally. It also injects the empty `.dvSIZECONTROL` and `.device-*` divs the platform measures the viewport with, which come from the undownloaded `/src` includes; without them the carousel builds slides of one card instead of four. Responses are cached for a minute and nothing is written to the local folder.
- **dev** also falls back to the published site (`SITESYNC_PREVIEW_URL`) for anything the local folder cannot answer: the shared `/src` assets, CDN images, and the `*-json.asp` / `*-html.asp` endpoints, which need the database. A local file always wins, so your edits are what you see; an `.asp` requested by `fetch` is always proxied, because only the real server can run it. The request carries no cookies or session, just `Accept`.
- **dev** compiles `less/custom.less` with Less 4 at startup and again on every `.less` save, then tells the browser to swap its own stylesheets: the new sheet is inserted next to the old one and the old one is removed once the new one has loaded, so there is no unstyled flash and the scroll position survives. A save announces itself to the page immediately (a badge) and the new CSS lands about 1.2 s later, which is what a full platform compile costs here. There is little left to win: 1.08 s of that is `less.render` itself, and turning minification off changes nothing measurable. The result is written to the internal `.sitesync-preview.css` and served where the page asks for `/styles/styles.css`; the site's own `styles/styles.css` is never written, so a dev session leaves nothing to upload. Compilation uses `math: 'always'`, because the platform divides with `/` outside parentheses and will not compile under Less 4's default. A compile error is reported in the console and in an overlay at the bottom of the page, and the previous CSS stays in place.
- **dev** serves the local folder over HTTP and watches it for changes. A small
  script injected into each HTML page listens to a Server-Sent Events stream and
  applies the change in place: a `.css` save swaps the stylesheet links, an image
  save swaps that image's `src`, and a page or include save patches the markup
  into the live DOM. Measured in a real browser on a real site, from save to
  pixels: **24 to 33 ms** (median 31) for markup, 7 to 14 ms for styles and
  images. Only `.less` has to wait for the compile.
- **dev patches the markup instead of reloading**, which is what makes an edit
  feel instant on a 4800 px page. It works by diffing the HTML the server built
  *before* the save against the HTML it builds *after*: that difference is what
  you changed, with none of the noise the page's own JavaScript adds. Diffing
  against the live DOM would not work — on these sites DS-Carousel clones
  slides, multislider adds classes and `stdlib.js` injects divs at the top of
  `<body>`, so the live DOM differs from the server's output by ~50 nodes from
  the moment it loads. The client then replaces the smallest subtree that
  changed, and **only if that subtree in the live page is still byte-identical
  to what the server sent**. If it is not, a plugin owns that part of the page
  and the client falls back to a full reload instead of corrupting it; the
  console says which element and why. Elements are located by tag, `id` and
  classes rather than by position, because `stdlib.js`'s injected divs shift
  every index in `<body>` by six. A change that brings a `<script>` always
  reloads, since markup inserted this way does not execute scripts.
- **Any reload keeps your scroll position** (through `sessionStorage`), so even
  the fallback path does not throw you back to the top of the page.
- **Editor and sync temp files are ignored** (`.swp`, `.tmp`, `~`, `sedXXXXXX`,
  `4913`). Each of them used to force a full page reload for nothing, which is
  easy to hit in a OneDrive-synced folder or with an editor that saves by
  writing a temp file and renaming it.
- **dev prints its URL as `127.0.0.1`, not `localhost`.** It listens on IPv4
  only, while `localhost` here resolves to `::1` first, where nothing answers and
  nothing refuses either, so a client can sit through its own happy-eyeballs
  timer before retrying over IPv4. How much that costs depends entirely on the
  client: `curl` paid 209 ms per connection against 0.9 ms via `127.0.0.1`, but
  Chrome connects in about 2 ms either way, because it races both families. So
  this is insurance for command-line clients, not a speed-up for the browser.
  Before sending a page `dev` resolves the Classic ASP `<!--#include-->` directives (`file=` relative to the page, `virtual="/..."` relative to the site root) and strips `<% %>` blocks, because the `<head>` with the stylesheet links lives in an include, not in the page itself.
- **upload** never sends the compiled CSS: the platform rebuilds `styles/styles.css` on the server a few minutes after a `.less` arrives (measured on fedtraining4: LESS at 17:47 GMT, a rebuilt 889 KB CSS with a BOM at 17:51 GMT, where ours is 760 KB minified), so uploading ours only fights that build. When `.less` files are part of the upload it compiles them as a check first and aborts if they do not compile. It then compares each local file's hash with the manifest and uploads only new or modified files. If `SITESYNC_BUILD_COMMAND` is set, it runs first. The manifest is updated after every upload, so an interrupted upload resumes where it stopped, and the remote index is refreshed for the uploaded files so the next `pull` does not report them as changed on the server.

## Tests

```powershell
npm test
```

132 tests on `node:test`, no server and no `.env` needed: they set their own
environment variables and work in temporary folders. They cover the pure logic
(environment and site-name resolution, hashing and change detection, include
resolution and `<% %>` stripping, the endpoint shims, the CA bundle) and two
things that are easier to get wrong than to read: the LESS compiler, which runs
in a forked process and talks over IPC, and the dev server itself, which is
started on a throwaway site and driven over HTTP — including a real save that
travels through the watcher, the compiler and the live-reload stream, and the
in-place patching: that a page save asks for a patch rather than a reload, that
editor temp files ask for nothing at all, and that the injected client script
still parses, since it is one IIFE and a syntax error in it kills every live
update in silence.

What tests cannot cover is the server: `init`, `pull`, `upload` and `platform`
need FTPS credentials, so they are exercised by hand against a stage site.

## Project layout

```
sitesync/
├── src/                # TypeScript sources
│   ├── cli.ts          # command definitions (commander)
│   ├── types.ts        # shared types (Config, RemoteFile, TransferClient, ...)
│   ├── errors.ts       # pulls the message out of whatever a catch receives
│   ├── env.ts          # reads .env
│   ├── config.ts       # environments (live/stage), site and environment resolution
│   ├── transfer.ts     # FTP/FTPS (basic-ftp) and SFTP (ssh2-sftp-client)
│   ├── tlsca.ts        # adds the company CA to the TLS trust store
│   ├── manifest.ts     # file hashing, remote index, change detection
│   ├── prompt.ts       # Y/n questions
│   ├── sync.ts         # init and pull commands
│   ├── asp.ts          # resolves <!--#include--> and strips <% %> for the preview
│   ├── proxy.ts        # falls back to the published site for what is not local
│   ├── shims.ts        # answers backend-only ASP calls with the simulator endpoints
│   ├── styles.ts       # compiles less/custom.less for the preview
│   ├── less-compile.ts # the compiler itself, one process per compile
│   ├── platform.ts     # downloads the shared platform LESS
│   ├── dev.ts          # local server, live reload, file watcher (Fastify, chokidar)
│   └── upload.ts       # upload command
├── tests/              # node:test suites, run with npm test
├── dist/               # only for a hypothetical npm publish; nothing uses it day to day (git-ignored)
├── tsconfig.json       # strict; tsconfig.test.json extends it for the suites
├── .env.example
└── README.md
```

- **Each compile runs in its own short-lived process** (`src/less-compile.ts`), and that is deliberate. Compiling these sites builds a ~300 MB tree in memory; doing it repeatedly inside one long-lived process makes the fourth compile take 20 s instead of 1.3 s, because the garbage collector starts fighting for memory. A process per compile gives the OS the memory back every time, and keeps the dev server responsive while it compiles. Pre-starting the compiler to hide its ~0.5 s startup was tried and is much worse: a process that has been idle for half a minute takes ~58 s to compile what a freshly started one does in 1.5 s, because Windows trims its working set and faulting it back in (with the endpoint-security agent in the path) costs more than starting over.

## Known limitations

- **No server-side code.** `dev` assembles the page from its includes, so the stylesheets, the scripts and the markup are the same as on the server, but `<% %>` is not executed: the page title, the inventory, the promos and anything else that comes from the database are missing from the preview. It is faithful for CSS, LESS, JavaScript and layout, not for content.
- **Includes under `/src` are not downloaded.** These sites include shared platform files such as `/src/includes/layout/globalHeadStart.inc`, which live at the server root next to `/WebSites` and `/stage`, not inside the site folder. `dev` reports each one it could not find and assembles the page without it. They cannot be fetched over HTTP either (IIS answers 404 for `.inc`), and the stage FTP account has no `/src` at all: only the live account does.
- **The backend data is fedtraining1's.** The blocks that only the server can render are answered by the simulator endpoints on `fedtraining1`, so the featured inventory you see is its inventory, not the previewed site's: reference data for checking layout. Point `--endpoints` at a site that has the five endpoint files deployed to get its own.
- **The page title is still missing**, along with any other text the platform builds with `/src` functions that have no endpoint behind them.
- **The preview's CSS is not the server's CSS.** The platform's own build produces a different file from ours (about 560 VDP rules it has that today's sources no longer emit, a handful of newer ones it lacks, and a Google Fonts `@import` that is gone), so the preview is faithful enough to lay out against but not pixel-identical to production. The server's build is the one that ships.
- **No remote deletes.** Deleting a file locally does not remove it from the server, and a file deleted on the server stays in your local copy.
- **Plain-text credentials.** The password in `.env` is stored unencrypted.
- **Outdated detection relies on the server's dates.** If the server does not report a modification time, only the file size is compared, so a change that keeps the exact same size can go unnoticed. Use `--force` if you suspect that.
- **Some files are blocked by the server.** Wing FTP refuses to serve certain files (`web.config`, for one: `550 This file is banned on server!`). `init` reports them, skips them, and downloads the rest; they stay only on the server. It will not ask about them again unless they change there.
- **Only stage has been exercised end to end.** Download, outdated detection, the Y/n prompt, blocked-file handling, and upload (new file, changed file, and "no changes") were all verified against `pdx-ftp-stg-001`, uploads included. On `live` only the connection and the directory listing were checked — nothing has been written to production.
