/**
 * Config.gs
 * Central constants, sheet schemas, status definitions, and Settings / Script Properties accessors.
 */

var IYRA_CONFIG = {
  TIMEZONE: 'Asia/Kolkata',
  FIRM_NAME: 'Iyra Associates',
  SHEETS: {
    CLIENTS: 'Clients',
    OBLIGATIONS: 'Obligations',
    SETTINGS: 'Settings',
    LOG: 'Log',
    DASHBOARD: 'Dashboard',
    VERIFICATIONS: 'Form16_Verifications',
    REPLIES: 'AI_Reply_Suggestions',
    RESTRICTED_CLIENTS: 'Clients_Restricted'
  },
  CLIENT_HEADERS: [
    'Client ID',
    'Name',
    'Mobile',
    'Email',
    'Preferred Channel',
    'WhatsApp Consent',
    'Consent Date',
    'Company',
    'Active',
    'Referred By',
    'Notes'
  ],
  RESTRICTED_CLIENT_HEADERS: [
    'Client ID',
    'Name',
    'PAN',
    'DOB',
    'Notes'
  ],
  OBLIGATION_HEADERS: [
    'Obligation ID',
    'Client ID',
    'Type',
    'Reference',
    'Due Date',
    'Amount',
    'Status',
    'Next Reminder Date',
    'Reminders Sent',
    'Last Contact',
    'Document Link',
    'Fees',
    'Fees Received',
    'Sub-Type',
    'Staff Action',
    'WhatsApp Link'
  ],
  SETTINGS_HEADERS: [
    'Category',
    'Key',
    'Value',
    'Description'
  ],
  LOG_HEADERS: [
    'Log ID',
    'Timestamp',
    'Client ID',
    'Obligation ID',
    'Event Type',
    'Channel',
    'Template',
    'Result',
    'Details'
  ],
  UNMATCHED_HEADERS: [
    'Timestamp',
    'Channel',
    'Sender',
    'Subject / File',
    'Resolution Status'
  ],
  VERIFICATION_HEADERS: [
    'Verification ID',
    'Timestamp',
    'Client ID',
    'Obligation ID',
    'File Name',
    'Drive Link',
    'AI Model',
    'Document Type',
    'Financial Year',
    'Assessment Year',
    'Employee Name',
    'Employer Name',
    'TAN',
    'Gross Salary',
    'Total TDS',
    'Part A Available',
    'Part B Available',
    'Verification Status',
    'Issues',
    'Staff Decision',
    'Reviewed By',
    'Reviewed At',
    'Raw JSON'
  ],
  REPLY_HEADERS: [
    'Suggestion ID',
    'Timestamp',
    'Client ID',
    'Obligation ID',
    'Channel',
    'Client Message',
    'Detected Intent',
    'Suggested Status',
    'Suggested Next Reminder',
    'Suggested Action',
    'Confidence',
    'Explanation',
    'Approval Status',
    'Processed By',
    'Processed At'
  ],
  OBLIGATION_TYPES: ['ITR', 'Insurance', 'Mutual Fund'],
  PREFERRED_CHANNELS: ['Email', 'WhatsApp', 'Both'],
  YES_NO: ['Yes', 'No'],
  STATUSES: [
    'Pending',
    'Reminded',
    'Received – to verify',
    'Received',
    'Filed',
    'E-verify pending',
    'Paid',
    'Hold',
    'Not required',
    'Filed by others',
    'Opted out'
  ],
  STOP_REMINDER_STATUSES: [
    'Received – to verify',
    'Received',
    'Filed',
    'Paid',
    'Hold',
    'Not required',
    'Filed by others',
    'Opted out'
  ],
  CONFIRMATION_STATUSES: ['Filed', 'Paid'],
  STAFF_DECISIONS: ['Pending Review', 'Approved - Mark Received', 'Rejected - Re-request'],
  PROP_KEYS: {
    GEMINI_API_KEY: 'GEMINI_API_KEY',
    CLAUDE_API_KEY: 'CLAUDE_API_KEY',
    WHATSAPP_ACCESS_TOKEN: 'WHATSAPP_ACCESS_TOKEN',
    WHATSAPP_PHONE_NUMBER_ID: 'WHATSAPP_PHONE_NUMBER_ID',
    WHATSAPP_VERIFY_TOKEN: 'WHATSAPP_VERIFY_TOKEN',
    PROCESSED_GMAIL_IDS: 'PROCESSED_GMAIL_IDS'
  },
  DEFAULT_SETTINGS: [
    ['Deadlines', 'TARGET_FY', '2026-27', 'Active Financial Year for ITR Form 16 verification (e.g. 2026-27)'],
    ['Deadlines', 'ITR_1_2_DEADLINE_MMDD', '07-31', 'Default ITR-1 / ITR-2 deadline (MM-DD)'],
    ['Deadlines', 'ITR_3_4_DEADLINE_MMDD', '08-31', 'Default ITR-3 / ITR-4 non-audit deadline (MM-DD)'],
    ['Schedules', 'ITR_FIXED_DATES_MMDD', '06-01,06-16,07-25,07-28,07-30', 'Fixed ITR reminder dates (MM-DD)'],
    ['Schedules', 'ITR_INTERVAL_DAYS', '10', 'Days between ITR reminders from 16 June until 25 July'],
    ['Schedules', 'INSURANCE_OFFSETS_DAYS', '-15,-7,-1,7,25', 'Days relative to Insurance due date (- before, + after)'],
    ['Schedules', 'MF_OFFSETS_DAYS', '-3', 'Days relative to Mutual Fund SIP due date'],
    ['Schedules', 'MF_BOUNCED_OFFSETS_DAYS', '1', 'Days after due date when MF SIP is marked bounced'],
    ['Rules', 'MAX_REMINDERS_ITR', '10', 'Maximum automated reminders per ITR obligation'],
    ['Rules', 'MAX_REMINDERS_INSURANCE', '5', 'Maximum automated reminders per Insurance obligation'],
    ['Rules', 'MAX_REMINDERS_MF', '3', 'Maximum automated reminders per Mutual Fund obligation'],
    ['Rules', 'ESCALATION_DAYS_OVERDUE', '7', 'Days past due date to flag for staff phone escalation'],
    ['Rules', 'SEND_CONFIRMATION_ON_FILED_PAID', 'TRUE', 'Send short thank-you when status changes to Filed or Paid'],
    ['Staff', 'FIRM_NAME', 'Iyra Associates', 'Firm display name used in client messages'],
    ['Staff', 'STAFF_NAME', 'Iyra Follow-up Desk', 'Staff contact name in messages'],
    ['Staff', 'STAFF_EMAIL', 'iyra.staff.demo@example.com', 'Staff email for daily summary and alerts (use test email for demo)'],
    ['Staff', 'STAFF_CONTACT', '+91-90000-00000', 'Staff contact phone shown in messages'],
    ['Safety', 'DRY_RUN_MODE', 'FALSE', 'TRUE logs planned messages without sending externally'],
    ['Safety', 'DEMO_SAFE_MODE', 'TRUE', 'TRUE restricts outbound emails/WhatsApp to approved test recipients only'],
    ['Safety', 'APPROVED_DEMO_EMAILS', 'iyra.demo.client1@example.com,iyra.demo.client2@example.com,iyra.staff.demo@example.com', 'Comma-separated allowlisted test emails when DEMO_SAFE_MODE=TRUE'],
    ['Safety', 'APPROVED_DEMO_PHONES', '9999900001,9999900002,9999900003,9999900004', 'Comma-separated allowlisted 10-digit test numbers when DEMO_SAFE_MODE=TRUE'],
    ['WhatsApp', 'WHATSAPP_MODE', 'WHATSAPP_TEST_MODE', 'Mode: LIVE, WHATSAPP_TEST_MODE, or WHATSAPP_CLICK_TO_CHAT_FALLBACK'],
    ['WhatsApp', 'WHATSAPP_API_VERSION', 'v21.0', 'Meta WhatsApp Cloud API version'],
    ['WhatsApp', 'WA_TEMPLATE_ITR', 'iyra_itr_reminder_v1', 'Approved Meta utility template name for ITR'],
    ['WhatsApp', 'WA_TEMPLATE_INSURANCE', 'iyra_insurance_reminder_v1', 'Approved Meta utility template name for Insurance'],
    ['WhatsApp', 'WA_TEMPLATE_MF', 'iyra_mf_sip_reminder_v1', 'Approved Meta utility template name for Mutual Fund'],
    ['WhatsApp', 'WA_TEMPLATE_CONFIRMATION', 'iyra_status_confirmation_v1', 'Approved Meta utility template name for Filed/Paid confirmation'],
    ['Gmail & Drive', 'GMAIL_TEST_LABEL', 'Iyra-Demo-Inbox', 'Dedicated Gmail label to scan during demo/MVP (set to inbox for production)'],
    ['Gmail & Drive', 'GMAIL_PROCESSED_LABEL', 'Iyra-Processed', 'Label applied after processing inbound attachment'],
    ['Gmail & Drive', 'GMAIL_STRICT_FORM16_FILTER', 'FALSE', 'TRUE requires Form 16/ITR keywords in filename or subject (auto-enforced for inbox)'],
    ['Gmail & Drive', 'AUTO_ANALYZE_FORM16', 'TRUE', 'Automatically run AI Form 16 check on newly received PDFs during daily workflow'],
    ['Gmail & Drive', 'SCAN_EMAIL_REPLIES', 'TRUE', 'Scan inbound text replies to Iyra reminder emails during daily workflow'],
    ['Gmail & Drive', 'DRIVE_ROOT_FOLDER', 'Iyra Associates', 'Root Google Drive folder for client documents'],
    ['AI', 'AI_PROVIDER', 'GEMINI', 'AI provider: GEMINI or CLAUDE'],
    ['AI', 'GEMINI_MODEL', 'gemini-2.5-flash', 'Gemini model ID for Form 16 and reply analysis'],
    ['AI', 'CLAUDE_MODEL', 'claude-sonnet-4-20250514', 'Claude model ID (used if AI_PROVIDER=CLAUDE)'],
    ['AI', 'AI_TEST_MODE', 'FALSE', 'TRUE uses deterministic local AI parser when testing offline or without API key'],
    ['AI', 'USE_AI_DAILY_DIGEST', 'FALSE', 'TRUE appends an AI plain-English highlight block to Staff Daily Summary'],
    ['Types', 'CUSTOM_OBLIGATION_TYPES', '', 'Optional comma-separated extra obligation types (define <TYPE>_OFFSETS_DAYS in Settings)'],
    ['Secrets Ref', 'SCRIPT_PROPERTY_KEYS', 'GEMINI_API_KEY, CLAUDE_API_KEY, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID', 'Store actual secrets in Project Settings > Script Properties, NEVER here'],
    ['Templates', 'EMAIL_SUBJECT_ITR', '[{{firm_name}}] Reminder: ITR Filing ({{reference}}) – Due {{due_date}}', 'Email subject for ITR reminders'],
    ['Templates', 'EMAIL_BODY_ITR', 'Dear {{client_name}},\n\nThis is a gentle reminder from {{firm_name}} regarding your {{obligation_type}} ({{reference}}) due on {{due_date}}.\n\nPlease share your required documents ({{required_documents}}) at your earliest convenience so we can prepare your return well ahead of the deadline.\n\nIf you have already shared the documents or filed through another CA, please reply to this email. Reply STOP to opt out of reminders.\n\nWarm regards,\n{{staff_name}}\n{{firm_name}} | {{staff_contact}}', 'Email body for ITR reminders'],
    ['Templates', 'EMAIL_SUBJECT_INSURANCE', '[{{firm_name}}] Reminder: Insurance Premium ({{reference}}) – Due {{due_date}}', 'Email subject for Insurance reminders'],
    ['Templates', 'EMAIL_BODY_INSURANCE', 'Dear {{client_name}},\n\nThis is a polite reminder from {{firm_name}} that your Insurance premium ({{reference}}) of Rs. {{amount}} is due on {{due_date}}.\n\nPlease ensure timely payment to keep your policy active and reply with confirmation once paid. Reply STOP to opt out.\n\nWarm regards,\n{{staff_name}}\n{{firm_name}} | {{staff_contact}}', 'Email body for Insurance reminders'],
    ['Templates', 'EMAIL_SUBJECT_MF', '[{{firm_name}}] Reminder: Mutual Fund SIP ({{reference}}) – Due {{due_date}}', 'Email subject for Mutual Fund reminders'],
    ['Templates', 'EMAIL_BODY_MF', 'Dear {{client_name}},\n\nThis is a gentle reminder from {{firm_name}} for your Mutual Fund SIP ({{reference}}) of Rs. {{amount}} scheduled on {{due_date}}.\n\nPlease maintain sufficient bank balance to avoid SIP bounce charges. Reply STOP to opt out.\n\nWarm regards,\n{{staff_name}}\n{{firm_name}} | {{staff_contact}}', 'Email body for Mutual Fund reminders'],
    ['Templates', 'EMAIL_SUBJECT_CONFIRMATION', '[{{firm_name}}] Confirmation: {{obligation_type}} ({{reference}}) Marked {{status}}', 'Confirmation email subject when status becomes Filed or Paid'],
    ['Templates', 'EMAIL_BODY_CONFIRMATION', 'Dear {{client_name}},\n\nThank you! Your {{obligation_type}} ({{reference}}) has been updated to "{{status}}" by {{firm_name}}.\n\nPlease reach out if you need any assistance.\n\nWarm regards,\n{{staff_name}}\n{{firm_name}} | {{staff_contact}}', 'Confirmation email body when status becomes Filed or Paid'],
    ['Templates', 'WA_BODY_ITR', 'Hello {{client_name}}, reminder from {{firm_name}}: your {{obligation_type}} ({{reference}}) is due on {{due_date}}. Please share {{required_documents}}. Reply STOP to opt out.', 'WhatsApp text preview / click-to-chat body for ITR'],
    ['Templates', 'WA_BODY_INSURANCE', 'Hello {{client_name}}, reminder from {{firm_name}}: your Insurance premium ({{reference}}) of Rs. {{amount}} is due on {{due_date}}. Please pay on time. Reply STOP to opt out.', 'WhatsApp text preview / click-to-chat body for Insurance'],
    ['Templates', 'WA_BODY_MF', 'Hello {{client_name}}, reminder from {{firm_name}}: your Mutual Fund SIP ({{reference}}) of Rs. {{amount}} is scheduled on {{due_date}}. Please keep sufficient bank balance. Reply STOP to opt out.', 'WhatsApp text preview / click-to-chat body for Mutual Fund'],
    ['Templates', 'WA_BODY_CONFIRMATION', 'Hello {{client_name}}, thank you! Your {{obligation_type}} ({{reference}}) has been marked {{status}} by {{firm_name}}.', 'WhatsApp confirmation message for Filed/Paid']
  ]
};

/**
 * Returns the active Spreadsheet instance.
 * @return {GoogleAppsScript.Spreadsheet.Spreadsheet}
 */
function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

/**
 * Loads all Settings key-value pairs into a plain dictionary.
 * Falls back to IYRA_CONFIG.DEFAULT_SETTINGS if the Settings tab does not exist yet.
 * @return {Object<string, string>}
 */
function getSettingsMap() {
  var map = {};
  for (var i = 0; i < IYRA_CONFIG.DEFAULT_SETTINGS.length; i++) {
    map[IYRA_CONFIG.DEFAULT_SETTINGS[i][1]] = String(IYRA_CONFIG.DEFAULT_SETTINGS[i][2]);
  }

  var ss = getSpreadsheet_();
  if (!ss) return map;
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.SETTINGS);
  if (!sheet) return map;

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;

  var values = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  for (var r = 0; r < values.length; r++) {
    var key = String(values[r][1] || '').trim();
    if (key) {
      map[key] = values[r][2] === null || values[r][2] === undefined ? '' : String(values[r][2]).trim();
    }
  }
  return map;
}

/**
 * Updates a single setting value in the Settings sheet.
 * @param {string} key
 * @param {string} value
 * @return {boolean}
 */
function setSettingValue(key, value) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.SETTINGS);
  if (!sheet) return false;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  var values = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  for (var r = 0; r < values.length; r++) {
    if (String(values[r][1] || '').trim() === key) {
      sheet.getRange(r + 2, 3).setValue(String(value));
      return true;
    }
  }
  return false;
}

/**
 * Reads a boolean setting safely.
 * @param {Object<string, string>} settings
 * @param {string} key
 * @param {boolean} defaultVal
 * @return {boolean}
 */
function getBoolSetting_(settings, key, defaultVal) {
  if (!settings || settings[key] === undefined || settings[key] === '') return !!defaultVal;
  return String(settings[key]).trim().toUpperCase() === 'TRUE' || String(settings[key]).trim().toUpperCase() === 'YES';
}

/**
 * Reads a Script Property without ever logging its secret value.
 * @param {string} propKey
 * @return {string}
 */
function getSecretProperty_(propKey) {
  try {
    var props = PropertiesService.getScriptProperties();
    return String(props.getProperty(propKey) || '').trim();
  } catch (e) {
    return '';
  }
}

/**
 * Formats a Date in Asia/Kolkata timezone.
 * @param {Date} dateObj
 * @param {string=} pattern
 * @return {string}
 */
function formatIstDate_(dateObj, pattern) {
  var d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  return Utilities.formatDate(d, IYRA_CONFIG.TIMEZONE, pattern || 'yyyy-MM-dd');
}

/**
 * Parses a YYYY-MM-DD string or Date object into a midnight Date in local script timezone.
 * @param {Date|string} val
 * @return {Date|null}
 */
function parseDateValue_(val) {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return new Date(val.getFullYear(), val.getMonth(), val.getDate());
  }
  var s = String(val).trim();
  if (!s) return null;
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
  }
  var parsed = new Date(s);
  if (isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/**
 * Returns today's date normalized to midnight (00:00:00) in Asia/Kolkata.
 * @param {Date=} referenceNow
 * @return {Date}
 */
function getTodayIst_(referenceNow) {
  var str = formatIstDate_(referenceNow || new Date(), 'yyyy-MM-dd');
  return parseDateValue_(str);
}

/**
 * Adds days to a Date without mutating input.
 * @param {Date} dateObj
 * @param {number} days
 * @return {Date}
 */
function addDays_(dateObj, days) {
  var d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * Difference in whole calendar days: (dateA - dateB).
 * @param {Date} dateA
 * @param {Date} dateB
 * @return {number}
 */
function diffDays_(dateA, dateB) {
  var utcA = Date.UTC(dateA.getFullYear(), dateA.getMonth(), dateA.getDate());
  var utcB = Date.UTC(dateB.getFullYear(), dateB.getMonth(), dateB.getDate());
  return Math.round((utcA - utcB) / 86400000);
}

/**
 * Renders {{placeholder}} tokens in a template string.
 * @param {string} template
 * @param {Object<string, *>} data
 * @return {string}
 */
function renderTemplate_(template, data) {
  var out = String(template || '');
  for (var key in data) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      var token = '{{' + key + '}}';
      out = out.split(token).join(data[key] === undefined || data[key] === null ? '' : String(data[key]));
    }
  }
  return out;
}

/**
 * Computes the next sequential prefixed ID (e.g., LOG-0001) by scanning column 1.
 * Avoids duplicate IDs even if rows are deleted.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {string} prefix e.g. 'LOG', 'VER', 'SUG', 'CL', 'OBL'
 * @param {number=} padWidth
 * @param {number=} maxDataRow
 * @return {string}
 */
function getNextPrefixedId_(sheet, prefix, padWidth, maxDataRow) {
  var width = padWidth || 4;
  if (!sheet) return prefix + '-' + ('0000' + 1).slice(-width);
  var lastRow = maxDataRow !== undefined ? maxDataRow : sheet.getLastRow();
  var maxNum = 0;
  if (lastRow >= 2) {
    var colVals = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    var regex = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d+)$', 'i');
    for (var i = 0; i < colVals.length; i++) {
      var m = String(colVals[i][0] || '').trim().match(regex);
      if (m) {
        var n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    }
  }
  var nextNum = maxNum + 1;
  var numStr = String(nextNum);
  while (numStr.length < width) numStr = '0' + numStr;
  return prefix + '-' + numStr;
}
