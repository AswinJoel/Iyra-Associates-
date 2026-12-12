/**
 * EmailService.gs
 * Gmail reminder and confirmation email sending with HTML templates, demo allowlist guardrails, and logging.
 */

/**
 * Builds personalized subject, plain text body, and HTML body for a reminder or confirmation email.
 * @param {Object} client
 * @param {Object} obligation
 * @param {Object<string, string>} settings
 * @param {boolean=} isConfirmation
 * @return {{subject: string, bodyText: string, bodyHtml: string, templateKey: string}}
 */
function buildEmailMessage_(client, obligation, settings, isConfirmation) {
  var typeKey = 'ITR';
  if (obligation.type === 'Insurance') typeKey = 'INSURANCE';
  else if (obligation.type === 'Mutual Fund') typeKey = 'MF';

  var subjectKey = isConfirmation ? 'EMAIL_SUBJECT_CONFIRMATION' : ('EMAIL_SUBJECT_' + typeKey);
  var bodyKey = isConfirmation ? 'EMAIL_BODY_CONFIRMATION' : ('EMAIL_BODY_' + typeKey);

  var requiredDocs = 'relevant documents';
  if (obligation.type === 'ITR') {
    requiredDocs = 'Form 16 (Part A & Part B), AIS/TIS summary, and bank interest details';
  } else if (obligation.type === 'Insurance') {
    requiredDocs = 'premium payment confirmation / receipt';
  } else if (obligation.type === 'Mutual Fund') {
    requiredDocs = 'sufficient bank balance for SIP debit';
  }

  var context = {
    client_name: client.name || 'Valued Client',
    obligation_type: obligation.type,
    reference: obligation.reference || obligation.subType || obligation.obligationId,
    due_date: obligation.dueDate || 'the upcoming deadline',
    amount: obligation.amount ? Number(obligation.amount).toLocaleString('en-IN') : 'As applicable',
    required_documents: requiredDocs,
    status: obligation.status,
    firm_name: settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME,
    staff_name: settings.STAFF_NAME || 'Iyra Follow-up Desk',
    staff_contact: settings.STAFF_CONTACT || ''
  };

  var subject = renderTemplate_(settings[subjectKey] || '', context);
  var bodyText = renderTemplate_(settings[bodyKey] || '', context);
  var bodyHtml = renderBrandedEmailHtml_(subject, bodyText, context);

  return {
    subject: subject,
    bodyText: bodyText,
    bodyHtml: bodyHtml,
    templateKey: bodyKey
  };
}

/**
 * Wraps plain-text email copy in a clean, branded HTML layout (no external image dependencies).
 * @param {string} subject
 * @param {string} bodyText
 * @param {Object} context
 * @return {string}
 */
function renderBrandedEmailHtml_(subject, bodyText, context) {
  var paragraphs = String(bodyText || '')
    .split(/\n\n+/)
    .map(function (p) {
      return '<p style="margin:0 0 14px 0;line-height:1.6;color:#1f2937;">' +
        escapeHtml_(p).replace(/\n/g, '<br>') +
        '</p>';
    })
    .join('');

  return '<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">' +
    '<div style="max-width:600px;margin:24px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">' +
    '<div style="background:#1e3a8a;color:#ffffff;padding:18px 24px;">' +
    '<div style="font-size:18px;font-weight:700;">' + escapeHtml_(context.firm_name) + '</div>' +
    '<div style="font-size:12px;opacity:0.9;margin-top:4px;">Client Follow-up &amp; Compliance Desk</div>' +
    '</div>' +
    '<div style="padding:24px;">' +
    '<div style="background:#eff6ff;border-left:4px solid #2563eb;padding:10px 14px;margin-bottom:18px;font-size:13px;color:#1e40af;">' +
    '<strong>' + escapeHtml_(context.obligation_type) + ':</strong> ' + escapeHtml_(context.reference) +
    ' &nbsp;|&nbsp; <strong>Due:</strong> ' + escapeHtml_(context.due_date) +
    '</div>' +
    paragraphs +
    '</div>' +
    '<div style="background:#f8fafc;padding:14px 24px;border-top:1px solid #e5e7eb;font-size:11px;color:#6b7280;">' +
    'Automated compliance reminder from ' + escapeHtml_(context.firm_name) + '. Reply <strong>STOP</strong> to opt out of future reminders.' +
    '</div>' +
    '</div></body></html>';
}

/**
 * Sends an email reminder for a single client + obligation via GmailApp.
 * Enforces email validation, DEMO_SAFE_MODE allowlist, duplicate prevention, and Dry-Run mode.
 * @param {Object} client
 * @param {Object} obligation
 * @param {Object<string, string>=} settingsOpt
 * @param {boolean=} dryRunOverride
 * @return {{sent: boolean, dryRun: boolean, skippedDuplicate: boolean, error: string, template: string}}
 */
function sendEmailReminder(client, obligation, settingsOpt, dryRunOverride) {
  var settings = settingsOpt || getSettingsMap();
  var isDryRun = dryRunOverride !== undefined ? !!dryRunOverride : getBoolSetting_(settings, 'DRY_RUN_MODE', false);
  var todayStr = formatIstDate_(getTodayIst_(), 'yyyy-MM-dd');

  var emailCheck = validateEmail(client.email);
  if (!emailCheck.valid) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'VALIDATION_FAILED',
      channel: 'Email',
      template: '-',
      result: 'FAILED',
      details: 'Invalid email ("' + (client.email || '') + '"): ' + emailCheck.reason
    });
    return { sent: false, dryRun: isDryRun, skippedDuplicate: false, error: emailCheck.reason, template: '-' };
  }

  if (hasReminderSentToday(obligation.obligationId, 'Email', todayStr)) {
    return { sent: false, dryRun: isDryRun, skippedDuplicate: true, error: 'Duplicate email prevented for ' + todayStr, template: '-' };
  }

  var msg = buildEmailMessage_(client, obligation, settings, false);

  if (isDryRun) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_DRY_RUN',
      channel: 'Email',
      template: msg.templateKey,
      result: 'DRY_RUN',
      details: 'Would send Email to ' + emailCheck.normalized + ' | Subject: ' + msg.subject
    });
    return { sent: false, dryRun: true, skippedDuplicate: false, error: '', template: msg.templateKey };
  }

  var safety = checkDemoRecipientSafety_('Email', emailCheck.normalized, settings);
  if (!safety.allowed) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_FAILED',
      channel: 'Email',
      template: msg.templateKey,
      result: 'FAILED',
      details: safety.reason
    });
    return { sent: false, dryRun: false, skippedDuplicate: false, error: safety.reason, template: msg.templateKey };
  }

  try {
    var mailOptions = {
      htmlBody: msg.bodyHtml,
      name: settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME
    };
    if (validateEmail(settings.STAFF_EMAIL).valid) {
      mailOptions.replyTo = String(settings.STAFF_EMAIL).trim();
    }
    GmailApp.sendEmail(emailCheck.normalized, msg.subject, msg.bodyText, mailOptions);
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_SENT',
      channel: 'Email',
      template: msg.templateKey,
      result: 'SUCCESS',
      details: 'Email sent to ' + emailCheck.normalized + ' | Subject: ' + msg.subject
    });
    return { sent: true, dryRun: false, skippedDuplicate: false, error: '', template: msg.templateKey };
  } catch (err) {
    var errMsg = err && err.message ? err.message : String(err);
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'REMINDER_FAILED',
      channel: 'Email',
      template: msg.templateKey,
      result: 'FAILED',
      details: 'GmailApp error sending to ' + emailCheck.normalized + ': ' + errMsg
    });
    return { sent: false, dryRun: false, skippedDuplicate: false, error: errMsg, template: msg.templateKey };
  }
}

/**
 * Sends a confirmation email when an obligation transitions to Filed or Paid.
 * @param {Object} client
 * @param {Object} obligation
 * @param {Object<string, string>} settings
 * @return {boolean}
 */
function sendEmailConfirmation_(client, obligation, settings) {
  var emailCheck = validateEmail(client.email);
  if (!emailCheck.valid) return false;
  var safety = checkDemoRecipientSafety_('Email', emailCheck.normalized, settings);
  if (!safety.allowed) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'CONFIRMATION_SKIPPED',
      channel: 'Email',
      template: 'EMAIL_BODY_CONFIRMATION',
      result: 'FAILED',
      details: safety.reason
    });
    return false;
  }

  var msg = buildEmailMessage_(client, obligation, settings, true);
  try {
    GmailApp.sendEmail(emailCheck.normalized, msg.subject, msg.bodyText, {
      htmlBody: msg.bodyHtml,
      name: settings.FIRM_NAME || IYRA_CONFIG.FIRM_NAME
    });
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'CONFIRMATION_SENT',
      channel: 'Email',
      template: msg.templateKey,
      result: 'SUCCESS',
      details: 'Confirmation sent to ' + emailCheck.normalized + ' for status ' + obligation.status
    });
    return true;
  } catch (err) {
    logEvent({
      clientId: client.clientId,
      obligationId: obligation.obligationId,
      eventType: 'CONFIRMATION_FAILED',
      channel: 'Email',
      template: msg.templateKey,
      result: 'FAILED',
      details: err && err.message ? err.message : String(err)
    });
    return false;
  }
}
