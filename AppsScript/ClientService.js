/**
 * ClientService.gs
 * CRUD and lookup operations for the Clients tab.
 */

/**
 * Reads all clients from the Clients sheet into structured objects.
 * @return {Array<Object>}
 */
function getAllClients() {
  var ss = getSpreadsheet_();
  if (!ss) return [];
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS);
  if (!sheet) return [];

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var rows = sheet.getRange(2, 1, lastRow - 1, IYRA_CONFIG.CLIENT_HEADERS.length).getValues();
  var clients = [];
  for (var i = 0; i < rows.length; i++) {
    var clientId = String(rows[i][0] || '').trim();
    if (!clientId) continue;
    clients.push({
      rowIndex: i + 2,
      clientId: clientId,
      name: String(rows[i][1] || '').trim(),
      mobile: String(rows[i][2] || '').trim(),
      email: String(rows[i][3] || '').trim(),
      preferredChannel: String(rows[i][4] || 'Email').trim(),
      whatsappConsent: String(rows[i][5] || 'No').trim(),
      consentDate: rows[i][6] ? formatIstDate_(parseDateValue_(rows[i][6]) || rows[i][6], 'yyyy-MM-dd') : '',
      company: String(rows[i][7] || '').trim(),
      active: String(rows[i][8] || 'Yes').trim(),
      referredBy: String(rows[i][9] || '').trim(),
      notes: String(rows[i][10] || '').trim()
    });
  }
  return clients;
}

/**
 * Returns a map keyed by Client ID.
 * @return {Object<string, Object>}
 */
function getClientsMap() {
  var list = getAllClients();
  var map = {};
  for (var i = 0; i < list.length; i++) {
    map[list[i].clientId] = list[i];
  }
  return map;
}

/**
 * Finds a client by email address (case-insensitive).
 * @param {string} email
 * @return {Object|null}
 */
function findClientByEmail(email) {
  var norm = validateEmail(email);
  if (!norm.valid) return null;
  var clients = getAllClients();
  for (var i = 0; i < clients.length; i++) {
    var cEmail = validateEmail(clients[i].email);
    if (cEmail.valid && cEmail.normalized === norm.normalized) {
      return clients[i];
    }
  }
  return null;
}

/**
 * Finds a client by 10-digit normalized mobile number.
 * @param {string} mobile
 * @return {Object|null}
 */
function findClientByMobile(mobile) {
  var norm = validateMobile(mobile);
  if (!norm.valid) return null;
  var clients = getAllClients();
  for (var i = 0; i < clients.length; i++) {
    var cMob = validateMobile(clients[i].mobile);
    if (cMob.valid && cMob.normalized10 === norm.normalized10) {
      return clients[i];
    }
  }
  return null;
}

/**
 * Finds a client by Client ID.
 * @param {string} clientId
 * @return {Object|null}
 */
function getClientById(clientId) {
  var clients = getAllClients();
  for (var i = 0; i < clients.length; i++) {
    if (clients[i].clientId === clientId) return clients[i];
  }
  return null;
}

/**
 * Updates specific fields of a client row (e.g., WhatsApp Consent or Notes).
 * @param {string} clientId
 * @param {Object} updates
 * @return {boolean}
 */
function updateClientFields(clientId, updates) {
  var client = getClientById(clientId);
  if (!client) return false;
  var sheet = getSpreadsheet_().getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS);
  if (!sheet) return false;

  var colMap = {
    name: 2,
    mobile: 3,
    email: 4,
    preferredChannel: 5,
    whatsappConsent: 6,
    consentDate: 7,
    company: 8,
    active: 9,
    referredBy: 10,
    notes: 11
  };
  for (var field in updates) {
    if (Object.prototype.hasOwnProperty.call(updates, field) && colMap[field]) {
      sheet.getRange(client.rowIndex, colMap[field]).setValue(updates[field]);
    }
  }
  return true;
}

/**
 * Validates whether a client has usable contact information for email or WhatsApp.
 * @param {Object} client
 * @return {{hasEmail: boolean, hasMobile: boolean, emailInfo: Object, mobileInfo: Object, canContact: boolean}}
 */
function inspectClientContact_(client) {
  var emailInfo = validateEmail(client ? client.email : '');
  var mobileInfo = validateMobile(client ? client.mobile : '');
  var hasWaConsent = client && String(client.whatsappConsent).toLowerCase() === 'yes';
  var canContact = emailInfo.valid || (mobileInfo.valid && hasWaConsent) || mobileInfo.valid;
  return {
    hasEmail: emailInfo.valid,
    hasMobile: mobileInfo.valid,
    hasWaConsent: !!hasWaConsent,
    emailInfo: emailInfo,
    mobileInfo: mobileInfo,
    canContact: canContact
  };
}
