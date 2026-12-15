# CI/CD — dashboard

`.github/workflows/deploy.yml` builds the dashboard on every pull request and
deploys it to the VPS when `main` receives a push (or when the workflow is run
manually from the Actions tab).

The backend has its own workflow in the `guest-checin-app` repository. Because
the two projects are separate GitHub repositories, GitHub Actions needs one
workflow in each.

## What the workflow does

1. Checks out the repository on an Ubuntu runner.
2. Requires `NEXT_PUBLIC_API_URL`, rejects local/LAN addresses, and refuses a
   production build with demo mode enabled.
3. Runs `npm ci`, `npm run lint`, `npx tsc --noEmit`, and `npm run build`.
4. On `main` only: uploads `.next/` and `public/` to `.incoming` directories,
   plus `package.json`, `package-lock.json`, and `next.config.ts`, with `rsync`.
5. On the VPS: runs `npm ci`, swaps the compiled directories into place,
   restarts the PM2 process, and saves the process list. The previous build is
   kept as `.next.old` until the restart succeeds.
6. Optionally calls `DASHBOARD_HEALTHCHECK_URL`.

The server's `.env.local`, PM2 config, logs, and every file outside
`.next/`, `public/`, and the three root files above are left untouched.

## Required repository configuration

Add these under **Settings → Secrets and variables → Actions**.

### Variables

| Name | Required | Example | Notes |
| --- | --- | --- | --- |
| `VPS_HOST` | yes | `203.0.113.10` | VPS address |
| `VPS_USER` | no | `deploy_gc` | Defaults to `deploy_gc` |
| `VPS_PORT` | no | `22` | Defaults to `22` |
| `DASHBOARD_DEPLOY_PATH` | yes | `/home/deploy_gc/guest-check-in-dashboard` | Must already exist |
| `DASHBOARD_PM2_APP` | no | `guest-accreditation-dashboard` | Defaults to this name |
| `NEXT_PUBLIC_API_URL` | yes | `https://api.accredit.vip/api` | Baked into the browser bundle |
| `NEXT_PUBLIC_DEMO_MODE` | no | `false` | Must not be `true` for production |
| `DASHBOARD_HEALTHCHECK_URL` | no | `https://dashboard.accredit.vip` | Enables the final curl |

`NEXT_PUBLIC_*` values are compiled into the JavaScript at build time. The
`.env.local` file on the VPS is **not** used for these values once the workflow
is in place; set them here instead.

### Secrets

| Name | Required | Notes |
| --- | --- | --- |
| `VPS_SSH_KEY` | yes | Private key whose public half is in `~/.ssh/authorized_keys` for `VPS_USER` |
| `VPS_KNOWN_HOSTS` | recommended | Output of `ssh-keyscan -p 22 <host>`; prevents host-key prompts |

Generate a dedicated key locally:

```bash
ssh-keygen -t ed25519 -C "github-actions-dashboard" -f gh-dashboard-deploy
# Copy gh-dashboard-deploy.pub into the VPS user's ~/.ssh/authorized_keys
# Paste the contents of gh-dashboard-deploy into the VPS_SSH_KEY secret
```

If `VPS_KNOWN_HOSTS` is omitted, the workflow runs `ssh-keyscan` at deploy time.

## One-time VPS setup

The workflow assumes the dashboard already runs under PM2 for `VPS_USER`.

```bash
# as deploy_gc
node --version          # must be 22.x (same major as the workflow)
pm2 describe guest-accreditation-dashboard
```

Check that the process `cwd` is the deploy path and its script is `npm start`
(or `next start`). The workflow only restarts the existing process; it does not
create it.

Requirements:

- `rsync` installed: `sudo apt-get install -y rsync`
- Node 22 and npm available to the deploy user
- PM2 installed for the deploy user and started at boot (`pm2 startup`, `pm2 save`)
- The deploy user owns `DASHBOARD_DEPLOY_PATH`
- The directory already contains the server's `.env.local` (if used) and PM2
  setup files

Non-interactive SSH does not load nvm automatically. The workflow sources
`~/.nvm/nvm.sh` when present and adds `~/.local/bin` and `~/.npm-global/bin` to
`PATH`. If `pm2` is installed elsewhere, add that directory to the remote
`export PATH=...` line in `.github/workflows/deploy.yml`.

## First deploy

1. Add the variables and secrets above.
2. Push the workflow and the dashboard changes to `main`.
3. Watch the **Actions** tab. The job fails before touching the server if lint,
   typechecking, or the build fails.
4. Or run **Deploy dashboard → Run workflow** manually.

## Rollback

Revert the offending commit on `main` and push. The workflow rebuilds and
redeploys the reverted state:

```bash
git revert <commit>
git push origin main
```

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Permission denied (publickey)` | The public key is not in the deploy user's `authorized_keys`, or the secret contains extra whitespace |
| `Host key verification failed` | Set `VPS_KNOWN_HOSTS` or verify the host is reachable |
| `pm2: command not found` | Add the PM2 install directory to `PATH` in the workflow, or install PM2 for the deploy user |
| `next: not found` after restart | `npm ci` failed on the server; inspect the job log and the PM2 log |
| Site points at the wrong API | Update `NEXT_PUBLIC_API_URL` and redeploy; the value is baked in at build time |
| Build fails on the Next.js security advisory | Fix the advisory in a normal commit; the deploy never runs on a failed build |
