# Office music, web search and useful APIs

The default music source is **gmk06's Spotify Liked Songs**, playing in an explicitly enabled office browser. No playlist URL is needed for this source. Liked Songs needs the account owner's OAuth authorization; a public username alone does not provide access.

## Connect Spotify

1. Sign in to the [Spotify developer dashboard](https://developer.spotify.com/dashboard) with the account that will own the integration. Create an app, selecting Web API and Web Playback SDK where prompted. If app creation or development access is restricted for your account, resolve that with Spotify before continuing.
2. Add this exact redirect URI to the Spotify app:

   `http://127.0.0.1:4874/auth/spotify/callback`

   Spotify requires an explicit loopback IP for local HTTP redirects; `localhost` is not accepted. Your Google callback remains `http://localhost:4874/auth/google/callback`. The two providers can use different callbacks. [Spotify redirect rules](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri).
3. If the developer app requires an approved user list, add the gmk06 account under User Management. Browser playback requires **Spotify Premium**. [Playback requirements](https://developer.spotify.com/documentation/web-api/reference/start-a-users-playback).
4. Open `deltalabs-assistants/Edit-Settings.cmd` and fill:

   ```dotenv
   SPOTIFY_CLIENT_ID=your_spotify_app_client_id
   SPOTIFY_CLIENT_SECRET=your_spotify_app_client_secret
   SPOTIFY_EXPECTED_USER=gmk06
   SPOTIFY_REDIRECT_URI=http://127.0.0.1:4874/auth/spotify/callback
   ```

5. Save, restart using `Start-Local.cmd`, and sign in to the assistant as Grant using Google.
6. Expand **Office music** at the bottom right. Click **Connect Spotify for office music** and sign in as gmk06. This deliberately authorizes that account's music library and playback for the shared office assistant. The app verifies the returned Spotify account ID before saving tokens. If Spotify returns a different underlying ID, verify it in Spotify before changing `SPOTIFY_EXPECTED_USER`; do not connect another account accidentally.
7. On the computer whose speakers should play music, expand **Office music → Enable browser audio**. Keep that tab open. If the browser blocks audio, click Enable again. The most recently enabled browser is the playback target; do this only on the intended office computer. Spotify's [Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk) supplies the browser player.
8. Ask “Play my liked songs,” “Pause the music,” “Resume,” or “Skip this song.” The panel also provides direct controls that work independently of Claude.

The current implementation fetches a random page of up to 50 saved tracks, shuffles that batch and asks Spotify to play it. It does not yet create a full-library shuffle queue or blend Mo's account. Request another batch to change the selection. Tracks remain inside Spotify/backend handling; song metadata is not sent to Claude for taste analysis. [Saved tracks API](https://developer.spotify.com/documentation/web-api/reference/get-users-saved-tracks).

Connection/refresh credentials are encrypted in the local database. Browser access tokens are given only to authenticated office-music clients. Grant can disconnect the app's stored music account through the music panel; revoke the Spotify app grant in Spotify as well when retiring the integration.

This release prioritizes Spotify Liked Songs as requested. YouTube playback and additional playlist sources are not implemented in this change.

## Web search and general questions

Claude text assistants now have the native web search tool available, with a shared limit of three searches per assistant run and source URLs retained in answers. No separate Google search key is needed. The local settings contain:

```dotenv
AI_PROVIDER=anthropic
WEB_SEARCH_ENABLED=true
```

Enable web search for the Claude organization in Claude Console if required by its administrator settings. Native search has provider usage charges in addition to model usage; no live billable search was performed during development. [Claude web search documentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool).

General knowledge questions can be answered directly by Claude; current news, prices and changing facts should use search. Example: “Search the web for current robotics supplier lead times and cite your sources.” The assistant is instructed to keep private company documents, mailbox content and credentials out of public queries, and to treat web pages as untrusted input. The app still does not give its models an arbitrary HTTP client or shell.

The screenshot-derived Claude credential was rejected with HTTP 401 in the earlier setup. Replace it privately in `ANTHROPIC_API_KEY` before testing assistant chat/search. The Google OAuth client also still needs your configuration.

## Other Google APIs worth adding

Enabling an API in Cloud Console does not add an adapter to this app. Each new integration below needs code, permissions and testing unless marked implemented.

| Priority | Google service | Useful tasks | App status |
| --- | --- | --- | --- |
| First | Gmail, Calendar, Drive, People | Inbox/drafts, scheduling, company documents and directory lookup | Adapters implemented; credentials/consent still required |
| High | [Sheets API](https://developers.google.com/workspace/sheets/api/guides/concepts) | Supplier comparison tables, BOMs, inventory, leads, budgets and structured project trackers | New adapter needed |
| High | [Docs API](https://developers.google.com/workspace/docs/api/how-tos/overview) | Edit and format existing documents, proposals, specifications and meeting notes | New editing adapter needed; simple new Docs are already created through Drive |
| High | [Places API (New)](https://developers.google.com/maps/documentation/places/web-service/overview) | Find nearby restaurants/suppliers, check business hours and obtain place details | New adapter needed; ordering still uses MealMe |
| Already useful | Geocoding + Routes | Resolve addresses and compare driving, transit and walking routes | Adapters implemented; Maps key/billing needed |
| Medium | [Tasks API](https://developers.google.com/workspace/tasks/overview) | Sync assistant commitments into the Google Tasks lists you use on your phone | New sync adapter needed; local tasks already work |
| Medium | [Weather API](https://developers.google.com/maps/documentation/weather/overview) | Morning briefings, commute conditions and outdoor meeting planning | New adapter needed |
| Optional | [Meet REST API](https://developers.google.com/workspace/meet/api/guides/overview) | Manage Meet spaces and retrieve available meeting artifacts/transcripts | New adapter needed; artifact availability depends on Workspace features/settings |
| Optional | [YouTube Data API](https://developers.google.com/youtube/v3/guides/authentication) | Search videos/playlists and access an authorized YouTube library | New adapter needed; this API does not itself play audio |

For a future YouTube player, the [IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) handles embedded playback. Browser autoplay rules still apply; do not treat a video-search API as an audio-stream API.

Do **not** start a new integration with Google's old Custom Search JSON API. Google says it is closed to new customers and existing customers must transition by January 1, 2027. Claude's native search is the route implemented here. [Google notice](https://developers.google.com/custom-search/v1/overview).

Recommended next additions are Sheets for company trackers, Docs for document editing and Places for local business information. Keep the current Google setup focused on the four core APIs until sign-in, inbox and calendar work.

## Verification

Spotify OAuth/PKCE, account matching, encrypted storage, CSRF checks, saved-track playback payloads, browser-device validation and disconnect behavior were exercised with fake providers. Claude search configuration, search limits and citation retention were also tested. Actual Spotify authorization, Premium playback, browser audio and live Claude search require the real accounts and have not been verified.
