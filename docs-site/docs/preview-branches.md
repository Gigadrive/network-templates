---
title: Preview branches
nav_order: 7
description: Review a change to the docs on its own URL before it reaches production.
---

# Preview branches
{: .no_toc }

Every branch deploys to its own URL. Production only changes when `main` does.
{: .fs-6 .fw-300 }

1. TOC
{:toc}

---

## How a branch deploys

With the project imported from Git, a push to any branch builds the whole site. The branch decides where it lands:

| Branch | Environment | Moves the production URL |
| --- | --- | --- |
| `main` or `master` | Production | Yes |
| Any other branch | Preview | No |

So a rewrite of the getting started guide can sit on `docs/new-onboarding` for a week, deploying on every push, while readers of the production site see nothing change.

## The URLs a preview gets

| URL | Shows |
| --- | --- |
| `<name>-git-<branch>.gigadrive.app` | The latest deployment of that branch |
| `<name>-<id>.gigadrive.app` | One deployment, permanently |

The branch part is the branch name made URL-safe: `docs/new-onboarding` becomes `docs-new-onboarding`. Send the branch URL to a reviewer who should see each new push. Send the per-deployment URL when the point is that it shows the same pages tomorrow.

Search works on a preview the same way it does in production. The index is built with the pages, so it only finds what is on that branch.

## Pull requests

When the repository is on GitHub, opening a pull request links the branch's deployment to it. Gigadrive Network posts a comment with the preview URL and reports the build as a check on the commit, so a reviewer can read the rendered pages instead of the Markdown diff.

## A suggested workflow

1. Create a branch for the change: `git switch -c docs/rate-limits`.
2. Write the page and push. The branch URL is live a minute or so later.
3. Open a pull request and share the preview URL with whoever owns the feature.
4. Merge to `main`. The production URL moves to the new build.

{: .note }
A deploy from your machine with `npx gigadrive deploy` also lands in Preview, but it carries no branch, so it gets only its per-deployment URL.
