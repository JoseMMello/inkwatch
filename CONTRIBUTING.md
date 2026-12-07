# Contributing to inkwatch

Thanks for helping! Bug reports, translations and small, focused pull requests are all welcome.

## Ground rules

- **No runtime dependencies.** The hook and the server use only Node 18+ built-ins; the page uses no framework and no CDN.
- **Local only.** Nothing may send data off the machine. New endpoints must keep the existing checks (session folder only, token + Origin for writes, the access key off loopback).
- **The hook must never get in the agent's way:** no stdout, never throw, always exit 0, stay fast.
- **No hard-coded UI text:** every visible string goes through the locale files (see below).

## Running the tests

```bash
npm install                 # installs playwright-core (dev only)
npm run browsers            # first time only: downloads Chromium and WebKit for Playwright
npm test                    # unit + locale tests, no browser
npm run test:e2e            # browser suites on Chromium and WebKit, against examples/demo-shop
```

The browser tests copy `examples/demo-shop` to a temp folder, write a scripted session (see `test/fixture.mjs`) and start their own server, so they never touch your real `~/.inkwatch` or `~/.claude`. To use a local Chrome instead of Playwright's Chromium, set `CHROME_PATH`; to use another playwright-core, set `PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs`.

`npm run docs:media` regenerates the README screenshots and GIF (needs `ffmpeg`).

## Adding a translation

1. Copy `public/locales/en.json` to `public/locales/<code>.json` (a BCP 47 code such as `es`, `fr`, `de`, `ja`, `pt-PT`).
2. Translate the values, not the keys. Keep `{placeholders}` exactly as they are. Plural entries are objects (`{ "one": "...", "other": "..." }`): add the plural categories your language needs (`zero`, `two`, `few`, `many`…), as defined by [Intl.PluralRules](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules). Set `_meta.language` and `_meta.label`.
3. Register it in `public/locales/index.json` (`"<code>": "Name in that language"`).
4. Run `npm test`: it checks that every English key exists in your file with the same placeholders. Missing keys fall back to English at runtime.
5. Optional: CLI messages (installer and server) live in `lib/cli-i18n.mjs` and the shell scripts as English/Portuguese pairs; open an issue if you want to add a language there.

## Pull requests

- One topic per PR, with a short description of what changes and how you tested it.
- Run `npm test` and, for UI changes, `npm run test:e2e` before opening it.
- Add an entry under "Unreleased" in `CHANGELOG.md`.
