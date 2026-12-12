# Voice assistant (mic button)

A mic button at the bottom right of the ERP lets a team member speak (or type) a request, such as "check me in", "what's on my plate today?" or "add a follow-up for Acme tomorrow at 11". Claude does the work using the same tools as the Claude connector, as the signed-in person, so their role and the Firestore rules decide what is allowed. Anything that changes data shows a card with **Confirm** / **Cancel** first. Every change is in the activity log.

## Turning it on for a person

Admin → Users & roles. Each team member (admin, project manager, HR, sales, other staff) has an **Assistant on/off** switch. It is off for everyone by default. The mic button only appears for people who are switched on, and the server refuses requests from anyone else. Clients, investors and viewers never get it.

## Setup (once)

1. Create an API key at https://console.anthropic.com (Settings → API keys). Add billing credit there and set a **monthly spend limit** (Settings → Limits) so the cost can never run away.
2. In Vercel → Project → Settings → Environment Variables add `ANTHROPIC_API_KEY` (mark it Sensitive). Optional: `ASSISTANT_MODEL` (default `claude-sonnet-5-5`).
3. Redeploy. Until the key is set, the panel shows "The assistant isn't set up yet".

## Cost

Pay as you go, billed by Anthropic; no monthly fee. Roughly ₹1,500–3,000 a month for one person doing about 20 requests a day on the default model. Prompt caching is on to keep repeat requests cheap.

## Browsers

Voice input uses the browser's speech recognition: Chrome, Edge and Android work best. On iPhone, if the mic does nothing, type instead. Replies are read aloud; the speaker icon in the panel turns that off.

## How it works

- `src/app/api/assistant/route.ts` checks the Firebase sign-in, that the person is active and switched on, then calls `continueTurn`.
- `src/lib/assistant/run.ts` runs Claude with the ERP tools (`src/lib/mcp/tools*.ts`). Read-only tools run straight away; write tools stop and come back to the browser for Confirm/Cancel.
- `src/components/assistant/AssistantButton.tsx` is the button and panel. The conversation lives in the browser only; "New conversation" clears it.
