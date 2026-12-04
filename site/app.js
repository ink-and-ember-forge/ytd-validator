(function () {
  'use strict';
  var C = window.GwellaChecker;
  var $ = function (id) { return document.getElementById(id); };
  var live = $('live');
  var previous = null;   // { groups: Map(id -> {name, count}) } from the last check
  var last = null;       // last result, used by the report

  $('ver').textContent = 'v' + C.VERSION;

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // `backticks` in rule wording become <code>
  function fmt(s) { return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>'); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function today() {
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function limitsHtml() {
    return '<div class="limits"><h3>What this check can&rsquo;t tell you</h3><ul>' +
      '<li>Whether a label is helpful, or whether the page is structured in a way that makes sense.</li>' +
      '<li>Clicks added by a script can be missed, or flagged when harmless. Those findings say &ldquo;Check this&rdquo;.</li>' +
      '<li>Style rules for <code>body</code>, <code>html</code> and Bootstrap&rsquo;s own state classes (such as <code>show</code> and <code>collapsing</code>) are not judged.</li>' +
      '<li>ID names are a recommendation, so those findings are warnings to check.</li>' +
      '<li>Still needed: try the page with a keyboard only, and read it as a visitor would.</li>' +
      '</ul></div>';
  }

  function locHtml(g) {
    var items = g.locations.map(function (l) {
      return '<li><span class="ln">' + esc(l.box) + ', line ' + l.line + '</span>' +
        (l.snippet ? ' <code>' + esc(l.snippet) + '</code>' : '') + '</li>';
    });
    if (items.length <= 3) return '<ul class="locs">' + items.join('') + '</ul>';
    return '<ul class="locs">' + items.slice(0, 3).join('') + '</ul>' +
      '<details class="more"><summary>Show all ' + items.length + ' places</summary><ul class="locs">' + items.join('') + '</ul></details>';
  }

  function findingHtml(g, idx, isNew) {
    var sev = C.SEV[g.sev];
    var count = g.locations.length > 1 ? ' <span class="badge extra">' + g.locations.length + ' places</span>' : '';
    return '<article class="finding ' + g.sev + '">' +
      '<div class="fh"><span aria-hidden="true">' + sev.emoji + '</span>' +
      '<h3>' + esc(g.name) + '</h3>' +
      '<span class="visually-hidden">Severity: ' + esc(sev.label) + '.</span>' +
      (g.confidence === 'check' ? '<span class="badge check">Check this</span>' : '') +
      (g.extra ? '<span class="badge extra">Extra rule</span>' : '') +
      (isNew ? '<span class="badge new">New</span>' : '') + count + '</div>' +
      locHtml(g) +
      '<dl><dt>What</dt><dd>' + fmt(g.what) + '</dd><dt>Why</dt><dd>' + esc(g.why) + '</dd></dl>' +
      '<button type="button" class="hint-btn" aria-expanded="false" aria-controls="hint-' + idx + '">Show hint</button>' +
      '<p class="hint" id="hint-' + idx + '" hidden><strong>Hint:</strong> ' + esc(g.hint) + '</p>' +
      '</article>';
  }

  function summaryHtml(res) {
    if (!res.counts.total) {
      return '<p class="none">No automated issues found.</p>' +
        '<p>That is not the same as the page being right. The checker looks for a limited set of problems.</p>';
    }
    var c = res.counts;
    return '<ul class="summary">' +
      '<li class="pill">' + plural(c.total, 'finding', 'findings') + '</li>' +
      (c.red ? '<li class="pill">🔴 ' + c.red + ' blocks users</li>' : '') +
      (c.orange ? '<li class="pill">🟠 ' + c.orange + ' breaks behaviour or layout</li>' : '') +
      (c.yellow ? '<li class="pill">🟡 ' + c.yellow + ' tidiness or good practice</li>' : '') +
      '</ul>';
  }

  function diffHtml(res, prev) {
    if (!prev) return { html: '', isNew: function () { return false; } };
    var now = new Map();
    res.findings.forEach(function (g) { now.set(g.id, g); });
    var cleared = [], fresh = [], changed = [];
    prev.groups.forEach(function (p, id) {
      if (!now.has(id)) cleared.push(p);
      else if (now.get(id).locations.length !== p.count)
        changed.push(p.name + ': ' + p.count + ' → ' + now.get(id).locations.length + ' places');
    });
    now.forEach(function (g, id) { if (!prev.groups.has(id)) fresh.push(g); });
    var list = function (arr, f) { return arr.length ? '<ul>' + arr.map(function (x) { return '<li>' + f(x) + '</li>'; }).join('') + '</ul>' : ''; };
    var html = '<div class="diff"><h3>Since your last check</h3>' +
      '<p><strong>Cleared:</strong> ' + cleared.length + ' &nbsp; <strong>New:</strong> ' + fresh.length +
      ' &nbsp; <strong>Still there:</strong> ' + (res.findings.length - fresh.length) + '</p>' +
      (cleared.length ? '<p>Cleared</p>' + list(cleared, function (p) { return esc(p.name) + ' ' + fmt(p.what); }) : '') +
      (fresh.length ? '<p>New</p>' + list(fresh, function (g) { return esc(g.name) + ' ' + fmt(g.what); }) : '') +
      (changed.length ? '<p>Changed</p>' + list(changed, esc) : '') + '</div>';
    return { html: html, isNew: function (g) { return !prev.groups.has(g.id); } };
  }

  function check() {
    var input = { style: $('box-style').value, content: $('box-content').value, script: $('box-script').value };
    if (!input.style.trim() && !input.content.trim() && !input.script.trim()) {
      live.innerHTML = '<p class="empty">Nothing to check yet. Paste your code into the boxes above.</p>';
      return;
    }
    var res;
    try { res = C.run(input); }
    catch (e) {
      live.innerHTML = '<p class="none" style="background:#fdecea;border-color:#e6a8a3;color:#b3261e">The checker hit a problem reading this code, so it could not finish. Nothing was changed. Details: ' + esc(e.message) + '</p>';
      return;
    }
    var d = diffHtml(res, previous);
    var body = summaryHtml(res) + d.html;
    res.findings.forEach(function (g, i) { body += findingHtml(g, i, d.isNew(g)); });
    live.innerHTML = body + limitsHtml();
    previous = { groups: new Map() };
    res.findings.forEach(function (g) { previous.groups.set(g.id, { name: g.name, what: g.what, count: g.locations.length }); });
    last = res;
    $('download').disabled = false;
    $('check').textContent = 'Re-check';
    $('results').focus();
  }

  function reportHtml() {
    var name = $('page-name').value.trim() || 'Untitled page';
    var by = $('checked-by').value.trim();
    var res = last;
    var rows = res.findings.map(function (g) {
      var sev = C.SEV[g.sev];
      return '<section class="f ' + g.sev + '"><h3>' + sev.emoji + ' ' + esc(g.name) +
        (g.confidence === 'check' ? ' <small>(check this)</small>' : '') + '</h3>' +
        '<ul>' + g.locations.map(function (l) { return '<li><b>' + esc(l.box) + ', line ' + l.line + '</b>' + (l.snippet ? ' <code>' + esc(l.snippet) + '</code>' : '') + '</li>'; }).join('') + '</ul>' +
        '<p><b>What:</b> ' + fmt(g.what) + '</p><p><b>Why:</b> ' + esc(g.why) + '</p>' +
        '<details><summary>Hint</summary><p>' + esc(g.hint) + '</p></details></section>';
    }).join('');
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc(name) + ' – page check report</title>' +
      '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#1b2430}' +
      'code{background:#eef1f4;padding:0 4px;border-radius:3px;font-size:.9em}.f{border:1px solid #cfd7e0;border-left:6px solid #c9a400;border-radius:8px;padding:8px 14px;margin:12px 0}' +
      '.f.red{border-left-color:#b3261e}.f.orange{border-left-color:#a14a00}h3{margin:4px 0}dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px}dt{font-weight:700}dd{margin:0}small{font-weight:400}</style></head><body>' +
      '<h1>Page check report</h1><dl><dt>Page</dt><dd>' + esc(name) + '</dd><dt>Date</dt><dd>' + today() + '</dd>' +
      '<dt>Checker</dt><dd>Gwella page checker v' + C.VERSION + '</dd>' +
      (by ? '<dt>Checked by</dt><dd>' + esc(by) + '</dd>' : '') + '</dl>' +
      '<h2>Findings</h2>' +
      (res.counts.total
        ? '<p>' + plural(res.counts.total, 'finding', 'findings') + ': ' + res.counts.red + ' 🔴, ' + res.counts.orange + ' 🟠, ' + res.counts.yellow + ' 🟡.</p>' + rows
        : '<p><b>No automated issues found.</b> This does not mean the page is right. A keyboard test and a read-through are still needed.</p>') +
      '<p><small>The checker covers a limited set of problems and cannot judge whether labels are helpful or content is well structured.</small></p></body></html>';
  }

  function download() {
    if (!last) return;
    var name = ($('page-name').value.trim() || 'page').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
    var blob = new Blob([reportHtml()], { type: 'text/html' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name + '-check-' + today() + '.html';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function clearAll() {
    ['box-style', 'box-content', 'box-script'].forEach(function (id) { $(id).value = ''; });
    previous = null; last = null;
    $('download').disabled = true;
    $('check').textContent = 'Check my code';
    live.innerHTML = '<p class="empty">Paste your code above and choose <strong>Check my code</strong>.</p>';
  }

  $('check').addEventListener('click', check);
  $('download').addEventListener('click', download);
  $('clear').addEventListener('click', clearAll);
  live.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.hint-btn');
    if (!b) return;
    var p = $(b.getAttribute('aria-controls'));
    var open = b.getAttribute('aria-expanded') === 'true';
    b.setAttribute('aria-expanded', String(!open));
    p.hidden = open;
    b.textContent = open ? 'Show hint' : 'Hide hint';
  });
})();
