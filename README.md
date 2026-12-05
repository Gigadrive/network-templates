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

## License

[MIT](LICENSE). [CONTRIBUTING.md](CONTRIBUTING.md) describes how the templates are built.
