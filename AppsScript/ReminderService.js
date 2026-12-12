/**
 * ReminderService.gs
 * Core reminder scheduling and dispatch engine (sendDueReminders) driven by Settings.
 */

/**
 * Resolves the configured ITR deadline date for an obligation based on ITR form sub-type.
 * ITR-1 / ITR-2 -> ITR_1_2_DEADLINE_MMDD (31 Jul)
 * ITR-3 / ITR-4 -> ITR_3_4_DEADLINE_MMDD (31 Aug)
 * @param {Object} obligation
 * @param {Date} referenceDate
 * @param {Object<string, string>} settings
 * @return {Date}
 */
function resolveItrDeadlineDate_(obligation, referenceDate, settings) {
  var sub = String(obligation.subType || obligation.reference || '').toUpperCase();
  var mmdd = (sub.indexOf('ITR-3') !== -1 || sub.indexOf('ITR-4') !== -1)
    ? (settings.ITR_3_4_DEADLINE_MMDD || '08-31')
    : (settings.ITR_1_2_DEADLINE_MMDD || '07-31');

  var year = referenceDate.getFullYear();
  if (obligation.dueDateObj && obligation.dueDateObj.getFullYear() >= year - 1) {
    year = obligation.dueDateObj.getFullYear();
  }
  return parseDateValue_(year + '-' + mmdd) || parseDateValue_(year + '-07-31');
}

/**
 * Generates ordered Date candidates for an ITR obligation from Settings.
 * @param {Object} obligation
 * @param {Date} today
 * @param {Object<string, string>} settings
 * @return {Array<Date>}
 */
function buildItrScheduleDates_(obligation, today, settings) {
  var deadline = resolveItrDeadlineDate_(obligation, today, settings);
  var year = deadline.getFullYear();
  var fixedTokens = String(settings.ITR_FIXED_DATES_MMDD || '06-01,06-16,07-25,07-28,07-30')
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(Boolean);

  var dateMap = {};
  for (var i = 0; i < fixedTokens.length; i++) {
    var d = parseDateValue_(year + '-' + fixedTokens[i]);
    if (d && diffDays_(deadline, d) >= 0) {
      dateMap[formatIstDate_(d, 'yyyy-MM-dd')] = d;
    }
  }

  // Fill interval reminders (e.g., every 10 days after 16 June up to deadline - 1 day)
  var intervalDays = Math.max(parseInt(settings.ITR_INTERVAL_DAYS || '10', 10) || 10, 1);
  var startInterval = parseDateValue_(year + '-06-16');
  var endWindow = parseDateValue_(year + '-07-25');
  if (String(obligation.subType || '').toUpperCase().indexOf('ITR-3') !== -1 ||
      String(obligation.subType || '').toUpperCase().indexOf('ITR-4') !== -1) {
    endWindow = addDays_(deadline, -1);
  }
  if (startInterval && endWindow) {
    var cursor = addDays_(startInterval, intervalDays);
    while (diffDays_(endWindow, cursor) > 0) {
      dateMap[formatIstDate_(cursor, 'yyyy-MM-dd')] = cursor;
      cursor = addDays_(cursor, intervalDays);
    }
  }

  var keys = Object.keys(dateMap).sort();
  return keys.map(function (k) { return dateMap[k]; });
}

/**
 * Calculates the next reminder Date for an obligation based on Settings schedules.
 * Returns null if no further reminders apply or max reminders reached.
 * @param {Object} obligation
 * @param {Date} today
 * @param {Object<string, string>} settings
 * @param {number=} nextRemindersSentCount
 * @return {{nextDate: Date|null, overdueEscalation: boolean, maxReached: boolean}}
 */
function calculateNextReminderDate(obligation, today, settings, nextRemindersSentCount) {
  var sentCount = nextRemindersSentCount !== undefined ? nextRemindersSentCount : (obligation.remindersSent || 0);
  var typeNorm = String(obligation.type || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  var maxKey = obligation.type === 'ITR'
    ? 'MAX_REMINDERS_ITR'
    : (obligation.type === 'Insurance'
      ? 'MAX_REMINDERS_INSURANCE'
      : (obligation.type === 'Mutual Fund' ? 'MAX_REMINDERS_MF' : ('MAX_REMINDERS_' + typeNorm)));
  var maxReminders = parseInt(settings[maxKey] || '10', 10) || 10;

  if (sentCount >= maxReminders) {
    return { nextDate: null, overdueEscalation: false, maxReached: true };
  }

  var escalationDays = Math.max(parseInt(settings.ESCALATION_DAYS_OVERDUE || '7', 10) || 7, 1);
  var candidates = [];

  if (obligation.type === 'ITR') {
    candidates = buildItrScheduleDates_(obligation, today, settings);
    for (var i = 0; i < candidates.length; i++) {
      if (diffDays_(candidates[i], today) > 0) {
        return { nextDate: candidates[i], overdueEscalation: false, maxReached: false };
      }
    }
    // Past all pre-deadline dates: if strictly overdue relative to dueDateObj, set escalation follow-up
    var refDeadline = obligation.dueDateObj || resolveItrDeadlineDate_(obligation, today, settings);
    if (diffDays_(today, refDeadline) > 0) {
      return { nextDate: addDays_(today, escalationDays), overdueEscalation: true, maxReached: false };
    }
    return { nextDate: null, overdueEscalation: false, maxReached: false };
  }

  if (obligation.type === 'Insurance') {
    if (!obligation.dueDateObj) return { nextDate: null, overdueEscalation: false, maxReached: false };
    var insOffsets = String(settings.INSURANCE_OFFSETS_DAYS || '-15,-7,-1,7,25')
      .split(',')
      .map(function (n) { return parseInt(n.trim(), 10); })
      .filter(function (n) { return !isNaN(n); })
      .sort(function (a, b) { return a - b; });
    for (var j = 0; j < insOffsets.length; j++) {
      var candIns = addDays_(obligation.dueDateObj, insOffsets[j]);
      if (diffDays_(candIns, today) > 0) {
        return {
          nextDate: candIns,
          overdueEscalation: diffDays_(today, obligation.dueDateObj) > 0,
          maxReached: false
        };
      }
    }
    return {
      nextDate: null,
      overdueEscalation: diffDays_(today, obligation.dueDateObj) > 0,
      maxReached: false
    };
  }

  if (obligation.type === 'Mutual Fund') {
    if (!obligation.dueDateObj) return { nextDate: null, overdueEscalation: false, maxReached: false };
    var isBounced = String(obligation.subType || '').toLowerCase().indexOf('bounced') !== -1 ||
      String(obligation.reference || '').toLowerCase().indexOf('bounced') !== -1;
    var offsetStr = isBounced
      ? (settings.MF_BOUNCED_OFFSETS_DAYS || '1')
      : (settings.MF_OFFSETS_DAYS || '-3');
    var mfOffsets = String(offsetStr)
      .split(',')
      .map(function (n) { return parseInt(n.trim(), 10); })
      .filter(function (n) { return !isNaN(n); })
      .sort(function (a, b) { return a - b; });
    for (var k = 0; k < mfOffsets.length; k++) {
      var candMf = addDays_(obligation.dueDateObj, mfOffsets[k]);
      if (diffDays_(candMf, today) > 0) {
        return { nextDate: candMf, overdueEscalation: false, maxReached: false };
      }
    }
    return {
      nextDate: null,
      overdueEscalation: diffDays_(today, obligation.dueDateObj) > 0,
      maxReached: false
    };
  }

  // Generic custom obligation types configured via <TYPE>_OFFSETS_DAYS in Settings (FR-2)
  if (obligation.dueDateObj) {
    var customKey = typeNorm + '_OFFSETS_DAYS';
    var customOffsetStr = settings[customKey] || '-7,-1';
    var customOffsets = String(customOffsetStr)
      .split(',')
      .map(function (n) { return parseInt(n.trim(), 10); })
      .filter(function (n) { return !isNaN(n); })
      .sort(function (a, b) { return a - b; });
    for (var m = 0; m < customOffsets.length; m++) {
      var candCustom = addDays_(obligation.dueDateObj, customOffsets[m]);
      if (diffDays_(candCustom, today) > 0) {
        return {
          nextDate: candCustom,
          overdueEscalation: diffDays_(today, obligation.dueDateObj) > 0,
          maxReached: false
        };
      }
    }
    return {
      nextDate: null,
      overdueEscalation: diffDays_(today, obligation.dueDateObj) > 0,
      maxReached: false
    };
  }

  return { nextDate: null, overdueEscalation: false, maxReached: false };
}

/**
 * Main automated reminder runner.
 * Processes all open obligations whose Next Reminder Date <= today (IST).
 * @param {Object=} options { dryRun?: boolean, referenceDate?: Date }
 * @return {Object} Summary statistics of the run
 */
function sendDueReminders(options) {
  var opts = options || {};
  var settings = getSettingsMap();
 var isDryRun = getBoolSetting_(settings, 'DRY_RUN_MODE', false) || opts.dryRun === true;
  var today = getTodayIst_(opts.referenceDate);
  var todayStr = formatIstDate_(today, 'yyyy-MM-dd');

  var clientsMap = getClientsMap();
  var obligations = getAllObligations();

  var summary = {
    date: todayStr,
    dryRun: isDryRun,
    evaluated: 0,
    dueCount: 0,
    emailsSent: 0,
    whatsappSent: 0,
    whatsappLinksGenerated: 0,
    dryRunLogged: 0,
    skippedStoppedStatus: 0,
    skippedInactiveClient: 0,
    skippedDuplicates: 0,
    cannotContact: 0,
    failedSends: 0,
    maxRemindersReached: 0
  };

  for (var i = 0; i < obligations.length; i++) {
    var obl = obligations[i];
    summary.evaluated++;

    // 1. Check stop-reminder statuses
    if (IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(obl.status) !== -1) {
      summary.skippedStoppedStatus++;
      continue;
    }

    // 2. Check client exists and is active
    var client = clientsMap[obl.clientId];
    if (!client || String(client.active).toLowerCase() !== 'yes') {
      summary.skippedInactiveClient++;
      continue;
    }

    // 3. Auto-initialize missing Next Reminder Date on manually added open rows, then check <= today
    var effectiveNextObj = obl.nextReminderDateObj;
    if (!effectiveNextObj) {
      var initCalc = calculateNextReminderDate(obl, addDays_(today, -1), settings, obl.remindersSent);
      if (initCalc.nextDate) {
        effectiveNextObj = initCalc.nextDate;
        if (!isDryRun) {
          updateObligationFields(obl.obligationId, {
            nextReminderDate: formatIstDate_(effectiveNextObj, 'yyyy-MM-dd')
          });
        }
      }
    }
    if (!effectiveNextObj || diffDays_(effectiveNextObj, today) > 0) {
      continue;
    }
    summary.dueCount++;

    // 4. Max reminders guard
    var maxTypeNorm = String(obl.type || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    var maxKey = obl.type === 'ITR'
      ? 'MAX_REMINDERS_ITR'
      : (obl.type === 'Insurance'
        ? 'MAX_REMINDERS_INSURANCE'
        : (obl.type === 'Mutual Fund' ? 'MAX_REMINDERS_MF' : ('MAX_REMINDERS_' + maxTypeNorm)));
    var maxRem = parseInt(settings[maxKey] || '10', 10) || 10;
    if (obl.remindersSent >= maxRem) {
      summary.maxRemindersReached++;
      if (!isDryRun) {
        updateObligationFields(obl.obligationId, {
          nextReminderDate: '',
          staffAction: 'Max reminders reached - Call client'
        });
      }
      logEvent({
        clientId: client.clientId,
        obligationId: obl.obligationId,
        eventType: 'MAX_REMINDERS_REACHED',
        channel: 'System',
        template: '-',
        result: 'FLAGGED',
        details: 'Reached max reminders (' + maxRem + '); flagged for manual staff follow-up.'
      });
      continue;
    }

    // 5. Inspect contact details & preferred channel
    var contact = inspectClientContact_(client);
    var pref = String(client.preferredChannel || 'Email');
    var wantsEmail = (pref === 'Email' || pref === 'Both');
    var wantsWa = (pref === 'WhatsApp' || pref === 'Both');

    // If neither valid email nor valid mobile exists -> Cannot contact
    if (!contact.hasEmail && !contact.hasMobile) {
      summary.cannotContact++;
      if (!isDryRun) {
        updateObligationFields(obl.obligationId, {
          staffAction: 'Cannot contact'
        });
      }
      logEvent({
        clientId: client.clientId,
        obligationId: obl.obligationId,
        eventType: 'CANNOT_CONTACT',
        channel: 'System',
        template: '-',
        result: 'FAILED',
        details: 'Client ' + client.name + ' has no valid email or mobile. Marked Cannot contact.'
      });
      continue;
    }

    var anyDispatched = false;
    var anyDuplicate = false;
    var anyFailure = false;

    // 6. Send Email if requested or if WhatsApp is preferred but unavailable while email is valid
    var fallbackToEmail = wantsWa && !wantsEmail && (!contact.hasMobile || !contact.hasWaConsent) && contact.hasEmail;
    if (wantsEmail || fallbackToEmail) {
      var emailRes = sendEmailReminder(client, obl, settings, isDryRun);
      if (emailRes.sent) {
        summary.emailsSent++;
        anyDispatched = true;
      } else if (emailRes.dryRun && !emailRes.error) {
        summary.dryRunLogged++;
        anyDispatched = true;
      } else if (emailRes.skippedDuplicate) {
        summary.skippedDuplicates++;
        anyDuplicate = true;
      } else if (emailRes.error) {
        summary.failedSends++;
        anyFailure = true;
      }
    }

    // 7. Send WhatsApp if requested
    if (wantsWa) {
      var waRes = sendWhatsAppReminder(client, obl, settings, isDryRun);
      if (waRes.sent) {
        summary.whatsappSent++;
        anyDispatched = true;
      } else if (waRes.linkGenerated) {
        summary.whatsappLinksGenerated++;
        anyDispatched = true;
      } else if (waRes.dryRun && !waRes.error) {
        summary.dryRunLogged++;
        anyDispatched = true;
      } else if (waRes.skippedDuplicate) {
        summary.skippedDuplicates++;
        anyDuplicate = true;
      } else if (waRes.error) {
        summary.failedSends++;
        anyFailure = true;
      }
    }

    // If all attempted channels failed validation/sending and nothing succeeded, flag for staff
    if (!anyDispatched && !anyDuplicate && anyFailure && !isDryRun) {
      if (!contact.hasEmail && !contact.hasMobile) {
        updateObligationFields(obl.obligationId, { staffAction: 'Cannot contact' });
      } else if (wantsEmail && !wantsWa && !contact.hasEmail) {
        updateObligationFields(obl.obligationId, { staffAction: 'Cannot contact - Missing Email' });
      } else {
        updateObligationFields(obl.obligationId, { staffAction: 'Contact/Send Failed - Review Log' });
      }
    }

    // 8. Update obligation tracking fields (Last Contact, Reminders Sent, Status, Next Reminder Date)
    if (anyDispatched && !isDryRun) {
      var newCount = (obl.remindersSent || 0) + 1;
      var nextCalc = calculateNextReminderDate(obl, today, settings, newCount);
      var newStatus = obl.status === 'Pending' ? 'Reminded' : obl.status;
      var newNextStr = nextCalc.nextDate ? formatIstDate_(nextCalc.nextDate, 'yyyy-MM-dd') : '';
      var isOverdueNow = obl.dueDateObj && diffDays_(today, obl.dueDateObj) > 0;
      var actionNote = obl.staffAction;
      if (nextCalc.overdueEscalation || isOverdueNow) {
        actionNote = 'Overdue - Call client';
      } else if (nextCalc.maxReached) {
        actionNote = 'Max reminders reached - Call client';
      }

      updateObligationFields(obl.obligationId, {
        status: newStatus,
        remindersSent: newCount,
        lastContact: formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm'),
        nextReminderDate: newNextStr,
        staffAction: actionNote
      });
    }
  }

  refreshDashboard();
  return summary;
}

/**
 * Convenience wrapper for menu "Run Dry Run".
 * @return {Object}
 */
function runDryRun() {
  var res = sendDueReminders({ dryRun: true });
  logEvent({
    clientId: '-',
    obligationId: '-',
    eventType: 'DRY_RUN_COMPLETE',
    channel: 'System',
    template: '-',
    result: 'DRY_RUN',
    details: 'Dry run evaluated ' + res.dueCount + ' due obligation(s); logged ' + res.dryRunLogged + ' simulated sends.'
  });
  Logger.log(JSON.stringify(res, null, 2));
  return res;
}
