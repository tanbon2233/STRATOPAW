/* =====================================================================
   Stratopaw v2 — Safe Storage Layer & Seeded Daily PRNG
   Zero external dependencies. Works under HTTP, Vercel, and file://.
   Automatically falls back to in-memory storage if localStorage throws.
===================================================================== */
(function (global) {
  "use strict";

  const SAVE_KEY = "stratopaw_save_v2";
  const DEBOUNCE_MS = 5000;

  // In-memory fallback for private/incognito or restricted webviews
  const memoryStore = Object.create(null);
  let storageAvailable = true;

  function testStorage() {
    try {
      if (typeof global.localStorage === "undefined" || !global.localStorage) {
        storageAvailable = false;
        return false;
      }
      const probeKey = "__stratopaw_probe__";
      global.localStorage.setItem(probeKey, "1");
      global.localStorage.removeItem(probeKey);
      storageAvailable = true;
      return true;
    } catch (_) {
      storageAvailable = false;
      return false;
    }
  }
  testStorage();

  const safeStorage = {
    isPersistent() {
      return storageAvailable;
    },
    getItem(key) {
      if (storageAvailable) {
        try {
          const val = global.localStorage.getItem(key);
          if (val !== null) return val;
        } catch (_) {
          storageAvailable = false;
        }
      }
      return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null;
    },
    setItem(key, value) {
      const str = String(value);
      memoryStore[key] = str;
      if (storageAvailable) {
        try {
          global.localStorage.setItem(key, str);
          return true;
        } catch (_) {
          storageAvailable = false;
        }
      }
      return false;
    },
    removeItem(key) {
      delete memoryStore[key];
      if (storageAvailable) {
        try {
          global.localStorage.removeItem(key);
        } catch (_) {
          storageAvailable = false;
        }
      }
    }
  };

  /* -------------------------------------------------------------------
     Seeded PRNG (mulberry32) & Daily Run Seed Helpers
  ------------------------------------------------------------------- */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function getDailySeedInfo(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
        const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");;
    const label = `DAILY-${y}-${m}-${day}`;
    return {
      label,
      seed: hashString(label)
    };
  }

  function makeDefaultSave() {
    return {
      version: 2,
      coins: 0,
      bestAlt: 0,
      bestScore: 0,
      muted: false,
      perfMode: false,
      selectedAvatar: "cat",
      ownedAvatars: ["cat"],
      avatarLevels: { cat: 1 }, // Per-avatar upgrades Lv. 1-5
      coinMultLvl: 0,           // Permanent Coin Multiplier Lv. 0-5
      boosterTiers: {           // Tiered permanent booster upgrades Lv. 1-5
        rocket: 1,
        magnet: 1,
        shield: 1,
        balloon: 1,
        warp: 1
      },
      boosters: {               // Consumable inventory
        rocket: 0,
        warp: 0,
        magnet: 0,
        balloon: 0,
        shield: 0
      },
      boosterArmed: {
        rocket: false,
        warp: false,
        magnet: false,
        balloon: false,
        shield: false
      }
    };
  }

  function normalizeSave(raw) {
    const base = makeDefaultSave();
    if (!raw || typeof raw !== "object") return base;

    base.coins = Math.max(0, Math.floor(Number(raw.coins || 0)));
    base.bestAlt = Math.max(0, Math.floor(Number(raw.bestAlt || 0)));
    base.bestScore = Math.max(0, Math.floor(Number(raw.bestScore || 0)));
    base.muted = Boolean(raw.muted);
    base.perfMode = Boolean(raw.perfMode);
    base.coinMultLvl = Math.max(0, Math.min(5, Math.floor(Number(raw.coinMultLvl || 0))));

    if (Array.isArray(raw.ownedAvatars) && raw.ownedAvatars.length > 0) {
      base.ownedAvatars = Array.from(new Set(["cat", ...raw.ownedAvatars.filter((x) => typeof x === "string")]));
    }
    base.selectedAvatar = (typeof raw.selectedAvatar === "string" && base.ownedAvatars.includes(raw.selectedAvatar))
      ? raw.selectedAvatar
      : "cat";

    if (raw.avatarLevels && typeof raw.avatarLevels === "object") {
      for (const k of base.ownedAvatars) {
        const lvl = Math.floor(Number(raw.avatarLevels[k] || 1));
        base.avatarLevels[k] = Math.max(1, Math.min(5, lvl));
      }
    }
    if (!base.avatarLevels.cat) base.avatarLevels.cat = 1;

    for (const k of Object.keys(base.boosterTiers)) {
      if (raw.boosterTiers && raw.boosterTiers[k] !== undefined) {
        base.boosterTiers[k] = Math.max(1, Math.min(5, Math.floor(Number(raw.boosterTiers[k] || 1))));
      }
    }
    for (const k of Object.keys(base.boosters)) {
      if (raw.boosters && raw.boosters[k] !== undefined) {
        base.boosters[k] = Math.max(0, Math.floor(Number(raw.boosters[k] || 0)));
      }
      base.boosterArmed[k] = Boolean(raw.boosterArmed && raw.boosterArmed[k] && base.boosters[k] > 0);
    }
    return base;
  }

  function migrateV1Keys(base) {
    try {
      const legacyCoins = safeStorage.getItem("stratopaw_coins_v1");
      if (legacyCoins !== null) base.coins = Math.max(base.coins, Math.floor(Number(legacyCoins) || 0));
      const legacyBestAlt = safeStorage.getItem("stratopaw_best_alt_v1");
      if (legacyBestAlt !== null) base.bestAlt = Math.max(base.bestAlt, Math.floor(Number(legacyBestAlt) || 0));
      const legacyBestScore = safeStorage.getItem("stratopaw_best_score_v1");
      if (legacyBestScore !== null) base.bestScore = Math.max(base.bestScore, Math.floor(Number(legacyBestScore) || 0));
      const legacyMute = safeStorage.getItem("stratopaw_muted_v1");
      if (legacyMute !== null) base.muted = legacyMute === "1";
      const legacyMult = safeStorage.getItem("stratopaw_coin_mult_lvl_v1");
      if (legacyMult !== null) base.coinMultLvl = Math.max(base.coinMultLvl, Math.min(5, Math.floor(Number(legacyMult) || 0)));
      const legacyOwned = safeStorage.getItem("stratopaw_owned_v1");
      if (legacyOwned) {
        const arr = JSON.parse(legacyOwned);
        if (Array.isArray(arr)) {
          base.ownedAvatars = Array.from(new Set(["cat", ...arr]));
          for (const id of base.ownedAvatars) {
            if (!base.avatarLevels[id]) base.avatarLevels[id] = 1;
          }
        }
      }
      const legacyAv = safeStorage.getItem("stratopaw_avatar_v1");
      if (legacyAv && base.ownedAvatars.includes(legacyAv)) base.selectedAvatar = legacyAv;
      const legacyBoosters = safeStorage.getItem("stratopaw_boosters_v1");
      if (legacyBoosters) {
        const obj = JSON.parse(legacyBoosters);
        if (obj && typeof obj === "object") {
          for (const k of Object.keys(base.boosters)) {
            base.boosters[k] = Math.max(0, Math.floor(Number(obj[k] || 0)));
            base.boosterArmed[k] = base.boosters[k] > 0;
          }
        }
      }
    } catch (_) {}
    return base;
  }

  let debounceTimer = null;
  let dirty = false;
  let data = makeDefaultSave();

  function load() {
    try {
      const raw = safeStorage.getItem(SAVE_KEY);
      if (raw) {
        data = normalizeSave(JSON.parse(raw));
      } else {
        data = migrateV1Keys(makeDefaultSave());
        flush();
      }
    } catch (_) {
      data = makeDefaultSave();
    }
    return data;
  }

  function flush() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    dirty = false;
    try {
      safeStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  function schedule() {
    dirty = true;
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (dirty) flush();
    }, DEBOUNCE_MS);
  }

  function resetAll() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    dirty = false;
    const legacyKeys = [
      SAVE_KEY,
      "stratopaw_coins_v1",
      "stratopaw_best_alt_v1",
      "stratopaw_best_score_v1",
      "stratopaw_muted_v1",
      "stratopaw_owned_v1",
      "stratopaw_avatar_v1",
      "stratopaw_boosters_v1",
      "stratopaw_coin_mult_lvl_v1"
    ];
    for (const k of legacyKeys) safeStorage.removeItem(k);
    data = makeDefaultSave();
    flush();
    return data;
  }

  if (typeof global.addEventListener === "function") {
    global.addEventListener("beforeunload", () => {
      if (dirty) flush();
    });
  }

  global.StratopawStorage = {
    SAVE_KEY,
    safeStorage,
    mulberry32,
    hashString,
    getDailySeedInfo,
    load,
    getData() { return data; },
    flush,
    schedule,
    resetAll,
    isPersistent() { return safeStorage.isPersistent(); }
  };
})(typeof window !== "undefined" ? window : globalThis);
