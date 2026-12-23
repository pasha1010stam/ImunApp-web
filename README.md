# ImunApp Web

Public deployable frontend for [ImunApp](https://github.com/pasha1010stam/ImunApp).

GitHub Pages deployment source: `docs/`. This repository intentionally contains deployable frontend assets only. Backend source, migrations, architecture, secrets, and private configuration remain in the source repository.

Published frontend: https://pasha1010stam.github.io/ImunApp-web/

## MVP features

- Always-active Polina single-user experience; authentication is disabled
- Action-first Today check-in
- Water quick actions: 1 Cup (0.25 L), 2 Cups (0.5 L), 4 Cups (1 L)
- Custom water entry
- Steps/distance and training entries
- Previous/next date navigation
- Copy yesterday
- Activity streak
- Daily notes
- Day/week/month history with metric selection
- Trend and goal progress
- Dark mode, theme colors, glass size, custom training types, and in-app reminder settings
- Local profile
- JSON/CSV export and JSON restore
- Mobile vertical layout and iPhone safe-area-aware navigation
- Nunito Sans 800 greeting; 22px desktop / 18px iPhone

## iPhone installation

1. Open `https://pasha1010stam.github.io/ImunApp-web/` in Safari.
2. Tap **Share**.
3. Choose **Add to Home Screen**.
4. Confirm the name and tap **Add**.
5. Launch ImunApp from the Home Screen icon.

Use Safari rather than an embedded browser. iOS PWA support varies by iOS/Safari version.

## PWA refresh/cache

- Close and reopen the standalone PWA.
- Close/reopen Safari.
- Reload the deployed URL.
- If icon/app shell remains stale, remove and re-add the shortcut after deployment completes.
- Clearing Website Data for `pasha1010stam.github.io` can delete browser-local health records; export JSON first.
- iOS has no reliable desktop-style “update service worker” control.

## Local data

Current data is stored in browser `localStorage`:

- `imunapp-data-v1`
- `imunapp-settings-v1`
- `imunapp-account-v1`

Data is origin/browser/PWA-installation scoped and is not pushed to GitHub. Export JSON regularly for backup.

## Public/private boundary

This public repository should contain only deployable frontend assets and public configuration. Never place passwords, health records, Supabase service-role/admin keys, or private source configuration in `docs/`.

## Version

Public frontend version: `0.2.0`
