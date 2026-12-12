/**
 * DocumentService.gs
 * Gmail inbound Form 16 detection and Google Drive folder storage.
 */

/**
 * Extracts a clean email address from a Gmail "From" header (e.g. "Aarav <aarav@example.com>").
 * @param {string} fromHeader
 * @return {string}
 */
function extractEmailAddress_(fromHeader) {
  var s = String(fromHeader || '').trim();
  var angle = s.match(/<([^>]+)>/);
  if (angle && angle[1]) return angle[1].trim().toLowerCase();
  return s.toLowerCase();
}

/**
 * Checks whether an email/attachment relates to Form 16.
 * When strictFilter is true (e.g. scanning general inbox), requires Form 16/ITR/tax keywords.
 * @param {string} subject
 * @param {string} fileName
 * @param {string} contentType
 * @param {boolean=} strictFilter
 * @return {boolean}
 */
function isForm16PdfAttachment_(subject, fileName, contentType, strictFilter) {
  var nameLower = String(fileName || '').toLowerCase();
  var typeLower = String(contentType || '').toLowerCase();
  var subjLower = String(subject || '').toLowerCase();
  var isPdf = typeLower.indexOf('pdf') !== -1 || /\.pdf$/i.test(nameLower);
  if (!isPdf) return false;
  if (/form[\s_.-]*16|part[\s_.-]*[ab]\b|26as|ais|tis|itr\b/i.test(nameLower)) {
    return true;
  }
  if (/form[\s_.-]*16|\bitr\b|tax\s*return|tds\s*certificate/i.test(subjLower)) {
    return true;
  }
  return !strictFilter;
}

/**
 * Gets or creates a child folder inside a parent folder (or Drive root).
 * @param {GoogleAppsScript.Drive.Folder|null} parentFolder
 * @param {string} folderName
 * @return {GoogleAppsScript.Drive.Folder}
 */
function getOrCreateDriveFolder_(parentFolder, folderName) {
  var safeName = String(folderName || 'Unnamed').replace(/[\\/:*?"<>|]/g, '_').trim();
  var iter = parentFolder ? parentFolder.getFoldersByName(safeName) : DriveApp.getFoldersByName(safeName);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder ? parentFolder.createFolder(safeName) : DriveApp.createFolder(safeName);
}

/**
 * Saves a Form 16 attachment into:
 * Iyra Associates / Clients / <Client Name> / ITR / FY <targetFy> / Form16.pdf
 * @param {string} clientName
 * @param {string} targetFy
 * @param {GoogleAppsScript.Base.Blob} blob
 * @param {Object<string, string>} settings
 * @return {{fileId: string, fileName: string, fileUrl: string}}
 */
function saveForm16ToDrive_(clientName, targetFy, blob, settings, preferredName) {
  var rootName = settings.DRIVE_ROOT_FOLDER || 'Iyra Associates';
  var fyFolderName = 'FY ' + String(targetFy || '2026-27').replace(/^FY\s*/i, '');

  var rootFolder = getOrCreateDriveFolder_(null, rootName);
  var clientsFolder = getOrCreateDriveFolder_(rootFolder, 'Clients');
  var clientFolder = getOrCreateDriveFolder_(clientsFolder, clientName || 'Unknown Client');
  var itrFolder = getOrCreateDriveFolder_(clientFolder, 'ITR');
  var fyFolder = getOrCreateDriveFolder_(itrFolder, fyFolderName);

  var targetFileName = preferredName || 'Form16.pdf';
  var existing = fyFolder.getFilesByName(targetFileName);
  if (existing.hasNext()) {
    var base = targetFileName.replace(/\.pdf$/i, '');
    targetFileName = base + '_' + formatIstDate_(new Date(), 'yyyyMMdd_HHmmss') + '.pdf';
  }

  var copyBlob = blob.copyBlob();
  copyBlob.setName(targetFileName);
  var file = fyFolder.createFile(copyBlob);
  return {
    fileId: file.getId(),
    fileName: file.getName(),
    fileUrl: file.getUrl()
  };
}

/**
 * Loads the set of already-processed Gmail message IDs from Script Properties.
 * @return {Object<string, boolean>}
 */
function getProcessedGmailIdsMap_() {
  var raw = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.PROCESSED_GMAIL_IDS);
  if (!raw) return {};
  try {
    var arr = JSON.parse(raw);
    var map = {};
    if (Array.isArray(arr)) {
      for (var i = 0; i < arr.length; i++) map[arr[i]] = true;
    }
    return map;
  } catch (e) {
    return {};
  }
}

/**
 * Persists a processed Gmail message ID (retaining the latest 500 IDs).
 * @param {Object<string, boolean>} map
 * @param {string} messageId
 */
function markGmailMessageProcessed_(map, messageId) {
  map[messageId] = true;
  var keys = Object.keys(map);
  // Keep under 150 IDs so JSON payload stays well below Apps Script's 9 KB Script Property limit
  if (keys.length > 150) {
    keys = keys.slice(keys.length - 150);
  }
  try {
    PropertiesService.getScriptProperties().setProperty(
      IYRA_CONFIG.PROP_KEYS.PROCESSED_GMAIL_IDS,
      JSON.stringify(keys)
    );
  } catch (e) {
    // Non-fatal
  }
}

/**
 * Gets or creates a Gmail user label safely.
 * @param {string} labelName
 * @return {GoogleAppsScript.Gmail.GmailLabel|null}
 */
function ensureGmailLabel_(labelName) {
  if (!labelName) return null;
  try {
    var label = GmailApp.getUserLabelByName(labelName);
    if (!label) label = GmailApp.createLabel(labelName);
    return label;
  } catch (e) {
    return null;
  }
}

/**
 * Scans the configured Gmail test label for inbound Form 16 PDFs, saves them to Drive,
 * updates matched ITR obligations to "Received – to verify", and logs unmatched senders.
 * @return {{scannedMessages: number, matchedFiles: number, unmatchedSenders: number, skippedProcessed: number, errors: number}}
 */
function checkGmailInbox() {
  var settings = getSettingsMap();
  var testLabelName = settings.GMAIL_TEST_LABEL || 'Iyra-Demo-Inbox';
  var processedLabelName = settings.GMAIL_PROCESSED_LABEL || 'Iyra-Processed';
  var targetFy = settings.TARGET_FY || '2026-27';
  var isInboxMode = String(testLabelName).trim().toLowerCase() === 'inbox';
  var strictFilter = isInboxMode || getBoolSetting_(settings, 'GMAIL_STRICT_FORM16_FILTER', false);

  var processedIds = getProcessedGmailIdsMap_();
  var processedLabel = ensureGmailLabel_(processedLabelName);
  var scopeClause = isInboxMode ? 'in:inbox' : ('label:"' + testLabelName + '"');
  var query = scopeClause + ' -label:"' + processedLabelName + '" has:attachment';

  var result = {
    scannedMessages: 0,
    matchedFiles: 0,
    unmatchedSenders: 0,
    skippedProcessed: 0,
    errors: 0,
    savedItems: []
  };

  var threads = [];
  try {
    threads = GmailApp.search(query, 0, 30);
  } catch (err) {
    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'GMAIL_SCAN_ERROR',
      channel: 'Gmail',
      template: '-',
      result: 'FAILED',
      details: 'Failed searching Gmail query (' + query + '): ' + (err && err.message ? err.message : String(err))
    });
    result.errors++;
    return result;
  }

  for (var t = 0; t < threads.length; t++) {
    var thread = threads[t];
    var messages = thread.getMessages();
    var threadHadMatchOrUnmatch = false;

    for (var m = 0; m < messages.length; m++) {
      var msg = messages[m];
      var msgId = msg.getId();
      if (processedIds[msgId]) {
        result.skippedProcessed++;
        continue;
      }

      var attachments = msg.getAttachments({ includeInlineImages: false, includeAttachments: true });
      if (!attachments || attachments.length === 0) continue;

      var subject = msg.getSubject() || '(No Subject)';
      var senderEmail = extractEmailAddress_(msg.getFrom());

      var pdfAttachments = [];
      for (var a = 0; a < attachments.length; a++) {
        var att = attachments[a];
        if (isForm16PdfAttachment_(subject, att.getName(), att.getContentType(), strictFilter)) {
          pdfAttachments.push(att);
        }
      }
      if (!pdfAttachments.length) continue;

      // Prioritize attachments explicitly named Form 16 / Form16 ahead of generic PDFs
      pdfAttachments.sort(function (x, y) {
        var xMatch = /form[\s_]*16/i.test(x.getName()) ? 0 : 1;
        var yMatch = /form[\s_]*16/i.test(y.getName()) ? 0 : 1;
        return xMatch - yMatch;
      });

      result.scannedMessages++;
      var client = findClientByEmail(senderEmail);

      if (!client) {
        var names = pdfAttachments.map(function (p) { return p.getName(); }).join(', ');
        recordUnmatchedInbound('Gmail', senderEmail, subject + ' [' + names + ']', 'Sender email not found in Clients tab');
        markGmailMessageProcessed_(processedIds, msgId);
        result.unmatchedSenders++;
        threadHadMatchOrUnmatch = true;
        continue;
      }

      var obl = findPrimaryItrObligationForClient(client.clientId);
      if (!obl) {
        recordUnmatchedInbound('Gmail', senderEmail, subject, 'Matched client ' + client.clientId + ' has no ITR obligation');
        markGmailMessageProcessed_(processedIds, msgId);
        result.unmatchedSenders++;
        threadHadMatchOrUnmatch = true;
        continue;
      }

      try {
        var savedFiles = [];
        for (var pIdx = 0; pIdx < pdfAttachments.length; pIdx++) {
          var prefName = pIdx === 0
            ? 'Form16.pdf'
            : ('Form16_' + (pIdx + 1) + '_' + String(pdfAttachments[pIdx].getName() || 'part').replace(/[^a-zA-Z0-9._-]/g, '_'));
          if (!/\.pdf$/i.test(prefName)) prefName += '.pdf';
          savedFiles.push(saveForm16ToDrive_(client.name, targetFy, pdfAttachments[pIdx], settings, prefName));
        }
        var primarySaved = savedFiles[0];
        var savedSummary = savedFiles.map(function (f) { return f.fileName; }).join(', ');

        updateObligationFields(obl.obligationId, {
          documentLink: primarySaved.fileUrl,
          status: 'Received – to verify',
          nextReminderDate: '',
          lastContact: formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm'),
          staffAction: savedFiles.length > 1
            ? 'Verify received Form 16 (' + savedFiles.length + ' PDFs saved)'
            : 'Verify received Form 16'
        });

        logEvent({
          clientId: client.clientId,
          obligationId: obl.obligationId,
          eventType: 'INBOUND_DOCUMENT',
          channel: 'Gmail',
          template: '-',
          result: 'SUCCESS',
          details: 'Saved ' + savedSummary + ' from ' + senderEmail + ' to Drive (' + primarySaved.fileUrl + '). Status -> Received – to verify.'
        });

        markGmailMessageProcessed_(processedIds, msgId);
        result.matchedFiles += savedFiles.length;
        for (var sf = 0; sf < savedFiles.length; sf++) {
          result.savedItems.push({
            clientId: client.clientId,
            obligationId: obl.obligationId,
            fileId: savedFiles[sf].fileId,
            fileName: savedFiles[sf].fileName,
            fileUrl: savedFiles[sf].fileUrl
          });
        }
        threadHadMatchOrUnmatch = true;
      } catch (saveErr) {
        result.errors++;
        logEvent({
          clientId: client.clientId,
          obligationId: obl.obligationId,
          eventType: 'INBOUND_DOCUMENT_ERROR',
          channel: 'Drive',
          template: '-',
          result: 'FAILED',
          details: 'Error saving Form 16 for ' + client.clientId + ': ' + (saveErr && saveErr.message ? saveErr.message : String(saveErr))
        });
      }
    }

    if (threadHadMatchOrUnmatch && processedLabel) {
      try {
        thread.addLabel(processedLabel);
      } catch (lblErr) {
        // Non-fatal since PROCESSED_GMAIL_IDS also deduplicates
      }
    }
  }

  refreshDashboard();
  return result;
}

/**
 * Extracts only the fresh top portion of a client email reply (stripping quoted thread history).
 * @param {string} plainBody
 * @return {string}
 */
function extractFreshEmailReplyText_(plainBody) {
  var text = String(plainBody || '').replace(/\r\n/g, '\n');
  var splitMarkers = [
    /\nOn\s.+wrote:\s*\n/i,
    /\n-----\s*Original Message\s*-----/i,
    /\nFrom:\s.+\nSent:/i,
    /\n>\s/
  ];
  for (var i = 0; i < splitMarkers.length; i++) {
    var idx = text.search(splitMarkers[i]);
    if (idx > 0) {
      text = text.substring(0, idx);
    }
  }
  return text.trim().substring(0, 1500);
}

/**
 * Scans inbound text-only email replies (e.g., "STOP", "will send next week") and passes them
 * through analyzeClientReply() for immediate STOP opt-out or staff-approved suggestions.
 * In general inbox mode, restricts to replies mentioning the firm name or "Re:".
 * @return {{scannedReplies: number, processedReplies: number, autoOptOuts: number, errors: number}}
 */
function checkInboundEmailReplies() {
  var settings = getSettingsMap();
  var testLabelName = settings.GMAIL_TEST_LABEL || 'Iyra-Demo-Inbox';
  var processedLabelName = settings.GMAIL_PROCESSED_LABEL || 'Iyra-Processed';
  var firmName = settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME;
  var staffEmail = String(settings.STAFF_EMAIL || '').trim().toLowerCase();
  var isInboxMode = String(testLabelName).trim().toLowerCase() === 'inbox';

  var processedIds = getProcessedGmailIdsMap_();
  var processedLabel = ensureGmailLabel_(processedLabelName);
  var scopeClause = isInboxMode
    ? ('in:inbox "' + firmName + '"')
    : ('label:"' + testLabelName + '"');
  var query = scopeClause + ' -label:"' + processedLabelName + '" -has:attachment';

  var stats = { scannedReplies: 0, processedReplies: 0, autoOptOuts: 0, errors: 0 };
  var myEmail = '';
  try { myEmail = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase(); } catch (e) {}

  var threads = [];
  try {
    threads = GmailApp.search(query, 0, 25);
  } catch (err) {
    stats.errors++;
    return stats;
  }

  for (var t = 0; t < threads.length; t++) {
    var thread = threads[t];
    var messages = thread.getMessages();
    var threadHandled = false;

    for (var m = 0; m < messages.length; m++) {
      var msg = messages[m];
      var msgId = msg.getId();
      if (processedIds[msgId]) continue;

      var senderEmail = extractEmailAddress_(msg.getFrom());
      if (!senderEmail || senderEmail === myEmail || (staffEmail && senderEmail === staffEmail)) {
        continue;
      }

      var client = findClientByEmail(senderEmail);
      if (!client) continue;

      var obl = findPrimaryOpenObligationForClient(client.clientId);
      if (!obl) continue;

      var bodyText = extractFreshEmailReplyText_(msg.getPlainBody());
      if (!bodyText) continue;

      stats.scannedReplies++;
      try {
        var res = analyzeClientReply(bodyText, obl.obligationId, 'Email');
        if (res && res.success) {
          stats.processedReplies++;
          if (res.autoAppliedOptOut) stats.autoOptOuts++;
          markGmailMessageProcessed_(processedIds, msgId);
          threadHandled = true;
        } else {
          stats.errors++;
        }
      } catch (replyErr) {
        stats.errors++;
      }
    }

    if (threadHandled && processedLabel) {
      try { thread.addLabel(processedLabel); } catch (e2) {}
    }
  }

  return stats;
}
