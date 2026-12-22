# DeltaLabs API and launch checklist · 0.3

Use **grant.kaufmann@getdeltalabs.com** to own the Google Cloud project, vendor accounts, billing and recovery contacts. Put the Cloud project under the **getdeltalabs.com** Workspace organization when available. Mo uses **mo.jihad@getdeltalabs.com**. Credentials for this backend are separate from ChatGPT connections.

## Required first: sign-in, Gmail, calendar and assistants

| Service | Obtain / enable | Runtime settings | Status in this build |
| --- | --- | --- | --- |
| Google Cloud / Google Identity | A Web application OAuth client in the company-owned project; client ID and client secret; internal company consent configuration where available | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth implemented. No real project/client was created in this environment; Cloud Console access was blocked. |
| Gmail API | Enable in that project; each person grants their own mailbox access | Same Google OAuth client | Reads inbox/message bodies, monitors changes and prepares approval-gated replies. No mailbox is connected in the supplied files. |
| Google Calendar API | Enable in the same project | Same Google OAuth client | Availability, events, reminders and reviewed meeting invitations. |
| OpenAI API | Company API project/key with billing and access to the configured text and real-time models | `OPENAI_API_KEY`; optional `OPENAI_MODEL`, `OPENAI_REALTIME_MODEL` | Responses and voice adapters implemented. API billing is separate from ChatGPT. |

For localhost, register exactly `http://localhost:4874/auth/google/callback`. For a shared HTTPS host, register that host’s `/auth/google/callback` and set the same origin in `APP_URL`. Grant and Mo use the same backend and OAuth client, with independent tokens. Configure Google Workspace MFA/passkeys and app access policy in the company account.

Double-click `Initialize-Local.cmd` once, edit the generated `.env` privately, and use `Start-Assistants.cmd`. The initializer creates the encryption key and office bridge secret. Sample mode requires no credentials and must not hold sensitive company data.

## Company people and Google Drive

| Service | Obtain / enable | Settings / authorization | Status |
| --- | --- | --- | --- |
| Google People API | Enable in the company project; Workspace directory sharing must allow lookup | OAuth `directory.readonly` | Search a full name, see the exact work email and select the matching person. Only `@getdeltalabs.com` results are eligible. Grant or Mo must enroll new people from verified directory results. Domain membership alone does not authorize sign-in. |
| Google Drive API | Enable; choose an approved company folder or Shared Drive folder | `GOOGLE_DRIVE_ROOT_FOLDER_ID`; OAuth `drive.readonly` + `drive.file` | Reads Google Docs/plain text/CSV and prepares new Google Docs for content/sharing review. Creation imports text using Drive, so Google Docs API is not required for this adapter. |

Reconnect Google after adding these permissions. `drive.readonly` is a broad provider permission over files the account can read; the backend additionally restricts itself to the selected folder and verifies file access for every human in the chat. It rejects public/external sharing and Google Group sharing that it cannot verify. Folder and scope controls are both required. It does not silently alter Google Drive permissions. Approve a document review before publishing private chat content into the company folder. Agents can create encrypted local text/Markdown/CSV/VTT files directly within their chat.

A Drive folder has not yet been selected. Keep Drive operations disabled until its access model is approved. Do not use a folder containing unrelated personal or externally shared files.

## Ordering, transportation and travel

| Capability | Provider/account to arrange | Credentials / settings | Important launch dependency |
| --- | --- | --- | --- |
| Food, drinks and delivery | Authorized **MealMe API** account, service coverage and a saved company payment method managed by the provider | `MEALME_API_KEY`, `MEALME_PAYMENT_METHOD_ID`; initially `FOOD_AUTO_ORDER=false` | Confirm real location, delivery contact, allergies and live checkout behavior. The bank/card enforces food caps. The app never collects raw card numbers/CVC. |
| Current addresses, transit/driving/walking | **Google Maps Geocoding API + Routes API**, enabled with production billing | Restricted server `GOOGLE_MAPS_API_KEY` | Keep this key on the backend. Restrict APIs and server IPs when practical. Browser geolocation requires HTTPS or localhost and user permission. A fixed room microphone uses the approved room address. No Places API is required by this build. |
| Uber rides | Approved **Uber for Business Guest Rides** integration with production access and an organization to bill | `UBER_ORGANIZATION_ID`, `UBER_GUEST_RIDES_TOKEN` | Obtain the OAuth token through the approved business app/client credentials. The current app consumes the token; provisioning/refresh remains operational setup. Consumer Uber passwords are not an API credential. Booking requires current fare and human review. |
| Flights | **Duffel** account; test token first, then approved live access and a funded balance for the implemented payment method | `DUFFEL_ACCESS_TOKEN` | Searches/filtering/repricing/reviewed instant booking are implemented. Initial flow supports 1–8 adults. Bags, children/infants, changes/refunds and direct raw-card payment need additional work. |

MealMe is the implemented food ordering route. A DoorDash consumer login is not a general public ordering API, and DoorDash merchant/Drive dispatch APIs are not substituted for buying lunch. Direct DoorDash/Uber Eats consumer-account checkout, Lyft and Waymo booking are not implemented. Do not obtain unrelated API plans expecting those connections to appear automatically.

Amazon, McMaster and JLCPCB procurement currently uses reviewed supplier checkout links and human-confirmed receipts, not a general autonomous purchasing API. Spotify is a search-link feature only. Printing uses the local bridge and configured printer queue, not a paid cloud printing API. No banking API is required; configure payment limits with the company’s bank/card provider.

## Zoom joining and meeting follow-up

The implemented optional joining adapter is **Recall.ai Meeting Bots**, which joins as **DeltaLabs Notes (AI)**. It is a distinct third-party audio/transcript processor, not a native Zoom-only integration. It remains disabled pending company approval.

Obtain:

- A Recall.ai company workspace/API key and selected region: `RECALL_API_KEY`, `RECALL_REGION`.
- Its **workspace verification secret**: `RECALL_WEBHOOK_SECRET`. New accounts use `webhook-*` signing headers; older Svix accounts must use the corresponding endpoint signing secret.
- A stable public HTTPS callback at **`APP_URL/api/webhooks/recall`**, even if the backend is locally hosted. Subscribe to `transcript.done`, `transcript.failed` and the bot status events needed by your workspace. Configure callbacks in Recall’s dashboard. The app verifies the raw-body signature and timestamp, deduplicates events and processes them asynchronously; it does not poll bot status.
- Approval of the provider’s data-processing terms/region/retention and a meeting recording-consent process. Only then set `MEETING_BOTS_ENABLED=true`.

For standard Zoom guest meetings, Recall’s documented bot flow needs the meeting URL. Host admission, passcodes and recording permissions still apply. SSO-only, authenticated, registration-required and other special meetings may need additional Zoom/Recall configuration and are not silently bypassed.

A signed-in person reviews every bot request, explicitly confirming recording permission and provider processing. The configured recording-media retention is **24 hours**; this does not promise deletion of all provider metadata or downstream copies. Notes/transcripts saved in this app have their own storage lifecycle. Provider contracts and deletion behavior must be checked before sensitive meetings.

After a verified transcript event, the app preserves speaker/timestamp evidence, attaches an encrypted transcript file to the authorized chat and queues each participating person’s secretary to extract decisions, create follow-up tasks and prepare emails/second or third meeting proposals. Ambiguous dates, owners or recipients require confirmation. **Emails and invitations still require the owning person’s approval.** Joining, recording and transcription have not been tested with a live Zoom account here.

A Zoom-native alternative uses a Zoom app with RTMS permissions and suitable account/developer entitlements, or post-meeting cloud-recording/transcript access. That adapter is not implemented in this release; do not provision both approaches unless deliberately choosing to build it. Recall is optional, not required for basic chat/Gmail/Drive use.

## Company chat and notifications

The backend seeds Grant–Mo, Grant–Jarvis, Mo–Ultron and Operations (Grant, Mo, Jarvis, Ultron, TARS). People and agents are selected by identity, not display name alone. Search offers the personal lead assistants and shared specialists; private worker configurations stay behind their owner’s supervisor rather than being published as company chat members. Group admins can add/remove members; adding a member exposes the conversation’s existing history/files and the dialog states this. Each person controls All / Mentions / Off independently per chat.

No external chat API, Slack subscription or Firebase project is needed. The app owns its chat database. Browser notifications are optional and use a generic preview. They require a running browser/tab; mobile/Web Push delivery when the app is closed is not implemented and has no credentials to configure yet.

## Hosting/security settings

`TOKEN_ENCRYPTION_KEY` and `OFFICE_BRIDGE_TOKEN` are generated locally. Keep them out of prompts, source control and downloadable packages. Back up the encryption key separately and securely; losing it prevents recovery of encrypted tokens/messages/files. Local HTTP binds to loopback by default; remote hosting requires HTTPS. Personal sessions last 12 hours.

Encrypt the whole host disk and backups (for example, your operating system’s disk encryption or encrypted AWS volumes later), since message/file encryption does not encrypt every database field, metadata, historical freed SQLite page or existing backup. For AWS, use one durable backend initially, HTTPS, private networking and managed secrets/IAM roles. AWS credentials are not needed for local use.

The build has access-control and fake-provider tests, not an independent security audit or a production certification. Read `SECURITY.md` before storing sensitive company information. API terms, billing and provider data-handling approvals are company account decisions, not supplied credentials.

## Official references checked for this release

- Google OAuth: https://developers.google.com/identity/protocols/oauth2/web-server
- Google People directory: https://developers.google.com/people/api/rest/v1/people/searchDirectoryPeople
- Drive scopes: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Drive imports: https://developers.google.com/workspace/drive/api/guides/manage-uploads
- OpenAI data controls: https://developers.openai.com/api/docs/guides/your-data
- MealMe quote/order API: https://docs.mealme.ai/reference/post_order_v4
- Maps Routes: https://developers.google.com/maps/documentation/routes/get-api-key
- Uber Guest Rides: https://developer.uber.com/docs/guest-rides/introduction
- Duffel flights: https://duffel.com/docs/guides/getting-started-with-flights
- Recall Zoom behavior: https://docs.recall.ai/docs/zoom-overview
- Recall bot creation: https://docs.recall.ai/reference/bot_create
- Recall verification: https://docs.recall.ai/docs/authenticating-requests-from-recallai
- Recall retention: https://docs.recall.ai/docs/storage-and-playback
- Zoom-native alternative: https://developers.zoom.us/docs/rtms/meetings/getting-started/
