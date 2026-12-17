const http = require('http');
const fs = require('fs');
const path = require('path');
const { createGasMocks, loadAppsScriptIntoContext } = require('./run_tests');

const PORT = process.env.PORT || 3000;
const DASH_HTML = path.resolve(__dirname, '../AppsScript/dashboard_ui.html');

const env = createGasMocks();
loadAppsScriptIntoContext(env.sandbox);
const ctx = env.sandbox;

ctx.setupIyraSystem();
ctx.seedDemoData(true);
ctx.setSettingValue('AI_TEST_MODE', 'TRUE');
ctx.setSettingValue('DRY_RUN_MODE', 'TRUE');
ctx.setSettingValue('DEMO_SAFE_MODE', 'TRUE');

// Pre-seed one realistic Form 16 verification + reply suggestion so Review Queue is immediately interactive
ctx.analyzeForm16('OBL-002', {
  fileName: 'Form16_Demo.pdf',
  textContentForTest: 'Form 16 Part A Financial Year: 2026-27 Assessment Year: 2027-28 Employee Name: Priya Nair Employer Name: Sample FinServe Ltd TAN: BLRS12345F Gross Salary: 1450000 Total TDS: 132000 Part B'
});
ctx.analyzeClientReply('I will send Form 16 next week.', 'OBL-004', 'Email');

const GAS_BRIDGE_SHIM = `
<script>
(function () {
  if (typeof window.google !== 'undefined' && window.google.script && window.google.script.run) return;
  function makeRunner(onOk, onErr) {
    return new Proxy({}, {
      get: function (_, fnName) {
        if (fnName === 'withSuccessHandler') {
          return function (cb) { return makeRunner(cb, onErr); };
        }
        if (fnName === 'withFailureHandler') {
          return function (cb) { return makeRunner(onOk, cb); };
        }
        return function () {
          var args = Array.prototype.slice.call(arguments);
          fetch('/api/call', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fn: fnName, args: args })
          })
          .then(function (r) { return r.json(); })
          .then(function (data) {
            if (data.error) {
              if (onErr) onErr(new Error(data.error));
            } else if (onOk) {
              onOk(data.result);
            }
          })
          .catch(function (err) {
            if (onErr) onErr(err);
          });
        };
      }
    });
  }
  window.google = {
    script: {
      get run() { return makeRunner(null, null); }
    }
  };
})();
</script>
`;

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    let html = fs.readFileSync(DASH_HTML, 'utf8');
    html = html.replace('</head>', GAS_BRIDGE_SHIM + '\n</head>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  if (req.method === 'POST' && req.url === '/api/call') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const fn = ctx[parsed.fn];
        if (typeof fn !== 'function') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unknown function: ' + parsed.fn }));
          return;
        }
        const result = fn.apply(ctx, Array.isArray(parsed.args) ? parsed.args : []);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err && err.message ? err.message : String(err) }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Iyra Demo Local Server running at http://localhost:' + PORT);
});
