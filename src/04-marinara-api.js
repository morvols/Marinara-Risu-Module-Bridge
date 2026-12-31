/* Marinara authenticated API client, .charx/.risum converter & importer, and macroVariables sync */

MRisu.createApi = function createApi(marinara) {
  const baseFetch =
    marinara && typeof marinara.fetch === "function"
      ? marinara.fetch.bind(marinara)
      : typeof window !== "undefined" && typeof window.fetch === "function"
        ? window.fetch.bind(window)
        : null;

  return async function apiRequest(path, options = {}) {
    if (MRisu.destroyed) {
      const err = new Error("Marinara Risu Module Bridge is disabled");
      err.name = "AbortError";
      err.aborted = true;
      throw err;
    }
    if (!baseFetch) throw new Error("fetch API is not available");
    const method = (options.method || "GET").toUpperCase();
    const headers = Object.assign({}, options.headers || {});

    try {
      const secret = typeof window !== "undefined" && window.localStorage
        ? window.localStorage.getItem("marinara_admin_secret")
        : "";
      if (secret && !headers["X-Admin-Secret"]) {
        headers["X-Admin-Secret"] = secret;
      }
    } catch {}

    let body = options.body;
    if (method !== "GET" && method !== "HEAD") {
      if (!headers["x-marinara-csrf"]) {
        headers["x-marinara-csrf"] = "1";
      }
      if (body && typeof body === "object" && !(body instanceof FormData) && !(body instanceof Blob)) {
        if (!headers["Content-Type"]) {
          headers["Content-Type"] = "application/json";
        }
        body = JSON.stringify(body);
      }
    }

    const url = path.startsWith("/api/") ? path : `/api${path.startsWith("/") ? path : `/${path}`}`;
    const res = await baseFetch(url, {
      method,
      headers,
      body,
      credentials: "same-origin",
      signal: options.signal,
    });

    const text = await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      const msg = (json && (json.error || json.message)) || text || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.payload = json;
      throw err;
    }

    return json !== null ? json : text;
  };
};

MRisu.countBroadWildcards = function countBroadWildcards(source) {
  const s = String(source || "");
  const matches = s.match(/(?:\.\*|\.\+|\\s\*|\\s\+|\\w\*|\\w\+|\\d\*|\\d\+|\[\\s\\S\]\*|\[\\s\\S\]\+|\[\\S\\s\]\*|\[\\S\\s\]\+)/g);
  return matches ? matches.length : 0;
};

/**
 * Rewrite unbounded auxiliary whitespace and content wildcards to bounded quantifiers
 * so Marinara's conservative regex safety heuristic (`isPatternSafe`) accepts them.
 */
MRisu.makePatternMarinaraSafe = function makePatternMarinaraSafe(source, flags = "gi") {
  let out = String(source || "");
  // Keep original if already short and safe
  if (out.length <= 1000 && MRisu.countBroadWildcards(out) < 2) {
    try {
      new RegExp(out, flags);
      return out;
    } catch {}
  }

  out = out
    .replace(/\[\\s\\S\]\*\?/g, "[\\s\\S]{0,6000}?")
    .replace(/\[\\S\\s\]\*\?/g, "[\\S\\s]{0,6000}?")
    .replace(/\[\\s\\S\]\*/g, "[\\s\\S]{0,6000}")
    .replace(/\[\\s\\S\]\+/g, "[\\s\\S]{1,6000}")
    .replace(/\\n\*/g, "\\n{0,16}")
    .replace(/\\n\+/g, "\\n{1,16}")
    .replace(/\\s\*/g, "\\s{0,16}")
    .replace(/\\s\+/g, "\\s{1,16}")
    .replace(/\[ \\t\]\*/g, "[ \\t]{0,16}")
    .replace(/\[ \\t\]\+/g, "[ \\t]{1,16}")
    .replace(/\.(\*|\+)\?/g, ".{0,2000}?")
    .replace(/\.\*/g, ".{0,2000}")
    .replace(/\.\+/g, ".{1,2000}");

  try {
    new RegExp(out, flags);
    return out;
  } catch {
    return String(source || "");
  }
};

function isRisuFolderDummy(entry) {
  if (!entry || typeof entry !== "object") return true;
  const keys = Array.isArray(entry.keys) ? entry.keys : Array.isArray(entry.key) ? entry.key : [];
  const hasFolderKey = keys.some((k) => typeof k === "string" && k.includes("\uf000folder:"));
  const content = String(entry.content || "");
  return hasFolderKey && content.trim() === "";
}

function sanitizeLoreEntry(entry) {
  const copy = JSON.parse(JSON.stringify(entry));
  const rawKeys = Array.isArray(copy.keys) ? copy.keys : Array.isArray(copy.key) ? copy.key : [];
  const cleanKeys = rawKeys.filter((k) => typeof k === "string" && !k.startsWith("\uf000"));
  copy.keys = cleanKeys;
  if (Array.isArray(copy.key)) copy.key = cleanKeys;

  if (typeof copy.folder === "string" && copy.folder.startsWith("\uf000")) {
    delete copy.folder;
  }
  if (typeof copy.content === "string") {
    copy.content = MRisu.compileCbsToMarinara(copy.content);
  }
  return copy;
}

MRisu.parseRisuRegexMeta = function parseRisuRegexMeta(r) {
  const rawFlag = String((r && r.flag) || "");
  const orderMatch = /<order\s+(-?\d+)>/i.exec(rawFlag);
  const order = orderMatch ? parseInt(orderMatch[1], 10) : 0;
  if (r && r.ableFlag === false) {
    return { flags: "g", order };
  }
  const stripped = rawFlag.replace(/<[^>]*>/g, "");
  const filtered = Array.from(new Set(stripped.replace(/[^gimsu]/g, "").split(""))).join("");
  if (r && r.ableFlag === true) {
    return { flags: filtered, order };
  }
  return { flags: filtered || "gi", order };
};

MRisu.isStateWriterRegex = function isStateWriterRegex(r) {
  const out = String((r && r.out) || "");
  return /\{\{(?:setvar|addvar|setdefaultvar|arr_set|dict_set|dict_nested_arr_push)\b/i.test(out);
};

function normalizeRisuRegexFlags(rawFlag, ableFlag) {
  const meta = MRisu.parseRisuRegexMeta({ flag: rawFlag, ableFlag });
  return meta.flags || "g";
}

function rewriteEmbeddedImgTagsForGreeting(text, assetKeySet) {
  if (!text || !assetKeySet || assetKeySet.size === 0) return text;
  return String(text).replace(
    /<img\s+src=(?:"([^"<>]+)"|'([^'<>]+)'|([^\s"'<>\/]+))\s*\/?>/gi,
    (full, q1, q2, q3) => {
      const rawName = (q1 != null ? q1 : q2 != null ? q2 : q3 || "").trim();
      if (!rawName || rawName.includes(":") || rawName.includes("/")) return full;
      const aliases = MRisu.assetKeyAliases(rawName);
      if (!aliases.some((alias) => assetKeySet.has(alias))) return full;
      return `[IMG: ${rawName}]`;
    },
  );
}

const MRISU_DYN_SYS_SLOTS = 16;
const MRISU_DYN_D0_SLOTS = 12;
const MRISU_DYN_CHUNK_SIZE = 9000;

function buildDynSlotTemplate(prefix, count) {
  let out = "";
  for (let i = 0; i < count; i += 1) {
    out += `{{getvar::${prefix}_${i}}}`;
  }
  return out;
}

MRisu.buildMarinaraImportPayload = function buildMarinaraImportPayload(parsedCharx, options = {}) {
  const cloned = JSON.parse(JSON.stringify(parsedCharx.cardJson));
  const data = cloned && cloned.data ? cloned.data : cloned;

  const assetKeySet = new Set();
  for (const a of parsedCharx.assets || []) {
    for (const alias of MRisu.assetKeyAliases(a.key || a.name)) {
      assetKeySet.add(alias);
    }
  }

  const textFields = [
    "description",
    "personality",
    "scenario",
    "system_prompt",
    "post_history_instructions",
    "first_mes",
    "mes_example",
  ];
  for (const field of textFields) {
    if (typeof data[field] === "string") {
      data[field] = MRisu.compileCbsToMarinara(data[field]);
    }
  }
  if (typeof data.first_mes === "string") {
    data.first_mes = rewriteEmbeddedImgTagsForGreeting(data.first_mes, assetKeySet);
  }
  if (Array.isArray(data.alternate_greetings)) {
    data.alternate_greetings = data.alternate_greetings.map((g) =>
      typeof g === "string"
        ? rewriteEmbeddedImgTagsForGreeting(MRisu.compileCbsToMarinara(g), assetKeySet)
        : g,
    );
  }

  // Filter Risu folder dummies and detect whether this bot needs dynamic lorebook pre-rendering
  const rawEntries = Array.isArray(parsedCharx.rawLoreEntries) ? parsedCharx.rawLoreEntries : [];
  const modEntries = Array.isArray(parsedCharx.moduleLorebook) ? parsedCharx.moduleLorebook : [];
  const allLore = [...rawEntries, ...modEntries];
  const nonFolderLore = allLore.filter((e) => !isRisuFolderDummy(e));
  const droppedFolderCount = allLore.length - nonFolderLore.length;
  const hasDynamicLorebook = MRisu.isDynamicLorebook(nonFolderLore, parsedCharx.defaultVariables);

  let finalLoreEntries;
  if (hasDynamicLorebook) {
    finalLoreEntries = [
      {
        keys: [],
        comment: "[MRisu Dynamic Lore - System]",
        name: "[MRisu Dynamic Lore - System]",
        content: buildDynSlotTemplate("mrisu_dyn_sys", MRISU_DYN_SYS_SLOTS),
        enabled: true,
        constant: true,
        insertion_order: 100,
        extensions: { position: 0, depth: 4, role: 0 },
      },
      {
        keys: [],
        comment: "[MRisu Dynamic Lore - Depth 0]",
        name: "[MRisu Dynamic Lore - Depth 0]",
        content: buildDynSlotTemplate("mrisu_dyn_d0", MRISU_DYN_D0_SLOTS),
        enabled: true,
        constant: true,
        insertion_order: 999,
        position: "at_depth",
        extensions: { position: 4, depth: 0, role: 0 },
      },
    ];
  } else {
    finalLoreEntries = nonFolderLore.map(sanitizeLoreEntry);
  }

  const loreSettings = parsedCharx.loreSettings || {};
  const existingBook = (data.character_book && typeof data.character_book === "object")
    ? data.character_book
    : { name: `${data.name || "Character"} Lorebook`, description: "" };

  const baseTokenBudget =
    loreSettings.tokenBudget != null && Number.isFinite(Number(loreSettings.tokenBudget))
      ? Number(loreSettings.tokenBudget)
      : Number(existingBook.token_budget || 2048);

  data.character_book = {
    ...existingBook,
    scan_depth: Number.isFinite(Number(loreSettings.scanDepth))
      ? Number(loreSettings.scanDepth)
      : Number(existingBook.scan_depth || 6),
    recursive_scanning:
      typeof loreSettings.recursiveScanning === "boolean"
        ? loreSettings.recursiveScanning
        : Boolean(existingBook.recursive_scanning),
    token_budget: hasDynamicLorebook ? Math.max(baseTokenBudget, 65536) : baseTokenBudget,
    entries: finalLoreEntries,
  };

  // Convert safe editoutput/editprocess regexes to Marinara prompt-only regex scripts.
  // editdisplay regexes AND state-writer/runtime-context editoutput regexes stay in runtime only.
  const regexScripts = [];
  const sourceRegexes = Array.isArray(parsedCharx.regexes) ? parsedCharx.regexes : [];
  const convertedRegexReport = { editoutput: 0, editprocess: 0, editdisplayRuntimeOnly: 0, skipped: 0 };

  for (let i = 0; i < sourceRegexes.length; i += 1) {
    const r = sourceRegexes[i];
    if (!r || typeof r !== "object") continue;
    const rType = String(r.type || "").toLowerCase();
    if (rType === "editdisplay") {
      convertedRegexReport.editdisplayRuntimeOnly += 1;
      continue;
    }
    if (rType !== "editoutput" && rType !== "editprocess") {
      convertedRegexReport.skipped += 1;
      continue;
    }
    const rawOut = String(r.out || "");
    if (
      rType === "editoutput" &&
      (MRisu.isStateWriterRegex(r) || /\{\{(?:chat_index|lastmessageid|module_assetlist)\b/i.test(rawOut))
    ) {
      convertedRegexReport.skipped += 1;
      continue;
    }
    if (rType === "editprocess" && /\{\{(?:chat_index|lastmessageid)\b/i.test(rawOut)) {
      convertedRegexReport.skipped += 1;
      continue;
    }

    const rawIn = String(r.in || "").trim();
    if (!rawIn) {
      convertedRegexReport.skipped += 1;
      continue;
    }
    const flags = normalizeRisuRegexFlags(r.flag, r.ableFlag);
    const safePattern = MRisu.makePatternMarinaraSafe(rawIn, flags);
    if (safePattern.length > 1000) {
      convertedRegexReport.skipped += 1;
      continue;
    }
    try {
      new RegExp(safePattern, flags);
    } catch {
      convertedRegexReport.skipped += 1;
      continue;
    }

    const replaceRaw = rawOut.replace(/\$&/g, "$0");
    const replaceCompiled = MRisu.compileCbsToMarinara(replaceRaw);

    regexScripts.push({
      scriptName: String(r.comment || `Risu ${rType} ${i + 1}`),
      findRegex: `/${safePattern}/${flags}`,
      replaceString: replaceCompiled,
      trimStrings: [],
      placement: [2],
      disabled: false,
      promptOnly: true,
      markdownOnly: false,
      applyMode: "prompt",
    });

    if (rType === "editoutput") convertedRegexReport.editoutput += 1;
    if (rType === "editprocess") convertedRegexReport.editprocess += 1;
  }

  data.extensions = data.extensions && typeof data.extensions === "object" ? data.extensions : {};
  const existingStRegex = Array.isArray(data.extensions.regex_scripts) ? data.extensions.regex_scripts : [];
  data.extensions.regex_scripts = [...existingStRegex, ...regexScripts];

  // Build final request body for POST /api/import/st-character
  const payload = {
    ...cloned,
    importEmbeddedLorebook: options.importEmbeddedLorebook !== false,
    tagImportMode: options.tagImportMode || "all",
    regexScriptScope: options.regexScriptScope || "character",
    splitDescription: false,
  };
  if (parsedCharx.avatarDataUrl) {
    payload._avatarDataUrl = parsedCharx.avatarDataUrl;
  }
  if (options.updateCharacterId) {
    payload.updateCharacterId = options.updateCharacterId;
    payload.useCardPicture = options.useCardPicture !== false;
    payload.creatorNotes = options.creatorNotes || "card";
  }

  return {
    payload,
    stats: {
      lorebookTotal: allLore.length,
      lorebookKept: nonFolderLore.length,
      lorebookFoldersDropped: droppedFolderCount,
      hasDynamicLorebook,
      regexConverted: regexScripts.length,
      regexReport: convertedRegexReport,
    },
  };
};

/* ===== Extension Storage State ===== */

MRisu.state = {
  characters: {}, // characterId -> { name, moduleName, toggles, toggleCount, assetCount, regexCount, hasBackgroundHTML, attachedModuleIds, attachedLinks, customVars, updatedAt }
  auxModules: {}, // moduleId -> { id, name, namespace, togglesRaw, togglesSchema, defaultVariables, backgroundHTML, regexes, triggers, rawLoreEntries, keyToExpr, assetKeys, assetCount, totalBytes, updatedAt }
  launcherPos: null,
};

MRisu.loadState = async function loadState() {
  const m = MRisu.marinara;
  if (!m || !m.storage || typeof m.storage.get !== "function") {
    return MRisu.state;
  }
  try {
    const saved = await m.storage.get();
    if (saved && typeof saved === "object") {
      MRisu.state.characters = saved.characters && typeof saved.characters === "object" ? saved.characters : {};
      MRisu.state.auxModules = saved.auxModules && typeof saved.auxModules === "object" ? saved.auxModules : {};
      MRisu.state.launcherPos = saved.launcherPos && typeof saved.launcherPos === "object" ? saved.launcherPos : null;
    }
  } catch (err) {
    console.warn("[MRisu] Failed to load storage:", err);
  }
  return MRisu.state;
};

MRisu.saveStatePatch = async function saveStatePatch(patch) {
  const m = MRisu.marinara;
  if (!m || !m.storage || typeof m.storage.patch !== "function") return;
  try {
    await m.storage.patch(patch);
  } catch (err) {
    console.warn("[MRisu] Failed to save storage patch:", err);
  }
};

const MRISU_STORAGE_TRIM_THRESHOLD = 750_000;

MRisu.saveCharacterMeta = async function saveCharacterMeta(characterId, meta) {
  MRisu.state.characters[characterId] = meta;
  const slimEntry = (entry) => ({
    name: entry.name,
    characterName: entry.characterName,
    moduleName: entry.moduleName,
    moduleNamespace: entry.moduleNamespace,
    hasDynamicLorebook: Boolean(entry.hasDynamicLorebook),
    toggles: entry.toggles,
    togglesSchema: entry.togglesSchema,
    defaultVariables: entry.defaultVariables,
    toggleCount: entry.toggleCount,
    assetCount: entry.assetCount,
    totalBytes: entry.totalBytes,
    regexCount: entry.regexCount,
    hasBackgroundHTML: entry.hasBackgroundHTML,
    storageBackend: entry.storageBackend,
    attachedModuleIds: entry.attachedModuleIds,
    attachedLinks: entry.attachedLinks,
    customVars: entry.customVars,
    updatedAt: entry.updatedAt,
  });

  // Always strip heavy rawLorebook from marinara.storage (authoritative copy lives in card.extensions.mrisu_module)
  let payloadChars = {};
  for (const [cid, entry] of Object.entries(MRisu.state.characters)) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.hasDynamicLorebook || (Array.isArray(entry.rawLorebook) && entry.rawLorebook.length > 0)) {
      payloadChars[cid] = slimEntry(entry);
    } else {
      payloadChars[cid] = entry;
    }
  }
  try {
    if (JSON.stringify(payloadChars).length > MRISU_STORAGE_TRIM_THRESHOLD) {
      const trimmed = {};
      for (const [cid, entry] of Object.entries(payloadChars)) {
        trimmed[cid] = slimEntry(entry);
      }
      payloadChars = trimmed;
    }
  } catch {}
  await MRisu.saveStatePatch({ characters: { ...payloadChars } });
};

MRisu.removeCharacterMeta = async function removeCharacterMeta(characterId) {
  delete MRisu.state.characters[characterId];
  await MRisu.saveStatePatch({ characters: { ...MRisu.state.characters } });
};

MRisu.getEffectiveVars = function getEffectiveVars(characterId, moduleRec) {
  const entry = MRisu.state.characters[characterId];
  const base = {};
  if (moduleRec && moduleRec.defaultVariables) {
    for (const [k, v] of Object.entries(moduleRec.defaultVariables)) {
      base[k] = String(v);
    }
  }
  if (moduleRec && Array.isArray(moduleRec.togglesSchema)) {
    const defs = MRisu.getDefaultToggleValues(moduleRec.togglesSchema);
    for (const [k, v] of Object.entries(defs)) {
      if (!Object.prototype.hasOwnProperty.call(base, k)) base[k] = String(v);
    }
  }
  if (entry && entry.toggles && typeof entry.toggles === "object") {
    for (const [k, v] of Object.entries(entry.toggles)) {
      base[k] = String(v != null ? v : "");
    }
  }
  if (entry && entry.customVars && typeof entry.customVars === "object") {
    for (const [k, v] of Object.entries(entry.customVars)) {
      base[k] = String(v != null ? v : "");
    }
  }
  return base;
};

MRisu.evaluateInitialDefaultVars = function evaluateInitialDefaultVars(rawDefaults) {
  const out = {};
  if (!rawDefaults || typeof rawDefaults !== "object") return out;
  for (const [k, v] of Object.entries(rawDefaults)) {
    const s = String(v != null ? v : "");
    out[k] = s.includes("{{") ? MRisu.evaluateCbs(s, { vars: out, allowVarWrite: false }) : s;
  }
  return out;
};

MRisu.getEffectiveChatVars = function getEffectiveChatVars(characterId, moduleRec, chatMeta = null) {
  const rawDefs = (moduleRec && moduleRec.defaultVariables) || {};
  const evaluatedDefs = MRisu.evaluateInitialDefaultVars(rawDefs);
  const merged = { ...evaluatedDefs };
  if (moduleRec && Array.isArray(moduleRec.togglesSchema)) {
    const tDefs = MRisu.getDefaultToggleValues(moduleRec.togglesSchema);
    for (const [k, v] of Object.entries(tDefs)) {
      if (!Object.prototype.hasOwnProperty.call(merged, k)) merged[k] = String(v);
    }
  }
  if (chatMeta && chatMeta.mrisuVars && typeof chatMeta.mrisuVars === "object") {
    for (const [k, v] of Object.entries(chatMeta.mrisuVars)) {
      merged[k] = String(v != null ? v : "");
    }
  }
  const entry = MRisu.state.characters[characterId];
  if (entry && entry.toggles && typeof entry.toggles === "object") {
    for (const [k, v] of Object.entries(entry.toggles)) {
      merged[k] = String(v != null ? v : "");
    }
  }
  if (entry && entry.customVars && typeof entry.customVars === "object") {
    for (const [k, v] of Object.entries(entry.customVars)) {
      merged[k] = String(v != null ? v : "");
    }
  }
  return merged;
};

MRisu.saveChatMrisuVars = async function saveChatMrisuVars(chatId, mrisuVars, chatMetaRef = null) {
  if (!chatId || !mrisuVars || typeof mrisuVars !== "object") return false;
  const api = MRisu.createApi(MRisu.marinara);
  await api(`/chats/${encodeURIComponent(chatId)}/metadata`, {
    method: "PATCH",
    body: { mrisuVars },
  });
  if (chatMetaRef && typeof chatMetaRef === "object") {
    chatMetaRef.mrisuVars = { ...mrisuVars };
  }
  return true;
};

function chunkTextForMacroVars(fullText, prefix, slotCount, chunkSize = MRISU_DYN_CHUNK_SIZE) {
  const out = {};
  const src = String(fullText || "");
  for (let i = 0; i < slotCount; i += 1) {
    out[`${prefix}_${i}`] = src.slice(i * chunkSize, (i + 1) * chunkSize);
  }
  return out;
}

MRisu.evaluateDynamicLorebookChunks = function evaluateDynamicLorebookChunks(moduleRec, vars, recentMessagesText = "", ctxBase = {}) {
  const rawList = Array.isArray(moduleRec && moduleRec.rawLorebook) ? moduleRec.rawLorebook : [];
  const haystack = String(recentMessagesText || "").toLowerCase();
  const sysParts = [];
  const d0Parts = [];

  for (const entry of rawList) {
    if (!entry || entry.enabled === false) continue;
    const { cleanContent, decorators } = MRisu.parseLoreDecorators(entry.content || "");
    if (decorators.dontActivate) continue;

    const isConst = Boolean(entry.constant || entry.alwaysActive);
    let active = isConst;
    if (!active) {
      const keys = Array.isArray(entry.keys)
        ? entry.keys
        : typeof entry.key === "string"
          ? entry.key.split(",").map((k) => k.trim()).filter(Boolean)
          : [];
      active = keys.some((k) => {
        const cleanK = String(k || "").trim().toLowerCase();
        return cleanK && !cleanK.startsWith("\uf000") && haystack.includes(cleanK);
      });
    }
    if (!active) continue;

    const rendered = MRisu.evaluateCbs(cleanContent, {
      ...ctxBase,
      vars,
      allowVarWrite: false,
    }).trim();
    if (!rendered) continue;

    if (decorators.depth === 0 || decorators.reverseDepth !== null) {
      d0Parts.push(rendered);
    } else {
      sysParts.push(rendered);
    }
  }

  return {
    ...chunkTextForMacroVars(sysParts.join("\n\n"), "mrisu_dyn_sys", MRISU_DYN_SYS_SLOTS, MRISU_DYN_CHUNK_SIZE),
    ...chunkTextForMacroVars(d0Parts.join("\n\n"), "mrisu_dyn_d0", MRISU_DYN_D0_SLOTS, MRISU_DYN_CHUNK_SIZE),
  };
};

function stripOuterLegacyToggleIfs(text) {
  let body = String(text || "").trim();
  while (true) {
    const m = /^\{\{#(?:if|when)\s+[^{}]*(?:\{\{get(?:global)?var::toggle_[^{}]+\}\}[^{}]*)\}\}([\s\S]*)\{\{\/(?:if|when)\}\}\s*$/i.exec(body);
    if (!m) break;
    body = m[1].trim();
  }
  return body;
}

MRisu.buildAssetOnlyCommandLore = function buildAssetOnlyCommandLore(rawLoreEntries, assets, modName, toggleKey) {
  const list = Array.isArray(rawLoreEntries) ? rawLoreEntries : [];
  const hit = list.find((e) => {
    if (!e || typeof e !== "object") return false;
    const text = `${e.comment || ""}\n${e.content || ""}`;
    return /Image Command|에셋 명령문|<img=/i.test(text);
  });

  let innerBody = "";
  if (hit && hit.content) {
    const { cleanContent } = MRisu.parseLoreDecorators(hit.content);
    innerBody = stripOuterLegacyToggleIfs(cleanContent);
  }
  if (!innerBody) {
    const names = (Array.isArray(assets) ? assets : [])
      .map((a) => String((a && (a.name || a.key)) || "").trim())
      .filter(Boolean);
    innerBody = [
      "## Image Command Instructions",
      "",
      `- Display an image using \`<img="AssetName">\` strictly chosen from the list below.`,
      "- Show each character image at most once per response, without duplicates.",
      "",
      "### Available Assets",
      names.join(", "),
    ].join("\n");
  }

  return {
    keys: [],
    secondary_keys: [],
    comment: `[MRisu 에셋 명령문] ${modName || "Asset Module"}`,
    name: `[MRisu 에셋 명령문] ${modName || "Asset Module"}`,
    content: `@@depth 0\n{{#if {{getglobalvar::toggle_${toggleKey}}}}}\n${innerBody}\n{{/if}}`,
    enabled: true,
    constant: true,
    selective: false,
    use_regex: false,
    insertion_order: 950,
    extensions: {},
  };
};

/* ===== Auxiliary Module Library (standalone .module.charx / .risum) ===== */

MRisu.saveAuxModules = async function saveAuxModules() {
  await MRisu.saveStatePatch({ auxModules: { ...MRisu.state.auxModules } });
};

MRisu.getAttachedModuleIds = function getAttachedModuleIds(characterId) {
  const entry = MRisu.state.characters[characterId];
  if (!entry || !Array.isArray(entry.attachedModuleIds)) return [];
  return entry.attachedModuleIds.filter((id) => Boolean(MRisu.state.auxModules && MRisu.state.auxModules[id]));
};

MRisu.getMergedModule = async function getMergedModule(characterId) {
  const baseMod = await MRisu.AssetDB.getModule(characterId);
  const attachedIds = MRisu.getAttachedModuleIds(characterId);
  if (attachedIds.length === 0) return baseMod;

  const mergedSchema = Array.isArray(baseMod && baseMod.togglesSchema)
    ? MRisu.sanitizeTogglesSchema(baseMod.togglesSchema)
    : [];
  const mergedDefaults = Object.assign({}, (baseMod && baseMod.defaultVariables) || {});
  const mergedRegexes = Array.isArray(baseMod && baseMod.regexes) ? [...baseMod.regexes] : [];
  const mergedBgParts = baseMod && baseMod.backgroundHTML ? [baseMod.backgroundHTML] : [];
  const mergedTriggers = Array.isArray(baseMod && baseMod.triggers) ? [...baseMod.triggers] : [];
  const namespaceAssets = Object.assign({}, (baseMod && baseMod.namespaceAssets) || {});
  if (baseMod && baseMod.moduleNamespace && Array.isArray(baseMod.assetKeys) && baseMod.assetKeys.length > 0) {
    namespaceAssets[baseMod.moduleNamespace] = [
      ...(namespaceAssets[baseMod.moduleNamespace] || []),
      ...baseMod.assetKeys,
    ];
  }

  for (const modId of attachedIds) {
    const aux = MRisu.state.auxModules[modId];
    if (!aux) continue;
    if (Array.isArray(aux.togglesSchema) && aux.togglesSchema.length > 0) {
      mergedSchema.push({ kind: "groupStart", label: `[보조 모듈] ${aux.name}` });
      mergedSchema.push(...aux.togglesSchema);
      mergedSchema.push({ kind: "groupEnd" });
    }
    if (aux.defaultVariables && typeof aux.defaultVariables === "object") {
      Object.assign(mergedDefaults, aux.defaultVariables);
    }
    if (Array.isArray(aux.regexes)) mergedRegexes.push(...aux.regexes);
    if (aux.backgroundHTML && String(aux.backgroundHTML).trim()) mergedBgParts.push(aux.backgroundHTML);
    if (Array.isArray(aux.triggers)) mergedTriggers.push(...aux.triggers);
    if (Array.isArray(aux.assetKeys) && aux.assetKeys.length > 0) {
      const ns = aux.namespace || aux.name;
      const list = Array.isArray(aux.assetNames) && aux.assetNames.length > 0 ? aux.assetNames : aux.assetKeys;
      namespaceAssets[ns] = Array.from(new Set([...(namespaceAssets[ns] || []), ...list]));
    }
  }

  return {
    ...(baseMod || {
      characterId,
      characterName: (MRisu.state.characters[characterId] && MRisu.state.characters[characterId].name) || characterId,
      moduleName: "",
      assetKeys: [],
      assetCount: 0,
      totalBytes: 0,
      storageBackend: "server-sprites",
      updatedAt: Date.now(),
    }),
    togglesSchema: mergedSchema,
    defaultVariables: mergedDefaults,
    regexes: mergedRegexes,
    backgroundHTML: mergedBgParts.join("\n"),
    triggers: mergedTriggers,
    attachedModuleIds: attachedIds,
    namespaceAssets,
  };
};

MRisu.registerAuxModule = async function registerAuxModule(parsedInput, onProgress) {
  const report = (pct, msg) => {
    if (typeof onProgress === "function") onProgress(pct, msg);
  };
  const assetsOnly = Boolean(parsedInput && parsedInput.assetsOnly);
  const customNamespace =
    parsedInput && typeof parsedInput.customNamespace === "string" ? parsedInput.customNamespace.trim() : "";
  const keepAssetCss = parsedInput && parsedInput.keepAssetCss !== undefined ? Boolean(parsedInput.keepAssetCss) : true;
  const includeAssetCommandLore =
    parsedInput && parsedInput.includeAssetCommandLore !== undefined ? Boolean(parsedInput.includeAssetCommandLore) : true;

  let name = "Auxiliary Module";
  let namespace = "";
  let togglesRaw = "";
  let togglesSchema = [];
  let defaultVariables = {};
  let backgroundHTML = "";
  let regexes = [];
  let triggers = [];
  let rawLoreEntries = [];
  let assets = [];

  if (parsedInput && parsedInput.kind === "risum") {
    const mod = (parsedInput.data && parsedInput.data.module) || {};
    name = String(mod.name || parsedInput.fileName || name).trim();
    namespace = String(mod.namespace || "").trim();
    togglesRaw = String(mod.customModuleToggle || "");
    togglesSchema = MRisu.parseRisuToggles(togglesRaw);
    defaultVariables = MRisu.parseDefaultVariables(mod.defaultVariables);
    backgroundHTML = String(mod.backgroundEmbedding || "");
    regexes = Array.isArray(mod.regex) ? mod.regex : [];
    triggers = Array.isArray(mod.trigger) ? mod.trigger : [];
    rawLoreEntries = MRisu.dedupeLoreEntries([], Array.isArray(mod.lorebook) ? mod.lorebook : []);
    assets = Array.isArray(parsedInput.data.assets) ? parsedInput.data.assets : [];
  } else {
    const d = parsedInput && parsedInput.data ? parsedInput.data : parsedInput;
    name = String(d.name || (d.risum && d.risum.module && d.risum.module.name) || name).trim();
    namespace = String(d.moduleNamespace || (d.risum && d.risum.module && d.risum.module.namespace) || "").trim();
    togglesRaw = String(d.togglesRaw || "");
    togglesSchema = Array.isArray(d.togglesSchema) ? d.togglesSchema : MRisu.parseRisuToggles(togglesRaw);
    defaultVariables = d.defaultVariables || {};
    backgroundHTML = String(d.backgroundHTML || "");
    regexes = Array.isArray(d.regexes) ? d.regexes : [];
    triggers = Array.isArray(d.triggers) ? d.triggers : [];
    rawLoreEntries = MRisu.dedupeLoreEntries(d.rawLoreEntries || [], d.moduleLorebook || []);
    assets = Array.isArray(d.assets) ? d.assets : [];
  }

  if (customNamespace) namespace = customNamespace;

  const moduleId = MRisu.makeModuleId(assetsOnly ? `${name} assets` : name);

  if (assetsOnly) {
    defaultVariables = {};
    regexes = [];
    triggers = [];
    if (keepAssetCss && backgroundHTML) {
      const styleBlocks = backgroundHTML.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi);
      backgroundHTML = styleBlocks ? styleBlocks.join("\n") : "";
    } else {
      backgroundHTML = "";
    }
    if (includeAssetCommandLore && assets.length > 0) {
      const toggleKey = `mrisu_asset_cmd_${moduleId.slice(0, 16)}`;
      togglesRaw = `${toggleKey}=에셋 이미지 출력 지시문 (${name})=check=1`;
      togglesSchema = MRisu.parseRisuToggles(togglesRaw);
      rawLoreEntries = [MRisu.buildAssetOnlyCommandLore(rawLoreEntries, assets, name, toggleKey)];
    } else {
      togglesRaw = "";
      togglesSchema = [];
      rawLoreEntries = [];
    }
  }

  let keyToExpr = {};
  let assetKeys = [];
  let assetNames = [];
  let assetCount = 0;
  let totalBytes = 0;

  if (assets.length > 0) {
    const modOwnerId = MRisu.spriteModOwnerId(moduleId);
    report(15, `서버 보조 모듈 에셋 ${assets.length}개 업로드 중...`);
    const uploaded = await MRisu.AssetDB.uploadAssetsToServer(
      null,
      assets,
      (done, total) => {
        const pct = total > 0 ? 15 + Math.round((done / total) * 70) : 85;
        report(pct, `보조 모듈 에셋 업로드 중... (${done}/${total})`);
      },
      modOwnerId,
      `mod:${moduleId}`,
    );
    keyToExpr = uploaded.keyToExpr;
    assetKeys = uploaded.assetKeys;
    assetNames = uploaded.assetNames || uploaded.assetKeys;
    assetCount = uploaded.assetCount;
    totalBytes = uploaded.totalBytes;
  }

  const auxRecord = {
    id: moduleId,
    name,
    namespace,
    assetsOnly,
    togglesRaw,
    togglesSchema,
    defaultVariables,
    backgroundHTML,
    regexes,
    triggers,
    rawLoreEntries,
    keyToExpr,
    assetKeys,
    assetNames,
    assetCount,
    totalBytes,
    updatedAt: Date.now(),
  };

  MRisu.state.auxModules[moduleId] = auxRecord;
  await MRisu.saveAuxModules();
  report(100, `${assetsOnly ? "에셋 전용 " : ""}보조 모듈 "${name}" 등록 완료`);
  return auxRecord;
};

MRisu.attachAuxModuleToCharacter = async function attachAuxModuleToCharacter(characterId, characterName, moduleId, onProgress) {
  const report = (pct, msg) => {
    if (typeof onProgress === "function") onProgress(pct, msg);
  };
  const aux = MRisu.state.auxModules && MRisu.state.auxModules[moduleId];
  if (!aux) throw new Error("등록된 보조 모듈을 찾지 못했습니다.");

  const api = MRisu.createApi(MRisu.marinara);
  const existingChar = MRisu.state.characters[characterId] || {
    characterId,
    name: characterName || characterId,
    characterName: characterName || characterId,
    moduleName: "",
    togglesRaw: "",
    togglesSchema: [],
    backgroundHTML: "",
    defaultVariables: {},
    regexes: [],
    triggers: [],
    toggles: {},
    toggleCount: 0,
    assetCount: 0,
    totalBytes: 0,
    regexCount: 0,
    hasBackgroundHTML: false,
    storageBackend: "server-sprites",
    attachedModuleIds: [],
    attachedLinks: {},
    customVars: {},
    updatedAt: Date.now(),
  };

  // Clean up previous links for this module if re-attaching
  if (existingChar.attachedLinks && existingChar.attachedLinks[moduleId]) {
    const oldLink = existingChar.attachedLinks[moduleId];
    if (oldLink.lorebookId) {
      try {
        await api(`/lorebooks/${encodeURIComponent(oldLink.lorebookId)}`, { method: "DELETE" });
      } catch {}
    }
    if (Array.isArray(oldLink.regexIds)) {
      for (const rid of oldLink.regexIds) {
        try {
          await api(`/regex-scripts/${encodeURIComponent(rid)}`, { method: "DELETE" });
        } catch {}
      }
    }
  }

  let linkedLorebookId = null;
  const linkedRegexIds = [];

  // 1) Create dedicated Marinara lorebook for this character+module pair
  const loreList = Array.isArray(aux.rawLoreEntries)
    ? aux.rawLoreEntries.filter((e) => !isRisuFolderDummy(e))
    : [];
  if (loreList.length > 0) {
    report(30, `마리나라 로어북 생성 중 (${loreList.length}개 항목)...`);
    const createdLb = await api("/lorebooks", {
      method: "POST",
      body: {
        name: `[MRisu] ${aux.name} (${characterName || existingChar.name || characterId})`,
        description: `Marinara-risu 보조 모듈 자동 관리 (${aux.id})`,
        enabled: true,
        characterIds: [characterId],
      },
    });
    if (createdLb && createdLb.id) {
      linkedLorebookId = createdLb.id;
      for (let i = 0; i < loreList.length; i += 1) {
        const raw = loreList[i];
        const { cleanContent, decorators } = MRisu.parseLoreDecorators(raw.content || "");
        const compiled = MRisu.compileCbsToMarinara(cleanContent);
        const keys = (Array.isArray(raw.keys) ? raw.keys : []).filter((k) => k && !String(k).startsWith("\uf000"));
        const isAtDepth = decorators.depth !== null || decorators.reverseDepth !== null;
        const depthVal = decorators.depth !== null ? decorators.depth : decorators.reverseDepth !== null ? decorators.reverseDepth : 4;
        const isEnabled = raw.enabled !== false && !decorators.dontActivate;
        await api(`/lorebooks/${encodeURIComponent(linkedLorebookId)}/entries`, {
          method: "POST",
          body: {
            name: String(raw.comment || raw.name || `Entry ${i + 1}`).slice(0, 200),
            content: compiled,
            keys,
            secondaryKeys: Array.isArray(raw.secondary_keys) ? raw.secondary_keys : [],
            enabled: isEnabled,
            constant: Boolean(raw.constant || raw.alwaysActive),
            selective: Boolean(raw.selective),
            useRegex: Boolean(raw.use_regex || raw.useRegex),
            position: isAtDepth ? 2 : 0,
            depth: depthVal,
            role: decorators.role || "system",
            order: Number.isFinite(Number(raw.insertion_order)) ? Number(raw.insertion_order) : 100 + i,
            scanDepth: decorators.scanDepth,
            probability: decorators.probability,
          },
        });
      }
    }
  }

  // 2) Register safe editprocess/editoutput prompt-only regex scripts scoped to this character
  const auxRegexes = Array.isArray(aux.regexes) ? aux.regexes : [];
  for (let i = 0; i < auxRegexes.length; i += 1) {
    const r = auxRegexes[i];
    if (!r || typeof r !== "object") continue;
    const rType = String(r.type || "").toLowerCase();
    if (rType !== "editprocess" && rType !== "editoutput") continue;
    const rawIn = String(r.in || "").trim();
    if (!rawIn) continue;
    const rawOut = String(r.out || "");
    if (/\{\{(?:setvar|addvar|setdefaultvar|arr_set|dict_set|dict_nested_arr_push)\b/i.test(rawOut)) continue;
    const flags = normalizeRisuRegexFlags(r.flag);
    const safePattern = MRisu.makePatternMarinaraSafe(rawIn, flags);
    if (safePattern.length > 1000) continue;
    try {
      new RegExp(safePattern, flags);
      const createdRx = await api("/regex-scripts", {
        method: "POST",
        body: {
          name: `[MRisu:${aux.name}] ${String(r.comment || `${rType} ${i + 1}`)}`.slice(0, 200),
          enabled: true,
          findRegex: safePattern,
          replaceString: MRisu.compileCbsToMarinara(rawOut.replace(/\$&/g, "$0")),
          trimStrings: [],
          placement: ["ai_output"],
          flags,
          promptOnly: true,
          applyMode: "prompt",
          targetCharacterIds: [characterId],
        },
      });
      if (createdRx && createdRx.id) linkedRegexIds.push(createdRx.id);
    } catch (err) {
      console.warn("[MRisu] aux regex registration skipped:", r.comment, err);
    }
  }

  // 3) Update character record & defaults
  const attachedSet = new Set(Array.isArray(existingChar.attachedModuleIds) ? existingChar.attachedModuleIds : []);
  attachedSet.add(moduleId);
  existingChar.attachedModuleIds = Array.from(attachedSet);
  existingChar.attachedLinks = {
    ...(existingChar.attachedLinks || {}),
    [moduleId]: { lorebookId: linkedLorebookId, regexIds: linkedRegexIds, attachedAt: Date.now() },
  };
  const auxDefs = MRisu.getDefaultToggleValues(aux.togglesSchema || []);
  existingChar.toggles = { ...auxDefs, ...(existingChar.toggles || {}) };
  existingChar.updatedAt = Date.now();
  await MRisu.saveCharacterMeta(characterId, existingChar);

  // Sync attachedModuleIds to card extensions for cross-browser awareness
  const cardMeta = (await MRisu.AssetDB.fetchCardModuleMeta(characterId)) || {};
  await MRisu.AssetDB.saveCardModuleMeta(characterId, {
    ...cardMeta,
    characterId,
    characterName: characterName || existingChar.name || characterId,
    attachedModuleIds: existingChar.attachedModuleIds,
    updatedAt: Date.now(),
  });

  if (MRisu.runtime && typeof MRisu.runtime.refreshAfterImport === "function") {
    await MRisu.runtime.refreshAfterImport(characterId);
  }
  report(100, `보조 모듈 "${aux.name}" 장착 완료`);
  return existingChar;
};

MRisu.detachAuxModuleFromCharacter = async function detachAuxModuleFromCharacter(characterId, moduleId) {
  const entry = MRisu.state.characters[characterId];
  if (!entry) return;
  const api = MRisu.createApi(MRisu.marinara);
  const link = entry.attachedLinks && entry.attachedLinks[moduleId];
  if (link) {
    if (link.lorebookId) {
      try {
        await api(`/lorebooks/${encodeURIComponent(link.lorebookId)}`, { method: "DELETE" });
      } catch {}
    }
    if (Array.isArray(link.regexIds)) {
      for (const rid of link.regexIds) {
        try {
          await api(`/regex-scripts/${encodeURIComponent(rid)}`, { method: "DELETE" });
        } catch {}
      }
    }
    delete entry.attachedLinks[moduleId];
  }
  entry.attachedModuleIds = (entry.attachedModuleIds || []).filter((id) => id !== moduleId);
  entry.updatedAt = Date.now();
  await MRisu.saveCharacterMeta(characterId, entry);

  const cardMeta = await MRisu.AssetDB.fetchCardModuleMeta(characterId);
  if (cardMeta) {
    await MRisu.AssetDB.saveCardModuleMeta(characterId, {
      ...cardMeta,
      attachedModuleIds: entry.attachedModuleIds,
      updatedAt: Date.now(),
    });
  }
  if (MRisu.runtime && typeof MRisu.runtime.refreshAfterImport === "function") {
    await MRisu.runtime.refreshAfterImport(characterId);
  }
};

MRisu.deleteAuxModule = async function deleteAuxModule(moduleId) {
  const aux = MRisu.state.auxModules && MRisu.state.auxModules[moduleId];
  if (!aux) return;
  for (const cid of Object.keys(MRisu.state.characters)) {
    const entry = MRisu.state.characters[cid];
    if (entry && Array.isArray(entry.attachedModuleIds) && entry.attachedModuleIds.includes(moduleId)) {
      await MRisu.detachAuxModuleFromCharacter(cid, moduleId);
    }
  }
  if (aux.assetCount > 0) {
    await MRisu.AssetDB.deleteServerAssets(null, null, MRisu.spriteModOwnerId(moduleId));
  }
  MRisu.AssetDB.evictAuxModule(moduleId);
  delete MRisu.state.auxModules[moduleId];
  await MRisu.saveAuxModules();
};

MRisu.importCharxToMarinara = async function importCharxToMarinara(parsedCharx, options = {}, onProgress) {
  const api = MRisu.createApi(MRisu.marinara);
  const report = (pct, msg) => {
    if (typeof onProgress === "function") onProgress(pct, msg);
  };

  let targetCharacterId = options.attachOnlyCharacterId || null;
  let importResult = null;
  let buildStats = null;

  if (!targetCharacterId) {
    report(10, "마리나라 캐릭터 양식(로어북·CBS·프롬프트 정규식) 변환 중...");
    const built = MRisu.buildMarinaraImportPayload(parsedCharx, options);
    buildStats = built.stats;

    report(20, "마리나라 서버에 캐릭터 및 로어북 등록 중...");
    importResult = await api("/import/st-character", {
      method: "POST",
      body: built.payload,
    });
    if (!importResult || !importResult.success || !importResult.characterId) {
      throw new Error((importResult && importResult.error) || "캐릭터 등록 실패");
    }
    targetCharacterId = importResult.characterId;
  }

  const assetTotal = parsedCharx.assets.length;
  report(30, `서버에 에셋 ${assetTotal}개 업로드 중...`);
  const uploadResult = await MRisu.AssetDB.uploadAssetsToServer(
    targetCharacterId,
    parsedCharx.assets,
    (done, total) => {
      const pct = total > 0 ? 30 + Math.round((done / total) * 55) : 85;
      report(pct, `서버에 에셋 업로드 중... (${done}/${total})`);
    },
  );

  report(88, "모듈 메타데이터 서버(캐릭터 카드 & 확장 스토리지) 저장 중...");
  const charName = (importResult && importResult.name) || parsedCharx.name;
  const moduleName = (parsedCharx.risum && parsedCharx.risum.module && parsedCharx.risum.module.name) || parsedCharx.name;
  const nonFolderRawLore = (Array.isArray(parsedCharx.rawLoreEntries) ? parsedCharx.rawLoreEntries : []).filter(
    (e) => !isRisuFolderDummy(e),
  );
  const hasDynamicLorebook = Boolean(
    (buildStats && buildStats.hasDynamicLorebook) ||
      MRisu.isDynamicLorebook(nonFolderRawLore, parsedCharx.defaultVariables),
  );

  const moduleRecord = {
    version: 3,
    storageBackend: "server-sprites",
    characterId: targetCharacterId,
    characterName: charName,
    moduleName,
    moduleNamespace: parsedCharx.moduleNamespace || "",
    hasDynamicLorebook,
    rawLorebook: hasDynamicLorebook ? nonFolderRawLore : [],
    togglesRaw: parsedCharx.togglesRaw || "",
    togglesSchema: Array.isArray(parsedCharx.togglesSchema) ? parsedCharx.togglesSchema : [],
    backgroundHTML: parsedCharx.backgroundHTML || "",
    defaultVariables: MRisu.evaluateInitialDefaultVars(parsedCharx.defaultVariables || {}),
    regexes: Array.isArray(parsedCharx.regexes) ? parsedCharx.regexes : [],
    triggers: Array.isArray(parsedCharx.triggers) ? parsedCharx.triggers : [],
    keyToExpr: uploadResult.keyToExpr,
    assetKeys: uploadResult.assetKeys,
    assetCount: uploadResult.assetCount,
    totalBytes: uploadResult.totalBytes,
    updatedAt: Date.now(),
  };

  await MRisu.AssetDB.saveCardModuleMeta(targetCharacterId, moduleRecord);
  MRisu.AssetDB.cacheModule(targetCharacterId, moduleRecord);
  await MRisu.AssetDB.deleteLocalBundle(targetCharacterId);

  const prev = MRisu.state.characters[targetCharacterId];
  const defaultToggles = MRisu.getDefaultToggleValues(parsedCharx.togglesSchema);
  const mergedToggles = prev && prev.toggles ? { ...defaultToggles, ...prev.toggles } : defaultToggles;

  await MRisu.saveCharacterMeta(targetCharacterId, {
    ...moduleRecord,
    name: charName,
    toggles: mergedToggles,
    toggleCount: Object.keys(defaultToggles).length,
    regexCount: moduleRecord.regexes.length,
    hasBackgroundHTML: Boolean(moduleRecord.backgroundHTML && moduleRecord.backgroundHTML.trim()),
  });

  if (MRisu.runtime && typeof MRisu.runtime.refreshAfterImport === "function") {
    await MRisu.runtime.refreshAfterImport(targetCharacterId);
  }

  report(100, "서버 저장 및 가져오기 완료");
  return {
    characterId: targetCharacterId,
    name: charName,
    importResult,
    buildStats,
    moduleRecord,
  };
};

MRisu.attachRisumToCharacter = async function attachRisumToCharacter(characterId, characterName, risumParsed, onProgress) {
  const report = (pct, msg) => {
    if (typeof onProgress === "function") onProgress(pct, msg);
  };
  const mod = risumParsed.module || {};
  const togglesRaw = String(mod.customModuleToggle || "");
  const togglesSchema = MRisu.parseRisuToggles(togglesRaw);
  const defaultVariables = MRisu.parseDefaultVariables(mod.defaultVariables);
  const backgroundHTML = String(mod.backgroundEmbedding || "");
  const regexes = Array.isArray(mod.regex) ? mod.regex : [];
  const triggers = Array.isArray(mod.trigger) ? mod.trigger : [];

  report(15, `서버에 모듈 에셋 ${risumParsed.assets.length}개 업로드 중...`);
  const uploadResult = await MRisu.AssetDB.uploadAssetsToServer(
    characterId,
    risumParsed.assets,
    (done, total) => {
      const pct = total > 0 ? 15 + Math.round((done / total) * 70) : 85;
      report(pct, `서버에 에셋 업로드 중... (${done}/${total})`);
    },
  );

  const moduleRecord = {
    version: 2,
    storageBackend: "server-sprites",
    characterId,
    characterName,
    moduleName: mod.name || characterName,
    togglesRaw,
    togglesSchema,
    backgroundHTML,
    defaultVariables,
    regexes,
    triggers,
    keyToExpr: uploadResult.keyToExpr,
    assetKeys: uploadResult.assetKeys,
    assetCount: uploadResult.assetCount,
    totalBytes: uploadResult.totalBytes,
    updatedAt: Date.now(),
  };

  report(90, "모듈 메타데이터 서버 저장 중...");
  await MRisu.AssetDB.saveCardModuleMeta(characterId, moduleRecord);
  MRisu.AssetDB.cacheModule(characterId, moduleRecord);
  await MRisu.AssetDB.deleteLocalBundle(characterId);

  const prev = MRisu.state.characters[characterId];
  const defaultToggles = MRisu.getDefaultToggleValues(togglesSchema);
  const mergedToggles = prev && prev.toggles ? { ...defaultToggles, ...prev.toggles } : defaultToggles;
  await MRisu.saveCharacterMeta(characterId, {
    ...moduleRecord,
    name: characterName,
    toggles: mergedToggles,
    toggleCount: Object.keys(defaultToggles).length,
    regexCount: regexes.length,
    hasBackgroundHTML: Boolean(backgroundHTML.trim()),
  });

  if (MRisu.runtime && typeof MRisu.runtime.refreshAfterImport === "function") {
    await MRisu.runtime.refreshAfterImport(characterId);
  }
  report(100, "모듈 서버 연결 완료");
  return moduleRecord;
};

MRisu.migrateLocalCharacterToServer = async function migrateLocalCharacterToServer(characterId, onProgress) {
  const report = (pct, msg) => {
    if (typeof onProgress === "function") onProgress(pct, msg);
  };
  const localMod = (await MRisu.AssetDB.getLocalIdbModule(characterId)) || (await MRisu.AssetDB.getModule(characterId));
  if (!localMod) {
    throw new Error("이전할 로컬 모듈 정보를 찾지 못했습니다.");
  }
  const localAssets = await MRisu.AssetDB.getLocalIdbAssets(characterId);
  report(10, `로컬 에셋 ${localAssets.length}개 서버로 업로드 중...`);

  const uploadResult = await MRisu.AssetDB.uploadAssetsToServer(
    characterId,
    localAssets,
    (done, total) => {
      const pct = total > 0 ? 10 + Math.round((done / total) * 75) : 85;
      report(pct, `서버 이전 중... (${done}/${total})`);
    },
  );

  const prev = MRisu.state.characters[characterId] || {};
  const togglesSchema = Array.isArray(localMod.togglesSchema) ? localMod.togglesSchema : [];
  const defaultToggles = MRisu.getDefaultToggleValues(togglesSchema);
  const mergedToggles = prev.toggles ? { ...defaultToggles, ...prev.toggles } : defaultToggles;

  const moduleRecord = {
    version: 2,
    storageBackend: "server-sprites",
    characterId,
    characterName: localMod.characterName || prev.name || characterId,
    moduleName: localMod.moduleName || prev.moduleName || localMod.characterName || "",
    togglesRaw: localMod.togglesRaw || "",
    togglesSchema,
    backgroundHTML: localMod.backgroundHTML || "",
    defaultVariables: localMod.defaultVariables || {},
    regexes: Array.isArray(localMod.regexes) ? localMod.regexes : [],
    triggers: Array.isArray(localMod.triggers) ? localMod.triggers : [],
    keyToExpr: uploadResult.keyToExpr,
    assetKeys: uploadResult.assetKeys,
    assetCount: uploadResult.assetCount,
    totalBytes: uploadResult.totalBytes,
    updatedAt: Date.now(),
  };

  report(90, "모듈 정의를 캐릭터 카드 및 확장 스토리지에 저장 중...");
  await MRisu.AssetDB.saveCardModuleMeta(characterId, moduleRecord);
  MRisu.AssetDB.cacheModule(characterId, moduleRecord);
  await MRisu.saveCharacterMeta(characterId, {
    ...moduleRecord,
    name: moduleRecord.characterName,
    toggles: mergedToggles,
    toggleCount: Object.keys(defaultToggles).length,
    regexCount: moduleRecord.regexes.length,
    hasBackgroundHTML: Boolean(moduleRecord.backgroundHTML && moduleRecord.backgroundHTML.trim()),
  });

  await MRisu.AssetDB.deleteLocalBundle(characterId);
  if (MRisu.runtime && typeof MRisu.runtime.refreshAfterImport === "function") {
    await MRisu.runtime.refreshAfterImport(characterId);
  }
  report(100, "서버 이전 완료");
  return moduleRecord;
};

MRisu.deleteCharacterModuleAndAssets = async function deleteCharacterModuleAndAssets(characterId, onProgress) {
  await MRisu.AssetDB.deleteServerAssets(characterId, onProgress);
  await MRisu.AssetDB.saveCardModuleMeta(characterId, null);
  await MRisu.AssetDB.deleteCharacterBundle(characterId);
  await MRisu.removeCharacterMeta(characterId);
};

/**
 * Sync toggle/default variables into Marinara chat metadata.macroVariables.
 * Strictly sends `{ macroVariables: patchMap }` alone with string values only.
 */
MRisu.syncChatMacroVariables = async function syncChatMacroVariables(chatId, characterIds, existingMeta = null, extraPatchVars = null) {
  if (!chatId || !Array.isArray(characterIds) || characterIds.length === 0) return false;
  const risuIds = characterIds.filter((id) => Boolean(MRisu.state.characters[id]));
  if (risuIds.length === 0) return false;

  const existingVars =
    existingMeta && existingMeta.macroVariables && typeof existingMeta.macroVariables === "object"
      ? existingMeta.macroVariables
      : {};

  const patchMap = {};
  let changed = false;

  for (const cid of risuIds) {
    const modRec = await MRisu.getMergedModule(cid);
    const effective = MRisu.getEffectiveChatVars(cid, modRec, existingMeta);
    for (const [k, v] of Object.entries(effective)) {
      const safeName = MRisu.toMarinaraVarName(k);
      const strVal = String(v != null ? v : "");
      if (strVal.length > 9000) continue;
      if (Object.keys(patchMap).length >= 420) break;
      if (existingVars[safeName] !== strVal) {
        patchMap[safeName] = strVal;
        changed = true;
      }
    }
  }

  if (extraPatchVars && typeof extraPatchVars === "object") {
    for (const [k, v] of Object.entries(extraPatchVars)) {
      const safeName = MRisu.toMarinaraVarName(k);
      const strVal = String(v != null ? v : "");
      if (strVal.length > 9500) continue;
      if (existingVars[safeName] !== strVal) {
        patchMap[safeName] = strVal;
        changed = true;
      }
    }
  }

  if (!changed) return false;

  const api = MRisu.createApi(MRisu.marinara);
  await api(`/chats/${encodeURIComponent(chatId)}/metadata`, {
    method: "PATCH",
    body: { macroVariables: patchMap },
  });
  if (existingMeta && typeof existingMeta === "object") {
    existingMeta.macroVariables = { ...(existingMeta.macroVariables || {}), ...patchMap };
  }
  return true;
};

MRisu.listMarinaraCharacters = async function listMarinaraCharacters() {
  const api = MRisu.createApi(MRisu.marinara);
  const normalizeRow = (row) => {
    if (!row || typeof row.id !== "string" || !row.id) return null;
    let parsed = {};
    if (row.data) {
      try {
        parsed = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
      } catch {}
    }
    return {
      id: row.id,
      name: String(row.name || parsed.name || row.id),
      avatarPath: row.avatarPath || row.avatarUrl || null,
    };
  };

  // Primary: catalog summary returns the entire character library in one lightweight response
  try {
    const catalogRes = await api("/characters/catalog?view=summary");
    const items = Array.isArray(catalogRes)
      ? catalogRes
      : Array.isArray(catalogRes && catalogRes.items)
        ? catalogRes.items
        : null;
    if (items) {
      return items.map(normalizeRow).filter(Boolean);
    }
  } catch {}

  // Fallback: drain paginated GET /api/characters?limit=100&offset=...
  const collected = [];
  let offset = 0;
  const limit = 100;
  while (offset < 2000) {
    const res = await api(`/characters?limit=${limit}&offset=${offset}`);
    const pageRows = Array.isArray(res)
      ? res
      : Array.isArray(res && res.items)
        ? res.items
        : Array.isArray(res && res.characters)
          ? res.characters
          : [];
    for (const r of pageRows) {
      const norm = normalizeRow(r);
      if (norm) collected.push(norm);
    }
    if (!res || !res.hasMore || pageRows.length === 0) break;
    offset += pageRows.length;
  }
  return collected;
};
