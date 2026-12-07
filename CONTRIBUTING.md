# How the templates in this repository are built

Every directory at the top level is one template: a small, finished app that deploys to Gigadrive
Network as it is. This file is the contract each one follows. The product documentation at
<https://docs.gigadrive.de/network> is the authority on every platform behaviour a template relies on.

## Layout of a template

```text
<slug>/
  README.md          what it does, deploy steps, variables, local setup, structure
  .gitignore         always lists .gigadrive/
  .env.example       every variable the app reads, with a comment each (when it reads any)
  gigadrive.yaml     when the app declares services or overrides its preset
  screenshot.png     1600 by 1000, the app running with realistic data
  <lockfile>         pnpm-lock.yaml, composer.lock, Gemfile.lock, uv.lock, requirements.txt or gradle.lockfile
  ...source
```

A template is self-contained. It shares no code, workspace or lockfile with the others, so a copy
of its directory alone is a complete project.

- **`.gigadrive/` stays out of Git.** The CLI writes its link to an application there, and a
  committed link would send every copy's `gigadrive deploy` to the application it was made for.
- **JavaScript templates use pnpm** and declare it in `package.json` as
  `"packageManager": "pnpm@10.28.1"`, with `pnpm-lock.yaml` committed.
- **Environment variable names stay outside the reserved prefixes** `GIGADRIVE_`, `GD_`, `NEBULA_`
  and `__`. The platform's own variables (database URLs, bucket slugs) are read, never set.
- **A Function's own credential comes first.** A deployed Function can use queues, microVMs and the
  objects in its buckets with no key. Anything else (AI Gateway, S3 credentials, custom microVM
  images) needs a key created after the first deploy, and the README says how long it lasts and how
  to swap it.
- **A `functions` entry that raises `max_duration` or memory restates the entrypoint, runtime and
  memory in full**, because what it leaves out falls back to 128 MB and 30 seconds.
- **Databases migrate in the build** wherever the platform allows it.
- **Links that must outlive a day point at the app**, which mints a fresh signed URL on each click.

## README structure

1. `# <Title>` and one sentence on what the app does.
2. The screenshot.
3. **What it shows off**: the Gigadrive Network products it uses, each linked to its docs page.
4. **Deploy**: the steps below, then anything that exists only after the first deploy.
5. **Environment variables**: a table of every variable, what it is for, and whether it is created
   after the first deploy.
6. **Run it locally**.
7. **How it works**: the project structure and the request flow, briefly.

Plain, direct sentences. No marketing claims the code does not back up.

### Deploy steps every README starts from

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/<slug>
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` uploads the current directory, creates an application named after it on the
first run, and deploys it to the Preview environment. To run it in Production on your own domain,
put the template's directory in a repository of your own and import it in the console
(Import from Git): pushes to `main` then deploy to Production and other branches to Preview.

## Sign-in and cookies

Most templates sit behind a password set in an environment variable. Every app on
`*.gigadrive.app` shares that parent domain, so another app there counts as the same site and
`SameSite=Lax` alone does not stop it from sending requests with your cookie. Each template that
signs people in therefore:

- refuses state-changing requests whose `Sec-Fetch-Site` header is present and not `same-origin`,
  or whose `Origin` names another host (a framework's own origin check, such as SvelteKit's or
  Laravel's CSRF protection, counts);
- reads JSON bodies only from requests sent as `application/json`;
- names its session cookie with the `__Host-` prefix when served over HTTPS (`Secure`, `Path=/`, no
  `Domain`);
- puts an issue time in the session and refuses old sessions on the server, so a copied cookie does
  not work forever, and says in the README that changing the password signs everyone out;
- answers a wrong password after a short delay, and compares secrets in constant time.

## Look and feel

Each app has a finished, quiet interface: a neutral light background, one accent colour, readable
type at 15 to 16 px, generous spacing, real empty states and error messages. No UI kit is required.
The footer carries one small line: "A Gigadrive Network template" linking to
`https://gigadrive.de/network/templates/<slug>`.

The screenshot shows the app in use with realistic sample data, at 1600 by 1000 pixels and a device
scale factor of 1, in the light theme.

## Testing a template before it is published

- It installs from a clean clone with the commands in its README and runs locally.
- It deploys with `gigadrive deploy` from a fresh copy and works on empty databases and buckets.
- Every variable in the README exists in the code, and every variable in the code is in the README.
