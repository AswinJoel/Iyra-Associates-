/**
 * WhatsAppService.gs
 * Meta WhatsApp Cloud API integration with WHATSAPP_TEST_MODE and WHATSAPP_CLICK_TO_CHAT_FALLBACK.
 * Never claims a WhatsApp message was sent when only a click-to-chat link was generated.
 */

/**
 * Builds WhatsApp template name, template parameters, and human-readable text body.
 * @param {Object} client
 * @param {Object} obligation
 * @param {Object<string, string>} settings
 * @return {{templateName: string, bodyKey: string, textBody: string, parameters: Array<Object>}}
 */
function buildWhatsAppPayload_(client, obligation, settings) {
  var typeKey = 'ITR';
  if (obligation.type === 'Insurance') typeKey = 'INSURANCE';
  else if (obligation.type === 'Mutual Fund') typeKey = 'MF';

  var templateName = settings['WA_TEMPLATE_' + typeKey] || 'iyra_reminder_v1';
  var bodyKey = 'WA_BODY_' + typeKey;
  var requiredDocs = obligation.type === 'ITR'
    ? 'Form 16 (Part A & B)'
    : (obligation.type === 'Insurance' ? 'premium receipt' : 'bank balance for SIP');

  var context = {
    client_name: client.name || 'Client',
    obligation_type: obligation.type,
    reference: obligation.reference || obligation.subType || obligation.obligationId,
    due_date: obligation.dueDate || 'upcoming due date',
    amount: obligation.amount ? Number(obligation.amount).toLocaleString('en-IN') : 'applicable amount',
    required_documents: requiredDocs,
    status: obligation.status,
    firm_name: settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME
  };

  var textBody = renderTemplate_(settings[bodyKey] || '', context);
  var parameters = [
    { type: 'text', text: String(context.client_name) },
    { type: 'text', text: String(context.obligation_type + ' - ' + context.reference) },
    { type: 'text', text: String(context.due_date) }
  ];

  return {
    templateName: templateName,
    bodyKey: bodyKey,
    textBody: textBody,
    parameters: parameters
  };
}

/**
 * Generates a WhatsApp click-to-chat URL (wa.me) for manual fallback mode.
 * @param {string} e164Phone Digits only with country code (e.g. 919999900001)
 * @param {string} messageText
 * @return {string}
 */
function buildWhatsAppClickToChatUrl_(e164Phone, messageText) {
  return 'https://wa.me/' + encodeURIComponent(e164Phone) + '?text=' + encodeURIComponent(messageText);
}

/**
 * Sends a WhatsApp reminder via Meta Cloud API or falls back cleanly to click-to-chat link generation.
 * Enforces mobile validation, WhatsApp opt-in consent, DEMO_SAFE_MODE, and duplicate prevention.
 * @param {Object} client
 * @param {Object} obligation
 * @param {Object<string, string>=} settingsOpt
 * @param {boolean=} dryRunOverride
 * @return {{sent: boolean, linkGenerated: boolean, clickToChatUrl: string, dryRun: boolean, skippedDuplicate: boolean, error: string, template: string}}
 */
function sendWhatsAppReminder(client, obligation, settingsOpt, dryRunOverride) {
  var settings = settingsOpt || getSettingsMap();
  var isDryRun = dryRunOverride !== undefined ? !!dryRunOverride : getBoolSetting_(settings, 'DRY_RUN_MODE', false);
  var todayStr = formatIstDate_(getTodayIst_(), 'yyyy-MM-dd');

  // 1. Validate mobile number
  var mobileCheck = validateMobile(client.mobile);
  if (!mobileCheck.valid) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'VALIDATION_FAILED',
      channel: 'WhatsApp',
      template: '-',
      result: 'FAILED',
      details: 'Invalid mobile ("' + (client.mobile || '') + '"): ' + mobileCheck.reason
    });
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: isDryRun,
      skippedDuplicate: false, error: mobileCheck.reason, template: '-'
    };
  }

  // 2. Check explicit WhatsApp opt-in consent
  if (String(client.whatsappConsent || '').toLowerCase() !== 'yes') {
    var consentErr = 'WhatsApp Consent is not Yes; skipped WhatsApp send';
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'WHATSAPP_CONSENT_MISSING',
      channel: 'WhatsApp',
      template: '-',
      result: 'FAILED',
      details: consentErr
    });
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: isDryRun,
      skippedDuplicate: false, error: consentErr, template: '-'
    };
  }

  // 3. Duplicate prevention
  if (hasReminderSentToday(obligation.obligationId, 'WhatsApp', todayStr)) {
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: isDryRun,
      skippedDuplicate: true, error: 'Duplicate WhatsApp prevented for ' + todayStr, template: '-'
    };
  }

  var payload = buildWhatsAppPayload_(client, obligation, settings);
  var mode = String(settings.WHATSAPP_MODE || 'WHATSAPP_TEST_MODE').trim().toUpperCase();

  // 4. Dry-run mode
  if (isDryRun) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_DRY_RUN',
      channel: 'WhatsApp',
      template: payload.templateName,
      result: 'DRY_RUN',
      details: 'Would send WhatsApp (' + mode + ') to +' + mobileCheck.e164 + ' | Template: ' + payload.templateName
    });
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: true,
      skippedDuplicate: false, error: '', template: payload.templateName
    };
  }

  // 5. Demo recipient allowlist check
  var safety = checkDemoRecipientSafety_('WhatsApp', mobileCheck.normalized10, settings);
  if (!safety.allowed) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_FAILED',
      channel: 'WhatsApp',
      template: payload.templateName,
      result: 'FAILED',
      details: safety.reason
    });
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: false,
      skippedDuplicate: false, error: safety.reason, template: payload.templateName
    };
  }

  // 6. Check Script Properties credentials
  var accessToken = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.WHATSAPP_ACCESS_TOKEN);
  var phoneNumberId = getSecretProperty_(IYRA_CONFIG.PROP_KEYS.WHATSAPP_PHONE_NUMBER_ID);

  // If mode is explicit click-to-chat fallback OR credentials are missing, use click-to-chat fallback
  if (mode === 'WHATSAPP_CLICK_TO_CHAT_FALLBACK' || !accessToken || !phoneNumberId) {
    var reasonNote = (!accessToken || !phoneNumberId)
      ? 'Meta Cloud API credentials missing in Script Properties; generated click-to-chat fallback link'
      : 'WHATSAPP_CLICK_TO_CHAT_FALLBACK active; generated click-to-chat link for staff';
    var waUrl = buildWhatsAppClickToChatUrl_(mobileCheck.e164, payload.textBody);

    updateObligationFields(obligation.obligationId, {
      whatsappLink: waUrl,
      staffAction: obligation.staffAction ? obligation.staffAction : 'Open WhatsApp Link to Send'
    });

    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'WHATSAPP_LINK_GENERATED',
      channel: 'WhatsApp',
      template: payload.bodyKey,
      result: 'LINK_READY',
      details: reasonNote + ' (+' + mobileCheck.e164 + '). Message NOT auto-sent.'
    });

    return {
      sent: false,
      linkGenerated: true,
      clickToChatUrl: waUrl,
      dryRun: false,
      skippedDuplicate: false,
      error: '',
      template: payload.bodyKey
    };
  }

  // 7. Call Meta WhatsApp Cloud API (LIVE or WHATSAPP_TEST_MODE with Meta test number)
  var apiVersion = settings.WHATSAPP_API_VERSION || 'v21.0';
  var endpoint = 'https://graph.facebook.com/' + apiVersion + '/' + encodeURIComponent(phoneNumberId) + '/messages';
  var requestBody = {
    messaging_product: 'whatsapp',
    to: mobileCheck.e164,
    type: 'template',
    template: {
      name: payload.templateName,
      language: { code: 'en' },
      components: [
        {
          type: 'body',
          parameters: payload.parameters
        }
      ]
    }
  };

  try {
    var response = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        Authorization: 'Bearer ' + accessToken
      },
      payload: JSON.stringify(requestBody),
      muteHttpExceptions: true
    });

    var code = response.getResponseCode();
    var text = response.getContentText();
    if (code >= 200 && code < 300) {
      var parsed = {};
      try { parsed = JSON.parse(text); } catch (e) {}
      var msgId = (parsed.messages && parsed.messages[0] && parsed.messages[0].id) ? parsed.messages[0].id : 'ok';
      logEvent({
        clientId: client.clientId,
        obligationId: obligation.obligationId,
        eventType: 'REMINDER_SENT',
        channel: 'WhatsApp',
        template: payload.templateName,
        result: 'SUCCESS',
        details: 'WhatsApp (' + mode + ') sent to +' + mobileCheck.e164 + ' | messageId=' + msgId
      });
      return {
        sent: true, linkGenerated: false, clickToChatUrl: '', dryRun: false,
        skippedDuplicate: false, error: '', template: payload.templateName
      };
    }

    var apiErr = 'Meta WhatsApp API HTTP ' + code + ': ' + text.substring(0, 250);
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_FAILED',
      channel: 'WhatsApp',
      template: payload.templateName,
      result: 'FAILED',
      details: apiErr
    });
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: false,
      skippedDuplicate: false, error: apiErr, template: payload.templateName
    };
  } catch (err) {
    var exMsg = 'Meta WhatsApp API exception: ' + (err && err.message ? err.message : String(err));
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_FAILED',
      channel: 'WhatsApp',
      template: payload.templateName,
      result: 'FAILED',
      details: exMsg
    });
    return {
      sent: false, linkGenerated: false, clickToChatUrl: '', dryRun: false,
      skippedDuplicate: false, error: exMsg, template: payload.templateName
    };
  }
}
