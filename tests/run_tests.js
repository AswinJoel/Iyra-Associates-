const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

// --- Lightweight Google Apps Script Runtime Mock ---
function createGasMocks() {
  const sheetsMap = {};
  const sheetOrder = [];
  const sentEmails = [];
  const createdFolders = [];
  const createdFiles = [];
  const scriptProps = {};
  const triggers = [];
  const gmailThreads = [];
  const gmailLabels = {};

  function makeRange(sheet, r1, c1, numRows, numCols) {
    return {
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const rowArr = [];
          const rowIdx = r1 + r - 1;
          const rowData = sheet._data[rowIdx] || [];
          for (let c = 0; c < numCols; c++) {
            const val = rowData[c1 + c - 1];
            rowArr.push(val === undefined ? '' : val);
          }
          out.push(rowArr);
        }
        return out;
      },
      getValue() {
        return this.getValues()[0][0];
      },
      setValues(vals) {
        for (let r = 0; r < vals.length; r++) {
          const rowIdx = r1 + r - 1;
          if (!sheet._data[rowIdx]) sheet._data[rowIdx] = [];
          for (let c = 0; c < vals[r].length; c++) {
            sheet._data[rowIdx][c1 + c - 1] = vals[r][c];
          }
        }
        return this;
      },
      setValue(v) {
        return this.setValues([[v]]);
      },
      clearContent() {
        for (let r = 0; r < numRows; r++) {
          const rowIdx = r1 + r - 1;
          if (!sheet._data[rowIdx]) continue;
          for (let c = 0; c < numCols; c++) {
            sheet._data[rowIdx][c1 + c - 1] = '';
          }
        }
        return this;
      },
      setDataValidation() { return this; },
      setBackground() { return this; },
      setFontColor() { return this; },
      setFontWeight() { return this; },
      getSheet() { return sheet; },
      getRow() { return r1; },
      getColumn() { return c1; },
      getNumRows() { return numRows; },
      getNumColumns() { return numCols; }
    };
  }

  function makeSheet(name) {
    return {
      _name: name,
      _data: [],
      getName() { return this._name; },
      getLastRow() {
        for (let r = this._data.length - 1; r >= 0; r--) {
          if (this._data[r] && this._data[r].some(v => v !== '' && v !== null && v !== undefined)) {
            return r + 1;
          }
        }
        return 0;
      },
      getLastColumn() {
        let maxC = 0;
        for (const row of this._data) {
          if (row && row.length > maxC) maxC = row.length;
        }
        return maxC;
      },
      getMaxRows() { return Math.max(this.getLastRow() + 20, 100); },
      setFrozenRows() {},
      clearContents() { this._data = []; },
      getRange(a, b, c, d) {
        if (typeof a === 'string') {
          const m = a.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
          const colToNum = s => s.toUpperCase().split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0);
          const c1 = colToNum(m[1]);
          const r1 = parseInt(m[2], 10);
          const c2 = m[3] ? colToNum(m[3]) : c1;
          const r2 = m[4] ? parseInt(m[4], 10) : r1;
          return makeRange(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
        }
        return makeRange(this, a, b, c || 1, d || 1);
      }
    };
  }

  const spreadsheet = {
    getSheetByName(name) { return sheetsMap[name] || null; },
    insertSheet(name) {
      const sh = makeSheet(name);
      sheetsMap[name] = sh;
      sheetOrder.push(name);
      return sh;
    }
  };

  function makeFolder(name) {
    const subFolders = {};
    const files = {};
    return {
      _name: name,
      getFoldersByName(n) {
        const found = subFolders[n] ? [subFolders[n]] : [];
        let idx = 0;
        return { hasNext: () => idx < found.length, next: () => found[idx++] };
      },
      createFolder(n) {
        const f = makeFolder(n);
        subFolders[n] = f;
        createdFolders.push(n);
        return f;
      },
      getFilesByName(n) {
        const found = files[n] ? [files[n]] : [];
        let idx = 0;
        return { hasNext: () => idx < found.length, next: () => found[idx++] };
      },
      createFile(blob) {
        const id = 'FILE_' + (createdFiles.length + 1);
        const fObj = {
          _id: id,
          _name: blob.getName(),
          _blob: blob,
          getId: () => id,
          getName: () => fObj._name,
          getUrl: () => 'https://drive.google.com/file/d/' + id + '/view',
          getBlob: () => blob
        };
        files[fObj._name] = fObj;
        createdFiles.push(fObj);
        return fObj;
      }
    };
  }
  const rootDrive = makeFolder('DRIVE_ROOT');

  const sandbox = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    JSON,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    Logger: { log: () => {} },
    Session: {
      getActiveUser: () => ({ getEmail: () => 'staff@iyra.example.com' })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      getUi: () => ({
        Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' },
        ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
        alert: () => 'YES',
        showSidebar: () => {},
        showModalDialog: () => {}
      }),
      newDataValidation: () => ({
        requireValueInList() { return this; },
        setAllowInvalid() { return this; },
        build() { return {}; }
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => scriptProps[k] || null,
        setProperty: (k, v) => { scriptProps[k] = String(v); }
      })
    },
    GmailApp: {
      sendEmail: (to, subject, body, opts) => {
        sentEmails.push({ to, subject, body, opts });
      },
      getUserLabelByName: n => gmailLabels[n] || null,
      createLabel: n => {
        gmailLabels[n] = { getName: () => n };
        return gmailLabels[n];
      },
      search: query => {
        return gmailThreads.filter(t => t._matches(query));
      }
    },
    DriveApp: {
      getFoldersByName: n => rootDrive.getFoldersByName(n),
      createFolder: n => rootDrive.createFolder(n),
      getFileById: id => {
        const f = createdFiles.find(x => x._id === id);
        if (!f) throw new Error('File not found: ' + id);
        return f;
      }
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: t => {
        const idx = triggers.indexOf(t);
        if (idx !== -1) triggers.splice(idx, 1);
      },
      newTrigger: fn => {
        const tObj = {
          _fn: fn,
          getHandlerFunction: () => fn,
          getUniqueId: () => 'TRIG_' + fn
        };
        const builder = {
          timeBased() { return builder; },
          everyDays() { return builder; },
          atHour() { return builder; },
          nearMinute() { return builder; },
          inTimezone() { return builder; },
          forSpreadsheet() { return builder; },
          onEdit() { return builder; },
          create() { triggers.push(tObj); return tObj; }
        };
        return builder;
      }
    },
    Utilities: {
      formatDate(d, tz, pattern) {
        const dt = d instanceof Date ? d : new Date(d);
        // Convert to IST (+05:30)
        const istMs = dt.getTime() + 330 * 60 * 1000;
        const ist = new Date(istMs);
        const pad = n => String(n).padStart(2, '0');
        const map = {
          yyyy: String(ist.getUTCFullYear()),
          MM: pad(ist.getUTCMonth() + 1),
          dd: pad(ist.getUTCDate()),
          HH: pad(ist.getUTCHours()),
          mm: pad(ist.getUTCMinutes()),
          ss: pad(ist.getUTCSeconds())
        };
        return pattern
          .replace('yyyy', map.yyyy)
          .replace('MM', map.MM)
          .replace('dd', map.dd)
          .replace('HH', map.HH)
          .replace('mm', map.mm)
          .replace('ss', map.ss);
      },
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
      base64Decode: str => Buffer.from(str, 'base64'),
      newBlob: (data, contentType, name) => makeBlob(data, contentType, name)
    },
    UrlFetchApp: {
      fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{}' })
    },
    HtmlService: {
      createHtmlOutput: s => ({ setWidth() { return this; }, setHeight() { return this; }, _html: s }),
      createHtmlOutputFromFile: name => ({
        _name: name,
        setTitle() { return this; },
        setWidth() { return this; },
        setHeight() { return this; },
        setXFrameOptionsMode() { return this; }
      }),
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' }
    }
  };

  function makeBlob(data, contentType, name) {
    let fName = name || 'file.pdf';
    const str = Buffer.isBuffer(data) ? data.toString('utf8') : String(data || '');
    return {
      getName: () => fName,
      setName: n => { fName = n; },
      getContentType: () => contentType || 'application/pdf',
      getBytes: () => Buffer.from(str, 'utf8'),
      getDataAsString: () => str,
      copyBlob: () => makeBlob(str, contentType, fName)
    };
  }

  return {
    sandbox,
    spreadsheet,
    sentEmails,
    createdFiles,
    gmailThreads,
    triggers,
    scriptProps,
    makeBlob
  };
}

function loadAppsScriptIntoContext(sandbox) {
  const appDir = path.resolve(__dirname, '../AppsScript');
  const files = fs.readdirSync(appDir).filter(f => f.endsWith('.js')).sort();
  vm.createContext(sandbox);
  for (const file of files) {
    const code = fs.readFileSync(path.join(appDir, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
}

function runAllTests() {
  const env = createGasMocks();
  loadAppsScriptIntoContext(env.sandbox);
  const ctx = env.sandbox;

  console.log('1. Testing setupIyraSystem() & seedDemoData()...');
  const setupRes = ctx.setupIyraSystem();
  assert.strictEqual(setupRes.success, true);
  assert.ok(env.spreadsheet.getSheetByName('Clients_Restricted'), 'Clients_Restricted sheet missing');
  const demoRes = ctx.seedDemoData(true);
  assert.strictEqual(demoRes.clientsCreated, 10);
  assert.strictEqual(demoRes.obligationsCreated, 13);

  // Configure Settings for offline safe testing (email-only channel testing, AI_TEST_MODE=TRUE)
  ctx.setSettingValue('AI_TEST_MODE', 'TRUE');
  ctx.setSettingValue('DRY_RUN_MODE', 'FALSE');
  ctx.setSettingValue('DEMO_SAFE_MODE', 'TRUE');
  ctx.setSettingValue('STAFF_EMAIL', 'iyra.staff.demo@example.com');
  ctx.setSettingValue('APPROVED_DEMO_EMAILS', 'iyra.demo.client1@example.com,iyra.demo.client2@example.com,iyra.demo.client3@example.com,iyra.demo.client4@example.com,iyra.demo.client5@example.com,iyra.demo.client6@example.com,iyra.staff.demo@example.com');

  console.log('2. Testing ReminderService (due-today bug fix, stopped statuses, duplicates, custom types)...');
  const rem1 = ctx.sendDueReminders();
  assert.ok(rem1.emailsSent >= 1, 'Expected at least 1 email sent');
  assert.strictEqual(rem1.cannotContact, 1, 'CL-007 should be flagged Cannot contact');

  // Verify OBL-001 (due TODAY) was NOT marked "Overdue - Call client"
  const obl1After = ctx.getObligationById('OBL-001');
  assert.strictEqual(obl1After.status, 'Reminded');
  assert.notStrictEqual(obl1After.staffAction, 'Overdue - Call client', 'Due-today ITR must NOT be marked Overdue');

  // Verify duplicate email prevention on second run same day
  ctx.updateObligationFields('OBL-001', { nextReminderDate: ctx.formatIstDate_(ctx.getTodayIst_(), 'yyyy-MM-dd') });
  const rem2 = ctx.sendDueReminders();
  assert.ok(rem2.skippedDuplicates >= 1, 'Duplicate email same day must be blocked');

  // Verify custom obligation type (FR-2) without code changes
  ctx.setSettingValue('CUSTOM_OBLIGATION_TYPES', 'GST');
  const today = ctx.getTodayIst_();
  const dueIn5 = ctx.addDays_(today, 5);
  const customCalc = ctx.calculateNextReminderDate(
    { type: 'GST', dueDateObj: dueIn5, remindersSent: 0 },
    ctx.addDays_(today, -1),
    { GST_OFFSETS_DAYS: '-5,-1', MAX_REMINDERS_GST: '3' },
    0
  );
  assert.ok(customCalc.nextDate, 'Custom GST type should calculate next reminder date');
  assert.strictEqual(ctx.formatIstDate_(customCalc.nextDate, 'yyyy-MM-dd'), ctx.formatIstDate_(today, 'yyyy-MM-dd'));

  console.log('3. Testing DocumentService (strict filter, multi-PDF Form 16, text reply STOP, unmatched link)...');
  assert.strictEqual(ctx.isForm16PdfAttachment_('Random Newsletter', 'brochure.pdf', 'application/pdf', true), false);
  assert.strictEqual(ctx.isForm16PdfAttachment_('My Form 16', 'doc.pdf', 'application/pdf', true), true);

  // Mock inbound Gmail thread with 2 PDFs (Part A and Part B) from CL-001 (iyra.demo.client1@example.com)
  const pdfA = env.makeBlob('Form 16 Part A Financial Year: 2026-27 Employee Name: Aarav Menon Employer Name: Demo Tech Pvt Ltd TAN: BLRD12345A Gross Salary: 1200000 Total TDS: 110000 Part B', 'application/pdf', 'Form16_PartA.pdf');
  const pdfB = env.makeBlob('Form 16 Part B', 'application/pdf', 'Form16_PartB.pdf');
  env.gmailThreads.push({
    _labels: [],
    addLabel(lbl) { this._labels.push(lbl.getName()); },
    getMessages() { return this._messages; },
    _matches(q) {
      if (q.indexOf('has:attachment') !== -1 && q.indexOf('-has:attachment') === -1) {
        return this._labels.indexOf('Iyra-Processed') === -1 && this._messages.some(m => m.getAttachments().length > 0);
      }
      return false;
    },
    _messages: [{
      getId: () => 'MSG_FORM16_1',
      getSubject: () => 'Form 16 Part A and B',
      getFrom: () => 'Aarav Menon <iyra.demo.client1@example.com>',
      getAttachments: () => [pdfA, pdfB],
      getPlainBody: () => 'Please find attached Form 16.'
    }]
  });

  // Mock unmatched sender email
  const pdfUnknown = env.makeBlob('Form 16', 'application/pdf', 'Form16_Unknown.pdf');
  env.gmailThreads.push({
    _labels: [],
    addLabel(lbl) { this._labels.push(lbl.getName()); },
    getMessages() { return this._messages; },
    _matches(q) {
      if (q.indexOf('has:attachment') !== -1 && q.indexOf('-has:attachment') === -1) {
        return this._labels.indexOf('Iyra-Processed') === -1 && this._messages.some(m => m.getAttachments().length > 0);
      }
      return false;
    },
    _messages: [{
      getId: () => 'MSG_UNKNOWN_1',
      getSubject: () => 'Form 16',
      getFrom: () => 'stranger@example.com',
      getAttachments: () => [pdfUnknown],
      getPlainBody: () => 'Here is my Form 16'
    }]
  });

  const inboxRes = ctx.checkGmailInbox();
  assert.strictEqual(inboxRes.matchedFiles, 2, 'Both Part A and Part B PDFs should be saved');
  assert.strictEqual(inboxRes.unmatchedSenders, 1, 'Unknown sender should be logged');
  const obl1Doc = ctx.getObligationById('OBL-001');
  assert.strictEqual(obl1Doc.status, 'Received – to verify');
  assert.ok(obl1Doc.documentLink.includes('https://drive.google.com/file/d/'));

  // Resolve unmatched sender
  const pendingUnmatched = ctx.getPendingUnmatchedSenders();
  assert.strictEqual(pendingUnmatched.length, 1);
  const linkRes = ctx.resolveUnmatchedSender(pendingUnmatched[0].rowIndex, 'CL-007');
  assert.strictEqual(linkRes.success, true);
  assert.strictEqual(ctx.getClientById('CL-007').email, 'stranger@example.com');

  console.log('4. Testing AIService + handleSheetEdit installable triggers...');
  const aiRuns = ctx.analyzePendingForm16s_();
  assert.ok(aiRuns.length >= 1, 'Pending Form 16s should be analyzed');
  const firstAi = aiRuns.find(r => r.obligationId === 'OBL-001');
  assert.ok(firstAi && firstAi.success);
  assert.strictEqual(firstAi.result.verification_status, 'PASS');
  assert.strictEqual(firstAi.itrFormHint, 'ITR-1');

  // Re-running analyzePendingForm16s_ should skip already verified OBL-001 link
  const aiRuns2 = ctx.analyzePendingForm16s_();
  assert.strictEqual(aiRuns2.some(r => r.obligationId === 'OBL-001'), false, 'Already verified Drive link must be skipped');

  // Test handleSheetEdit on Form16_Verifications Col T -> Approved - Mark Received
  const verSheet = env.spreadsheet.getSheetByName('Form16_Verifications');
  const verRow = verSheet.getLastRow();
  verSheet.getRange(verRow, 20).setValue('Approved - Mark Received');
  ctx.handleSheetEdit({ range: verSheet.getRange(verRow, 20), oldValue: 'Pending Review' });
  assert.strictEqual(ctx.getObligationById('OBL-001').status, 'Received');

  // Test handleSheetEdit on Obligations Col G -> Filed (should send thank-you email!)
  const emailsBeforeFiled = env.sentEmails.length;
  const oblSheet = env.spreadsheet.getSheetByName('Obligations');
  oblSheet.getRange(2, 7).setValue('Filed');
  ctx.handleSheetEdit({ range: oblSheet.getRange(2, 7), oldValue: 'Received' });
  assert.strictEqual(env.sentEmails.length, emailsBeforeFiled + 1, 'Confirmation email must fire when status edited to Filed');

  // Test inbound plain-text STOP email reply from CL-004 (iyra.demo.client4@example.com)
  env.gmailThreads.push({
    _labels: [],
    addLabel(lbl) { this._labels.push(lbl.getName()); },
    getMessages() { return this._messages; },
    _matches(q) {
      return q.indexOf('-has:attachment') !== -1 && this._labels.indexOf('Iyra-Processed') === -1 && this._messages.some(m => m.getAttachments().length === 0);
    },
    _messages: [{
      getId: () => 'MSG_STOP_1',
      getSubject: () => 'Re: [Iyra Associates] Reminder',
      getFrom: () => 'iyra.demo.client4@example.com',
      getAttachments: () => [],
      getPlainBody: () => 'STOP\n\nOn Dec 12, 2026 Iyra Associates wrote:\n> reminder...'
    }]
  });
  const replyScan = ctx.checkInboundEmailReplies();
  assert.strictEqual(replyScan.autoOptOuts, 1, 'STOP reply should auto-opt-out client');
  assert.strictEqual(ctx.getClientById('CL-004').whatsappConsent, 'No');
  assert.strictEqual(ctx.getObligationById('OBL-005').status, 'Opted out');

  console.log('5. Testing MigrationService against synthetic messy legacy rows...');
  const rawSheet = env.spreadsheet.insertSheet('List 2023 to');
  const messyRows = [
    ['S.No', 'Cleint Year', 'D.O.B', 'Age', 'Name', 'Cleint Status', 'As per PAN', 'Mobile Number', 'Mail Id', 'Company', '2nd Company', 'PAN', 'Password', 'Form 16 2024', 'Filing Status', 'Fees', 'Form16 26', 'Status 26', 'Fees 26', '', 'Fess Received', ''],
    [1, '', '', '35*', 'DEMO CLIENT ONE', 'Active', '', '9999911111', '', 'Demo Tech', '', 'ABCDE1234F', '', 'Received', 'Filed', 2500, 'Received', 'Filed', 2500, 'Received', '', 'abcde1234f'],
    [1, '', '', '35*', 'Demo Two', '', '', '9999922222', '', 'Sample Corp', '', 'BCDEF2345G', '', 'below 7L', 'Pending-Low Income', '', '', '', '', '', '', ''],
    [1, '', '', '35*', 'Demo Three', '', '', '', '', '', '', 'CDEFG3456H', '', 'Received ITR-2', 'Filed', 8000, 'pass@1234', 'Filed', 2000, '', '', 'cdefg3456h01011985'],
    [1, '', '25-May-83', '43*', 'Demo Four', '', '', '', '', 'Mock Mfg', '', 'DEFGH4567J', '', 'Received-ITR 2', 'Filed', 2500, '', 'Received-ITR 1', '', '', '', ''],
    ['', '', '', '', '', '', '', '', '', '', '', 'EFGHJ5678K', '', '', '1186005', '2466735', '1280730*', '', '', '', '', ''],
    [1, '', '', '35*', 'Demo John Ref', '', '', '99999 33333', 'john.demo@example.com', 'Mock IT', 'SubVendor', 'FGHJK6789L', '', 'Received', 'Filed', '', '', '', '', '', '', ''],
    [1, '', '12/31/1989', '37*', 'Demo John Ref', '', 'JOHN DEMO PAN', '99999 33333', 'john.demo@example.com', 'Sample IT', 'SubVendor', 'FGHJK6789L', '', '', 'Filed', '', '', '', '', '', '', ''],
    [1, '', '', '35*', 'Demo-Spouse', '', '', 'ReferrerOne', '', '', '', 'GHJKL7890M', '', 'Follow', 'Follow', '', '', '', '', '', '', ''],
    [25, '', '', '', 'DEMO CLIENT FIVE', 'DEMO CLIENT FIVE', 'Spouse Reference', '', 'secret@1212', '', '', 'HJKLM8901N', '', 'Received', 'Filed', 3500, '', '', '', '', '', ''],
    [6, '', '', '35*', 'DEMO SIX', '', '', '', '', '', '', 'JKLMN9012P', '', '', '', '', '', 'Filed-E-Verify Pending', '', '', '', ''],
    [56, '', '', '', '', '', '', '', '', '', '', '', '', '1,516,192', '', '', '', '', '', '', '', '']
  ];
  rawSheet.getRange(1, 1, messyRows.length, 22).setValues(messyRows);

  const migRes = ctx.importLegacyItrSheet({ sourceSheetName: 'List 2023 to', dryRun: false, replaceExisting: true });
  assert.strictEqual(migRes.mergedDuplicates, 1, 'Duplicate PAN FGHJK6789L should merge into 1 client');
  assert.strictEqual(migRes.skippedRows, 1, 'Pure total row 56 should be skipped');
  assert.ok(migRes.strippedSensitiveCells >= 4, 'Passwords and PAN+DOB cells should be scrubbed');

  const migratedClients = ctx.getAllClients();
  // Verify secret@1212 was NOT imported as email, and pass@1234 was NOT imported anywhere
  const clientFive = migratedClients.find(c => c.name.includes('DEMO CLIENT FIVE'));
  assert.strictEqual(clientFive.email, '', 'Password in Mail Id must be scrubbed');
  assert.ok(clientFive.referredBy.includes('Spouse Reference'), 'Misplaced reference should move to Referred By');

  const demoSpouse = migratedClients.find(c => c.name === 'Demo-Spouse');
  assert.strictEqual(demoSpouse.mobile, '', 'Referrer name in Mobile must be scrubbed');
  assert.strictEqual(demoSpouse.referredBy, 'ReferrerOne', 'ReferrerOne should move to Referred By');

  const john = migratedClients.find(c => c.name === 'JOHN DEMO PAN');
  assert.ok(john, 'Should prefer As per PAN name when available');
  assert.strictEqual(john.mobile, '9999933333');

  const migratedObls = ctx.getAllObligations();
  const sixObl = migratedObls.find(o => o.clientId === migratedClients.find(c => c.name === 'DEMO SIX').clientId);
  assert.strictEqual(sixObl.status, 'E-verify pending');
  const twoObl = migratedObls.find(o => o.clientId === migratedClients.find(c => c.name === 'Demo Two').clientId);
  assert.strictEqual(twoObl.status, 'Not required');

  const restSheet = env.spreadsheet.getSheetByName('Clients_Restricted');
  assert.ok(restSheet.getLastRow() >= 8, 'PAN and DOB should be saved in Clients_Restricted');

  console.log('6. Testing createDailyTrigger() & runDailyWorkflow()...');
  const trigRes = ctx.createDailyTrigger();
  assert.strictEqual(trigRes.success, true);
  assert.ok(env.triggers.some(t => t.getHandlerFunction() === 'runDailyWorkflow'));
  assert.ok(env.triggers.some(t => t.getHandlerFunction() === 'handleSheetEdit'));

  ctx.setSettingValue('DRY_RUN_MODE', 'TRUE');
  const wfRes = ctx.runDailyWorkflow();
  assert.strictEqual(wfRes.errors.length, 0, 'Daily workflow must finish with 0 errors');

  console.log('7. Testing Gemini API provider routing & log redaction...');
  const mockKey = 'AIza' + 'SyMockGeminiKeyForTest12345';
  assert.strictEqual(ctx.sanitizeLogText_('bad key ' + mockKey), 'bad key [REDACTED_GEMINI_KEY]');
  env.scriptProps.GEMINI_API_KEY = mockKey;
  let capturedUrl = '';
  let capturedHeaders = null;
  let capturedBody = null;
  env.sandbox.UrlFetchApp.fetch = (url, opts) => {
    capturedUrl = url;
    capturedHeaders = opts.headers;
    capturedBody = JSON.parse(opts.payload);
    return {
      getResponseCode: () => 200,
      getContentText: () => JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                detected_intent: 'PROMISED_LATER',
                suggested_status: 'Reminded',
                suggested_next_reminder_date: '2026-12-20',
                suggested_staff_action: 'Follow up on Dec 20',
                confidence: 0.95,
                explanation: 'Gemini parsed reply.'
              })
            }]
          }
        }]
      })
    };
  };
  ctx.setSettingValue('AI_TEST_MODE', 'FALSE');
  ctx.setSettingValue('AI_PROVIDER', 'GEMINI');
  const gemCfg = ctx.resolveAiConfig_();
  assert.strictEqual(gemCfg.provider, 'GEMINI');
  assert.strictEqual(gemCfg.hasKey, true);
  const gemRes = ctx.callAiProvider_({
    systemPrompt: 'sys',
    userPrompt: 'usr',
    pdfBase64: 'JVBERi0=',
    responseMimeType: 'application/json'
  });
  assert.strictEqual(gemRes.ok, true);
  assert.ok(capturedUrl.includes('gemini-2.5-flash:generateContent'));
  assert.strictEqual(capturedHeaders['x-goog-api-key'], mockKey);
  assert.strictEqual(capturedBody.contents[0].parts[0].inline_data.mime_type, 'application/pdf');
  assert.strictEqual(capturedBody.generationConfig.responseMimeType, 'application/json');

  console.log('8. Testing WebApp UI endpoints (doGet, snapshot, inline status, reply, toggle)...');
  ctx.seedDemoData(true);
  ctx.setSettingValue('AI_TEST_MODE', 'TRUE');
  const htmlOut = ctx.doGet();
  assert.strictEqual(htmlOut._name, 'dashboard_ui');
  const snap = ctx.getWebDashboardData();
  assert.ok(snap.kpis.openCases > 0, 'Web dashboard should report open cases');
  assert.strictEqual(snap.pipelineByStage.length, 5, 'Should return 5 pipeline stages');
  assert.strictEqual(snap.weeklyReminders.length, 4, 'Should return 4 weekly buckets');
  const toggleRes = ctx.webToggleSetting('DRY_RUN_MODE', 'TRUE');
  assert.strictEqual(toggleRes.ok, true);
  assert.strictEqual(toggleRes.snapshot.meta.dryRunMode, true);
  const dryWeb = ctx.webRunDryRun();
  assert.strictEqual(dryWeb.ok, true);
  const statusWeb = ctx.webUpdateObligationStatus('OBL-001', 'Received');
  assert.strictEqual(statusWeb.ok, true);
  assert.strictEqual(ctx.getObligationById('OBL-001').status, 'Received');
  const replyWeb = ctx.webAnalyzeReply('I will send Form 16 next week.', 'OBL-004', 'Email');
  assert.strictEqual(replyWeb.ok, true);
  assert.ok(replyWeb.snapshot.pendingReplies.length >= 1, 'Pending AI reply should appear in review queue');

  console.log('\nALL TESTS PASSED SUCCESSFULLY!');
}

if (require.main === module) {
  runAllTests();
} else {
  module.exports = { createGasMocks, loadAppsScriptIntoContext };
}
