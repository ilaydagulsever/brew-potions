# Brew Potions

A storybook-style focus timer for Windows. Pick a time, name your session, and a little witch brews a potion while you focus. Finish the full time and the potion lands on your shelf; stop early and the minutes you actually focused are still logged.

## Features

- Timer from 5 to 240 minutes in 5-minute steps
- Animated witch, cauldron, candles, fire and starry window
- Potions collect on the bookshelves (hover to see date, duration and title)
- Journal with a calendar, focus activity (day / week / month / all time)
- Frameless 360×640 always-on-top window

## Download for Windows (x64)

Open **Releases** and expand **Assets** for the latest version. Choose one file:

- **Brew Potions Setup 1.0.0.exe** installs the app.
- **Brew Potions 1.0.0.exe** runs without installation.

Version numbers change with each release. Both editions work offline and save your progress on this PC. The portable edition also saves data in your Windows profile. No account or Node.js installation is required for either download.

## Run from source

Requires [Node.js](https://nodejs.org) LTS.

```bash
npm ci
npm start
```

## Build a Windows installer

```bash
npm run dist
```

The installer and portable build are written to `dist/`.

## Accounts and cloud sync (Supabase)

Sign-in and sync use a free [Supabase](https://supabase.com) project. Your sessions, potions, notes and settings are saved to your account and merged across devices. Without an account the app still works and saves locally.

1. Create a project at supabase.com.
2. **SQL Editor** -> New query -> paste `supabase/schema.sql` -> Run.
3. **Project Settings -> API**: copy the *Project URL* and the *anon public* key.
4. Copy `supabase.config.example.json` to `supabase.config.json` and fill in both values.
5. Google sign-in (optional): create an OAuth client in Google Cloud Console (type *Web application*) with the redirect URI `https://YOUR-PROJECT-ID.supabase.co/auth/v1/callback`, then paste its client ID and secret under **Authentication -> Providers -> Google**. Under **Authentication -> URL Configuration -> Redirect URLs** add `http://127.0.0.1:53682/cb`.

`supabase.config.json` is listed in `.gitignore`, so it is not pushed to GitHub. The anon key is safe to ship in the app because every table row is protected by row level security.

## Where data is saved

Sessions, journal notes, settings and the shelf are stored in a local JSON file:

```
%APPDATA%\Brew Potions\brew-potions-data.json
```

The app keeps a backup of the data file with a `.bak` extension. If you sign in, the app stores your session in `session.bin` and encrypts it when system encryption is available.

## Project structure

```
main.js      Electron main process (window, local storage, sign-in, cloud sync)
preload.js   Saves/loads data, close button bridge
app/         The app itself (index.html)
supabase/    Database schema
```

## License

MIT
