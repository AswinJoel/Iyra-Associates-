/**
 * ValidationService.gs
 * Input validation, contact normalization, safety allowlists, and Google Sheets dropdown validations.
 */

/**
 * Normalizes an Indian mobile number by stripping spaces, dashes, parentheses, leading 0, or +91/91.
 * Returns a 10-digit string if valid, or empty string if invalid.
 * @param {string|number} rawMobile
 * @return {{valid: boolean, normalized10: string, e164: string, reason: string}}
 */
function validateMobile(rawMobile) {
  if (rawMobile === null || rawMobile === undefined) {
    return { valid: false, normalized10: '', e164: '', reason: 'Mobile is empty' };
  }
  var cleaned = String(rawMobile).replace(/[\s\-().+]/g, '');
  if (!cleaned) {
    return { valid: false, normalized10: '', e164: '', reason: 'Mobile is empty' };
  }
  if (/^91\d{10}$/.test(cleaned)) {
    cleaned = cleaned.substring(2);
  } else if (/^0\d{10}$/.test(cleaned)) {
    cleaned = cleaned.substring(1);
  }
  if (!/^\d{10}$/.test(cleaned)) {
    return { valid: false, normalized10: '', e164: '', reason: 'Mobile must be 10 digits after stripping +91/spaces' };
  }
  if (/^0{10}$/.test(cleaned)) {
    return { valid: false, normalized10: '', e164: '', reason: 'Mobile cannot be all zeros' };
  }
  return {
    valid: true,
    normalized10: cleaned,
    e164: '91' + cleaned,
    reason: ''
  };
}

/**
 * Validates an email address format.
 * @param {string} rawEmail
 * @return {{valid: boolean, normalized: string, reason: string}}
 */
function validateEmail(rawEmail) {
  if (rawEmail === null || rawEmail === undefined) {
    return { valid: false, normalized: '', reason: 'Email is empty' };
  }
  var email = String(rawEmail).trim().toLowerCase();
  if (!email) {
    return { valid: false, normalized: '', reason: 'Email is empty' };
  }
  var regex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!regex.test(email)) {
    return { valid: false, normalized: '', reason: 'Invalid email format' };
  }
  return { valid: true, normalized: email, reason: '' };
}

/**
 * Checks whether an email or mobile is permitted under DEMO_SAFE_MODE.
 * Prevents accidental sends to real/unapproved recipients during MVP/demo.
 * @param {string} channel 'Email' or 'WhatsApp'
 * @param {string} recipient Normalized email or 10-digit mobile
 * @param {Object<string, string>=} settings
 * @return {{allowed: boolean, reason: string}}
 */
function checkDemoRecipientSafety_(channel, recipient, settings) {
  var cfg = settings || getSettingsMap();
  if (!getBoolSetting_(cfg, 'DEMO_SAFE_MODE', true)) {
    return { allowed: true, reason: '' };
  }

  if (channel === 'Email') {
    var allowedEmails = String(cfg.APPROVED_DEMO_EMAILS || '')
      .split(',')
      .map(function (s) { return s.trim().toLowerCase(); })
      .filter(Boolean);
    var normEmail = String(recipient || '').trim().toLowerCase();
    // Always allow @example.com dummy addresses in test/demo mode, or explicitly allowlisted emails
    if (allowedEmails.indexOf(normEmail) !== -1 || /@example\.(com|org|net)$/i.test(normEmail)) {
      return { allowed: true, reason: '' };
    }
    return {
      allowed: false,
      reason: 'Blocked by DEMO_SAFE_MODE: recipient "' + normEmail + '" is not in APPROVED_DEMO_EMAILS'
    };
  }

  if (channel === 'WhatsApp') {
    var allowedPhones = String(cfg.APPROVED_DEMO_PHONES || '')
      .split(',')
      .map(function (s) { return validateMobile(s).normalized10; })
      .filter(Boolean);
    var normPhone = validateMobile(recipient).normalized10;
    if (allowedPhones.indexOf(normPhone) !== -1 || /^99999\d{5}$/.test(normPhone)) {
      return { allowed: true, reason: '' };
    }
    return {
      allowed: false,
      reason: 'Blocked by DEMO_SAFE_MODE: phone "' + normPhone + '" is not in APPROVED_DEMO_PHONES'
    };
  }

  return { allowed: false, reason: 'Unknown channel: ' + channel };
}

function getAllowedObligationTypes_(settingsOpt) {
  var types = IYRA_CONFIG.OBLIGATION_TYPES.slice();
  var cfg = settingsOpt || getSettingsMap();
  var customRaw = String((cfg && cfg.CUSTOM_OBLIGATION_TYPES) || '').trim();
  if (customRaw) {
    var extras = customRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    for (var i = 0; i < extras.length; i++) {
      if (types.indexOf(extras[i]) === -1) types.push(extras[i]);
    }
  }
  return types;
}

/**
 * Validates that an obligation has required fields and obeys status/duplicate-ITR rules.
 * @param {Object} obligation
 * @param {Array<Object>=} allObligations
 * @return {{valid: boolean, errors: Array<string>}}
 */
function validateObligationRecord(obligation, allObligations) {
  var errors = [];
  var allowedTypes = getAllowedObligationTypes_();
  if (!obligation.clientId) errors.push('Client ID is required');
  if (allowedTypes.indexOf(obligation.type) === -1) {
    errors.push('Invalid obligation Type: ' + obligation.type);
  }
  if (IYRA_CONFIG.STATUSES.indexOf(obligation.status) === -1) {
    errors.push('Invalid Status: ' + obligation.status);
  }
  var isOpen = IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(obligation.status) === -1;
  if (isOpen && !parseDateValue_(obligation.dueDate)) {
    errors.push('Due Date is required for open obligation');
  }
  if (isOpen && obligation.type === 'ITR' && Array.isArray(allObligations)) {
    var dup = allObligations.filter(function (o) {
      return o.obligationId !== obligation.obligationId &&
        o.clientId === obligation.clientId &&
        o.type === 'ITR' &&
        String(o.reference || '').trim().toLowerCase() === String(obligation.reference || '').trim().toLowerCase() &&
        IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(o.status) === -1;
    });
    if (dup.length > 0) {
      errors.push('Duplicate open ITR obligation for client ' + obligation.clientId + ' (' + obligation.reference + ')');
    }
  }
  return { valid: errors.length === 0, errors: errors };
}

/**
 * Applies dropdown DataValidation rules across Clients, Obligations, and Form16_Verifications sheets.
 */
function applySheetValidations() {
  var ss = getSpreadsheet_();
  if (!ss) return;

  var clientsSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS);
  if (clientsSheet) {
    var maxRowsC = Math.max(clientsSheet.getMaxRows() - 1, 1);
    var channelRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(IYRA_CONFIG.PREFERRED_CHANNELS, true)
      .setAllowInvalid(false)
      .build();
    var yesNoRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(IYRA_CONFIG.YES_NO, true)
      .setAllowInvalid(false)
      .build();
    clientsSheet.getRange(2, 5, maxRowsC, 1).setDataValidation(channelRule);
    clientsSheet.getRange(2, 6, maxRowsC, 1).setDataValidation(yesNoRule);
    clientsSheet.getRange(2, 9, maxRowsC, 1).setDataValidation(yesNoRule);
  }

  var oblSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.OBLIGATIONS);
  if (oblSheet) {
    var maxRowsO = Math.max(oblSheet.getMaxRows() - 1, 1);
    var typeRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(getAllowedObligationTypes_(), true)
      .setAllowInvalid(false)
      .build();
    var statusRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(IYRA_CONFIG.STATUSES, true)
      .setAllowInvalid(false)
      .build();
    oblSheet.getRange(2, 3, maxRowsO, 1).setDataValidation(typeRule);
    oblSheet.getRange(2, 7, maxRowsO, 1).setDataValidation(statusRule);
  }

  var verSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.VERIFICATIONS);
  if (verSheet) {
    var maxRowsV = Math.max(verSheet.getMaxRows() - 1, 1);
    var decisionRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(IYRA_CONFIG.STAFF_DECISIONS, true)
      .setAllowInvalid(false)
      .build();
    verSheet.getRange(2, 20, maxRowsV, 1).setDataValidation(decisionRule);
  }
}

function testVikramContact() {
  var client = getClientById('CL-007');

  Logger.log('CLIENT DATA: ' + JSON.stringify(client));

  if (!client) {
    Logger.log('ERROR: Client CL-007 was not found.');
    return;
  }

  Logger.log('EMAIL CHECK: ' + JSON.stringify(validateEmail(client.email)));
  Logger.log('MOBILE CHECK: ' + JSON.stringify(validateMobile(client.mobile)));
  Logger.log('CONTACT CHECK: ' + JSON.stringify(inspectClientContact_(client)));
}

