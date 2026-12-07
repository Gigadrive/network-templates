# Gigadrive Network templates

Small, finished apps that deploy to [Gigadrive Network](https://gigadrive.de/network) as they are.
Each directory is one template with its own README, lockfile and configuration. Pick one, deploy
it, and make it yours.

## Deploy a template

```bash
git clone --depth 1 https://github.com/Gigadrive/network-templates.git
cd network-templates/<template>
npx gigadrive@latest login
npx gigadrive@latest deploy
```

`gigadrive deploy` creates an application named after the directory and deploys it to its Preview
environment. To run it in Production, put the template's directory in a repository of your own and
import that repository in the [console](https://console.gigadrive.de): pushes to `main` then deploy
to Production. Each template's README lists the environment variables and keys it needs.

## Templates

| Template | Framework | Shows off |
| -------- | --------- | --------- |
| [Link shortener](link-shortener) | Next.js | SQLite with Drizzle, a cron job, static assets on the CDN |
| [Webhook relay](webhook-relay) | Express | Signature checks, queues with retries, SQLite |
| [File drop](file-drop) | SvelteKit | Browser uploads to a private bucket, expiring share links |
| [AI chat](ai-chat) | Nuxt | Streaming answers from the AI Gateway, a monthly token allowance, SQLite |
| [Code runner](code-runner) | NestJS | One microVM per run with no internet access, streamed output |
| [Research agent](research-agent) | Next.js | Workflow SDK steps on queues, the AI Gateway, microVMs for tools |
| [Photo portfolio](photo-portfolio) | Next.js | Image resizing on the CDN |
| [Uptime monitor](uptime-monitor) | SvelteKit | Scheduled queue messages, SQLite, a public status page |
| [CSV import](csv-import) | NestJS | Resumable uploads to a bucket, a long-running queue consumer |
| [Live poll](live-poll) | Express | WebSockets on a sticky URL |
| [Page archiver](page-archiver) | Dockerfile (Python) | A container, a nightly queue schedule that fans out per page, File Storage |
| [Laravel files](laravel-files) | Laravel | Browser uploads to File Storage, signed share links, a nightly queue schedule |
| [Rails journal](rails-journal) | Ruby on Rails | SQLite through Active Record, Active Storage on File Storage |
| [Docs site](docs-site) | Jekyll | A static site on the CDN with no Serverless Function |
| [Discord bot](discord-bot) | Hono | Signed interactions, delayed queue messages for reminders, the AI Gateway, SQLite |
| [Slack bot](slack-bot) | Hono | Signed requests acknowledged in time, queue schedules and delays, the AI Gateway |
| [Shop](shop) | Next.js | Products and orders in SQLite, photos in a bucket, a delayed queue message that releases unpaid stock |
| [EmDash blog](emdash-blog) | Astro | A CMS on the platform database, media in a private bucket |
| [Jigsaw party](jigsaw-party) | Express | Real-time play over WebSockets on a sticky URL, uploads to a bucket |
| [Hexhold](hexhold) | Express | A turn-based strategy game, turn deadlines as delayed queue messages |
| [Spring Boot tasks](spring-boot-tasks) | Dockerfile (Java) | A Spring Boot container, SQLite over HTTP from Java |

## License

[MIT](LICENSE). [CONTRIBUTING.md](CONTRIBUTING.md) describes how the templates are built.
