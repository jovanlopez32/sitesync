# sitesync

A command-line tool for working on websites hosted on an FTP/SFTP server in real time.

For a short walkthrough of the three commands in Spanish, see [tutorial.md](tutorial.md).

## Mission

Editing a site directly on an FTP server is slow: every change means saving, uploading, and reloading the remote page to see the result. **sitesync** removes that loop. You pull a site once, preview every change instantly in a local live-reload server, and push only the files that actually changed.

## Environments

Two environments ship configured out of the box, matching the FileZilla entries:

| Environment | Host | Protocol | Site folders live in |
|---|---|---|---|
| `live` | `pdx-ftp-prd-001.ari.network` | FTP over explicit TLS | `/WebSites` |
| `stage` | `pdx-ftp-stg-001.ari.network` | FTP over explicit TLS | `/stage` |

Both are verified against the real servers.

Every command takes the environment as its first argument:

```powershell
node src/cli.js init stage fedtraining1
node src/cli.js init live  fedtraining1
```

Each environment keeps its own local copy, so stage and live never mix:

```
sites/
├── stage/fedtraining1/
└── live/fedtraining1/
```

## What it does

| Command | What it does |
|---|---|
| `init <live\|stage> <folder>` | Downloads a folder from that server. If it is already there, it checks what the server has changed and asks before updating. |
| `dev [env] [folder]` | Starts a local server (default `http://localhost:3000`) that reloads the browser whenever you save a file. CSS changes reload only the stylesheet. |
| `upload [env] [folder]` | Uploads only the files that changed since the last sync. Uploading to `live` always asks for confirmation. |
| `status` | Shows the active site and how each environment is configured. |

## Installation

Requires Node.js 18 or later.

```powershell
cd sitesync
npm install
copy .env.example .env
```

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

Without `npm link`, `node src/cli.js <command>` does exactly the same, but only from the project folder. That is the form the tool prints in its own hints, because it works on any machine. To remove the link: `npm unlink -g sitesync`.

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
# 1. Download a folder (it becomes the active site)
node src/cli.js init stage fedtraining1

# 2. Work live: open http://localhost:3000
node src/cli.js dev

# 3. Upload only what changed
node src/cli.js upload
```

`init` records the folder it just downloaded in `state.json` as the **active site**, and that is what `dev` and `upload` use when called with no arguments — so with several folders downloaded, a bare `dev` opens the one downloaded last; `status` prints which. Passing a folder overrides it for that run only, while re-running `init` on a folder you already have is what makes it active again:

```powershell
node src/cli.js dev stage              # stage, active folder
node src/cli.js upload otro-sitio      # active environment, another folder
node src/cli.js upload live fedtraining1
```

After `npm link` (see [the short `sitesync` command](#the-short-sitesync-command)) these same commands work as `sitesync init stage fedtraining1` from any directory.

### Running `init` on a folder you already have

`init` never overwrites blindly. It lists what the server changed and waits for an answer:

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

Press Enter (or `Y`) to download only those files; `N` leaves the local folder untouched. If nothing changed, it just says the folder is up to date.

| Flag | Effect |
|---|---|
| `-y`, `--yes` | Answers `Y` automatically, for scripts |
| `-f`, `--force` | Re-downloads everything without asking |

## How it works

- **init** downloads the folder and writes two files inside it: `.sitesync-manifest.json`, a SHA-1 hash of every file as it was on the server, and `.sitesync-remote.json`, the size and date of every remote file at that moment. Comparing the server against `.sitesync-remote.json` is how it later knows what is outdated; comparing the local file against `.sitesync-manifest.json` is how it knows you edited it yourself.
- **dev** serves the local folder over HTTP and watches it for changes. A small script injected into each HTML page listens to a Server-Sent Events stream and reloads the page, or only the stylesheets when a `.css` file changes.
- **upload** compares each local file's hash with the manifest and uploads only new or modified files. If `SITESYNC_BUILD_COMMAND` is set, it runs first. The manifest is updated after every upload, so an interrupted upload resumes where it stopped.

## Project layout

```
sitesync/
├── src/
│   ├── cli.js        # command definitions (commander)
│   ├── env.js        # reads .env
│   ├── config.js     # environments (live/stage), active-site state
│   ├── transfer.js   # FTP/FTPS (basic-ftp) and SFTP (ssh2-sftp-client)
│   ├── manifest.js   # file hashing, remote index, change detection
│   ├── prompt.js     # Y/n questions
│   ├── init.js       # init command
│   ├── dev.js        # local server, live reload, file watcher (Fastify, chokidar)
│   └── upload.js     # upload command
├── .env.example
└── README.md
```

## Known limitations

- **Static files only.** `dev` serves HTML, CSS, JavaScript, and images. Server-side code (PHP, databases, or an app backend on the server) is not run locally, so those parts will not behave the same in the local preview.
- **No remote deletes.** Deleting a file locally does not remove it from the server, and a file deleted on the server stays in your local copy.
- **Plain-text credentials.** The password in `.env` is stored unencrypted.
- **Outdated detection relies on the server's dates.** If the server does not report a modification time, only the file size is compared, so a change that keeps the exact same size can go unnoticed. Use `--force` if you suspect that.
- **Some files are blocked by the server.** Wing FTP refuses to serve certain files (`web.config`, for one: `550 This file is banned on server!`). `init` reports them, skips them, and downloads the rest; they stay only on the server. It will not ask about them again unless they change there.
- **Only stage has been exercised end to end.** Download, outdated detection, the Y/n prompt, blocked-file handling, and upload (new file, changed file, and "no changes") were all verified against `pdx-ftp-stg-001`, uploads included. On `live` only the connection and the directory listing were checked — nothing has been written to production.
