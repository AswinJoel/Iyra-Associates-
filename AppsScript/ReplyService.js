/**
 * ReplyService.gs
 * AI-assisted client reply understanding, immediate STOP opt-out enforcement, and staff approval workflow.
 */

/**
 * Checks whether an incoming client reply is an explicit STOP / opt-out request.
 * @param {string} text
 * @return {boolean}
 */
function isOptOutReply_(text) {
  var norm = String(text || '').trim().toUpperCase();
  if (!norm) return false;
  if (norm === 'STOP' || norm === 'STOP ALL' || norm === 'OPT OUT' || norm === 'OPTOUT' || norm === 'UNSUBSCRIBE') {
    return true;
  }
  return /\bSTOP\b/.test(norm) && norm.length <= 24;
}

/**
 * Deterministic reply classifier used ONLY when AI_TEST_MODE=TRUE for offline testing.
 * @param {string} replyText
 * @param {Date} today
 * @return {Object}
 */
function classifyReplyInTestMode_(replyText, today) {
  var lower = String(replyText || '').toLowerCase();

  if (isOptOutReply_(replyText)) {
    return {
      detected_intent: 'OPT_OUT',
      suggested_status: 'Opted out',
      suggested_next_reminder_date: '',
      suggested_staff_action: 'Opt-out applied immediately; stop all communication.',
      confidence: 0.99,
      explanation: 'Client explicitly replied STOP to opt out of reminders.'
    };
  }

  if (lower.indexOf('another ca') !== -1 || lower.indexOf('filed elsewhere') !== -1 || lower.indexOf('already filed') !== -1) {
    return {
      detected_intent: 'FILED_BY_OTHERS',
      suggested_status: 'Filed by others',
      suggested_next_reminder_date: '',
      suggested_staff_action: 'Confirm with client and mark Filed by others to stop reminders.',
      confidence: 0.92,
      explanation: 'Client states return was already filed through another CA.'
    };
  }

  if (lower.indexOf('no salary') !== -1 || lower.indexOf("don't have salary") !== -1 || lower.indexOf('below taxable') !== -1 || lower.indexOf('not required') !== -1) {
    return {
      detected_intent: 'NOT_REQUIRED',
      suggested_status: 'Not required',
      suggested_next_reminder_date: '',
      suggested_staff_action: 'Verify if any other income exists; if none, mark Not required.',
      confidence: 0.88,
      explanation: 'Client indicates no salary income / filing may not be required.'
    };
  }

  if (lower.indexOf('already paid') !== -1 || lower.indexOf('paid my insurance') !== -1 || lower.indexOf('payment done') !== -1) {
    return {
      detected_intent: 'CLAIMS_PAID',
      suggested_status: 'Paid',
      suggested_next_reminder_date: '',
      suggested_staff_action: 'Request payment receipt and verify before marking Paid.',
      confidence: 0.90,
      explanation: 'Client claims premium/payment is already paid; staff verification required before marking Paid.'
    };
  }

  if (lower.indexOf('sufficient balance') !== -1 || lower.indexOf('sip') !== -1 || lower.indexOf('will maintain') !== -1) {
    return {
      detected_intent: 'SIP_ACKNOWLEDGED',
      suggested_status: 'Reminded',
      suggested_next_reminder_date: formatIstDate_(addDays_(today, 4), 'yyyy-MM-dd'),
      suggested_staff_action: 'Client confirmed bank balance for SIP; verify debit after due date.',
      confidence: 0.89,
      explanation: 'Client acknowledged upcoming SIP reminder and committed to maintain balance.'
    };
  }

  if (lower.indexOf('next week') !== -1 || lower.indexOf('monday') !== -1 || lower.indexOf('few days') !== -1 || lower.indexOf('will send') !== -1) {
    return {
      detected_intent: 'PROMISED_LATER',
      suggested_status: 'Reminded',
      suggested_next_reminder_date: formatIstDate_(addDays_(today, 7), 'yyyy-MM-dd'),
      suggested_staff_action: 'Reschedule follow-up reminder in 7 days.',
      confidence: 0.91,
      explanation: 'Client promised to send the document next week; follow-up suggested in 7 days.'
    };
  }

  return {
    detected_intent: 'GENERAL_REPLY',
    suggested_status: 'Hold',
    suggested_next_reminder_date: formatIstDate_(addDays_(today, 3), 'yyyy-MM-dd'),
    suggested_staff_action: 'Review client reply manually and decide next step.',
    confidence: 0.65,
    explanation: 'Unclear reply intent; staff review recommended.'
  };
}

/**
 * Analyzes a client's reply using Claude AI (or AI_TEST_MODE) and logs a suggestion.
 * STOP triggers immediate Opted out enforcement; all other changes require staff approval.
 * @param {string} replyText
 * @param {string} obligationId
 * @param {string=} channel
 * @return {Object}
 */
function analyzeClientReply(replyText, obligationId, channel) {
  var text = String(replyText || '').trim();
  if (!text) throw new Error('Client reply text is required.');

  var obl = getObligationById(obligationId);
  if (!obl) throw new Error('Obligation not found: ' + obligationId);
  var client = getClientById(obl.clientId);
  if (!client) throw new Error('Client not found: ' + obl.clientId);

  var settings = getSettingsMap();
  var today = getTodayIst_();
  var todayStr = formatIstDate_(today, 'yyyy-MM-dd');
  var aiTestMode = getBoolSetting_(settings, 'AI_TEST_MODE', false);
  var aiCfg = resolveAiConfig_(settings);
  var replyChannel = channel || 'WhatsApp/Email';

  var analysis = null;
  var modelUsed = aiCfg.model;
  var aiChannelLabel = aiCfg.channelLabel;

  // Rule: STOP must ALWAYS trigger immediate Opted out workflow reliably
  if (isOptOutReply_(text)) {
    analysis = {
      detected_intent: 'OPT_OUT',
      suggested_status: 'Opted out',
      suggested_next_reminder_date: '',
      suggested_staff_action: 'Opt-out applied immediately; all automated messages stopped.',
      confidence: 1.0,
      explanation: 'Client replied STOP. Immediate Opted out rule triggered.'
    };
    modelUsed = 'Deterministic Opt-Out Guard';
  } else if (aiCfg.hasKey && !aiTestMode) {
    var sysPrompt = 'You analyze client follow-up replies for Iyra Associates (an Indian tax, insurance, and mutual fund advisory firm). ' +
      'Return ONLY valid JSON. Allowed statuses: ' + IYRA_CONFIG.STATUSES.join(', ') + '. Today IST is ' + todayStr + '.';
    var userPrompt = 'Client: ' + client.name + ' | Obligation: ' + obl.type + ' (' + obl.reference + ', Due: ' + obl.dueDate + ', Current Status: ' + obl.status + ')\n' +
      'Client Reply: "' + text + '"\n\n' +
      'Return ONLY a JSON object with keys:\n' +
      '{\n' +
      '  "detected_intent": string,\n' +
      '  "suggested_status": one of the allowed statuses,\n' +
      '  "suggested_next_reminder_date": "YYYY-MM-DD" or "",\n' +
      '  "suggested_staff_action": string,\n' +
      '  "confidence": number between 0 and 1,\n' +
      '  "explanation": string\n' +
      '}';

    var aiRes = callAiProvider_({
      systemPrompt: sysPrompt,
      userPrompt: userPrompt,
      model: modelUsed,
      maxTokens: 500,
      responseMimeType: 'application/json'
    });

    if (!aiRes.ok) {
      logEvent({
        clientId: client.clientId,
        obligationId: obl.obligationId,
        eventType: 'AI_REPLY_ANALYSIS',
        channel: aiChannelLabel,
        template: modelUsed,
        result: 'FAILED',
        details: aiRes.error
      });
      return { success: false, error: aiRes.error };
    }

    analysis = parseJsonFromAiText_(aiRes.text);
    if (!analysis) {
      return { success: false, error: aiChannelLabel + ' returned invalid JSON for reply analysis.' };
    }
  } else if (aiTestMode) {
    modelUsed = 'AI_TEST_MODE';
    aiChannelLabel = 'AI Test Mode';
    analysis = classifyReplyInTestMode_(text, today);
  } else {
    var errMsg = 'GEMINI_API_KEY (or CLAUDE_API_KEY) not set in Script Properties and AI_TEST_MODE is FALSE.';
    logEvent({
      clientId: client.clientId,
      obligationId: obl.obligationId,
      eventType: 'AI_REPLY_ANALYSIS',
      channel: aiChannelLabel,
      template: '-',
      result: 'FAILED',
      details: errMsg
    });
    return { success: false, error: errMsg };
  }

  // Normalize suggested status against controlled list
  var suggestedStatus = String(analysis.suggested_status || obl.status).trim();
  if (IYRA_CONFIG.STATUSES.indexOf(suggestedStatus) === -1) {
    suggestedStatus = obl.status;
  }

  var nextDateNorm = '';
  if (analysis.suggested_next_reminder_date) {
    var parsedNext = parseDateValue_(analysis.suggested_next_reminder_date);
    if (parsedNext) nextDateNorm = formatIstDate_(parsedNext, 'yyyy-MM-dd');
  }

  var isStop = isOptOutReply_(text) || analysis.detected_intent === 'OPT_OUT' || suggestedStatus === 'Opted out';
  var approvalStatus = isStop ? 'Auto-Applied (STOP)' : 'Pending Approval';

  var suggestionId = saveReplySuggestionRow_({
    clientId: client.clientId,
    obligationId: obl.obligationId,
    channel: replyChannel,
    replyText: text,
    intent: String(analysis.detected_intent || 'UNKNOWN'),
    suggestedStatus: suggestedStatus,
    suggestedNextReminder: nextDateNorm,
    suggestedAction: String(analysis.suggested_staff_action || ''),
    confidence: Number(analysis.confidence || 0),
    explanation: String(analysis.explanation || ''),
    approvalStatus: approvalStatus
  });

  if (isStop) {
    updateObligationStatus(obl.obligationId, 'Opted out', 'Client Reply (STOP)', 'Immediate opt-out enforcement');
  } else {
    // Do NOT mutate status or mark Filed/Paid automatically; flag for staff approval
    updateObligationFields(obl.obligationId, {
      staffAction: 'Reply Suggestion ' + suggestionId + ': ' + (analysis.suggested_staff_action || suggestedStatus)
    });
  }

  logEvent({
    clientId: client.clientId,
    obligationId: obl.obligationId,
    eventType: 'AI_REPLY_ANALYSIS',
    channel: aiChannelLabel,
    template: modelUsed,
    result: isStop ? 'OPTED_OUT' : 'SUCCESS',
    details: suggestionId + ' | Intent: ' + analysis.detected_intent +
      ' | Suggested Status: ' + suggestedStatus +
      (nextDateNorm ? ' | Next Reminder: ' + nextDateNorm : '') +
      ' | Approval: ' + approvalStatus
  });

  refreshDashboard();

  return {
    success: true,
    suggestionId: suggestionId,
    autoAppliedOptOut: isStop,
    requiresApproval: !isStop,
    clientId: client.clientId,
    clientName: client.name,
    obligationId: obl.obligationId,
    analysis: {
      detected_intent: String(analysis.detected_intent || 'UNKNOWN'),
      suggested_status: suggestedStatus,
      suggested_next_reminder_date: nextDateNorm,
      suggested_staff_action: String(analysis.suggested_staff_action || ''),
      confidence: Number(analysis.confidence || 0),
      explanation: String(analysis.explanation || '')
    }
  };
}

/**
 * Persists an AI reply analysis row to AI_Reply_Suggestions.
 * @param {Object} item
 * @return {string} Suggestion ID
 */
function saveReplySuggestionRow_(item) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.REPLIES);
  var lastRow = sheet.getLastRow();
  var sugId = getNextPrefixedId_(sheet, 'SUG', 4, lastRow);
  var nowStr = formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss');

  sheet.getRange(lastRow + 1, 1, 1, IYRA_CONFIG.REPLY_HEADERS.length).setValues([[
    sugId,
    nowStr,
    item.clientId,
    item.obligationId,
    item.channel,
    item.replyText,
    item.intent,
    item.suggestedStatus,
    item.suggestedNextReminder,
    item.suggestedAction,
    item.confidence,
    item.explanation,
    item.approvalStatus,
    item.approvalStatus === 'Auto-Applied (STOP)' ? 'System (STOP Rule)' : '',
    item.approvalStatus === 'Auto-Applied (STOP)' ? nowStr : ''
  ]]);
  return sugId;
}

/**
 * Staff approval or rejection of an AI reply suggestion.
 * @param {string} suggestionId
 * @param {boolean} approved
 * @param {string=} staffActor
 * @return {{success: boolean, message: string}}
 */
function applyReplySuggestion(suggestionId, approved, staffActor) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.REPLIES);
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: false, message: 'No reply suggestions found.' };
  }

  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, IYRA_CONFIG.REPLY_HEADERS.length).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === suggestionId) {
      var rowIdx = i + 2;
      var oblId = String(rows[i][3]);
      var suggestedStatus = String(rows[i][7]);
      var suggestedNext = rows[i][8] ? formatIstDate_(parseDateValue_(rows[i][8]) || rows[i][8], 'yyyy-MM-dd') : '';
      var actor = staffActor || 'Iyra Staff';
      var nowStr = formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss');

      if (!approved) {
        sheet.getRange(rowIdx, 13, 1, 3).setValues([['Rejected', actor, nowStr]]);
        logEvent({
          clientId: String(rows[i][2]),
          obligationId: oblId,
          eventType: 'REPLY_SUGGESTION_REJECTED',
          channel: 'System',
          template: '-',
          result: 'SUCCESS',
          details: suggestionId + ' rejected by ' + actor
        });
        return { success: true, message: 'Suggestion ' + suggestionId + ' rejected.' };
      }

      sheet.getRange(rowIdx, 13, 1, 3).setValues([['Approved', actor, nowStr]]);

      var obl = getObligationById(oblId);
      if (obl && suggestedStatus && suggestedStatus !== obl.status) {
        updateObligationStatus(oblId, suggestedStatus, actor, 'Approved AI reply suggestion ' + suggestionId);
      }
      if (suggestedNext && IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(suggestedStatus) === -1) {
        updateObligationFields(oblId, {
          nextReminderDate: suggestedNext,
          staffAction: 'Follow-up scheduled for ' + suggestedNext
        });
      } else if (IYRA_CONFIG.STOP_REMINDER_STATUSES.indexOf(suggestedStatus) === -1) {
        updateObligationFields(oblId, { staffAction: '' });
      }

      refreshDashboard();
      return {
        success: true,
        message: 'Approved ' + suggestionId + ': Status=' + suggestedStatus + (suggestedNext ? ', Next Reminder=' + suggestedNext : '')
      };
    }
  }
  return { success: false, message: 'Suggestion ID not found: ' + suggestionId };
}

/**
 * Returns obligation options for the staff Reply Analyzer sidebar.
 * @return {Array<Object>}
 */
function getObligationOptionsForSidebar() {
  var clientsMap = getClientsMap();
  return getAllObligations().map(function (o) {
    var cl = clientsMap[o.clientId] || {};
    return {
      obligationId: o.obligationId,
      clientId: o.clientId,
      label: o.obligationId + ' | ' + (cl.name || o.clientId) + ' | ' + o.type + ' (' + o.reference + ') [' + o.status + ']'
    };
  });
}

/**
 * Opens the staff Client Reply Understanding sidebar in Google Sheets.
 */
function openClientReplySidebar() {
  var html;
  try {
    html = HtmlService.createHtmlOutputFromFile('templates/reply_sidebar');
  } catch (e) {
    html = HtmlService.createHtmlOutputFromFile('reply_sidebar');
  }
  html.setTitle('Iyra – Client Reply Analyzer');
  SpreadsheetApp.getUi().showSidebar(html);
}
