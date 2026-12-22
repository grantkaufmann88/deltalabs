# Build status · December 22, 2026

Version 0.3 is a local-first implementation with synthetic standalone previews. It is not deployed on Grant's laptop or a production server.

## Completed in code

- Minimal black/white interface: Assistant, Calendar, Inbox and company Messages.
- Google OAuth for exact allowlisted accounts, Jarvis/Ultron private contexts, shared TARS coordination and company DMs.
- Durable background secretary jobs, inbox-change retries, briefs, reminders, task ownership and fresh specialist contexts.
- Separate room Google session and revocable microphone pairing, local HEY TARS keyword gate, real-time audio and backend tools.
- MealMe food discovery/menu/quote/checkout/status adapters; current location, confirmed delivery contact, permissioned preferences and confirmed order history.
- Bank-enforced food caps, optional explicit-intent automatic checkout, immutable quote validation, duplicate-finalization prevention and uncertain-result recovery.
- Google Maps routes, Uber Guest Rides estimates/reviewed booking and Duffel flight search/repricing/reviewed instant booking.
- Outbound office bridge for approved PDF spool submissions and Bambu Studio handoff.

## New in 0.3

Explicit personal/group chats with exact participant identities, full-name Workspace directory lookup, verified company enrollment, per-chat notifications/read state, context-bound encrypted messages, file handoffs, generated chat files and bounded durable agent messaging. Group tasks/files/history stay scoped to their members. Drive folder/participant permission checks precede reads; publishing generated Docs requires a human content/sharing review. Optional Recall bot requests require recording/provider review and signed asynchronous callbacks; transcript ingestion queues private secretary follow-ups. No live provider account was connected.

## Verification performed

68 JavaScript tests and 6 Python tests passed. JavaScript/Python syntax checks, local HTTP asset/authentication smoke checks, and standalone-preview script checks passed. Tests exercised fake provider responses; they did not spend money, send live mail or control hardware. Interface tests use a small DOM harness, not a rendered browser. The cloud browser could not reach this workspace's localhost.

Read docs/LAUNCH_APIS.md for the full account/credential list and docs/SECURITY.md for the trust model and remaining deployment obligations. No Drive folder is selected and meeting bots remain disabled.

## Connections still required

Google OAuth and OpenAI project credentials; authorized MealMe access plus a provider-managed saved payment method; billed Google Maps access; authorized Uber Guest Rides business credentials; Duffel flight access and funded balance. These are independently configured server credentials, not inherited ChatGPT connections.

Install and pair the native room app on the actual microphone computer, download the keyword model, and test wake accuracy, echo handling, interruption and latency. The native app expects acoustic echo cancellation from room hardware. Configure and verify the physical office bridge separately. The backend host must remain awake for monitoring.

## Explicitly unfinished

Direct Lyft/Waymo booking; direct DoorDash/Uber Eats consumer-account integration; closed-app/mobile push; direct Zoom RTMS capture; direct Bambu print-start; flight changes/refunds, child/infant flows and direct raw-card flight payment. There is no claim of ChatGPT-equivalent voice polish or live-provider acceptance testing.

## Continue from Codex

Extract the source archive as a project and read the root `AGENTS.md`, `README.md` and `docs/ARCHITECTURE.md`. Keep the same authoritative running backend and data directory for both people. Moving the source does not transfer Google permissions, provider credentials, a running server or this chat's application history. Preserve `.env` and the database/files together when migrating an existing installation. Never commit credentials or personal data.
