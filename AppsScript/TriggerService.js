/**
 * TriggerService.gs
 * Daily 9 AM IST automation trigger, scheduled pipeline runner, and staff daily summary email.
 */

/**
 * Configures a daily time-driven trigger for 9:00 AM IST (Asia/Kolkata).
 * Replaces any existing trigger for runDailyWorkflow to prevent duplicates.
 * @return {{success: boolean, triggerId: string, timezone: string}}
 */
function createDailyTrigger() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    var fn = existing[i].getHandlerFunction();
    if (fn === 'runDailyWorkflow' || fn === 'handleSheetEdit') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  var builder = ScriptApp.newTrigger('runDailyWorkflow')
    .timeBased()
    .everyDays(1)
    .atHour(9)
    .nearMinute(0);

  if (typeof builder.inTimezone === 'function') {
    builder.inTimezone(IYRA_CONFIG.TIMEZONE);
  }

  var trigger = builder.create();
  var trigId = trigger && typeof trigger.getUniqueId === 'function' ? trigger.getUniqueId() : 'daily-9am-ist';

  // Installable onEdit trigger so manual sheet edits can safely send confirmation emails & sync statuses
  var editTrigId = '';
  var ss = getSpreadsheet_();
  if (ss) {
    try {
      var editTrig = ScriptApp.newTrigger('handleSheetEdit')
        .forSpreadsheet(ss)
        .onEdit()
        .create();
      editTrigId = editTrig && typeof editTrig.getUniqueId === 'function' ? editTrig.getUniqueId() : 'sheet-on-edit';
    } catch (e) {
      // Non-fatal in mock test harnesses
    }
  }

  logEvent({
    clientId: '-',
    obligationId: '-',
    eventType: 'TRIGGER_CONFIGURED',
    channel: 'System',
    template: '-',
    result: 'SUCCESS',
    details: 'Configured daily 9:00 AM IST trigger (' + IYRA_CONFIG.TIMEZONE + ') [' + trigId + '] and installable onEdit trigger [' + editTrigId + '].'
  });

  return { success: true, triggerId: trigId, editTriggerId: editTrigId, timezone: IYRA_CONFIG.TIMEZONE };
}

/**
 * Installable Google Sheets onEdit handler.
 * Wires manual sheet dropdown decisions directly to backend confirmation/status workflows:
 * - Form16_Verifications Col T (Staff Decision): Approved - Mark Received / Rejected - Re-request
 * - Obligations Col G (Status): syncs Next Reminder Date, Opted out, and Filed/Paid confirmations
 * - AI_Reply_Suggestions Col M (Approval Status): Approved / Rejected
 * @param {Object} e Google Sheets edit event
 */
function handleSheetEdit(e) {
  if (!e || !e.range) return;
  var range = e.range;
  if (range.getNumRows() > 1 || range.getNumColumns() > 1) return;

  var sheet = range.getSheet();
  var sheetName = sheet.getName();
  var row = range.getRow();
  var col = range.getColumn();
  if (row < 2) return;

  var newVal = String(range.getValue() || '').trim();
  if (!newVal) return;

  var actor = 'Staff';
  try {
    var email = Session.getActiveUser().getEmail();
    if (email) actor = email;
  } catch (err) {}

  if (sheetName === IYRA_CONFIG.SHEETS.VERIFICATIONS && col === 20) {
    if (newVal === 'Approved - Mark Received' || newVal === 'Rejected - Re-request') {
      var verId = String(sheet.getRange(row, 1).getValue() || '').trim();
      if (verId) confirmForm16Verification(verId, newVal, actor);
    }
    return;
  }

  if (sheetName === IYRA_CONFIG.SHEETS.OBLIGATIONS && col === 7) {
    var oblId = String(sheet.getRange(row, 1).getValue() || '').trim();
    if (oblId) handleManualStatusChange_(oblId, newVal, e.oldValue, actor);
    return;
  }

  if (sheetName === IYRA_CONFIG.SHEETS.REPLIES && col === 13) {
    if (newVal === 'Approved' || newVal === 'Rejected') {
      var sugId = String(sheet.getRange(row, 1).getValue() || '').trim();
      if (sugId) applyReplySuggestion(sugId, newVal === 'Approved', actor);
    }
  }
}

/**
 * Daily automated pipeline executed by the 9 AM IST trigger (or manually).
 * 1. Reads Settings
 * 2. Sends due reminders
 * 3. Checks Gmail inbox for Form 16 attachments
 * 4. Refreshes Dashboard
 * 5. Sends Staff Daily Summary email
 * @return {Object}
 */
function runDailyWorkflow() {
  var settings = getSettingsMap();
  var isDryRun = getBoolSetting_(settings, 'DRY_RUN_MODE', false);
  var report = {
    startedAt: formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss'),
    dryRun: isDryRun,
    reminders: null,
    inbox: null,
    replies: null,
    aiVerifications: null,
    dashboard: null,
    summaryEmail: null,
    errors: []
  };

  try {
    report.reminders = sendDueReminders({ dryRun: isDryRun });
  } catch (err1) {
    var msg1 = 'sendDueReminders failed: ' + (err1 && err1.message ? err1.message : String(err1));
    report.errors.push(msg1);
    logEvent({ eventType: 'DAILY_WORKFLOW_ERROR', channel: 'System', result: 'FAILED', details: msg1 });
  }

  try {
    report.inbox = checkGmailInbox();
  } catch (err2) {
    var msg2 = 'checkGmailInbox failed: ' + (err2 && err2.message ? err2.message : String(err2));
    report.errors.push(msg2);
    logEvent({ eventType: 'DAILY_WORKFLOW_ERROR', channel: 'Gmail', result: 'FAILED', details: msg2 });
  }

  if (getBoolSetting_(settings, 'SCAN_EMAIL_REPLIES', true)) {
    try {
      report.replies = checkInboundEmailReplies();
    } catch (errReply) {
      var msgReply = 'checkInboundEmailReplies failed: ' + (errReply && errReply.message ? errReply.message : String(errReply));
      report.errors.push(msgReply);
      logEvent({ eventType: 'DAILY_WORKFLOW_ERROR', channel: 'Gmail', result: 'FAILED', details: msgReply });
    }
  }

  if (getBoolSetting_(settings, 'AUTO_ANALYZE_FORM16', true)) {
    try {
      report.aiVerifications = analyzePendingForm16s_();
    } catch (errAi) {
      var msgAi = 'analyzePendingForm16s_ failed: ' + (errAi && errAi.message ? errAi.message : String(errAi));
      report.errors.push(msgAi);
      logEvent({ eventType: 'DAILY_WORKFLOW_ERROR', channel: 'Claude AI', result: 'FAILED', details: msgAi });
    }
  }

  try {
    report.dashboard = refreshDashboard();
  } catch (err3) {
    var msg3 = 'refreshDashboard failed: ' + (err3 && err3.message ? err3.message : String(err3));
    report.errors.push(msg3);
    logEvent({ eventType: 'DAILY_WORKFLOW_ERROR', channel: 'System', result: 'FAILED', details: msg3 });
  }

  try {
    report.summaryEmail = sendDailyStaffSummary(settings, isDryRun);
  } catch (err4) {
    var msg4 = 'sendDailyStaffSummary failed: ' + (err4 && err4.message ? err4.message : String(err4));
    report.errors.push(msg4);
    logEvent({ eventType: 'DAILY_SUMMARY', channel: 'Email', result: 'FAILED', details: msg4 });
  }

  return report;
}

/**
 * Compiles and sends the daily operational summary to STAFF_EMAIL from Settings.
 * @param {Object<string, string>=} settingsOpt
 * @param {boolean=} dryRunOverride
 * @return {{sent: boolean, recipient: string, summaryData: Object, error: string}}
 */
function sendDailyStaffSummary(settingsOpt, dryRunOverride) {
  var settings = settingsOpt || getSettingsMap();
  var isDryRun = dryRunOverride !== undefined ? !!dryRunOverride : getBoolSetting_(settings, 'DRY_RUN_MODE', false);
  var today = getTodayIst_();
  var todayStr = formatIstDate_(today, 'yyyy-MM-dd');

  var clientsMap = getClientsMap();
  var obligations = getAllObligations();
  var logs = getAllLogsForDashboard_();

  var remindersSentToday = 0;
  var docsReceivedToday = 0;
  var failedSendsToday = [];
  var unmatchedToday = [];

  for (var l = 0; l < logs.length; l++) {
    var row = logs[l];
    var rowDate = String(row.timestamp || '').substring(0, 10);
    if (rowDate !== todayStr) continue;

    if (row.eventType === 'REMINDER_SENT' && row.result === 'SUCCESS') {
      remindersSentToday++;
    } else if (row.eventType === 'INBOUND_DOCUMENT' && row.result === 'SUCCESS') {
      docsReceivedToday++;
    } else if (row.eventType === 'REMINDER_FAILED' || row.eventType === 'VALIDATION_FAILED') {
      failedSendsToday.push(row.clientId + ' (' + row.obligationId + '): ' + row.details);
    } else if (row.eventType === 'UNMATCHED_INBOUND') {
      unmatchedToday.push(row.details);
    }
  }

  var pendingDocs = [];
  var overdueItems = [];
  var manualActionItems = [];

  for (var i = 0; i < obligations.length; i++) {
    var o = obligations[i];
    var cl = clientsMap[o.clientId] || {};
    var label = o.obligationId + ' – ' + (cl.name || o.clientId) + ' (' + o.type + ': ' + o.reference + ', Due: ' + (o.dueDate || 'N/A') + ')';
    var isOpen = IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(o.status) === -1;

    if (o.type === 'ITR' && (o.status === 'Pending' || o.status === 'Reminded')) {
      pendingDocs.push(label);
    }
    if (isOpen && o.dueDateObj && diffDays_(today, o.dueDateObj) > 0) {
      overdueItems.push(label);
    }
    if (o.staffAction || o.status === 'Received – to verify') {
      manualActionItems.push(label + ' -> ' + (o.staffAction || 'Verify Form 16'));
    }
  }

  var summaryData = {
    date: todayStr,
    remindersSentToday: remindersSentToday,
    docsReceivedToday: docsReceivedToday,
    pendingDocumentsCount: pendingDocs.length,
    overdueCount: overdueItems.length,
    failedSendsCount: failedSendsToday.length,
    unmatchedCount: unmatchedToday.length,
    manualActionCount: manualActionItems.length
  };

  var staffEmail = settings.STAFF_EMAIL || '';
  var emailCheck = validateEmail(staffEmail);
  if (!emailCheck.valid) {
    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'DAILY_SUMMARY',
      channel: 'Email',
      template: 'DAILY_SUMMARY',
      result: 'FAILED',
      details: 'Invalid STAFF_EMAIL in Settings: ' + staffEmail
    });
    return { sent: false, recipient: staffEmail, summaryData: summaryData, error: 'Invalid STAFF_EMAIL' };
  }

  var firmName = settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME;
  var subject = '[' + firmName + '] Daily Follow-up Summary – ' + todayStr;
  var aiDigestBlock = '';
  var digestAiCfg = resolveAiConfig_(settings);
  if (getBoolSetting_(settings, 'USE_AI_DAILY_DIGEST', false) && digestAiCfg.hasKey) {
    try {
      var aiDigest = callAiProvider_({
        systemPrompt: 'Write a concise 3-bullet operational morning brief for a tax & wealth advisory practice.',
        userPrompt: 'Metrics: ' + JSON.stringify(summaryData) + '\nOverdue: ' + overdueItems.slice(0, 10).join('; ') + '\nManual Actions: ' + manualActionItems.slice(0, 10).join('; '),
        model: digestAiCfg.model,
        maxTokens: 220,
        responseMimeType: 'text/plain'
      });
      if (aiDigest.ok && aiDigest.text) {
        aiDigestBlock = '\n--- AI Morning Brief ---\n' + aiDigest.text.trim() + '\n';
      }
    } catch (digestErr) {}
  }

  var bodyText = [
    firmName + ' – Daily Automation Summary (' + todayStr + ' IST)',
    '====================================================',
    '1. Reminders sent today: ' + remindersSentToday,
    '2. Documents received today: ' + docsReceivedToday,
    '3. Clients with pending ITR documents: ' + pendingDocs.length,
    '4. Overdue open obligations: ' + overdueItems.length,
    '5. Failed email/WhatsApp sends today: ' + failedSendsToday.length,
    '6. Unmatched incoming emails today: ' + unmatchedToday.length,
    '7. Clients requiring manual action: ' + manualActionItems.length,
    aiDigestBlock,
    '--- Overdue Obligations ---',
    overdueItems.length ? overdueItems.join('\n') : 'None',
    '',
    '--- Manual Action Required ---',
    manualActionItems.length ? manualActionItems.join('\n') : 'None',
    '',
    '--- Failed Sends Today ---',
    failedSendsToday.length ? failedSendsToday.join('\n') : 'None',
    '',
    '--- Unmatched Incoming Emails Today ---',
    unmatchedToday.length ? unmatchedToday.join('\n') : 'None'
  ].join('\n');

  if (isDryRun) {
    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'DAILY_SUMMARY',
      channel: 'Email',
      template: 'DAILY_SUMMARY',
      result: 'DRY_RUN',
      details: 'Dry-run summary prepared for ' + emailCheck.normalized + ': ' + JSON.stringify(summaryData)
    });
    return { sent: false, recipient: emailCheck.normalized, summaryData: summaryData, error: '' };
  }

  var safety = checkDemoRecipientSafety_('Email', emailCheck.normalized, settings);
  if (!safety.allowed) {
    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'DAILY_SUMMARY',
      channel: 'Email',
      template: 'DAILY_SUMMARY',
      result: 'FAILED',
      details: safety.reason
    });
    return { sent: false, recipient: emailCheck.normalized, summaryData: summaryData, error: safety.reason };
  }

  try {
    GmailApp.sendEmail(emailCheck.normalized, subject, bodyText, {
      name: firmName
    });
    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'DAILY_SUMMARY',
      channel: 'Email',
      template: 'DAILY_SUMMARY',
      result: 'SUCCESS',
      details: 'Daily summary sent to ' + emailCheck.normalized + ' | ' + JSON.stringify(summaryData)
    });
    return { sent: true, recipient: emailCheck.normalized, summaryData: summaryData, error: '' };
  } catch (err) {
    var errMsg = err && err.message ? err.message : String(err);
    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'DAILY_SUMMARY',
      channel: 'Email',
      template: 'DAILY_SUMMARY',
      result: 'FAILED',
      details: 'Failed sending daily summary: ' + errMsg
    });
    return { sent: false, recipient: emailCheck.normalized, summaryData: summaryData, error: errMsg };
  }
}
