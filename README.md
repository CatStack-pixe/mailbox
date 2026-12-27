# Mailbox

Mailbox is a browser-based viewer for Outlook and Hotmail accounts that sign in with Microsoft OAuth2. Imported accounts, groups, and notes stay in the browser. The site does not store user mail data on the server.

Live site: https://mailbox.catpithos.top

## Features

- Import accounts and read the inbox or junk folder
- Group accounts and add a note to each account
- Refresh tokens, and extract verification codes from messages
- Dark mode
- Cookie consent on the first visit; saved account records use browser cookies only

## Deployment

The site is a static frontend in `public/`, plus Netlify Functions in `netlify/functions/`. `netlify.toml` publishes `public/` and maps `/api/*` to those functions.

1. Install dependencies with `npm install` (Node.js 20 or newer).
2. Deploy to Netlify. The build command is `npm install` and the publish directory is `public`.
3. Optional environment variables are listed in `.env.template`. They are not required for the mail viewer. Do not commit a real `.env` file.

The custom domain for the live site is `mailbox.catpithos.top`.
