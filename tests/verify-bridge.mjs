import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.join(__dirname, "..", "extension.js");
const bundleCode = fs.readFileSync(bundlePath, "utf-8");

/* ===== Synthetic binary helpers (no external fixtures required) ===== */

function buildRPackEncodeMap(decodeMap) {
  const enc = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) enc[decodeMap[i]] = i;
  return enc;
}

function encodeRPack(bytes, encMap) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[i] = encMap[bytes[i]];
  return out;
}

function buildRisumBytes(moduleObj, assets, encMap) {
  const encoder = new TextEncoder();
  const payload = encoder.encode(JSON.stringify({ type: "risuModule", module: moduleObj }));
  const encodedMain = encodeRPack(payload, encMap);

  const chunks = [];
  const head = new Uint8Array(6);
  head[0] = 0x6f;
  head[1] = 0;
  new DataView(head.buffer).setUint32(2, encodedMain.length, true);
  chunks.push(head, encodedMain);

  for (const a of assets || []) {
    const encData = encodeRPack(a.bytes, encMap);
    const marker = new Uint8Array(5);
    marker[0] = 1;
    new DataView(marker.buffer).setUint32(1, encData.length, true);
    chunks.push(marker, encData);
  }
  chunks.push(new Uint8Array([0]));

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoreZip(fileMap) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [name, rawVal] of Object.entries(fileMap)) {
    const nameBytes = encoder.encode(name);
    const data = rawVal instanceof Uint8Array ? rawVal : encoder.encode(String(rawVal));
    const crc = crc32(data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); // store
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, data);
    centralParts.push(ch);
    offset += lh.length + data.length;
  }

  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Object.keys(fileMap).length, true);
  ev.setUint16(10, Object.keys(fileMap).length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...centralParts, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of all) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54,
  0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01,
  0x0d, 0x0a, 0x2d, 0xb4,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
  0xae, 0x42, 0x60, 0x82,
]);

/* ===== Shared Mock Marinara Backend ===== */

function createMockServer() {
  const calls = [];
  const characters = new Map();
  const spriteStore = new Map();
  const lorebooks = new Map();
  const regexScripts = new Map();
  const storage = { characters: {}, auxModules: {} };

  function makeFetch() {
    return async (url, init) => {
      const method = ((init && init.method) || "GET").toUpperCase();
      const body = init && typeof init.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ method, url, body });

      if (url === "/api/import/st-character" && method === "POST") {
        const id = "char_synth_01";
        characters.set(id, { id, name: body.data.name, data: JSON.parse(JSON.stringify(body.data)) });
        return new Response(JSON.stringify({ success: true, characterId: id, name: body.data.name }), { status: 200 });
      }
      if (url === "/api/characters/catalog?view=summary" && method === "GET") {
        const items = Array.from(characters.values()).map((c) => ({ id: c.id, name: c.name }));
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      if (url.startsWith("/api/characters/") && method === "GET") {
        const cid = decodeURIComponent(url.slice("/api/characters/".length));
        const row = characters.get(cid);
        return row ? new Response(JSON.stringify(row), { status: 200 }) : new Response("Not found", { status: 404 });
      }
      if (url.startsWith("/api/characters/") && method === "PATCH") {
        const cid = decodeURIComponent(url.slice("/api/characters/".length));
        const row = characters.get(cid);
        if (row && body && body.data && body.data.extensions) {
          row.data.extensions = { ...(row.data.extensions || {}), ...body.data.extensions };
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.startsWith("/api/sprites/")) {
        const owner = decodeURIComponent(url.slice("/api/sprites/".length).split("/")[0]);
        if (method === "POST" && body && body.expression) {
          const expr = String(body.expression);
          const sp = { expression: expr, url: `/api/sprites/${encodeURIComponent(owner)}/file/${encodeURIComponent(expr)}.png` };
          if (!spriteStore.has(owner)) spriteStore.set(owner, new Map());
          spriteStore.get(owner).set(expr, sp);
          return new Response(JSON.stringify(sp), { status: 200 });
        }
        if (method === "GET") {
          const list = spriteStore.has(owner) ? Array.from(spriteStore.get(owner).values()) : [];
          return new Response(JSON.stringify({ sprites: list }), { status: 200 });
        }
        if (method === "DELETE") {
          spriteStore.delete(owner);
          return new Response("", { status: 204 });
        }
      }
      if (url === "/api/lorebooks" && method === "POST") {
        const id = `lb_${lorebooks.size + 1}`;
        lorebooks.set(id, { id, ...body, entries: [] });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (url.endsWith("/entries") && method === "POST") {
        const lbId = decodeURIComponent(url.split("/")[3]);
        const lb = lorebooks.get(lbId);
        const entId = `ent_${calls.length}`;
        if (lb) lb.entries.push({ id: entId, ...body });
        return new Response(JSON.stringify({ id: entId }), { status: 200 });
      }
      if (url.startsWith("/api/lorebooks/") && method === "DELETE") {
        lorebooks.delete(decodeURIComponent(url.slice("/api/lorebooks/".length)));
        return new Response("", { status: 204 });
      }
      if (url === "/api/regex-scripts" && method === "POST") {
        const id = `rx_${regexScripts.size + 1}`;
        regexScripts.set(id, { id, ...body });
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (url.startsWith("/api/regex-scripts/") && method === "DELETE") {
        regexScripts.delete(decodeURIComponent(url.slice("/api/regex-scripts/".length)));
        return new Response("", { status: 204 });
      }
      return new Response("{}", { status: 200 });
    };
  }

  return { calls, characters, spriteStore, lorebooks, regexScripts, storage, makeFetch };
}

function createSandbox(server) {
  const sb = {
    console,
    Uint8Array, ArrayBuffer, DataView, TextDecoder, TextEncoder,
    DecompressionStream, Buffer, URL, FormData, Blob, Response,
    Map, Set, Math, JSON, Object, Array, String, Number, Boolean,
    RegExp, Error, Date, Promise, setTimeout, clearTimeout,
    globalThis: null,
    marinara: {
      storage: {
        async get() { return JSON.parse(JSON.stringify(server.storage)); },
        async patch(p) { Object.assign(server.storage, JSON.parse(JSON.stringify(p))); },
      },
      fetch: server.makeFetch(),
      onCleanup() {},
    },
  };
  sb.globalThis = sb;
  vm.runInNewContext(bundleCode, sb, { filename: "extension.js" });
  return sb;
}

const server = createMockServer();
const sb1 = createSandbox(server);
const MRisu = sb1.__MRisuInstance;
const encMap = buildRPackEncodeMap(MRisu.RPACK_DECODE_MAP);

// 1) Pure PNG guard
{
  let err = null;
  try {
    await MRisu.parseCharx(TINY_PNG);
  } catch (e) {
    err = e;
  }
  assert.ok(err && err.message.includes("일반 PNG 이미지"), `Unexpected PNG error: ${err}`);
  console.log("[1/5] Pure PNG guard PASSED");
}

// 2) Synthetic .charx (module.risum, Lua json global, dynamic lorebook, per-regex CBS, button/select)
const luaScript = `
listenEdit("editDisplay", function(triggerId, data)
  return string.gsub(data, "<StatusBox>(.-)</StatusBox>", "<div class=\\"status-card\\">%1</div>")
end)

function onFormSubmit(triggerId, formName, payloadJson)
  local parsed = json.decode(payloadJson)
  if parsed and parsed.data and parsed.data.route then
    setChatVar(triggerId, "ROUTE", tostring(parsed.data.route))
    setChatVar(triggerId, "STEP", "done")
    setChatVar(triggerId, "ITEMS", json.encode({ "Blade", "Shield" }))
    alertNormal(triggerId, "Route saved: " .. tostring(parsed.data.route))
  end
end

function onOutput(triggerId)
  local last = getChat(triggerId, -1)
  if last and last.data and string.find(last.data, "TURN_DONE") then
    setChatVar(triggerId, "TURN_COUNT", "2")
  end
end
`;

const innerModuleObj = {
  name: "Sample Module",
  namespace: "SAMPLE_MOD",
  customModuleToggle: "=설정=group\nmode=모드=select=기본,확장\nhud=HUD 끄기=checkbox\n=divider=표시=\nillust=일러스트 끄기=check=0\n==groupEnd",
  defaultVariables: "ROUTE=none\nSTEP=open\nTURN_COUNT=0\nITEMS={{array::Torch}}\nSLOTS={{dict::a=Empty}}\n{{//ignored comment}}\n",
  backgroundEmbedding: "<style>.status-card{color:#fff;}</style>",
  lorebook: [
    {
      comment: "Dynamic Entry",
      key: "hero",
      alwaysActive: false,
      content: "@@depth 0\nItems: {{#each {{getvar::ITEMS}} it}}{{slot::it}},{{/each}} | Math: {{? 2 + 3 * 4}} | Range: {{range::3}}",
    },
    {
      comment: "Folder Dummy",
      key: "\uf000folder:demo",
      alwaysActive: false,
      content: "",
    },
  ],
  regex: [
    {
      comment: "Panel Inject",
      type: "editdisplay",
      flag: "<order -100>",
      ableFlag: true,
      in: "$",
      out: "{{#if {{equal::{{chat_index}}::{{lastmessageid}}}}}}<div>{{dict_element::{{getvar::SLOTS}}::a}} {{button::적용::onFormSubmit}}</div>{{/if}}",
    },
    {
      comment: "Strip leftover dict tags",
      type: "editdisplay",
      flag: "g",
      ableFlag: true,
      in: "\\{\\{(dict|arr)_([\\s\\S]*?\\S)\\}\\}{2,}",
      out: "",
    },
    {
      comment: "Img shorthand",
      type: "editoutput",
      flag: "g",
      ableFlag: true,
      in: "\\[IMG:\\s*([^\\]]+)\\]",
      out: '<img src="$1">',
    },
    {
      comment: "State writer kept out of static regexes",
      type: "editoutput",
      flag: "g",
      ableFlag: true,
      in: "<Log>(.*?)</Log>",
      out: "{{setvar::LAST_LOG::$1}}",
    },
  ],
  trigger: [
    {
      comment: "Lua runtime",
      type: "manual",
      conditions: [],
      effect: [{ type: "triggerlua", code: luaScript }],
    },
  ],
  assets: [["Hero.smile", "", "png"]],
};

const innerRisumBytes = buildRisumBytes(innerModuleObj, [{ bytes: TINY_PNG }], encMap);
const cardJsonObj = {
  spec: "chara_card_v3",
  spec_version: "3.0",
  data: {
    name: "Sample Bot",
    description: "{{#when::toggle::mode::is::1}}EXTENDED{{/when}}{{#when::toggle::mode::is::0}}BASIC{{/when}}",
    first_mes: '<img src="Hero.smile">\n<form risu-form="setup"><select name="route"><option value="north">North</option></select></form>\n<StatusBox>HP 100</StatusBox>',
    alternate_greetings: ['<img="Hero.smile">\n<img="Unknown.pose">'],
    extensions: {
      risuai: {
        toggles: {}, // Verify empty object does NOT serialize to [object Object]
        defaultVariables: "",
        backgroundHTML: "",
      },
    },
    assets: [{ type: "icon", name: "main", uri: "embeded://assets/icon/main.png", ext: "png" }],
    character_book: {
      name: "Sample Lore",
      token_budget: 2048,
      entries: [
        {
          keys: ["hero"],
          comment: "Dynamic Card Entry",
          content: "@@depth 0\n{{#each {{getvar::ITEMS}} x}}[{{slot::x}}]{{/each}}",
          enabled: true,
          constant: true,
          insertion_order: 100,
        },
        {
          keys: ["\uf000folder:card"],
          comment: "Card Folder",
          content: "",
          enabled: true,
        },
      ],
    },
  },
};

const charxBytes = buildStoreZip({
  "card.json": JSON.stringify(cardJsonObj),
  "module.risum": innerRisumBytes,
  "assets/icon/main.png": TINY_PNG,
});

const parsedCharx = await MRisu.parseCharx(charxBytes);
let importedCharId = null;
{
  assert.equal(parsedCharx.isStandaloneModule, false);
  assert.equal(parsedCharx.togglesSchema.some((t) => JSON.stringify(t).includes("[object Object]")), false);
  assert.ok(!parsedCharx.togglesRaw.includes("[object Object]"));
  assert.equal(parsedCharx.assets.length, 1);

  const built = MRisu.buildMarinaraImportPayload(parsedCharx);
  assert.equal(built.stats.hasDynamicLorebook, true);
  assert.equal(built.payload.data.character_book.entries.length, 2);
  assert.ok(built.payload.data.character_book.token_budget >= 65536);
  assert.ok(built.payload.data.description.includes("var:toggle_mode"));
  assert.equal(
    built.payload.data.extensions.regex_scripts.some((s) => /\{\{setvar::/.test(s.replaceString)),
    false,
    "State-writer regex must not become static prompt regex",
  );

  // Import to mock server
  const res = await MRisu.importCharxToMarinara(parsedCharx);
  importedCharId = res.characterId;
  assert.equal(res.moduleRecord.assetCount, 1);

  // Verify dynamic lorebook expansion & chunks (16 sys + 12 d0)
  const vars = MRisu.evaluateInitialDefaultVars(parsedCharx.defaultVariables);
  const chunks = MRisu.evaluateDynamicLorebookChunks(res.moduleRecord, vars, "hero arrives", {
    charName: parsedCharx.name,
    userName: "Traveler",
    chatIndex: 0,
    lastMessageId: 0,
    role: "char",
  });
  assert.equal(Object.keys(chunks).length, 28);
  assert.ok(chunks.mrisu_dyn_d0_0.includes("14") && chunks.mrisu_dyn_d0_0.includes("Torch"));

  // Verify Lua session with built-in global json.decode/json.encode + editDisplay + per-regex CBS
  const msgs = [{ role: "char", content: parsedCharx.cardJson.data.first_mes }];
  const alerts = [];
  const luaSession = MRisu.createLuaSession(parsedCharx, {
    getChatVar: (k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : "null"),
    setChatVar: (k, v) => { vars[k] = String(v ?? ""); },
    getGlobalVar: (k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : "null"),
    cbs: (raw) => MRisu.evaluateCbs(raw, { charName: parsedCharx.name, userName: "Traveler", vars, allowVarWrite: false }),
    getPersonaName: () => "Traveler",
    getChatLength: () => msgs.length,
    getChat: (idx) => {
      const p = idx < 0 ? msgs.length + idx : idx;
      return msgs[p] ? { role: msgs[p].role, data: msgs[p].content } : null;
    },
    setChat: () => {},
    addChat: () => {},
    removeChat: () => {},
    reloadDisplay: () => {},
    alertNormal: (m) => alerts.push(m),
  });
  assert.ok(luaSession && luaSession.hasEditListeners("editDisplay"));
  const formRes = luaSession.callGlobal("onFormSubmit", "manual", "setup", JSON.stringify({ data: { route: "north" } }));
  assert.equal(formRes.ok, true);
  assert.equal(vars.ROUTE, "north");
  assert.deepEqual(JSON.parse(vars.ITEMS), ["Blade", "Shield"]);
  assert.equal(alerts[0], "Route saved: north");

  const displayHtml = MRisu.transformDisplayMessage(parsedCharx.cardJson.data.first_mes, parsedCharx, {
    charName: parsedCharx.name,
    userName: "Traveler",
    vars,
    chatIndex: 0,
    lastMessageId: 0,
    role: "char",
    luaSession,
    resolveAssetUrl: (k) => MRisu.AssetDB.resolveAssetUrlSync(importedCharId, k),
  });
  assert.equal((displayHtml.match(/\{\{|\}\}/g) || []).length, 0, "Zero stray braces allowed");
  assert.ok(displayHtml.includes('class="button mrisu-trigger-btn"'));
  assert.ok(displayHtml.includes('class="status-card"'));
  assert.ok(displayHtml.includes('<form risu-form="setup">'));
  assert.ok(displayHtml.includes("/api/sprites/mrisu_char_synth_01/file/"));

  msgs.push({ role: "char", content: "TURN_DONE" });
  luaSession.callGlobal("onOutput", "output");
  assert.equal(vars.TURN_COUNT, "2");
  console.log("[2/5] Synthetic .charx, CBS, Lua json global, and dynamic lorebook PASSED");
}

// 3) Asset-only auxiliary .risum module
{
  const assetRisumBytes = buildRisumBytes(
    {
      name: "Character Pack",
      namespace: "CHAR_ASSET",
      customModuleToggle: "old_toggle=Old Toggle=check",
      backgroundEmbedding: "<style>.asset-table{max-width:{limit};border:2px solid {border};background:{background};}</style>",
      lorebook: [
        { comment: "Old Lore", key: "old", alwaysActive: true, content: "Should be stripped" },
        { comment: "Image Command", key: "", alwaysActive: true, content: "@@depth 0\n{{#if {{getglobalvar::toggle_old_toggle}}}}\n## Image Command Instructions\n- <img=\"Hero.smile\">\n{{/if}}" },
      ],
      regex: [
        { comment: "Limit", type: "editdisplay", in: "\\{limit\\}", out: "420px" },
        { comment: "Old Regex", type: "editoutput", in: "abc", out: "def" },
      ],
      trigger: [{ comment: "Dummy", type: "manual", effect: [] }],
      assets: [["Hero.smile", "", "png"], ["Hero.serious", "", "png"]],
    },
    [{ bytes: TINY_PNG }, { bytes: TINY_PNG }],
    encMap,
  );
  const risumParsed = MRisu.parseRisum(assetRisumBytes);
  const aux = await MRisu.registerAuxModule({
    kind: "risum",
    data: risumParsed,
    fileName: "character_pack.risum",
    assetsOnly: true,
    keepAssetCss: true,
    includeAssetCommandLore: true,
  });
  assert.equal(aux.assetsOnly, true);
  assert.equal(aux.namespace, "CHAR_ASSET");
  assert.equal(aux.assetCount, 2);
  assert.equal(aux.regexes.length, 0);
  assert.equal(aux.triggers.length, 0);
  assert.equal(aux.rawLoreEntries.length, 1);
  assert.ok(!aux.rawLoreEntries[0].content.includes("toggle_old_toggle"));
  const toggleKey = Object.keys(MRisu.getDefaultToggleValues(aux.togglesSchema))[0];
  assert.equal(MRisu.getDefaultToggleValues(aux.togglesSchema)[toggleKey], "1");

  await MRisu.attachAuxModuleToCharacter(importedCharId, "Sample Bot", aux.id);
  await MRisu.AssetDB.preloadAuxModuleAssetUrls(aux.id);
  const merged = await MRisu.getMergedModule(importedCharId);
  const css = MRisu.renderBackgroundCss(merged, {});
  assert.ok(css.includes(".asset-table") && css.includes("480px") && !/\{(?:limit|border|background)\}/.test(css));

  const previewHtml = MRisu.transformDisplayMessage('<img="Hero.smile">\n<img="Unknown.pose">', merged, {
    charName: "Sample Bot",
    userName: "Traveler",
    vars: {},
    namespaceAssets: merged.namespaceAssets,
    resolveAssetUrl: (k) => MRisu.AssetDB.resolveAssetUrlWithAuxSync(importedCharId, k, [aux.id]),
  });
  assert.equal((previewHtml.match(/<img\b/gi) || []).length, 1);
  assert.ok(!previewHtml.includes("Unknown.pose"));
  await MRisu.detachAuxModuleFromCharacter(importedCharId, aux.id);

  // Legacy [object Object] toggle sanitization check
  assert.equal(
    MRisu.sanitizeTogglesSchema([
      { kind: "check", key: "[object Object]", label: "[object Object]", varName: "toggle_[object Object]" },
      { kind: "check", key: "ok", label: "OK", varName: "toggle_ok" },
    ]).length,
    1,
  );
  console.log("[3/5] Asset-only .risum module & CSS/toggle sanitization PASSED");
}

// 4) Cross-browser server sync simulation
{
  const sb2 = createSandbox(server);
  const MRisu2 = sb2.__MRisuInstance;
  await MRisu2.loadState();
  const fetchedMod = await MRisu2.AssetDB.getModule(importedCharId);
  assert.ok(fetchedMod && fetchedMod.assetCount === 1);
  await MRisu2.AssetDB.preloadCharacterAssetUrls(importedCharId);
  const url = MRisu2.AssetDB.resolveAssetUrlSync(importedCharId, "Hero.smile");
  assert.ok(url.startsWith(`/api/sprites/${encodeURIComponent(MRisu2.spriteOwnerId(importedCharId))}/file/`));
  console.log("[4/5] Cross-browser server sync PASSED");
}

// 5) Empty-sprite caching, 429 backoff, and destroy lifecycle guards
{
  const emptyId = "char_empty_01";
  const before = server.calls.filter((c) => c.url === `/api/sprites/mrisu_${emptyId}`).length;
  const [m1, m2] = await Promise.all([
    MRisu.AssetDB.preloadCharacterAssetUrls(emptyId),
    MRisu.AssetDB.preloadCharacterAssetUrls(emptyId),
  ]);
  assert.equal(m1.size, 0);
  assert.equal(m2.size, 0);
  assert.equal(MRisu.AssetDB.hasPreloadedAssets(emptyId), true);
  await MRisu.AssetDB.preloadCharacterAssetUrls(emptyId);
  const after = server.calls.filter((c) => c.url === `/api/sprites/mrisu_${emptyId}`).length;
  assert.equal(after - before, 1);

  const rateId = "char_429_01";
  const origFetch = sb1.marinara.fetch;
  let rateHits = 0;
  sb1.marinara.fetch = async (url, init) => {
    if (url === `/api/sprites/mrisu_${rateId}`) {
      rateHits += 1;
      return new Response(JSON.stringify({ error: "Too many requests", retryAfter: 1 }), { status: 429 });
    }
    return origFetch(url, init);
  };
  await MRisu.AssetDB.preloadCharacterAssetUrls(rateId);
  await MRisu.AssetDB.preloadCharacterAssetUrls(rateId);
  assert.equal(rateHits, 1);
  assert.equal(MRisu.AssetDB.hasPreloadedAssets(rateId), true);
  sb1.marinara.fetch = origFetch;

  let rafCount = 0;
  const cleanupErrors = [];
  const origWarn = console.warn;
  console.warn = (...a) => cleanupErrors.push(a.join(" "));
  sb1.window = { fetch: async (u) => new Response(JSON.stringify({ passthrough: u }), { status: 200 }) };
  sb1.requestAnimationFrame = () => { rafCount += 1; return rafCount; };
  MRisu.runtime.installFetchHook();
  const wrapped = sb1.window.fetch;
  sb1.window.fetch = async (u, init) => wrapped(u, init);
  MRisu.destroy();
  assert.equal(MRisu.destroyed, true);
  assert.equal(cleanupErrors.length, 0, `Cleanup errors: ${cleanupErrors.join("; ")}`);
  MRisu.runtime.scheduleRender(true);
  assert.equal(rafCount, 0);

  let aborted = false;
  try {
    await MRisu.createApi(sb1.marinara)("/sprites/mrisu_blocked");
  } catch (e) {
    aborted = Boolean(e && e.aborted);
  }
  assert.equal(aborted, true);
  const pRes = await sb1.window.fetch("/api/health");
  assert.equal((await pRes.json()).passthrough, "/api/health");
  console.warn = origWarn;
  console.log("[5/5] Empty-sprite cache, 429 backoff, and destroy guards PASSED");
}
