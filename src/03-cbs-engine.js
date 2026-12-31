/* Risu CBS (Curly Braced Syntax) parser, runtime evaluator, and Marinara {{#if}} compiler */

MRisu.isRisuTruthy = function isRisuTruthy(value) {
  if (value == null) return false;
  const s = String(value).trim().toLowerCase();
  return s !== "" && s !== "0" && s !== "false" && s !== "null" && s !== "undefined";
};

MRisu.toMarinaraVarName = function toMarinaraVarName(rawName) {
  let name = String(rawName || "").trim();
  if (!name) return "mrisu_var";
  name = name.replace(/[^A-Za-z0-9_]/g, "_");
  if (!/^[A-Za-z_]/.test(name)) {
    name = `_${name}`;
  }
  // Marinara reserves exact 21-char names for character ID references
  if (name.length === 21) {
    name = `mrisu_${name}`;
  }
  return name;
};

/** Find matching closing `}}` starting after the opening `{{` at `openPos`. */
function findMatchingMacroEnd(text, openPos) {
  let depth = 1;
  let i = openPos + 2;
  while (i < text.length - 1) {
    if (text[i] === "{" && text[i + 1] === "{") {
      depth += 1;
      i += 2;
    } else if (text[i] === "}" && text[i + 1] === "}") {
      depth -= 1;
      if (depth === 0) return i;
      i += 2;
    } else {
      i += 1;
    }
  }
  return -1;
}

/** Split macro inner content on `::` only at depth 0 of nested `{{...}}`. */
MRisu.splitCbsArgs = function splitCbsArgs(inner) {
  const parts = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === "{" && inner[i + 1] === "{") {
      depth += 1;
      i += 2;
    } else if (inner[i] === "}" && inner[i + 1] === "}") {
      if (depth > 0) depth -= 1;
      i += 2;
    } else if (depth === 0 && inner[i] === ":" && inner[i + 1] === ":") {
      parts.push(inner.slice(start, i));
      start = i + 2;
      i += 2;
    } else {
      i += 1;
    }
  }
  parts.push(inner.slice(start));
  return parts;
};

function parseBlockKind(inner) {
  const trimmed = inner.trim();
  if (/^#each\s+/i.test(trimmed)) {
    return { type: "open", kind: "each", header: trimmed.slice(5).trim() };
  }
  if (/^\/each\s*$/i.test(trimmed)) {
    return { type: "close", kind: "each" };
  }
  if (/^#when(?:\s+|::|$)/i.test(trimmed)) {
    const rest = trimmed.slice(5);
    return { type: "open", kind: "when", header: rest.startsWith("::") ? rest : rest.trim() };
  }
  if (/^\/when\s*$/i.test(trimmed)) {
    return { type: "close", kind: "when" };
  }
  if (/^#if\s+/i.test(trimmed)) {
    return { type: "open", kind: "if", header: trimmed.slice(3).trim() };
  }
  if (/^else\s+if\s+/i.test(trimmed)) {
    return { type: "elseif", header: trimmed.slice(7).trim() };
  }
  if (/^:?else\s*$/i.test(trimmed)) {
    return { type: "else" };
  }
  if (/^\/if\s*$/i.test(trimmed)) {
    return { type: "close", kind: "if" };
  }
  return null;
}

/** Parse text into balanced CBS AST nodes handling nested {{#when}} / {{#if}}. */
MRisu.parseCbsNodes = function parseCbsNodes(text) {
  const src = String(text || "");
  const root = { kind: "root", children: [] };
  const stack = [root];

  let cursor = 0;
  let pos = 0;
  const pushText = (end) => {
    if (end > cursor) {
      stack[stack.length - 1].children.push({ type: "text", value: src.slice(cursor, end) });
    }
  };

  while (pos < src.length) {
    const open = src.indexOf("{{", pos);
    if (open === -1) break;
    const close = findMatchingMacroEnd(src, open);
    if (close === -1) break;

    const inner = src.slice(open + 2, close);
    const block = parseBlockKind(inner);

    if (block) {
      pushText(open);
      cursor = close + 2;
      pos = cursor;

      if (block.type === "open") {
        const node = {
          type: "block",
          kind: block.kind,
          branches: [{ cond: block.header, children: [] }],
        };
        stack[stack.length - 1].children.push(node);
        stack.push(node.branches[0]);
        node._parentBlock = node;
        stack[stack.length - 1]._block = node;
      } else if (block.type === "elseif") {
        const top = stack[stack.length - 1];
        if (top && top._block && top._block.kind === "if") {
          const nextBranch = { cond: block.header, children: [], _block: top._block };
          top._block.branches.push(nextBranch);
          stack[stack.length - 1] = nextBranch;
        } else {
          top.children.push({ type: "text", value: src.slice(open, close + 2) });
        }
      } else if (block.type === "else") {
        const top = stack[stack.length - 1];
        if (top && top._block) {
          const elseBranch = { cond: null, children: [], _block: top._block };
          top._block.branches.push(elseBranch);
          stack[stack.length - 1] = elseBranch;
        } else {
          top.children.push({ type: "text", value: src.slice(open, close + 2) });
        }
      } else if (block.type === "close") {
        const top = stack[stack.length - 1];
        if (top && top._block && top._block.kind === block.kind && stack.length > 1) {
          stack.pop();
        } else {
          top.children.push({ type: "text", value: src.slice(open, close + 2) });
        }
      }
      continue;
    }

    pushText(open);
    stack[stack.length - 1].children.push({ type: "macro", raw: inner });
    cursor = close + 2;
    pos = cursor;
  }

  pushText(src.length);
  return root.children;
};

function readVarFromCtx(name, ctx) {
  const cleanName = String(name || "").trim();
  const vars = (ctx && ctx.vars) || {};
  if (Object.prototype.hasOwnProperty.call(vars, cleanName)) return String(vars[cleanName]);
  const safe = MRisu.toMarinaraVarName(cleanName);
  if (Object.prototype.hasOwnProperty.call(vars, safe)) return String(vars[safe]);
  return "null";
}

function tryParseJson(raw) {
  const s = String(raw ?? "").trim();
  if (!s || s === "null" || s === "undefined") return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

function stringifyCbsVal(val) {
  if (val === undefined || val === null) return "null";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function formatCbsTime(fmt) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const pattern = String(fmt || "YYYY-MM-DD HH:mm:ss");
  return pattern
    .replace(/YYYY/g, String(d.getFullYear()))
    .replace(/MM/g, pad(d.getMonth() + 1))
    .replace(/DD/g, pad(d.getDate()))
    .replace(/HH/g, pad(d.getHours()))
    .replace(/mm/g, pad(d.getMinutes()))
    .replace(/ss/g, pad(d.getSeconds()));
}

/** Safe recursive-descent math & boolean evaluator for Risu `{{? expr}}`. */
function evalQuestionExpr(expr) {
  const src = String(expr || "").trim();
  if (!src) return "0";
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["&&", "||", "==", "!=", "<=", ">="].includes(two)) {
      tokens.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%^()<>!".includes(ch)) {
      tokens.push({ t: ch === "(" || ch === ")" ? ch : "op", v: ch });
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let s = "";
      while (i < src.length && src[i] !== q) {
        if (src[i] === "\\" && i + 1 < src.length) {
          i += 1;
          s += src[i];
        } else {
          s += src[i];
        }
        i += 1;
      }
      if (i < src.length) i += 1;
      tokens.push({ t: "str", v: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i += 1;
      tokens.push({ t: "num", v: Number(src.slice(start, i)) });
      continue;
    }
    const start = i;
    while (i < src.length && !/[\s+\-*/%^()<>!&|=]/.test(src[i])) i += 1;
    if (start === i) {
      i += 1;
      continue;
    }
    tokens.push({ t: "id", v: src.slice(start, i) });
  }

  let idx = 0;
  let usedBoolOp = false;
  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  const toBool = (v) => (typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 && !Number.isNaN(v) : MRisu.isRisuTruthy(v));
  const toNumVal = (v) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : 0;
    if (typeof v === "boolean") return v ? 1 : 0;
    const n = Number(String(v ?? "").trim());
    return Number.isFinite(n) ? n : 0;
  };

  function parsePrimary() {
    const tok = peek();
    if (!tok) return 0;
    if (tok.t === "(") {
      consume();
      const val = parseOr();
      if (peek() && peek().t === ")") consume();
      return val;
    }
    if (tok.t === "num") { consume(); return tok.v; }
    if (tok.t === "str") { consume(); return tok.v; }
    if (tok.t === "id") {
      consume();
      if (tok.v === "true") return true;
      if (tok.v === "false") return false;
      return tok.v;
    }
    return 0;
  }

  function parseUnary() {
    const tok = peek();
    if (tok && tok.t === "op" && tok.v === "-") { consume(); return -toNumVal(parseUnary()); }
    if (tok && tok.t === "op" && tok.v === "+") { consume(); return +toNumVal(parseUnary()); }
    if (tok && tok.t === "op" && tok.v === "!") { consume(); usedBoolOp = true; return !toBool(parseUnary()); }
    return parsePrimary();
  }

  function parsePow() {
    let left = parseUnary();
    while (peek() && peek().t === "op" && peek().v === "^") {
      consume();
      left = Math.pow(toNumVal(left), toNumVal(parseUnary()));
    }
    return left;
  }

  function parseMul() {
    let left = parsePow();
    while (peek() && peek().t === "op" && ["*", "/", "%"].includes(peek().v)) {
      const op = consume().v;
      const right = toNumVal(parsePow());
      const l = toNumVal(left);
      if (op === "*") left = l * right;
      else if (op === "/") left = right === 0 ? 0 : l / right;
      else left = right === 0 ? 0 : l % right;
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
      const op = consume().v;
      const right = toNumVal(parseMul());
      const l = toNumVal(left);
      left = op === "+" ? l + right : l - right;
    }
    return left;
  }

  function parseCmp() {
    let left = parseAdd();
    while (peek() && peek().t === "op" && ["==", "!=", "<=", ">=", "<", ">"].includes(peek().v)) {
      const op = consume().v;
      const right = parseAdd();
      usedBoolOp = true;
      if (op === "==" || op === "!=") {
        const ln = Number(left);
        const rn = Number(right);
        const eq =
          String(left).trim() !== "" && String(right).trim() !== "" && Number.isFinite(ln) && Number.isFinite(rn)
            ? ln === rn
            : String(left).trim() === String(right).trim();
        left = op === "==" ? eq : !eq;
      } else if (op === "<=") left = toNumVal(left) <= toNumVal(right);
      else if (op === ">=") left = toNumVal(left) >= toNumVal(right);
      else if (op === "<") left = toNumVal(left) < toNumVal(right);
      else left = toNumVal(left) > toNumVal(right);
    }
    return left;
  }

  function parseAnd() {
    let left = parseCmp();
    while (peek() && peek().t === "op" && peek().v === "&&") {
      consume();
      usedBoolOp = true;
      const right = parseCmp();
      left = toBool(left) && toBool(right);
    }
    return left;
  }

  function parseOr() {
    let left = parseAnd();
    while (peek() && peek().t === "op" && peek().v === "||") {
      consume();
      usedBoolOp = true;
      const right = parseAnd();
      left = toBool(left) || toBool(right);
    }
    return left;
  }

  const result = parseOr();
  if (typeof result === "boolean" || usedBoolOp) return toBool(result) ? "1" : "0";
  if (typeof result === "number") return Number.isFinite(result) ? String(result) : "0";
  return String(result ?? "0");
}

function splitEachHeader(header) {
  const s = String(header || "").trim();
  // Match trailing identifier as slot name, respecting nested {{...}}
  let depth = 0;
  let lastSpace = -1;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === "{" && s[i + 1] === "{") { depth += 1; i += 1; }
    else if (s[i] === "}" && s[i + 1] === "}") { if (depth > 0) depth -= 1; i += 1; }
    else if (depth === 0 && /\s/.test(s[i])) {
      while (i + 1 < s.length && /\s/.test(s[i + 1])) i += 1;
      lastSpace = i;
    }
  }
  if (lastSpace === -1) return { listExpr: s, slotName: "item" };
  let listExpr = s.slice(0, lastSpace).trim();
  const slotName = s.slice(lastSpace + 1).trim();
  if (/\bas$/i.test(listExpr)) listExpr = listExpr.slice(0, -2).trim();
  return { listExpr, slotName: slotName || "item" };
}

function evalDice(expr) {
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(String(expr || "").trim());
  if (!m) return "0";
  const count = Math.min(100, Math.max(1, parseInt(m[1] || "1", 10)));
  const sides = Math.min(10000, Math.max(1, parseInt(m[2], 10)));
  const mod = m[3] ? parseInt(m[3], 10) : 0;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += 1 + Math.floor(Math.random() * sides);
  }
  return String(sum + mod);
}

/** Evaluate a Marinara-style {{#if expr}} condition string at runtime. */
function evalMarinaraIfExpr(expr, ctx) {
  const resolved = MRisu.evaluateCbs(String(expr || ""), ctx).trim();
  if (!resolved) return false;

  const tokens = [];
  let i = 0;
  while (i < resolved.length) {
    if (/\s/.test(resolved[i])) {
      i += 1;
      continue;
    }
    if (resolved[i] === "(" || resolved[i] === ")") {
      tokens.push({ t: resolved[i] });
      i += 1;
      continue;
    }
    if (resolved.slice(i, i + 2) === "&&" || resolved.slice(i, i + 2) === "||") {
      tokens.push({ t: resolved.slice(i, i + 2) });
      i += 2;
      continue;
    }
    if (resolved.slice(i, i + 2) === "==" || resolved.slice(i, i + 2) === "!=" || resolved.slice(i, i + 2) === ">=" || resolved.slice(i, i + 2) === "<=") {
      tokens.push({ t: resolved.slice(i, i + 2) });
      i += 2;
      continue;
    }
    if (resolved[i] === ">" || resolved[i] === "<" || resolved[i] === "=") {
      tokens.push({ t: resolved[i] === "=" ? "==" : resolved[i] });
      i += 1;
      continue;
    }
    if (resolved[i] === '"' || resolved[i] === "'") {
      const quote = resolved[i];
      i += 1;
      let val = "";
      while (i < resolved.length && resolved[i] !== quote) {
        if (resolved[i] === "\\" && i + 1 < resolved.length) {
          i += 1;
          val += resolved[i] === "n" ? "\n" : resolved[i];
        } else {
          val += resolved[i];
        }
        i += 1;
      }
      if (i < resolved.length) i += 1;
      tokens.push({ t: "str", v: val });
      continue;
    }
    const start = i;
    while (i < resolved.length && !/[\s()&|!=<>]/.test(resolved[i])) {
      i += 1;
    }
    const word = resolved.slice(start, i);
    const low = word.toLowerCase();
    if (low === "is" && resolved.slice(i).match(/^\s+not\b/i)) {
      const m = /^\s+not\b/i.exec(resolved.slice(i));
      i += m[0].length;
      tokens.push({ t: "!=" });
    } else if (low === "is") {
      tokens.push({ t: "==" });
    } else if (low === "not" && resolved.slice(i).match(/^\s+(contains|includes)\b/i)) {
      const m = /^\s+(contains|includes)\b/i.exec(resolved.slice(i));
      i += m[0].length;
      tokens.push({ t: "not contains" });
    } else if (low === "contains" || low === "includes") {
      tokens.push({ t: "contains" });
    } else {
      tokens.push({ t: "id", v: word });
    }
  }

  let idx = 0;
  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  function resolveOperand(tok) {
    if (!tok) return "";
    if (tok.t === "str") return tok.v;
    const raw = tok.v;
    if (raw.startsWith("var:") || raw.startsWith("var.")) {
      return readVarFromCtx(raw.slice(4), ctx);
    }
    const low = raw.toLowerCase();
    if (low === "char" || low === "character") return String((ctx && ctx.charName) || "");
    if (low === "user") return String((ctx && ctx.userName) || "");
    if (ctx && ctx.vars && (Object.prototype.hasOwnProperty.call(ctx.vars, raw) || Object.prototype.hasOwnProperty.call(ctx.vars, MRisu.toMarinaraVarName(raw)))) {
      return readVarFromCtx(raw, ctx);
    }
    return raw;
  }

  function cmpValues(l, op, r) {
    const ls = String(l);
    const rs = String(r);
    if (op === "contains") return ls.toLowerCase().includes(rs.toLowerCase());
    if (op === "not contains") return !ls.toLowerCase().includes(rs.toLowerCase());
    const ln = ls.trim() !== "" ? Number(ls) : NaN;
    const rn = rs.trim() !== "" ? Number(rs) : NaN;
    const bothNum = Number.isFinite(ln) && Number.isFinite(rn);
    if (op === "==") return bothNum ? ln === rn : ls.toLowerCase() === rs.toLowerCase();
    if (op === "!=") return bothNum ? ln !== rn : ls.toLowerCase() !== rs.toLowerCase();
    if (!bothNum) return false;
    if (op === ">") return ln > rn;
    if (op === "<") return ln < rn;
    if (op === ">=") return ln >= rn;
    if (op === "<=") return ln <= rn;
    return false;
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) return false;
    if (tok.t === "(") {
      consume();
      const val = parseOr();
      if (peek() && peek().t === ")") consume();
      return val;
    }
    const leftTok = consume();
    const leftVal = resolveOperand(leftTok);
    const next = peek();
    if (next && ["==", "!=", ">", "<", ">=", "<=", "contains", "not contains"].includes(next.t)) {
      const op = consume().t;
      const rightVal = resolveOperand(consume());
      return cmpValues(leftVal, op, rightVal);
    }
    return MRisu.isRisuTruthy(leftVal);
  }

  function parseAnd() {
    let val = parsePrimary();
    while (peek() && peek().t === "&&") {
      consume();
      const rhs = parsePrimary();
      val = val && rhs;
    }
    return val;
  }

  function parseOr() {
    let val = parseAnd();
    while (peek() && peek().t === "||") {
      consume();
      const rhs = parseAnd();
      val = val || rhs;
    }
    return val;
  }

  return parseOr();
}

function normalizeWhenHeader(header) {
  let h = String(header || "").trim();
  if (/^::keep::/i.test(h)) h = `::${h.slice(8)}`;
  else if (/^keep::/i.test(h)) h = h.slice(6);
  return h.trim();
}

function evalWhenHeader(header, ctx) {
  const h = normalizeWhenHeader(header);
  if (h.startsWith("::")) {
    const parts = MRisu.splitCbsArgs(h.slice(2));
    const head = (parts[0] || "").trim().toLowerCase();
    // Shorthand {{#when::toggle::KEY}} or {{#when::toggle::KEY::is::VAL}}
    if (head === "toggle") {
      const toggleKey = `toggle_${MRisu.evaluateCbs(parts[1] || "", ctx).trim()}`;
      const left = readVarFromCtx(toggleKey, ctx);
      if (parts.length <= 2) return MRisu.isRisuTruthy(left);
      const op = (parts[2] || "").trim().toLowerCase();
      const right = parts[3] != null ? MRisu.evaluateCbs(parts[3], ctx) : "";
      if (op === "is" || op === "equal" || op === "==") return left === right;
      if (op === "isnot" || op === "not" || op === "!=") return left !== right;
      return MRisu.isRisuTruthy(left);
    }
    // Support compound ::and:: / ::or:: inside legacy #when headers
    const evalParts = parts.map((p) => MRisu.evaluateCbs(p, ctx));
    const evalSimple = (triple) => {
      const lRaw = (triple[0] || "").trim();
      const op = (triple[1] || "").trim().toLowerCase();
      const rRaw = triple[2] != null ? triple[2] : "";
      const left =
        ctx && ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, lRaw) ? readVarFromCtx(lRaw, ctx) : lRaw;
      if (op === "is" || op === "equal" || op === "==") return left === rRaw;
      if (op === "isnot" || op === "not" || op === "!=") return left !== rRaw;
      return MRisu.isRisuTruthy(left);
    };
    const andIdx = evalParts.findIndex((p) => p.trim().toLowerCase() === "and");
    if (andIdx !== -1) {
      return evalSimple(evalParts.slice(0, andIdx)) && evalWhenHeader(`::${parts.slice(andIdx + 1).join("::")}`, ctx);
    }
    const orIdx = evalParts.findIndex((p) => p.trim().toLowerCase() === "or");
    if (orIdx !== -1) {
      return evalSimple(evalParts.slice(0, orIdx)) || evalWhenHeader(`::${parts.slice(orIdx + 1).join("::")}`, ctx);
    }
    return evalSimple(evalParts);
  }
  const val = MRisu.evaluateCbs(h, ctx);
  return MRisu.isRisuTruthy(val);
}

function evalMacro(raw, ctx) {
  const rawTrim = String(raw || "").trim();
  if (rawTrim.startsWith("//") || rawTrim.startsWith("/")) return "";
  if (rawTrim.startsWith("?")) {
    const exprText = rawTrim.slice(1).replace(/^::/, "").trim();
    const resolved = MRisu.evaluateCbs(exprText, ctx);
    return evalQuestionExpr(resolved);
  }

  const parts = MRisu.splitCbsArgs(raw);
  const name = (parts[0] || "").trim().toLowerCase();
  const args = parts.slice(1);

  if (name.startsWith("//") || name === "comment") return "";

  const allowWrite = Boolean(ctx && ctx.allowVarWrite === true);

  switch (name) {
    case "char":
    case "bot":
      return String((ctx && ctx.charName) || "");
    case "user":
      return String((ctx && ctx.userName) || "");
    case "newline":
    case "br":
    case "\\n":
      return "\n";
    case "blank":
    case "none":
    case "noop":
      return "";
    case "chat_index":
      return String((ctx && ctx.chatIndex != null) ? ctx.chatIndex : 0);
    case "lastmessageid":
      return String((ctx && ctx.lastMessageId != null) ? ctx.lastMessageId : 0);
    case "role":
      return String((ctx && ctx.role) || "char");
    case "slot": {
      const slotKey = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const slots = (ctx && ctx.slots) || {};
      return Object.prototype.hasOwnProperty.call(slots, slotKey) ? stringifyCbsVal(slots[slotKey]) : "null";
    }
    case "getglobalvar":
    case "getvar": {
      const key = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      return readVarFromCtx(key, ctx);
    }
    case "setvar": {
      const key = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const val = MRisu.evaluateCbs(args.slice(1).join("::"), ctx);
      if (!allowWrite) return `{{setvar::${key}::${val}}}`;
      if (ctx && ctx.vars && key) ctx.vars[key] = val;
      return "";
    }
    case "setdefaultvar": {
      const key = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const val = MRisu.evaluateCbs(args.slice(1).join("::"), ctx);
      if (!allowWrite) return `{{setdefaultvar::${key}::${val}}}`;
      if (ctx && ctx.vars && key) {
        const cur = readVarFromCtx(key, ctx);
        if (!cur || cur === "null") ctx.vars[key] = val;
      }
      return "";
    }
    case "addvar": {
      const key = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const delta = MRisu.evaluateCbs(args.slice(1).join("::"), ctx);
      if (!allowWrite) return `{{addvar::${key}::${delta}}}`;
      if (ctx && ctx.vars && key) {
        const cur = readVarFromCtx(key, ctx);
        const cn = Number(cur);
        const dn = Number(delta);
        ctx.vars[key] = Number.isFinite(cn) && Number.isFinite(dn) ? String(cn + dn) : cur + delta;
      }
      return "";
    }
    case "arr_set":
    case "dict_set":
    case "dict_nested_arr_push": {
      const evalArgs = args.map((a) => MRisu.evaluateCbs(a, ctx));
      return `{{${name}::${evalArgs.join("::")}}}`;
    }
    case "equal": {
      const a = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const b = MRisu.evaluateCbs(args[1] || "", ctx).trim();
      return a === b ? "1" : "0";
    }
    case "not_equal":
    case "notequal": {
      const a = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const b = MRisu.evaluateCbs(args[1] || "", ctx).trim();
      return a !== b ? "1" : "0";
    }
    case "not": {
      const a = MRisu.evaluateCbs(args[0] || "", ctx);
      return MRisu.isRisuTruthy(a) ? "0" : "1";
    }
    case "and": {
      for (const arg of args) {
        if (!MRisu.isRisuTruthy(MRisu.evaluateCbs(arg, ctx))) return "0";
      }
      return args.length > 0 ? "1" : "0";
    }
    case "or": {
      for (const arg of args) {
        if (MRisu.isRisuTruthy(MRisu.evaluateCbs(arg, ctx))) return "1";
      }
      return "0";
    }
    case "greater":
      return Number(MRisu.evaluateCbs(args[0] || "", ctx)) > Number(MRisu.evaluateCbs(args[1] || "", ctx)) ? "1" : "0";
    case "less":
      return Number(MRisu.evaluateCbs(args[0] || "", ctx)) < Number(MRisu.evaluateCbs(args[1] || "", ctx)) ? "1" : "0";
    case "greater_equal":
      return Number(MRisu.evaluateCbs(args[0] || "", ctx)) >= Number(MRisu.evaluateCbs(args[1] || "", ctx)) ? "1" : "0";
    case "less_equal":
      return Number(MRisu.evaluateCbs(args[0] || "", ctx)) <= Number(MRisu.evaluateCbs(args[1] || "", ctx)) ? "1" : "0";
    case "ifdef":
      return MRisu.isRisuTruthy(readVarFromCtx(MRisu.evaluateCbs(args[0] || "", ctx).trim(), ctx)) ? "1" : "0";
    case "ifndef":
      return MRisu.isRisuTruthy(readVarFromCtx(MRisu.evaluateCbs(args[0] || "", ctx).trim(), ctx)) ? "0" : "1";
    case "floor":
      return String(Math.floor(Number(MRisu.evaluateCbs(args[0] || "", ctx)) || 0));
    case "ceil":
      return String(Math.ceil(Number(MRisu.evaluateCbs(args[0] || "", ctx)) || 0));
    case "round":
      return String(Math.round(Number(MRisu.evaluateCbs(args[0] || "", ctx)) || 0));
    case "abs":
      return String(Math.abs(Number(MRisu.evaluateCbs(args[0] || "", ctx)) || 0));
    case "min":
      return String(Math.min(...args.map((a) => Number(MRisu.evaluateCbs(a, ctx)) || 0)));
    case "max":
      return String(Math.max(...args.map((a) => Number(MRisu.evaluateCbs(a, ctx)) || 0)));
    case "array":
    case "makearray": {
      const items = args.map((a) => MRisu.evaluateCbs(a, ctx));
      return JSON.stringify(items);
    }
    case "dict":
    case "makedict": {
      const obj = {};
      for (const arg of args) {
        const pair = MRisu.evaluateCbs(arg, ctx);
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        const k = pair.slice(0, eq).trim();
        const vRaw = pair.slice(eq + 1);
        const vTrim = vRaw.trim();
        if ((vTrim.startsWith("[") && vTrim.endsWith("]")) || (vTrim.startsWith("{") && vTrim.endsWith("}"))) {
          const parsed = tryParseJson(vTrim);
          obj[k] = parsed !== undefined ? parsed : vRaw;
        } else {
          obj[k] = vRaw;
        }
      }
      return JSON.stringify(obj);
    }
    case "array_element": {
      const arr = tryParseJson(MRisu.evaluateCbs(args[0] || "", ctx));
      const idx = Math.trunc(Number(MRisu.evaluateCbs(args[1] || "0", ctx)));
      if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) return "null";
      return stringifyCbsVal(arr[idx]);
    }
    case "array_length": {
      const arr = tryParseJson(MRisu.evaluateCbs(args[0] || "", ctx));
      return String(Array.isArray(arr) ? arr.length : 0);
    }
    case "dict_element": {
      const obj = tryParseJson(MRisu.evaluateCbs(args[0] || "", ctx));
      const key = MRisu.evaluateCbs(args[1] || "", ctx).trim();
      if (!obj || typeof obj !== "object" || Array.isArray(obj) || !Object.prototype.hasOwnProperty.call(obj, key)) {
        return "null";
      }
      return stringifyCbsVal(obj[key]);
    }
    case "range": {
      if (args.length >= 2) {
        const start = Math.trunc(Number(MRisu.evaluateCbs(args[0], ctx)) || 0);
        const end = Math.trunc(Number(MRisu.evaluateCbs(args[1], ctx)) || 0);
        const arr = [];
        for (let i = start; i < end && arr.length < 1000; i += 1) arr.push(i);
        return JSON.stringify(arr);
      }
      const n = Math.max(0, Math.min(1000, Math.trunc(Number(MRisu.evaluateCbs(args[0] || "0", ctx)) || 0)));
      return JSON.stringify(Array.from({ length: n }, (_, i) => i));
    }
    case "trim":
      return MRisu.evaluateCbs(args[0] || "", ctx).trim();
    case "lower":
      return MRisu.evaluateCbs(args[0] || "", ctx).toLowerCase();
    case "upper":
      return MRisu.evaluateCbs(args[0] || "", ctx).toUpperCase();
    case "contains": {
      const hay = MRisu.evaluateCbs(args[0] || "", ctx).toLowerCase();
      const needle = MRisu.evaluateCbs(args[1] || "", ctx).toLowerCase();
      return needle && hay.includes(needle) ? "1" : "0";
    }
    case "split": {
      const str = MRisu.evaluateCbs(args[0] || "", ctx);
      const sep = MRisu.evaluateCbs(args[1] || ",", ctx);
      return JSON.stringify(str.split(sep));
    }
    case "join": {
      const rawArr = MRisu.evaluateCbs(args[0] || "", ctx);
      const sep = MRisu.evaluateCbs(args[1] != null ? args[1] : ",", ctx);
      const arr = tryParseJson(rawArr);
      if (Array.isArray(arr)) return arr.map((x) => (x == null ? "" : String(x))).join(sep);
      return rawArr;
    }
    case "replace": {
      const str = MRisu.evaluateCbs(args[0] || "", ctx);
      const find = MRisu.evaluateCbs(args[1] || "", ctx);
      const rep = MRisu.evaluateCbs(args[2] || "", ctx);
      return find ? str.split(find).join(rep) : str;
    }
    case "time":
    case "date":
    case "isotime":
      return formatCbsTime(MRisu.evaluateCbs(args[0] || "", ctx));
    case "module_assetlist": {
      const ns = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const nsMap = (ctx && ctx.namespaceAssets) || {};
      const list = (ns && nsMap[ns]) || (ctx && ctx.assetKeys) || [];
      return JSON.stringify(Array.isArray(list) ? list : []);
    }
    case "button": {
      const label = MRisu.evaluateCbs(args[0] || "", ctx);
      const trigger = MRisu.evaluateCbs(args[1] || "", ctx).trim();
      const escAttr = (v) => String(v || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return `<button type="button" class="button mrisu-trigger-btn" risu-trigger="${escAttr(trigger)}">${escAttr(label)}</button>`;
    }
    case "random":
    case "pick": {
      if (args.length === 0) return String(Math.floor(Math.random() * 101));
      const idx = Math.floor(Math.random() * args.length);
      return MRisu.evaluateCbs(args[idx], ctx);
    }
    case "roll": {
      return evalDice(MRisu.evaluateCbs(args[0] || "", ctx));
    }
    case "raw": {
      const assetName = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      if (ctx && typeof ctx.resolveAssetUrl === "function") {
        return ctx.resolveAssetUrl(assetName) || "";
      }
      return "";
    }
    case "img":
    case "image": {
      const assetName = MRisu.evaluateCbs(args[0] || "", ctx).trim();
      const url = ctx && typeof ctx.resolveAssetUrl === "function" ? ctx.resolveAssetUrl(assetName) : "";
      if (!url) return "";
      return `<img src="${url.replace(/"/g, "&quot;")}" alt="${assetName.replace(/"/g, "&quot;")}">`;
    }
    default:
      return `{{${raw}}}`;
  }
}

function evalNodes(nodes, ctx) {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") {
      out += node.value;
    } else if (node.type === "macro") {
      out += evalMacro(node.raw, ctx);
    } else if (node.type === "block") {
      if (node.kind === "each") {
        const br = node.branches[0];
        const { listExpr, slotName } = splitEachHeader(br.cond);
        const rawList = MRisu.evaluateCbs(listExpr, ctx);
        const parsed = tryParseJson(rawList);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const scopedCtx = { ...ctx, slots: { ...(ctx && ctx.slots ? ctx.slots : {}), [slotName]: item } };
            out += evalNodes(br.children, scopedCtx);
          }
        }
        continue;
      }
      let matched = null;
      for (const br of node.branches) {
        if (br.cond === null) {
          matched = br;
          break;
        }
        const ok = node.kind === "when" ? evalWhenHeader(br.cond, ctx) : evalMarinaraIfExpr(br.cond, ctx);
        if (ok) {
          matched = br;
          break;
        }
      }
      if (matched) {
        out += evalNodes(matched.children, ctx);
      }
    }
  }
  return out;
}

MRisu.evaluateCbs = function evaluateCbs(text, ctx = {}) {
  const src = String(text || "");
  if (!src.includes("{{")) return src;
  const nodes = MRisu.parseCbsNodes(src);
  return evalNodes(nodes, ctx);
};

/* ===== Compiler: Risu CBS -> Marinara Native Macro / {{#if}} ===== */

function quoteMarinaraStr(value) {
  return `"${String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n")}"`;
}

function parseSingleValueExpr(raw) {
  const trimmed = String(raw || "").trim();
  const open = trimmed.indexOf("{{");
  if (open === 0) {
    const close = findMatchingMacroEnd(trimmed, 0);
    if (close === trimmed.length - 2) {
      const inner = trimmed.slice(2, close);
      const parts = MRisu.splitCbsArgs(inner);
      const name = (parts[0] || "").trim().toLowerCase();
      if (name === "getglobalvar" || name === "getvar") {
        const varKey = (parts[1] || "").trim();
        return { kind: "var", name: MRisu.toMarinaraVarName(varKey) };
      }
      if (name === "char" || name === "bot") return { kind: "keyword", name: "char" };
      if (name === "user") return { kind: "keyword", name: "user" };
    }
  }
  return { kind: "lit", value: trimmed };
}

function parseRisuCondAst(raw) {
  const trimmed = normalizeWhenHeader(raw);
  if (trimmed.startsWith("::")) {
    const parts = MRisu.splitCbsArgs(trimmed.slice(2));
    const head = (parts[0] || "").trim().toLowerCase();
    if (head === "toggle") {
      const varNode = { kind: "var", name: MRisu.toMarinaraVarName(`toggle_${(parts[1] || "").trim()}`) };
      if (parts.length <= 2) return { kind: "truthy", expr: varNode };
      const op = (parts[2] || "").trim().toLowerCase();
      const right = parseSingleValueExpr(parts[3] || "");
      if (op === "isnot" || op === "not" || op === "!=") return { kind: "cmp", op: "!=", left: varNode, right };
      return { kind: "cmp", op: "==", left: varNode, right };
    }
    const leftRaw = (parts[0] || "").trim();
    const left = leftRaw.startsWith("{{")
      ? parseSingleValueExpr(leftRaw)
      : { kind: "var", name: MRisu.toMarinaraVarName(leftRaw) };
    const op = (parts[1] || "").toLowerCase();
    const right = parseSingleValueExpr(parts[2] || "");
    if (op === "isnot" || op === "not" || op === "!=") return { kind: "cmp", op: "!=", left, right };
    return { kind: "cmp", op: "==", left, right };
  }

  const open = trimmed.indexOf("{{");
  if (open === 0) {
    const close = findMatchingMacroEnd(trimmed, 0);
    if (close === trimmed.length - 2) {
      const inner = trimmed.slice(2, close);
      const parts = MRisu.splitCbsArgs(inner);
      const name = (parts[0] || "").trim().toLowerCase();
      const args = parts.slice(1);

      if (name === "equal") {
        return { kind: "cmp", op: "==", left: parseSingleValueExpr(args[0]), right: parseSingleValueExpr(args[1]) };
      }
      if (name === "not_equal" || name === "notequal") {
        return { kind: "cmp", op: "!=", left: parseSingleValueExpr(args[0]), right: parseSingleValueExpr(args[1]) };
      }
      if (name === "greater") {
        return { kind: "cmp", op: ">", left: parseSingleValueExpr(args[0]), right: parseSingleValueExpr(args[1]) };
      }
      if (name === "less") {
        return { kind: "cmp", op: "<", left: parseSingleValueExpr(args[0]), right: parseSingleValueExpr(args[1]) };
      }
      if (name === "greater_equal") {
        return { kind: "cmp", op: ">=", left: parseSingleValueExpr(args[0]), right: parseSingleValueExpr(args[1]) };
      }
      if (name === "less_equal") {
        return { kind: "cmp", op: "<=", left: parseSingleValueExpr(args[0]), right: parseSingleValueExpr(args[1]) };
      }
      if (name === "not") {
        return { kind: "not", operand: parseRisuCondAst(args[0]) };
      }
      if (name === "and") {
        return { kind: "and", items: args.map(parseRisuCondAst) };
      }
      if (name === "or") {
        return { kind: "or", items: args.map(parseRisuCondAst) };
      }
      if (name === "getglobalvar" || name === "getvar") {
        return { kind: "truthy", expr: { kind: "var", name: MRisu.toMarinaraVarName(args[0] || "") } };
      }
      if (name === "ifdef") {
        return { kind: "truthy", expr: { kind: "var", name: MRisu.toMarinaraVarName(args[0] || "") } };
      }
      if (name === "ifndef") {
        return { kind: "not", operand: { kind: "truthy", expr: { kind: "var", name: MRisu.toMarinaraVarName(args[0] || "") } } };
      }
    }
  }

  return { kind: "truthy", expr: parseSingleValueExpr(trimmed) };
}

/** Eliminate unary NOT via De Morgan's Law because Marinara {{#if}} has no `!` operator. */
function pushNotInward(node) {
  if (node.kind !== "not") {
    if (node.kind === "and" || node.kind === "or") {
      return { kind: node.kind, items: node.items.map(pushNotInward) };
    }
    return node;
  }
  const inner = node.operand;
  if (inner.kind === "not") return pushNotInward(inner.operand);
  if (inner.kind === "and") {
    return { kind: "or", items: inner.items.map((x) => pushNotInward({ kind: "not", operand: x })) };
  }
  if (inner.kind === "or") {
    return { kind: "and", items: inner.items.map((x) => pushNotInward({ kind: "not", operand: x })) };
  }
  if (inner.kind === "cmp") {
    const flip = { "==": "!=", "!=": "==", ">": "<=", "<": ">=", ">=": "<", "<=": ">" };
    return { kind: "cmp", op: flip[inner.op] || "!=", left: inner.left, right: inner.right };
  }
  if (inner.kind === "truthy") {
    return { kind: "falsy", expr: inner.expr };
  }
  if (inner.kind === "falsy") {
    return { kind: "truthy", expr: inner.expr };
  }
  return node;
}

function emitValueExpr(expr) {
  if (expr.kind === "var") return `var:${expr.name}`;
  if (expr.kind === "keyword") return expr.name;
  return quoteMarinaraStr(expr.value);
}

function emitCondAst(node, needParens = false) {
  if (node.kind === "cmp") {
    return `${emitValueExpr(node.left)} ${node.op} ${emitValueExpr(node.right)}`;
  }
  if (node.kind === "truthy") {
    if (node.expr.kind === "var") {
      return `(${emitValueExpr(node.expr)} != "" && ${emitValueExpr(node.expr)} != "0" && ${emitValueExpr(node.expr)} != "false")`;
    }
    return MRisu.isRisuTruthy(node.expr.value) ? `"1" == "1"` : `"1" == "0"`;
  }
  if (node.kind === "falsy") {
    if (node.expr.kind === "var") {
      return `(${emitValueExpr(node.expr)} == "" || ${emitValueExpr(node.expr)} == "0" || ${emitValueExpr(node.expr)} == "false")`;
    }
    return MRisu.isRisuTruthy(node.expr.value) ? `"1" == "0"` : `"1" == "1"`;
  }
  if (node.kind === "and") {
    const body = node.items.map((x) => emitCondAst(x, x.kind === "or")).join(" && ");
    return needParens && node.items.length > 1 ? `(${body})` : body;
  }
  if (node.kind === "or") {
    const body = node.items.map((x) => emitCondAst(x, x.kind === "and")).join(" || ");
    return needParens && node.items.length > 1 ? `(${body})` : body;
  }
  return `"1" == "0"`;
}

function compileNodes(nodes) {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") {
      out += node.value;
    } else if (node.type === "macro") {
      const parts = MRisu.splitCbsArgs(node.raw);
      const name = (parts[0] || "").trim().toLowerCase();
      const args = parts.slice(1);
      if (name === "getglobalvar" || name === "getvar") {
        out += `{{getvar::${MRisu.toMarinaraVarName(args[0] || "")}}}`;
      } else if (name === "setvar") {
        out += `{{setvar::${MRisu.toMarinaraVarName(args[0] || "")}::${MRisu.compileCbsToMarinara(args[1] || "")}}}`;
      } else if (name === "addvar") {
        out += `{{addvar::${MRisu.toMarinaraVarName(args[0] || "")}::${MRisu.compileCbsToMarinara(args[1] || "")}}}`;
      } else if (name === "bot") {
        out += "{{char}}";
      } else if (name === "blank" || name === "none") {
        out += "";
      } else {
        out += `{{${node.raw}}}`;
      }
    } else if (node.type === "block") {
      if (node.kind === "when") {
        let blockOut = "";
        for (let i = 0; i < node.branches.length; i += 1) {
          const br = node.branches[i];
          const body = compileNodes(br.children);
          if (br.cond === null) {
            blockOut += `{{else}}${body}`;
          } else {
            const condAst = pushNotInward(parseRisuCondAst(br.cond));
            const condExpr = emitCondAst(condAst, false);
            blockOut += i === 0 ? `{{#if ${condExpr}}}${body}` : `{{else if ${condExpr}}}${body}`;
          }
        }
        out += `${blockOut}{{/if}}`;
      } else {
        let blockOut = "";
        for (let i = 0; i < node.branches.length; i += 1) {
          const br = node.branches[i];
          const body = compileNodes(br.children);
          if (br.cond === null) {
            blockOut += `{{else}}${body}`;
          } else {
            const condTrim = String(br.cond || "").trim();
            const condExpr = condTrim.startsWith("{{")
              ? emitCondAst(pushNotInward(parseRisuCondAst(condTrim)), false)
              : br.cond;
            blockOut += i === 0 ? `{{#if ${condExpr}}}${body}` : `{{else if ${condExpr}}}${body}`;
          }
        }
        out += `${blockOut}{{/if}}`;
      }
    }
  }
  return out;
}

MRisu.compileCbsToMarinara = function compileCbsToMarinara(text) {
  const src = String(text || "");
  if (!src.includes("{{")) return src;
  return compileNodes(MRisu.parseCbsNodes(src));
};
