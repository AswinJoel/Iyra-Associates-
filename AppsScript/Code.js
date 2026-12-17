/**
 * Code.gs
 * Google Sheets entry points, custom "Iyra Automation" menu, and interactive confirmation wrappers.
 */

/**
 * Adds the custom "Iyra Automation" menu when the spreadsheet opens.
 */
function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('Iyra Automation')
    .addItem('0. Open Interactive Dashboard', 'openInteractiveDashboard')
    .addSeparator()
    .addItem('1. Initialize System', 'menuInitializeSystem')
    .addItem('2. Generate Demo Data', 'menuSeedDemoData')
    .addSeparator()
    .addItem('3. Send Due Reminders', 'menuSendDueReminders')
    .addItem('4. Check Gmail Inbox', 'menuCheckGmailInbox')
    .addItem('5. Analyze Received Form 16', 'analyzeReceivedForm16sMenu')
    .addItem('6. Process Client Reply', 'openClientReplySidebar')
    .addSeparator()
    .addItem('7. Refresh Dashboard', 'menuRefreshDashboard')
    .addItem('8. Enable Automated Triggers', 'menuEnableDailyTrigger')
    .addItem('9. Run Dry Run', 'menuRunDryRun')
    .addItem('10. View Latest Logs', 'viewLatestLogs')
    .addSeparator()
    .addItem('11. Import & Clean Legacy ITR Sheet', 'menuImportLegacyItrSheet')
    .addItem('12. Link Unmatched Sender', 'menuLinkUnmatchedSender')
    .addToUi();
}

/**
 * Menu 1: Initialize System
 */
function menuInitializeSystem() {
  var ui = SpreadsheetApp.getUi();
  var res = setupIyraSystem();
  ui.alert('Initialize System', 'Iyra Automation sheets, validations, and dashboard are ready:\n' + res.sheets.join(', '), ui.ButtonSet.OK);
}

/**
 * Menu 2: Generate Demo Data
 */
function menuSeedDemoData() {
  var ui = SpreadsheetApp.getUi();
  var confirm = ui.alert(
    'Generate Demo Data',
    'This will populate 10 fictional demo clients and 13 obligations using test emails/phones only. Existing rows in Clients and Obligations will be replaced. Continue?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;
  var res = seedDemoData(true);
  ui.alert('Demo Data Generated', 'Created ' + res.clientsCreated + ' fictional clients and ' + res.obligationsCreated + ' obligations.', ui.ButtonSet.OK);
}

/**
 * Menu 3: Send Due Reminders (with confirmation prompt before external messages)
 */
function menuSendDueReminders() {
  var ui = SpreadsheetApp.getUi();
  var settings = getSettingsMap();
  var isDryRun = getBoolSetting_(settings, 'DRY_RUN_MODE', false);
  var promptMsg = isDryRun
    ? 'DRY_RUN_MODE is TRUE in Settings. No external messages will be sent; planned reminders will be logged. Proceed?'
    : 'Send due reminders now via Email and WhatsApp (' + (settings.WHATSAPP_MODE || 'WHATSAPP_TEST_MODE') + ')? Only approved demo recipients are allowed when DEMO_SAFE_MODE=TRUE.';

  var confirm = ui.alert('Confirm Send Due Reminders', promptMsg, ui.ButtonSet.YES_NO);
  if (confirm !== ui.Button.YES) return;

  var summary = sendDueReminders();
  ui.alert(
    'Send Due Reminders Complete',
    'Due obligations evaluated: ' + summary.dueCount +
    '\nEmails sent: ' + summary.emailsSent +
    '\nWhatsApp sent: ' + summary.whatsappSent +
    '\nWhatsApp click-to-chat links: ' + summary.whatsappLinksGenerated +
    '\nDry-run logged: ' + summary.dryRunLogged +
    '\nCannot contact: ' + summary.cannotContact +
    '\nFailed sends: ' + summary.failedSends,
    ui.ButtonSet.OK
  );
}

/**
 * Menu 4: Check Gmail Inbox
 */
function menuCheckGmailInbox() {
  var ui = SpreadsheetApp.getUi();
  var res = checkGmailInbox();
  ui.alert(
    'Gmail Inbox Check Complete',
    'Scanned attachments: ' + res.scannedMessages +
    '\nMatched & saved to Drive: ' + res.matchedFiles +
    '\nUnmatched senders logged: ' + res.unmatchedSenders +
    '\nAlready processed skipped: ' + res.skippedProcessed +
    '\nErrors: ' + res.errors,
    ui.ButtonSet.OK
  );
}

/**
 * Menu 7: Refresh Dashboard
 */
function menuRefreshDashboard() {
  var metrics = refreshDashboard();
  var ui = SpreadsheetApp.getUi();
  ui.alert(
    'Dashboard Refreshed',
    'Clients: ' + metrics.totalClients + ' (Active: ' + metrics.activeClients + ')' +
    '\nPending: ' + metrics.pending + ' | Reminded: ' + metrics.reminded +
    '\nReceived – to verify: ' + metrics.receivedToVerify + ' | Received: ' + metrics.received +
    '\nFiled: ' + metrics.filed + ' | Paid: ' + metrics.paid +
    '\nOverdue: ' + metrics.overdue,
    ui.ButtonSet.OK
  );
}

/**
 * Menu 8: Enable Daily Trigger
 */
function menuEnableDailyTrigger() {
  var ui = SpreadsheetApp.getUi();
  var confirm = ui.alert(
    'Enable Automated Triggers',
    'This will schedule runDailyWorkflow() at 9:00 AM IST (Asia/Kolkata) AND enable sheet edit automation (auto-confirmations & Form 16 review sync). Continue?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  var res = createDailyTrigger();
  ui.alert(
    'Triggers Enabled',
    'Scheduled daily 9:00 AM IST trigger (' + res.timezone + ').\nDaily Trigger ID: ' + res.triggerId +
    (res.editTriggerId ? '\nEdit Trigger ID: ' + res.editTriggerId : ''),
    ui.ButtonSet.OK
  );
}

/**
 * Menu 12: Link Unmatched Sender from Log!K:O to a Client ID.
 */
function menuLinkUnmatchedSender() {
  var ui = SpreadsheetApp.getUi();
  var pending = getPendingUnmatchedSenders();
  if (!pending.length) {
    ui.alert('Link Unmatched Sender', 'No pending unmatched senders found in Log!K:O.', ui.ButtonSet.OK);
    return;
  }
  var first = pending[0];
  var resp = ui.prompt(
    'Link Unmatched Sender (' + pending.length + ' pending)',
    'Row ' + first.rowIndex + ' | ' + first.channel + ' | Sender: ' + first.sender +
    '\nSubject/File: ' + first.subjectOrFile +
    '\n\nEnter Client ID to link (e.g. CL-001):',
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  var clientId = String(resp.getResponseText() || '').trim();
  if (!clientId) return;
  var res = resolveUnmatchedSender(first.rowIndex, clientId);
  ui.alert('Link Unmatched Sender', res.message, ui.ButtonSet.OK);
}

/**
 * Menu 9: Run Dry Run
 */
function menuRunDryRun() {
  var ui = SpreadsheetApp.getUi();
  var res = runDryRun();
  ui.alert(
    'Dry Run Complete',
    'Evaluated ' + res.dueCount + ' due obligation(s).\nSimulated sends logged: ' + res.dryRunLogged +
    '\nCannot contact flagged: ' + res.cannotContact +
    '\nNo external emails or WhatsApp messages were sent.',
    ui.ButtonSet.OK
  );
}

/**
 * Sends one test email to the approved staff Gmail inbox.
 * Does not change DRY_RUN_MODE or the reminder scheduler.
 */
function testGmailDeliveryToApprovedStaffInbox() {
  var settings = getSettingsMap();

  // Require demo safety mode.
  if (!getBoolSetting_(settings, 'DEMO_SAFE_MODE', false)) {
    throw new Error('DEMO_SAFE_MODE must be TRUE.');
  }

  // Keep the automated reminder system in dry-run mode.
  if (!getBoolSetting_(settings, 'DRY_RUN_MODE', false)) {
    throw new Error('DRY_RUN_MODE must remain TRUE during this test.');
  }

  // Validate the staff email.
  var emailCheck = validateEmail(settings.STAFF_EMAIL || '');

  if (!emailCheck.valid) {
    throw new Error('Invalid STAFF_EMAIL: ' + emailCheck.reason);
  }

  // Verify that the staff inbox is allowlisted.
  var safety = checkDemoRecipientSafety_(
    'Email',
    emailCheck.normalized,
    settings
  );

  if (!safety.allowed) {
    throw new Error('Recipient blocked: ' + safety.reason);
  }

  // Send exactly one test email.
  GmailApp.sendEmail(
    emailCheck.normalized,
    'Iyra Associates - Gmail Delivery Test',
    'Hello,\n\nYour Iyra Associates Gmail integration is working successfully.\n\nThis is a test email sent to the approved staff inbox.\n\nAutomated reminders remain in DRY_RUN_MODE.\n\nRegards,\nIyra Follow-up Desk',
    {
      name: settings.FIRM_NAME || 'Iyra Associates'
    }
  );

  Logger.log('SUCCESS: Test email sent to ' + emailCheck.normalized);
}
