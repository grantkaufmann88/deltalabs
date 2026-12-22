# Architecture · 0.3

The system has private person principals and a shared office principal. Jarvis and Ultron are private supervisors. TARS is a shared coordinator with a separate Google-authorized room cookie; the microphone app uses a revocable room-only device credential. Neither can select another person’s private mailbox or authorize a send through voice.

## Request flow

Human chat → durable prioritized job → supervisor → focused specialist runs → authorized tools → durable records → response and inline human reviews. Each specialist starts with a fresh input list and selected permitted knowledge. A background secretary run has no personal conversation history and returns `NO_UPDATE` when no new action is needed.

Runs are bounded to 150 seconds, 16 custom calls, four delegations and depth two. At most two jobs run at once; jobs in the same conversation are claimed serially. Background work uses a separate channel and can finish while a person chats. Inbox event IDs persist with attempts/backoff and are never silently dropped after a failed run. Reminders, briefings and announcements use deduplication keys.

Scopes are checked in application code before retrieval/model use. Private/company/project/task facts retain source and update time. TARS gets company knowledge and explicitly shared food profiles; private histories and unshared food preferences stay private. A supervisor can coordinate with TARS only using an exact excerpt of the current human request, not private retrieved text. Shared coordination logs do not publish full private review results.

## Commerce

`commerce` stores food quotes/orders, ride reviews and flight reviews/bookings, with immutable source payload, provider ID, price/currency, expiry, timestamps and actual state. `live_results` scopes search/menu/fare/offer IDs and their expiry. A model cannot fabricate an item or select a private cached result from another person.

Food quotes come from MealMe with `place_order=false`. A separate finalization is allowed only after human quote review, or explicit current intent under configured automatic food policy. The current location and confirmed delivery address must still match; profiles/allergy checks apply. One human request reuses its existing payable cart. Card/bank systems enforce food limits; the app reports confirmed spending. It cannot read a bank’s complete remaining allowance. Payment tokens stay in server configuration and are not sent to models.

Ride estimates use Google-resolved places and Uber’s current product/fare. Flights use Duffel offers and reprice before payment. Both require a named personal reviewer and a form for necessary contact/passenger data. Unknown or changed prices stop the booking. The implemented flight payment method is Duffel balance, not arbitrary raw company-card charging.

Before any financial side effect, state changes to `submitting`. A timeout/restart becomes `uncertain`; the code never blindly resubmits. Food can reconcile via the previously returned provider order ID. An interrupted ride/flight creation may require manual provider support because a reference may not have been returned. Stable client references improve tracing; no undocumented provider idempotency guarantee is assumed.

## Room app

`room_app/tars.py` is a separate local process. An on-device sherpa-onnx keyword spotter consumes idle microphone samples. A bounded prefix buffer and gate start network audio only after the wake phrase or a shared announcement. The configured real-time session exposes only the shared backend task gateway and an end-conversation function. Session-specific tool results cannot attach themselves to a newer connection. The app checks input/output audio support, handles interrupted speech playback, bounds queues, ends idle sessions and reports failures. Acoustic echo cancellation is expected from the room audio hardware; there is no custom echo canceller.

Pairing uses a random device secret plus a human code confirmed after room Google sign-in. Credentials deliver once, are stored privately on the device and can be revoked. Pairing does not copy Google refresh tokens or the OpenAI project key to the microphone. Personal and room cookies are independent. Server methods enforce room scope even when a caller forges a personal URL or voice tool call.

## Source map

| File | Responsibility |
| --- | --- |
| `src/server.mjs` | HTTP, Google OAuth, personal/room routes, API ACLs, WebRTC |
| `src/store.mjs` | Durable SQLite tables/migrations and encrypted tokens/location/profiles |
| `src/context.mjs` | Scope checks, selected knowledge, one-owner task claims |
| `src/profiles.mjs` | Supervisor policy and specialist operating instructions |
| `src/agents.mjs` | Tool allowlists, delegation, serial job claims, chat replies |
| `src/integrations.mjs` | Gmail/Calendar, incremental history, input validation |
| `src/commerce.mjs` | Current location, food profiles, MealMe, Maps, Uber, Duffel |
| `src/worker.mjs` | Mail/calendar monitoring, secretary retries, reminders, order polling |
| `src/room.mjs` | Pairing, restricted room device identity, shared voice configuration |
| `public/app.js` | Personal chat, calendar, inbox, company messages, inline review forms |
| `public/room.js` | Separate room sign-in, pairing and voice interface |
| `room_app/` | Continuous local wake phrase and streaming room audio |
| `bridge/` | Outbound allowlisted office printing / slicer bridge |

## Extending the platform

Use a narrow provider adapter and typed permission group. Keep user identity out of model-selectable arguments. Validate real IDs, prices and scope server-side. External actions need appropriate user intent/review, persisted state and uncertainty recovery. Agent configuration cannot introduce unrestricted HTTP, shell commands or a model-callable approval function.

The current backend is one process with local SQLite and persistent files. A cloud migration must retain secrets, data and a durable disk. Horizontal scaling requires an external transactional database, worker leases and shared file storage. Do not point multiple container replicas at this SQLite volume.

No live provider or audio/device acceptance test was available in this environment. The code and fake-provider tests establish implementation behavior; they do not establish business API access, bank authorization, menu coverage, acoustic performance or physical output. See README for connection requirements and explicit unfinished capabilities.

## Company collaboration additions

`src/chats.mjs` owns explicit conversations/memberships, context-bound encrypted messages, file grants, read/notification settings, verified directory enrollment and durable agent deliveries. Private assistant DMs and shared groups have distinct scopes. Model-origin messages can target current-chat agents only; current-human TARS handoffs carry a server-verified task excerpt. Root/depth limits prevent agent loops. Legacy voice/background output mirrors one-way into authorized default chats. Operations history is not automatically sent to the room microphone.

`src/files.mjs` seals local artifacts and restricts generated file types. `src/company.mjs` checks Drive ancestry and every human participant’s provider permissions before reading, and stores immutable human reviews before creating Google Docs. It never changes Drive sharing. `src/meetings.mjs` handles opt-in, reviewed Recall bots, verified/deduplicated events, scoped transcripts and proactive private secretary follow-up jobs. `public/company-chats.js` provides the compact conversation list, directory selector, attachments and notification preferences.

Secrets and some sensitive bodies are encrypted using the existing Node crypto implementation; the whole host/backup still needs encryption for database metadata/other fields and historical pages. The backend/model/provider trust boundary is documented in SECURITY.md. This is not E2EE and no independent security audit was performed.
