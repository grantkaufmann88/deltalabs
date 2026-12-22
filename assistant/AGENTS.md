# DeltaLabs assistants — project handoff

Read README.md, docs/ARCHITECTURE.md, docs/SECURITY.md and docs/LAUNCH_APIS.md before changing behavior. Preserve existing data and schema migrations. The app is local-first with one backend; cloud/AWS hosting is a later option. Do not publish this private project or create provider charges while testing.

## Product decisions

- Chat is the primary interface. Keep only Assistant, Calendar, Inbox and Messages in main navigation. Use black/white/neutral gray, no green. Food, printing, procurement and specialists are conversational workflows. Render necessary decisions as inline chat review cards.
- Jarvis serves Grant (`grant.kaufmann@getdeltalabs.com`); Ultron serves Mo (`mo.jihad@getdeltalabs.com`). Personal sign-in uses Google; additional company accounts are explicitly allowlisted.
- TARS is a separate room application with its own Google-authorized room cookie and paired microphone device credential. It has no personal Google token, private inbox, private conversation or unshared food preference access.
- The standalone microphone app listens locally for HEY TARS with sherpa-onnx, then opens a real-time voice conversation. Do not describe microphone/model/acoustic behavior as live-verified until tested on actual room hardware.
- The bank/card enforces food spending limits. Do not add an application monthly food cap. Record confirmed spending; handle declines and uncertain outcomes truthfully. Automatic food checkout is controlled by explicit server configuration plus current user intent. Confirm allergies and a delivery address; do not invent the usual or ETA.
- Email replies always require the owning person's explicit app approval. Travel/ride bookings and office devices use human reviews. Never blindly retry any uncertain external purchase, booking, send or print.
- Specialists receive fresh task contexts. All scopes are checked before model context is assembled. Private context cannot be forwarded to TARS; coordination takes a verbatim excerpt of the current human request only.
- Secretaries run as durable background jobs, with retry/backoff and deduplicated reminders. They communicate useful changes into the personal chat. There are no arbitrary shell/model approval tools.

## Integrations and truthful state

MealMe has implemented live search, menu, quote, finalize and polling adapters. Google Maps has geocoding and Routes adapters. Uber Guest Rides has estimates and reviewed booking; it needs an authorized business account. Duffel has flight search, repricing and reviewed instant booking using its funded balance. APIs require independent credentials and provider access; connected ChatGPT plugins do not configure this app. Lyft/Waymo booking, direct Zoom RTMS capture, historical email-style training and direct Bambu print-start are not implemented. Never relabel a handoff as a connected booking.

Raw company card numbers/CVC do not belong in prompts, repo files or the database. Store the provider's saved payment-method token in server configuration. Keep .env, credentials, models, data and native app state out of the source archive.

## Verification

Run `npm run check`, `npm test`, and `python -m unittest discover -s tests -p '*_test.py' -v`. Provider tests use fakes. Interface tests are a lightweight DOM smoke harness, not a real layout test. No live provider purchases or physical printers are tested in the build environment. Regenerate standalone synthetic-data previews with `npm run preview:export`; keep them separate from the live backend.

## Version 0.3 invariants

Use `src/chats.mjs` for new personal/group messages and agent handoffs. Preserve membership checks, context-bound encrypted records, per-chat files/tasks, directed delivery limits and private assistant isolation. Shared chats always run with shared permissions, even when a personal agent is present. Never expose another chat through legacy state/room endpoints. Directory candidates must come from verified company profiles; do not enroll arbitrary typed addresses. Drive publishing and Zoom bot requests require human review. Meeting bots remain disabled until the company approves the provider and configures credentials/callbacks. Browser notifications are tab-dependent, not mobile push. Keep exact source and setup/preview Library identities when replacing deliverables.
