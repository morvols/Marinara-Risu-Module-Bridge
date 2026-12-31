/* Fengari Lua 5.3 runtime bridge for Risu triggerlua scripts */

function getFengari() {
  if (typeof globalThis !== "undefined" && globalThis.__MRisuFengari) {
    return globalThis.__MRisuFengari;
  }
  return null;
}

function pushJsToLua(L, f, val) {
  const { lua, to_luastring } = f;
  if (val === null || val === undefined) {
    lua.lua_pushnil(L);
  } else if (typeof val === "boolean") {
    lua.lua_pushboolean(L, val);
  } else if (typeof val === "number") {
    lua.lua_pushnumber(L, val);
  } else if (typeof val === "string") {
    lua.lua_pushstring(L, to_luastring(val));
  } else if (Array.isArray(val)) {
    lua.lua_newtable(L);
    for (let i = 0; i < val.length; i += 1) {
      pushJsToLua(L, f, val[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
  } else if (typeof val === "object") {
    lua.lua_newtable(L);
    for (const [k, v] of Object.entries(val)) {
      lua.lua_pushstring(L, to_luastring(String(k)));
      pushJsToLua(L, f, v);
      lua.lua_settable(L, -3);
    }
  } else {
    lua.lua_pushstring(L, to_luastring(String(val)));
  }
}

function readLuaString(L, f, idx) {
  const { lua, to_jsstring } = f;
  const t = lua.lua_type(L, idx);
  if (t === lua.LUA_TNIL || t === lua.LUA_TNONE) return "";
  if (t === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, idx) ? "true" : "false";
  if (t === lua.LUA_TNUMBER) {
    const n = lua.lua_tonumber(L, idx);
    return Number.isInteger(n) ? String(n) : String(n);
  }
  if (t === lua.LUA_TSTRING) {
    const raw = lua.lua_tolstring(L, idx);
    return raw ? to_jsstring(raw) : "";
  }
  return "";
}

function readLuaToJs(L, f, idx, depth = 0) {
  const { lua, to_jsstring } = f;
  if (depth > 16) return null;
  const t = lua.lua_type(L, idx);
  if (t === lua.LUA_TNIL || t === lua.LUA_TNONE) return null;
  if (t === lua.LUA_TBOOLEAN) return Boolean(lua.lua_toboolean(L, idx));
  if (t === lua.LUA_TNUMBER) return lua.lua_tonumber(L, idx);
  if (t === lua.LUA_TSTRING) {
    const raw = lua.lua_tolstring(L, idx);
    return raw ? to_jsstring(raw) : "";
  }
  if (t === lua.LUA_TTABLE) {
    const absIdx = idx < 0 ? lua.lua_gettop(L) + idx + 1 : idx;
    const entries = [];
    let isArray = true;
    let maxIdx = 0;
    lua.lua_pushnil(L);
    while (lua.lua_next(L, absIdx) !== 0) {
      const kType = lua.lua_type(L, -2);
      const kVal =
        kType === lua.LUA_TNUMBER
          ? lua.lua_tonumber(L, -2)
          : kType === lua.LUA_TSTRING
            ? to_jsstring(lua.lua_tolstring(L, -2))
            : String(readLuaToJs(L, f, -2, depth + 1));
      const vVal = readLuaToJs(L, f, -1, depth + 1);
      entries.push([kVal, vVal]);
      if (kType === lua.LUA_TNUMBER && Number.isInteger(kVal) && kVal >= 1) {
        if (kVal > maxIdx) maxIdx = kVal;
      } else {
        isArray = false;
      }
      lua.lua_pop(L, 1);
    }
    if (entries.length === 0) return [];
    if (isArray && maxIdx === entries.length) {
      const arr = new Array(maxIdx);
      for (const [k, v] of entries) arr[k - 1] = v;
      return arr;
    }
    const obj = {};
    for (const [k, v] of entries) obj[String(k)] = v;
    return obj;
  }
  return null;
}

function registerJsonGlobal(L, f) {
  const { lua, to_luastring } = f;
  lua.lua_newtable(L);

  lua.lua_pushjsfunction(L, (S) => {
    const argIdx = lua.lua_type(S, 1) === lua.LUA_TTABLE ? 2 : 1;
    const raw = readLuaString(S, f, argIdx);
    try {
      const parsed = JSON.parse(raw);
      pushJsToLua(S, f, parsed);
      return 1;
    } catch (err) {
      lua.lua_pushnil(S);
      lua.lua_pushstring(S, to_luastring(String((err && err.message) || err)));
      return 2;
    }
  });
  lua.lua_setfield(L, -2, to_luastring("decode"));

  lua.lua_pushjsfunction(L, (S) => {
    const argIdx = lua.lua_type(S, 1) === lua.LUA_TTABLE && lua.lua_gettop(S) >= 2 ? 2 : 1;
    try {
      const val = readLuaToJs(S, f, argIdx, 0);
      lua.lua_pushstring(S, to_luastring(JSON.stringify(val)));
      return 1;
    } catch (err) {
      lua.lua_pushnil(S);
      lua.lua_pushstring(S, to_luastring(String((err && err.message) || err)));
      return 2;
    }
  });
  lua.lua_setfield(L, -2, to_luastring("encode"));

  lua.lua_setglobal(L, to_luastring("json"));
}

function collectTriggerLuaCode(moduleCfg) {
  const triggers = (moduleCfg && Array.isArray(moduleCfg.triggers)) ? moduleCfg.triggers : [];
  const chunks = [];
  for (const tr of triggers) {
    if (!tr || typeof tr !== "object") continue;
    const effects = Array.isArray(tr.effect) ? tr.effect : [];
    for (const ef of effects) {
      if (ef && ef.type === "triggerlua" && typeof ef.code === "string" && ef.code.trim()) {
        chunks.push(ef.code);
      }
    }
  }
  return chunks.join("\n\n");
}

MRisu.hasTriggerLua = function hasTriggerLua(moduleCfg) {
  return collectTriggerLuaCode(moduleCfg).length > 0;
};

MRisu.createLuaSession = function createLuaSession(moduleCfg, host) {
  const f = getFengari();
  const luaCode = collectTriggerLuaCode(moduleCfg);
  if (!f || !luaCode) return null;

  const { lua, lauxlib, lualib, to_luastring, to_jsstring } = f;
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);

  const editListeners = {
    editdisplay: [],
    editoutput: [],
    editinput: [],
    editrequest: [],
  };
  let closed = false;

  const registerFn = (name, impl) => {
    lua.lua_pushjsfunction(L, (S) => {
      try {
        return impl(S);
      } catch (err) {
        console.warn(`[MRisu:Lua] host fn ${name} error:`, err);
        lua.lua_pushnil(S);
        return 1;
      }
    });
    lua.lua_setglobal(L, to_luastring(name));
  };

  registerFn("getChatVar", (S) => {
    const key = readLuaString(S, f, 2);
    const val = host.getChatVar ? host.getChatVar(key) : "";
    if (val === null || val === undefined) {
      lua.lua_pushstring(S, to_luastring("null"));
    } else {
      lua.lua_pushstring(S, to_luastring(String(val)));
    }
    return 1;
  });

  registerFn("setChatVar", (S) => {
    const key = readLuaString(S, f, 2);
    const val = readLuaString(S, f, 3);
    if (host.setChatVar && key) host.setChatVar(key, val);
    return 0;
  });

  registerFn("getGlobalVar", (S) => {
    const key = readLuaString(S, f, 2);
    const val = host.getGlobalVar ? host.getGlobalVar(key) : (host.getChatVar ? host.getChatVar(key) : "");
    lua.lua_pushstring(S, to_luastring(String(val != null ? val : "")));
    return 1;
  });

  registerFn("cbs", (S) => {
    const argCount = lua.lua_gettop(S);
    const raw = readLuaString(S, f, argCount >= 2 ? 2 : 1);
    const res = host.cbs ? host.cbs(raw) : raw;
    lua.lua_pushstring(S, to_luastring(String(res != null ? res : "")));
    return 1;
  });

  registerFn("getPersonaName", () => {
    const name = host.getPersonaName ? host.getPersonaName() : "User";
    lua.lua_pushstring(L, to_luastring(String(name || "User")));
    return 1;
  });

  registerFn("getChatLength", () => {
    const len = host.getChatLength ? Number(host.getChatLength()) || 0 : 0;
    lua.lua_pushinteger(L, len);
    return 1;
  });

  registerFn("getChat", (S) => {
    const idx = Math.trunc(lua.lua_tonumber(S, 2));
    const msg = host.getChat ? host.getChat(idx) : null;
    if (!msg) {
      lua.lua_pushnil(S);
      return 1;
    }
    pushJsToLua(S, f, {
      role: msg.role === "user" ? "user" : "char",
      data: String(msg.data != null ? msg.data : msg.content != null ? msg.content : ""),
    });
    return 1;
  });

  registerFn("setChat", (S) => {
    const idx = Math.trunc(lua.lua_tonumber(S, 2));
    const data = readLuaString(S, f, 3);
    if (host.setChat) host.setChat(idx, data);
    return 0;
  });

  registerFn("addChat", (S) => {
    const role = readLuaString(S, f, 2);
    const data = readLuaString(S, f, 3);
    if (host.addChat) host.addChat(role, data);
    return 0;
  });

  registerFn("removeChat", (S) => {
    const idx = Math.trunc(lua.lua_tonumber(S, 2));
    if (host.removeChat) host.removeChat(idx);
    return 0;
  });

  registerFn("listenEdit", (S) => {
    const type = readLuaString(S, f, 1).toLowerCase();
    if (lua.lua_isfunction(S, 2) && Object.prototype.hasOwnProperty.call(editListeners, type)) {
      lua.lua_pushvalue(S, 2);
      const ref = lauxlib.luaL_ref(S, lua.LUA_REGISTRYINDEX);
      editListeners[type].push(ref);
    }
    return 0;
  });

  registerFn("reloadDisplay", () => {
    if (host.reloadDisplay) host.reloadDisplay();
    return 0;
  });

  registerFn("reloadChat", () => {
    if (host.reloadDisplay) host.reloadDisplay();
    return 0;
  });

  registerFn("alertNormal", (S) => {
    const msg = readLuaString(S, f, 2);
    if (host.alertNormal) host.alertNormal(msg);
    return 0;
  });

  registerFn("alertError", (S) => {
    const msg = readLuaString(S, f, 2);
    if (host.alertNormal) host.alertNormal(`오류: ${msg}`);
    return 0;
  });

  // Provide a lightweight global json table (decode/encode) for Lua scripts that do not bundle one
  registerJsonGlobal(L, f);

  const loadStatus = lauxlib.luaL_dostring(L, to_luastring(luaCode));
  if (loadStatus !== lua.LUA_OK) {
    const errText = readLuaString(L, f, -1);
    lua.lua_pop(L, 1);
    console.warn("[MRisu:Lua] Failed to load triggerlua:", errText);
    return null;
  }

  return {
    callGlobal(fnName, ...args) {
      if (closed) return { ok: false, error: "closed" };
      lua.lua_getglobal(L, to_luastring(String(fnName)));
      if (!lua.lua_isfunction(L, -1)) {
        lua.lua_pop(L, 1);
        return { ok: false, error: `function "${fnName}" not found` };
      }
      for (const a of args) pushJsToLua(L, f, a);
      const status = lua.lua_pcall(L, args.length, 1, 0);
      if (status !== lua.LUA_OK) {
        const errText = readLuaString(L, f, -1);
        lua.lua_pop(L, 1);
        console.warn(`[MRisu:Lua] Error in ${fnName}:`, errText);
        return { ok: false, error: errText };
      }
      const res = lua.lua_isstring(L, -1) ? to_jsstring(lua.lua_tolstring(L, -1)) : null;
      lua.lua_pop(L, 1);
      return { ok: true, result: res };
    },

    hasGlobal(fnName) {
      if (closed) return false;
      lua.lua_getglobal(L, to_luastring(String(fnName)));
      const ok = lua.lua_isfunction(L, -1);
      lua.lua_pop(L, 1);
      return ok;
    },

    hasEditListeners(type) {
      if (closed) return false;
      const list = editListeners[String(type || "").toLowerCase()] || [];
      return list.length > 0;
    },

    runEditListeners(type, text, triggerId = "display") {
      if (closed) return String(text || "");
      const list = editListeners[String(type || "").toLowerCase()] || [];
      let cur = String(text || "");
      for (const ref of list) {
        lua.lua_rawgeti(L, lua.LUA_REGISTRYINDEX, ref);
        if (!lua.lua_isfunction(L, -1)) {
          lua.lua_pop(L, 1);
          continue;
        }
        lua.lua_pushstring(L, to_luastring(triggerId));
        lua.lua_pushstring(L, to_luastring(cur));
        const status = lua.lua_pcall(L, 2, 1, 0);
        if (status !== lua.LUA_OK) {
          const errText = readLuaString(L, f, -1);
          lua.lua_pop(L, 1);
          console.warn(`[MRisu:Lua] listenEdit(${type}) error:`, errText);
          continue;
        }
        if (lua.lua_isstring(L, -1)) {
          cur = to_jsstring(lua.lua_tolstring(L, -1));
        }
        lua.lua_pop(L, 1);
      }
      return cur;
    },

    close() {
      closed = true;
    },
  };
};
