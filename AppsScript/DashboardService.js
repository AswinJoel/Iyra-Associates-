/**
 * DashboardService.gs
 * Builds and refreshes the Dashboard sheet with live Google Sheets formulas and operational metrics.
 */

/**
 * Populates / refreshes the Dashboard tab layout, formulas, and live daily metrics.
 * Uses Google Sheets formulas for core KPIs and updates daily/attention summaries cleanly.
 * @return {Object} Computed metrics snapshot
 */
function refreshDashboard() {
  var ss = getSpreadsheet_();
  if (!ss) return null;
  var dash = ss.getSheetByName(IYRA_CONFIG.SHEETS.DASHBOARD);
  if (!dash) return null;

  var clients = getAllClients();
  var obligations = getAllObligations();
  var logs = getAllLogsForDashboard_();
  var today = getTodayIst_();
  var todayStr = formatIstDate_(today, 'yyyy-MM-dd');

  // Calculate dynamic script metrics (Today + Overdue + Attention list)
  var totalClients = clients.length;
  var activeClients = 0;
  for (var c = 0; c < clients.length; c++) {
    if (String(clients[c].active).toLowerCase() === 'yes') activeClients++;
  }

  var countsByType = { 'ITR': 0, 'Insurance': 0, 'Mutual Fund': 0 };
  var countsByStatus = {};
  for (var s = 0; s < IYRA_CONFIG.STATUSES.length; s++) {
    countsByStatus[IYRA_CONFIG.STATUSES[s]] = 0;
  }

  var overdueCount = 0;
  var attentionRows = [];
  var clientsMap = getClientsMap();

  for (var i = 0; i < obligations.length; i++) {
    var o = obligations[i];
    if (countsByType[o.type] !== undefined) countsByType[o.type]++;
    if (countsByStatus[o.status] !== undefined) countsByStatus[o.status]++;

    var isOpen = IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(o.status) === -1;
    var isOverdue = isOpen && o.dueDateObj && diffDays_(today, o.dueDateObj) > 0;
    if (isOverdue) overdueCount++;

    var cl = clientsMap[o.clientId] || {};
    if (o.staffAction || isOverdue || o.status === 'Received – to verify') {
      attentionRows.push([
        o.obligationId,
        o.clientId,
        cl.name || '-',
        o.type,
        o.reference,
        o.dueDate || '-',
        o.status,
        o.staffAction || (o.status === 'Received – to verify' ? 'Verify received Form 16' : (isOverdue ? 'Overdue - Call client' : ''))
      ]);
    }
  }

  var docsReceivedToday = 0;
  var remindersSentToday = 0;
  var failedRemindersToday = 0;
  var totalFailedReminders = 0;

  for (var l = 0; l < logs.length; l++) {
    var row = logs[l];
    var rowDate = String(row.timestamp || '').substring(0, 10);
    if (row.eventType === 'INBOUND_DOCUMENT' && row.result === 'SUCCESS' && rowDate === todayStr) {
      docsReceivedToday++;
    }
    if (row.eventType === 'REMINDER_SENT' && row.result === 'SUCCESS' && rowDate === todayStr) {
      remindersSentToday++;
    }
    if (row.eventType === 'REMINDER_FAILED' || (row.eventType === 'REMINDER_SENT' && row.result === 'FAILED')) {
      totalFailedReminders++;
      if (rowDate === todayStr) failedRemindersToday++;
    }
  }

  dash.clearContents();

  // Title banner
  dash.getRange('A1:F1').setValues([[
    'IYRA ASSOCIATES – CLIENT FOLLOW-UP AUTOMATION DASHBOARD', '', '', '', 'Last Refreshed (IST):',
    formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss')
  ]]);

  // Section 1: KPI Cards Table (A3:C17) using live Sheets formulas
  dash.getRange('A3:C3').setValues([['Metric', 'Count', 'Source / Formula']]);
  var kpiRows = [
    ['Total Clients', '=COUNTA(Clients!A2:A)', 'Dynamic formula (Clients)'],
    ['Active Clients', '=COUNTIF(Clients!I2:I,"Yes")', 'Dynamic formula (Clients Active=Yes)'],
    ['Total ITR Obligations', '=COUNTIF(Obligations!C2:C,"ITR")', 'Dynamic formula (Obligations)'],
    ['Total Insurance Obligations', '=COUNTIF(Obligations!C2:C,"Insurance")', 'Dynamic formula (Obligations)'],
    ['Total MF Obligations', '=COUNTIF(Obligations!C2:C,"Mutual Fund")', 'Dynamic formula (Obligations)'],
    ['Pending', '=COUNTIF(Obligations!G2:G,"Pending")', 'Dynamic formula (Status=Pending)'],
    ['Reminded', '=COUNTIF(Obligations!G2:G,"Reminded")', 'Dynamic formula (Status=Reminded)'],
    ['Received – to verify', '=COUNTIF(Obligations!G2:G,"Received – to verify")', 'Awaiting human verification'],
    ['Received (Verified)', '=COUNTIF(Obligations!G2:G,"Received")', 'Verified by staff'],
    ['Filed', '=COUNTIF(Obligations!G2:G,"Filed")', 'Dynamic formula (Status=Filed)'],
    ['Paid', '=COUNTIF(Obligations!G2:G,"Paid")', 'Dynamic formula (Status=Paid)'],
    ['Overdue (Open past Due Date)', overdueCount, 'Computed on refresh (IST today: ' + todayStr + ')'],
    ['Documents Received Today', docsReceivedToday, 'Inbound Form 16 logged today'],
    ['Reminders Sent Today', remindersSentToday, 'Successful Email/WhatsApp sends today'],
    ['Failed Reminders (Total)', totalFailedReminders, 'Failed sends logged (' + failedRemindersToday + ' today)']
  ];
  dash.getRange(4, 1, kpiRows.length, 3).setValues(kpiRows);

  // Section 2: Matrix by Type x Key Statuses (E3:J8) using COUNTIFS formulas
  dash.getRange('E3:J3').setValues([['Obligation Type', 'Pending', 'Reminded', 'To Verify', 'Received/Filed/Paid', 'Total']]);
  var matrixTypes = ['ITR', 'Insurance', 'Mutual Fund'];
  var matrixRows = [];
  for (var m = 0; m < matrixTypes.length; m++) {
    var t = matrixTypes[m];
    matrixRows.push([
      t,
      '=COUNTIFS(Obligations!C2:C,"' + t + '",Obligations!G2:G,"Pending")',
      '=COUNTIFS(Obligations!C2:C,"' + t + '",Obligations!G2:G,"Reminded")',
      '=COUNTIFS(Obligations!C2:C,"' + t + '",Obligations!G2:G,"Received – to verify")',
      '=COUNTIFS(Obligations!C2:C,"' + t + '",Obligations!G2:G,"Received")+COUNTIFS(Obligations!C2:C,"' + t + '",Obligations!G2:G,"Filed")+COUNTIFS(Obligations!C2:C,"' + t + '",Obligations!G2:G,"Paid")',
      '=COUNTIF(Obligations!C2:C,"' + t + '")'
    ]);
  }
  dash.getRange(4, 5, matrixRows.length, 6).setValues(matrixRows);

  // Section 3: Fees Summary (E8:G11)
  dash.getRange('E8:G8').setValues([['Financial Summary', 'Amount (INR)', 'Notes']]);
  dash.getRange('E9:G11').setValues([
    ['Total Fees Billed', '=SUM(Obligations!L2:L)', 'Across all obligations'],
    ['Total Fees Received', '=SUM(Obligations!M2:M)', 'Collected fees'],
    ['Outstanding Fees', '=F9-F10', 'Pending collection']
  ]);

  // Section 4: Staff Attention Required Table (A21:H...)
  dash.getRange('A20:H20').setValues([['ITEMS REQUIRING STAFF ACTION / VERIFICATION / ESCALATION', '', '', '', '', '', '', '']]);
  dash.getRange('A21:H21').setValues([['Obligation ID', 'Client ID', 'Client Name', 'Type', 'Reference', 'Due Date', 'Status', 'Action Needed']]);
  if (attentionRows.length > 0) {
    dash.getRange(22, 1, attentionRows.length, 8).setValues(attentionRows);
  } else {
    dash.getRange('A22:H22').setValues([['-', '-', 'No items requiring immediate manual action', '-', '-', '-', '-', '-']]);
  }

  styleDashboardSheet_(dash);

  return {
    totalClients: totalClients,
    activeClients: activeClients,
    totalItr: countsByType['ITR'],
    totalInsurance: countsByType['Insurance'],
    totalMf: countsByType['Mutual Fund'],
    pending: countsByStatus['Pending'],
    reminded: countsByStatus['Reminded'],
    receivedToVerify: countsByStatus['Received – to verify'],
    received: countsByStatus['Received'],
    filed: countsByStatus['Filed'],
    paid: countsByStatus['Paid'],
    overdue: overdueCount,
    documentsReceivedToday: docsReceivedToday,
    remindersSentToday: remindersSentToday,
    failedReminders: totalFailedReminders,
    attentionCount: attentionRows.length
  };
}

/**
 * Reads all log entries in A:I for dashboard metrics.
 * @return {Array<Object>}
 */
function getAllLogsForDashboard_() {
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG) : null;
  if (!sheet) return [];
  var lastRow = getLastDataRowInColumns_(sheet, 1, 9);
  if (lastRow < 2) return [];
  var rows = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  return rows.map(function (r) {
    return {
      logId: r[0],
      timestamp: r[1],
      clientId: r[2],
      obligationId: r[3],
      eventType: r[4],
      channel: r[5],
      template: r[6],
      result: r[7],
      details: r[8]
    };
  });
}

/**
 * Applies clean visual formatting to the Dashboard tab.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} dash
 */
function styleDashboardSheet_(dash) {
  try {
    dash.getRange('A1:J1').setBackground('#1e3a8a').setFontColor('#ffffff').setFontWeight('bold');
    dash.getRange('A3:C3').setBackground('#e2e8f0').setFontWeight('bold');
    dash.getRange('E3:J3').setBackground('#e2e8f0').setFontWeight('bold');
    dash.getRange('E8:G8').setBackground('#e2e8f0').setFontWeight('bold');
    dash.getRange('A20:H20').setBackground('#fef3c7').setFontWeight('bold');
    dash.getRange('A21:H21').setBackground('#e2e8f0').setFontWeight('bold');
  } catch (e) {
    // Non-fatal in minimal mock environments
  }
}
