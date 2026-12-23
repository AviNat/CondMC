/*
 * CondMC 0.3.0 - a multiple-choice question with a conditional second part.
 *   CondMC.show("divId", options)  ->  { element, getValues(), setValues(values), count, version }  or null
 *   CondMC.check(text, type)       ->  may the text be the answer of a field of this type (empty text: true)
 *   CondMC.score(mask, key, plus, minus) -> the score (%) of a checkbox selection
 *
 * 0.3.0 (2026-12-23): checkboxes in a follow (multiple selection), and feedback marks after submit.
 *   <div class="cm-check" data-key="0,2" data-plus="50" data-minus="50"> cm-option ... </div>
 *     data-key: the correct options (zero based); data-plus: % per correct option chosen (default 100 / their number);
 *     data-minus: % taken per wrong option chosen (default = data-plus). It gives TWO values:
 *       the selection: the sum of 2^k over the chosen options (options 0 and 2 -> 5); "" while none is chosen
 *       the score:     chosen correct * plus - chosen wrong * minus (may be below 0 or above 100: Moodle limits the grade)
 *     In Formulas 6 variables, option k is chosen when (mask & 2**k) > 0; in any version: fmod(floor(mask / 2**k), 2).
 *   A cm-mc may have data-key="2" (its correct option) for the marks.
 *   options.feedback: true -> after submit, every choice with a data-key gets marks: a chosen correct option a green
 *   tick, a chosen wrong option a red X, a correct option not chosen a green dotted frame. Fields get no marks.
 *
 * 0.2.0 (2026-12-23): a field may have a type, as a Formulas answer: data-type="number" | "numeric" |
 *   "numerical_formula" | "algebraic_formula" (short: "formula", "algebraic"), or options.type for every field.
 *   A text that does not fit gets a red frame and a message, and its value is "" (Moodle asks for an answer).
 *   The types are defined above check(). No type = no check, as in 0.1.0.
 *
 * The texts are HTML in the question text (so multilang spans and LaTeX work), marked with classes:
 *   <div id="cm-{mb}">
 *     <p>Is the statement always true? ...</p>
 *     <div class="cm-mc">                                  the first choice (one, not inside a follow)
 *       <div class="cm-option">Yes</div>                   2 or more options; ZERO based: the first option is 0, then 1, 2 ...
 *       <div class="cm-option">No</div>                    or data-v="..." for another value
 *     </div>
 *     <div class="cm-follow" data-on="1">                  shown only when option 1 (the second) is chosen ("1,2": 1 or 2)
 *       <p>Give an example:</p>                            any number of follows, for the same or other options
 *       \(x=\) <span class="cm-field"></span>              a field (data-size="5": its width in characters;
 *                                                          data-type="numeric": what it may hold, see 0.2.0)
 *       <div class="cm-mc"> <div class="cm-option">...</div> ... </div>    a second choice inside a follow
 *     </div>
 *   </div>
 *
 * The values, in this order: [the first choice, then every field and choice of every follow, in the page's order].
 *   Nothing chosen yet          every value ""                     (so Moodle asks for an answer)
 *   a shown field / choice      its text / the chosen value, or "" when still empty
 *   a hidden field / choice     options.fill (-1, as 0 is a first option)   (so Formulas gets every field)
 * Every number is zero based: the options' values, data-on, order and the follows in state.shown.
 *
 * options:
 *   values:     [v, ...] or function (i) { return value i }    the values saved earlier; the page is set from them
 *   submitted:  true = review: nothing can be changed
 *   onChange:   function (values, state)    after every change by the student (not on mount);
 *               state = { choice, shown: [the numbers of the follows shown, from 0] }
 *   fill:       the value of a hidden field (default -1); a hidden checkbox group gives it twice
 *   feedback:   true = after submit, marks on the options of the choices that have a data-key (0.3.0)
 *   type:       the type of every field without its own data-type (default: none, no check)
 *   lang:       "he" | "ar" | "en" - the language of the type messages (default: the page's lang, else Hebrew)
 *   order:      [1, 0, 2] or "1,0,2": the first choice's options in this order, ZERO based; a cm-mc may have data-order="1,0,2".
 *               From Formulas (a list is not written into the text): ord=shuffle([0,1,2]); ordS=join(",", ord[0], ord[1], ord[2]);
 *               then data-order="{ordS}" or order: "{ordS}". Any separator works. The values stay the options' own numbers.
 *
 * In a Formulas question: one part, as many answers as values; see README.md. Every answer of a part has the part's
 * type, so it must be the widest one the fields use (algebraic_formula if any field is algebraic); data-type only
 * checks what the student writes.
 */
(function (global) {
  "use strict";
  var VERSION = "0.3.0";
  if (global.CondMC && global.CondMC.version === VERSION) return;

  function all(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
  function inside(node, cls, stop) {
    for (var n = node.parentNode; n && n !== stop; n = n.parentNode) {
      if (n.classList && n.classList.contains(cls)) return true;
    }
    return false;
  }
  function nums(v) {
    if (v == null || v === "") return null;
    if (Array.isArray(v)) return v.map(Number);
    var m = String(v).match(/\d+/g);
    return m ? m.map(Number) : null;
  }
  function clean(s) { return String(s).replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/^\s+|\s+$/g, ""); }

  /*
   * The answer types of Formulas (0.2.0, the user's definitions 2026-12-23):
   *   number              one number: sign, decimal point, e for a power of 10 (-2.5, 3e4)
   *   numeric             numbers, + - * / ^ (or **) and brackets (3/4, 2^3+1, 2(3+1))
   *   numerical_formula   numeric + the functions sqrt sin cos tan log ln exp abs (with brackets) and pi
   *   algebraic_formula   numerical formula + any letter as a variable (2x+1, a*b^2); the question's variables
   *                       are not checked
   * Multiplication may be implicit (2x, 2(3+1), (a+1)(a-1)). "formula" and "algebraic" are short names.
   */
  var TYPES = { number: "number", numeric: "numeric", numerical_formula: "numerical_formula", formula: "numerical_formula",
    algebraic_formula: "algebraic_formula", algebraic: "algebraic_formula" };
  var FUNCS = ["sqrt", "sin", "cos", "tan", "log", "ln", "exp", "abs"];
  var NUM = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;

  /* the text as tokens: n number, c constant (pi), f function, v variable (one letter), or the sign itself; null = a stray character */
  function tokens(s) {
    var out = [], m;
    if (/[\d.]\s+[\d.]/.test(s)) return null;      /* "2 3" is not 23 */
    s = s.replace(/\s+/g, "");
    while (s) {
      if ((m = s.match(NUM))) { out.push("n"); s = s.slice(m[0].length); continue; }
      if (s.slice(0, 2) === "**") { out.push("^"); s = s.slice(2); continue; }
      var c = s.charAt(0);
      if ("+-*/^()".indexOf(c) !== -1) { out.push(c); s = s.slice(1); continue; }
      if (!/[A-Za-z]/.test(c)) return null;
      var f = FUNCS.filter(function (n) { return s.slice(0, n.length) === n; })[0];
      if (f) {
        if (s.charAt(f.length) !== "(") return null;     /* a function needs its brackets: sqrt(2) */
        out.push("f"); s = s.slice(f.length); continue;
      }
      if (s.slice(0, 2) === "pi") { out.push("c"); s = s.slice(2); continue; }
      out.push("v"); s = s.slice(1);
    }
    return out;
  }

  function parses(tk, fn, vars) {
    var i = 0;
    function peek() { return tk[i]; }
    function expr() {
      if (!term()) return false;
      while (peek() === "+" || peek() === "-") { i++; if (!term()) return false; }
      return true;
    }
    function term() {
      if (!unary()) return false;
      for (;;) {
        var p = peek();
        if (p === "*" || p === "/") { i++; if (!unary()) return false; }
        else if (p === "(" || p === "v" || p === "f" || p === "c") { if (!power()) return false; }   /* implicit: 2x, 2(3) */
        else return true;
      }
    }
    function unary() {
      if (peek() === "+" || peek() === "-") { i++; return unary(); }
      return power();
    }
    function power() {
      if (!primary()) return false;
      if (peek() === "^") { i++; return unary(); }
      return true;
    }
    function primary() {
      var p = peek();
      if (p === "n") { i++; return true; }
      if (p === "c") { i++; return fn; }
      if (p === "v") { i++; return vars; }
      if (p === "f") { if (!fn) return false; i++; }
      if (peek() === "(") {
        i++;
        if (!expr() || peek() !== ")") return false;
        i++;
        return true;
      }
      return false;
    }
    return expr() && i === tk.length;
  }

  /* CondMC.check(text, type): may this text be the answer of a field of this type? Empty text is true (not answered). */
  function check(text, type) {
    var t = TYPES[type];
    var s = clean(text);
    if (!t || s === "") return true;
    if (t === "number") return /^[+-]?\s*(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s);
    var tk = tokens(s);
    return !!tk && parses(tk, t !== "numeric", t === "algebraic_formula");
  }

  var TYPE_MSG = {
    he: { number: "יש לכתוב מספר בלבד", numeric: "מספרים ופעולות חשבון בלבד",
      numerical_formula: "ביטוי מספרי בלבד, ללא משתנים", algebraic_formula: "הביטוי אינו תקין" },
    /* Arabic: to be checked by a teacher */
    ar: { number: "يجب كتابة عدد فقط", numeric: "أعداد وعمليّات حسابيّة فقط",
      numerical_formula: "تعبير عدديّ فقط، بدون متغيّرات", algebraic_formula: "التعبير غير سليم" },
    en: { number: "Write a number only", numeric: "Numbers and + - * / ^ only",
      numerical_formula: "A numerical expression only, no variables", algebraic_formula: "The expression is not valid" }
  };

  var FB_MSG = {
    he: { right: "נכון", wrong: "שגוי", missed: "תשובה נכונה שלא נבחרה" },
    /* Arabic: to be checked by a teacher */
    ar: { right: "صحيح", wrong: "خطأ", missed: "إجابة صحيحة لم يتمّ اختيارها" },
    en: { right: "Correct", wrong: "Wrong", missed: "A correct option that was not chosen" }
  };

  /* the score (%) of a checkbox selection: mask = the sum of 2^k over the chosen options */
  function score(mask, key, plus, minus) {
    var s = 0;
    mask = Number(mask) || 0;
    for (var k = 0; mask > 0; k++, mask = Math.floor(mask / 2)) {
      if (mask % 2) s += key.indexOf(k) !== -1 ? plus : -minus;
    }
    return Math.round(s * 100) / 100;
  }

  /* one choice group (cm-mc: radio buttons, cm-check: checkboxes): its options, their values and the order shown */
  function group(mc, name, order) {
    var opts = all(mc, ".cm-option").filter(function (o) { return closestMc(o) === mc; });
    var check = mc.classList.contains("cm-check");
    var g = { el: mc, name: name, options: [], value: "", check: check, key: nums(mc.getAttribute("data-key")) };
    opts.forEach(function (o, k) {
      var v = o.getAttribute("data-v");
      g.options.push({ el: o, num: k, value: v == null || check ? k : (isNaN(Number(v)) ? v : Number(v)) });
    });
    if (g.key && !g.key.every(function (n) { return n < g.options.length; })) {
      throw new Error("data-key " + JSON.stringify(g.key) + " is not among the options 0.." + (g.options.length - 1));
    }
    if (check) {
      if (!g.key || !g.key.length) throw new Error("a cm-check needs data-key: its correct options, e.g. data-key=\"0,2\"");
      var p = Number(mc.getAttribute("data-plus")), m = Number(mc.getAttribute("data-minus"));
      g.plus = mc.getAttribute("data-plus") != null && isFinite(p) ? p : 100 / g.key.length;
      g.minus = mc.getAttribute("data-minus") != null && isFinite(m) ? m : g.plus;
    }
    order = order || nums(mc.getAttribute("data-order"));
    if (order) {
      /* zero based, like Formulas' shuffle([0,1,2]): order [2,0,1] shows the third option first */
      var ok = order.length === g.options.length && order.every(function (n) { return n >= 0 && n < g.options.length; }) &&
        order.filter(function (n, i) { return order.indexOf(n) === i; }).length === order.length;
      if (!ok) throw new Error("order " + JSON.stringify(order) + " is not a list of the numbers 0.." + (g.options.length - 1));
      order.forEach(function (n) { var o = g.options[n].el; o.parentNode.appendChild(o); });
    }
    return g;
  }
  function closestMc(node) {
    for (var n = node.parentNode; n; n = n.parentNode) {
      if (n.classList && (n.classList.contains("cm-mc") || n.classList.contains("cm-check"))) return n;
    }
    return null;
  }

  function parse(host, opt) {
    var tops = all(host, ".cm-mc").filter(function (m) { return !inside(m, "cm-follow", host); });
    if (tops.length !== 1) throw new Error("there must be one cm-mc outside the follows (found " + tops.length + ")");
    if (all(host, ".cm-check").some(function (m) { return !inside(m, "cm-follow", host); })) {
      throw new Error("a cm-check (checkboxes) must be inside a cm-follow");
    }
    var main = group(tops[0], host.id + "-0", nums(opt.order));
    if (main.options.length < 2) throw new Error("the first choice needs 2 or more cm-option");
    var groups = 1, follows = [], items = [];
    all(host, ".cm-follow").forEach(function (f, k) {
      if (inside(f, "cm-follow", host)) throw new Error("a cm-follow inside a cm-follow is not supported");
      var on = nums(f.getAttribute("data-on"));
      if (!on || !on.every(function (n) { return n >= 0 && n < main.options.length; })) {
        throw new Error("follow " + k + ": data-on must hold option numbers 0.." + (main.options.length - 1));
      }
      var F = { el: f, num: k, on: on, display: f.style.display, items: [] };
      all(f, ".cm-field, .cm-mc, .cm-check").forEach(function (e) {
        var it;
        if (e.classList.contains("cm-mc") || e.classList.contains("cm-check")) {
          it = { kind: "mc", g: group(e, host.id + "-" + (groups++)) };
          it.slots = it.g.check ? 2 : 1;    /* checkboxes: the selection and the score */
          if (it.g.options.length < 2) throw new Error("follow " + F.num + ": a choice needs 2 or more cm-option");
        } else {
          var type = e.getAttribute("data-type") || opt.type || "";
          if (type && !TYPES[type]) {
            throw new Error("follow " + F.num + ': data-type "' + type + '" is not number, numeric, numerical_formula or algebraic_formula');
          }
          it = { kind: "field", el: e, type: TYPES[type] || "", slots: 1 };
        }
        F.items.push(it);
        items.push(it);
      });
      follows.push(F);
    });
    return { main: main, follows: follows, items: items };
  }

  function show(id, opt) {
    opt = opt || {};
    var host = typeof id === "string" ? document.getElementById(id) : id;
    if (!host) { console.error("CondMC: no element with the id " + id); return null; }
    var P;
    try { P = parse(host, opt); } catch (err) {
      console.error("CondMC (" + host.id + "): " + err.message);
      var msg = document.createElement("div");
      msg.style.cssText = "color:#d93025;direction:ltr;text-align:left;font-family:monospace;";
      msg.textContent = "CondMC: " + err.message;
      host.insertBefore(msg, host.firstChild);
      return null;
    }
    var ro = !!opt.submitted, fill = opt.fill === undefined ? -1 : opt.fill;
    var lang = String(opt.lang || (document.documentElement && document.documentElement.lang) || "he").slice(0, 2).toLowerCase();
    var msgs = TYPE_MSG[lang] || TYPE_MSG.en;

    /* a field whose text does not fit its type: a red frame and a message; its value is "" (Moodle asks for an answer) */
    function mark(it) {
      var bad = !!it.type && !check(it.input.value, it.type);
      it.bad = bad;
      it.input.style.borderColor = bad ? "#d93025" : "#8a8f98";
      it.input.style.boxShadow = bad ? "0 0 0 1px #d93025" : "none";
      if (bad) {
        it.input.setAttribute("aria-invalid", "true");
        it.input.title = msgs[it.type];
        it.msg.textContent = msgs[it.type];
        it.msg.style.display = "";
      } else {
        it.input.removeAttribute("aria-invalid");
        it.input.removeAttribute("title");
        it.msg.style.display = "none";
      }
    }

    /* the radio buttons */
    function drawGroup(g, onPick) {
      g.el.setAttribute("role", g.check ? "group" : "radiogroup");
      g.options.forEach(function (o) {
        var r = document.createElement("input");
        r.type = g.check ? "checkbox" : "radio";
        r.name = g.name;          /* one name per group: the arrow keys move inside it */
        r.style.cssText = "margin:0 0 0 0.5em;margin-inline:0 0.5em;vertical-align:middle;";
        r.disabled = ro;
        o.radio = r;
        o.el.insertBefore(r, o.el.firstChild);
        o.el.style.padding = "0.2em 0.3em";
        if (ro) return;
        o.el.style.cursor = "pointer";
        if (g.check) {
          /* a click on the text toggles the box; a click on the box toggles it by itself */
          o.el.addEventListener("click", function (ev) { if (ev.target !== r) r.checked = !r.checked; onPick(o); });
          return;
        }
        o.el.addEventListener("click", function () { onPick(o); });
        r.addEventListener("change", function () { if (r.checked) onPick(o); });
      });
    }
    function maskOf(g) {
      var m = 0;
      g.options.forEach(function (o) { if (o.radio.checked) m += Math.pow(2, o.num); });
      return m;
    }
    function setGroup(g, v) {
      g.value = "";
      if (g.check) {
        var m = v === "" || v == null ? 0 : Math.max(0, Math.floor(Number(v)) || 0);
        g.options.forEach(function (o) { o.radio.checked = Math.floor(m / Math.pow(2, o.num)) % 2 === 1; });
        g.value = maskOf(g) || "";
        return;
      }
      g.options.forEach(function (o) {
        o.radio.checked = v !== "" && v != null && String(o.value) === String(v);
        if (o.radio.checked) g.value = o.value;
      });
    }

    /* after submit: a chosen correct option gets a green tick, a chosen wrong one a red X, a correct one not chosen a dotted frame */
    function marks(g) {
      if (!g.key) return;
      var fb = FB_MSG[lang] || FB_MSG.en;
      g.options.forEach(function (o) {
        var right = g.key.indexOf(o.num) !== -1, chosen = o.radio.checked;
        if (chosen) {
          var s = document.createElement("span");
          s.className = "cm-mark";
          s.textContent = right ? "✔" : "✘";
          s.title = right ? fb.right : fb.wrong;
          s.setAttribute("aria-label", s.title);
          s.style.cssText = "font-weight:bold;margin:0 0.4em;color:" + (right ? "#188038" : "#d93025") + ";";
          o.el.appendChild(s);
        } else if (right) {
          o.el.style.outline = "2px dotted #188038";
          o.el.style.outlineOffset = "1px";
          o.el.style.borderRadius = "4px";
          o.el.style.width = "fit-content";       /* the frame around the option, not the whole line */
          o.el.title = fb.missed;
        }
      });
    }
    drawGroup(P.main, function (o) {
      if (String(P.main.value) === String(o.value)) { o.radio.checked = true; return; }
      setGroup(P.main, o.value);
      update(true);
      commit();
    });

    /* the fields and the second choices */
    P.items.forEach(function (it) {
      if (it.kind === "mc") {
        drawGroup(it.g, function (o) {
          if (it.g.check) { it.g.value = maskOf(it.g) || ""; commit(); return; }
          if (String(it.g.value) === String(o.value)) { o.radio.checked = true; return; }
          setGroup(it.g, o.value);
          commit();
        });
        return;
      }
      var size = Number(it.el.getAttribute("data-size")) || 5;
      var inp = document.createElement("input");
      inp.type = "text";
      inp.setAttribute("autocomplete", "off");
      inp.setAttribute("dir", "ltr");
      var lab = it.el.getAttribute("data-label");
      if (lab) inp.setAttribute("aria-label", lab);
      inp.style.cssText = "width:" + (size + 1) + "ch;font:inherit;text-align:center;direction:ltr;padding:1px 4px;margin:0 0.2em;" +
        "border:1px solid #8a8f98;border-radius:4px;vertical-align:baseline;" + (ro ? "background:#f1f3f4;color:#202124;" : "");
      inp.readOnly = ro;
      it.el.textContent = "";
      it.el.appendChild(inp);
      it.input = inp;
      /* the message, small and red, right after the field (in the page's direction) */
      var msg = document.createElement("span");
      msg.style.cssText = "display:none;color:#d93025;font-size:0.8em;margin:0 0.3em;";
      msg.setAttribute("aria-live", "polite");
      it.el.appendChild(msg);
      it.msg = msg;
      if (it.type) inp.setAttribute("inputmode", it.type === "number" ? "decimal" : "text");
      if (ro) return;
      inp.addEventListener("input", function () { mark(it); commit(); });
      /* Enter must not submit the quiz */
      inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") ev.preventDefault(); });
    });

    function shown(F) { return P.main.value !== "" && F.on.some(function (n) { return String(P.main.options[n].value) === String(P.main.value); }); }

    /* show the follows of the choice; a follow that is hidden is emptied, as it would be after a reload */
    function update(clearHidden) {
      P.follows.forEach(function (F) {
        var on = shown(F), was = F.el.style.display !== "none";
        F.el.style.display = on ? F.display : "none";
        if (!on && clearHidden) F.items.forEach(function (it) { if (it.kind === "mc") setGroup(it.g, ""); else { it.input.value = ""; mark(it); } });
        if (on && !was && global.MathJax && global.MathJax.Hub && global.MathJax.Hub.Queue) {
          global.MathJax.Hub.Queue(["Rerender", global.MathJax.Hub, F.el]);
        }
      });
    }

    function values() {
      var out = [P.main.value];
      P.follows.forEach(function (F) {
        var on = shown(F);
        F.items.forEach(function (it) {
          var v;
          if (P.main.value === "") v = "";
          else if (!on) v = fill;
          else if (it.kind === "field") v = it.bad ? "" : clean(it.input.value);
          else v = it.g.value;
          out.push(v);
          /* checkboxes: the score after the selection */
          if (it.slots === 2) out.push(v === "" || !on ? v : score(v, it.g.key, it.g.plus, it.g.minus));
        });
      });
      return out;
    }
    function state() {
      return { choice: P.main.value, shown: P.follows.filter(shown).map(function (F) { return F.num; }) };
    }
    function commit() {
      if (typeof opt.onChange === "function") opt.onChange(values(), state());
    }

    function setValues(src) {
      var get = typeof src === "function" ? src : function (i) { return src ? src[i] : ""; };
      var v0 = get(0);
      setGroup(P.main, v0 == null ? "" : v0);
      update(true);
      var i = 1;
      P.follows.forEach(function (F) {
        var on = shown(F);
        F.items.forEach(function (it) {
          var v = get(i);
          i += it.slots;           /* a checkbox group's score is computed again, not read */
          if (!on) return;
          v = v == null ? "" : v;
          if (it.kind === "mc") setGroup(it.g, v);
          else { it.input.value = v; mark(it); }
        });
      });
    }
    setValues(opt.values);
    if (ro && opt.feedback && P.main.value !== "") {
      marks(P.main);
      P.follows.forEach(function (F) {
        if (shown(F)) F.items.forEach(function (it) { if (it.kind === "mc") marks(it.g); });
      });
    }

    return {
      version: VERSION,
      element: host,
      count: 1 + P.items.reduce(function (n, it) { return n + it.slots; }, 0),
      getValues: values,
      getState: state,
      setValues: setValues
    };
  }

  var api = { version: VERSION, show: show, check: check, score: score };
  global.CondMC = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
