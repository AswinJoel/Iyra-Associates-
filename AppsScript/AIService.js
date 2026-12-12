/**
 * AIService.gs
 * Claude API integration for Form 16 PDF verification and extraction, plus shared Claude call helper.
 */

/**
 * Extracts a Google Drive File ID from a Drive URL or returns the raw ID if already an ID.
 * @param {string} urlOrId
 * @return {string}
 */
function extractDriveFileId_(urlOrId) {
  var s = String(urlOrId || '').trim();
  if (!s) return '';
  var m1 = s.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (m1 && m1[1]) return m1[1];
  var m2 = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2 && m2[1]) return m2[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(s)) return s;
  return '';
}

/**
 * Invokes Google Gemini generateContent REST API securely using GEMINI_API_KEY from Script Properties.
 * Supports optional PDF base64 inline_data and JSON responseMimeType.
 * @param {{
 *   systemPrompt: string,
 *   userPrompt: string,
 *   pdfBase64?: string,
 *   model?: string,
 *   maxTokens?: number,
 *   responseMimeType?: string
 * }} params
 * @return {{ok: boolean, text: string, model: string, provider: string, error: string}}
 */
function callGeminiApi_(params) {
  var settings = getSettingsMap();
  var apiKey = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.GEMINI_API_KEY);
  var model = params.model || settings.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!apiKey) {
    return {
      ok: false,
      text: '',
      model: model,
      provider: 'Gemini AI',
      error: 'GEMINI_API_KEY is not configured in Script Properties.'
    };
  }

  var parts = [];
  if (params.pdfBase64) {
    parts.push({
      inline_data: {
        mime_type: 'application/pdf',
        data: params.pdfBase64
      }
    });
  }
  parts.push({ text: params.userPrompt });

  var payload = {
    system_instruction: {
      parts: [{ text: params.systemPrompt }]
    },
    contents: [
      {
        role: 'user',
        parts: parts
      }
    ],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: params.maxTokens || 1024,
      responseMimeType: params.responseMimeType || 'application/json'
    }
  };

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';

  try {
    var response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-goog-api-key': apiKey
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    var code = response.getResponseCode();
    var raw = response.getContentText();
    if (code >= 200 && code < 300) {
      var parsed = JSON.parse(raw);
      var outText = '';
      var cand = parsed.candidates && parsed.candidates[0];
      if (cand && cand.content && cand.content.parts) {
        for (var i = 0; i < cand.content.parts.length; i++) {
          if (cand.content.parts[i].text) {
            outText += cand.content.parts[i].text;
          }
        }
      }
      if (!outText) {
        return {
          ok: false,
          text: '',
          model: model,
          provider: 'Gemini AI',
          error: 'Gemini API returned empty content: ' + raw.substring(0, 250)
        };
      }
      return { ok: true, text: outText, model: model, provider: 'Gemini AI', error: '' };
    }

    return {
      ok: false,
      text: '',
      model: model,
      provider: 'Gemini AI',
      error: 'Gemini API HTTP ' + code + ': ' + raw.substring(0, 300)
    };
  } catch (err) {
    return {
      ok: false,
      text: '',
      model: model,
      provider: 'Gemini AI',
      error: 'Gemini API request error: ' + (err && err.message ? err.message : String(err))
    };
  }
}

/**
 * Resolves active AI provider ("GEMINI" or "CLAUDE") and checks whether its API key is configured.
 * If configured provider's key is missing but the other provider's key exists, falls back cleanly.
 * @param {Object<string, string>=} settingsOpt
 * @return {{provider: string, channelLabel: string, model: string, hasKey: boolean}}
 */
function resolveAiConfig_(settingsOpt) {
  var settings = settingsOpt || getSettingsMap();
  var pref = String(settings.AI_PROVIDER || 'GEMINI').trim().toUpperCase();
  var geminiKey = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.GEMINI_API_KEY);
  var claudeKey = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.CLAUDE_API_KEY);

  var useProvider = pref === 'CLAUDE' ? 'CLAUDE' : 'GEMINI';
  if (useProvider === 'GEMINI' && !geminiKey && claudeKey) {
    useProvider = 'CLAUDE';
  } else if (useProvider === 'CLAUDE' && !claudeKey && geminiKey) {
    useProvider = 'GEMINI';
  }

  if (useProvider === 'CLAUDE') {
    return {
      provider: 'CLAUDE',
      channelLabel: 'Claude AI',
      model: settings.CLAUDE_MODEL || 'claude-sonnet-4-20250514',
      hasKey: !!claudeKey
    };
  }
  return {
    provider: 'GEMINI',
    channelLabel: 'Gemini AI',
    model: settings.GEMINI_MODEL || 'gemini-2.5-flash',
    hasKey: !!geminiKey
  };
}

/**
 * Unified AI invocation wrapper routing to Gemini or Claude based on Settings.
 * @param {Object} params
 * @return {{ok: boolean, text: string, model: string, provider: string, error: string}}
 */
function callAiProvider_(params) {
  var cfg = resolveAiConfig_();
  if (cfg.provider === 'CLAUDE') {
    var res = callClaudeApi_({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      pdfBase64: params.pdfBase64,
      model: params.model || cfg.model,
      maxTokens: params.maxTokens
    });
    res.provider = 'Claude AI';
    return res;
  }
  return callGeminiApi_({
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    pdfBase64: params.pdfBase64,
    model: params.model || cfg.model,
    maxTokens: params.maxTokens,
    responseMimeType: params.responseMimeType || 'application/json'
  });
}

/**
 * Invokes Claude Messages API securely using CLAUDE_API_KEY from Script Properties.
 * Supports optional PDF base64 attachment block.
 * @param {{
 *   systemPrompt: string,
 *   userPrompt: string,
 *   pdfBase64?: string,
 *   model?: string,
 *   maxTokens?: number
 * }} params
 * @return {{ok: boolean, text: string, model: string, error: string}}
 */
function callClaudeApi_(params) {
  var settings = getSettingsMap();
  var apiKey = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.CLAUDE_API_KEY);
  var model = params.model || settings.CLAUDE_MODEL || 'claude-sonnet-4-20250514';

  if (!apiKey) {
    return {
      ok: false,
      text: '',
      model: model,
      error: 'CLAUDE_API_KEY is not configured in Script Properties.'
    };
  }

  var contentBlocks = [];
  if (params.pdfBase64) {
    contentBlocks.push({
      type: 'document',
      source: {
        type: 'base64',
        media_type: 'application/pdf',
        data: params.pdfBase64
      }
    });
  }
  contentBlocks.push({
    type: 'text',
    text: params.userPrompt
  });

  var payload = {
    model: model,
    max_tokens: params.maxTokens || 1024,
    temperature: 0,
    system: params.systemPrompt,
    messages: [
      {
        role: 'user',
        content: contentBlocks
      }
    ]
  };

  try {
    var response = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    var code = response.getResponseCode();
    var raw = response.getContentText();
    if (code >= 200 && code < 300) {
      var parsed = JSON.parse(raw);
      var outText = '';
      if (parsed.content && parsed.content.length) {
        for (var i = 0; i < parsed.content.length; i++) {
          if (parsed.content[i].type === 'text') {
            outText += parsed.content[i].text;
          }
        }
      }
      return { ok: true, text: outText, model: model, error: '' };
    }
    return {
      ok: false,
      text: '',
      model: model,
      error: 'Claude API HTTP ' + code + ': ' + raw.substring(0, 300)
    };
  } catch (err) {
    return {
      ok: false,
      text: '',
      model: model,
      error: 'Claude API request error: ' + (err && err.message ? err.message : String(err))
    };
  }
}

/**
 * Extracts and parses a JSON object from an LLM text response (stripping markdown fences if any).
 * @param {string} rawText
 * @return {Object|null}
 */
function parseJsonFromAiText_(rawText) {
  var s = String(rawText || '').trim();
  if (!s) return null;
  s = s.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(s);
  } catch (e) {
    var match = s.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/**
 * Deterministic Form 16 parser used ONLY when AI_TEST_MODE=TRUE for offline unit/demo tests.
 * Extracts structured fields from synthetic PDF text or test payload.
 * @param {string} rawText
 * @return {Object}
 */
function parseForm16InTestMode_(rawText) {
  // Normalize ReportLab / PDF string literals such as "(Employee Name: Aarav Menon) Tj"
  var text = String(rawText || '').replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  var isForm16 = /form\s*(?:no\.?\s*)?16/i.test(text);
  var fyMatch = text.match(/Financial\s*Year\s*[:\-]?\s*(20\d{2}-\d{2})/i) || text.match(/FY\s*[:\-]?\s*(20\d{2}-\d{2})/i);
  var ayMatch = text.match(/Assessment\s*Year\s*[:\-]?\s*(20\d{2}-\d{2})/i) || text.match(/AY\s*[:\-]?\s*(20\d{2}-\d{2})/i);
  var empMatch = text.match(/Employee\s*Name\s*[:\-]\s*([^\r\n)]+)/i);
  var erMatch = text.match(/Employer\s*Name\s*[:\-]\s*([^\r\n)]+)/i);
  var tanMatch = text.match(/TAN\s*(?:of\s*Deductor)?\s*[:\-]\s*([A-Z0-9]{10})/i);
  var salMatch = text.match(/Gross\s*Salary\s*[:\-]?\s*(?:Rs\.?|INR)?\s*([\d,]+(?:\.\d+)?)/i);
  var tdsMatch = text.match(/Total\s*TDS\s*(?:Deducted)?\s*[:\-]?\s*(?:Rs\.?|INR)?\s*([\d,]+(?:\.\d+)?)/i);
  var hasPartA = /part\s*a/i.test(text) && !/part\s*a\s*[:\-]?\s*missing/i.test(text);
  var hasPartB = /part\s*b/i.test(text) && !/part\s*b\s*[:\-]?\s*missing/i.test(text);

  return {
    document_type: isForm16 ? 'Form 16' : 'Unknown Document',
    financial_year: fyMatch ? fyMatch[1] : '',
    assessment_year: ayMatch ? ayMatch[1] : '',
    employee_name: empMatch ? empMatch[1].trim() : '',
    employer_name: erMatch ? erMatch[1].trim() : '',
    tan: tanMatch ? tanMatch[1].trim() : '',
    gross_salary: salMatch ? Number(salMatch[1].replace(/,/g, '')) : 0,
    total_tds: tdsMatch ? Number(tdsMatch[1].replace(/,/g, '')) : 0,
    part_a_available: hasPartA,
    part_b_available: hasPartB
  };
}

/**
 * Validates extracted Form 16 JSON against expected FY, Part A/B completeness, and client name.
 * @param {Object} data
 * @param {Object} client
 * @param {Object<string, string>} settings
 * @return {Object} Validated and enriched result with verification_status and issues[]
 */
function validateExtractedForm16_(data, client, settings) {
  var targetFy = String(settings.TARGET_FY || '2026-27').trim();
  var issues = [];

  var docType = String(data.document_type || 'Unknown').trim();
  if (docType.toLowerCase().indexOf('form 16') === -1 && docType.toLowerCase().indexOf('form16') === -1) {
    issues.push('Document is not Form 16 (detected: ' + docType + ')');
  }

  var fy = String(data.financial_year || '').trim();
  if (!fy) {
    issues.push('Missing Financial Year');
  } else if (fy !== targetFy) {
    issues.push('Incorrect Financial Year: expected ' + targetFy + ', found ' + fy);
  }

  var partA = data.part_a_available === true || String(data.part_a_available).toLowerCase() === 'true';
  var partB = data.part_b_available === true || String(data.part_b_available).toLowerCase() === 'true';
  if (!partA) issues.push('Missing Part A');
  if (!partB) issues.push('Missing Part B');

  var empName = String(data.employee_name || '').trim();
  if (!empName) {
    issues.push('Missing Employee Name');
  } else if (client && client.name) {
    var clientTokens = String(client.name).toLowerCase().split(/\s+/).filter(Boolean);
    var docLower = empName.toLowerCase();
    var matchedTokens = clientTokens.filter(function (t) { return docLower.indexOf(t) !== -1; });
    if (matchedTokens.length === 0) {
      issues.push('Possible name mismatch: document shows "' + empName + '" vs client "' + client.name + '"');
    }
  }

  if (!String(data.employer_name || '').trim()) {
    issues.push('Missing Employer Name');
  }
  if (!String(data.tan || '').trim()) {
    issues.push('Missing Employer TAN');
  }

  var status = issues.length === 0 ? 'PASS' : 'FLAGGED';
  return {
    document_type: docType,
    financial_year: fy,
    assessment_year: String(data.assessment_year || '').trim(),
    employee_name: empName,
    employer_name: String(data.employer_name || '').trim(),
    tan: String(data.tan || '').trim(),
    gross_salary: Number(data.gross_salary || 0) || 0,
    total_tds: Number(data.total_tds || 0) || 0,
    part_a_available: partA,
    part_b_available: partB,
    verification_status: status,
    issues: issues
  };
}

/**
 * Analyzes a Form 16 PDF for a given obligation using Claude AI (or AI_TEST_MODE when enabled).
 * Saves structured extraction into Form16_Verifications and flags issues without auto-marking Received.
 * @param {string} obligationId
 * @param {Object=} options { pdfBase64?: string, fileName?: string, textContentForTest?: string }
 * @return {Object}
 */
function analyzeForm16(obligationId, options) {
  var opts = options || {};
  var settings = getSettingsMap();
  var obl = getObligationById(obligationId);
  if (!obl) {
    throw new Error('Obligation not found: ' + obligationId);
  }
  var client = getClientById(obl.clientId);
  if (!client) {
    throw new Error('Client not found: ' + obl.clientId);
  }

  var pdfBase64 = opts.pdfBase64 || '';
  var fileName = opts.fileName || 'Form16.pdf';
  var extractedTextFallback = opts.textContentForTest || '';

  if (!pdfBase64 && !extractedTextFallback && obl.documentLink) {
    var fileId = extractDriveFileId_(obl.documentLink);
    if (fileId) {
      try {
        var driveFile = DriveApp.getFileById(fileId);
        fileName = driveFile.getName();
        var blob = driveFile.getBlob();
        pdfBase64 = Utilities.base64Encode(blob.getBytes());
        if (!extractedTextFallback) {
          try { extractedTextFallback = blob.getDataAsString(); } catch (e) {}
        }
      } catch (driveErr) {
        logEvent({
          clientId: client.clientId,
          obligationId: obl.obligationId,
          eventType: 'AI_VERIFICATION_ERROR',
          channel: resolveAiConfig_(settings).channelLabel,
          template: '-',
          result: 'FAILED',
          details: 'Could not read Drive file (' + obl.documentLink + '): ' + (driveErr && driveErr.message ? driveErr.message : String(driveErr))
        });
        return { success: false, error: 'Failed to read Form 16 from Drive' };
      }
    }
  }

  var aiTestMode = getBoolSetting_(settings, 'AI_TEST_MODE', false);
  var aiCfg = resolveAiConfig_(settings);
  var modelLabel = aiCfg.model;
  var channelLabel = aiCfg.channelLabel;
  var parsedRaw = null;

  if (aiCfg.hasKey && !aiTestMode) {
    var sysPrompt = 'You are an Indian income tax compliance verification assistant for Iyra Associates. ' +
      'Extract Form 16 details accurately and return ONLY valid JSON with no markdown or commentary.';
    var userPrompt = 'Analyze this Form 16 document for client "' + client.name + '" (expected Financial Year: ' +
      (settings.TARGET_FY || '2026-27') + ').\n' +
      'Return ONLY a JSON object with these exact keys:\n' +
      '{\n' +
      '  "document_type": string (e.g. "Form 16" or other),\n' +
      '  "financial_year": string (e.g. "2026-27"),\n' +
      '  "assessment_year": string (e.g. "2027-28"),\n' +
      '  "employee_name": string,\n' +
      '  "employer_name": string,\n' +
      '  "tan": string,\n' +
      '  "gross_salary": number,\n' +
      '  "total_tds": number,\n' +
      '  "part_a_available": boolean,\n' +
      '  "part_b_available": boolean\n' +
      '}';

    var aiRes = callAiProvider_({
      systemPrompt: sysPrompt,
      userPrompt: userPrompt,
      pdfBase64: pdfBase64 || undefined,
      model: modelLabel,
      maxTokens: 900,
      responseMimeType: 'application/json'
    });

    if (!aiRes.ok) {
      logEvent({
        clientId: client.clientId,
        obligationId: obl.obligationId,
        eventType: 'AI_VERIFICATION',
        channel: channelLabel,
        template: modelLabel,
        result: 'FAILED',
        details: aiRes.error
      });
      return { success: false, error: aiRes.error };
    }

    parsedRaw = parseJsonFromAiText_(aiRes.text);
    if (!parsedRaw) {
      logEvent({
        clientId: client.clientId,
        obligationId: obl.obligationId,
        eventType: 'AI_VERIFICATION',
        channel: channelLabel,
        template: modelLabel,
        result: 'FAILED',
        details: channelLabel + ' returned non-JSON output for Form 16 analysis.'
      });
      return { success: false, error: 'Invalid JSON returned by ' + channelLabel };
    }
  } else if (aiTestMode) {
    modelLabel = 'AI_TEST_MODE (Deterministic Parser)';
    channelLabel = 'AI Test Mode';
    var textSource = extractedTextFallback || (pdfBase64 ? Utilities.newBlob(Utilities.base64Decode(pdfBase64)).getDataAsString() : '');
    parsedRaw = parseForm16InTestMode_(textSource);
  } else {
    var missingMsg = 'GEMINI_API_KEY (or CLAUDE_API_KEY) not set in Script Properties and AI_TEST_MODE is FALSE. Cannot analyze Form 16.';
    logEvent({
      clientId: client.clientId,
      obligationId: obl.obligationId,
      eventType: 'AI_VERIFICATION',
      channel: channelLabel,
      template: '-',
      result: 'FAILED',
      details: missingMsg
    });
    return { success: false, error: missingMsg };
  }

  var validated = validateExtractedForm16_(parsedRaw, client, settings);
  var formHint = inferItrFormHint_(validated, client, obl);
  var verificationId = saveForm16VerificationRow_(obl, client, fileName, modelLabel, validated);

  // Update Staff Action ONLY; NEVER auto-promote "Received – to verify" to "Received"
  var actionMsg = validated.verification_status === 'PASS'
    ? 'AI PASS (' + verificationId + ', Hint: ' + formHint + ') - Confirm Received'
    : 'AI FLAGGED (' + verificationId + '): ' + validated.issues.join('; ');
  updateObligationFields(obl.obligationId, {
    staffAction: actionMsg
  });

  logEvent({
    clientId: client.clientId,
    obligationId: obl.obligationId,
    eventType: 'AI_VERIFICATION',
    channel: channelLabel,
    template: modelLabel,
    result: validated.verification_status,
    details: 'Verification ' + verificationId + ' -> ' + validated.verification_status +
      ' | FY: ' + (validated.financial_year || 'N/A') +
      ' | Employer: ' + (validated.employer_name || 'N/A') +
      ' | Gross: ' + validated.gross_salary +
      ' | TDS: ' + validated.total_tds +
      ' | Hint: ' + formHint +
      (validated.issues.length ? ' | Issues: ' + validated.issues.join('; ') : '')
  });

  refreshDashboard();
  return {
    success: true,
    verificationId: verificationId,
    model: modelLabel,
    itrFormHint: formHint,
    result: validated
  };
}

/**
 * Suggests likely ITR form (ITR-1 vs ITR-2 / ITR-3) from extracted salary and client notes for staff review.
 * @param {Object} v Validated Form 16 extraction
 * @param {Object} client
 * @param {Object} obl
 * @return {string}
 */
function inferItrFormHint_(v, client, obl) {
  var sub = String((obl && obl.subType) || '').toUpperCase();
  var notes = String((client && client.notes) || '').toLowerCase();
  var company = String((client && client.company) || '').toLowerCase();
  if (sub.indexOf('ITR-3') !== -1 || sub.indexOf('ITR-4') !== -1 || notes.indexOf('business') !== -1 || company.indexOf('business') !== -1) {
    return sub || 'ITR-3/4';
  }
  if (
    sub.indexOf('ITR-2') !== -1 ||
    (v && Number(v.gross_salary || 0) > 5000000) ||
    notes.indexOf('capital gain') !== -1 ||
    notes.indexOf('itr-2') !== -1 ||
    notes.indexOf('itr 2') !== -1 ||
    notes.indexOf('foreign') !== -1 ||
    notes.indexOf('multiple house') !== -1
  ) {
    return 'ITR-2';
  }
  return 'ITR-1';
}

/**
 * Writes a verification record to the Form16_Verifications tab.
 * @param {Object} obl
 * @param {Object} client
 * @param {string} fileName
 * @param {string} modelLabel
 * @param {Object} v
 * @return {string} Verification ID
 */
function saveForm16VerificationRow_(obl, client, fileName, modelLabel, v) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.VERIFICATIONS);
  var lastRow = sheet.getLastRow();
  var verId = getNextPrefixedId_(sheet, 'VER', 4, lastRow);

  var row = [
    verId,
    formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss'),
    client.clientId,
    obl.obligationId,
    fileName,
    obl.documentLink || '-',
    modelLabel,
    v.document_type,
    v.financial_year,
    v.assessment_year,
    v.employee_name,
    v.employer_name,
    v.tan,
    v.gross_salary,
    v.total_tds,
    v.part_a_available ? 'Yes' : 'No',
    v.part_b_available ? 'Yes' : 'No',
    v.verification_status,
    v.issues.join('; '),
    'Pending Review',
    '',
    '',
    JSON.stringify(v)
  ];

  sheet.getRange(lastRow + 1, 1, 1, IYRA_CONFIG.VERIFICATION_HEADERS.length).setValues([row]);
  return verId;
}

/**
 * Staff human-in-the-loop confirmation of a Form 16 verification.
 * Only human staff can promote "Received – to verify" to "Received" (or reject back to "Pending").
 * @param {string} verificationId
 * @param {string} decision 'Approved - Mark Received' or 'Rejected - Re-request'
 * @param {string=} staffName
 * @return {{success: boolean, message: string}}
 */
function confirmForm16Verification(verificationId, decision, staffName) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(IYRA_CONFIG.SHEETS.VERIFICATIONS);
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: false, message: 'No verification records found.' };
  }

  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, IYRA_CONFIG.VERIFICATION_HEADERS.length).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === verificationId) {
      var rowIdx = i + 2;
      var oblId = String(rows[i][3]);
      var reviewer = staffName || 'Iyra Staff';
      sheet.getRange(rowIdx, 20).setValue(decision);
      sheet.getRange(rowIdx, 21).setValue(reviewer);
      sheet.getRange(rowIdx, 22).setValue(formatIstDate_(new Date(), 'yyyy-MM-dd HH:mm:ss'));

      if (decision === 'Approved - Mark Received') {
        updateObligationStatus(oblId, 'Received', reviewer, 'Staff approved Form 16 ' + verificationId);
      } else if (decision === 'Rejected - Re-request') {
        updateObligationStatus(oblId, 'Pending', reviewer, 'Form 16 rejected (' + verificationId + '); re-request required');
        updateObligationFields(oblId, {
          nextReminderDate: formatIstDate_(getTodayIst_(), 'yyyy-MM-dd'),
          staffAction: 'Re-request Form 16 (rejected ' + verificationId + ')'
        });
      }
      refreshDashboard();
      return { success: true, message: 'Decision recorded: ' + decision };
    }
  }
  return { success: false, message: 'Verification ID not found: ' + verificationId };
}

/**
 * Checks whether an obligation + Drive link already has a verification record in Form16_Verifications.
 * Prevents duplicate Claude API calls during automated daily runs.
 * @param {string} obligationId
 * @param {string} driveLink
 * @return {boolean}
 */
function hasExistingVerificationForLink_(obligationId, driveLink) {
  var ss = getSpreadsheet_();
  var sheet = ss ? ss.getSheetByName(IYRA_CONFIG.SHEETS.VERIFICATIONS) : null;
  if (!sheet || sheet.getLastRow() < 2) return false;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][3] || '').trim() === obligationId && String(rows[i][5] || '').trim() === String(driveLink || '').trim()) {
      return true;
    }
  }
  return false;
}

/**
 * Analyzes all obligations currently in "Received – to verify" with a Drive link
 * that have not yet been analyzed for that Drive link.
 * @return {Array<Object>}
 */
function analyzePendingForm16s_() {
  var obligations = getAllObligations().filter(function (o) {
    return o.status === 'Received – to verify' &&
      o.documentLink &&
      o.documentLink.indexOf('DEMO_FORM16_') === -1 &&
      !hasExistingVerificationForLink_(o.obligationId, o.documentLink);
  });
  var results = [];
  for (var i = 0; i < obligations.length; i++) {
    var r = analyzeForm16(obligations[i].obligationId);
    r.obligationId = obligations[i].obligationId;
    results.push(r);
  }
  return results;
}

/**
 * Menu helper: analyzes all obligations currently in "Received – to verify" that have a real Drive link.
 */
function analyzeReceivedForm16sMenu() {
  var obligations = getAllObligations().filter(function (o) {
    return o.status === 'Received – to verify' && o.documentLink && o.documentLink.indexOf('DEMO_FORM16_') === -1;
  });
  if (!obligations.length) {
    try {
      SpreadsheetApp.getUi().alert(
        'Analyze Received Form 16',
        'No obligations with a real Drive PDF are currently in "Received – to verify".\n\n(Seeded demo rows with DEMO_FORM16_ links are skipped — first email a real Form16.pdf and run "4. Check Gmail Inbox".)',
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } catch (e) {}
    return [];
  }

  var results = [];
  for (var i = 0; i < obligations.length; i++) {
    results.push(analyzeForm16(obligations[i].obligationId));
  }
  try {
    var msg = results.map(function (r, idx) {
      var oid = obligations[idx].obligationId;
      if (!r.success) return oid + ': ERROR - ' + r.error;
      return oid + ': ' + r.result.verification_status + ' (Hint: ' + (r.itrFormHint || '-') + ')' +
        (r.result.issues.length ? ' (' + r.result.issues.join('; ') + ')' : '');
    }).join('\n');
    SpreadsheetApp.getUi().alert('Form 16 AI Verification Results', msg, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {}
  return results;
}
