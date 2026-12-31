/* Server-first storage (Marinara isolated /api/sprites/mrisu_<id> + card.extensions.mrisu_module)
 * with graceful legacy IndexedDB fallback & migration support */

const MRISU_DB_NAME = "marinara_risu_db_v1";
const MRISU_DB_VERSION = 1;
const MRISU_UPLOAD_CONCURRENCY = 4;

function hasIndexedDb() {
  return typeof indexedDB !== "undefined";
}

function openMrisuDb() {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    const req = indexedDB.open(MRISU_DB_NAME, MRISU_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("assets")) {
        const store = db.createObjectStore("assets", { keyPath: "id" });
        store.createIndex("byCharacter", "characterId", { unique: false });
      }
      if (!db.objectStoreNames.contains("modules")) {
        db.createObjectStore("modules", { keyPath: "characterId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
  });
}

function idbTxDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPool(items, concurrency, worker) {
  let nextIdx = 0;
  const count = Math.min(Math.max(1, concurrency), items.length);
  const runners = [];
  for (let i = 0; i < count; i += 1) {
    runners.push(
      (async () => {
        while (true) {
          const idx = nextIdx;
          nextIdx += 1;
          if (idx >= items.length) break;
          await worker(items[idx], idx);
        }
      })(),
    );
  }
  await Promise.all(runners);
}

const urlCacheByCharacter = new Map(); // characterId -> Map<aliasKey, url>
const rawUrlsByCharacter = new Map(); // characterId -> Set<objectUrl> (only blob: URLs to revoke)
const moduleMemCache = new Map(); // characterId -> moduleRecord
const preloadInFlight = new Map(); // cacheKey -> Promise<Map<aliasKey, url>>
const preloadRetryAfter = new Map(); // cacheKey -> epoch ms

function revokeCharacterUrls(characterId) {
  const urls = rawUrlsByCharacter.get(characterId);
  if (urls && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    for (const u of urls) {
      try {
        URL.revokeObjectURL(u);
      } catch {}
    }
  }
  rawUrlsByCharacter.delete(characterId);
  urlCacheByCharacter.delete(characterId);
  preloadInFlight.delete(characterId);
  preloadRetryAfter.delete(characterId);
}

function buildReverseKeyMap(keyToExpr) {
  const reverse = new Map();
  if (!keyToExpr || typeof keyToExpr !== "object") return reverse;
  for (const [origKey, expr] of Object.entries(keyToExpr)) {
    if (!expr) continue;
    const list = reverse.get(expr) || [];
    list.push(origKey);
    reverse.set(expr, list);
  }
  return reverse;
}

function registerSpriteAlias(aliasMap, sp, exprToOrigKeys) {
  if (!sp || !sp.url || !sp.expression) return;
  const candidates = [
    sp.expression,
    sp.expression.replace(/^a_/, ""),
    ...(exprToOrigKeys.get(sp.expression) || []),
  ];
  for (const cand of candidates) {
    for (const alias of MRisu.assetKeyAliases(cand)) {
      if (!aliasMap.has(alias)) {
        aliasMap.set(alias, sp.url);
      }
    }
  }
}

function hydrateModuleFromStateEntry(characterId, entry) {
  if (!entry || typeof entry !== "object") return null;
  if (!Array.isArray(entry.togglesSchema) || !Array.isArray(entry.regexes)) return null;
  if (entry.hasDynamicLorebook && !Array.isArray(entry.rawLorebook)) return null;
  return {
    characterId,
    characterName: entry.name || entry.characterName || "",
    moduleName: entry.moduleName || entry.name || "",
    moduleNamespace: entry.moduleNamespace || "",
    hasDynamicLorebook: Boolean(entry.hasDynamicLorebook),
    rawLorebook: Array.isArray(entry.rawLorebook) ? entry.rawLorebook : [],
    togglesRaw: entry.togglesRaw || "",
    togglesSchema: MRisu.sanitizeTogglesSchema ? MRisu.sanitizeTogglesSchema(entry.togglesSchema) : entry.togglesSchema,
    backgroundHTML: entry.backgroundHTML || "",
    defaultVariables: entry.defaultVariables || {},
    regexes: entry.regexes,
    triggers: Array.isArray(entry.triggers) ? entry.triggers : [],
    keyToExpr: entry.keyToExpr && typeof entry.keyToExpr === "object" ? entry.keyToExpr : {},
    assetKeys: Array.isArray(entry.assetKeys) ? entry.assetKeys : [],
    assetCount: Number(entry.assetCount || 0),
    totalBytes: Number(entry.totalBytes || 0),
    storageBackend: entry.storageBackend || "local-idb",
    updatedAt: Number(entry.updatedAt || 0),
  };
}

MRisu.AssetDB = {
  dbPromise: null,

  getDb() {
    if (!this.dbPromise) {
      this.dbPromise = openMrisuDb();
    }
    return this.dbPromise;
  },

  cacheModule(characterId, record) {
    if (!characterId || !record) return;
    moduleMemCache.set(characterId, record);
  },

  evictCharacter(characterId) {
    revokeCharacterUrls(characterId);
    moduleMemCache.delete(characterId);
  },

  /* ===== Server Sprite API (Option A: isolated mrisu_<characterId> namespace) ===== */

  async uploadAssetsToServer(characterId, assets, onProgress, customOwnerId = null, cacheKeyOverride = null) {
    const ownerId = customOwnerId || MRisu.spriteOwnerId(characterId);
    const targetCacheKey = cacheKeyOverride || characterId;
    const api = MRisu.createApi(MRisu.marinara);
    const list = Array.isArray(assets) ? assets : [];
    const total = list.length;
    const usedHandles = new Set();

    const tasks = list
      .map((a) => {
        const key = MRisu.normalizeAssetKey(a.key || a.name);
        if (!key) return null;
        return {
          asset: a,
          key,
          origName: String(a.name || a.key || "").trim(),
          handle: MRisu.toSpriteHandle(key, usedHandles),
        };
      })
      .filter(Boolean);

    const keyToExpr = {};
    const assetNameMap = new Map();
    const uploadedSprites = [];
    let totalBytes = 0;
    let done = 0;

    await runPool(tasks, MRISU_UPLOAD_CONCURRENCY, async (task) => {
      const a = task.asset;
      let bytes = null;
      if (a.bytes) {
        bytes = a.bytes instanceof Uint8Array ? a.bytes : new Uint8Array(a.bytes);
      } else if (a.blob && typeof a.blob.arrayBuffer === "function") {
        bytes = new Uint8Array(await a.blob.arrayBuffer());
      }
      if (!bytes || bytes.byteLength === 0) {
        done += 1;
        if (typeof onProgress === "function") onProgress(done, tasks.length);
        return;
      }

      const mime = a.mimeType || (a.blob && a.blob.type) || MRisu.extToMime(a.ext || "webp");
      const dataUrl = `data:${mime};base64,${MRisu.bytesToBase64(bytes)}`;
      totalBytes += bytes.byteLength;

      let res = null;
      let attempt = 0;
      while (attempt < 3) {
        try {
          res = await api(`/sprites/${encodeURIComponent(ownerId)}`, {
            method: "POST",
            body: {
              expression: task.handle,
              image: dataUrl,
            },
          });
          break;
        } catch (err) {
          attempt += 1;
          if (err && err.status === 429 && attempt < 3) {
            const waitSec = Number(err.payload && err.payload.retryAfter) || 5;
            await sleepMs(waitSec * 1000 + 500);
            continue;
          }
          throw err;
        }
      }

      const savedExpr = (res && res.expression) || task.handle;
      keyToExpr[task.key] = savedExpr;
      if (task.origName && !assetNameMap.has(task.key)) {
        assetNameMap.set(task.key, task.origName);
      }
      if (res && res.url) {
        uploadedSprites.push({ expression: savedExpr, url: res.url });
      }

      done += 1;
      if (typeof onProgress === "function") onProgress(done, tasks.length);
    });

    // Refresh in-memory URL cache from uploaded responses immediately
    if (targetCacheKey) {
      revokeCharacterUrls(targetCacheKey);
      if (uploadedSprites.length > 0) {
        const aliasMap = new Map();
        const reverse = buildReverseKeyMap(keyToExpr);
        for (const sp of uploadedSprites) {
          registerSpriteAlias(aliasMap, sp, reverse);
        }
        urlCacheByCharacter.set(targetCacheKey, aliasMap);
      }
    }

    const assetKeys = Object.keys(keyToExpr);
    return {
      keyToExpr,
      assetKeys,
      assetNames: assetKeys.map((k) => assetNameMap.get(k) || k),
      assetCount: assetKeys.length,
      totalBytes,
    };
  },

  async fetchServerSpritesWithStatus(characterId, customOwnerId = null) {
    if (MRisu.destroyed) return { ok: false, retryAfterMs: 60_000, sprites: [] };
    if (!characterId && !customOwnerId) return { ok: true, retryAfterMs: 0, sprites: [] };
    let ownerId = customOwnerId;
    if (!ownerId) {
      try {
        ownerId = MRisu.spriteOwnerId(characterId);
      } catch {
        return { ok: true, retryAfterMs: 0, sprites: [] };
      }
    }
    const api = MRisu.createApi(MRisu.marinara);
    try {
      const res = await api(`/sprites/${encodeURIComponent(ownerId)}`);
      const list = Array.isArray(res) ? res : res && Array.isArray(res.sprites) ? res.sprites : [];
      const sprites = list
        .filter((s) => s && s.expression && s.url)
        .map((s) => ({
          expression: s.expression,
          filename: s.filename || "",
          url: s.url,
          label: s.label || s.expression,
        }));
      return { ok: true, retryAfterMs: 0, sprites };
    } catch (err) {
      const retrySec = Number(err && err.payload && err.payload.retryAfter);
      const retryAfterMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.max(15_000, retrySec * 1000) : 15_000;
      return { ok: false, retryAfterMs, sprites: [] };
    }
  },

  async fetchServerSprites(characterId, customOwnerId = null) {
    const res = await this.fetchServerSpritesWithStatus(characterId, customOwnerId);
    return res.sprites;
  },

  async deleteServerAssets(characterId, onProgress, customOwnerId = null) {
    const sprites = await this.fetchServerSprites(characterId, customOwnerId);
    if (sprites.length === 0) return 0;
    const ownerId = customOwnerId || MRisu.spriteOwnerId(characterId);
    const api = MRisu.createApi(MRisu.marinara);
    let done = 0;

    await runPool(sprites, MRISU_UPLOAD_CONCURRENCY, async (sp) => {
      try {
        await api(`/sprites/${encodeURIComponent(ownerId)}/${encodeURIComponent(sp.expression)}`, {
          method: "DELETE",
        });
      } catch (err) {
        if (!err || err.status !== 404) {
          console.warn("[MRisu] deleteServerAssets warning:", sp.expression, err);
        }
      }
      done += 1;
      if (typeof onProgress === "function") onProgress(done, sprites.length);
    });

    revokeCharacterUrls(characterId);
    return done;
  },

  /* ===== Server Character Card Extension Persistence (card.data.extensions.mrisu_module) ===== */

  async fetchCardModuleMeta(characterId) {
    if (!characterId) return null;
    const api = MRisu.createApi(MRisu.marinara);
    try {
      const row = await api(`/characters/${encodeURIComponent(characterId)}`);
      if (!row) return null;
      const data = typeof row.data === "string" ? JSON.parse(row.data) : row.data || {};
      const mod = data && data.extensions && data.extensions.mrisu_module;
      if (mod && typeof mod === "object" && !Array.isArray(mod)) {
        return {
          ...mod,
          characterId,
          characterName: mod.characterName || data.name || row.name || characterId,
        };
      }
      return null;
    } catch {
      return null;
    }
  },

  async saveCardModuleMeta(characterId, moduleRecordOrNull) {
    if (!characterId) return false;
    const api = MRisu.createApi(MRisu.marinara);
    try {
      await api(`/characters/${encodeURIComponent(characterId)}`, {
        method: "PATCH",
        body: {
          data: {
            extensions: {
              mrisu_module: moduleRecordOrNull,
            },
          },
          skipVersionSnapshot: true,
        },
      });
      return true;
    } catch (err) {
      if (err && err.status === 404) return false;
      console.warn("[MRisu] saveCardModuleMeta failed:", err);
      return false;
    }
  },

  /* ===== Legacy Local IndexedDB Helpers (for v0.1.x fallback & 1-click migration) ===== */

  async getLocalIdbModule(characterId) {
    if (!characterId || !hasIndexedDb()) return null;
    try {
      const db = await this.getDb();
      const tx = db.transaction("modules", "readonly");
      const rec = await idbReq(tx.objectStore("modules").get(characterId));
      return rec || null;
    } catch {
      return null;
    }
  },

  async listLocalIdbModuleIds() {
    if (!hasIndexedDb()) return [];
    try {
      const db = await this.getDb();
      const tx = db.transaction("modules", "readonly");
      const keys = await idbReq(tx.objectStore("modules").getAllKeys());
      return Array.isArray(keys) ? keys.map(String) : [];
    } catch {
      return [];
    }
  },

  async hasLocalIdbAssets(characterId) {
    if (!characterId || !hasIndexedDb()) return false;
    try {
      const db = await this.getDb();
      const tx = db.transaction("assets", "readonly");
      const idx = tx.objectStore("assets").index("byCharacter");
      const count = await idbReq(idx.count(characterId));
      return Number(count) > 0;
    } catch {
      return false;
    }
  },

  async getLocalIdbAssets(characterId) {
    if (!characterId || !hasIndexedDb()) return [];
    try {
      const db = await this.getDb();
      const tx = db.transaction("assets", "readonly");
      const idx = tx.objectStore("assets").index("byCharacter");
      const rows = await idbReq(idx.getAll(characterId));
      return Array.isArray(rows)
        ? rows.map((r) => ({
            key: r.key,
            name: r.originalName || r.key,
            ext: r.ext || "webp",
            mimeType: r.mimeType || (r.blob && r.blob.type) || "image/webp",
            size: r.size || (r.blob ? r.blob.size : 0),
            blob: r.blob,
          }))
        : [];
    } catch {
      return [];
    }
  },

  async deleteAssetsOnly(characterId, existingDb) {
    if (!hasIndexedDb()) return;
    const db = existingDb || (await this.getDb());
    const tx = db.transaction("assets", "readwrite");
    const idx = tx.objectStore("assets").index("byCharacter");
    const keys = await idbReq(idx.getAllKeys(characterId));
    const store = tx.objectStore("assets");
    for (const k of keys) {
      store.delete(k);
    }
    await idbTxDone(tx);
  },

  async deleteLocalBundle(characterId) {
    if (!hasIndexedDb()) return;
    try {
      const db = await this.getDb();
      await this.deleteAssetsOnly(characterId, db);
      const tx = db.transaction("modules", "readwrite");
      tx.objectStore("modules").delete(characterId);
      await idbTxDone(tx);
    } catch (err) {
      console.warn("[MRisu] deleteLocalBundle warning:", err);
    }
  },

  async deleteCharacterBundle(characterId) {
    this.evictCharacter(characterId);
    await this.deleteLocalBundle(characterId);
  },

  /* ===== Unified Cross-Browser Module & Asset Access ===== */

  async getModule(characterId) {
    if (!characterId) return null;
    if (moduleMemCache.has(characterId)) return moduleMemCache.get(characterId);

    const stateEntry = (MRisu.state && MRisu.state.characters && MRisu.state.characters[characterId]) || null;
    const hydrated = hydrateModuleFromStateEntry(characterId, stateEntry);
    if (hydrated) {
      moduleMemCache.set(characterId, hydrated);
      return hydrated;
    }

    const cardMod = await this.fetchCardModuleMeta(characterId);
    if (cardMod) {
      moduleMemCache.set(characterId, cardMod);
      return cardMod;
    }

    const localRec = await this.getLocalIdbModule(characterId);
    if (localRec) {
      const rec = { ...localRec, storageBackend: localRec.storageBackend || "local-idb" };
      moduleMemCache.set(characterId, rec);
      return rec;
    }

    if (stateEntry) {
      return {
        characterId,
        characterName: stateEntry.name || characterId,
        moduleName: stateEntry.moduleName || stateEntry.name || "",
        togglesRaw: stateEntry.togglesRaw || "",
        togglesSchema: Array.isArray(stateEntry.togglesSchema) ? stateEntry.togglesSchema : [],
        backgroundHTML: stateEntry.backgroundHTML || "",
        defaultVariables: stateEntry.defaultVariables || {},
        regexes: Array.isArray(stateEntry.regexes) ? stateEntry.regexes : [],
        triggers: Array.isArray(stateEntry.triggers) ? stateEntry.triggers : [],
        keyToExpr: stateEntry.keyToExpr || {},
        assetKeys: Array.isArray(stateEntry.assetKeys) ? stateEntry.assetKeys : [],
        assetCount: Number(stateEntry.assetCount || 0),
        totalBytes: Number(stateEntry.totalBytes || 0),
        storageBackend: stateEntry.storageBackend || "local-idb",
        updatedAt: Number(stateEntry.updatedAt || 0),
      };
    }

    return null;
  },

  async listModules() {
    const ids = new Set(Object.keys((MRisu.state && MRisu.state.characters) || {}));
    const localIds = await this.listLocalIdbModuleIds();
    for (const id of localIds) ids.add(id);

    const rows = [];
    for (const cid of ids) {
      const mod = await this.getModule(cid);
      if (mod) rows.push(mod);
    }
    return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },

  async preloadCharacterAssetUrls(characterId) {
    if (!characterId || MRisu.destroyed) return new Map();
    if (urlCacheByCharacter.has(characterId)) {
      return urlCacheByCharacter.get(characterId);
    }
    const retryAt = preloadRetryAfter.get(characterId) || 0;
    if (retryAt > Date.now()) {
      return new Map();
    }
    if (preloadInFlight.has(characterId)) {
      return preloadInFlight.get(characterId);
    }

    const promise = (async () => {
      try {
        const modRec = await this.getModule(characterId);
        if (MRisu.destroyed) return new Map();

        // 1) Primary: server-stored isolated sprites (/api/sprites/mrisu_<id>)
        const serverRes = await this.fetchServerSpritesWithStatus(characterId);
        if (MRisu.destroyed) return new Map();
        if (serverRes.ok && serverRes.sprites.length > 0) {
          const aliasMap = new Map();
          const reverse = buildReverseKeyMap(modRec && modRec.keyToExpr);
          for (const sp of serverRes.sprites) {
            registerSpriteAlias(aliasMap, sp, reverse);
          }
          preloadRetryAfter.delete(characterId);
          urlCacheByCharacter.set(characterId, aliasMap);
          return aliasMap;
        }

        // 2) Fallback: legacy browser-local IndexedDB blobs
        if (hasIndexedDb()) {
          try {
            const db = await this.getDb();
            const tx = db.transaction("assets", "readonly");
            const idx = tx.objectStore("assets").index("byCharacter");
            const rows = await idbReq(idx.getAll(characterId));
            if (MRisu.destroyed) return new Map();
            if (rows && rows.length > 0) {
              const aliasMap = new Map();
              const createdUrls = new Set();
              for (const row of rows) {
                if (!row || !row.blob) continue;
                const objUrl = URL.createObjectURL(row.blob);
                createdUrls.add(objUrl);
                for (const alias of MRisu.assetKeyAliases(row.key || row.originalName)) {
                  if (!aliasMap.has(alias)) {
                    aliasMap.set(alias, objUrl);
                  }
                }
              }
              if (aliasMap.size > 0) {
                preloadRetryAfter.delete(characterId);
                urlCacheByCharacter.set(characterId, aliasMap);
                rawUrlsByCharacter.set(characterId, createdUrls);
                return aliasMap;
              }
            }
          } catch {}
        }

        // Cache confirmed empty result to avoid infinite re-fetching; back off on transient errors
        const emptyMap = new Map();
        if (serverRes.ok) {
          preloadRetryAfter.delete(characterId);
          urlCacheByCharacter.set(characterId, emptyMap);
        } else {
          preloadRetryAfter.set(characterId, Date.now() + (serverRes.retryAfterMs || 15_000));
        }
        return emptyMap;
      } finally {
        preloadInFlight.delete(characterId);
      }
    })();

    preloadInFlight.set(characterId, promise);
    return promise;
  },

  async getSampleAssets(characterId, limit = 12) {
    // 1) Primary: server sprites
    const serverSprites = await this.fetchServerSprites(characterId);
    if (serverSprites.length > 0) {
      const modRec = await this.getModule(characterId);
      const reverse = buildReverseKeyMap(modRec && modRec.keyToExpr);
      return serverSprites.slice(0, limit).map((sp) => {
        const origKeys = reverse.get(sp.expression);
        const displayName = (origKeys && origKeys[0]) || sp.expression.replace(/^a_/, "");
        return {
          key: displayName,
          name: displayName,
          size: 0,
          url: sp.url,
        };
      });
    }

    // 2) Fallback: local IndexedDB blobs
    if (!hasIndexedDb()) return [];
    const db = await this.getDb();
    const tx = db.transaction("assets", "readonly");
    const idx = tx.objectStore("assets").index("byCharacter");
    const rows = await idbReq(idx.getAll(characterId));
    const urlMap = await this.preloadCharacterAssetUrls(characterId);
    return rows.slice(0, limit).map((r) => ({
      key: r.key,
      name: r.originalName,
      size: r.size || (r.blob ? r.blob.size : 0),
      url: urlMap.get(r.key) || urlMap.get(MRisu.normalizeAssetKey(r.originalName)) || "",
    }));
  },

  resolveAssetUrlSync(characterId, rawName) {
    if (!characterId || !rawName) return "";
    const map = urlCacheByCharacter.get(characterId);
    if (!map) return "";
    for (const alias of MRisu.assetKeyAliases(rawName)) {
      if (map.has(alias)) return map.get(alias);
    }
    return "";
  },

  async preloadAuxModuleAssetUrls(moduleId) {
    if (!moduleId || MRisu.destroyed) return new Map();
    const cacheKey = `mod:${moduleId}`;
    if (urlCacheByCharacter.has(cacheKey)) return urlCacheByCharacter.get(cacheKey);
    const retryAt = preloadRetryAfter.get(cacheKey) || 0;
    if (retryAt > Date.now()) return new Map();
    if (preloadInFlight.has(cacheKey)) return preloadInFlight.get(cacheKey);

    const promise = (async () => {
      try {
        const mod = (MRisu.state && MRisu.state.auxModules && MRisu.state.auxModules[moduleId]) || null;
        const ownerId = MRisu.spriteModOwnerId(moduleId);
        const serverRes = await this.fetchServerSpritesWithStatus(null, ownerId);
        if (MRisu.destroyed) return new Map();
        const aliasMap = new Map();
        if (serverRes.ok && serverRes.sprites.length > 0) {
          const reverse = buildReverseKeyMap(mod && mod.keyToExpr);
          for (const sp of serverRes.sprites) {
            registerSpriteAlias(aliasMap, sp, reverse);
          }
        }
        if (serverRes.ok) {
          preloadRetryAfter.delete(cacheKey);
          urlCacheByCharacter.set(cacheKey, aliasMap);
        } else {
          preloadRetryAfter.set(cacheKey, Date.now() + (serverRes.retryAfterMs || 15_000));
        }
        return aliasMap;
      } finally {
        preloadInFlight.delete(cacheKey);
      }
    })();

    preloadInFlight.set(cacheKey, promise);
    return promise;
  },

  resolveAssetUrlWithAuxSync(characterId, rawName, auxModuleIds) {
    const baseHit = this.resolveAssetUrlSync(characterId, rawName);
    if (baseHit) return baseHit;
    if (!Array.isArray(auxModuleIds)) return "";
    for (const modId of auxModuleIds) {
      const map = urlCacheByCharacter.get(`mod:${modId}`);
      if (!map) continue;
      for (const alias of MRisu.assetKeyAliases(rawName)) {
        if (map.has(alias)) return map.get(alias);
      }
    }
    return "";
  },

  hasPreloadedAssets(characterId) {
    if (!characterId) return false;
    if (urlCacheByCharacter.has(characterId)) return true;
    const retryAt = preloadRetryAfter.get(characterId) || 0;
    return retryAt > Date.now();
  },

  isPreloading(characterId) {
    return Boolean(characterId && preloadInFlight.has(characterId));
  },

  evictAuxModule(moduleId) {
    revokeCharacterUrls(`mod:${moduleId}`);
  },

  revokeAll() {
    for (const cid of Array.from(rawUrlsByCharacter.keys())) {
      revokeCharacterUrls(cid);
    }
    urlCacheByCharacter.clear();
    preloadInFlight.clear();
    preloadRetryAfter.clear();
    moduleMemCache.clear();
  },
};

MRisu.onCleanup(() => {
  MRisu.AssetDB.revokeAll();
});
