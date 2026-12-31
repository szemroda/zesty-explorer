# Zesty Explorer

Zesty Explorer is a local, read-only browser for inspecting related content collections in one Zesty instance. It supports relationship trees, nested tables, view and table filters, sorting, item details, and credential-free shared view links.

## Prerequisites

- [Node.js](https://nodejs.org) 22.12 or newer
- Current Chrome or Edge on a desktop or laptop
- Access to the relevant Zesty instance

The app runs only on your computer. It has no backend, hosted deployment, analytics, or runtime CDN assets.

## Run

```sh
npx --yes --prefer-online zestyx@latest
```

The command downloads the latest release, starts a local server, and opens [http://localhost:5173](http://localhost:5173) in your default browser. Use Chrome or Edge if your default browser is different. Requests go directly from your browser to Zesty; the local server only serves the app files.

Keep the terminal open while using the app and press `Ctrl+C` to stop it. To update, stop the server and run the same command again. Running the command while the app is already running opens the browser at the existing server.

Options go after the package name, for example `npx --yes --prefer-online zestyx@latest --no-open`:

- `--port <number>` serves on another port when 5173 is taken. Shared links contain the port, so recipients must run the app on the same port to open them.
- `--no-open` starts the server without opening the browser.
- `--version` and `--help` print the version and usage.

Open the app at `localhost`, not `127.0.0.1` or `[::1]`: Zesty accepts only `localhost` as a browser origin. The app redirects `127.0.0.1` URLs to `localhost` while preserving the complete view URL.

On Windows, PowerShell may refuse to run `npx` with "running scripts is disabled on this system". Type `npx.cmd` instead of `npx`, with the same arguments.

## Develop

Development also requires Git and pnpm 12.28 or a compatible pnpm 12 release.

```powershell
git clone https://github.com/szemroda/zesty-explorer.git
cd zesty-explorer
pnpm install --frozen-lockfile
pnpm dev
```

The development server starts on port 5173 or the next available port without opening a browser. Open `http://localhost:<port>` using the port printed in the terminal. To run the CLI that npm users get, use `pnpm build` and then `pnpm start`.

## Start a view

1. In Zesty Explorer, under **Zesty deployment**, keep **Production** or choose the deployment you intend to browse.
2. Under **How to find the token**, select the link to your Zesty instances. It opens Zesty in a new tab, which asks you to sign in first if needed:

   | Deployment  | Page                                        | Cookie          |
   | ----------- | ------------------------------------------- | --------------- |
   | Production  | `https://www.zesty.io/instances/`           | `APP_SID`       |
   | Stage       | `https://accounts.stage.zesty.io/instances` | `STAGE_APP_SID` |
   | Development | `https://accounts.dev.zesty.io/instances`   | `DEV_APP_SID`   |

3. On the Zesty page, open Developer Tools in Chrome or Edge. Go to Application → Cookies, select the Zesty site, filter by the deployment's cookie name, and copy the whole value under **Cookie Value**.
4. Return to Zesty Explorer. If you opened Zesty with the link, the **Zesty session token** field has focus again.
5. Paste the value and select **Continue**. Treat the token like a password. Do not put it in chat, an issue, a screenshot, or a shared link.
6. Choose an instance. The list shows the instances your session can access in that deployment. Search by name or instance ZUID.
7. Choose a collection under **Open a collection**. Its fields show beside the list, with their Zesty Manager types. Select **Open** followed by its name, or press Enter.

To open a specific collection or item, or an instance that the list does not show, paste its URL into either search field. A Zesty Manager Content or Blocks collection URL and a full Instances API collection URL both work. An item-editor URL opens the collection and that item's details. The URL may lack `https://`.

The open instance shows in the top bar on every tab. Select it to switch instance; an open view closes, and **Undo** in the notification reopens it. **Use another session token or deployment** there opens the token form; nothing changes until you select **Continue**, and **Back** returns to where you were. To change the root collection, select **Open a collection** above the collection tree, or **Change root collection** in the root's `…` menu. The new collection opens straight away, and **Undo** in the notification restores the previous view.

**Continue** sends the token to the deployment's Accounts API to list your instances, and the form waits for the answer, so a rejected token stays in the field to be replaced. A slow answer does not hold you up: after a moment the instance list opens and keeps loading there. The token is stored only in that tab's `sessionStorage`, separated by deployment. When you change a token, the one in use stays until Zesty accepts the new one. A `401` removes the expired token but preserves the view and your selection. After you enter a replacement, the app returns to where you were.

All API and endpoint reads use one request budget per tab. Each budget reserves starts 150 ms apart, allowing roughly 400 starts per minute. Web Locks limit active HTTP requests to four across app tabs on the same origin. Publication badges take background priority within each tab. These are app limits; authenticated Zesty API quotas are not confirmed. Larger cold loads can take longer because requests are paced.

A readable `429` pauses the affected service in that tab. The app honors exposed `Retry-After` seconds or HTTP dates. Without a valid header, authenticated reads pause for one minute; WebEngine reads pause for its documented thirty-minute ban. Authenticated reads recover automatically once when the remaining pause is at most five seconds, including reads that were waiting when another read set the pause. Endpoint sends are never replayed automatically. Other paused work reports when to retry, without waiting behind a long cooldown.

Scheduling stays in memory. Only three numeric cooldown deadlines are saved in the tab's `sessionStorage`, so pauses survive reloads and end when the tab closes. If saving fails, the pause still applies in memory and the app asks you to keep the tab open. Unreadable saved pauses or unavailable Web Locks stop new requests with an error. The browser releases active slots when a tab closes.

V1 assumes one open tab: multiple tabs can multiply the request rate, and a cooldown in one tab does not pause another. Different ports, profiles, browsers, and traffic outside this app do not share active slots. No IndexedDB or localStorage is used for request scheduling.

## Use the explorer

- `Published only` applies the same content state to every collection. Off means latest saved content.
- The language menu next to it appears when the instance has more than one active language. The chosen language applies to every collection in the view and is kept in its link. Views open in the instance's default language.
- `Add related collections`, when choosing a root, builds the tree from the native relationships of the instance's collections: up to 15 collections, three levels below the root. Each relationship field gets its own node, and every other collection appears once. Collections that reference the root are added below it too. Finding them reads the schema of every collection in the catalog, so it can take a few seconds; `Undo` in the notification removes what was added, or restores the previous view when the root replaced one.
- The `+` beside a tree node lists the collections it contains and the collections that reference it, and adds one with a click. `Other collection or custom relationship…` attaches any collection. All nodes must belong to the root instance and deployment.
- Native relationships use model relationship fields declared on either collection. When several fields connect the same models, choose the intended field.
- Custom relationships compare one parent field path with one child field path using strict scalar equality. Values are not coerced.
- Expand a content item to mount its related tables. Several rows can remain expanded.
- View filters determine which root items remain and may inspect descendants. Table filters limit only that node's rows and may also inspect descendants.
- Filters read values as the table shows them: a yes/no field is Yes or No however Zesty stored it, and a currency compares as a number. `is not` keeps items with no value. A relationship field, and `Any field`, match the names of related items as well as their ZUIDs, when the tree includes their collection; `is` and `is not` suggest those names. `Show names` in a relationship column's menu adds its collection. `Delete` or `Backspace` on a filter removes it.
- When a related collection fails to load, or loads only in part, the root table names it and offers `Retry`. Filters on it stay in place until it loads. Meanwhile tables and exports say when a search or filter needs it, so its results may be wrong.
- Tables start with the column that names an item, such as `Title` or `Name`, then `Status`, the other fields, and `ZUID`.
- A table is one tab stop. Arrow keys, `Home`, `End`, `Page Up`, and `Page Down` move between its cells and their buttons, and `Escape` returns from a related table to the row it belongs to.
- `Search`, or `/`, finds items that hold every word you type, in any of their fields or their related items'. Put words in double quotes to find them as one phrase. A whole ZUID finds its item. Found words are tinted, also in previews and item details, and an item whose row does not show them says where they are, e.g. `Found in Authors › Bio`. `Filter` tests one field; find it by any words of its name, API name, or collection, or pick `Filter by this column…` in a column header's menu.
- `Columns` chooses what a table shows. Type to find a column; `Show all content` adds every content field, and `Reset to default` restores the content fields, `Status`, and `ZUID`.
- Hover or click a cut off cell, or press `Enter` on it, to read all of it. `Ctrl+C` or `Cmd+C` copies the whole value of the focused cell.
- The column that names an item starts out pinned. Pinned columns stay in place while a table scrolls sideways, as long as 240 pixels remain for the other columns.
- Double-click a column's edge, or pick `Fit to content` in its header's menu, to make it as wide as its values.
- A collection node shares its filters, columns, widths, and sorting across every rendered occurrence. Nested page numbers and expanded rows remain local UI state.
- An item's name, or its details button, opens read-only item history. Choose any saved version to inspect its content fields, technical metadata, and raw JSON together; status badges identify the latest saved, currently published, and scheduled versions when Zesty returns that information. Save times use the browser's locale and time zone, and authors appear when the active session can resolve them.
- `Compare` shows what changed between two saved versions; `Compare published with latest` picks that pair. Search saved versions by number (`v7` finds only version 7), author, or status.
- Closing item history resets its selected version. Responses remain cached for five minutes while inactive, then refresh in the background when reopened. The external-link button opens the same item in the matching Zesty Manager deployment.
- Content HTML is shown as inert text; it is never executed.

## Check a CSV import

The `Import check` tab predicts what Zesty's `Import CSV` would do with a file before you import it. Choose the collection, and choose or drop a CSV file. The file is read in the browser, and nothing is written to Zesty. `Replace file`, or dropping another file, checks a corrected version; it keeps your column mapping when the header is the same.

The summary reconciles the file's line count with the items expected. Lines that won't import, and lines that aren't entries (blank lines and line breaks inside quoted cells), are subtracted from the total; rows that may fail are counted as imported. Pick a finding to see its lines, search by value, `line 12` or `row 12`, and select a line to see why; the arrow keys then step through the lines shown. `Export` downloads the rows with problems or the importable rows of the entire file as CSV, and copies a Markdown report.

Zesty's validation rules are not public, so row findings are predictions. The check reads the collection's schema, its latest saved items, and the items of related collections, at most 200,000 items each, and names any collection it couldn't read. Zesty's `Import CSV` creates items in the instance's default language, so the check reads items in that language.

## Limits and failures

A view supports at most 20 collection nodes and five levels.

Item history remains usable when publishing status or author information fails to load. `Retry` loads whatever failed again, and versions loaded before a failed refresh stay on screen.

Code history, opened with `History` beside a Code tab file, previews and compares the file's saved versions. The file's header says which version is published, and selecting it compares that one with the latest. Zesty returns at most the newest 1,000 versions of a file; when older ones exist, code history says so.

Endpoint requests are anonymous `GET` requests. When an instance's preview is locked, `Send` adds the preview lock password from the instance settings as `?zpw`, shown as a lock beside the parameters. The password never appears in the address bar, the request URL shown with the response, or a shared link, but an endpoint that prints its query string shows it in the response body. A `zpw` parameter you add is sent instead. If the settings cannot be read, add `zpw` yourself.

The app loads at most 200,000 items per collection and 200,000 items across a view. Affected collections remain usable and show persistent incomplete-data warnings. A failed root blocks the table area and offers retry. A failed descendant leaves the rest of the view usable and provides recovery at that node.

## Share, replace, and reset

`Copy link` copies the current localhost URL. Its compressed fragment contains the active tab, the relationship tree, references, names, content state, filters, columns, widths, sorts, the Code tab's selected file and code state, and the Import check's collection. It never contains the session token, code source, text searched for in code files, the Import check's file, endpoint request forms or responses, pages, expanded rows, open details or code history, or loading state.

The recipient opens the link and supplies a token in their own tab if one is not already stored there. Links over 8,000 characters remain copyable but show a compatibility warning. A damaged link can be copied as raw data for diagnosis or reset explicitly; it is never silently discarded.

Opening another root, `Reset view`, and removing a tree node all take effect at once. For a few seconds, `Undo` in the notification restores the previous view with its tree, filters, columns, widths, and sorts, or puts the removed node and everything below it back. Changing the collection tree withdraws the offer. `Reset view` clears the URL state and keeps the session token.

## Verification

All automated tests use synthetic responses and placeholder tokens. They never contact a real Zesty instance or read browser cookies.

```powershell
pnpm check
pnpm test
pnpm test:e2e
pnpm test:performance
pnpm build
```

- `pnpm check` verifies formatting, lint, TypeScript, and Effect diagnostics.
- `pnpm test` runs focused module, React, and CLI tests.
- `pnpm test:e2e` builds the app, serves it with the CLI, and runs offline Chromium flows at laptop and desktop sizes, followed by browser performance budgets.
- `pnpm test:performance` measures generated 1,000-, 10,000-, 50,000-, and 200,000-item graphs against stored baselines and product budgets.
- `pnpm build` creates the frontend in `dist` and the CLI in `build/cli`.

CI runs everything except the performance budgets, which are calibrated on a developer machine, then starts the packed CLI on Linux, Windows, and macOS.

See the [performance report](docs/performance-report.md) for repeatable evidence, and [the architecture decision records](docs/adr/) for the reasoning behind key constraints.

## Troubleshooting

For network or CORS errors, confirm that the URL belongs to the intended Zesty deployment and inspect the browser Network panel without recording authorization headers. For `403`, request read access from a Zesty administrator. For response-shape errors, refresh once and record only non-secret response structure if the problem persists.
