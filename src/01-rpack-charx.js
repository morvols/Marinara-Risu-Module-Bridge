/* RPack 256-byte decoder, ZIP reader, .risum / .charx parser, and Risu toggle DSL parser */

const RPACK_DECODE_MAP = new Uint8Array([
  0x2c, 0xf7, 0x84, 0x8b, 0xc9, 0x65, 0xfb, 0xb6, 0x9f, 0xae, 0xb3, 0x03, 0x2d, 0x01, 0x69, 0x74,
  0x1f, 0xe4, 0xa3, 0xec, 0xee, 0x5c, 0x34, 0x21, 0x93, 0x4a, 0x0f, 0x6a, 0xe2, 0x62, 0x02, 0x9e,
  0x22, 0x9c, 0xfd, 0x3c, 0xfc, 0x71, 0xc7, 0xc6, 0xad, 0x59, 0x67, 0x05, 0x70, 0x6d, 0x8a, 0x44,
  0x12, 0xfa, 0x24, 0x86, 0x5f, 0xaf, 0xd1, 0x7a, 0x47, 0xce, 0xfe, 0x50, 0x63, 0xdd, 0x51, 0x06,
  0x6f, 0x18, 0xe0, 0x52, 0xa8, 0x09, 0x9d, 0x56, 0x73, 0x4c, 0xb8, 0x53, 0x6c, 0xc3, 0xa0, 0x0e,
  0x19, 0xcf, 0x3e, 0x0d, 0x7e, 0x07, 0x32, 0x68, 0x46, 0xea, 0x48, 0xf9, 0x99, 0x2e, 0xab, 0xa4,
  0x49, 0x20, 0x5e, 0x55, 0x35, 0x38, 0x0c, 0xbc, 0xd3, 0xb1, 0x58, 0x16, 0x79, 0x28, 0x0a, 0x1a,
  0xe1, 0xf2, 0xcd, 0xc4, 0x39, 0xdb, 0xa2, 0xba, 0x60, 0x72, 0x76, 0x7d, 0x95, 0xef, 0x7f, 0xc8,
  0xc0, 0xde, 0x37, 0x94, 0xbf, 0xb5, 0x14, 0x81, 0x92, 0x25, 0x45, 0xac, 0xe7, 0xf5, 0x66, 0xa7,
  0x2b, 0x36, 0x5a, 0xc1, 0x13, 0xe3, 0x4b, 0x3a, 0xe8, 0x8d, 0x83, 0x1b, 0x7c, 0x27, 0xb0, 0x9a,
  0x42, 0xeb, 0x87, 0xaa, 0xdc, 0x54, 0x8e, 0x78, 0x26, 0xd2, 0x57, 0x29, 0xd4, 0xb7, 0xf8, 0x2f,
  0x8f, 0x89, 0x75, 0xf0, 0x41, 0x77, 0xc2, 0x1e, 0xff, 0xd8, 0x15, 0x11, 0xe5, 0x04, 0x97, 0x17,
  0xf3, 0x31, 0xd0, 0x9b, 0x00, 0xd7, 0xca, 0xb4, 0x4f, 0x2a, 0x3b, 0xd9, 0xb2, 0x6b, 0xda, 0x5d,
  0xa1, 0x3f, 0x30, 0x61, 0xbd, 0x91, 0x3d, 0x4e, 0xe6, 0xdf, 0xbe, 0x4d, 0x82, 0x8c, 0x1d, 0x23,
  0x10, 0x98, 0x64, 0xf4, 0x85, 0x33, 0x7b, 0x90, 0x43, 0xbb, 0xa9, 0x88, 0xf1, 0xd6, 0xa5, 0x1c,
  0xf6, 0xcc, 0x6e, 0xb9, 0x5b, 0x0b, 0x96, 0xed, 0xd5, 0xe9, 0xc5, 0xcb, 0x08, 0xa6, 0x80, 0x40
]);

MRisu.RPACK_DECODE_MAP = RPACK_DECODE_MAP;

const MRISU_TEXT_DECODER = new TextDecoder("utf-8");

MRisu.decodeRPack = function decodeRPack(input) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i += 1) {
    out[i] = RPACK_DECODE_MAP[src[i]];
  }
  return out;
};

MRisu.extToMime = function extToMime(ext) {
  const clean = String(ext || "").replace(/^\./, "").toLowerCase();
  const map = {
    webp: "image/webp",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    avif: "image/avif",
    svg: "image/svg+xml",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    mp4: "video/mp4",
    webm: "video/webm",
  };
  return map[clean] || "application/octet-stream";
};

MRisu.bytesToBase64 = function bytesToBase64(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    return Buffer.from(src).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < src.length; i += chunkSize) {
    const slice = src.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
};

MRisu.normalizeAssetKey = function normalizeAssetKey(name) {
  let s = String(name || "").trim();
  s = s.replace(/^["']|["']$/g, "");
  s = s.replace(/\.(webp|png|jpe?g|gif|avif|svg)$/i, "");
  return s.toLowerCase().trim();
};

MRisu.assetKeyAliases = function assetKeyAliases(name) {
  const base = MRisu.normalizeAssetKey(name);
  if (!base) return [];
  const aliases = new Set([base]);
  const underscored = base.replace(/[\s\-]+/g, "_").replace(/_+/g, "_");
  aliases.add(underscored);
  aliases.add(base.replace(/[_\s\-]+/g, ""));
  return Array.from(aliases);
};

MRisu.spriteModOwnerId = function spriteModOwnerId(moduleId) {
  const safe = String(moduleId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  if (!safe) {
    throw new Error("Invalid module ID for sprite namespace");
  }
  return `mrisu_mod_${safe}`;
};

MRisu.makeModuleId = function makeModuleId(name) {
  const base = String(name || "module")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28);
  const hash = fnv1aHex(String(name || "module").trim().toLowerCase());
  return base ? `${base}_${hash}` : `mod_${hash}`;
};

MRisu.parseLoreDecorators = function parseLoreDecorators(rawContent) {
  const src = String(rawContent || "").replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const decorators = {
    depth: null,
    reverseDepth: null,
    role: null,
    dontActivate: false,
    scanDepth: null,
    probability: null,
    raw: [],
  };

  let idx = 0;
  while (idx < lines.length) {
    const trimmed = lines[idx].trim();
    if (!trimmed.startsWith("@@")) break;
    decorators.raw.push(trimmed);
    const body = trimmed.slice(2).trim();
    const parts = body.split(/\s+/);
    const cmd = (parts[0] || "").toLowerCase();
    const arg = parts.slice(1).join(" ").trim();

    if (cmd === "depth") {
      const n = parseInt(arg, 10);
      if (Number.isFinite(n) && n >= 0) decorators.depth = n;
    } else if (cmd === "reverse_depth") {
      const n = parseInt(arg, 10);
      if (Number.isFinite(n) && n >= 0) decorators.reverseDepth = n;
    } else if (cmd === "role") {
      const r = arg.toLowerCase();
      if (r === "system" || r === "user" || r === "assistant") decorators.role = r;
    } else if (cmd === "dont_activate") {
      decorators.dontActivate = true;
    } else if (cmd === "scan_depth") {
      const n = parseInt(arg, 10);
      if (Number.isFinite(n) && n >= 0) decorators.scanDepth = n;
    } else if (cmd === "probability") {
      const n = parseFloat(arg);
      if (Number.isFinite(n)) decorators.probability = n;
    }
    idx += 1;
  }

  return {
    cleanContent: lines.slice(idx).join("\n"),
    decorators,
  };
};

function normalizeLoreEntryForCompare(entry) {
  if (!entry || typeof entry !== "object") return "";
  const comment = String(entry.comment || entry.name || "").trim();
  const content = String(entry.content || "").replace(/\r\n/g, "\n").trim();
  return `${comment}\u0000${content}`;
}

function normalizeModuleLoreToV3(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (Array.isArray(entry.keys)) return entry;
  const rawKey = typeof entry.key === "string" ? entry.key : "";
  const keys = rawKey
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const rawSecond = typeof entry.secondkey === "string" ? entry.secondkey : "";
  const secondaryKeys = rawSecond
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return {
    keys,
    secondary_keys: secondaryKeys,
    content: String(entry.content || ""),
    comment: String(entry.comment || ""),
    enabled: entry.enabled !== false,
    constant: Boolean(entry.alwaysActive || entry.constant),
    selective: Boolean(entry.selective || secondaryKeys.length > 0),
    use_regex: Boolean(entry.useRegex || entry.use_regex),
    insertion_order: Number.isFinite(Number(entry.insertorder)) ? Number(entry.insertorder) : 100,
    extensions: entry.extensions && typeof entry.extensions === "object" ? entry.extensions : {},
  };
}

MRisu.dedupeLoreEntries = function dedupeLoreEntries(cardEntries, moduleEntries) {
  const seen = new Set();
  const out = [];
  for (const e of Array.isArray(cardEntries) ? cardEntries : []) {
    if (!e || typeof e !== "object") continue;
    const sig = normalizeLoreEntryForCompare(e);
    if (sig && seen.has(sig)) continue;
    if (sig) seen.add(sig);
    out.push(e);
  }
  for (const raw of Array.isArray(moduleEntries) ? moduleEntries : []) {
    const e = normalizeModuleLoreToV3(raw);
    if (!e) continue;
    const sig = normalizeLoreEntryForCompare(e);
    if (sig && seen.has(sig)) continue;
    if (sig) seen.add(sig);
    out.push(e);
  }
  return out;
};

function base64ToUint8Array(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
    return new Uint8Array(Buffer.from(clean, "base64"));
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function tryExtractPngCardJson(bytes) {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let ccv3 = null;
  let chara = null;
  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type =
      String.fromCharCode(bytes[pos + 4]) +
      String.fromCharCode(bytes[pos + 5]) +
      String.fromCharCode(bytes[pos + 6]) +
      String.fromCharCode(bytes[pos + 7]);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > bytes.length) break;
    if (type === "tEXt") {
      let nul = -1;
      for (let i = dataStart; i < dataEnd; i += 1) {
        if (bytes[i] === 0) {
          nul = i;
          break;
        }
      }
      if (nul !== -1) {
        let kw = "";
        for (let i = dataStart; i < nul; i += 1) kw += String.fromCharCode(bytes[i]);
        const lowKw = kw.toLowerCase();
        if (lowKw === "ccv3" || lowKw === "chara") {
          let val = "";
          for (let i = nul + 1; i < dataEnd; i += 1) val += String.fromCharCode(bytes[i]);
          try {
            const decoded = JSON.parse(MRISU_TEXT_DECODER.decode(base64ToUint8Array(val)));
            if (lowKw === "ccv3") ccv3 = decoded;
            else chara = decoded;
          } catch {}
        }
      }
    }
    pos = dataEnd + 4;
    if (type === "IEND") break;
  }
  return ccv3 || chara;
}

MRisu.spriteOwnerId = function spriteOwnerId(characterId) {
  const cid = String(characterId || "").trim();
  if (!cid || cid.includes("..") || /[/\\\u0000]/.test(cid)) {
    throw new Error("Invalid character ID for sprite namespace");
  }
  return `mrisu_${cid}`;
};

function fnv1aHex(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Convert any asset key into a deterministic, ASCII-safe Marinara sprite expression handle.
 * Prefixing with `a_` prevents Marinara's `^full[_\s-]+` stripping rule from altering handles.
 */
MRisu.toSpriteHandle = function toSpriteHandle(rawKey, usedHandles) {
  const norm = MRisu.normalizeAssetKey(rawKey);
  let base = "";
  if (/^[a-z0-9_-]{1,120}$/.test(norm)) {
    const cleaned = norm.replace(/^[-_]+|[-_]+$/g, "");
    base = cleaned ? `a_${cleaned}` : "a_asset";
  } else {
    const hash = fnv1aHex(norm || "asset");
    const ascii = norm
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60);
    base = ascii ? `a_${ascii}_${hash}` : `a_u_${hash}`;
  }
  if (!usedHandles) return base;
  let candidate = base;
  let suffix = 2;
  while (usedHandles.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedHandles.add(candidate);
  return candidate;
};

async function inflateRawBytes(compressed) {
  if (typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    const writePromise = writer
      .write(compressed)
      .then(() => writer.close())
      .catch((err) => {
        try {
          reader.cancel(err);
        } catch {}
        throw err;
      });

    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await writePromise;

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
  throw new Error("DecompressionStream('deflate-raw') is not available in this runtime");
}

MRisu.unzipEntries = async function unzipEntries(arrayBuffer) {
  const bytes =
    arrayBuffer instanceof Uint8Array
      ? arrayBuffer
      : new Uint8Array(arrayBuffer instanceof ArrayBuffer ? arrayBuffer : arrayBuffer.buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (0x06054b50)
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP/.charx archive: End of Central Directory not found");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const result = new Map();

  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory header at index ${i}`);
    }
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const fileNameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const fileNameBytes = bytes.subarray(pos + 46, pos + 46 + fileNameLen);
    const fileName = MRISU_TEXT_DECODER.decode(fileNameBytes);
    pos += 46 + fileNameLen + extraLen + commentLen;

    if (fileName.endsWith("/")) continue;

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for "${fileName}"`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let fileBytes;
    if (method === 0) {
      fileBytes = rawSlice.slice();
    } else if (method === 8) {
      fileBytes = await inflateRawBytes(rawSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for "${fileName}"`);
    }
    result.set(fileName, fileBytes);
  }

  return result;
};

MRisu.parseRisum = function parseRisum(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 6) {
    throw new Error("Invalid .risum file: too short");
  }
  const magic = bytes[0];
  const version = bytes[1];
  if (magic !== 0x6f) {
    throw new Error(`Invalid .risum magic byte: 0x${magic.toString(16)} (expected 0x6f)`);
  }
  if (version !== 0) {
    throw new Error(`Unsupported .risum version: ${version}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mainLen = view.getUint32(2, true);
  if (6 + mainLen > bytes.length) {
    throw new Error("Invalid .risum file: truncated main payload");
  }

  const decodedMain = MRisu.decodeRPack(bytes.subarray(6, 6 + mainLen));
  const jsonText = MRISU_TEXT_DECODER.decode(decodedMain);
  const parsed = JSON.parse(jsonText);
  const mod = parsed && parsed.module ? parsed.module : parsed;

  const assetsMeta = Array.isArray(mod && mod.assets) ? mod.assets : [];
  const assets = [];
  let pos = 6 + mainLen;
  let assetIndex = 0;

  while (pos < bytes.length) {
    const mark = bytes[pos];
    pos += 1;
    if (mark === 0) break;
    if (mark !== 1) break;
    if (pos + 4 > bytes.length) break;
    const len = view.getUint32(pos, true);
    pos += 4;
    if (pos + len > bytes.length) break;
    const rawAsset = MRisu.decodeRPack(bytes.subarray(pos, pos + len));
    pos += len;

    const meta = assetsMeta[assetIndex] || [];
    const name = String(meta[0] || `asset_${assetIndex}`);
    const ext = String(meta[2] || "webp").toLowerCase();
    assets.push({
      name,
      key: MRisu.normalizeAssetKey(name),
      ext,
      mimeType: MRisu.extToMime(ext),
      bytes: rawAsset,
    });
    assetIndex += 1;
  }

  return {
    type: parsed && parsed.type ? parsed.type : "risuModule",
    module: mod || {},
    assets,
  };
};

MRisu.parseRisuToggles = function parseRisuToggles(toggleText) {
  const raw = String(toggleText || "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return [];
  const lines = raw.split("\n");
  const schema = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line === "==groupEnd") {
      schema.push({ kind: "groupEnd" });
      continue;
    }
    if (line === "==divider") {
      schema.push({ kind: "divider", label: "" });
      continue;
    }
    if (line.startsWith("=divider=")) {
      const label = line.slice(9).replace(/=+$/, "").trim();
      schema.push({ kind: "divider", label });
      continue;
    }
    if (line.endsWith("==group")) {
      schema.push({ kind: "groupStart", label: line.slice(0, -7).trim() || "설정" });
      continue;
    }

    const parts = line.split("=");
    const key = (parts[0] || "").trim();
    if (!key) continue;
    const label = (parts[1] || key).trim();
    const type = (parts[2] || "check").trim().toLowerCase();
    const varName = `toggle_${key}`;

    if (type === "select") {
      const optStr = parts.slice(3).join("=");
      const options = optStr
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      schema.push({
        kind: "select",
        key,
        varName,
        label,
        options: options.length > 0 ? options : ["기본"],
        defaultValue: "0",
      });
    } else if (type === "text") {
      const defVal = parts.slice(3).join("=");
      schema.push({
        kind: "text",
        key,
        varName,
        label,
        defaultValue: defVal || "",
      });
    } else if (type === "caption") {
      schema.push({
        kind: "caption",
        key,
        label,
      });
    } else if (type === "checkbox" || type === "check") {
      const rawDef = (parts[3] || "").trim().toLowerCase();
      schema.push({
        kind: "check",
        key,
        varName,
        label,
        defaultValue: rawDef === "1" || rawDef === "true" ? "1" : "0",
      });
    } else {
      const rawDef = (parts[3] || "").trim().toLowerCase();
      schema.push({
        kind: "check",
        key,
        varName,
        label,
        defaultValue: rawDef === "1" || rawDef === "true" ? "1" : "0",
      });
    }
  }

  return schema;
};

MRisu.sanitizeTogglesSchema = function sanitizeTogglesSchema(schema) {
  if (!Array.isArray(schema)) return [];
  return schema.filter((item) => {
    if (!item || typeof item !== "object") return false;
    const key = String(item.key || "").trim();
    const label = String(item.label || "").trim();
    if (key === "[object Object]" || label === "[object Object]") return false;
    if (item.varName && String(item.varName).includes("[object Object]")) return false;
    return true;
  });
};

MRisu.getDefaultToggleValues = function getDefaultToggleValues(schema) {
  const out = {};
  for (const item of MRisu.sanitizeTogglesSchema(schema)) {
    if (item && item.varName) {
      out[item.varName] = String(item.defaultValue != null ? item.defaultValue : "0");
    }
  }
  return out;
};

MRisu.parseDefaultVariables = function parseDefaultVariables(text) {
  const out = {};
  let raw = String(text || "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return out;
  // Strip Risu comment tags like {{//...}} or {{/comment}} before splitting key=value lines
  raw = raw.replace(/\{\{\/\/?[^{}]*\}\}/g, "");
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && /^[A-Za-z0-9_.\-$]+$/.test(key)) {
      out[key] = val;
    }
  }
  return out;
};

MRisu.isDynamicLorebook = function isDynamicLorebook(entries, defaultVars) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length > 60) return true;
  if (defaultVars && typeof defaultVars === "object") {
    for (const v of Object.values(defaultVars)) {
      if (String(v || "").length > 9000) return true;
    }
  }
  const dynRe = /\{\{(?:#each\b|slot::|dict_element::|array_element::|array_length::|range::|\?\s)/i;
  return list.some((e) => e && dynRe.test(String(e.content || "")));
};

function resolveZipEntry(entries, uri) {
  if (!uri) return null;
  const cleaned = String(uri)
    .replace(/^embeded:\/\//i, "")
    .replace(/^embedded:\/\//i, "")
    .replace(/^\/+/, "");
  if (entries.has(cleaned)) return { path: cleaned, bytes: entries.get(cleaned) };
  const lower = cleaned.toLowerCase();
  for (const [k, v] of entries.entries()) {
    if (k.toLowerCase() === lower) return { path: k, bytes: v };
  }
  return null;
}

MRisu.parseCharx = async function parseCharx(arrayBuffer) {
  const topBytes =
    arrayBuffer instanceof Uint8Array
      ? arrayBuffer
      : new Uint8Array(arrayBuffer instanceof ArrayBuffer ? arrayBuffer : arrayBuffer.buffer);

  // Detect pure PNG images or PNG-embedded ST/Risu cards cleanly
  if (
    topBytes.length >= 8 &&
    topBytes[0] === 0x89 &&
    topBytes[1] === 0x50 &&
    topBytes[2] === 0x4e &&
    topBytes[3] === 0x47
  ) {
    const embeddedCard = tryExtractPngCardJson(topBytes);
    if (!embeddedCard) {
      throw new Error("업로드한 파일은 일반 PNG 이미지입니다 (내장된 리스 캐릭터 카드나 .charx/.risum 모듈 데이터가 없습니다).");
    }
    const pData = embeddedCard.data || embeddedCard;
    const pExt = (pData && pData.extensions) || {};
    const pRisu = pExt.risuai || {};
    const togglesRaw = [pRisu.toggles, pRisu.customModuleToggle]
      .filter((x) => typeof x === "string" && x.trim())
      .join("\n");
    return {
      cardJson: embeddedCard,
      name: String(pData.name || "Unknown"),
      creator: String(pData.creator || ""),
      version: String(pData.character_version || ""),
      avatarDataUrl: `data:image/png;base64,${MRisu.bytesToBase64(topBytes)}`,
      assets: [],
      totalAssetBytes: 0,
      rawLoreEntries: pData.character_book && Array.isArray(pData.character_book.entries) ? pData.character_book.entries : [],
      moduleLorebook: [],
      loreSettings: pRisu.loreSettings || null,
      togglesRaw,
      togglesSchema: MRisu.parseRisuToggles(togglesRaw),
      defaultVariables: MRisu.parseDefaultVariables(pRisu.defaultVariables),
      backgroundHTML: typeof pRisu.backgroundHTML === "string" ? pRisu.backgroundHTML : "",
      risum: null,
      regexes: Array.isArray(pRisu.customScripts) ? pRisu.customScripts : [],
      triggers: Array.isArray(pRisu.triggerscript) ? pRisu.triggerscript : [],
      risuai: pRisu,
      isStandaloneModule: false,
      moduleNamespace: String(pRisu.moduleNamespace || ""),
    };
  }

  const entries = await MRisu.unzipEntries(topBytes);
  const cardEntry = entries.get("card.json");
  if (!cardEntry) {
    throw new Error("유효하지 않은 .charx 파일입니다: 루트에 card.json이 없습니다.");
  }

  const cardJson = JSON.parse(MRISU_TEXT_DECODER.decode(cardEntry));
  const data = cardJson && cardJson.data ? cardJson.data : cardJson;
  const ext = (data && data.extensions) || {};
  const risuai = ext.risuai || {};

  let risum = null;
  const risumEntry = entries.get("module.risum");
  if (risumEntry) {
    risum = MRisu.parseRisum(risumEntry);
  }

  // Extract main icon
  let avatarDataUrl = null;
  let avatarBytes = null;
  let avatarExt = "png";
  const cardAssets = Array.isArray(data.assets) ? data.assets : [];

  const mainIconMeta =
    cardAssets.find((a) => a && a.type === "icon" && a.name === "main") ||
    cardAssets.find((a) => a && a.type === "icon");
  if (mainIconMeta && mainIconMeta.uri) {
    const resolved = resolveZipEntry(entries, mainIconMeta.uri);
    if (resolved) {
      avatarBytes = resolved.bytes;
      avatarExt = String(mainIconMeta.ext || resolved.path.split(".").pop() || "png").toLowerCase();
    }
  }
  if (!avatarBytes) {
    for (const [pathKey, bytes] of entries.entries()) {
      if (/^assets\/icon\/images?\/main\.(png|webp|jpe?g|gif)$/i.test(pathKey)) {
        avatarBytes = bytes;
        avatarExt = pathKey.split(".").pop().toLowerCase();
        break;
      }
    }
  }
  if (avatarBytes) {
    const mime = MRisu.extToMime(avatarExt);
    avatarDataUrl = `data:${mime};base64,${MRisu.bytesToBase64(avatarBytes)}`;
  }

  // Extract non-icon standing / misc assets
  const assetMap = new Map();
  let totalAssetBytes = 0;

  for (const a of cardAssets) {
    if (!a || a.type === "icon") continue;
    const resolved = resolveZipEntry(entries, a.uri);
    if (!resolved) continue;
    const extName = String(a.ext || resolved.path.split(".").pop() || "webp").toLowerCase();
    const rawName = String(a.name || resolved.path.split("/").pop().replace(/\.[^.]+$/, ""));
    const key = MRisu.normalizeAssetKey(rawName);
    if (!key) continue;
    const mimeType = MRisu.extToMime(extName);
    assetMap.set(key, {
      name: rawName,
      key,
      ext: extName,
      mimeType,
      bytes: resolved.bytes,
      source: "charx",
    });
    totalAssetBytes += resolved.bytes.byteLength;
  }

  if (risum && Array.isArray(risum.assets)) {
    for (const ra of risum.assets) {
      if (!ra || !ra.key) continue;
      if (!assetMap.has(ra.key)) {
        assetMap.set(ra.key, {
          name: ra.name,
          key: ra.key,
          ext: ra.ext,
          mimeType: ra.mimeType,
          bytes: ra.bytes,
          source: "risum",
        });
        totalAssetBytes += ra.bytes.byteLength;
      }
    }
  }

  const modObj = (risum && risum.module) || {};
  const togglesRaw = [risuai.toggles, risuai.customModuleToggle, modObj.customModuleToggle]
    .filter((x) => typeof x === "string" && x.trim())
    .join("\n");
  const togglesSchema = MRisu.parseRisuToggles(togglesRaw);
  const defaultVariables = {
    ...MRisu.parseDefaultVariables(risuai.defaultVariables),
    ...MRisu.parseDefaultVariables(modObj.defaultVariables),
  };
  const backgroundHTML = [risuai.backgroundHTML, modObj.backgroundEmbedding]
    .filter((x) => typeof x === "string" && x.trim())
    .join("\n");
  const regexes = Array.isArray(modObj.regex) ? modObj.regex : [];
  const triggers = Array.isArray(modObj.trigger) ? modObj.trigger : [];
  const moduleLorebook = Array.isArray(modObj.lorebook) ? modObj.lorebook : [];
  const cardLoreEntries =
    data.character_book && Array.isArray(data.character_book.entries) ? data.character_book.entries : [];
  const dedupedLoreEntries = MRisu.dedupeLoreEntries(cardLoreEntries, moduleLorebook);

  const isStandaloneModule =
    Boolean(ext.moduleNoneImage) ||
    (!String(data.description || "").trim() &&
      !String(data.first_mes || "").trim() &&
      (Boolean(risum) || dedupedLoreEntries.length > 0));

  return {
    cardJson,
    name: String(data.name || "Unknown"),
    creator: String(data.creator || ""),
    version: String(data.character_version || ""),
    avatarDataUrl,
    assets: Array.from(assetMap.values()),
    totalAssetBytes,
    rawLoreEntries: dedupedLoreEntries,
    moduleLorebook: [],
    loreSettings: risuai.loreSettings || null,
    togglesRaw,
    togglesSchema,
    defaultVariables,
    backgroundHTML,
    risum,
    regexes,
    triggers,
    risuai,
    isStandaloneModule,
    moduleNamespace: String(modObj.namespace || risuai.moduleNamespace || ""),
  };
};
