# The badge's Worker

The [README badge](stats.md#readme-badge) shows a project's chain in its README, and a small Cloudflare Worker of your own serves the picture. Even Keel pushes the project's state to the Worker, and the README's `<img>` reads it, so nothing reaches your machine from outside. You deploy the Worker once: it serves all your projects, each under its own name.

- [What it costs](#what-it-costs)
- [Deploy with the button](#deploy-with-the-button)
- [Deploy by hand](#deploy-by-hand)
- [Connect Even Keel](#connect-even-keel)
- [Update the Worker](#update-the-worker)

## What it costs

Nothing on Cloudflare's free plan, within its daily limits, which start anew at 00:00 UTC:

- **1000 writes a day.** Even Keel writes when a project's state changes, at most once in 2 minutes, and every 15 minutes when nothing does. That is 96 writes a day for a quiet project and at most 720 for one that changes all day, so more than one busy project on one Worker can run out of writes. The badges then stay on their last state until the next day.
- **100,000 reads a day.** Every view of a badge is one read.

## Deploy with the button

You need a Cloudflare account and a GitHub or GitLab account.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/NamerekT/even-keel/tree/main/deploy/badge)

- Press the button. It copies the Worker's folder (only that folder) into a new repository on your account, creates the storage the Worker needs (a KV namespace) and deploys the Worker from it.
- It asks for `BADGE_SECRET`, the push secret: enter any long random string, for example the output of `openssl rand -hex 32`. Keep it, since Even Keel needs the same value.
- At the end you see the Worker's address, like `https://even-keel-badge.<your-subdomain>.workers.dev`.

## Deploy by hand

You need Node.js 24, git and a Cloudflare account:

```sh
git clone https://github.com/NamerekT/even-keel.git
cd even-keel/deploy/badge
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put BADGE_SECRET
```

`wrangler login` opens Cloudflare in the browser. `wrangler deploy` prints the Worker's address; the first one also creates the storage (a KV namespace bound as `BADGE`), and later ones keep it. `wrangler secret put` asks for the push secret: enter any long random string, for example the output of `openssl rand -hex 32`, and keep it for Even Keel.

## Connect Even Keel

Open the project's settings → **Repository** → **README badge**:

1. Under **Where to publish**, enter the **Worker address** and the **Name on the Worker**, the project's name in the picture's address: lower-case letters, digits and dashes, the project's key in lower case unless you change it.
2. Enter the same secret in **Push secret** and press **Save**. One secret serves all projects.
3. Press **Check**. It sends the Worker the project's state, reads the picture back and says what is wrong if something is.
4. Turn **Publish the badge** on.
5. Copy the snippet under **For the README** into your README.

What the badge shows and what is never published: [README badge](stats.md#readme-badge).

The picture is at `<the Worker's address>/<name>.svg`. It is dark; `?theme=light` draws the light theme. The snippet from the page picks one of the two by the reader's theme.

Without the page: the secret is `EVEN_KEEL_BADGE_SECRET` in Even Keel's `.env`, and the project's `badge` setting goes through `config-export` and `config-import` ([Configuration](config.md)).

## Update the Worker

A new version of the badge's drawing comes with a new version of Even Keel, and the Worker takes the latest one on every build:

- **Deployed with the button**: start a new build — push to the Worker's repository, or retry the last build in the Cloudflare dashboard.
- **Deployed by hand**: in `deploy/badge`, run `npm update even-keel-badge`, then `npx wrangler deploy`.

The Worker's own code (`src/worker.ts`, `src/state.ts`) changes rarely. When it does, bring the changes of [`deploy/badge`](../../deploy/badge/README.md) into your repository (deployed by hand: `git pull`) and build again.

A Worker deployed before the drawing became a package of its own has a copy of it in `src/badge/`: the same step replaces the copy with the package.
