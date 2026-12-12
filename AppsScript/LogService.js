/**
 * LogService.gs
 * Centralized audit logging, duplicate-send detection, Unmatched sender section management, and log viewing.
 */

/**
 * Redacts potential API keys or Bearer tokens from log strings.
 * @param {string} text
 * @return {string}
 */
function sanitizeLogText_(text) {
  var s = String(text || '');
  s = s.replace(/AIza[A-Za-z0-9\-_]+/g, '[REDACTED_GEMINI_KEY]');
  s = s.replace(/sk-ant-[A-Za-z0-9\-_]+/g, '[REDACTED_CLAUDE_KEY]');
  s = s.replace(/EAA[A-Za-z0-9]+/g, '[REDACTED_META_TOKEN]');
  s = s.replace(/Bearer\s+[A-Za-z0-9\-_\.]+/gi, 'Bearer [REDACTED]');
  return s;
}

/**
 * Appends an event row to the Log tab.
 * @param {{
 *   clientId?: string,
 *   obligationId?: string,
 *   eventType: string,
 *   channel: string,
 *   template?: string,
 *   result: string,
 *   details?: string
 * }} entry
 * @return {string} Generated Log ID
 */
function logEvent(entry) {
  var ss = getSpreadsheet_();
  if (!ss) return '';
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG);
  if (!sheet) return '';

  // Append explicitly to columns A:I so columns K:O (Unmatched section) never shift
  var lastDataRow = getLastDataRowInColumns_(sheet, 1, 9);
  var nextRow = lastDataRow + 1;
  var logId = getNextPrefixedId_(sheet, 'LOG', 4, lastDataRow);
  var ts = formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss');

  var row = [
    logId,
    ts,
    entry.clientId || '-',
    entry.obligationId || '-',
    entry.eventType || 'INFO',
    entry.channel || 'System',
    entry.template || '-',
    entry.result || 'INFO',
    sanitizeLogText_(entry.details || '')
  ];

  sheet.getRange(nextRow, 1, 1, 9).setValues([row]);
  return logId;
}

/**
 * Finds the last non-empty row within a specific column range (1-based).
 * Prevents side-by-side tables on the same sheet from interfering with row numbering.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {number} startCol
 * @param {number} numCols
 * @return {number}
 */
function getLastDataRowInColumns_(sheet, startCol, numCols) {
  var maxRow = Math.max(sheet.getLastRow(), 1);
  var values = sheet.getRange(1, startCol, maxRow, numCols).getValues();
  for (var r = values.length - 1; r >= 0; r--) {
    for (var c = 0; c < numCols; c++) {
      if (values[r][c] !== '' && values[r][c] !== null && values[r][c] !== undefined) {
        return r + 1;
      }
    }
  }
  return 1;
}

/**
 * Records an unmatched inbound sender in both the main Log (A:I) and the Unmatched Senders table (K:O).
 * @param {string} channel
 * @param {string} sender
 * @param {string} subjectOrFile
 * @param {string} details
 * @return {string} Log ID
 */
function recordUnmatchedInbound(channel, sender, subjectOrFile, details) {
  var logId = logEvent({
    clientId: 'UNMATCHED',
    obligationId: '-',
    eventType: 'UNMATCHED_INBOUND',
    channel: channel,
    template: '-',
    result: 'UNMATCHED',
    details: 'Sender: ' + sender + ' | Item: ' + subjectOrFile + (details ? ' | ' + details : '')
  });

  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG) : null;
  if (sheet) {
    // Row 1 has header in K1:O1 (set by Setup.gs), data starts at row 2 or row 3
    var lastUnmatchedRow = getLastDataRowInColumns_(sheet, 11, 5);
    var writeRow = Math.max(lastUnmatchedRow + 1, 3);
    sheet.getRange(writeRow, 11, 1, 5).setValues([[
      formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss'),
      channel,
      sender,
      subjectOrFile,
      'Pending Staff Link'
    ]]);
  }
  return logId;
}

/**
 * Checks whether a successful reminder was already logged today for the given obligation + channel.
 * Prevents duplicate sends on repeated runs on the same day.
 * @param {string} obligationId
 * @param {string} channel 'Email' or 'WhatsApp'
 * @param {string=} dateYmd Defaults to today IST (yyyy-MM-dd)
 * @return {boolean}
 */
function hasReminderSentToday(obligationId, channel, dateYmd) {
  var ss = getSpreadsheet_();
  if (!ss) return false;
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG);
  if (!sheet) return false;

  var lastRow = getLastDataRowInColumns_(sheet, 1, 9);
  if (lastRow < 2) return false;

  var targetDate = dateYmd || formatIstDate_(new Date(), 'yyyy-MM-dd');
  var rows = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  for (var i = 0; i < rows.length; i++) {
    var ts = String(rows[i][1] || '');
    var rowDate = ts.substring(0, 10);
    var rowObl = String(rows[i][3] || '');
    var rowEvent = String(rows[i][4] || '');
    var rowChannel = String(rows[i][5] || '');
    var rowResult = String(rows[i][7] || '');

    if (
      rowDate === targetDate &&
      rowObl === obligationId &&
      rowChannel === channel &&
      (rowEvent === 'REMINDER_SENT' || rowEvent === 'WHATSAPP_LINK_GENERATED') &&
      (rowResult === 'SUCCESS' || rowResult === 'LINK_READY')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the latest N log entries (most recent first).
 * @param {number=} limit
 * @return {Array<Object>}
 */
function getLatestLogs(limit) {
  var maxItems = limit || 25;
  var ss = getSpreadsheet_();
  if (!ss) return [];
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG);
  if (!sheet) return [];

  var lastRow = getLastDataRowInColumns_(sheet, 1, 9);
  if (lastRow < 2) return [];

  var rows = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  var out = [];
  for (var i = rows.length - 1; i >= 0 && out.length < maxItems; i--) {
    out.push({
      logId: rows[i][0],
      timestamp: rows[i][1],
      clientId: rows[i][2],
      obligationId: rows[i][3],
      eventType: rows[i][4],
      channel: rows[i][5],
      template: rows[i][6],
      result: rows[i][7],
      details: rows[i][8]
    });
  }
  return out;
}

/**
 * Menu handler: displays latest logs in a clean modal dialog (or logs in headless mode).
 */
function viewLatestLogs() {
  var logs = getLatestLogs(20);
  try {
    var ui = SpreadsheetApp.getUi();
    if (!logs.length) {
      ui.alert('Iyra Activity Log', 'No log entries recorded yet.', ui.ButtonSet.OK);
      return logs;
    }
    var rowsHtml = logs.map(function (l) {
      var badgeColor = l.result === 'SUCCESS' ? '#166534' :
        (l.result === 'FAILED' ? '#991b1b' :
        (l.result === 'FLAGGED' || l.result === 'UNMATCHED' ? '#92400e' : '#1e3a8a'));
      return '<tr>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;white-space:nowrap;">' + escapeHtml_(l.timestamp) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;">' + escapeHtml_(l.clientId) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;">' + escapeHtml_(l.obligationId) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;">' + escapeHtml_(l.eventType) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;">' + escapeHtml_(l.channel) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;font-weight:600;color:' + badgeColor + ';">' + escapeHtml_(l.result) + '</td>' +
        '<td style="padding:6px;border-bottom:1px solid #e5e7eb;">' + escapeHtml_(l.details) + '</td>' +
        '</tr>';
    }).join('');
    var html = HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;font-size:12px;">' +
      '<h3 style="margin-top:0;color:#1e3a8a;">Latest 20 Activity Logs</h3>' +
      '<table style="border-collapse:collapse;width:100%;">' +
      '<thead><tr style="background:#f1f5f9;text-align:left;">' +
      '<th style="padding:6px;">Timestamp</th><th style="padding:6px;">Client</th><th style="padding:6px;">Obligation</th>' +
      '<th style="padding:6px;">Event</th><th style="padding:6px;">Channel</th><th style="padding:6px;">Result</th><th style="padding:6px;">Details</th>' +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
    ).setWidth(920).setHeight(520);
    ui.showModalDialog(html, 'Iyra Automation – Latest Logs');
  } catch (e) {
    Logger.log('Latest logs count: ' + logs.length);
  }
  return logs;
}

/**
 * Lists pending rows from the Unmatched Senders table (Log!K3:O).
 * @return {Array<Object>}
 */
function getPendingUnmatchedSenders() {
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG) : null;
  if (!sheet) return [];
  var lastRow = getLastDataRowInColumns_(sheet, 11, 5);
  if (lastRow < 3) return [];
  var rows = sheet.getRange(3, 11, lastRow - 2, 5).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var sender = String(rows[i][2] || '').trim();
    var status = String(rows[i][4] || '').trim();
    if (!sender) continue;
    if (status.toLowerCase().indexOf('linked') === 0 || status.toLowerCase() === 'ignored') continue;
    list.push({
      rowIndex: i + 3,
      timestamp: String(rows[i][0] || ''),
      channel: String(rows[i][1] || ''),
      sender: sender,
      subjectOrFile: String(rows[i][3] || ''),
      resolutionStatus: status
    });
  }
  return list;
}

/**
 * Links an unmatched sender row to an existing Client ID, optionally updating client Email/Notes,
 * and marks the Log!K:O row as Linked.
 * @param {number} rowIndex
 * @param {string} clientId
 * @return {{success: boolean, message: string}}
 */
function resolveUnmatchedSender(rowIndex, clientId) {
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.LOG) : null;
  if (!sheet) return { success: false, message: 'Log sheet not found.' };
  var client = getClientById(clientId);
  if (!client) return { success: false, message: 'Client not found: ' + clientId };

  var rowVals = sheet.getRange(rowIndex, 11, 1, 5).getValues()[0];
  var channel = String(rowVals[1] || '').trim();
  var sender = String(rowVals[2] || '').trim();
  if (!sender) return { success: false, message: 'No unmatched sender in row ' + rowIndex };

  var updates = {};
  if (channel === 'Gmail' || validateEmail(sender).valid) {
    var normEmail = validateEmail(sender);
    if (!validateEmail(client.email).valid && normEmail.valid) {
      updates.email = normEmail.normalized;
    } else if (normEmail.valid && client.email.toLowerCase() !== normEmail.normalized) {
      updates.notes = (client.notes ? client.notes + ' | ' : '') + 'Alt Email: ' + normEmail.normalized;
    }
  } else {
    var normMob = validateMobile(sender);
    if (!validateMobile(client.mobile).valid && normMob.valid) {
      updates.mobile = normMob.normalized10;
    } else if (normMob.valid) {
      updates.notes = (client.notes ? client.notes + ' | ' : '') + 'Alt Mobile: ' + normMob.normalized10;
    }
  }

  if (Object.keys(updates).length > 0) {
    updateClientFields(client.clientId, updates);
  }

  sheet.getRange(rowIndex, 15).setValue('Linked -> ' + client.clientId + ' (' + client.name + ')');
  logEvent({
    clientId: client.clientId,
    obligationId: '-',
    eventType: 'UNMATCHED_LINKED',
    channel: channel || 'System',
    template: '-',
    result: 'SUCCESS',
    details: 'Linked unmatched sender "' + sender + '" to client ' + client.clientId + ' (' + client.name + ')'
  });
  return { success: true, message: 'Linked "' + sender + '" to ' + client.clientId + ' (' + client.name + ').' };
}

/**
 * Escapes HTML special characters for safe dialog/email rendering.
 * @param {*} str
 * @return {string}
 */
function escapeHtml_(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
