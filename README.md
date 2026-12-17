# Iyra Associates — Client Follow-Up Automation

Google Sheets + Apps Script + Gmail + Google Drive + Claude AI automation for tracking ITR, Insurance, and Mutual Fund follow-ups.

## Project Structure

- `AppsScript/` — Google Apps Script source files (`.clasp.json` configured for deployment)
  - `Config.js` — Sheet schemas (`Clients`, `Clients_Restricted`, `Obligations`, `Settings`, `Log`, `Form16_Verifications`, `AI_Reply_Suggestions`, `Dashboard`), default settings, date/ID helpers
  - `Code.js` — `Iyra Automation` custom menu and interactive prompts
  - `Setup.js` — Sheet initialization (`setupIyraSystem`) and fictional demo seeder (`seedDemoData`)
  - `ReminderService.js` — Settings-driven schedules (`ITR`, `Insurance`, `Mutual Fund`, and custom `<TYPE>_OFFSETS_DAYS`), dry-run & duplicate prevention
  - `EmailService.js` — Branded HTML & plain-text email reminders and `Filed`/`Paid` confirmations
  - `DocumentService.js` — Inbound Form 16 PDF detection (supports multi-PDF Part A + Part B), Drive archiving, inbound text email reply scanning (`STOP` / reschedule), and strict inbox filtering
  - `AIService.js` — Claude Messages API Form 16 verification + ITR-1/ITR-2 form hint + offline `AI_TEST_MODE` + staff approval handler
  - `ReplyService.js` — Client reply AI classification + immediate `STOP` opt-out + `reply_sidebar.html`
  - `TriggerService.js` — Daily 9:00 AM IST `runDailyWorkflow()` trigger, installable `handleSheetEdit(e)` automation, and staff daily summary email
  - `WebApp.js` & `dashboard_ui.html` — Editorial Web App dashboard (`doGet`, live KPIs, pipeline & weekly charts, inline status updates, Form 16/reply review queue, and one-click automation triggers)
  - `MigrationService.js` — One-time cleanup & import from legacy `List 2023 to` / `Raw_Import_ITR` sheet (scrubs passwords & PAN+DOB strings, moves misplaced referrers, deduplicates by PAN, isolates PAN/DOB into `Clients_Restricted`)
  - `LogService.js`, `ClientService.js`, `ObligationService.js`, `ValidationService.js`, `DashboardService.js`, `WhatsAppService.js`
- `tests/run_tests.js` — Offline Node.js verification suite with full Apps Script mocks

## Verification

Run the offline verification suite:

```bash
node tests/run_tests.js
```

## Step-by-Step Deployment & Go-Live Guide

### 1. Push Code to Google Apps Script
Copy `AppsScript/.clasp.json.example` to `AppsScript/.clasp.json`, put your own Google Apps Script `scriptId`, then run from `AppsScript/`:
```bash
clasp push
```
*(Or copy the `.js` / `.html` / `.json` files directly into your Google Apps Script editor.)*

### 2. Initialize Sheets & Secrets
1. Open the bound Google Sheet and run **Iyra Automation → 1. Initialize System**.
2. In **Apps Script → Project Settings → Script Properties**, add:
   - `GEMINI_API_KEY` = your Google AI Studio Gemini API key (default `AI_PROVIDER = GEMINI`), **or** `CLAUDE_API_KEY` if using `AI_PROVIDER = CLAUDE` (required when `AI_TEST_MODE` is `FALSE`).
3. Share the `Clients_Restricted` tab (PAN & DOB) only with the owner/authorized staff if needed.

### 3. Configure Settings Tab
Update these keys in the `Settings` sheet:
- `TARGET_FY`: set active financial year (e.g., `2025-26` or `2026-27`).
- `STAFF_EMAIL`: your real staff inbox for daily summaries and `replyTo`.
- `STAFF_CONTACT`: your real firm contact phone.
- `DRY_RUN_MODE`: start with `TRUE` for safe verification, then set `FALSE`.
- `DEMO_SAFE_MODE`: keep `TRUE` while testing with `APPROVED_DEMO_EMAILS`, set `FALSE` for production.
- `GMAIL_TEST_LABEL`: keep `Iyra-Demo-Inbox` with a Gmail filter, or set to `inbox` (strict Form 16 keyword filtering turns on automatically in `inbox` mode).

### 4. Migrate Legacy Excel Data (`List 2023 to`)
1. Copy/import your `List 2023 to` Excel tab into the Google Sheet (named `Raw_Import_ITR` or `List 2023 to`).
2. Run **Iyra Automation → 11. Import & Clean Legacy ITR Sheet**.
3. Review the preview counts (cleaned clients, merged duplicates, scrubbed password/PAN+DOB cells, missing contact count) and confirm.
4. Fill in missing client emails/mobiles for rows marked `Cannot contact` in `Obligations`.

### 5. Enable Automation Triggers
Run **Iyra Automation → 8. Enable Automated Triggers**. This installs:
- Daily 9:00 AM IST trigger (`runDailyWorkflow`): sends due reminders, scans Gmail attachments & text replies, auto-runs AI Form 16 checks on new PDFs, refreshes `Dashboard`, and emails the daily summary.
- Sheet edit trigger (`handleSheetEdit`):
  - Changing `Form16_Verifications` Col T (`Staff Decision`) to `Approved - Mark Received` or `Rejected - Re-request` automatically updates `Obligations`.
  - Changing `Obligations` Col G (`Status`) automatically clears `Next Reminder Date`, enforces `Opted out`, and sends `Filed`/`Paid` confirmation emails.
  - Changing `AI_Reply_Suggestions` Col M (`Approval Status`) applies or rejects the suggestion.
