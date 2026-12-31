/* Runtime bridge: fetch interceptor, backgroundHTML style injector, and React-safe display renderer */

const MRISU_ALLOWED_TAGS = new Set([
  "div",
  "span",
  "p",
  "br",
  "hr",
  "img",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "small",
  "sub",
  "sup",
  "code",
  "pre",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "details",
  "summary",
  "section",
  "header",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "form",
  "input",
  "label",
  "select",
  "option",
  "textarea",
  "button",
  "svg",
  "g",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "filter",
  "fegaussianblur",
  "femerge",
  "femergenode",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
]);

const MRISU_ALLOWED_ATTRS = new Set([
  "class", "id", "for", "name", "value", "type", "checked", "selected", "disabled",
  "placeholder", "alt", "title", "open", "colspan", "rowspan", "loading", "decoding",
  "risu-trigger", "risu-form", "rows", "cols", "min", "max", "step",
  "viewbox", "xmlns", "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity",
  "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "d", "cx", "cy",
  "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "transform",
  "offset", "stop-color", "stop-opacity", "gradientunits", "stddeviation", "result",
  "in", "text-anchor", "font-size", "font-weight", "font-family", "points", "preserveaspectratio",
]);

const MRISU_BOOL_ATTRS = new Set(["open", "checked", "selected", "disabled"]);

const MRISU_SVG_CANONICAL_TAG = {
  lineargradient: "linearGradient",
  radialgradient: "radialGradient",
  fegaussianblur: "feGaussianBlur",
  femerge: "feMerge",
  femergenode: "feMergeNode",
};

const MRISU_SVG_CANONICAL_ATTR = {
  viewbox: "viewBox",
  gradientunits: "gradientUnits",
  stddeviation: "stdDeviation",
  preserveaspectratio: "preserveAspectRatio",
};

const MRISU_VOID_TAGS = new Set(["img", "br", "hr", "input", "stop", "circle", "ellipse", "rect", "line", "path", "fegaussianblur", "femergenode"]);

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeHtmlText(str) {
  return String(str || "")
    .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSafeUrl(url) {
  const u = String(url || "").trim();
  if (!u) return false;
  if (/^(https?:|blob:|data:image\/|\/api\/|card:\/\/)/i.test(u)) return true;
  if (/^(javascript:|vbscript:|data:text\/html)/i.test(u)) return false;
  return false;
}

function sanitizeInlineStyle(styleText) {
  return String(styleText || "")
    .replace(/expression\s*\(/gi, "")
    .replace(/url\s*\(\s*["']?\s*javascript:/gi, "url(")
    .replace(/behavior\s*:/gi, "");
}

function sanitizeSingleTag(fullTag) {
  const isClosing = /^<\s*\//.test(fullTag);
  const nameMatch = /^<\s*\/?\s*([a-zA-Z0-9]+)/.exec(fullTag);
  if (!nameMatch) return "";
  const tagName = nameMatch[1].toLowerCase();
  if (!MRISU_ALLOWED_TAGS.has(tagName)) return "";
  const emitTag = MRISU_SVG_CANONICAL_TAG[tagName] || tagName;
  if (isClosing) return `</${emitTag}>`;

  const explicitSelfClose = /\/\s*>$/.test(fullTag);
  const attrSlice = fullTag.slice(nameMatch[0].length, fullTag.length - (explicitSelfClose ? 2 : 1));
  const attrs = [];
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = attrRe.exec(attrSlice)) !== null) {
    const attrName = m[1].toLowerCase();
    const attrVal = m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] != null ? m[4] : "";
    if (attrName.startsWith("on")) continue;
    const emitAttr = MRISU_SVG_CANONICAL_ATTR[attrName] || attrName;
    if (attrName === "src") {
      if (!isSafeUrl(attrVal)) continue;
      attrs.push(`src="${escapeHtml(attrVal)}"`);
    } else if (attrName === "style") {
      attrs.push(`style="${escapeHtml(sanitizeInlineStyle(attrVal))}"`);
    } else if (MRISU_ALLOWED_ATTRS.has(attrName) || attrName.startsWith("data-")) {
      if (MRISU_BOOL_ATTRS.has(attrName) && attrVal === "") {
        attrs.push(emitAttr);
      } else {
        attrs.push(`${emitAttr}="${escapeHtml(attrVal)}"`);
      }
    }
  }
  const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
  if (explicitSelfClose && (MRISU_VOID_TAGS.has(tagName) || tagName === "g" || tagName === "polygon" || tagName === "polyline")) {
    return `<${emitTag}${attrStr}/>`;
  }
  return `<${emitTag}${attrStr}>`;
}

function formatInlineMarkdown(rawText) {
  let s = escapeHtmlText(rawText);
  s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  return s;
}

function formatProseSegment(segment) {
  const normalized = String(segment || "").replace(/\r\n/g, "\n");
  if (!normalized.trim()) return "";
  const paragraphs = normalized.split(/\n{2,}/);
  const out = [];
  for (const p of paragraphs) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    const html = formatInlineMarkdown(trimmed).replace(/\n/g, "<br>");
    out.push(`<p>${html}</p>`);
  }
  return out.join("");
}

/**
 * Safely sanitize allowed HTML tags (stripping script/iframe/on* handlers)
 * while converting prose outside HTML tags into clean HTML paragraphs & markdown.
 */
MRisu.renderMixedMarkdownHtml = function renderMixedMarkdownHtml(input) {
  const src = String(input || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[^>]*>/gi, "");

  // Split into HTML tags vs plain text while tracking nested block HTML depth
  const tagRe = /<!--[\s\S]*?-->|<\/?[a-zA-Z][a-zA-Z0-9]*(?:\s+[^<>]*?)?\/?>/g;
  const parts = [];
  let cursor = 0;
  let blockDepth = 0;
  let m;

  while ((m = tagRe.exec(src)) !== null) {
    if (m.index > cursor) {
      const txt = src.slice(cursor, m.index);
      if (blockDepth > 0) {
        parts.push(escapeHtmlText(txt));
      } else {
        parts.push(formatProseSegment(txt));
      }
    }
    const rawTag = m[0];
    if (rawTag.startsWith("<!--")) {
      cursor = m.index + rawTag.length;
      continue;
    }
    const nameMatch = /^<\s*(\/?)\s*([a-zA-Z0-9]+)/.exec(rawTag);
    const isClose = Boolean(nameMatch && nameMatch[1]);
    const tName = nameMatch ? nameMatch[2].toLowerCase() : "";
    const isBlockContainer =
      tName === "div" || tName === "details" || tName === "table" || tName === "section" ||
      tName === "header" || tName === "footer" || tName === "form" || tName === "svg" ||
      tName === "select" || tName === "option" || tName === "label" || tName === "button" ||
      tName === "textarea" || tName === "g" || tName === "defs";

    if (isBlockContainer && isClose && blockDepth > 0) {
      blockDepth -= 1;
    }
    parts.push(sanitizeSingleTag(rawTag));
    if (isBlockContainer && !isClose && !/\/\s*>$/.test(rawTag)) {
      blockDepth += 1;
    }
    cursor = m.index + rawTag.length;
  }

  if (cursor < src.length) {
    const tail = src.slice(cursor);
    parts.push(blockDepth > 0 ? escapeHtmlText(tail) : formatProseSegment(tail));
  }

  return parts.join("");
};

function getSortedRegexes(regexes, typeName, opts = {}) {
  if (!Array.isArray(regexes)) return [];
  const rows = [];
  for (let i = 0; i < regexes.length; i += 1) {
    const r = regexes[i];
    if (!r || typeof r !== "object") continue;
    if (String(r.type || "").toLowerCase() !== typeName) continue;
    if (opts.skipStateWriters && MRisu.isStateWriterRegex && MRisu.isStateWriterRegex(r)) continue;
    const pat = String(r.in || "");
    if (!pat) continue;
    const meta = MRisu.parseRisuRegexMeta ? MRisu.parseRisuRegexMeta(r) : { flags: "g", order: 0 };
    rows.push({ r, pat, flags: meta.flags, order: meta.order, idx: i });
  }
  rows.sort((a, b) => (a.order !== b.order ? a.order - b.order : a.idx - b.idx));
  return rows;
}

function applyRegexList(text, regexes, typeName, opts = {}) {
  let out = String(text || "");
  const ordered = getSortedRegexes(regexes, typeName, opts);
  for (const item of ordered) {
    try {
      const re = new RegExp(item.pat, item.flags);
      let rep = String(item.r.out || "");
      rep = rep.replace(/^@@move_top\s*/i, "");
      if (typeof opts.onAfterReplace === "function") {
        out = out.replace(re, (...matchArgs) => {
          const fullMatch = matchArgs[0];
          const groups = matchArgs.slice(1, matchArgs.length - 2);
          let replaced = rep.replace(/\$(\$|&|\d+)/g, (_, tok) => {
            if (tok === "$") return "$";
            if (tok === "&") return fullMatch;
            const gIdx = parseInt(tok, 10) - 1;
            return groups[gIdx] != null ? groups[gIdx] : "";
          });
          return opts.onAfterReplace(replaced, item.r);
        });
      } else {
        out = out.replace(re, rep);
      }
    } catch (err) {
      console.warn("[MRisu] regex skipped:", item.r.comment, err);
    }
  }
  return out;
}

/**
 * Full post-output pipeline executed once when a new AI response finishes:
 * 1) Apply editoutput regexes (ordered) with read-only CBS expansion (keeps setvar/dict_set/arr_set intact)
 * 2) Run Lua onOutput() trigger so CBS_setvar / CBS_dict_set / CBS_arr_set persist into mrisuVars
 */
MRisu.runPostOutputPipeline = function runPostOutputPipeline(rawText, moduleCfg, ctx = {}, luaSession = null) {
  const regexes = moduleCfg && Array.isArray(moduleCfg.regexes) ? moduleCfg.regexes : [];
  const evalCtx = { ...ctx, allowVarWrite: false };
  const transformed = applyRegexList(rawText, regexes, "editoutput", {
    onAfterReplace: (rep) => (rep.includes("{{") ? MRisu.evaluateCbs(rep, evalCtx) : rep),
  });
  if (luaSession && typeof luaSession.hasGlobal === "function" && luaSession.hasGlobal("onOutput")) {
    luaSession.callGlobal("onOutput", "output");
  }
  return transformed;
};

/**
 * Full display transformation pipeline for a single chat message.
 * Pure and testable in Node.js (without requiring DOM).
 */
MRisu.transformDisplayMessage = function transformDisplayMessage(rawText, moduleCfg, ctx = {}) {
  let text = String(rawText || "");
  const regexes = moduleCfg && Array.isArray(moduleCfg.regexes) ? moduleCfg.regexes : [];

  // 0) External display filters registered by companion extensions
  if (typeof globalThis !== "undefined" && Array.isArray(globalThis.__MRisuDisplayFilters)) {
    for (const fn of globalThis.__MRisuDisplayFilters) {
      if (typeof fn === "function") {
        try {
          text = fn(text, moduleCfg, ctx);
        } catch {}
      }
    }
  }

  const evalCtx = { ...ctx, allowVarWrite: false };
  const evalRep = (rep) => (rep.includes("{{") ? MRisu.evaluateCbs(rep, evalCtx) : rep);

  // 1) Non-writer editoutput normalization (e.g., [IMG: hero.webp] -> <img src="hero">)
  if (!ctx.skipEditOutputInDisplay) {
    text = applyRegexList(text, regexes, "editoutput", { skipStateWriters: true, onAfterReplace: evalRep });
  }

  // 2) editdisplay wrapping sorted by <order N>; evaluate CBS per replacement so later regexes don't mangle raw {{...}}
  text = applyRegexList(text, regexes, "editdisplay", { onAfterReplace: evalRep });

  // 3) Evaluate remaining extended Risu CBS present directly in message text (read-only: leaves write tags unconsumed)
  text = MRisu.evaluateCbs(text, evalCtx);

  // 4) Run Lua listenEdit("editDisplay", fn) hooks
  const luaSession = ctx && ctx.luaSession;
  if (luaSession && typeof luaSession.runEditListeners === "function") {
    text = luaSession.runEditListeners("editDisplay", text, "display");
  }

  // 5) Fallback rewrite for any bare <img="asset_name"> or <img src="asset_name"> not yet resolved to a URL
  const vars = (ctx && ctx.vars) || {};
  const illustOff = vars.toggle_illust === "1";
  text = text.replace(/<img\s*=\s*(?:"([^"<>]+)"|'([^'<>]+)')\s*\/?>/gi, (full, q1, q2) => {
    const rawName = (q1 != null ? q1 : q2 || "").trim();
    if (!rawName || illustOff) return "";
    const resolved = ctx && typeof ctx.resolveAssetUrl === "function" ? ctx.resolveAssetUrl(rawName) : "";
    if (!resolved) return "";
    return `<table class="asset-table"><tr><td class="image-cell in-table"><img src="${escapeHtml(resolved)}" alt="${escapeHtml(rawName)}"></td></tr></table>`;
  });
  text = text.replace(/<img\b([^<>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))([^<>]*?)>/gi, (full, pre, q1, q2, q3, post) => {
    const srcVal = (q1 != null ? q1 : q2 != null ? q2 : q3 || "").trim();
    if (!srcVal) return "";
    if (/^(https?:|blob:|data:|\/api\/|card:\/\/)/i.test(srcVal)) return full;
    if (illustOff) return "";
    const resolved = ctx && typeof ctx.resolveAssetUrl === "function" ? ctx.resolveAssetUrl(srcVal) : "";
    if (!resolved) return "";
    return `<img${pre}src="${escapeHtml(resolved)}"${post}>`;
  });
  text = text.replace(/<table\b[^>]*class=["']?[^"'>]*\basset-table\b[^"'>]*["']?[^>]*>\s*(?:<tbody>\s*)?<tr>\s*<td[^>]*>\s*<\/td>\s*<\/tr>\s*(?:<\/tbody>\s*)?<\/table>/gi, "");

  // 6) Clean up stray empty code fences left around removed tags
  text = text.replace(/```[a-zA-Z]*\s*```/g, "");

  // 7) Safe HTML/SVG/Form + Markdown rendering
  return MRisu.renderMixedMarkdownHtml(text);
};

MRisu.showToast = function showToast(msg) {
  if (typeof document === "undefined") {
    console.log("[MRisu Toast]", msg);
    return;
  }
  let old = document.getElementById("mrisu-toast");
  if (old) old.remove();
  const el = document.createElement("div");
  el.id = "mrisu-toast";
  el.className = "mrisu-toast";
  el.textContent = String(msg || "");
  document.body.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.parentNode.removeChild(el);
  }, 3000);
};

MRisu.extractStyleFromBackgroundHTML = function extractStyleFromBackgroundHTML(html) {
  const src = String(html || "");
  if (!src.trim()) return "";
  const styles = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    styles.push(m[1]);
  }
  return styles.join("\n").trim();
};

MRisu.renderBackgroundCss = function renderBackgroundCss(moduleRec, ctx = {}) {
  let css = MRisu.extractStyleFromBackgroundHTML(moduleRec && moduleRec.backgroundHTML);
  if (!css) return "";
  const regexes = (moduleRec && Array.isArray(moduleRec.regexes) && moduleRec.regexes) || [];
  css = applyRegexList(css, regexes, "editdisplay");
  if (css.includes("{{")) {
    css = MRisu.evaluateCbs(css, { ...ctx, allowVarWrite: false });
  }
  css = css
    .replace(/\{limit\}/g, "480px")
    .replace(/\{border\}/g, "rgba(143,130,188,0.4)")
    .replace(/\{background\}/g, "rgba(143,130,188,0.25)");
  return css.trim();
};

function quickHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36) + ":" + str.length;
}

MRisu.runtime = {
  activeChatId: null,
  activeCharacterIds: [],
  activeCharacterId: null,
  activeUserName: "",
  personaNameCache: new Map(),
  activeChatMeta: null,
  activeModule: null,
  luaSession: null,
  luaSessionKey: "",
  activeVars: {},
  varsDirty: false,
  orderedMessages: [],
  processedOutputs: new Set(),
  checkedCardIds: new Set(),
  messageCache: new Map(), // messageId -> { content, role, characterId, activeSwipeIndex }
  observer: null,
  rafId: 0,
  origFetch: null,
  styleEl: null,
  pollTimer: null,
  onStatusChange: null,

  ensureLuaSession(chatId, characterId, modRec) {
    if (!chatId || !characterId || !modRec || !MRisu.hasTriggerLua || !MRisu.hasTriggerLua(modRec)) {
      this.luaSession = null;
      this.luaSessionKey = "";
      return null;
    }
    const key = `${chatId}::${characterId}`;
    if (this.luaSession && this.luaSessionKey === key) return this.luaSession;
    if (this.luaSession && typeof this.luaSession.close === "function") this.luaSession.close();

    this.activeVars = MRisu.getEffectiveChatVars(characterId, modRec, this.activeChatMeta);
    const self = this;
    const pendingMsgWrites = [];

    const session = MRisu.createLuaSession(modRec, {
      getChatVar(k) {
        return Object.prototype.hasOwnProperty.call(self.activeVars, k) ? String(self.activeVars[k]) : "null";
      },
      setChatVar(k, v) {
        self.activeVars[k] = String(v != null ? v : "");
        self.varsDirty = true;
      },
      getGlobalVar(k) {
        return Object.prototype.hasOwnProperty.call(self.activeVars, k) ? String(self.activeVars[k]) : "null";
      },
      cbs(raw) {
        const ctx = self.getRenderContext(characterId, modRec);
        ctx.vars = self.activeVars;
        ctx.allowVarWrite = false;
        return MRisu.evaluateCbs(raw, ctx);
      },
      getPersonaName() {
        return self.activeUserName || "User";
      },
      getChatLength() {
        return self.orderedMessages.length;
      },
      getChat(idx) {
        const list = self.orderedMessages;
        if (!list.length) return null;
        const pos = idx < 0 ? list.length + idx : idx;
        const m = list[pos];
        if (!m) return null;
        return { role: m.role === "user" ? "user" : "char", data: m.content || "" };
      },
      setChat(idx, newData) {
        const list = self.orderedMessages;
        const pos = idx < 0 ? list.length + idx : idx;
        const m = list[pos];
        if (!m) return;
        m.content = String(newData || "");
        if (m.id) {
          self.messageCache.set(m.id, { ...m });
          pendingMsgWrites.push({ op: "patch", id: m.id, content: m.content });
        }
      },
      addChat(role, data) {
        pendingMsgWrites.push({ op: "add", role, content: String(data || "") });
      },
      removeChat(idx) {
        const list = self.orderedMessages;
        const pos = idx < 0 ? list.length + idx : idx;
        const m = list[pos];
        if (m && m.id) pendingMsgWrites.push({ op: "delete", id: m.id });
      },
      reloadDisplay() {
        self.scheduleRender(true);
      },
      alertNormal(msg) {
        MRisu.showToast(msg);
      },
    });
    if (session) session._pendingMsgWrites = pendingMsgWrites;
    this.luaSession = session;
    this.luaSessionKey = key;
    return session;
  },

  async flushPendingLuaWrites() {
    const api = MRisu.createApi(MRisu.marinara);
    if (this.varsDirty && this.activeChatId) {
      this.varsDirty = false;
      try {
        await MRisu.saveChatMrisuVars(this.activeChatId, this.activeVars, this.activeChatMeta);
      } catch (err) {
        console.warn("[MRisu] saveChatMrisuVars failed:", err);
      }
    }
    const writes = (this.luaSession && this.luaSession._pendingMsgWrites) || [];
    while (writes.length > 0) {
      const w = writes.shift();
      try {
        if (w.op === "patch" && this.activeChatId) {
          await api(`/chats/${encodeURIComponent(this.activeChatId)}/messages/${encodeURIComponent(w.id)}`, {
            method: "PATCH",
            body: { content: w.content },
          });
        } else if (w.op === "add" && this.activeChatId) {
          await api(`/chats/${encodeURIComponent(this.activeChatId)}/messages`, {
            method: "POST",
            body: {
              role: w.role === "user" ? "user" : "assistant",
              characterId: w.role === "user" ? null : this.activeCharacterId,
              content: w.content,
            },
          });
        } else if (w.op === "delete" && this.activeChatId) {
          await api(`/chats/${encodeURIComponent(this.activeChatId)}/messages/${encodeURIComponent(w.id)}?trash=false`, {
            method: "DELETE",
          });
        }
      } catch (err) {
        console.warn("[MRisu] flush Lua msg write warning:", w.op, err);
      }
    }
  },

  async probeCharacterModuleIfUnknown(characterId) {
    if (!characterId) return false;
    if (MRisu.state.characters[characterId]) return true;
    if (this.checkedCardIds.has(characterId)) return false;
    this.checkedCardIds.add(characterId);

    const cardMod = await MRisu.AssetDB.fetchCardModuleMeta(characterId);
    if (cardMod && typeof cardMod === "object" && (Array.isArray(cardMod.regexes) || Array.isArray(cardMod.togglesSchema))) {
      const defaultToggles = MRisu.getDefaultToggleValues(cardMod.togglesSchema || []);
      MRisu.AssetDB.cacheModule(characterId, cardMod);
      await MRisu.saveCharacterMeta(characterId, {
        ...cardMod,
        name: cardMod.characterName || characterId,
        toggles: defaultToggles,
        toggleCount: Object.keys(defaultToggles).length,
        regexCount: Array.isArray(cardMod.regexes) ? cardMod.regexes.length : 0,
        hasBackgroundHTML: Boolean(cardMod.backgroundHTML && cardMod.backgroundHTML.trim()),
      });
      return true;
    }
    return false;
  },

  async resolvePersonaName(chat) {
    const pid = (chat && (chat.personaCharacterId || chat.personaId)) || "";
    if (!pid) return "";
    if (this.personaNameCache.has(pid)) return this.personaNameCache.get(pid);

    const api = MRisu.createApi(MRisu.marinara);
    let name = "";
    try {
      const row = await api(`/characters/${encodeURIComponent(pid)}`);
      if (row) {
        const parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
        name = String(row.name || parsed.name || "").trim();
      }
    } catch {
      try {
        const row = await api(`/characters/personas/${encodeURIComponent(pid)}`);
        if (row) {
          const parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
          name = String(row.name || parsed.name || "").trim();
        }
      } catch {}
    }

    if (name) {
      this.personaNameCache.set(pid, name);
    }
    return name;
  },

  hasRisuIndicators(text, moduleCfg = null) {
    const s = String(text || "");
    if (/<img\b|\[(?:IMG|image):|\{\{|<svg\b|<form\b|<details\b|<table\b|<div\b|<section\b|<style\b/i.test(s)) {
      return true;
    }
    if (this.luaSession && typeof this.luaSession.hasEditListeners === "function" && this.luaSession.hasEditListeners("editdisplay")) {
      return true;
    }
    if (moduleCfg && Array.isArray(moduleCfg.regexes)) {
      for (const r of moduleCfg.regexes) {
        if (!r || !r.in) continue;
        const rType = String(r.type || "").toLowerCase();
        if (rType !== "editdisplay" && !(rType === "editoutput" && !(MRisu.isStateWriterRegex && MRisu.isStateWriterRegex(r)))) {
          continue;
        }
        try {
          if (new RegExp(String(r.in), "i").test(s)) return true;
        } catch {}
      }
    }
    return false;
  },

  injectBackgroundCss(characterId, moduleRec) {
    if (MRisu.destroyed || typeof document === "undefined") return;
    const css = moduleRec
      ? MRisu.renderBackgroundCss(moduleRec, this.getRenderContext(characterId, moduleRec))
      : "";
    if (!css) {
      if (this.styleEl && this.styleEl.parentNode) {
        this.styleEl.parentNode.removeChild(this.styleEl);
      }
      this.styleEl = null;
      return;
    }
    if (!this.styleEl) {
      this.styleEl = document.createElement("style");
      this.styleEl.id = "mrisu-bg-style";
      document.head.appendChild(this.styleEl);
    }
    this.styleEl.setAttribute("data-mrisu-char", characterId || "");
    if (this.styleEl.textContent !== css) {
      this.styleEl.textContent = css;
    }
  },

  async activateChat(chat) {
    if (MRisu.destroyed || !chat || !chat.id) return;
    this.activeChatId = chat.id;
    let charIds = [];
    if (Array.isArray(chat.characterIds)) {
      charIds = chat.characterIds.filter((x) => typeof x === "string");
    } else if (typeof chat.characterIds === "string") {
      try {
        const parsed = JSON.parse(chat.characterIds);
        if (Array.isArray(parsed)) charIds = parsed.filter((x) => typeof x === "string");
      } catch {}
    }
    this.activeCharacterIds = charIds;

    try {
      this.activeChatMeta =
        typeof chat.metadata === "string" ? JSON.parse(chat.metadata) : chat.metadata || {};
    } catch {
      this.activeChatMeta = {};
    }

    for (const id of charIds) {
      if (MRisu.destroyed) return;
      if (!MRisu.state.characters[id]) {
        await this.probeCharacterModuleIfUnknown(id);
      }
    }
    if (MRisu.destroyed) return;

    const risuCharId = charIds.find((id) => Boolean(MRisu.state.characters[id])) || null;
    this.activeCharacterId = risuCharId;

    const personaName = await this.resolvePersonaName(chat);
    if (MRisu.destroyed) return;
    const domUser =
      typeof document !== "undefined"
        ? (document.querySelector(".mari-message-user .mari-message-name")?.textContent || "").trim()
        : "";
    this.activeUserName = personaName || domUser || "";

    if (risuCharId) {
      const modRec = await MRisu.getMergedModule(risuCharId);
      if (MRisu.destroyed) return;
      this.activeModule = modRec;
      this.activeVars = MRisu.getEffectiveChatVars(risuCharId, modRec, this.activeChatMeta);
      await MRisu.AssetDB.preloadCharacterAssetUrls(risuCharId);
      if (MRisu.destroyed) return;
      for (const mid of MRisu.getAttachedModuleIds(risuCharId)) {
        if (MRisu.destroyed) return;
        await MRisu.AssetDB.preloadAuxModuleAssetUrls(mid);
      }
      if (MRisu.destroyed) return;
      this.injectBackgroundCss(risuCharId, modRec);
      this.ensureLuaSession(chat.id, risuCharId, modRec);
      try {
        await MRisu.syncChatMacroVariables(chat.id, charIds, this.activeChatMeta);
      } catch (err) {
        if (!MRisu.destroyed) console.warn("[MRisu] macroVariables sync warning:", err);
      }
    } else {
      this.activeModule = null;
      this.luaSession = null;
      this.luaSessionKey = "";
      this.injectBackgroundCss(null, null);
    }

    if (MRisu.destroyed) return;
    this.notifyStatus();
    this.scheduleRender(true);
  },

  async ensureChatSynced(chatId) {
    if (MRisu.destroyed || !chatId) return;
    const api = MRisu.createApi(MRisu.marinara);
    try {
      const chat = await api(`/chats/${encodeURIComponent(chatId)}`);
      if (!MRisu.destroyed && chat && chat.id) {
        await this.activateChat(chat);
      }
    } catch (err) {
      if (!MRisu.destroyed) console.warn("[MRisu] ensureChatSynced failed:", err);
    }
  },

  async refreshMessages(chatId, limit = 25) {
    if (MRisu.destroyed || !chatId) return;
    const api = MRisu.createApi(MRisu.marinara);
    try {
      const res = await api(`/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}`);
      if (MRisu.destroyed) return;
      this.ingestMessagesPayload(res);
      this.scheduleRender(true);
    } catch {}
  },

  ingestMessagesPayload(data) {
    const list = Array.isArray(data)
      ? data
      : Array.isArray(data && data.messages)
        ? data.messages
        : data && data.id && typeof data.content === "string"
          ? [data]
          : [];
    for (const msg of list) {
      if (!msg || !msg.id) continue;
      this.messageCache.set(msg.id, {
        id: msg.id,
        content: typeof msg.content === "string" ? msg.content : "",
        role: msg.role || "",
        characterId: msg.characterId || null,
        activeSwipeIndex: msg.activeSwipeIndex ?? 0,
      });
    }
    if (list.length > 0) {
      this.orderedMessages = list.map((m) => ({
        id: m.id,
        content: typeof m.content === "string" ? m.content : "",
        role: m.role || "",
        characterId: m.characterId || null,
        activeSwipeIndex: m.activeSwipeIndex ?? 0,
      }));
    }
  },

  async refreshAfterImport(characterId) {
    if (this.activeCharacterIds.includes(characterId)) {
      this.activeCharacterId = characterId;
      const modRec = await MRisu.getMergedModule(characterId);
      this.activeModule = modRec;
      await MRisu.AssetDB.preloadCharacterAssetUrls(characterId);
      for (const mid of MRisu.getAttachedModuleIds(characterId)) {
        await MRisu.AssetDB.preloadAuxModuleAssetUrls(mid);
      }
      this.injectBackgroundCss(characterId, modRec);
      if (this.activeChatId) {
        try {
          await MRisu.syncChatMacroVariables(this.activeChatId, this.activeCharacterIds, this.activeChatMeta);
        } catch {}
      }
      this.notifyStatus();
      this.scheduleRender(true);
    }
  },

  async onToggleChanged(characterId) {
    if (this.activeCharacterId === characterId && this.activeChatId) {
      try {
        await MRisu.syncChatMacroVariables(this.activeChatId, this.activeCharacterIds, this.activeChatMeta);
        // Update local cache of metadata macroVariables
        const modRec = await MRisu.getMergedModule(characterId);
        const eff = MRisu.getEffectiveVars(characterId, modRec);
        if (!this.activeChatMeta) this.activeChatMeta = {};
        if (!this.activeChatMeta.macroVariables) this.activeChatMeta.macroVariables = {};
        for (const [k, v] of Object.entries(eff)) {
          this.activeChatMeta.macroVariables[MRisu.toMarinaraVarName(k)] = String(v);
        }
      } catch (err) {
        console.warn("[MRisu] toggle sync failed:", err);
      }
    }
    this.scheduleRender(true);
  },

  notifyStatus() {
    if (typeof this.onStatusChange === "function") {
      try {
        this.onStatusChange(this.activeCharacterId, this.activeModule);
      } catch {}
    }
  },

  getRenderContext(characterId, modRec) {
    const vars =
      this.activeCharacterId === characterId && this.activeVars && Object.keys(this.activeVars).length > 0
        ? this.activeVars
        : MRisu.getEffectiveChatVars(characterId, modRec, this.activeChatMeta);
    const charName = (modRec && modRec.characterName) || "";
    const domUser =
      typeof document !== "undefined"
        ? (document.querySelector(".mari-message-user .mari-message-name")?.textContent || "").trim()
        : "";
    const auxIds = MRisu.getAttachedModuleIds(characterId);
    const lastId = Math.max(0, this.orderedMessages.length - 1);
    return {
      charName,
      userName: this.activeUserName || domUser || "User",
      vars,
      characterId,
      chatIndex: lastId,
      lastMessageId: lastId,
      role: "char",
      assetKeys: (modRec && modRec.assetKeys) || [],
      namespaceAssets: (modRec && modRec.namespaceAssets) || {},
      luaSession: this.activeCharacterId === characterId ? this.luaSession : null,
      resolveAssetUrl: (rawName) => MRisu.AssetDB.resolveAssetUrlWithAuxSync(characterId, rawName, auxIds),
    };
  },

  renderAllVisibleMessages(force = false) {
    if (MRisu.destroyed || typeof document === "undefined") return;
    const rows = document.querySelectorAll(".mari-message[data-message-id], [data-vn-message-id]");
    if (!rows.length) return;

    for (const row of rows) {
      const msgId = row.getAttribute("data-message-id") || row.getAttribute("data-vn-message-id");
      if (!msgId) continue;

      const existingViews = Array.from(row.querySelectorAll(".mrisu-rendered-view"));
      const origEl = row.querySelector(".mari-message-content:not(.mrisu-rendered-view)");

      const role = row.getAttribute("data-message-role") || "";
      const isUser = role === "user" || row.classList.contains("mari-message-user");
      if (isUser) {
        for (const v of existingViews) v.remove();
        continue;
      }

      const isStreaming =
        row.getAttribute("aria-busy") === "true" || Boolean(row.querySelector(".mari-message-typing"));
      const isEditing = Boolean(row.querySelector("[data-chat-message-editor]"));

      if (isStreaming || isEditing || !origEl) {
        if (origEl) origEl.removeAttribute("data-mrisu-hide");
        for (const v of existingViews) v.remove();
        continue;
      }

      // Deduplicate any stray rendered views so only one sibling ever remains
      let viewEl = existingViews[0] || null;
      if (existingViews.length > 1) {
        for (let i = 1; i < existingViews.length; i += 1) {
          existingViews[i].remove();
        }
      }
      if (viewEl && origEl.nextElementSibling !== viewEl) {
        origEl.insertAdjacentElement("afterend", viewEl);
      }

      const cached = this.messageCache.get(msgId);
      const cardCharId =
        row.getAttribute("data-card-css") ||
        (cached && cached.characterId) ||
        this.activeCharacterId;

      if (!cardCharId || !MRisu.state.characters[cardCharId]) {
        if (viewEl) {
          origEl.removeAttribute("data-mrisu-hide");
          viewEl.remove();
        }
        continue;
      }

      if (!MRisu.AssetDB.hasPreloadedAssets(cardCharId)) {
        if (!MRisu.AssetDB.isPreloading(cardCharId)) {
          MRisu.getMergedModule(cardCharId).then(async (rec) => {
            if (MRisu.destroyed || !rec) return;
            await MRisu.AssetDB.preloadCharacterAssetUrls(cardCharId);
            if (MRisu.destroyed) return;
            for (const mid of MRisu.getAttachedModuleIds(cardCharId)) {
              if (MRisu.destroyed) return;
              await MRisu.AssetDB.preloadAuxModuleAssetUrls(mid);
            }
            if (MRisu.destroyed) return;
            if (this.activeCharacterId === cardCharId) {
              this.injectBackgroundCss(cardCharId, rec);
            }
            if (MRisu.AssetDB.hasPreloadedAssets(cardCharId)) {
              this.scheduleRender(true);
            }
          }).catch(() => {});
        }
        continue;
      }

      const modRec = this.activeCharacterId === cardCharId ? this.activeModule : null;
      if (!modRec) {
        if (!this._loadingModChars) this._loadingModChars = new Set();
        if (!this._loadingModChars.has(cardCharId)) {
          this._loadingModChars.add(cardCharId);
          MRisu.getMergedModule(cardCharId).then((rec) => {
            this._loadingModChars.delete(cardCharId);
            if (MRisu.destroyed || !rec) return;
            this.activeCharacterId = cardCharId;
            this.activeModule = rec;
            this.injectBackgroundCss(cardCharId, rec);
            this.notifyStatus();
            this.scheduleRender(true);
          }).catch(() => {
            this._loadingModChars.delete(cardCharId);
          });
        }
        continue;
      }

      const rawText = cached ? cached.content : origEl.textContent || "";
      if (!this.hasRisuIndicators(rawText, modRec)) {
        if (viewEl) {
          origEl.removeAttribute("data-mrisu-hide");
          viewEl.remove();
        }
        continue;
      }

      const ctx = this.getRenderContext(cardCharId, modRec);
      const origStyle = origEl.getAttribute("style") || "";
      const hashInput = `${cardCharId}|${ctx.userName}|${cached ? cached.activeSwipeIndex : 0}|${JSON.stringify(ctx.vars)}|${origStyle}|${rawText}`;
      const hash = quickHash(hashInput);

      if (!force && viewEl && viewEl.getAttribute("data-mrisu-hash") === hash) {
        origEl.setAttribute("data-mrisu-hide", "1");
        continue;
      }

      const html = MRisu.transformDisplayMessage(rawText, modRec, ctx);
      if (!viewEl) {
        viewEl = document.createElement("div");
        viewEl.className = "mari-message-content mrisu-rendered-view";
        origEl.insertAdjacentElement("afterend", viewEl);
      }
      if (origStyle) {
        viewEl.setAttribute("style", origStyle);
      } else {
        viewEl.removeAttribute("style");
      }
      viewEl.innerHTML = html;
      viewEl.setAttribute("data-mrisu-hash", hash);
      origEl.setAttribute("data-mrisu-hide", "1");
    }
  },

  scheduleRender(force = false) {
    if (MRisu.destroyed || typeof requestAnimationFrame === "undefined") return;
    if (force) this._forceNext = true;
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      if (MRisu.destroyed) return;
      const doForce = Boolean(this._forceNext);
      this._forceNext = false;
      try {
        this.renderAllVisibleMessages(doForce);
      } catch (err) {
        if (!MRisu.destroyed) console.warn("[MRisu] render error:", err);
      }
    });
  },

  clearAllRenderedViews() {
    if (typeof document === "undefined") return;
    for (const el of document.querySelectorAll("[data-mrisu-hide]")) {
      el.removeAttribute("data-mrisu-hide");
    }
    for (const el of document.querySelectorAll(".mrisu-rendered-view")) {
      el.remove();
    }
  },

  detectChatFromDom() {
    if (MRisu.destroyed || typeof document === "undefined") return;
    const cardEl = document.querySelector(".mari-message[data-card-css]");
    if (!cardEl) return;
    const cid = cardEl.getAttribute("data-card-css");
    if (!cid) return;
    if (!MRisu.state.characters[cid]) {
      if (!this.checkedCardIds.has(cid)) {
        this.probeCharacterModuleIfUnknown(cid).then((found) => {
          if (!MRisu.destroyed && found) this.detectChatFromDom();
        }).catch(() => {});
      }
      return;
    }
    if (this.activeCharacterId !== cid) {
      this.activeCharacterId = cid;
      MRisu.AssetDB.getModule(cid).then(async (rec) => {
        if (MRisu.destroyed || !rec) return;
        this.activeModule = rec;
        await MRisu.AssetDB.preloadCharacterAssetUrls(cid);
        if (MRisu.destroyed) return;
        this.injectBackgroundCss(cid, rec);
        this.notifyStatus();
        this.scheduleRender(true);
      }).catch(() => {});
    }
  },

  installFetchHook() {
    if (typeof window === "undefined" || typeof window.fetch !== "function" || this.origFetch) return;
    const self = this;
    const orig = window.fetch.bind(window);
    this.origFetch = orig;

    const wrappedFetch = async function mrisuFetch(input, init) {
      if (MRisu.destroyed) {
        return orig(input, init);
      }
      const urlStr = typeof input === "string" ? input : input && input.url ? input.url : "";
      const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();

      // Pre-generation hook: run Lua onInput, evaluate dynamic lorebooks, and sync macroVariables
      if (method === "POST" && /\/api\/generate(?:\/dryRun|\/dry-run)?(?:\?|$)/.test(urlStr)) {
        let genChatId = null;
        let isDryRun = /dryRun|dry-run/i.test(urlStr);
        try {
          if (init && typeof init.body === "string") {
            const parsed = JSON.parse(init.body);
            genChatId = parsed && parsed.chatId;
          }
        } catch {}

        if (genChatId && self.activeCharacterId) {
          try {
            const modRec = self.activeModule || (await MRisu.getMergedModule(self.activeCharacterId));
            const lua = self.ensureLuaSession(genChatId, self.activeCharacterId, modRec);
            if (!isDryRun && lua && lua.hasGlobal("onInput")) {
              lua.callGlobal("onInput", "input");
              await self.flushPendingLuaWrites();
            }
            let extraChunks = null;
            if (modRec && modRec.hasDynamicLorebook && Array.isArray(modRec.rawLorebook) && modRec.rawLorebook.length > 0) {
              const recentText = self.orderedMessages.slice(-6).map((m) => m.content || "").join("\n");
              const ctx = self.getRenderContext(self.activeCharacterId, modRec);
              extraChunks = MRisu.evaluateDynamicLorebookChunks(modRec, self.activeVars, recentText, ctx);
            }
            await MRisu.syncChatMacroVariables(genChatId, self.activeCharacterIds, self.activeChatMeta, extraChunks);
          } catch (err) {
            console.warn("[MRisu] pre-generate sync error:", err);
          }
        }

        const res = await orig(input, init);
        if (genChatId && !isDryRun && res && res.body && typeof res.clone === "function") {
          try {
            const clone = res.clone();
            const reader = clone.body.getReader();
            (async () => {
              try {
                while (true) {
                  const { done } = await reader.read();
                  if (done) break;
                }
              } catch {}
              setTimeout(async () => {
                if (MRisu.destroyed) return;
                await self.refreshMessages(genChatId, 15);
                if (MRisu.destroyed) return;
                const modRec = self.activeModule;
                const last = self.orderedMessages[self.orderedMessages.length - 1];
                if (modRec && last && last.role === "assistant") {
                  const pKey = `${last.id}:${last.activeSwipeIndex ?? 0}`;
                  if (!self.processedOutputs.has(pKey)) {
                    self.processedOutputs.add(pKey);
                    const lua = self.ensureLuaSession(genChatId, self.activeCharacterId, modRec);
                    const hasWriters = (modRec.regexes || []).some((r) => String(r.type || "").toLowerCase() === "editoutput" && MRisu.isStateWriterRegex(r));
                    if (lua && (hasWriters || lua.hasGlobal("onOutput"))) {
                      const ctx = self.getRenderContext(self.activeCharacterId, modRec);
                      const pre = MRisu.runPostOutputPipeline(last.content, modRec, ctx, null);
                      last.content = pre;
                      self.messageCache.set(last.id, { ...last });
                      if (lua.hasGlobal("onOutput")) lua.callGlobal("onOutput", "output");
                      await self.flushPendingLuaWrites();
                      if (MRisu.destroyed) return;
                      await MRisu.syncChatMacroVariables(genChatId, self.activeCharacterIds, self.activeChatMeta);
                    }
                  }
                }
                if (!MRisu.destroyed) self.scheduleRender(true);
              }, 300);
            })();
          } catch {}
        }
        return res;
      }

      const res = await orig(input, init);

      // Observe chat & message API responses passively to populate cache & active character context
      try {
        if (!MRisu.destroyed && res && res.ok && urlStr.includes("/api/chats/")) {
          const chatDetailMatch = /\/api\/chats\/([^/?#]+)(?:\?|$)/.exec(urlStr);
          const msgListMatch = /\/api\/chats\/([^/?#]+)\/messages/.exec(urlStr);
          if (msgListMatch) {
            const c = res.clone();
            c.json()
              .then((data) => {
                if (MRisu.destroyed) return;
                self.ingestMessagesPayload(data);
                self.scheduleRender(false);
              })
              .catch(() => {});
          } else if (chatDetailMatch && method === "GET") {
            const c = res.clone();
            c.json()
              .then((data) => {
                if (MRisu.destroyed) return;
                if (data && data.id) self.activateChat(data);
              })
              .catch(() => {});
          }
        }
      } catch {}

      return res;
    };
    window.fetch = wrappedFetch;

    MRisu.onCleanup(() => {
      if (self.origFetch && window.fetch === wrappedFetch) {
        window.fetch = self.origFetch;
      }
      self.origFetch = null;
    });
  },

  installInteractiveDelegation() {
    if (typeof document === "undefined" || this._delegationInstalled) return;
    this._delegationInstalled = true;
    const onClick = async (e) => {
      if (MRisu.destroyed) return;
      const btn = e.target && e.target.closest ? e.target.closest(".mrisu-rendered-view [risu-trigger]") : null;
      if (!btn || !this.luaSession) return;
      const fnName = btn.getAttribute("risu-trigger");
      if (!fnName) return;
      e.preventDefault();
      e.stopPropagation();
      this.luaSession.callGlobal(fnName, "manual");
      await this.flushPendingLuaWrites();
      if (MRisu.destroyed) return;
      if (this.activeChatId) {
        try {
          await MRisu.syncChatMacroVariables(this.activeChatId, this.activeCharacterIds, this.activeChatMeta);
        } catch {}
      }
      if (!MRisu.destroyed) this.scheduleRender(true);
    };

    const onSubmit = async (e) => {
      if (MRisu.destroyed) return;
      const form = e.target && e.target.closest ? e.target.closest(".mrisu-rendered-view form[risu-form]") : null;
      if (!form || !this.luaSession) return;
      e.preventDefault();
      e.stopPropagation();
      const formName = form.getAttribute("risu-form") || "";
      const data = {};
      if (typeof FormData !== "undefined") {
        const fd = new FormData(form);
        for (const [k, v] of fd.entries()) data[k] = String(v);
      } else {
        for (const field of form.querySelectorAll("[name]")) {
          if (field.type === "checkbox" || field.type === "radio") {
            if (field.checked) data[field.name] = field.value || "1";
          } else {
            data[field.name] = field.value;
          }
        }
      }
      this.luaSession.callGlobal("onFormSubmit", "manual", formName, JSON.stringify({ data }));
      await this.flushPendingLuaWrites();
      if (MRisu.destroyed) return;
      if (this.activeChatId) {
        try {
          await MRisu.syncChatMacroVariables(this.activeChatId, this.activeCharacterIds, this.activeChatMeta);
        } catch {}
      }
      if (!MRisu.destroyed) this.scheduleRender(true);
    };

    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    MRisu.onCleanup(() => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
      this._delegationInstalled = false;
    });
  },

  start() {
    if (typeof document === "undefined") return;
    this.installFetchHook();
    this.installInteractiveDelegation();

    if (!this.observer && typeof MutationObserver !== "undefined") {
      this.observer = new MutationObserver(() => {
        this.detectChatFromDom();
        this.scheduleRender(false);
      });
      this.observer.observe(document.body, { childList: true, subtree: true });
    }

    this.detectChatFromDom();
    this.scheduleRender(true);

    this.pollTimer = setInterval(() => {
      this.detectChatFromDom();
    }, 2500);

    MRisu.onCleanup(() => {
      if (this.observer) {
        this.observer.disconnect();
        this.observer = null;
      }
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      if (this.luaSession && typeof this.luaSession.close === "function") {
        try { this.luaSession.close(); } catch {}
        this.luaSession = null;
        this.luaSessionKey = "";
      }
      if (this.styleEl && this.styleEl.parentNode) {
        this.styleEl.parentNode.removeChild(this.styleEl);
        this.styleEl = null;
      }
      this.clearAllRenderedViews();
    });
  },
};
