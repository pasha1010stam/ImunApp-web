# ImunApp Web

Public deployable frontend for [ImunApp](https://github.com/pasha1010stam/ImunApp).

GitHub Pages deployment source: `docs/`.

This repository intentionally contains frontend assets only. Backend source, migrations, architecture, secrets, and private configuration remain in the private source repository.

Published frontend: https://pasha1010stam.github.io/ImunApp-web/

## Add ImunApp to an iPhone Home Screen

1. On the iPhone, open **Safari** and visit `https://pasha1010stam.github.io/ImunApp-web/`.
2. Wait for the app to finish loading.
3. Tap the **Share** button.
4. Scroll in the Share sheet and select **Add to Home Screen**.
5. Confirm or edit the name, then tap **Add**.
6. Launch ImunApp from the Home Screen icon.

Use the Home Screen icon for standalone launch. iOS PWA support varies by iOS/Safari version.

### Troubleshooting

- Add the app from Safari, not an embedded browser or Android-style install prompt.
- Use HTTPS; plain HTTP or `localhost` is not appropriate for permanent iPhone installation.
- If **Add to Home Screen** is not shown, check Safari/private-browsing restrictions and reload the deployed page.
- If an installed shortcut shows outdated content or does not get a new icon, remove and re-add it after the GitHub Pages deployment completes.
- If the page is blank or assets fail, verify the Pages workflow succeeded and clear website data for `pasha1010stam.github.io` before retrying.
- This PWA is not a native App Store app and should not be assumed to provide Apple Health or every native iOS capability.

## User accounts

The deployed app requires Supabase authentication before application data is displayed. User credentials are stored and verified by Supabase Auth, not in this repository. Profiles and health records should be stored in Supabase PostgreSQL and protected with row-level security.

Only the public Supabase project URL and publishable/anon key are safe to place in `docs/config.js`. Never place a Supabase service-role key in this public repository or in frontend code.

Supabase offers a free tier for development and small MVP use, subject to current limits and terms. The private source repository contains setup/migration information and configuration templates.
