/*
 * Gwella page checker: rules engine.
 * Plain script, no dependencies. Works in a browser (window.GwellaChecker)
 * and in Node (module.exports) when a DOM `document` is passed in options.
 * It tutors; it never changes the code it is given.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GwellaChecker = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '0.1.0';

  var SEV = {
    red: { rank: 0, emoji: '🔴', label: 'Blocks users' },
    orange: { rank: 1, emoji: '🟠', label: 'Breaks behaviour or layout' },
    yellow: { rank: 2, emoji: '🟡', label: 'Tidiness or good practice' }
  };

  /* ---------- Rule wording (why + hint are fixed; what is filled in per finding) ---------- */
  var RULES = {
    unclosed: { name: 'Tag not closed', sev: 'orange',
      why: 'Tags work like boxes. If one is left open, the browser guesses where it ends, and later content can land inside it.',
      hint: "Where should this box's contents finish?" },
    overlap: { name: 'Tags overlapping', sev: 'orange',
      why: 'Boxes must sit fully inside one another. The browser will rearrange overlaps, sometimes unexpectedly.',
      hint: 'Which box was opened last? Check when it closes.' },
    dupid: { name: 'Repeated ID', sev: 'orange',
      why: 'An ID is a unique name for one item. Links and scripts may find only the first.',
      hint: 'Are these really the same thing? Check what points to this name.' },
    idname: { name: "ID doesn't match content", sev: 'yellow',
      why: 'Misleading names make editing harder, and often show that code was copied and not updated.',
      hint: 'Compare the ID rule with this heading. What else uses the old name?' },
    aria: { name: 'ARIA points to nothing', sev: 'red',
      why: 'ARIA gives extra information to assistive technology, such as screen readers. A broken reference loses that information.',
      hint: "What is this control meant to be connected to? Look at that item's name." },
    label: { name: 'Label replaces visible text', sev: 'red',
      why: 'Screen readers announce the label instead, and voice control users may be unable to select what they see.',
      hint: 'Does this need a separate label? If so, how should it relate to the words on screen?' },
    css: { name: 'Unused CSS', sev: 'yellow',
      why: 'CSS controls appearance. Leftover rules add clutter and can affect things unexpectedly later.',
      hint: 'What was this meant to style? Check whether a script adds it later.' },
    click: { name: 'Clickable item without full support', sev: 'red',
      why: "Some people can't use it. You may have inherited this from an older pattern, but it still needs attention.",
      hint: 'Try using this page without a mouse. What happens here?' },
    heading: { name: 'Skipped heading level', sev: 'yellow',
      why: "Headings form the page's outline, which many people use to navigate.",
      hint: "Is this a section, or a subsection of the one above? Don't choose by size." },
    ref: { name: 'Link or reference points to nothing', sev: 'orange', extra: true,
      why: 'A link, control or script that points to a name nobody has goes nowhere, or fails without telling anyone.',
      hint: 'Is the name spelled the same in both places? Look at the item it should point to.' }
  };

  /* ---------- Small helpers ---------- */
  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘',
    ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', copy: '©' };

  function decode(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (m, e) {
      if (e.charAt(0) === '#') {
        var n = (e.charAt(1) === 'x' || e.charAt(1) === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return String.fromCodePoint(n); } catch (err) { return m; }
      }
      var v = ENT[e.toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  function lineIndex(text) {
    var starts = [0];
    for (var i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
    return function (pos) {
      var lo = 0, hi = starts.length - 1;
      while (lo < hi) {
        var mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= pos) lo = mid; else hi = mid - 1;
      }
      return lo + 1;
    };
  }

  function collapse(s) { return String(s).replace(/\s+/g, ' ').trim(); }

  /* Words of a piece of text, lowercase, accents folded (ŵ -> w), digits kept. */
  function tokens(text) {
    return decode(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .split(/[^a-z0-9]+/).filter(Boolean);
  }

  /* Normalise for the label-in-name comparison. */
  function normForLabel(s) {
    return decode(s).normalize('NFKC').toLowerCase()
      .replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"')
      .replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  }

  /* ---------- HTML reader (keeps line numbers, reports unclosed/overlapping tags) ---------- */
  var VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1 };
  var RAW = { script: 1, style: 1, textarea: 1, title: 1 };
  // HTML lets these end without a closing tag, so we never report them as "not closed".
  var OPTIONAL_END = { p: 1, li: 1, dt: 1, dd: 1, tr: 1, td: 1, th: 1, thead: 1, tbody: 1, tfoot: 1, option: 1, optgroup: 1, colgroup: 1 };
  var P_CLOSERS = {};
  'address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'
    .split(' ').forEach(function (t) { P_CLOSERS[t] = 1; });
  var INLINE = {};
  'a abbr b bdi bdo cite code data dfn em i kbd mark q s samp small span strong sub sup time u var'.split(' ').forEach(function (t) { INLINE[t] = 1; });

  var RE_ATTR_NAME = /[^\s"'<>\/=]+/y;
  var RE_UNQUOTED = /[^\s>]*/y;
  var RE_TAG_NAME = /[A-Za-z][^\s\/>]*/y;
  var RE_END_TAG = /<\/([A-Za-z][^\s>\/]*)[^>]*>?/y;

  function parseHtml(src) {
    var lineOf = lineIndex(src);
    var n = src.length;
    var rootNode = { type: 'root', tag: '#root', children: [], attrs: new Map(), line: 1, parent: null, start: 0 };
    var stack = [rootNode];
    var problems = [];
    var els = [];

    function top() { return stack[stack.length - 1]; }
    function pushText(s, pos) {
      if (s) top().children.push({ type: 'text', text: s, line: lineOf(pos), parent: top() });
    }
    function countEnds(tag, from) {
      var re = new RegExp('</' + tag + '(?=[\\s>/])', 'ig');
      re.lastIndex = from;
      var c = 0;
      while (re.exec(src)) c++;
      return c;
    }
    function closeImplied(tag) {
      var t = function () { return stack[stack.length - 1].tag; };
      if (P_CLOSERS[tag] && t() === 'p') stack.pop();
      if (tag === 'li' && t() === 'li') stack.pop();
      if ((tag === 'dt' || tag === 'dd') && (t() === 'dt' || t() === 'dd')) stack.pop();
      if ((tag === 'td' || tag === 'th') && (t() === 'td' || t() === 'th')) stack.pop();
      if (tag === 'tr') while (t() === 'td' || t() === 'th' || t() === 'tr') stack.pop();
      if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot')
        while (/^(td|th|tr|thead|tbody|tfoot)$/.test(t())) stack.pop();
      if (tag === 'option' && t() === 'option') stack.pop();
    }
    function endTag(name, pos, line) {
      var k = -1;
      for (var s = stack.length - 1; s > 0; s--) if (stack[s].tag === name) { k = s; break; }
      if (k < 0) { problems.push({ type: 'stray', tag: name, line: line }); return; }
      while (stack.length - 1 > k) {
        var t = top();
        if (OPTIONAL_END[t.tag]) { stack.pop(); continue; }
        var open = stack.filter(function (e) { return e.tag === t.tag; }).length;
        if (countEnds(t.tag, pos + 1) >= open) {
          // t gets its own closing tag later, so this is an overlap, not a missing close
          problems.push({ type: 'overlap', a: name, aLine: line, b: t.tag, bLine: t.line });
          stack.splice(k, 1);
          return;
        }
        problems.push({ type: 'unclosed', tag: t.tag, line: t.line });
        stack.pop();
      }
      stack.pop();
    }
    function startTag(i) {
      RE_TAG_NAME.lastIndex = i + 1;
      var nm = RE_TAG_NAME.exec(src);
      var tag = nm[0].toLowerCase();
      var j = i + 1 + nm[0].length;
      var attrs = new Map();
      var selfClose = false;
      for (;;) {
        while (j < n && /\s/.test(src.charAt(j))) j++;
        if (j >= n) break;
        var ch = src.charAt(j);
        if (ch === '>') { j++; break; }
        if (ch === '/') { if (src.charAt(j + 1) === '>') { selfClose = true; j += 2; break; } j++; continue; }
        RE_ATTR_NAME.lastIndex = j;
        var am = RE_ATTR_NAME.exec(src);
        if (!am) { j++; continue; }
        var name = am[0].toLowerCase();
        var aline = lineOf(j);
        j += am[0].length;
        while (j < n && /\s/.test(src.charAt(j))) j++;
        var value = '';
        if (src.charAt(j) === '=') {
          j++;
          while (j < n && /\s/.test(src.charAt(j))) j++;
          var q = src.charAt(j);
          if (q === '"' || q === "'") {
            var e = src.indexOf(q, j + 1);
            if (e < 0) { value = src.slice(j + 1); j = n; } else { value = src.slice(j + 1, e); j = e + 1; }
          } else {
            RE_UNQUOTED.lastIndex = j;
            value = RE_UNQUOTED.exec(src)[0];
            j += value.length;
          }
        }
        if (!attrs.has(name)) attrs.set(name, { value: decode(value), line: aline });
      }
      closeImplied(tag);
      var node = { type: 'el', tag: tag, attrs: attrs, line: lineOf(i), start: i, parent: top(), children: [] };
      top().children.push(node);
      els.push(node);
      if (VOID[tag] || selfClose) return j;
      if (RAW[tag]) {
        var re = new RegExp('</' + tag + '(?=[\\s>/])', 'ig');
        re.lastIndex = j;
        var mm = re.exec(src);
        if (!mm) { problems.push({ type: 'unclosed', tag: tag, line: node.line }); node.raw = src.slice(j); return n; }
        node.raw = src.slice(j, mm.index);
        var gt = src.indexOf('>', mm.index);
        return gt < 0 ? n : gt + 1;
      }
      stack.push(node);
      return j;
    }

    var i = 0;
    while (i < n) {
      var lt = src.indexOf('<', i);
      if (lt < 0) { pushText(src.slice(i), i); break; }
      if (lt > i) { pushText(src.slice(i, lt), i); i = lt; }
      if (src.startsWith('<!--', i)) { var ce = src.indexOf('-->', i + 4); i = ce < 0 ? n : ce + 3; continue; }
      var c = src.charAt(i + 1);
      if (c === '!' || c === '?') { var de = src.indexOf('>', i); i = de < 0 ? n : de + 1; continue; }
      if (c === '/' && /[A-Za-z]/.test(src.charAt(i + 2))) {
        RE_END_TAG.lastIndex = i;
        var m = RE_END_TAG.exec(src);
        endTag(m[1].toLowerCase(), i, lineOf(i));
        i += m[0].length;
        continue;
      }
      if (/[A-Za-z]/.test(c)) { i = startTag(i); continue; }
      pushText('<', i); i++;
    }
    for (var s = stack.length - 1; s > 0; s--) {
      if (!OPTIONAL_END[stack[s].tag]) problems.push({ type: 'unclosed', tag: stack[s].tag, line: stack[s].line });
    }
    return { root: rootNode, els: els, problems: problems };
  }

  /* ---------- Node helpers ---------- */
  function attr(n, name) { var a = n.attrs.get(name); return a ? a.value : null; }
  function hasAttr(n, name) { return n.attrs.has(name); }
  function classes(n) { return (attr(n, 'class') || '').split(/\s+/).filter(Boolean); }
  function isHeading(n) { return /^h[1-6]$/.test(n.tag); }

  function textOf(node, visibleOnly) {
    var out = '';
    (function rec(nd) {
      nd.children.forEach(function (c) {
        if (c.type === 'text') { out += c.text; return; }
        if (c.tag === 'script' || c.tag === 'style') return;
        if (visibleOnly) {
          if (attr(c, 'aria-hidden') === 'true' || hasAttr(c, 'hidden')) return;
          if (/(^|\s)(visually-hidden|sr-only)(\s|$)/.test(attr(c, 'class') || '')) return;
          if (c.tag === 'svg') return;
        }
        var block = !INLINE[c.tag];
        if (block) out += ' ';
        rec(c);
        if (block) out += ' ';
      });
    })(node);
    return collapse(decode(out));
  }

  function nativeInteractive(n) {
    if (n.tag === 'button' || n.tag === 'select' || n.tag === 'textarea' || n.tag === 'summary') return true;
    if (n.tag === 'input') return (attr(n, 'type') || '').toLowerCase() !== 'hidden';
    if ((n.tag === 'a' || n.tag === 'area') && hasAttr(n, 'href')) return true;
    return false;
  }

  /* ---------- CSS reader ---------- */
  function blankComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, function (m) { return m.replace(/[^\n]/g, ' '); }); }

  function stripWrapperTags(s, tag) {
    return s.replace(new RegExp('</?' + tag + '\\b[^>]*>', 'gi'), function (m) { return m.replace(/[^\n]/g, ' '); });
  }

  function splitTop(text, sep) {
    var out = [], depth = 0, start = 0, q = null;
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === sep && depth === 0) { out.push({ text: text.slice(start, i), offset: start }); start = i + 1; }
    }
    out.push({ text: text.slice(start), offset: start });
    return out;
  }

  function parseCss(raw) {
    var css = blankComments(stripWrapperTags(raw, 'style'));
    var lineOf = lineIndex(css);
    var rules = [];
    function block(start, end) {
      var i = start;
      while (i < end) {
        while (i < end && /\s/.test(css.charAt(i))) i++;
        if (i >= end) break;
        var j = i, q = null, depth = 0;
        while (j < end) {
          var c = css.charAt(j);
          if (q) { if (c === '\\') j++; else if (c === q) q = null; }
          else if (c === '"' || c === "'") q = c;
          else if (c === '(' || c === '[') depth++;
          else if (c === ')' || c === ']') depth--;
          else if (depth <= 0 && (c === '{' || c === ';')) break;
          j++;
        }
        if (j >= end) break;
        if (css.charAt(j) === ';') { i = j + 1; continue; }
        // find matching }
        var d = 1, k = j + 1, q2 = null;
        while (k < end && d > 0) {
          var ch = css.charAt(k);
          if (q2) { if (ch === '\\') k++; else if (ch === q2) q2 = null; }
          else if (ch === '"' || ch === "'") q2 = ch;
          else if (ch === '{') d++;
          else if (ch === '}') d--;
          k++;
        }
        var prelude = css.slice(i, j);
        if (prelude.charAt(0) === '@') {
          var nm = /^@([\w-]+)/.exec(prelude);
          if (nm && /^(media|supports|layer|container|document)$/i.test(nm[1])) block(j + 1, k - 1);
        } else {
          rules.push({ prelude: prelude, start: i, body: css.slice(j + 1, k - 1), lineOf: lineOf });
        }
        i = k;
      }
    }
    block(0, css.length);
    return rules.map(function (r) {
      return {
        selectors: splitTop(r.prelude, ',').map(function (s) {
          var lead = s.text.length - s.text.replace(/^\s+/, '').length;
          return { text: collapse(s.text), line: r.lineOf(r.start + s.offset + lead) };
        }).filter(function (s) { return s.text; }),
        body: r.body
      };
    });
  }

  var IGNORE_CLASSES = { show: 1, showing: 1, hiding: 1, collapsing: 1, collapsed: 1, active: 1, fade: 1 };

  /* Returns a selector we can test against the pasted content, or null if we should not judge it. */
  function prepSelector(sel) {
    if (/[&@]/.test(sel)) return null;
    if (/:root|:host/.test(sel)) return null;
    if (/(^|[\s>+~,(])(html|body)(?![\w-])/i.test(sel)) return null;
    var m, re = /\.([A-Za-z_-][\w-]*)/g;
    while ((m = re.exec(sel))) if (IGNORE_CLASSES[m[1]]) return null;
    var s = sel
      .replace(/::?(?:before|after|first-line|first-letter|selection|placeholder|marker|backdrop|file-selector-button|-webkit-[\w-]+|-moz-[\w-]+|-ms-[\w-]+)/gi, '')
      .replace(/:(?:hover|focus|focus-visible|focus-within|active|visited|link|any-link|target|disabled|enabled|checked|indeterminate|valid|invalid|required|optional|read-only|read-write|placeholder-shown|autofill)(?![\w-])/gi, '');
    s = s.trim();
    if (!s) return '*';
    if (/[>+~]\s*$/.test(s)) s += ' *';
    return s;
  }

  /* ---------- Script reader (small, pattern based, so it says "check this") ---------- */
  function stripJs(src) {
    var out = '', i = 0, n = src.length;
    while (i < n) {
      var c = src.charAt(i), d = src.charAt(i + 1);
      if (c === '/' && d === '/') { while (i < n && src.charAt(i) !== '\n') { out += ' '; i++; } continue; }
      if (c === '/' && d === '*') {
        var e = src.indexOf('*/', i + 2), end = e < 0 ? n : e + 2;
        out += src.slice(i, end).replace(/[^\n]/g, ' ');
        i = end; continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        var j = i + 1;
        while (j < n && src.charAt(j) !== c) { if (src.charAt(j) === '\\') j++; j++; }
        out += src.slice(i, j + 1);
        i = j + 1; continue;
      }
      out += c; i++;
    }
    return out;
  }

  function selFor(kind, arg) { return kind === 'getElementById' ? '[id="' + arg.replace(/"/g, '\\"') + '"]' : arg; }

  function analyseScript(js, wrap, domToNode) {
    var text = stripJs(js);
    var lineOf = lineIndex(js);
    var vars = new Map();
    var m, re;
    re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[\w$.]*?\.(getElementById|querySelectorAll|querySelector)\(\s*(['"`])([^'"`]+)\3\s*\)/g;
    while ((m = re.exec(text))) vars.set(m[1], selFor(m[2], m[4]));
    var lookups = [];
    re = /(getElementById|querySelectorAll|querySelector)\(\s*(['"`])([^'"`]*)\2\s*\)/g;
    while ((m = re.exec(text))) {
      if (m[3].indexOf('${') >= 0) continue;
      lookups.push({ kind: m[1], arg: m[3], index: m.index, line: lineOf(m.index) });
    }
    var clickEls = new Map();   // node -> line
    var keyEls = new Set();
    var keyDelegated = false;

    function resolve(index, before) {
      var idm = /([A-Za-z_$][\w$]*)\??\s*$/.exec(before);
      var name = idm ? idm[1] : '';
      if (name && vars.has(name)) return vars.get(name);
      if (/\)\s*$/.test(before)) {
        var cm = /(getElementById|querySelectorAll|querySelector)\(\s*(['"`])([^'"`]+)\2\s*\)\s*$/.exec(before);
        return cm ? selFor(cm[1], cm[3]) : null;
      }
      if (name === 'document' || name === 'window' || name === 'body') return null;
      var best = null;
      lookups.forEach(function (l) { if (l.index < index && index - l.index <= 500) best = l; });
      return best ? selFor(best.kind, best.arg) : null;
    }
    function bind(index, type) {
      var before = text.slice(Math.max(0, index - 400), index);
      var sel = resolve(index, before);
      var nodes = [];
      if (sel) {
        try {
          Array.prototype.forEach.call(wrap.querySelectorAll(sel), function (e) { var nd = domToNode.get(e); if (nd) nodes.push(nd); });
        } catch (err) { /* selector we cannot read */ }
      }
      if (type === 'click') nodes.forEach(function (nd) { if (!clickEls.has(nd)) clickEls.set(nd, lineOf(index)); });
      else if (nodes.length) nodes.forEach(function (nd) { keyEls.add(nd); });
      else keyDelegated = true;
    }
    var evRe = /\.addEventListener\(\s*(['"`])(click|keydown|keyup|keypress)\1|\.on\(\s*(['"`])(click|keydown|keyup|keypress)\3|\.on(click|keydown|keyup|keypress)\s*=/g;
    while ((m = evRe.exec(text))) {
      var ev = m[2] || m[4] || m[5];
      bind(m.index, ev === 'click' ? 'click' : 'key');
    }
    return { lookups: lookups, clickEls: clickEls, keyEls: keyEls, keyDelegated: keyDelegated };
  }

  /* ---------- Main ---------- */
  var RESERVED_PREFIXES = ['page-container', 'breadcrumb-nav', 'header-img', 'header-h1', 'table-of-contents', 'at-a-glance'];
  var COMPONENT_BY_CLASS = [['accordion', 'accordion'], ['data-icons-grid', 'icon-toggle'], ['nav-cards-grid', 'nav-cards'], ['cards-grid', 'resource-cards']];
  var PART_WORDS = { accordion: ['heading', 'collapse'], 'icon-toggle': ['content'], 'nav-cards': ['card'], 'resource-cards': ['card'] };
  var WIDGET_ROLES = { button: 1, link: 1, tab: 1, menuitem: 1, checkbox: 1, radio: 1, switch: 1, option: 1, treeitem: 1, menuitemcheckbox: 1, menuitemradio: 1 };
  var ID_REF_ATTRS = ['aria-controls', 'aria-labelledby', 'aria-describedby', 'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-errormessage'];

  function run(input, opts) {
    opts = opts || {};
    var doc = opts.document || (typeof document !== 'undefined' ? document : null);
    if (!doc) throw new Error('GwellaChecker needs a DOM document to match CSS selectors.');
    var norm = function (s) { return String(s || '').replace(/\r\n?/g, '\n'); };
    var style = norm(input.style), content = norm(input.content), script = norm(input.script);
    var boxText = { Style: style, Content: content, Script: script };
    var boxLines = {};
    Object.keys(boxText).forEach(function (k) { boxLines[k] = boxText[k].split('\n'); });
    var findings = [];

    function add(rule, key, box, line, what, confidence) {
      findings.push({ rule: rule, key: key, box: box, line: line, what: what, confidence: confidence || 'definite' });
    }
    function code(s) { return '`' + s + '`'; }

    var parsed = parseHtml(content);
    var els = parsed.els;

    /* 1 + 2: tags */
    parsed.problems.forEach(function (p) {
      if (p.type === 'unclosed')
        add('unclosed', p.tag, 'Content', p.line, 'The ' + code('<' + p.tag + '>') + ' opened on line ' + p.line + ' is never closed.');
      else if (p.type === 'overlap')
        add('overlap', p.a + '>' + p.b, 'Content', p.aLine,
          code('<' + p.a + '>') + ' closes before ' + code('<' + p.b + '>') + ', which was opened inside it.');
    });

    /* DOM copy of the content, so CSS selectors can be tested the way a browser would */
    var wrap = doc.createElement('div');
    var domToNode = new Map();
    (function build(node, parentDom) {
      node.children.forEach(function (c) {
        if (c.type === 'text') { parentDom.appendChild(doc.createTextNode(c.text)); return; }
        var e;
        try { e = doc.createElement(c.tag); } catch (err) { e = doc.createElement('span'); }
        c.attrs.forEach(function (a, name) { try { e.setAttribute(name, a.value); } catch (err) { /* odd attribute name */ } });
        domToNode.set(e, c);
        parentDom.appendChild(e);
        build(c, e);
      });
    })(parsed.root, wrap);

    /* ID bookkeeping */
    var byId = new Map();
    els.forEach(function (n) {
      var id = attr(n, 'id');
      if (id) { if (!byId.has(id)) byId.set(id, []); byId.get(id).push(n); }
    });
    var refsTo = new Map(); // id -> [nodes that point at it]
    function noteRef(id, node) { if (!refsTo.has(id)) refsTo.set(id, []); refsTo.get(id).push(node); }
    var anchorNames = new Set();
    els.forEach(function (n) { if (n.tag === 'a' && hasAttr(n, 'name')) anchorNames.add(attr(n, 'name')); });

    /* 3: repeated IDs */
    byId.forEach(function (nodes, id) {
      if (nodes.length > 1) {
        nodes.forEach(function (n) {
          add('dupid', id, 'Content', n.attrs.get('id').line, 'The ID ' + code(id) + ' appears ' + nodes.length + ' times.');
        });
      }
    });

    /* 5 + 10: references */
    els.forEach(function (n) {
      ID_REF_ATTRS.forEach(function (a) {
        var v = attr(n, a);
        if (v === null) return;
        v.split(/\s+/).filter(Boolean).forEach(function (id) {
          noteRef(id, n);
          if (!byId.has(id)) add('aria', a + '=' + id, 'Content', n.attrs.get(a).line, code(a) + ' refers to ' + code(id) + ', but nothing has that ID.');
        });
      });
      var href = attr(n, 'href');
      if (href && /^#[^\s#]+$/.test(href)) {
        var hid = href.slice(1);
        noteRef(hid, n);
        if (hid !== 'top' && !byId.has(hid) && !anchorNames.has(hid))
          add('ref', 'href=' + hid, 'Content', n.attrs.get('href').line, 'The link ' + code(href) + ' points to an ID that nothing has.');
      }
      ['data-bs-target', 'data-bs-parent', 'data-target'].forEach(function (a) {
        var v = attr(n, a);
        if (v && /^#[A-Za-z][\w-]*$/.test(v)) {
          noteRef(v.slice(1), n);
          if (!byId.has(v.slice(1))) add('ref', a + '=' + v.slice(1), 'Content', n.attrs.get(a).line, code(a) + ' points to ' + code(v) + ', but nothing has that ID.');
        }
      });
      if (n.tag === 'label' && attr(n, 'for')) {
        var fid = attr(n, 'for');
        if (!byId.has(fid)) add('ref', 'for=' + fid, 'Content', n.attrs.get('for').line, "The label's " + code('for') + ' points to ' + code(fid) + ', but nothing has that ID.');
      }
    });
    // string arguments in inline handlers, e.g. onclick="openAccordion(this, 'content-meetings')"
    var idFirstTokens = new Set();
    byId.forEach(function (_, id) { idFirstTokens.add(id.split('-')[0]); });
    els.forEach(function (n) {
      n.attrs.forEach(function (a, name) {
        if (name.indexOf('on') !== 0) return;
        var re = /(['"])([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\1/g, m;
        while ((m = re.exec(a.value))) {
          noteRef(m[2], n);
          if (!byId.has(m[2]) && idFirstTokens.has(m[2].split('-')[0]))
            add('ref', 'handler=' + m[2], 'Content', a.line, 'The ' + code(name) + ' handler mentions ' + code(m[2]) + ', which looks like an ID, but nothing has that ID.', 'check');
        }
      });
    });

    /* 6: label replaces visible text */
    els.forEach(function (n) {
      var role = (attr(n, 'role') || '').toLowerCase();
      var widget = (n.tag === 'a' && hasAttr(n, 'href')) || n.tag === 'button' || n.tag === 'summary' || WIDGET_ROLES[role] ||
        (n.tag === 'input' && /^(button|submit|reset)$/i.test(attr(n, 'type') || ''));
      if (!widget) return;
      var label = attr(n, 'aria-label');
      var lab = attr(n, 'aria-labelledby');
      var where = hasAttr(n, 'aria-label') ? n.attrs.get('aria-label').line : (hasAttr(n, 'aria-labelledby') ? n.attrs.get('aria-labelledby').line : n.line);
      if (!label && lab) {
        label = lab.split(/\s+/).map(function (id) { var t = byId.get(id); return t ? textOf(t[0], false) : ''; }).join(' ');
      }
      if (!label || !collapse(label)) return;
      var vis = textOf(n, true);
      if (!vis) return;
      if (normForLabel(label).indexOf(normForLabel(vis)) < 0)
        add('label', collapse(label) + '|' + vis, 'Content', where, 'The spoken label "' + collapse(label) + '" doesn\'t include the visible text "' + vis + '".');
    });

    /* 9: skipped heading levels */
    var headings = els.filter(isHeading);
    for (var h = 1; h < headings.length; h++) {
      var x = +headings[h - 1].tag.charAt(1), y = +headings[h].tag.charAt(1);
      if (y > x + 1) add('heading', x + '>' + y, 'Content', headings[h].line, 'A level ' + x + ' heading is followed by level ' + y + '.');
    }

    /* 4: ID naming (recommended, shown as "check this") */
    function isReserved(id) { return RESERVED_PREFIXES.some(function (p) { return id === p || id.indexOf(p + '-') === 0 || id.indexOf(p + '__') === 0; }); }
    function componentOf(n) {
      var cl = classes(n);
      for (var i = 0; i < COMPONENT_BY_CLASS.length; i++) if (cl.indexOf(COMPONENT_BY_CLASS[i][0]) >= 0) return COMPONENT_BY_CLASS[i][1];
      if (n.tag === 'table') return 'table';
      if (n.tag === 'figure') return 'figure';
      return null;
    }
    function nearestHeadingBefore(n) {
      var best = null;
      headings.forEach(function (hd) { if (hd.start < n.start) best = hd; });
      return best;
    }
    function firstHeadingInside(n) {
      var found = null;
      (function rec(nd) { nd.children.some(function (c) { if (c.type !== 'el') return false; if (isHeading(c)) { found = c; return true; } rec(c); return !!found; }); })(n);
      return found;
    }
    function looksRight(idTokens, headingTokens) {
      if (!headingTokens.length) return true;
      var t = idTokens.slice();
      if (t.length > 1 && /^\d+$/.test(t[t.length - 1])) t.pop();   // -2, -3 for repeats
      if (!t.length) return false;
      for (var i = 0; i < t.length; i++) if (t[i] !== headingTokens[i]) return false;
      return t.length >= Math.min(3, headingTokens.length);
    }
    function itemText(n, id) {
      if (isHeading(n)) return textOf(n, false);
      var lb = attr(n, 'aria-labelledby');
      if (lb) { var t = byId.get(lb.split(/\s+/)[0]); if (t) return textOf(t[0], false); }
      var refs = refsTo.get(id) || [];
      for (var i = 0; i < refs.length; i++) { var tx = textOf(refs[i], false); if (tx) return tx; }
      return '';
    }
    function containerFor(n, id) {
      for (var p = n.parent; p && p.type === 'el'; p = p.parent) {
        var pid = attr(p, 'id');
        if (pid && componentOf(p)) return { node: p, comp: componentOf(p), id: pid };
      }
      var refs = refsTo.get(id) || [];
      for (var i = 0; i < refs.length; i++)
        for (var q = refs[i].parent; q && q.type === 'el'; q = q.parent) {
          var qid = attr(q, 'id');
          if (qid && componentOf(q)) return { node: q, comp: componentOf(q), id: qid };
        }
      return null;
    }
    function idFinding(n, id, headingText, general) {
      var line = n.attrs.get('id').line;
      var what = general
        ? 'The ID ' + code(id) + " doesn't follow the recommended pattern for IDs."
        : 'The ID ' + code(id) + ' doesn\'t reflect the heading "' + headingText + '".';
      add('idname', id, 'Content', line, what, 'check');
    }
    byId.forEach(function (nodes, id) {
      var n = nodes[0];
      if (isReserved(id)) return;
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id)) { idFinding(n, id, '', true); return; }
      var idTokens = id.split('-');
      var comp = componentOf(n);
      if (n.tag === 'section') {
        var hd = firstHeadingInside(n);
        if (hd && !looksRight(idTokens, tokens(textOf(hd, false)))) idFinding(n, id, textOf(hd, false));
        return;
      }
      if (comp) {
        var ph = nearestHeadingBefore(n);
        var cw = comp.split('-');
        var okPrefix = idTokens.slice(0, cw.length).join('-') === comp;
        if (!okPrefix) { idFinding(n, id, '', true); return; }
        if (ph && !looksRight(idTokens.slice(cw.length), tokens(textOf(ph, false)))) idFinding(n, id, textOf(ph, false));
        return;
      }
      var cont = containerFor(n, id);
      if (cont) {
        var cp = cont.id + '-';
        if (id.indexOf(cp) !== 0) { idFinding(n, id, '', true); return; }
        var rest = id.slice(cp.length).split('-');
        var partWords = PART_WORDS[cont.comp] || [];
        if (partWords.indexOf(rest[0]) < 0) { idFinding(n, id, '', true); return; }
        var it = itemText(n, id);
        if (it && !looksRight(rest.slice(1), tokens(it))) idFinding(n, id, it);
      }
    });

    /* Script analysis (also used by rule 8) */
    var scriptSrc = stripWrapperTags(script, 'script');
    var sc = analyseScript(scriptSrc, wrap, domToNode);

    /* 10 (script side): the script looks for something that is not there */
    sc.lookups.forEach(function (l) {
      if (l.kind === 'getElementById') {
        if (!byId.has(l.arg)) add('ref', 'script-id=' + l.arg, 'Script', l.line, 'The script looks for the ID ' + code(l.arg) + ', but nothing has that ID.', 'check');
      } else if (l.arg) {
        var ps = prepSelector(l.arg);
        if (ps === null) return;
        try { if (!wrap.querySelector(ps)) add('ref', 'script-sel=' + l.arg, 'Script', l.line, 'The script looks for ' + code(l.arg) + ', but nothing in your content matches it.', 'check'); }
        catch (err) { /* unreadable selector */ }
      }
    });

    /* 7: unused CSS */
    var cssRules = parseCss(style);
    cssRules.forEach(function (r) {
      r.selectors.forEach(function (s) {
        var ps = prepSelector(s.text);
        if (ps === null) return;
        var hit;
        try { hit = wrap.querySelector(ps); } catch (err) { return; }
        if (!hit) add('css', s.text, 'Style', s.line, 'The style rule ' + code(s.text) + ' matches nothing in your content.');
      });
    });

    /* 8: clickable items without full support */
    var clickable = new Map(); // node -> {inline:bool, sources:[...]}
    function mark(nd, how, definite) {
      var e = clickable.get(nd) || { definite: false, how: [] };
      e.how.push(how);
      if (definite) e.definite = true;
      clickable.set(nd, e);
    }
    function ancestorInteractive(n) {
      for (var p = n.parent; p && p.type === 'el'; p = p.parent) {
        if (nativeInteractive(p) || hasAttr(p, 'onclick') || WIDGET_ROLES[(attr(p, 'role') || '').toLowerCase()]) return true;
      }
      return false;
    }
    function hasNativeInside(n) {
      var found = false;
      (function rec(nd) { nd.children.forEach(function (c) { if (c.type === 'el' && !found) { if (nativeInteractive(c)) found = true; else rec(c); } }); })(n);
      return found;
    }
    els.forEach(function (n) {
      if (nativeInteractive(n)) return;
      if (hasAttr(n, 'onclick')) mark(n, 'onclick', true);
      if (hasAttr(n, 'data-bs-toggle')) mark(n, 'data-bs-toggle', true);
    });
    sc.clickEls.forEach(function (line, nd) { if (!nativeInteractive(nd)) mark(nd, 'script', false); });
    cssRules.forEach(function (r) {
      if (!/cursor\s*:\s*pointer/i.test(r.body)) return;
      r.selectors.forEach(function (s) {
        var ps = prepSelector(s.text);
        if (ps === null) return;
        try {
          Array.prototype.forEach.call(wrap.querySelectorAll(ps), function (e) {
            var nd = domToNode.get(e);
            if (!nd || nativeInteractive(nd) || hasNativeInside(nd) || ancestorInteractive(nd)) return;
            mark(nd, 'css', false);
          });
        } catch (err) { /* unreadable selector */ }
      });
    });
    clickable.forEach(function (info, n) {
      var missing = [];
      var ti = parseInt(attr(n, 'tabindex'), 10);
      if (!(ti >= 0)) missing.push('keyboard access');
      if (!WIDGET_ROLES[(attr(n, 'role') || '').toLowerCase()]) missing.push('a stated role');
      var keyed = hasAttr(n, 'onkeydown') || hasAttr(n, 'onkeyup') || hasAttr(n, 'onkeypress') || sc.keyEls.has(n) || sc.keyDelegated;
      for (var p = n.parent; !keyed && p && p.type === 'el'; p = p.parent)
        if (hasAttr(p, 'onkeydown') || hasAttr(p, 'onkeyup') || hasAttr(p, 'onkeypress')) keyed = true;
      if (!keyed) missing.push('key press handling');
      if (!missing.length) return;
      var list = missing.length > 1 ? missing.slice(0, -1).join(', ') + ' and ' + missing[missing.length - 1] : missing[0];
      add('click', n.tag + '|' + missing.join('+') + '|' + (info.definite ? 'd' : 'c'), 'Content', n.line,
        'A ' + code('<' + n.tag + '>') + ' responds to clicks but is missing ' + list + '.', info.definite ? 'definite' : 'check');
    });

    /* ---------- Group, rank, return ---------- */
    var groups = new Map();
    findings.forEach(function (f) {
      var gid = f.rule + '|' + f.key;
      var g = groups.get(gid);
      var snippet = (boxLines[f.box][f.line - 1] || '').trim();
      if (snippet.length > 140) snippet = snippet.slice(0, 137) + '…';
      if (!g) {
        g = { id: gid, rule: f.rule, name: RULES[f.rule].name, sev: RULES[f.rule].sev, extra: !!RULES[f.rule].extra,
          confidence: f.confidence, what: f.what, why: RULES[f.rule].why, hint: RULES[f.rule].hint, locations: [] };
        groups.set(gid, g);
      }
      g.locations.push({ box: f.box, line: f.line, snippet: snippet });
    });
    var boxRank = { Style: 0, Content: 1, Script: 2 };
    var list = Array.from(groups.values());
    list.forEach(function (g) {
      g.locations.sort(function (a, b) { return boxRank[a.box] - boxRank[b.box] || a.line - b.line; });
    });
    list.sort(function (a, b) {
      return SEV[a.sev].rank - SEV[b.sev].rank ||
        (a.confidence === b.confidence ? 0 : (a.confidence === 'definite' ? -1 : 1)) ||
        boxRank[a.locations[0].box] - boxRank[b.locations[0].box] || a.locations[0].line - b.locations[0].line;
    });
    var counts = { red: 0, orange: 0, yellow: 0, total: list.length };
    list.forEach(function (g) { counts[g.sev]++; });
    return { version: VERSION, findings: list, counts: counts };
  }

  return { VERSION: VERSION, RULES: RULES, SEV: SEV, run: run, _parseHtml: parseHtml, _parseCss: parseCss, _tokens: tokens };
});
