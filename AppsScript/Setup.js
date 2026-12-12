/**
 * Setup.gs
 * Automated database setup (setupIyraSystem) and fictional demo dataset generator (seedDemoData).
 */

/**
 * Creates or initializes all required Google Sheets tabs, headers, Settings defaults,
 * dropdown validations, Unmatched section in Log, and the Dashboard.
 * Safe to re-run: preserves existing Settings values while adding any missing default keys.
 */
function setupIyraSystem() {
  var ss = getSpreadsheet_();
  if (!ss) throw new Error('No active Google Spreadsheet found.');

  // 1. Clients
  var clientsSheet = ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.CLIENTS, IYRA_CONFIG.CLIENT_HEADERS);

  // 2. Obligations
  var oblSheet = ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.OBLIGATIONS, IYRA_CONFIG.OBLIGATION_HEADERS);

  // 3. Settings
  var settingsSheet = ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.SETTINGS, IYRA_CONFIG.SETTINGS_HEADERS);
  seedMissingSettings_(settingsSheet);

  // 4. Log (with A:I main log + K:O Unmatched section)
  var logSheet = ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.LOG, IYRA_CONFIG.LOG_HEADERS);
  setupLogUnmatchedSection_(logSheet);

  // 5. Form16_Verifications
  ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.VERIFICATIONS, IYRA_CONFIG.VERIFICATION_HEADERS);

  // 6. AI_Reply_Suggestions
  ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.REPLIES, IYRA_CONFIG.REPLY_HEADERS);

  // 7. Clients_Restricted (Owner-only PAN/DOB sensitive data)
  var restrictedSheet = ensureSheetWithHeaders_(ss, IYRA_CONFIG.SHEETS.RESTRICTED_CLIENTS, IYRA_CONFIG.RESTRICTED_CLIENT_HEADERS);

  // 8. Dashboard
  if (!ss.getSheetByName(IYRA_CONFIG.SHEETS.DASHBOARD)) {
    ss.insertSheet(IYRA_CONFIG.SHEETS.DASHBOARD);
  }

  applySheetValidations();
  styleCoreSheets_(clientsSheet, oblSheet, settingsSheet, logSheet, restrictedSheet);
  refreshDashboard();

  logEvent({
    clientId: '-',
    obligationId: '-',
    eventType: 'SYSTEM_SETUP',
    channel: 'System',
    template: '-',
    result: 'SUCCESS',
    details: 'Initialized Iyra Associates Follow-up Automation sheets, validations, settings, and dashboard.'
  });

  return {
    success: true,
    sheets: [
      IYRA_CONFIG.SHEETS.CLIENTS,
      IYRA_CONFIG.SHEETS.OBLIGATIONS,
      IYRA_CONFIG.SHEETS.SETTINGS,
      IYRA_CONFIG.SHEETS.LOG,
      IYRA_CONFIG.SHEETS.DASHBOARD,
      IYRA_CONFIG.SHEETS.VERIFICATIONS,
      IYRA_CONFIG.SHEETS.REPLIES,
      IYRA_CONFIG.SHEETS.RESTRICTED_CLIENTS
    ]
  };
}

/**
 * Ensures a sheet exists and has the expected header row.
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} name
 * @param {Array<string>} headers
 * @return {GoogleAppsScript.Spreadsheet.Sheet}
 */
function ensureSheetWithHeaders_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  try {
    sheet.setFrozenRows(1);
  } catch (e) {
    // Ignore in lightweight mocks
  }
  return sheet;
}

/**
 * Inserts default Settings keys without overwriting existing edited values.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} settingsSheet
 */
function seedMissingSettings_(settingsSheet) {
  var existingKeys = {};
  var lastRow = settingsSheet.getLastRow();
  if (lastRow >= 2) {
    var vals = settingsSheet.getRange(2, 1, lastRow - 1, 4).getValues();
    for (var i = 0; i < vals.length; i++) {
      var k = String(vals[i][1] || '').trim();
      if (k) existingKeys[k] = true;
    }
  }

  var toAppend = [];
  for (var d = 0; d < IYRA_CONFIG.DEFAULT_SETTINGS.length; d++) {
    var def = IYRA_CONFIG.DEFAULT_SETTINGS[d];
    if (!existingKeys[def[1]]) {
      toAppend.push(def);
    }
  }
  if (toAppend.length > 0) {
    var startRow = Math.max(settingsSheet.getLastRow(), 1) + 1;
    settingsSheet.getRange(startRow, 1, toAppend.length, 4).setValues(toAppend);
  }
}

/**
 * Sets up the Unmatched Senders table on columns K:O of the Log sheet.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} logSheet
 */
function setupLogUnmatchedSection_(logSheet) {
  logSheet.getRange(1, 11, 1, 5).setValues([['UNMATCHED SENDERS (STAFF TO LINK)', '', '', '', '']]);
  logSheet.getRange(2, 11, 1, 5).setValues([IYRA_CONFIG.UNMATCHED_HEADERS]);
  try {
    logSheet.getRange('K1:O1').setBackground('#92400e').setFontColor('#ffffff').setFontWeight('bold');
    logSheet.getRange('K2:O2').setBackground('#fef3c7').setFontWeight('bold');
  } catch (e) {
    // Ignore in lightweight mocks
  }
}

/**
 * Applies consistent header styling across primary sheets.
 * @param {...GoogleAppsScript.Spreadsheet.Sheet} sheets
 */
function styleCoreSheets_() {
  for (var i = 0; i < arguments.length; i++) {
    var sh = arguments[i];
    if (!sh) continue;
    try {
      var lastCol = sh.getLastColumn();
      if (lastCol > 0) {
        var styleCols = sh.getName() === IYRA_CONFIG.SHEETS.LOG ? Math.min(lastCol, 9) : lastCol;
        sh.getRange(1, 1, 1, styleCols).setBackground('#1e3a8a').setFontColor('#ffffff').setFontWeight('bold');
      }
    } catch (e) {
      // Ignore in lightweight mocks
    }
  }
}

/**
 * Populates 10 fictional demo clients and 13 obligations covering every MVP scenario.
 * Strictly uses dummy data and test contact addresses; never imports production data.
 * @param {boolean=} resetExisting If true, clears existing demo rows in Clients/Obligations first.
 * @return {{clientsCreated: number, obligationsCreated: number}}
 */
function seedDemoData(resetExisting) {
  var ss = getSpreadsheet_();
  if (!ss.getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS)) {
    setupIyraSystem();
  }

  var clientsSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS);
  var oblSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.OBLIGATIONS);

  if (resetExisting !== false) {
    if (clientsSheet.getLastRow() > 1) {
      clientsSheet.getRange(2, 1, clientsSheet.getLastRow() - 1, IYRA_CONFIG.CLIENT_HEADERS.length).clearContent();
    }
    if (oblSheet.getLastRow() > 1) {
      oblSheet.getRange(2, 1, oblSheet.getLastRow() - 1, IYRA_CONFIG.OBLIGATION_HEADERS.length).clearContent();
    }
  }

  var today = getTodayIst_();
  var todayStr = formatIstDate_(today, 'yyyy-MM-dd');
  var in3Days = formatIstDate_(addDays_(today, 3), 'yyyy-MM-dd');
  var in7Days = formatIstDate_(addDays_(today, 7), 'yyyy-MM-dd');
  var in15Days = formatIstDate_(addDays_(today, 15), 'yyyy-MM-dd');
  var daysAgo1 = formatIstDate_(addDays_(today, -1), 'yyyy-MM-dd');
  var daysAgo7 = formatIstDate_(addDays_(today, -7), 'yyyy-MM-dd');

  // 10 strictly fictional clients with dummy emails & test phones
  var demoClients = [
    ['CL-001', 'Aarav Menon', '9999900001', 'iyra.demo.client1@example.com', 'Both', 'Yes', '2026-05-15', 'Demo Tech Pvt Ltd', 'Yes', 'Direct', 'Salaried ITR-1 + Insurance'],
    ['CL-002', 'Priya Nair', '9999900002', 'iyra.demo.client2@example.com', 'Email', 'Yes', '2026-05-18', 'Sample FinServe Ltd', 'Yes', 'CL-001', 'Form 16 submitted + SIP'],
    ['CL-003', 'Karthik Subramanian', '9999900003', 'iyra.demo.client3@example.com', 'WhatsApp', 'Yes', '2026-05-20', 'Mock Systems India', 'Yes', 'Direct', 'Overdue ITR follow-up'],
    ['CL-004', 'Meera Deshmukh', '9999900004', 'iyra.demo.client4@example.com', 'Both', 'No', '', 'Self-Employed Consultant', 'Yes', 'Direct', 'Insurance overdue + ITR-3 verified'],
    ['CL-005', 'Rohan Kulkarni', '9999900005', 'iyra.demo.client5@example.com', 'WhatsApp', 'Yes', '2026-06-01', 'Test Cloud Labs', 'Yes', 'CL-002', 'Mutual Fund SIP due in 3 days'],
    ['CL-006', 'Sneha Iyer', '9999900006', 'iyra.demo.client6@example.com', 'Both', 'Yes', '2026-06-03', 'Placeholder Logistics', 'Yes', 'Direct', 'SIP bounced follow-up'],
    ['CL-007', 'Vikram Joshi', '', '', 'Email', 'No', '', 'Unknown Employer', 'Yes', 'Direct', 'Missing phone and email test case'],
    ['CL-008', 'Ananya Chatterjee', '9999900008', 'iyra.demo.client8@example.com', 'Email', 'Yes', '2026-05-10', 'Fictional Analytics', 'Yes', 'Direct', 'ITR already filed'],
    ['CL-009', 'Deepak Verma', '9999900009', 'iyra.demo.client9@example.com', 'WhatsApp', 'Yes', '2026-05-12', 'Example Retail Co', 'Yes', 'CL-008', 'Insurance already paid'],
    ['CL-010', 'Divya Krishnan', '9999900010', 'iyra.demo.client10@example.com', 'Both', 'No', '', 'Dummy Pharma Ltd', 'Yes', 'Direct', 'Opted out client test case']
  ];

  clientsSheet.getRange(2, 1, demoClients.length, IYRA_CONFIG.CLIENT_HEADERS.length).setValues(demoClients);

  // 13 obligations covering all required scenarios
  var demoObligations = [
    // 1. ITR pending (due for reminder today)
    ['OBL-001', 'CL-001', 'ITR', 'FY 2026-27 | ITR-1', todayStr, 0, 'Pending', todayStr, 0, '', '', 2500, 0, 'ITR-1', '', ''],
    // 2. ITR Form 16 received (awaiting staff verification)
    ['OBL-002', 'CL-002', 'ITR', 'FY 2026-27 | ITR-1', '2026-07-31', 0, 'Received – to verify', '', 1, '2026-12-10 10:15', 'https://drive.google.com/file/d/DEMO_FORM16_OBL002/view', 2500, 0, 'ITR-1', 'Review Form 16', ''],
    // 3. ITR overdue
    ['OBL-003', 'CL-003', 'ITR', 'FY 2026-27 | ITR-1', '2026-07-31', 0, 'Reminded', todayStr, 3, '2026-07-28 09:05', '', 3000, 0, 'ITR-1', 'Overdue - Escalate', ''],
    // 4. Insurance premium upcoming (7 days before due date)
    ['OBL-004', 'CL-001', 'Insurance', 'LIC Jeevan Anand #90812', in7Days, 24500, 'Pending', todayStr, 1, '2026-12-03 09:00', '', 500, 0, 'Life Insurance', '', ''],
    // 5. Insurance premium overdue (7 days after due date)
    ['OBL-005', 'CL-004', 'Insurance', 'HDFC Ergo Health #44190', daysAgo7, 18200, 'Reminded', todayStr, 3, '2026-12-03 09:00', '', 500, 0, 'Health Insurance', 'Overdue - Grace Period', ''],
    // 6. Mutual Fund SIP upcoming (3 days before due date)
    ['OBL-006', 'CL-005', 'Mutual Fund', 'Nifty 50 Index SIP #MF-7721', in3Days, 10000, 'Pending', todayStr, 0, '', '', 0, 0, 'SIP', '', ''],
    // 7. Mutual Fund payment bounced (1 day after due date)
    ['OBL-007', 'CL-006', 'Mutual Fund', 'Flexi Cap SIP #MF-8834', daysAgo1, 15000, 'Pending', todayStr, 1, '2026-12-07 09:00', '', 0, 0, 'SIP-Bounced', 'SIP Bounced Follow-up', ''],
    // 8. Client with missing contact details
    ['OBL-008', 'CL-007', 'ITR', 'FY 2026-27 | ITR-2', todayStr, 0, 'Pending', todayStr, 0, '', '', 3500, 0, 'ITR-2', '', ''],
    // 9. ITR already Filed
    ['OBL-009', 'CL-008', 'ITR', 'FY 2026-27 | ITR-1', '2026-07-31', 0, 'Filed', '', 2, '2026-07-10 09:00', 'https://drive.google.com/file/d/DEMO_FORM16_OBL009/view', 2500, 2500, 'ITR-1', '', ''],
    // 10. Insurance already Paid
    ['OBL-010', 'CL-009', 'Insurance', 'ICICI Pru Term #77102', '2026-11-30', 14800, 'Paid', '', 1, '2026-11-23 09:00', '', 500, 500, 'Term Insurance', '', ''],
    // 11. Opted out client
    ['OBL-011', 'CL-010', 'ITR', 'FY 2026-27 | ITR-1', '2026-07-31', 0, 'Opted out', '', 1, '2026-06-16 09:00', '', 2500, 0, 'ITR-1', 'Opted out - Do not contact', ''],
    // 12. Second obligation for CL-002 (upcoming SIP later)
    ['OBL-012', 'CL-002', 'Mutual Fund', 'Midcap Opportunities SIP #MF-3319', in15Days, 7500, 'Pending', formatIstDate_(addDays_(today, 12), 'yyyy-MM-dd'), 0, '', '', 0, 0, 'SIP', '', ''],
    // 13. Second obligation for CL-004 (ITR-3 non-audit verified)
    ['OBL-013', 'CL-004', 'ITR', 'FY 2026-27 | ITR-3', '2026-08-31', 0, 'Received', '', 2, '2026-08-05 11:20', 'https://drive.google.com/file/d/DEMO_FORM16_OBL013/view', 5000, 5000, 'ITR-3', '', '']
  ];

  oblSheet.getRange(2, 1, demoObligations.length, IYRA_CONFIG.OBLIGATION_HEADERS.length).setValues(demoObligations);

  applySheetValidations();
  refreshDashboard();

  logEvent({
    clientId: '-',
    obligationId: '-',
    eventType: 'SEED_DEMO_DATA',
    channel: 'System',
    template: '-',
    result: 'SUCCESS',
    details: 'Generated ' + demoClients.length + ' fictional demo clients and ' + demoObligations.length + ' obligations.'
  });

  return {
    clientsCreated: demoClients.length,
    obligationsCreated: demoObligations.length
  };
}
