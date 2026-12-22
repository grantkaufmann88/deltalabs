# Temporary assistant deployment

The assistant source is published in `grantkaufmann88/deltalabs/assistant` at the user's request. All existing website files are preserved. The `assistant/index.html` page is an honest setup page, not a live backend or a simulated account connection.

## Deploy the real backend

In Render, create a Blueprint from `https://github.com/grantkaufmann88/deltalabs`, using branch `main` and Blueprint path `assistant/render.yaml`. The manifest isolates this directory, creates one paid web service with a persistent disk, and leaves automatic deployment off. Review Render's charges before applying. No Render resources have been created in this session.

Supply `APP_URL` as your real HTTPS backend origin, plus `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a valid `ANTHROPIC_API_KEY` in the host's environment settings. Never enter secrets into GitHub files or GitHub Pages. The manifest generates the encryption and bridge keys. Back up the encryption key securely with the data. Run one instance with durable `/data` storage.

Register the actual backend origin plus `/auth/google/callback` in Google and `/auth/spotify/callback` in Spotify. For hosted Spotify, set `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_EXPECTED_USER=gmk06` and `SPOTIFY_REDIRECT_URI` to the full HTTPS callback URL. Then sign in to the app as Grant and authorize the shared Spotify connection. Browser playback needs Premium and an explicitly enabled office browser.

GitHub Pages cannot run this app's Node/SQLite server. Do not serve `assistant/public/index.html` directly and expect Google login or backend APIs to work. The live assistant must be opened at its backend host address. A later website subdomain can point there without changing the website's existing pages. An exact `/assistant` live route requires host routing and application path-prefix work.

See `docs/MUSIC-WEB-AND-APIS.md` for Spotify and Claude web-search setup, and `docs/LAUNCH_APIS.md` for the other optional providers. Google credentials are not configured in the uploaded source. The screenshot-derived Claude key was rejected and must be replaced privately. Runtime `.env`, database files, microphone credentials and company account data are excluded.

Verification before publication: 73 JavaScript tests passed using fake providers, plus syntax checks. Live cloud startup, Google/Spotify authorization, browser audio and API calls are still unverified.
