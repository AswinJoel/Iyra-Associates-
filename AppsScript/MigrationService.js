/**
 * MigrationService.gs
 * One-off cleanup & migration from legacy Excel/Sheet ("Raw_Import_ITR" or "List 2023 to")
 * into Clients, Clients_Restricted (PAN/DOB), and Obligations.
 * Automatically strips passwords and PAN+DOB strings, moves misplaced referrer names,
 * deduplicates by PAN, and maps free-text statuses to controlled dropdown values.
 */

/**
 * Checks whether a cell value looks like a portal password or PAN+DOB secret string
 * that must NEVER be migrated or logged.
 * @param {*} rawVal
 * @return {boolean}
 */
function isSensitiveSecretLike_(rawVal) {
  var s = String(rawVal === null || rawVal === undefined ? '' : rawVal).trim();
  if (!s) return false;
  // PAN + DOB concatenation (e.g. abcde1234f01011990)
  if (/^[a-z]{5}\d{4}[a-z]\d{6,8}$/i.test(s)) return true;
  // Standalone lowercase/uppercase PAN stuck in status/notes columns
  if (/^[a-z]{5}\d{4}[a-z]$/i.test(s)) return true;
  // Contains '@' (password like abcd@1234, Kum@rB@la1212, BZGPR3017L@r) while NOT a valid email
  if (s.indexOf('@') !== -1 && !validateEmail(s).valid) return true;
  // Explicit password patterns
  if (/^(?=.*[a-zA-Z])(?=.*\d)(?=.*[!@#$%^&*]).{6,}$/.test(s) && !validateEmail(s).valid) return true;
  return false;
}

/**
 * Validates Indian PAN format (5 letters, 4 digits, 1 letter).
 * @param {*} rawPan
 * @return {string} Uppercase valid PAN or empty string
 */
function sanitizePan_(rawPan) {
  var s = String(rawPan || '').trim().toUpperCase();
  return /^[A-Z]{5}\d{4}[A-Z]$/.test(s) ? s : '';
}

/**
 * Maps legacy free-text Form 16 / Filing status strings to controlled IYRA_CONFIG.STATUSES.
 * @param {string} rawForm16
 * @param {string} rawStatus
 * @return {{status: string, subType: string, staffNote: string}}
 */
function mapLegacyItrStatus_(rawForm16, rawStatus) {
  var f16 = isSensitiveSecretLike_(rawForm16) ? '' : String(rawForm16 || '').trim();
  var st = isSensitiveSecretLike_(rawStatus) ? '' : String(rawStatus || '').trim();
  var combined = (f16 + ' ' + st).trim();
  var lower = combined.toLowerCase();

  var subType = 'ITR-1';
  if (/itr[\s\-]*4/i.test(combined)) subType = 'ITR-4';
  else if (/itr[\s\-]*3/i.test(combined)) subType = 'ITR-3';
  else if (/itr[\s\-]*2/i.test(combined)) subType = 'ITR-2';
  else if (/itr[\s\-]*1/i.test(combined)) subType = 'ITR-1';

  var status = 'Pending';
  var staffNote = '';

  if (/e[\s\-]*verify\s*pending/i.test(lower)) {
    status = 'E-verify pending';
  } else if (/filed\s*by\s*others|^others$/i.test(st.toLowerCase())) {
    status = 'Filed by others';
  } else if (/\bfiled\b/i.test(lower)) {
    status = 'Filed';
  } else if (/below\s*7l|low\s*income|not\s*required/i.test(lower)) {
    status = 'Not required';
    staffNote = 'Legacy: ' + combined;
  } else if (/\bhold\b/i.test(lower)) {
    status = 'Hold';
  } else if (/received/i.test(lower) && !/not\s*received/i.test(lower)) {
    status = 'Received';
  } else if (combined) {
    status = 'Pending';
    if (!/^(pending|follow|not\s*received)$/i.test(combined)) {
      staffNote = 'Legacy: ' + combined;
    } else if (/follow|no\s*respond/i.test(lower)) {
      staffNote = 'Legacy: ' + combined;
    }
  }

  return { status: status, subType: subType, staffNote: staffNote };
}

/**
 * Extracts numeric fee value if present; returns 0 for non-numeric text or huge total rows.
 * @param {*} val
 * @return {number}
 */
function parseLegacyFee_(val) {
  if (val === null || val === undefined || val === '') return 0;
  var s = String(val).replace(/[₹,\s*]/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return 0;
  var num = Number(s);
  // Ignore obvious spreadsheet sum totals (> 1 lakh fee on individual ITR)
  if (num > 100000) return 0;
  return num;
}

/**
 * Migrates and cleans rows from the legacy ITR spreadsheet tab (default "Raw_Import_ITR" or "List 2023 to").
 * @param {Object=} options { sourceSheetName?: string, dryRun?: boolean, replaceExisting?: boolean, targetFy?: string }
 * @return {Object} Migration summary
 */
function importLegacyItrSheet(options) {
  var opts = options || {};
  var ss = getSpreadsheet_();
  if (!ss) throw new Error('No active spreadsheet found.');

  var settings = getSettingsMap();
  var targetFy = opts.targetFy || settings.TARGET_FY || '2026-27';
  var isDryRun = opts.dryRun === true;
  var replaceExisting = opts.replaceExisting === true;

  var sourceSheet = null;
  var candidateNames = opts.sourceSheetName
    ? [opts.sourceSheetName]
    : ['Raw_Import_ITR', 'List 2023 to'];
  for (var n = 0; n < candidateNames.length; n++) {
    sourceSheet = ss.getSheetByName(candidateNames[n]);
    if (sourceSheet) break;
  }
  if (!sourceSheet) {
    throw new Error('Legacy source sheet not found. Paste your Excel sheet into a tab named "Raw_Import_ITR" or "List 2023 to".');
  }

  var lastRow = sourceSheet.getLastRow();
  var lastCol = Math.max(sourceSheet.getLastColumn(), 22);
  if (lastRow < 2) {
    return { success: true, rowsRead: 0, clientsImported: 0, obligationsCreated: 0, skippedRows: 0, strippedSensitiveCells: 0 };
  }

  var rawRows = sourceSheet.getRange(2, 1, lastRow - 1, Math.min(lastCol, 22)).getValues();
  var clientByKey = {};
  var orderedKeys = [];
  var skippedRows = 0;
  var strippedSensitiveCells = 0;
  var mergedDuplicates = 0;

  for (var r = 0; r < rawRows.length; r++) {
    var row = rawRows[r];
    var rawDob = row[2];
    var rawName = String(row[4] || '').trim();
    var rawClientStatus = String(row[5] || '').trim();
    var rawPanName = String(row[6] || '').trim();
    var rawMobile = String(row[7] || '').trim();
    var rawEmail = String(row[8] || '').trim();
    var rawCompany = String(row[9] || '').trim();
    var rawSecondCompany = String(row[10] || '').trim();
    var rawPan = sanitizePan_(row[11]);
    var rawPassword = String(row[12] || '').trim();
    var rawF16_24 = row[13];
    var rawSt_24 = row[14];
    var rawFee_24 = row[15];
    var rawF16_26 = row[16];
    var rawSt_26 = row[17];
    var rawFee_26 = row[18];
    var rawExtraNote = String(row[19] || '').trim();
    var rawFeesRecv = String(row[20] || '').trim();
    var rawColV = String(row[21] || '').trim();

    if (rawPassword) strippedSensitiveCells++;

    // Count & scrub sensitive cells from non-password columns
    var cellsToCheck = [rawEmail, rawSecondCompany, rawF16_24, rawSt_24, rawF16_26, rawSt_26, rawFee_26, rawExtraNote, rawFeesRecv, rawColV];
    for (var sc = 0; sc < cellsToCheck.length; sc++) {
      if (isSensitiveSecretLike_(cellsToCheck[sc])) strippedSensitiveCells++;
    }

    // Check if row has any real client identity (ignore blank numbered rows or total rows like Row 30 / 140-142)
    var mobCheck = validateMobile(rawMobile);
    var emailCheck = validateEmail(isSensitiveSecretLike_(rawEmail) ? '' : rawEmail);
    var cleanPanName = (/^\d+[\*\s]*$/.test(rawPanName) || /reference/i.test(rawPanName)) ? '' : rawPanName;
    var displayName = cleanPanName || rawName;

    if (!displayName && !rawPan && !mobCheck.valid && !emailCheck.valid) {
      skippedRows++;
      continue;
    }
    if (!displayName) {
      displayName = rawPan ? ('Client ' + rawPan) : (mobCheck.valid ? ('Client ' + mobCheck.normalized10) : 'Unnamed Client');
    }

    // Active status & misplaced referrer extraction
    var active = 'Yes';
    var referredBy = [];
    var extraNotes = [];

    if (/^in\s*active$/i.test(rawClientStatus)) {
      active = 'No';
    } else if (/^active$/i.test(rawClientStatus)) {
      active = 'Yes';
    } else if (rawClientStatus) {
      referredBy.push(rawClientStatus);
    }

    if (/reference/i.test(rawPanName)) {
      referredBy.push(rawPanName);
    }

    // Misplaced referrer/contact names inside Mobile Number column (e.g., "Swathy", "Dhans friend", "Uvasri")
    if (rawMobile && !mobCheck.valid) {
      if (/friend|ref|wife|husband|bro|sis/i.test(rawMobile) || /^[a-zA-Z\s.]{2,30}$/.test(rawMobile)) {
        referredBy.push(rawMobile);
      } else {
        extraNotes.push('Unparsed mobile: ' + rawMobile);
      }
    }

    // 2nd Company cleanup: ignore PAN/password-like tokens, keep real employers/relations
    var companies = [];
    if (rawCompany) companies.push(rawCompany.replace(/\s+/g, ' ').trim());
    if (rawSecondCompany && !isSensitiveSecretLike_(rawSecondCompany) && !sanitizePan_(rawSecondCompany)) {
      if (/wife|husband|ref/i.test(rawSecondCompany)) {
        referredBy.push(rawSecondCompany);
      } else {
        companies.push(rawSecondCompany.replace(/\s+/g, ' ').trim());
      }
    }

    // Legacy current-cycle vs prior-cycle status mapping
    // Prefer 26 columns when present, else fall back to 24 columns if still open/pending
    var has26Info = (!isSensitiveSecretLike_(rawF16_26) && String(rawF16_26 || '').trim() !== '') ||
      (!isSensitiveSecretLike_(rawSt_26) && String(rawSt_26 || '').trim() !== '');
    var mapped26 = has26Info ? mapLegacyItrStatus_(rawF16_26, rawSt_26) : null;
    var mapped24 = mapLegacyItrStatus_(rawF16_24, rawSt_24);

    var currentStatus = mapped26 ? mapped26.status : (
      (mapped24.status === 'Pending' || mapped24.status === 'Hold' || mapped24.status === 'E-verify pending' || mapped24.status === 'Not required')
        ? mapped24.status
        : 'Pending'
    );
    var subType = (mapped26 && mapped26.subType !== 'ITR-1') ? mapped26.subType : mapped24.subType;
    if (companies.join(' ').toLowerCase().indexOf('business') !== -1 && subType === 'ITR-1') {
      subType = 'ITR-3';
    }

    var fee26Num = isSensitiveSecretLike_(rawFee_26) ? 0 : parseLegacyFee_(rawFee_26);
    var fee24Num = parseLegacyFee_(rawFee_24);
    // Handle shifted fee inside Status 26 (e.g., Row 105: Received | 2500)
    if (!fee26Num && !isSensitiveSecretLike_(rawSt_26) && /^\d+$/.test(String(rawSt_26 || '').trim())) {
      fee26Num = parseLegacyFee_(rawSt_26);
    }
    var fees = fee26Num || fee24Num || 0;

    if (rawExtraNote && !isSensitiveSecretLike_(rawExtraNote)) {
      extraNotes.push(rawExtraNote);
    }
    if (rawFeesRecv && !isSensitiveSecretLike_(rawFeesRecv)) {
      extraNotes.push('Fees note: ' + rawFeesRecv);
    }
    if (mapped24.staffNote) extraNotes.push('2024: ' + mapped24.staffNote);
    if (mapped26 && mapped26.staffNote) extraNotes.push(mapped26.staffNote);

    var dedupKey = rawPan || (displayName.toLowerCase() + '|' + (mobCheck.valid ? mobCheck.normalized10 : ''));
    if (!clientByKey[dedupKey]) {
      clientByKey[dedupKey] = {
        name: displayName,
        mobile: mobCheck.valid ? mobCheck.normalized10 : '',
        email: emailCheck.valid ? emailCheck.normalized : '',
        preferredChannel: mobCheck.valid && !emailCheck.valid ? 'WhatsApp' : (mobCheck.valid && emailCheck.valid ? 'Both' : 'Email'),
        company: companies.join(' / '),
        active: active,
        referredBy: referredBy.join(', '),
        notes: extraNotes.join(' | '),
        pan: rawPan,
        dob: rawDob ? (parseDateValue_(rawDob) ? formatIstDate_(parseDateValue_(rawDob), 'yyyy-MM-dd') : String(rawDob).trim()) : '',
        status: currentStatus,
        subType: subType,
        fees: fees
      };
      orderedKeys.push(dedupKey);
    } else {
      mergedDuplicates++;
      var existing = clientByKey[dedupKey];
      if (cleanPanName && existing.name !== cleanPanName) {
        if (/ref/i.test(existing.name)) {
          existing.referredBy = existing.referredBy ? (existing.referredBy + ', ' + existing.name) : existing.name;
        }
        existing.name = cleanPanName;
      }
      if (!existing.mobile && mobCheck.valid) existing.mobile = mobCheck.normalized10;
      if (!existing.email && emailCheck.valid) existing.email = emailCheck.normalized;
      if (!existing.dob && rawDob) {
        existing.dob = parseDateValue_(rawDob) ? formatIstDate_(parseDateValue_(rawDob), 'yyyy-MM-dd') : String(rawDob).trim();
      }
      if (companies.length && existing.company.indexOf(companies[0]) === -1) {
        existing.company = existing.company ? (existing.company + ' / ' + companies.join(' / ')) : companies.join(' / ');
      }
      if (referredBy.length) {
        existing.referredBy = existing.referredBy ? (existing.referredBy + ', ' + referredBy.join(', ')) : referredBy.join(', ');
      }
      if (currentStatus !== 'Pending') existing.status = currentStatus;
      if (fees && !existing.fees) existing.fees = fees;
    }
  }

  var fyStartYear = parseInt(String(targetFy).substring(0, 4), 10) || getTodayIst_().getFullYear();
  var today = getTodayIst_();
  var clientsRows = [];
  var restrictedRows = [];
  var oblRows = [];
  var missingContactCount = 0;

  for (var k = 0; k < orderedKeys.length; k++) {
    var rec = clientByKey[orderedKeys[k]];
    var clientId = 'CL-' + ('000' + (k + 1)).slice(-3);
    var oblId = 'OBL-' + ('000' + (k + 1)).slice(-3);

    clientsRows.push([
      clientId,
      rec.name,
      rec.mobile,
      rec.email,
      rec.preferredChannel,
      'No', // WhatsApp Consent must be explicitly collected before API messages
      '',
      rec.company,
      rec.active,
      rec.referredBy,
      rec.notes
    ]);

    if (rec.pan || rec.dob) {
      restrictedRows.push([clientId, rec.name, rec.pan, rec.dob, rec.active === 'No' ? 'Inactive' : '']);
    }

    var mmdd = (rec.subType === 'ITR-3' || rec.subType === 'ITR-4')
      ? (settings.ITR_3_4_DEADLINE_MMDD || '08-31')
      : (settings.ITR_1_2_DEADLINE_MMDD || '07-31');
    var dueDateStr = fyStartYear + '-' + mmdd;
    var dueDateObj = parseDateValue_(dueDateStr);
    var isOpen = IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(rec.status) === -1;

    var nextRemStr = '';
    if (isOpen && rec.active === 'Yes') {
      var tempObl = {
        type: 'ITR',
        subType: rec.subType,
        reference: 'FY ' + targetFy + ' | ' + rec.subType,
        dueDateObj: dueDateObj,
        remindersSent: 0
      };
      var calc = calculateNextReminderDate(tempObl, addDays_(today, -1), settings, 0);
      if (calc.nextDate) nextRemStr = formatIstDate_(calc.nextDate, 'yyyy-MM-dd');
    }

    var hasAnyContact = !!(rec.mobile || rec.email);
    if (!hasAnyContact) missingContactCount++;
    var staffAction = (!hasAnyContact && isOpen) ? 'Cannot contact' : '';

    oblRows.push([
      oblId,
      clientId,
      'ITR',
      'FY ' + targetFy + ' | ' + rec.subType,
      dueDateStr,
      0,
      rec.status,
      nextRemStr,
      0,
      '',
      '',
      rec.fees,
      0,
      rec.subType,
      staffAction,
      ''
    ]);
  }

  if (!isDryRun) {
    if (!ss.getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS) || !ss.getSheetByName(IYRA_CONFIG.SHEETS.RESTRICTED_CLIENTS)) {
      setupIyraSystem();
    }
    var clientsSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.CLIENTS);
    var oblSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.OBLIGATIONS);
    var restSheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.RESTRICTED_CLIENTS);

    if (replaceExisting) {
      if (clientsSheet.getLastRow() > 1) clientsSheet.getRange(2, 1, clientsSheet.getLastRow() - 1, IYRA_CONFIG.CLIENT_HEADERS.length).clearContent();
      if (oblSheet.getLastRow() > 1) oblSheet.getRange(2, 1, oblSheet.getLastRow() - 1, IYRA_CONFIG.OBLIGATION_HEADERS.length).clearContent();
      if (restSheet.getLastRow() > 1) restSheet.getRange(2, 1, restSheet.getLastRow() - 1, IYRA_CONFIG.RESTRICTED_CLIENT_HEADERS.length).clearContent();
    }

    if (clientsRows.length > 0) {
      var cStart = replaceExisting ? 2 : Math.max(clientsSheet.getLastRow(), 1) + 1;
      clientsSheet.getRange(cStart, 1, clientsRows.length, IYRA_CONFIG.CLIENT_HEADERS.length).setValues(clientsRows);
    }
    if (restrictedRows.length > 0) {
      var rStart = replaceExisting ? 2 : Math.max(restSheet.getLastRow(), 1) + 1;
      restSheet.getRange(rStart, 1, restrictedRows.length, IYRA_CONFIG.RESTRICTED_CLIENT_HEADERS.length).setValues(restrictedRows);
    }
    if (oblRows.length > 0) {
      var oStart = replaceExisting ? 2 : Math.max(oblSheet.getLastRow(), 1) + 1;
      oblSheet.getRange(oStart, 1, oblRows.length, IYRA_CONFIG.OBLIGATION_HEADERS.length).setValues(oblRows);
    }

    applySheetValidations();
    refreshDashboard();

    logEvent({
      clientId: '-',
      obligationId: '-',
      eventType: 'LEGACY_MIGRATION',
      channel: 'System',
      template: '-',
      result: 'SUCCESS',
      details: 'Imported ' + clientsRows.length + ' clients (' + mergedDuplicates + ' duplicates merged), ' +
        oblRows.length + ' ITR obligations, ' + missingContactCount + ' missing contact, ' +
        strippedSensitiveCells + ' password/PAN+DOB cells scrubbed.'
    });
  }

  return {
    success: true,
    dryRun: isDryRun,
    rowsRead: rawRows.length,
    clientsImported: clientsRows.length,
    restrictedRowsCreated: restrictedRows.length,
    obligationsCreated: oblRows.length,
    mergedDuplicates: mergedDuplicates,
    skippedRows: skippedRows,
    strippedSensitiveCells: strippedSensitiveCells,
    missingContactCount: missingContactCount
  };
}

/**
 * Menu 11: Import & Clean Legacy ITR Sheet ("Raw_Import_ITR" or "List 2023 to").
 */
function menuImportLegacyItrSheet() {
  var ui = SpreadsheetApp.getUi();
  var preview = importLegacyItrSheet({ dryRun: true });
  var confirm = ui.alert(
    'Import & Clean Legacy ITR Sheet',
    'Preview from legacy sheet:\n' +
    '• Raw rows scanned: ' + preview.rowsRead + '\n' +
    '• Clean unique clients: ' + preview.clientsImported + ' (' + preview.mergedDuplicates + ' duplicate merged)\n' +
    '• ITR obligations to create: ' + preview.obligationsCreated + '\n' +
    '• Passwords / PAN+DOB cells scrubbed: ' + preview.strippedSensitiveCells + '\n' +
    '• Clients missing both phone & email: ' + preview.missingContactCount + '\n\n' +
    'Replace existing Clients, Clients_Restricted, and Obligations with this cleaned import?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  var res = importLegacyItrSheet({ dryRun: false, replaceExisting: true });
  ui.alert(
    'Legacy Import Complete',
    'Imported ' + res.clientsImported + ' clients and ' + res.obligationsCreated + ' ITR obligations.\n' +
    'PAN & DOB placed in Clients_Restricted.\n' +
    'Scrubbed ' + res.strippedSensitiveCells + ' password/PAN+DOB cells.',
    ui.ButtonSet.OK
  );
}
