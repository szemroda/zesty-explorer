# Zesty Explorer

A local, read-only browser for the content of a Zesty instance. Search, filter, and export collections together with their related items, inspect saved versions, read and call code endpoints, and check a CSV file before you import it.

It runs only on your computer, with no backend and no analytics. Requests go straight from your browser to Zesty.

## Run

You need [Node.js](https://nodejs.org) 22.12 or newer, Chrome or Edge, and access to a Zesty instance.

```sh
npx --yes --prefer-online zestyx@latest
```

This starts the latest release and opens [http://localhost:5173](http://localhost:5173). Press `Ctrl+C` in the terminal to stop it, and run the command again to update.

Options go at the end of the command:

- `--port <number>` uses another port. Links you share contain the port, so recipients must use the same one.
- `--no-open` doesn't open the browser.
- `--version` and `--help` print the version and usage.

If PowerShell says that running scripts is disabled, type `npx.cmd` instead of `npx`.

## Open your first collection

1. Choose your Zesty deployment, usually **Production**, and follow the link to Zesty. Sign in there if needed.
2. On the Zesty page, open Developer Tools and go to Application → Cookies. Copy the value of the session cookie: `APP_SID` for Production, `STAGE_APP_SID` for Stage, or `DEV_APP_SID` for Development.
3. Paste it into Zesty Explorer and select **Continue**.
4. Choose an instance, then a collection. You can also paste the URL of a collection or item from Zesty Manager.

The session token gives full access to your Zesty account, so treat it like a password. Zesty Explorer keeps it only in the current browser tab, sends it only to Zesty, and never puts it in a link.

## Good to know

- **Related items:** use `+` beside a collection to add related ones, then expand a row to see its related items.
- **Search:** press `/`. It finds items that hold every word you type, in their own fields or in related items. Put a phrase in double quotes, or paste a whole ZUID.
- **Filters:** view filters choose the main table's items and can test related items too. Filters on a related table limit that collection under every row, not the main table.
- **Versions:** select an item's name to see its saved versions and compare them.
- **Endpoints:** requests from the Code tab are anonymous `GET` requests. If the preview is locked, Zesty Explorer adds its password for you.
- **Import check:** nothing is written to Zesty. Its validation rules aren't public, so the results are predictions.
- **Sharing:** `Copy link` copies the current view. Recipients need Zesty Explorer running and their own session token.

## Limits

- A view holds up to 20 collections, five levels deep, and 200,000 items. The app says when something is missing.
- Requests are paced to stay within Zesty's limits, so large collections take a while to load. If Zesty asks to slow down, the app pauses and says when to retry.
- Use one tab at a time, because several tabs together send more requests.

## Troubleshooting

- **Network or CORS error:** check that you chose the right deployment and that the address starts with `localhost`.
- **`403`:** ask a Zesty administrator for read access.
- **Unexpected response:** refresh once. If you report the problem, leave out tokens and content.

## Develop

You also need Git and pnpm 12.

```sh
git clone https://github.com/szemroda/zesty-explorer.git
cd zesty-explorer
pnpm install --frozen-lockfile
pnpm dev
```

| Command                 | What it does                                             |
| ----------------------- | -------------------------------------------------------- |
| `pnpm check`            | Checks formatting, lint, and types                       |
| `pnpm test`             | Runs unit and component tests                            |
| `pnpm test:e2e`         | Builds the app and tests it in Chromium                  |
| `pnpm test:performance` | Checks performance budgets, calibrated on one computer   |
| `pnpm build`            | Builds the app and the CLI, which `pnpm start` then runs |

Tests use made-up data and never contact Zesty. See [CONTEXT.md](CONTEXT.md) for the project's vocabulary, the [decision records](docs/adr/) for why things work as they do, and the [performance report](docs/performance-report.md) for measurements.
