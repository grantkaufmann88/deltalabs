# DeltaLabs Assistants · 0.3

Music/search continuation: `../MUSIC-WEB-AND-APIS.md` covers the new shared gmk06 Spotify Liked Songs connection, office browser player and Claude native web search. These supersede the older music-link-only description below. Real account and audio tests are still pending.

Local continuation: Claude text/tool support is available. Set `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in `.env`. Voice continues to use OpenAI Realtime. See `../SETUP-FIRST.md` for updated setup; the original handoff below describes the OpenAI configuration. All 70 JavaScript tests pass with fake providers. The screenshot credential returned HTTP 401 and must be replaced.

Jarvis for Grant, Ultron for Mo, and a separate TARS room application. One persistent backend, separate Google accounts, reusable specialists, and a minimal black-and-white browser interface. Chat is the main way to work. Calendar, Inbox and company Messages are the only supporting navigation; food, devices, purchases and travel happen through conversation and necessary inline reviews.

## Version 0.3: company conversations and meeting workflow

The app now seeds Grant–Mo, Grant–Jarvis, Mo–Ultron and Operations with both people plus Jarvis/Ultron/TARS. Messages supports named groups, directory/agent search, attachments, per-person All/Mentions/Off preferences and unread state. Agents post as their server-assigned identity through a durable bounded queue. Shared chats do not grant access to private inboxes. Browser notifications use generic previews while the browser remains open; closed-app/mobile push is not implemented.

Text/Markdown/CSV/VTT files can be created and exchanged inside the authorized chat. Message bodies, queued prompts and local attachments are encrypted at rest. Remote hosting requires HTTPS. Read `docs/SECURITY.md`: this is server-managed encryption, not end-to-end encryption or a production security certification.

The new Drive adapter is restricted to an approved folder and checks permissions for every human in the chat. New Google Docs need content/sharing review before upload. Enable Drive and People APIs and reconnect Google for the additional scopes. Set `GOOGLE_DRIVE_ROOT_FOLDER_ID` only after choosing the company folder; no folder is configured in this package.

An optional Recall.ai adapter can request a visibly identified Zoom notetaker after human recording/provider approval. It verifies/deduplicates callbacks, saves scoped transcripts and queues proactive secretary follow-ups. It stays disabled until company approval and credentials are configured. It requires a stable public HTTPS webhook even with local hosting. No live Zoom meeting was joined during development. Follow-ups prepare email/invitation reviews; they do not send automatically.

**Full account/API checklist: `docs/LAUNCH_APIS.md`.** Google Cloud/provider accounts still require setup. No live project or credentials were created by this build.

## Try the sample workspace

Install **Node 24.13 or newer**. The backend and browser app require no npm packages.

```sh
npm run demo
```

Open **http://localhost:4874**. On Windows, double-click `Start-Demo.cmd`. The Google button is visible, with sample workspaces under a separate disclosure. The demo cannot access real accounts, charge a card, send email, book travel or print. Exported HTML previews also contain synthetic data only.

## Live Google sign-in and agents

1. Run `node src/setup.mjs` or `Initialize-Local.cmd`. This generates independent encryption and office-bridge secrets in a new `.env`, leaving an existing file untouched.
2. Create a Google **Web application** OAuth client, enable Gmail and Calendar APIs, configure the Workspace consent screen, and register this exact redirect URI: **http://localhost:4874/auth/google/callback**.
3. Privately edit `.env`: add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `OPENAI_API_KEY`. Set models that are available to your API project if the defaults are unavailable.
4. Run `npm start` or `Start-Assistants.cmd`. Open **http://localhost:4874** and sign in with your company Google account. The first sign-in requests the inbox/calendar permissions. If permissions were declined, use the profile menu to connect Google again.
5. Verify calendar/inbox synchronization and a harmless approval-gated email to your own test address before business use.

| Person | Exact primary Google account | Lead |
| --- | --- | --- |
| Grant | grant.kaufmann@getdeltalabs.com | Jarvis |
| Mo | mo.jihad@getdeltalabs.com | Ultron |

Google controls password/passkey/MFA authentication; the app issues an HttpOnly session only after verifying an allowlisted Google identity. There is no separate app password or anonymous personal login. `TEAM_MEMBERS_JSON` can allowlist additional company members, for example `[{"id":"alex","name":"Alex","email":"alex@your-company.com","assistant":"Assistant"}]`. Restart the backend after changing the directory. Company conversations use explicit membership and server-side access checks. New company accounts can also be enrolled by Grant or Mo from verified Workspace directory results.

This app’s credentials are separate from connections in ChatGPT. Never paste credentials into an assistant prompt or commit `.env`. OpenAI API usage belongs to the configured API project. Back up the data directory and token encryption key securely together.

## How the assistants work

Jarvis and Ultron each have a private conversation, task list and permitted knowledge. Specialists start with a fresh task context rather than inheriting the supervisor’s history. Secretary, food, engineering/procurement, software, transportation, travel and music profiles have distinct instructions and installed tool permissions. Ask the assistant to create or edit a specialist; it cannot install arbitrary code or grant itself new external credentials.

The server keeps watching while browser tabs are closed, **as long as the backend host stays running**. It polls Google about once a minute, persists incremental inbox changes, drains durable secretary jobs, retries failures with backoff, sends deduplicated meeting/commitment reminders and adds a morning briefing to personal chat. New human messages get priority over background work. This is continuous software monitoring with event-driven model calls, not an expensive model loop that thinks continuously. Browser notifications are available while the browser remains running; closed-app/mobile push is not implemented. Updates remain in chat when reopened.

Private/company/project/task knowledge retains a source and update time. Application checks enforce scopes before model context is selected. Shared coordination passes only a verbatim excerpt of the current human request to TARS, with no private mailbox/history forwarding. Shared food preferences are a separate explicit opt-in.

## Real food ordering

The food feature has **MealMe API adapters** for live store search, inventory/customizations, an unplaced all-in quote, finalization and order-status polling. It is not limited to external checkout links. An operational rollout still requires **an authorized MealMe account, API access and a saved payment method supported by that account**.

Set:

```text
MEALME_API_KEY=<provider API credential>
MEALME_PAYMENT_METHOD_ID=<saved company payment-method token>
GOOGLE_MAPS_API_KEY=<Maps key with Geocoding and Routes enabled>
FOOD_AUTO_ORDER=false
```

Enter company card details with the payment/ordering provider; configure its saved token here. Raw card numbers and CVC are not collected by this app or put into model context. The **bank/card enforces food spending limits**, as requested. The app reports confirmed spending and payment problems; it does not impose a monthly food cap or claim to know the bank’s remaining allowance.

On a personal device, a food request asks the browser for current location permission and captures fresh coordinates. Google Maps reverse geocoding fills the address when configured. Confirm the street address, suite, delivery name and phone before the first order or after moving. Personal location expires after 15 minutes; the app refreshes it on food requests. A microphone without location hardware uses the room delivery address configured once from a signed-in device, not IP-based location guessing.

Set food preferences and confirm allergy information in the account menu or tell your personal assistant. Explicitly share them with TARS for group orders. Past confirmed app orders inform the usual; existing DoorDash/Uber Eats histories are not automatically imported. A group order needs the participating people’s confirmed, permitted food profiles. Known allergies require human quote review rather than automatic ordering.

After live checkout, address, allergy and bank/card testing, set `FOOD_AUTO_ORDER=true` to let explicit requests such as “order us lunch,” “surprise us,” or “get the usual” finalize a current quote. Read-only questions, requests for options and negations do not authorize automatic checkout. Expired quotes, location/contact changes, changed preferences, unknown allergies and repeated finalization of the same order are blocked. Without automatic ordering, the quote appears as a review card in personal chat. No order is reported placed until the provider explicitly confirms it; uncertain results are reconciled and never blindly retried. Shared order updates reach both personal assistants and the room.

DoorDash and Uber consumer marketplace access is not assumed from their merchant/delivery APIs. No direct DoorDash/Uber Eats customer-account adapter is connected here. MealMe coverage and live behavior must be validated with the approved provider account; the supplied tests use mocked responses.

## TARS as a separate room app

Open **http://localhost:4874/room**. “Sign in for TARS” uses an authorized company Google account to create a **separate room session cookie**, without storing a personal Gmail/calendar token for the room. Personal sign-in in another tab remains separate. TARS can read shared tasks, approved company context, shared food preferences and permitted free/busy. It cannot open personal inboxes, private chats or unshared preferences, and voice recognition is not authentication.

For a computer with a microphone and speaker, install **Python 3.10+**, then:

```sh
python -m venv room_app/.venv
# Windows:
room_app\.venv\Scripts\python.exe -m pip install -r room_app/requirements.txt
room_app\.venv\Scripts\python.exe room_app/prepare_model.py
room_app\.venv\Scripts\python.exe room_app/tars.py --server http://localhost:4874 --pair
```

On macOS/Linux use `room_app/.venv/bin/python` instead. Linux also needs a working PortAudio installation/audio session for `sounddevice`. The setup script downloads the official sherpa-onnx English keyword model and tokenizes **HEY TARS** locally. The model is not bundled in the source archive.

The pairing command prints a URL and six-character code. Open the URL, sign in for TARS, and approve the matching code. A revocable room-only credential is saved privately on that device; neither the server’s OpenAI key nor a personal Google token is copied to the microphone app. Subsequently run `Start-TARS.cmd` on Windows or the `tars.py` command without `--pair`.

Idle microphone audio goes only to the local keyword spotter. On “Hey TARS,” the app streams real-time audio to OpenAI, supports backend tool calls, handles speech-start interruption, and returns to local listening after inactivity or “stop.” A short local audio buffer preserves the start of a request while the connection opens. Shared food announcements can be spoken during the microphone computer’s daytime hours. Ctrl+C stops capture. The browser room app also offers click-to-start WebRTC conversation as a fallback.

Use a USB speakerphone with acoustic echo cancellation for room testing. The native path has interruption handling but does not implement its own acoustic echo canceller. **The actual wake phrase model, microphone, speakers, accents, noise and latency have not been tested on your hardware. ChatGPT-equivalent voice polish is not claimed.** Network/API failures are surfaced and the app returns to local listening; no uncertain order is resubmitted automatically.

For unattended startup, use Windows Task Scheduler in the logged-in audio session, or adapt `room_app/tars-room.service.example` as a user service. The backend and microphone service are separate processes. This build environment cannot install persistent services on your powered-off laptop.

## Transportation and travel

| Capability | Adapter and connection requirement |
| --- | --- |
| Transit/driving/walking | Google Maps Geocoding + Routes API with a billed server API key. Real durations and transit steps only; no invented travel times. |
| Uber rides | Authorized Uber Guest Rides business OAuth token and organization ID. Provider-resolved pickup/drop-off, current product/fare, rider contact and explicit personal review before booking. |
| Lyft / Waymo | No direct booking adapter implemented. Do not describe these as connected. |
| Flights | Duffel offer requests, filters for cabin/stops/maximum price, ranked offers, repricing, passenger-detail form and explicit booking review. Needs live Duffel access and a funded Duffel balance for the implemented instant-booking payment method. |

Set `UBER_GUEST_RIDES_TOKEN`, `UBER_ORGANIZATION_ID`, and/or `DUFFEL_ACCESS_TOKEN` privately on the server. Token provisioning/refresh and provider business approval are account setup work; a guessed token is not access. The initial flight implementation searches 1–8 adults; child/infant flows, direct company-card flight payment, changes/refunds and airline-specific identity-document collection are not implemented. Price changes or expired offers require new review. An API order ID is a booking record; the app does not claim a ticket was issued without the provider’s corresponding state.

Ask in chat: “Compare transit and an Uber from the airport terminal to our office,” or “Find flights from BOS to SFO around these dates, nonstop if the premium is reasonable.” TARS can prepare a review for a named signed-in person. No ride or flight books through spoken identity alone. A timeout is uncertain and requires provider reconciliation before another booking.

## Email, meeting notes, procurement and devices

Every outgoing email still requires the owning person’s explicit app approval. Gmail sends use an immutable reviewed payload; uncertain results require checking Sent before a new request. Calendar proposals are reviewed before invites. Scheduling is not an atomic reservation across multiple Google calendars; review current conflicts before sending an invite.

Attach Zoom `.vtt` transcripts to chat to retain speakers/timestamps and identify commitments. Optional Zoom joining now uses the separately approved Recall.ai adapter described above; direct Zoom RTMS capture remains unimplemented. The earlier desktop’s email-training guide and full historical email analysis were not available as source files and have not been imported.

Attach PDFs or Bambu `.3mf` files and ask the assistant what to do. The outbound-only office bridge in `bridge/office_bridge.py` submits approved PDFs to one configured print queue or opens Bambu Studio for human slicing/start. A slicer opening is not a physical print. See `bridge/.env.example`; start in dry-run mode, then explicitly set `BRIDGE_DRY_RUN=false` for real jobs. The prior Brother queue name and Bambu installation paths need verification on the actual host.

Amazon/JLCPCB/McMaster procurement remains a reviewed supplier-checkout flow. The existing shared $100 Amazon procurement reservation limit is separate from the food bank/card policy. Direct supplier buying and direct Bambu print-start are not implemented.

## Local hosting and AWS later

One backend must stay awake and online. `localhost` refers to the computer opening the browser. For another device, use an existing SSH tunnel (`ssh -L 4874:127.0.0.1:4874 user@host`) or a stable HTTPS hostname/reverse proxy with matching Google redirect URI. HTTPS or localhost is required for browser microphone/location features.

```sh
docker compose up -d --build
```

The supplied compose setup binds port 4874 to loopback and retains `/data` in a persistent volume. For AWS later, run the same container as **one instance** behind HTTPS, migrate a consistent database/files backup, supply secrets and change `APP_URL` plus Google OAuth redirect settings. Multi-instance deployment needs a shared transactional database and distributed job leases first.

## Verification and limits

```sh
npm run check
npm test
python -m unittest discover -s tests -p '*_test.py' -v
npm run preview:export
```

Tests cover private scopes, Google identity binding, distinct room sessions/pairing, secretary retries, queue order, human approvals, real provider request shapes under mocks, quote expiry/location changes, menu IDs, allergies, duplicate checkout, uncertain outcomes, Maps transit, Uber fares, flight repricing, company DMs and the condensed interface. The small DOM harness is not a rendered browser/layout test. Python tests cover the local audio gate and device/model validation. No live purchase, ride, flight, wake-word inference, printer output or room acoustic benchmark has been performed. The cloud browser cannot reach this build workspace’s localhost, and package-registry access is restricted here. Complete local acceptance testing with the actual accounts and devices before unattended use.

See `AGENTS.md` for the current product decisions and `docs/ARCHITECTURE.md` for extension points. Official interface references are in `docs/SOURCES.md`.
