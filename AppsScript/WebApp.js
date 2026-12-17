/**
 * WebApp.gs
 * Web App entry point (doGet) and JSON API endpoints for the interactive Iyra Practice Automation UI.
 */

/**
 * Serves the interactive editorial dashboard web app.
 * @param {Object=} e
 * @return {GoogleAppsScript.HTML.HtmlOutput}
 */
function doGet(e) {
  var template = HtmlService.createHtmlOutputFromFile('dashboard_ui');
  template.setTitle('Iyra Associates — Practice Automation');
  template.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  return template;
}

/**
 * Opens the interactive dashboard inside Google Sheets as a large modal workspace.
 */
function openInteractiveDashboard() {
  var html = HtmlService.createHtmlOutputFromFile('dashboard_ui')
    .setWidth(1240)
    .setHeight(780);
  SpreadsheetApp.getUi().showModalDialog(html, 'Iyra Associates — Practice Automation');
}

/**
 * Maps internal obligation status to one of the 5 pipeline stages.
 * @param {Object} obl
 * @return {string}
 */
function mapObligationToStage_(obl) {
  var st = String(obl.status || 'Pending').trim();
  if (st === 'Filed' || st === 'Paid' || st === 'Not required' || st === 'Filed by others' || st === 'Opted out') {
    return 'Completed';
  }
  if (st === 'Received – to verify' || st === 'E-verify pending') {
    return 'Final check';
  }
  if (st === 'Received') {
    return 'In progress';
  }
  if (st === 'Reminded' || st === 'Hold' || (st === 'Pending' && (obl.remindersSent || 0) > 0)) {
    return 'Waiting on client';
  }
  return 'Intake';
}

/**
 * Formats an obligation type into a human-friendly service label.
 * @param {string} type
 * @return {string}
 */
function formatServiceLabel_(type) {
  if (type === 'ITR') return 'ITR filing';
  if (type === 'Insurance') return 'Insurance renewal';
  if (type === 'Mutual Fund') return 'Mutual fund review';
  return type || 'Other';
}

/**
 * Computes what document/action is still missing for an open case.
 * @param {Object} obl
 * @return {string}
 */
function describeMissingRequirement_(obl) {
  if (obl.documentLink && obl.status !== 'Pending' && obl.status !== 'Reminded') return '';
  if (obl.type === 'ITR') {
    if (obl.staffAction && obl.staffAction.toLowerCase().indexOf('flag') !== -1) return obl.staffAction;
    return 'Form 16 (Part A & B)';
  }
  if (obl.type === 'Insurance') return 'Premium receipt';
  if (obl.type === 'Mutual Fund') {
    return String(obl.subType || '').toLowerCase().indexOf('bounced') !== -1 ? 'SIP re-debit confirmation' : 'Bank balance confirmation';
  }
  return 'Supporting document';
}

/**
 * Builds the complete live snapshot consumed by dashboard_ui.html.
 * @return {Object}
 */
function getWebDashboardData() {
  var settings = getSettingsMap();
  var clients = getAllClients();
  var clientsMap = {};
  for (var c = 0; c < clients.length; c++) {
    clientsMap[clients[c].clientId] = clients[c];
  }

  var obligations = getAllObligations();
  var logs = getAllLogsForDashboard_();
  var today = getTodayIst_();
  var todayStr = formatIstDate_(today, 'yyyy-MM-dd');

  var stages = ['Intake', 'Waiting on client', 'In progress', 'Final check', 'Completed'];
  var stageMap = {};
  for (var s = 0; s < stages.length; s++) {
    stageMap[stages[s]] = { stage: stages[s], ITR: 0, Insurance: 0, 'Mutual Fund': 0, total: 0 };
  }

  var openCases = 0;
  var overdueCount = 0;
  var dueIn7Days = 0;
  var dueIn30Days = 0;
  var waitingOnDocs = 0;
  var feesBilled = 0;
  var feesCollected = 0;

  var allCases = [];
  var comingDueCases = [];
  var missingDocsCases = [];

  for (var i = 0; i < obligations.length; i++) {
    var o = obligations[i];
    var cl = clientsMap[o.clientId] || {};
    var stage = mapObligationToStage_(o);
    var isCompleted = stage === 'Completed';

    if (stageMap[stage]) {
      var svcKey = (o.type === 'ITR' || o.type === 'Insurance' || o.type === 'Mutual Fund') ? o.type : 'ITR';
      stageMap[stage][svcKey]++;
      stageMap[stage].total++;
    }

    feesBilled += Number(o.fees || 0);
    feesCollected += Number(o.feesReceived || 0);

    var dueBucket = isCompleted ? 'Completed' : 'Later';
    var daysUntilDue = o.dueDateObj ? diffDays_(o.dueDateObj, today) : null;

    if (!isCompleted) {
      openCases++;
      if (o.status === 'Pending' || o.status === 'Reminded') {
        waitingOnDocs++;
      }
      if (daysUntilDue !== null) {
        if (daysUntilDue < 0) {
          overdueCount++;
          dueBucket = 'Overdue';
        } else if (daysUntilDue <= 7) {
          dueIn7Days++;
          dueBucket = 'Due in 7 days';
        } else if (daysUntilDue <= 30) {
          dueIn30Days++;
          dueBucket = 'Due in 30 days';
        }
      }
    }

    var rowObj = {
      obligationId: o.obligationId,
      clientId: o.clientId,
      clientName: cl.name || o.clientId,
      email: cl.email || '',
      mobile: cl.mobile || '',
      preferredChannel: cl.preferredChannel || 'Email',
      type: o.type,
      serviceLabel: formatServiceLabel_(o.type),
      subType: o.subType || '',
      reference: o.reference || '',
      stage: stage,
      status: o.status,
      owner: (cl.referredBy && cl.referredBy !== 'Direct') ? cl.referredBy : (settings.STAFF_NAME || 'Staff'),
      dueDate: o.dueDate || '',
      daysUntilDue: daysUntilDue,
      dueBucket: dueBucket,
      remindersSent: o.remindersSent || 0,
      nextReminderDate: o.nextReminderDate || '',
      lastContact: o.lastContact || '',
      documentLink: o.documentLink || '',
      staffAction: o.staffAction || '',
      fees: Number(o.fees || 0),
      feesReceived: Number(o.feesReceived || 0),
      missingItem: isCompleted ? '' : describeMissingRequirement_(o)
    };

    allCases.push(rowObj);
    if (!isCompleted && (dueBucket === 'Overdue' || dueBucket === 'Due in 7 days' || dueBucket === 'Due in 30 days')) {
      comingDueCases.push(rowObj);
    }
    if (!isCompleted && (!o.documentLink || o.status === 'Pending' || o.status === 'Reminded')) {
      missingDocsCases.push(rowObj);
    }
  }

  comingDueCases.sort(function (a, b) {
    var da = a.daysUntilDue === null ? 9999 : a.daysUntilDue;
    var db = b.daysUntilDue === null ? 9999 : b.daysUntilDue;
    return da - db;
  });

  missingDocsCases.sort(function (a, b) {
    return (b.remindersSent - a.remindersSent) || ((a.daysUntilDue || 999) - (b.daysUntilDue || 999));
  });

  // Weekly reminder buckets for last 4 weeks (28 days)
  var weekBuckets = [];
  for (var w = 3; w >= 0; w--) {
    var wEnd = addDays_(today, -(w * 7));
    var wStart = addDays_(wEnd, -6);
    weekBuckets.push({
      label: formatIstDate_(wStart, 'dd MMM'),
      startStr: formatIstDate_(wStart, 'yyyy-MM-dd'),
      endStr: formatIstDate_(wEnd, 'yyyy-MM-dd'),
      reminders: 0,
      docs: 0,
      hoursSaved: 0
    });
  }

  var remindersLast4Weeks = 0;
  var docsLast4Weeks = 0;
  var cutoff28 = formatIstDate_(addDays_(today, -27), 'yyyy-MM-dd');
  var auditTrail = [];

  for (var l = logs.length - 1; l >= 0; l--) {
    var lg = logs[l];
    var tsStr = (lg.timestamp instanceof Date)
      ? formatIstDate_(lg.timestamp, 'yyyy-MM-dd HH:mm:ss')
      : String(lg.timestamp || '');
    var ymd = tsStr.substring(0, 10);

    if (auditTrail.length < 25) {
      var logClient = clientsMap[lg.clientId] || {};
      auditTrail.push({
        logId: lg.logId,
        timestamp: tsStr,
        clientId: lg.clientId,
        clientName: logClient.name || (lg.clientId === '-' ? 'System' : lg.clientId),
        obligationId: lg.obligationId,
        eventType: lg.eventType,
        channel: lg.channel,
        result: lg.result,
        details: lg.details
      });
    }

    if (ymd >= cutoff28) {
      var isRem = (lg.eventType === 'REMINDER_SENT' && lg.result === 'SUCCESS') || lg.eventType === 'REMINDER_DRY_RUN';
      var isDoc = lg.eventType === 'INBOUND_DOCUMENT' && lg.result === 'SUCCESS';
      if (isRem) remindersLast4Weeks++;
      if (isDoc) docsLast4Weeks++;
      for (var b = 0; b < weekBuckets.length; b++) {
        if (ymd >= weekBuckets[b].startStr && ymd <= weekBuckets[b].endStr) {
          if (isRem) weekBuckets[b].reminders++;
          if (isDoc) weekBuckets[b].docs++;
          break;
        }
      }
    }
  }

  for (var wb = 0; wb < weekBuckets.length; wb++) {
    weekBuckets[wb].hoursSaved = Math.round(((weekBuckets[wb].reminders * 8 + weekBuckets[wb].docs * 15) / 60) * 10) / 10;
  }
  var hoursSavedLast4Weeks = Math.round(((remindersLast4Weeks * 8 + docsLast4Weeks * 15) / 60) * 10) / 10;

  // Pending Form 16 verifications
  var pendingVerifications = [];
  var ss = getSpreadsheet_();
  var verSheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.VERIFICATIONS) : null;
  if (verSheet && verSheet.getLastRow() >= 2) {
    var vRows = verSheet.getRange(2, 1, verSheet.getLastRow() - 1, IYRA_CONFIG.VERIFICATION_HEADERS.length).getValues();
    for (var vr = vRows.length - 1; vr >= 0; vr--) {
      var decision = String(vRows[vr][19] || '').trim();
      if (!decision || decision === 'Pending Review') {
        var vCl = clientsMap[String(vRows[vr][2])] || {};
        var vTs = vRows[vr][1] instanceof Date ? formatIstDate_(vRows[vr][1], 'yyyy-MM-dd HH:mm:ss') : String(vRows[vr][1] || '');
        pendingVerifications.push({
          verificationId: String(vRows[vr][0]),
          timestamp: vTs,
          clientId: String(vRows[vr][2]),
          clientName: vCl.name || String(vRows[vr][10] || vRows[vr][2]),
          obligationId: String(vRows[vr][3]),
          fileName: String(vRows[vr][4]),
          driveLink: String(vRows[vr][5]),
          financialYear: String(vRows[vr][8]),
          employerName: String(vRows[vr][11]),
          tan: String(vRows[vr][12]),
          grossSalary: Number(vRows[vr][13] || 0),
          totalTds: Number(vRows[vr][14] || 0),
          partA: String(vRows[vr][15]),
          partB: String(vRows[vr][16]),
          verificationStatus: String(vRows[vr][17]),
          issues: String(vRows[vr][18])
        });
      }
    }
  }

  // Pending AI reply suggestions
  var pendingReplies = [];
  var repSheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.REPLIES) : null;
  if (repSheet && repSheet.getLastRow() >= 2) {
    var rRows = repSheet.getRange(2, 1, repSheet.getLastRow() - 1, IYRA_CONFIG.REPLY_HEADERS.length).getValues();
    for (var rr = rRows.length - 1; rr >= 0; rr--) {
      if (String(rRows[rr][12] || '').trim() === 'Pending Approval') {
        var rCl = clientsMap[String(rRows[rr][2])] || {};
        var rTs = rRows[rr][1] instanceof Date ? formatIstDate_(rRows[rr][1], 'yyyy-MM-dd HH:mm:ss') : String(rRows[rr][1] || '');
        var rNext = rRows[rr][8] instanceof Date ? formatIstDate_(rRows[rr][8], 'yyyy-MM-dd') : String(rRows[rr][8] || '');
        pendingReplies.push({
          suggestionId: String(rRows[rr][0]),
          timestamp: rTs,
          clientId: String(rRows[rr][2]),
          clientName: rCl.name || String(rRows[rr][2]),
          obligationId: String(rRows[rr][3]),
          channel: String(rRows[rr][4]),
          clientMessage: String(rRows[rr][5]),
          detectedIntent: String(rRows[rr][6]),
          suggestedStatus: String(rRows[rr][7]),
          suggestedNextReminder: rNext,
          suggestedAction: String(rRows[rr][9]),
          confidence: Number(rRows[rr][10] || 0),
          explanation: String(rRows[rr][11])
        });
      }
    }
  }

  var unmatchedSenders = getPendingUnmatchedSenders();
  var activeClientsCount = clients.filter(function (x) { return String(x.active).toLowerCase() === 'yes'; }).length;

  var scriptUrl = '';
  try { scriptUrl = ScriptApp.getService().getUrl() || ''; } catch (e) {}

  return {
    meta: {
      firmName: settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME,
      generatedAtIst: formatIstDate_(new Date(), 'dd MMM yyyy, HH:mm') + ' IST',
      todayStr: todayStr,
      targetFy: settings.TARGET_FY || '2026-27',
      dryRunMode: getBoolSetting_(settings, 'DRY_RUN_MODE', false),
      demoSafeMode: getBoolSetting_(settings, 'DEMO_SAFE_MODE', true),
      aiProvider: resolveAiConfig_(settings).provider,
      aiTestMode: getBoolSetting_(settings, 'AI_TEST_MODE', false),
      gmailLabel: settings.GMAIL_TEST_LABEL || 'Iyra-Demo-Inbox',
      staffEmail: settings.STAFF_EMAIL || '',
      totalClients: clients.length,
      activeClients: activeClientsCount,
      totalObligations: obligations.length,
      scriptUrl: scriptUrl
    },
    kpis: {
      openCases: openCases,
      overdue: overdueCount,
      dueIn7Days: dueIn7Days,
      dueIn30Days: dueIn30Days,
      waitingOnDocs: waitingOnDocs,
      remindersLast4Weeks: remindersLast4Weeks,
      hoursSavedLast4Weeks: hoursSavedLast4Weeks,
      feesBilled: feesBilled,
      feesCollected: feesCollected,
      feesPending: Math.max(feesBilled - feesCollected, 0)
    },
    pipelineByStage: stages.map(function (stName) { return stageMap[stName]; }),
    weeklyReminders: weekBuckets,
    comingDueCases: comingDueCases,
    allCases: allCases,
    missingDocsCases: missingDocsCases,
    auditTrail: auditTrail,
    pendingVerifications: pendingVerifications,
    pendingReplies: pendingReplies,
    unmatchedSenders: unmatchedSenders,
    statuses: IYRA_CONFIG.STATUSES,
    clientsSimple: clients.map(function (clItem) {
      return { clientId: clItem.clientId, name: clItem.name, email: clItem.email };
    })
  };
}

// --- Interactive Action Endpoints Called From dashboard_ui.html ---

function webRunDryRun() {
  var res = runDryRun();
  return {
    ok: true,
    message: 'Dry run evaluated ' + res.dueCount + ' due case(s) and logged ' + res.dryRunLogged + ' simulated send(s).',
    result: res,
    snapshot: getWebDashboardData()
  };
}

function webSendDueReminders() {
  var res = sendDueReminders();
  return {
    ok: true,
    message: 'Reminders processed: ' + res.emailsSent + ' email(s) sent, ' + res.dryRunLogged + ' dry-run, ' + res.cannotContact + ' cannot contact, ' + res.failedSends + ' failed.',
    result: res,
    snapshot: getWebDashboardData()
  };
}

function webCheckGmailInbox() {
  var docRes = checkGmailInbox();
  var settings = getSettingsMap();
  var replyRes = getBoolSetting_(settings, 'SCAN_EMAIL_REPLIES', true) ? checkInboundEmailReplies() : { processedReplies: 0, autoOptOuts: 0 };
  return {
    ok: true,
    message: 'Gmail scanned: ' + docRes.matchedFiles + ' PDF(s) saved to Drive, ' + docRes.unmatchedSenders + ' unmatched, ' + replyRes.processedReplies + ' reply/replies analyzed.',
    result: { docs: docRes, replies: replyRes },
    snapshot: getWebDashboardData()
  };
}

function webAnalyzePendingForm16s() {
  var results = analyzePendingForm16s_();
  var okCount = results.filter(function (r) { return r.success; }).length;
  return {
    ok: true,
    message: results.length
      ? ('Analyzed ' + results.length + ' Form 16 PDF(s) (' + okCount + ' succeeded).')
      : 'No unverified Form 16 PDFs are waiting for AI analysis.',
    result: results,
    snapshot: getWebDashboardData()
  };
}

function webRunDailyWorkflow() {
  var report = runDailyWorkflow();
  return {
    ok: report.errors.length === 0,
    message: report.errors.length
      ? ('Daily workflow completed with errors: ' + report.errors.join('; '))
      : 'Daily workflow completed cleanly (reminders, Gmail scan, AI check, dashboard & summary).',
    result: report,
    snapshot: getWebDashboardData()
  };
}

function webUpdateObligationStatus(obligationId, newStatus) {
  var res = updateObligationStatus(obligationId, newStatus, 'Web Dashboard', 'Updated from interactive UI');
  refreshDashboard();
  return {
    ok: res.success,
    message: res.message,
    snapshot: getWebDashboardData()
  };
}

function webConfirmVerification(verificationId, decision) {
  var res = confirmForm16Verification(verificationId, decision, 'Web Dashboard');
  return {
    ok: res.success,
    message: res.message,
    snapshot: getWebDashboardData()
  };
}

function webAnalyzeReply(replyText, obligationId, channel) {
  var res = analyzeClientReply(replyText, obligationId, channel);
  return {
    ok: !!(res && res.success),
    message: res && res.success
      ? (res.autoAppliedOptOut ? 'STOP detected: client opted out immediately.' : 'AI suggestion ' + res.suggestionId + ' ready for review.')
      : (res && res.error ? res.error : 'Failed to analyze reply.'),
    analysisResult: res,
    snapshot: getWebDashboardData()
  };
}

function webDecideReplySuggestion(suggestionId, approved) {
  var res = applyReplySuggestion(suggestionId, approved, 'Web Dashboard');
  return {
    ok: res.success,
    message: res.message,
    snapshot: getWebDashboardData()
  };
}

function webLinkUnmatchedSender(rowIndex, clientId) {
  var res = resolveUnmatchedSender(Number(rowIndex), clientId);
  return {
    ok: res.success,
    message: res.message,
    snapshot: getWebDashboardData()
  };
}

function webToggleSetting(key, value) {
  var allowed = ['DRY_RUN_MODE', 'DEMO_SAFE_MODE', 'AI_TEST_MODE', 'AI_PROVIDER', 'GMAIL_TEST_LABEL'];
  if (allowed.indexOf(key) === -1) {
    return { ok: false, message: 'Setting not editable from quick toggle: ' + key, snapshot: getWebDashboardData() };
  }
  var ok = setSettingValue(key, String(value));
  return {
    ok: ok,
    message: ok ? ('Updated ' + key + ' = ' + value) : ('Failed updating ' + key),
    snapshot: getWebDashboardData()
  };
}

function webEnableTriggers() {
  var res = createDailyTrigger();
  return {
    ok: res.success,
    message: 'Enabled Daily 9:00 AM IST trigger & Sheet Edit sync.',
    snapshot: getWebDashboardData()
  };
}
