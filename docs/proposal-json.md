# Proposal / SOW as JSON (`fyntric-proposal`, version 1)

A proposal can be written by an AI tool and loaded into the ERP as a normal proposal: it gets a QT number,
revision 1, its lead / client / project links, and can be edited, revised, shared and accepted like any other.

**In the app:** open a lead, client or project → Documents → **Proposal from JSON**. Use **Copy AI prompt**,
paste it into ChatGPT, Claude, Gemini or similar with the requirement, then paste (or upload) the JSON it returns.
The ERP checks it, shows the total and any problems, and creates the draft.

The code that reads it is `src/lib/proposalJson.ts` (`parseProposalJson`, `importProposal`); the prompt and a full
example come from `aiPrompt()` and `exampleProposal()` there, so they always match the current proposal template.

## Shape

```json
{
  "format": "fyntric-proposal",
  "version": 1,
  "title": "Proposal: Multi-vendor e-commerce app",
  "subtitle": "Scope of Work & Commercial Quotation · Android & iOS",
  "date": "2026-11-30",
  "validUntil": "2026-12-15",
  "revisionNote": "",
  "client": { "name": "", "contact": "", "address": "", "email": "", "phone": "" },
  "facts": [{ "label": "Project duration", "value": "Maximum 3 months (90 days)" }],
  "sections": [{ "heading": "Introduction", "body": "This document defines…" }],
  "pricing": "hourly",
  "costBlocks": [
    {
      "title": "Development",
      "summary": "Design, development and launch",
      "rate": 650,
      "amc": true,
      "rows": [{ "heading": "A. UI/UX design" }, { "task": "UI/UX design: customer app", "hours": 32 }],
      "milestones": [{ "label": "Project initiation (advance)", "percent": 40 }]
    }
  ],
  "amcPercent": 15,
  "currency": "INR",
  "showPaymentMethods": true
}
```

- **Fixed price** instead of hours: `"pricing": "fixed"`, `"totalPrice": 500000`, `"milestones": [...]`, no `costBlocks`.
- A row's own `"rate"` overrides the block rate. Each list of milestones should add up to 100.
- Optional `"discount": { "type": "amount" | "percent", "value": 50000, "note": "Launch offer" }` comes off the final amount
  (milestone amounts follow the discounted total; the AMC stays on the full development cost).
- Optional `"currency"`: `INR` (default), `USD`, `AED`, `SAR`, `QAR`, `KWD`, `OMR`, `BHD`, `EUR` or `GBP`. Every amount is
  in that currency; foreign-currency proposals leave out the UPI box and show the SWIFT code from Settings.
- `client` only fills gaps: the lead's or client's saved details win.
- Section bodies: blank line = paragraph, `- ` bullets, `1. ` numbered, `## ` sub-heading, `| a | b |` table rows
  (first row is the header), `> ` note, `**bold**`. `[price]` on its own line places the price table.
  `{rate}`, `{total}`, `{amcPercent}`, `{amcAmount}`, `{amcBase}` and `{validDays}` are filled in from the pricing.
- Unknown keys are ignored. A later format version would be rejected with a clear message rather than misread.
