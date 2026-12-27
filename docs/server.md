# Server (not deployed)

**Decision (27 December 2026): patient data stays on the device.** So this server is not needed: AI writing uses the doctor's own key from the browser. The code is kept in case several devices ever need to share reports.

The app works without a server. The code in `supabase/` is ready for one, but **nothing has been deployed and the app does not send reports to it yet**. Reports stay on the device.

## Decide before ever using it

1. Where patient data may be stored outside the device, with a legal opinion on the Egyptian Personal Data Protection Law (No. 151 of 2020), including storage abroad and sending de-identified findings to an AI provider.
2. Who pays for hosting, and who holds the administrator account.

## What is written

- Tables for clinics, members, patients, reports and an access log. Roles: doctor, technician, admin.
- Rules enforced by the database: a clinic sees only its own data; only a doctor approves; a final report cannot be edited or deleted; opening a report is logged; an admin manages accounts but does not see patients.
- `narrative` function: keeps the Anthropic key on the server, checks the sign-in, and enforces a monthly limit per clinic.

`npm run test:db` checks the rules on a local database. The function is tested against a stand-in for the Claude API; it has **not** been run against the real model.

## Not written yet

Moving reports between the app and the server, creating accounts from the app, and a scheduled off-site backup. These depend on the decisions above.

## Turning on the AI function

1. Create a Supabase project and run `supabase db push`. Turn off public sign-up. Turn on two-step sign-in.
2. Create the first clinic and its members in the SQL editor.
3. `supabase secrets set ANTHROPIC_API_KEY=… APP_ORIGIN=https://<your page's origin>` (optional: `AI_MODEL`, default `claude-haiku-5-5`), then `supabase functions deploy narrative`.
4. Add sign-in and a call to the function in `src/ai/client.ts`, and allow the server's address in `scripts/publish.mjs`.
