'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const Checker = require('../site/checker.js');

const document = new JSDOM('<!doctype html><html><body></body></html>').window.document;
const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');
const run = (content, style = '', script = '') => Checker.run({ content, style, script }, { document });
const rules = (r) => r.findings.map((f) => f.rule);
const only = (r, rule) => r.findings.filter((f) => f.rule === rule);

test('trimmed template that follows the proposed conventions is quiet', () => {
  const r = run(fx('template-trimmed.html'), fx('template-trimmed.css'), fx('template-trimmed.js'));
  assert.deepStrictEqual(r.findings.map((f) => f.name + ': ' + f.what), []);
});

test('1 tag not closed, with the opening line', () => {
  const r = run('<div>\n<section>\n<p>hi</p>\n</div>');
  const f = only(r, 'unclosed');
  assert.strictEqual(f.length, 1);
  assert.match(f[0].what, /`<section>` opened on line 2/);
});

test('1 optional end tags (p, li) are not reported', () => {
  const r = run('<ul><li>one<li>two</ul><p>a<p>b');
  assert.deepStrictEqual(rules(r), []);
});

test('2 overlapping tags', () => {
  const r = run('<p><strong>bold <em>both</strong> italic</em></p>');
  const f = only(r, 'overlap');
  assert.strictEqual(f.length, 1);
  assert.match(f[0].what, /`<strong>` closes before `<em>`/);
  assert.strictEqual(only(r, 'unclosed').length, 0);
});

test('3 repeated ID lists every location in one group', () => {
  const r = run('<div id="a"></div>\n<div id="b"></div>\n<div id="a"></div>\n<div id="a"></div>');
  const f = only(r, 'dupid');
  assert.strictEqual(f.length, 1);
  assert.deepStrictEqual(f[0].locations.map((l) => l.line), [1, 3, 4]);
  assert.match(f[0].what, /appears 3 times/);
});

test('4 ID naming is a "check this" warning, not a definite error', () => {
  const r = run('<section id="nav-cards"><h2>Navigation Cards</h2></section><section id="Bad_Id"><h2>X</h2></section>');
  const f = only(r, 'idname');
  assert.strictEqual(f.length, 2);
  f.forEach((x) => assert.strictEqual(x.confidence, 'check'));
});

test('4 good section IDs (full, truncated, repeated, Welsh accents) are accepted', () => {
  const r = run(
    '<section id="professional-requirements"><h2>Professional requirements</h2></section>' +
    '<section id="how-to-apply-for-the-new"><h2>How to apply for the new starter scheme</h2></section>' +
    '<section id="wyl-y-dail-2"><h2>Ŵyl y Dail</h2></section>');
  assert.deepStrictEqual(only(r, 'idname'), []);
});

test('4 reserved shell IDs are ignored', () => {
  const r = run('<div id="page-container"><h1 id="header-h1">T</h1><nav id="table-of-contents"></nav></div>');
  assert.deepStrictEqual(only(r, 'idname'), []);
});

test('5 ARIA reference to a missing ID is red', () => {
  const r = run('<button aria-controls="nowhere">Open</button>');
  const f = only(r, 'aria');
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].sev, 'red');
  assert.match(f[0].what, /`aria-controls` refers to `nowhere`/);
});

test('6 label that drops the visible text', () => {
  const r = run('<a href="/x" aria-label="Learn about leadership">Apply now</a><a href="/y" aria-label="Apply now (opens in a new tab)">Apply now</a>');
  const f = only(r, 'label');
  assert.strictEqual(f.length, 1);
  assert.match(f[0].what, /"Learn about leadership" doesn't include the visible text "Apply now"/);
});

test('6 curly apostrophes and entities do not cause false alarms', () => {
  const r = run('<a href="/y" aria-label="Don’t apply now">Don&#39;t apply now</a>');
  assert.deepStrictEqual(only(r, 'label'), []);
});

test('7 unused CSS, with line number, ignoring states and Bootstrap runtime classes', () => {
  const css = '.used { color: red }\n.ghost { color: blue }\n.used:hover { color: green }\n.panel.show { display: block }\n';
  const r = run('<div class="used"></div>', css);
  const f = only(r, 'css');
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].locations[0].line, 2);
  assert.strictEqual(f[0].locations[0].box, 'Style');
});

test('8 clickable div with nothing is reported with all missing parts', () => {
  const r = run('<div onclick="go()">Go</div>');
  const f = only(r, 'click');
  assert.strictEqual(f.length, 1);
  assert.match(f[0].what, /missing keyboard access, a stated role and key press handling/);
  assert.strictEqual(f[0].confidence, 'definite');
});

test('8 fully supported adapted control is not flagged', () => {
  const r = run('<div onclick="go()" onkeydown="k(event)" tabindex="0" role="button">Go</div>');
  assert.deepStrictEqual(only(r, 'click'), []);
});

test('8 click added by script is a "check this"', () => {
  const r = run('<div id="tile">Go</div>', '', "document.getElementById('tile').addEventListener('click', go);");
  const f = only(r, 'click');
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].confidence, 'check');
});

test('9 skipped heading level', () => {
  const r = run('<h2>A</h2><h4>B</h4><h4>C</h4><h2>D</h2><h3>E</h3>');
  const f = only(r, 'heading');
  assert.strictEqual(f.length, 1);
  assert.match(f[0].what, /level 2 heading is followed by level 4/);
});

test('10 extra rule: dead links and script lookups', () => {
  const r = run('<a href="#missing">Go</a><div id="here"></div>', '', "document.getElementById('gone');");
  assert.strictEqual(only(r, 'ref').length, 2);
});

test('grouping and ranking: red before orange before yellow; repeats grouped', () => {
  const r = run('<h2>A</h2><h4>x</h4><h2>B</h2><h4>y</h4><div><button aria-controls="no">b</button>');
  assert.deepStrictEqual(r.findings.map((f) => f.sev), ['red', 'orange', 'yellow']);
  assert.strictEqual(only(r, 'heading')[0].locations.length, 2);
});

test('empty input finds nothing and does not throw', () => {
  assert.deepStrictEqual(run('').findings, []);
});
