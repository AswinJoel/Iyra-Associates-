/**
 * ObligationService.gs
 * CRUD, status management, confirmation trigger, and lookup operations for the Obligations tab.
 */

/**
 * Reads all obligations from the Obligations sheet.
 * @return {Array<Object>}
 */
function getAllObligations() {
  var ss = getSpreadsheet_();
  if (!ss) return [];
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.OBLIGATIONS);
  if (!sheet) return [];

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var rows = sheet.getRange(2, 1, lastRow - 1, IYRA_CONFIG.OBLIGATION_HEADERS.length).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var oblId = String(rows[i][0] || '').trim();
    if (!oblId) continue;
    var dueDateObj = parseDateValue_(rows[i][4]);
    var nextRemObj = parseDateValue_(rows[i][7]);
    list.push({
      rowIndex: i + 2,
      obligationId: oblId,
      clientId: String(rows[i][1] || '').trim(),
      type: String(rows[i][2] || '').trim(),
      reference: String(rows[i][3] || '').trim(),
      dueDate: dueDateObj ? formatIstDate_(dueDateObj, 'yyyy-MM-dd') : '',
      dueDateObj: dueDateObj,
      amount: rows[i][5] === '' || rows[i][5] === null ? 0 : Number(rows[i][5]),
      status: String(rows[i][6] || 'Pending').trim(),
      nextReminderDate: nextRemObj ? formatIstDate_(nextRemObj, 'yyyy-MM-dd') : '',
      nextReminderDateObj: nextRemObj,
      remindersSent: rows[i][8] === '' || rows[i][8] === null ? 0 : parseInt(rows[i][8], 10) || 0,
      lastContact: String(rows[i][9] || '').trim(),
      documentLink: String(rows[i][10] || '').trim(),
      fees: rows[i][11] === '' || rows[i][11] === null ? 0 : Number(rows[i][11]),
      feesReceived: rows[i][12] === '' || rows[i][12] === null ? 0 : Number(rows[i][12]),
      subType: String(rows[i][13] || '').trim(),
      staffAction: String(rows[i][14] || '').trim(),
      whatsappLink: String(rows[i][15] || '').trim()
    });
  }
  return list;
}

/**
 * Returns an obligation by its Obligation ID.
 * @param {string} obligationId
 * @return {Object|null}
 */
function getObligationById(obligationId) {
  var list = getAllObligations();
  for (var i = 0; i < list.length; i++) {
    if (list[i].obligationId === obligationId) return list[i];
  }
  return null;
}

/**
 * Returns all obligations belonging to a client.
 * @param {string} clientId
 * @return {Array<Object>}
 */
function getObligationsByClient(clientId) {
  return getAllObligations().filter(function (o) {
    return o.clientId === clientId;
  });
}

/**
 * Finds the best matching open (or latest) ITR obligation for a client.
 * @param {string} clientId
 * @return {Object|null}
 */
function findPrimaryItrObligationForClient(clientId) {
  var list = getObligationsByClient(clientId).filter(function (o) {
    return o.type === 'ITR';
  });
  if (!list.length) return null;
  for (var i = 0; i < list.length; i++) {
    if (IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(list[i].status) === -1) {
      return list[i];
    }
  }
  return list[0];
}

/**
 * Finds the best matching open obligation (any type, prioritizing ITR) for a client.
 * @param {string} clientId
 * @return {Object|null}
 */
function findPrimaryOpenObligationForClient(clientId) {
  var itr = findPrimaryItrObligationForClient(clientId);
  if (itr && IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(itr.status) === -1) return itr;
  var list = getObligationsByClient(clientId);
  for (var i = 0; i < list.length; i++) {
    if (IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(list[i].status) === -1) {
      return list[i];
    }
  }
  return itr || (list.length ? list[0] : null);
}

/**
 * Updates fields on a single obligation row cleanly.
 * @param {string} obligationId
 * @param {Object} updates
 * @return {boolean}
 */
function updateObligationFields(obligationId, updates) {
  var obl = getObligationById(obligationId);
  if (!obl) return false;
  var sheet = getSpreadsheet_().getSheetByName(IYRA_CONFIG.SHEETS.OBLIGATIONS);
  if (!sheet) return false;

  var colMap = {
    type: 3,
    reference: 4,
    dueDate: 5,
    amount: 6,
    status: 7,
    nextReminderDate: 8,
    remindersSent: 9,
    lastContact: 10,
    documentLink: 11,
    fees: 12,
    feesReceived: 13,
    subType: 14,
    staffAction: 15,
    whatsappLink: 16
  };

  for (var key in updates) {
    if (Object.prototype.hasOwnProperty.call(updates, key) && colMap[key]) {
      sheet.getRange(obl.rowIndex, colMap[key]).setValue(updates[key]);
    }
  }
  return true;
}

/**
 * Changes obligation status with validation, audit logging, and optional Filed/Paid confirmation.
 * @param {string} obligationId
 * @param {string} newStatus
 * @param {string} actor
 * @param {string=} reason
 * @return {{success: boolean, message: string}}
 */
function updateObligationStatus(obligationId, newStatus, actor, reason) {
  if (IYRA_CONFIG.STATUSES.indexOf(newStatus) === -1) {
    return { success: false, message: 'Invalid status: ' + newStatus };
  }
  var obl = getObligationById(obligationId);
  if (!obl) {
    return { success: false, message: 'Obligation not found: ' + obligationId };
  }
  var oldStatus = obl.status;
  var updates = { status: newStatus };

  // Clear Next Reminder Date if status stops reminders
  if (IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(newStatus) !== -1) {
    updates.nextReminderDate = '';
    if (newStatus === 'Received' || newStatus === 'Filed' || newStatus === 'Paid') {
      updates.staffAction = '';
    }
  }

  updateObligationFields(obligationId, updates);

  logEvent({
    clientId: obl.clientId,
    obligationId: obl.obligationId,
    eventType: 'STATUS_UPDATE',
    channel: 'System',
    template: '-',
    result: newStatus === 'Opted out' ? 'OPTED_OUT' : 'SUCCESS',
    details: 'Status changed from "' + oldStatus + '" to "' + newStatus + '" by ' + (actor || 'System') + (reason ? ' (' + reason + ')' : '')
  });

  // If Opted out, propagate to all open obligations for that client and disable WhatsApp consent
  if (newStatus === 'Opted out') {
    applyClientOptOut_(obl.clientId, actor || 'System');
  }

  // Optional thank-you / confirmation message when marked Filed or Paid
  var settings = getSettingsMap();
  if (
    IYRA_CONFIG.CONFIRMATION_STATUSES.indexOf(newStatus) !== -1 &&
    getBoolSetting_(settings, 'SEND_CONFIRMATION_ON_FILED_PAID', true)
  ) {
    var client = getClientById(obl.clientId);
    if (client) {
      var updatedObl = getObligationById(obligationId);
      sendStatusConfirmation_(client, updatedObl, settings);
    }
  }

  return { success: true, message: 'Status updated to ' + newStatus };
}

/**
 * Synchronizes side effects when staff edit Obligations!G (Status) directly in Google Sheets.
 * Does not re-write column G to avoid redundant edit events.
 * @param {string} obligationId
 * @param {string} newStatus
 * @param {string=} oldStatus
 * @param {string=} actor
 * @return {{success: boolean, message: string}}
 */
function handleManualStatusChange_(obligationId, newStatus, oldStatus, actor) {
  if (IYRA_CONFIG.STATUSES.indexOf(newStatus) === -1) {
    return { success: false, message: 'Invalid status: ' + newStatus };
  }
  var obl = getObligationById(obligationId);
  if (!obl) return { success: false, message: 'Obligation not found: ' + obligationId };

  var updates = {};
  if (IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(newStatus) !== -1) {
    updates.nextReminderDate = '';
    if (newStatus === 'Received' || newStatus === 'Filed' || newStatus === 'Paid') {
      updates.staffAction = '';
    }
  }
  if (Object.keys(updates).length > 0) {
    updateObligationFields(obligationId, updates);
  }

  logEvent({
    clientId: obl.clientId,
    obligationId: obl.obligationId,
    eventType: 'STATUS_UPDATE',
    channel: 'Sheet Edit',
    template: '-',
    result: newStatus === 'Opted out' ? 'OPTED_OUT' : 'SUCCESS',
    details: 'Manual sheet edit from "' + (oldStatus || '?') + '" to "' + newStatus + '" by ' + (actor || 'Staff')
  });

  if (newStatus === 'Opted out') {
    applyClientOptOut_(obl.clientId, actor || 'Sheet Edit');
  }

  var settings = getSettingsMap();
  if (
    IYRA_CONFIG.CONFIRMATION_STATUSES.indexOf(newStatus) !== -1 &&
    getBoolSetting_(settings, 'SEND_CONFIRMATION_ON_FILED_PAID', true)
  ) {
    var client = getClientById(obl.clientId);
    if (client) {
      var updatedObl = getObligationById(obligationId);
      sendStatusConfirmation_(client, updatedObl, settings);
    }
  }

  refreshDashboard();
  return { success: true, message: 'Processed manual status update to ' + newStatus };
}

/**
 * Marks all open obligations for a client as Opted out and sets WhatsApp Consent = No.
 * @param {string} clientId
 * @param {string=} source
 */
function applyClientOptOut_(clientId, source) {
  updateClientFields(clientId, {
    whatsappConsent: 'No',
    notes: 'OPTED OUT (' + formatIstDate_(new Date(), 'yyyy-MM-dd') + ' via ' + (source || 'STOP') + ')'
  });

  var list = getObligationsByClient(clientId);
  for (var i = 0; i < list.length; i++) {
    var o = list[i];
    if (o.status !== 'Opted out' && o.status !== 'Filed' && o.status !== 'Paid') {
      updateObligationFields(o.obligationId, {
        status: 'Opted out',
        nextReminderDate: '',
        staffAction: 'Opted out - Do not contact'
      });
    }
  }

  logEvent({
    clientId: clientId,
    obligationId: '-',
    eventType: 'OPT_OUT',
    channel: 'System',
    template: '-',
    result: 'OPTED_OUT',
    details: 'Client opted out across all open obligations via ' + (source || 'STOP')
  });
}

/**
 * Sends a polite confirmation message on Email (and/or WhatsApp if consented) when Filed or Paid.
 * @param {Object} client
 * @param {Object} obl
 * @param {Object<string, string>} settings
 */
function sendStatusConfirmation_(client, obl, settings) {
  if (getBoolSetting_(settings, 'DRY_RUN_MODE', false)) {
    logEvent({
      clientId: client.clientId,
      obligationId: obl.obligationId,
      eventType: 'CONFIRMATION_DRY_RUN',
      channel: 'Email',
      template: 'EMAIL_BODY_CONFIRMATION',
      result: 'DRY_RUN',
      details: 'Would send confirmation for status ' + obl.status
    });
    return;
  }

  var contact = inspectClientContact_(client);
  if (contact.hasEmail) {
    sendEmailConfirmation_(client, obl, settings);
  }
}
