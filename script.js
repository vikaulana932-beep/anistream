// AniStream: каталог, авторизація, історія, чат і плеєр AniLibria/AniLiberty.
(() => {
  "use strict";

  const DB = window.AniDatabase;
  const ADMIN_LOGIN = "admin";
  const ADMIN_PASSWORD = "1234";
  const PAGE_LIMIT = 50;
  const INITIAL_CARD_COUNT = 60;
  const BACKGROUND_DELAY_MS = 350;
  const JIKAN_PAGE_LIMIT = 25;
  const JIKAN_DELAY_MS = 850;

  const state = {
    catalog: [],
    catalogPage: 1,
    catalogPageOffset: 0,
    catalogPagesLoaded: 0,
    catalogTotal: null,
    catalogLoading: false,
    catalogHasMore: true,
    catalogGeneration: 0,
    jikanPage: 1,
    jikanLoading: false,
    jikanHasMore: true,
    jikanAddedCount: 0,
    searchMode: false,
    searchQuery: "",
    searchRequestId: 0,
    searchTimer: null,
    searchItems: [],
    ongoingOnly: false,
    activePage: "home",
    watchReturnPage: "home",
    watchRequestId: 0,
    currentUser: null,
    currentAnime: null,
    currentEpisode: null,
    currentEpisodeIndex: 0,
    currentQuality: "720",
    hls: null,
    historyPauseEventsToIgnore: 0,
    lastHistorySaveAt: 0,
    historySeekHandler: null,
    cvhEpisode: null,
    cvhDuration: 0,
    cvhTimeout: null,
    cvhReady: false,
    activePlayer: "cvh",
    catalogObserver: null
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

  // Cloud Sync via Firebase Firestore with localStorage fallback
  let cloudDb = null;
  let cloudSyncInitialized = false;

  function initCloudSync() {
    if (cloudSyncInitialized) return;
    try {
      if (window.firebase && DB.firebaseConfig && DB.firebaseConfig.apiKey && !DB.firebaseConfig.apiKey.includes("PLACEHOLDER")) {
        if (!firebase.apps.length) {
          firebase.initializeApp(DB.firebaseConfig);
        }
        cloudDb = firebase.firestore();
        cloudSyncInitialized = true;
      }
    } catch (e) {
      console.warn("Cloud sync init warning:", e);
    }
  }

  async function cloudGet(key, fallback) {
    initCloudSync();
    const localVal = readStorage(key, fallback);
    if (!cloudDb) return localVal;
    try {
      const docRef = cloudDb.collection("anistream_data").doc(key);
      const doc = await docRef.get();
      if (doc.exists && doc.data() && doc.data().value !== undefined) {
        const remoteVal = doc.data().value;
        localStorage.setItem(key, JSON.stringify(remoteVal));
        return remoteVal;
      } else {
        // If not in cloud yet, push local value to cloud
        await docRef.set({ value: localVal, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
        return localVal;
      }
    } catch (e) {
      console.warn("Cloud get error for", key, e);
      return localVal;
    }
  }

    async function cloudSet(key, value) {
    writeStorage(key, value);
    initCloudSync();
    if (!cloudDb) return;
    try {
      const docRef = cloudDb.collection("anistream_data").doc(key);
      await docRef.set({ value: value, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    } catch (e) {
      console.warn("Cloud set error for", key, e);
    }
  }

  async function loadHistoryFromFirebase() {
    const key = DB.storage.history;
    await cloudGet(key, {});
  }


  function readStorage(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  const translations = {
    uk: {
      home: "Головна",
      chat: "Чат",
      random: "Випадкове",
      login: "Вхід",
      loginRegister: "Увійти / Реєстрація",
      settings: "Налаштування",
      adminPanel: "Панель керування",
      logout: "Вийти",
      searchPlaceholder: "Пошук за назвою...",
      allGenres: "Усі жанри",
      allYears: "Усі роки",
      allTypes: "Усі типи",
      authTitle: "Вхід до AniStream",
      authLead: "Продовж, щоб писати в чат і мати власну історію переглядів.",
      loginTab: "Увійти",
      registerTab: "Створити акаунт",
      nicknameLabel: "Нікнейм",
      passwordLabel: "Пароль",
      loginSubmit: "Увійти",
      settingsTitle: "Налаштування",
      languageLabel: "Мова інтерфейсу",
      themeLabel: "Тема сайту",
      themeLight: "Світла",
      themeDark: "Темна",
      saveSettings: "Зберегти налаштування",
      historyTitle: "Історія перегляду",
      viewAll: "Все >"
    },
    ru: {
      home: "Главная",
      chat: "Чат",
      random: "Случайное",
      login: "Вход",
      loginRegister: "Войти / Регистрация",
      settings: "Настройки",
      adminPanel: "Панель управления",
      logout: "Выйти",
      searchPlaceholder: "Поиск по названию...",
      allGenres: "Все жанры",
      allYears: "Все годы",
      allTypes: "Все типы",
      authTitle: "Вход в AniStream",
      authLead: "Продолжайте, чтобы писать в чат и иметь собственную историю просмотров.",
      loginTab: "Войти",
      registerTab: "Создать аккаунт",
      nicknameLabel: "Никнейм",
      passwordLabel: "Пароль",
      loginSubmit: "Войти",
      settingsTitle: "Настройки",
      languageLabel: "Язык интерфейса",
      themeLabel: "Тема сайта",
      themeLight: "Светлая",
      themeDark: "Темная",
      saveSettings: "Сохранить настройки",
      historyTitle: "История просмотров",
      viewAll: "Все >"
    },
    en: {
      home: "Home",
      chat: "Chat",
      random: "Random",
      login: "Login",
      loginRegister: "Login / Register",
      settings: "Settings",
      adminPanel: "Admin Panel",
      logout: "Logout",
      searchPlaceholder: "Search by title...",
      allGenres: "All Genres",
      allYears: "All Years",
      allTypes: "All Types",
      authTitle: "Sign in to AniStream",
      authLead: "Continue to chat and keep track of your watch history.",
      loginTab: "Sign In",
      registerTab: "Create Account",
      nicknameLabel: "Nickname",
      passwordLabel: "Password",
      loginSubmit: "Sign In",
      settingsTitle: "Settings",
      languageLabel: "Interface Language",
      themeLabel: "Website Theme",
      themeLight: "Light",
      themeDark: "Dark",
      saveSettings: "Save Settings",
      historyTitle: "Watch History",
      viewAll: "All >"
    }
  };

  function updateThemeButton() {
    const btn = $("#themeButton");
    if (!btn) return;
    const isDark = document.body.classList.contains("dark-theme");
    btn.textContent = isDark ? "🌙" : "☀";
    btn.title = isDark ? "Увімкнути світлу тему" : "Увімкнути темну тему";
    btn.setAttribute("aria-label", btn.title);
  }

  function getLang() {
    return readStorage("anistream_lang_v2", "uk");
  }

  function setLang(lang) {
    writeStorage("anistream_lang_v2", lang);
    applyTranslations();
  }

  function t(key) {
    const lang = getLang();
    return translations[lang]?.[key] || translations.uk[key] || key;
  }

  function applyTranslations() {
    const lang = getLang();
    document.documentElement.lang = lang;
    $$("[data-i18n]").forEach((el) => {
      const key = el.dataset.i18n;
      if (translations[lang]?.[key]) {
        el.textContent = translations[lang][key];
      }
    });
    const searchInput = $("#searchInput");
    if (searchInput) searchInput.placeholder = t("searchPlaceholder");
    const authSubmit = $("#authSubmit");
    if (authSubmit) {
      authSubmit.textContent = state.authMode === "login" ? t("loginTab") : t("registerTab");
    }
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    $("#toastRegion").append(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  function getGuestId() {
    let id = localStorage.getItem("anistream_guest_id");
    if (!id) {
      id = "guest-" + Math.random().toString(36).slice(2);
      localStorage.setItem("anistream_guest_id", id);
    }
    return id;
  }

  function normalizeTitle(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase("uk")
      .replace(/ё/g, "е")
      .replace(/\s+/g, " ")
      .replace(/[^a-zа-яёіїєґ0-9\s]/giu, "")
      .trim();
  }

  function titleOf(item) {
    return item?.name?.main || item?.title || item?.name?.english || "Без назви";
  }

  function titleKeys(item) {
    return new Set([
      titleOf(item),
      item?.name?.main,
      item?.name?.english,
      item?.name?.alternative,
      item?.title,
      item?.title_english,
      item?.title_japanese
    ].map(normalizeTitle).filter(Boolean));
  }

  function itemId(item) {
    return String(item?.id || item?.alias || "").trim();
  }

  function dedupeAnime(items) {
    const result = [];
    const ids = new Map();
    const titles = new Map();

    items.forEach((item) => {
      if (!item) return;
      const id = itemId(item);
      const keys = [...titleKeys(item)];
      let matchIndex = id ? ids.get(id) : undefined;

      if (matchIndex === undefined) {
        for (const key of keys) {
          if (titles.has(key)) {
            matchIndex = titles.get(key);
            break;
          }
        }
      }

      if (matchIndex === undefined) {
        const index = result.length;
        result.push(item);
        if (id) ids.set(id, index);
        keys.forEach((key) => titles.set(key, index));
        return;
      }

      const existing = result[matchIndex];
      const existingTime = existing?.fresh_at ? Date.parse(existing.fresh_at) : 0;
      const incomingTime = item?.fresh_at ? Date.parse(item.fresh_at) : 0;
      if (incomingTime >= existingTime) result[matchIndex] = item;
      const merged = result[matchIndex];
      const mergedId = itemId(merged);
      if (mergedId) ids.set(mergedId, matchIndex);
      titleKeys(merged).forEach((key) => titles.set(key, matchIndex));
    });

    return result;
  }

  function mapJikanAnime(anime) {
    const poster = anime.images?.jpg?.large_image_url ||
      anime.images?.jpg?.image_url ||
      anime.images?.webp?.large_image_url;
    return {
      id: `jikan-${anime.mal_id}`,
      malId: anime.mal_id,
      _source: "jikan",
      title: anime.title_english || anime.title || "Без назви",
      title_english: anime.title_english,
      title_japanese: anime.title_japanese,
      name: {
        main: anime.title_english || anime.title || "Без назви",
        english: anime.title_english,
        alternative: anime.title_japanese,
        original: anime.title
      },
      year: anime.year || anime.aired?.prop?.from?.year,
      type: anime.type || "TV",
      episodes_total: anime.episodes,
      poster: { preview: poster },
      customPoster: poster,
      description: anime.synopsis || anime.background || "",
      is_ongoing: anime.status === "Currently Airing",
      rating: { average: anime.score },
      genres: (anime.genres || []).map((genre) => ({ name: genre.name })),
      trailer: anime.trailer,
      noAniLibertyPlayer: true
    };
  }

  function cvhTitleIdFromAnime(anime) {
    const candidates = [
      anime?.mal_id,
      anime?.malId,
      anime?.mal?.id,
      anime?.shikimoriId,
      anime?.shikimori_id,
      anime?.shikimori?.id
    ];
    const id = candidates.find((candidate) =>
      /^\d+$/.test(String(candidate || "")) && Number(candidate) > 0
    );
    return id ? String(id) : "";
  }

  function setCvhTitleId(titleId, aggregator) {
    const player = $("#myPlayer");
    player.setAttribute("data-title-id", titleId);
    player.setAttribute("data-aggregator", aggregator);
  }

  async function configureCvhPlayer(anime, requestId) {
    clearTimeout(state.cvhTimeout);
    state.cvhEpisode = null;
    state.cvhDuration = 0;
    state.lastHistorySaveAt = 0;
    setActivePlayer("cvh");
    setCvhTitleId("4910542", "cvh");
    $("#cvhPlayerStatus").textContent = "Підключення до CDNVideoHub...";
    if (!state.cvhReady) {
      state.cvhTimeout = setTimeout(() => {
        if (requestId !== state.watchRequestId || $("#watchPage").hidden) return;
        showAniLibertyFallback("CDNVideoHub не відповів за 12 секунд.");
      }, 12000);
    }

    let titleId = cvhTitleIdFromAnime(anime);
    if (!titleId) {
      try {
        const response = await fetch(
          `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(titleOf(anime))}&limit=1`
        );
        if (!response.ok) throw new Error(`Jikan returned ${response.status}`);
        const payload = await response.json();
        titleId = cvhTitleIdFromAnime(payload.data?.[0]);
      } catch (error) {
        console.warn("Could not resolve a MyAnimeList ID for CDNVideoHub:", error);
      }
    }

    if (requestId !== state.watchRequestId) return;
    if (titleId) {
      setCvhTitleId(titleId, "mali");
      if (state.activePlayer === "cvh") {
        $("#cvhPlayerStatus").textContent = `CDNVideoHub · MAL ${titleId}`;
      }
    } else {
      setCvhTitleId("4910542", "cvh");
      if (state.activePlayer === "cvh") {
        $("#cvhPlayerStatus").textContent = "ID не знайдено; використовується резервний каталог.";
      }
    }
  }

  function setActivePlayer(playerName) {
    state.activePlayer = playerName;
    $("#cvhPlayerContainer").hidden = playerName !== "cvh";
    $("#anilibertyPlayer").hidden = playerName !== "aniliberty";
  }

  function showAniLibertyFallback(message) {
    clearTimeout(state.cvhTimeout);
    $("#cvhPlayerStatus").textContent = message;
    setActivePlayer("aniliberty");
    $("#playerSourceNote").textContent = "AniLiberty · резервний плеєр";
  }

  function selectCvhEpisode(number, title = "") {
    const episodeNumber = Number(number);
    if (!Number.isFinite(episodeNumber) || episodeNumber < 1) return;
    const player = $("#myPlayer");
    player.setAttribute("episode", String(episodeNumber));
    state.cvhEpisode = {
      ordinal: episodeNumber,
      name: title,
      seasonNumber: Number(player.getAttribute("season")) || 1
    };
    if (state.currentAnime?._source === "jikan") {
      state.currentEpisodeIndex = episodeNumber - 1;
    }
    $("#currentEpisodeTitle").textContent =
      `Серія ${episodeNumber}${title ? ` · ${title}` : ""}`;
    try {
      if (typeof player.selectEpisode === "function") {
        player.selectEpisode(episodeNumber);
      }
    } catch (error) {
      console.error("CDNVideoHub episode selection failed:", error);
    }
  }

  function bindCvhPlayerEvents() {
    const player = $("#myPlayer");
    const logPlayerEvent = (event) => console.debug(`CDNVideoHub ${event.type}`, event.detail);
    [
      "init", "playStart", "playComplete", "volumeChange",
      "qualityList", "currentQuality", "buffering", "adRequest", "adStart",
      "adEnd", "rollState"
    ].forEach((eventName) => player.addEventListener(eventName, logPlayerEvent));

    player.addEventListener("ready", (event) => {
      state.cvhReady = true;
      clearTimeout(state.cvhTimeout);
      $("#cvhPlayerStatus").textContent = "CDNVideoHub · готовий";
      const episode = Number(player.getAttribute("episode")) || 1;
      selectCvhEpisode(episode, state.cvhEpisode?.name || "");
      logPlayerEvent(event);
    });
    player.addEventListener("changeState", (event) => {
      console.debug("CDNVideoHub state:", event.detail?.state);
    });
    player.addEventListener("durationChange", (event) => {
      const duration = Number(event.detail?.duration ?? event.detail);
      if (Number.isFinite(duration) && duration >= 0) state.cvhDuration = duration;
      logPlayerEvent(event);
    });
    player.addEventListener("currentTime", (event) => {
      const time = Number(event.detail?.time);
      if (state.activePlayer !== "cvh" || !Number.isFinite(time)) return;
      const duration = Number(event.detail?.duration);
      if (Number.isFinite(duration) && duration > 0) state.cvhDuration = duration;
      saveCvhPlaybackProgress(time, state.cvhDuration);
    });
    player.addEventListener("episodeChange", (event) => {
      const { seasonNumber, episodeNumber, episodeTitle, voiceName } = event.detail || {};
      if (episodeNumber !== undefined && episodeNumber !== null) {
        state.cvhEpisode = {
          ordinal: episodeNumber,
          name: episodeTitle || "",
          seasonNumber: seasonNumber || 1,
          voiceName: voiceName || ""
        };
        player.setAttribute("episode", String(episodeNumber));
        $("#currentEpisodeTitle").textContent =
          `Серія ${episodeNumber}${episodeTitle ? ` · ${episodeTitle}` : ""}${voiceName ? ` · ${voiceName}` : ""}`;
        const episodes = state.currentAnime?.episodes || [];
        const index = episodes.findIndex((episode, episodeIndex) =>
          String(episode.ordinal || episodeIndex + 1) === String(episodeNumber)
        );
        if (index >= 0) {
          state.currentEpisodeIndex = index;
          renderEpisodeGrid(episodes);
        }
        if (state.activePlayer === "cvh") {
          saveCvhPlaybackProgress(
            Number(event.detail?.time) || 0,
            Number(event.detail?.duration) || state.cvhDuration
          );
        }
      }
      logPlayerEvent(event);
    });
    ["noData", "error"].forEach((eventName) => {
      player.addEventListener(eventName, (event) => {
        const error = event.detail || {};
        const message = error.message || "Джерело CDNVideoHub недоступне.";
        console.error(`CDNVideoHub ${eventName}:`, error.errorCode, message);
        showAniLibertyFallback(`${message}${error.errorCode ? ` (код ${error.errorCode})` : ""}`);
      });
    });
  }

  function posterUrl(item) {
    if (item?.customPoster) return item.customPoster;
    const poster = item?.poster?.preview ||
      item?.poster?.optimized?.preview ||
      item?.poster?.src;
    if (typeof poster === "string" && poster.startsWith("http")) return poster;
    if (typeof poster === "string" && poster) {
      return "https://aniliberty.top" + (poster.startsWith("/") ? poster : "/" + poster);
    }
    return "https://placehold.co/560x800/24262a/ffffff?text=AniStream";
  }

  async function fetchApi(path) {
    let lastError = null;
    for (const mirror of DB.api.mirrors) {
      try {
        const response = await fetch(mirror + path);
        if (!response.ok) {
          const errText = `API повернув статус ${response.status} для ${mirror + path}`;
          console.error(errText);
          throw new Error(errText);
        }
        return await response.json();
      } catch (error) {
        console.error("fetchApi error:", error);
        lastError = error;
      }
    }
    console.error("All mirrors failed for path:", path, lastError);
    throw lastError || new Error("AniLiberty API недоступне");
  }

  function unwrapItems(payload) {
    if (Array.isArray(payload)) return payload;
    return payload?.data || payload?.releases || payload?.items || payload?.value || [];
  }

  function unwrapRelease(payload) {
    return payload?.data || payload?.release || payload;
  }

  function getPagination(payload) {
    const pagination = payload?.meta?.pagination || payload?.pagination || {};
    return {
      total: Number(pagination.total),
      totalPages: Number(pagination.total_pages || pagination.pages || pagination.last_page)
    };
  }

  async function loadCatalogPage(reset = false) {
    if (state.catalogLoading) return;

    if (reset) {
      state.catalogGeneration += 1;
      state.catalog = [];
      state.catalogPage = 1;
      state.catalogPageOffset = 0;
      state.catalogPagesLoaded = 0;
      state.catalogTotal = null;
      state.catalogHasMore = true;
      state.jikanPage = 1;
      state.jikanLoading = false;
      state.jikanHasMore = true;
      state.jikanAddedCount = 0;
      state.searchMode = false;
      state.searchQuery = "";
      state.searchItems = [];
      $("#searchInput").value = "";
      $("#animeGrid").innerHTML = "";
    }
    if (!state.catalogHasMore) return;

    const generation = state.catalogGeneration;
    state.catalogLoading = true;
    setCatalogMessage("Завантажуємо каталог AniLiberty...");

    try {
      const payload = await fetchApi(
        `${DB.api.catalog}?limit=${PAGE_LIMIT}&page=${state.catalogPage}`
      );
      if (generation !== state.catalogGeneration) return;

      const allItems = unwrapItems(payload);
      const items = allItems.slice(state.catalogPageOffset);
      state.catalogPageOffset = 0;
      const pagination = getPagination(payload);
      if (Number.isFinite(pagination.total)) state.catalogTotal = pagination.total;

      const before = state.catalog.length;
      state.catalog = dedupeAnime([...state.catalog, ...items]);
      if (items.length) state.catalogPagesLoaded += 1;
      fillGenreFilter(state.catalog);
      appendCatalogCards(state.catalog.slice(before));

      if (!items.length) {
        state.catalogHasMore = false;
      } else if (Number.isFinite(pagination.totalPages) &&
                 state.catalogPage >= pagination.totalPages) {
        state.catalogHasMore = false;
      } else if (allItems.length < PAGE_LIMIT) {
        state.catalogHasMore = false;
      } else {
        state.catalogPage += 1;
      }

      updateCatalogStatus();
    } catch (error) {
      if (generation !== state.catalogGeneration) return;
      console.error(error);
      state.catalogHasMore = false;
      setCatalogMessage("AniLiberty тимчасово недоступний. Спробуйте оновити каталог.");
    } finally {
      if (generation === state.catalogGeneration) state.catalogLoading = false;
    }
  }

  async function loadInitialSixty(reset = false) {
    if (reset) {
      state.catalogGeneration += 1;
      state.catalog = [];
      state.catalogPage = 1;
      state.catalogPageOffset = 0;
      state.catalogPagesLoaded = 0;
      state.catalogTotal = null;
      state.catalogHasMore = true;
      state.jikanPage = 1;
      state.jikanLoading = false;
      state.jikanHasMore = true;
      state.jikanAddedCount = 0;
      state.searchMode = false;
      state.searchQuery = "";
      state.searchItems = [];
      const searchInput = $("#searchInput");
      if (searchInput) searchInput.value = "";
      const animeGrid = $("#animeGrid");
      if (animeGrid) animeGrid.innerHTML = "";
    }
    if (state.catalogLoading) return;
    const generation = state.catalogGeneration;
    state.catalogLoading = true;
    setCatalogMessage("Завантажуємо перші тайтли...");

    const homeView = $("#homeCatalogView");
    if (homeView) homeView.hidden = false;
    const watchPage = $("#watchPage");
    if (watchPage) watchPage.hidden = true;
    const historyPage = $("#historyPage");
    if (historyPage) historyPage.hidden = true;
    const adminPage = $("#adminPage");
    if (adminPage) adminPage.hidden = true;
    const chatPage = $("#chatPage");
    if (chatPage) chatPage.hidden = true;

    try {
      let payload = null;
      try {
        payload = await fetchApi(`${DB.api.catalog}?limit=60&page=1`);
      } catch (err) {
        console.error("Initial catalog page 1 failed:", err);
        payload = await fetchApi(`${DB.api.catalog}?limit=60&page=1`);
      }
      if (generation !== state.catalogGeneration) return;

      const items = unwrapItems(payload);
      if (!items.length) {
        const payload2 = await fetchApi(`${DB.api.catalog}?limit=60&page=2`);
        if (generation !== state.catalogGeneration) return;
        items.push(...unwrapItems(payload2));
      }

      const pagination = getPagination(payload);
      if (Number.isFinite(pagination.total)) state.catalogTotal = pagination.total;

      state.catalog = dedupeAnime([...state.catalog, ...items]);
      state.catalogPage = 2;
      state.catalogPageOffset = 0;
      state.catalogPagesLoaded = 1;
      state.catalogHasMore = true;
      fillGenreFilter(state.catalog);
      renderCatalog(state.catalog);
      updateCatalogStatus();
    } catch (error) {
      console.error("loadInitialSixty critical error:", error);
      if (generation !== state.catalogGeneration) return;
      setCatalogMessage("Не вдалося завантажити каталог AniLiberty.");
    } finally {
      if (generation === state.catalogGeneration) state.catalogLoading = false;
    }
  }

  async function loadFullCatalogInBackground() {
    if (state.catalogLoading) await new Promise((resolve) => setTimeout(resolve, 50));
    const generation = state.catalogGeneration;

    while (state.catalogHasMore && generation === state.catalogGeneration) {
      await new Promise((resolve) => setTimeout(resolve, BACKGROUND_DELAY_MS));
      if (generation !== state.catalogGeneration) break;
      await loadCatalogPage(false);
    }
  }

  async function loadJikanCatalogInBackground() {
    if (state.jikanLoading) return;
    const generation = state.catalogGeneration;
    state.jikanLoading = true;

    try {
      while (state.jikanHasMore && generation === state.catalogGeneration) {
        await new Promise((resolve) => setTimeout(resolve, JIKAN_DELAY_MS));
        if (generation !== state.catalogGeneration) break;

        const response = await fetch(
          `${DB.api.jikanCatalog}?page=${state.jikanPage}&limit=${JIKAN_PAGE_LIMIT}&sfw=true`
        );
        if (response.status === 429) {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          continue;
        }
        if (!response.ok) throw new Error(`Jikan returned ${response.status}`);
        const payload = await response.json();
        if (generation !== state.catalogGeneration) break;

        const items = (payload.data || []).map(mapJikanAnime);
        const before = state.catalog.length;
        state.catalog = dedupeAnime([...state.catalog, ...items]);
        const added = state.catalog.length - before;
        state.jikanAddedCount += added;
        if (added) appendCatalogCards(state.catalog.slice(before));

        state.jikanPage = (payload.pagination?.current_page || state.jikanPage) + 1;
        state.jikanHasMore = payload.pagination?.has_next_page === true &&
          state.catalog.length < 5000;
        fillGenreFilter(state.catalog);
        updateCatalogStatus();
        updateAdminCatalogStats();
      }
    } catch (error) {
      console.warn("Jikan catalog loading stopped:", error);
      state.jikanHasMore = false;
    } finally {
      state.jikanLoading = false;
    }
  }

  function observeCatalogLoading() {
    if (!("IntersectionObserver" in window)) return;
    if (state.catalogObserver) state.catalogObserver.disconnect();
    state.catalogObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) &&
          state.catalogHasMore &&
          !state.searchMode &&
          $("#watchPage").hidden) {
        loadCatalogPage();
      }
    }, { rootMargin: "700px" });
    state.catalogObserver.observe($("#catalogSentinel"));
  }

  async function liveSearch() {
    const query = $("#searchInput").value.trim();
    const requestId = ++state.searchRequestId;
    if (!query) {
      state.searchMode = false;
      state.searchQuery = "";
      state.searchItems = [];
      applyClientFilters();
      updateCatalogStatus();
      return;
    }

    state.searchMode = true;
    state.searchQuery = query;
    state.searchItems = dedupeAnime(
      state.catalog.filter((item) => matchesQuery(item, query))
    );
    applyClientFilters();
    setCatalogMessage("Шукаємо по всій базі AniLiberty та Jikan...");

    const aniQuery = query
      .replace(/і/g, "и")
      .replace(/ї/g, "и")
      .replace(/є/g, "е")
      .replace(/ё/g, "е")
      .replace(/ь/g, "")
      .trim();
    const searchQueries = [...new Set([query, aniQuery])]
      .filter(Boolean);

    try {
      const [aniResults, jikanResults] = await Promise.allSettled([
        Promise.all(searchQueries.map((term) =>
          fetchApi(`${DB.api.search}?query=${encodeURIComponent(term)}&limit=100`)
            .catch(() => ({ data: [] }))
        )),
        Promise.all(searchQueries.map(async (term) => {
          const response = await fetch(
            `${DB.api.jikanSearch}?q=${encodeURIComponent(term)}&limit=25&sfw=true`
          );
          if (!response.ok) throw new Error(`Jikan search returned ${response.status}`);
          return response.json();
        }))
      ]);
      if (requestId !== state.searchRequestId || !state.searchMode) return;

      const aniItems = aniResults.status === "fulfilled"
        ? aniResults.value.flatMap((payload) => unwrapItems(payload))
        : [];
      const jikanItems = jikanResults.status === "fulfilled"
        ? jikanResults.value.flatMap((payload) => (payload.data || []).map(mapJikanAnime))
        : [];

      state.searchItems = dedupeAnime([...aniItems, ...jikanItems, ...state.searchItems]);
      fillGenreFilter([...state.catalog, ...state.searchItems]);
      applyClientFilters();
      setCatalogMessage(state.searchItems.length
        ? `Знайдено у каталогах: ${state.searchItems.length}`
        : "За вашим запитом нічого не знайдено.");
    } catch (error) {
      if (requestId !== state.searchRequestId) return;
      setCatalogMessage("Пошук тимчасово недоступний. Показано локальні результати.");
    }
  }

  function matchesQuery(item, query) {
    const normalized = normalizeTitle(query);
    if (!normalized) return false;
    return [...titleKeys(item)].some((title) => title.includes(normalized));
  }

  function fillGenreFilter(items) {
    const select = $("#genreFilter");
    const selected = select.value;
    const genres = new Map();
    items.forEach((item) => {
      (item.genres || []).forEach((genre) => {
        const name = genre?.name || genre?.ru || genre?.label || genre;
        if (typeof name === "string" && name.trim()) {
          genres.set(normalizeTitle(name), name.trim());
        }
      });
    });
    select.innerHTML = '<option value="">Усі жанри</option>' +
      [...genres.entries()].sort((a, b) => a[1].localeCompare(b[1], "uk"))
        .map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("");
    select.value = genres.has(selected) ? selected : "";
  }

  function fillYearFilter() {
    const select = $("#yearFilter");
    for (let year = new Date().getFullYear() + 1; year >= 1990; year -= 1) {
      select.insertAdjacentHTML("beforeend", `<option value="${year}">${year}</option>`);
    }
  }

  function filterItems(items) {
    const genre = normalizeTitle($("#genreFilter").value);
    const year = $("#yearFilter").value;
    const type = $("#typeFilter").value;
    return items.filter((item) => {
      if (state.ongoingOnly && !item.is_ongoing) return false;
      if (year && String(item.year) !== year) return false;
      if (type) {
        const itemType = String(item.type?.value || item.type || "").toUpperCase();
        if (itemType !== type && !(type === "MOVIE" && itemType === "FILM")) return false;
      }
      if (genre) {
        const matches = (item.genres || []).some((genreItem) =>
          normalizeTitle(genreItem?.name || genreItem?.ru || genreItem?.label || genreItem)
            .includes(genre)
        );
        if (!matches) return false;
      }
      return true;
    });
  }

  function applyClientFilters() {
    const source = state.searchMode ? state.searchItems : state.catalog;
    renderCatalog(filterItems(source));
  }

  function animeCardMarkup(item) {
    const rating = item.rating?.average ?? item.mal?.rating;
    const type = item.type?.description || item.type?.value || item.type || "Тайтл";
    return `
      <article class="anime-card" data-anime-id="${escapeHtml(itemId(item))}" data-anime-title="${escapeHtml(normalizeTitle(titleOf(item)))}" tabindex="0">
        <div class="poster-wrap">
          <img src="${escapeHtml(posterUrl(item))}" alt="${escapeHtml(titleOf(item))}" loading="lazy">
          ${rating ? `<span class="card-rating">★ ${escapeHtml(Number(rating).toFixed(rating >= 10 ? 0 : 1))}</span>` : ""}
          <span class="status-label ${item.is_ongoing ? "" : "finished"}">${item.is_ongoing ? "Онгоїнг" : "Завершено"}</span>
        </div>
        <div class="card-body">
          <h3 class="card-title">${escapeHtml(titleOf(item))}</h3>
          <div class="card-meta"><span>${escapeHtml(type)}</span><span>${escapeHtml(item.year || "")}</span></div>
        </div>
      </article>`;
  }

  function appendCatalogCards(items) {
    const grid = $("#animeGrid");
    grid.querySelector(".empty-catalog")?.remove();
    const existing = [...grid.querySelectorAll(".anime-card")];
    const ids = new Set(existing.map((card) => card.dataset.animeId).filter(Boolean));
    const titles = new Set(existing.map((card) => card.dataset.animeTitle).filter(Boolean));
    const newItems = dedupeAnime(items).filter((item) => {
      const id = itemId(item);
      const title = normalizeTitle(titleOf(item));
      if ((id && ids.has(id)) || (title && titles.has(title))) return false;
      if (id) ids.add(id);
      if (title) titles.add(title);
      return true;
    });
    if (newItems.length) {
      grid.insertAdjacentHTML("beforeend", newItems.map(animeCardMarkup).join(""));
    }
  }

  function renderCatalog(items) {
    const uniqueItems = dedupeAnime(items);
    $("#animeGrid").innerHTML = uniqueItems.length
      ? uniqueItems.map(animeCardMarkup).join("")
      : '<div class="catalog-status empty-catalog">За вибраними фільтрами нічого не знайдено.</div>';
    updateCatalogStatus();
  }

  function setCatalogMessage(message) {
    // Hidden from public view
  }

  function updateCatalogStatus() {
    if (!$("#watchPage").hidden && state.currentAnime) {
      renderSimilarAnime(state.currentAnime);
    }
    updateAdminCatalogStats();
  }

  function updateAdminCatalogStats(message = "") {
    $("#adminAnimeCount").textContent = state.catalog.length.toLocaleString("uk-UA");
    $("#adminPagesCount").textContent = state.catalogPagesLoaded.toLocaleString("uk-UA");
    $("#adminCatalogStatus").textContent = message ||
      (state.catalogHasMore
        ? "Каталог AniLiberty завантажується порціями."
        : "Усі доступні сторінки AniLiberty завантажено.");
  }

  function franchiseBaseTitle(release) {
    const title = titleOf(release);
    return normalizeTitle(title
      .replace(/\([^)]*\)/g, " ")
      .replace(/\s*[:\-]\s*(season|сезон).*$/iu, "")
      .replace(/\s+(season|сезон)\s*\d+.*$/iu, "")
      .replace(/\s*(\d+)(st|nd|rd|th)?\s*(season|сезон).*$/iu, "")
      .replace(/\s+(final|finale|финал|фильм|movie).*$/iu, "")
      .replace(/\s+\d+(?:st|nd|rd|th)?\s*$/iu, "")
      .replace(/\s+/g, " ")
      .trim());
  }

  function franchisePartLabel(release, index) {
    const title = titleOf(release);
    const year = release.year ? ` (${release.year})` : "";
    const seasonMatch = title.match(/(?:season|сезон)\s*[²2]?[\s-]*(\d+)/iu) ||
      title.match(/(\d+)(?:st|nd|rd|th)?\s*(?:season|сезон)/iu);
    if (seasonMatch?.[1]) return `${seasonMatch[1]} сезон${year}`;

    if (/финал|final(e)?|movie|фильм/iu.test(title)) {
      return `Фільм / Фінал${year}`;
    }

    const ordinalMatch = title.match(/(?:частина|часть|part)\s*[^\d]*(\d+)/iu);
    if (ordinalMatch?.[1]) return `${ordinalMatch[1]} частина${year}`;
    return `${index + 1} частина${year}`;
  }

  function dedupeFranchiseParts(items) {
    const seenIds = new Set();
    const seenTitles = new Set();
    return items.filter((item) => {
      const id = itemId(item);
      const title = normalizeTitle(titleOf(item));
      if (id && seenIds.has(id)) return false;
      if (title && seenTitles.has(title)) return false;
      if (id) seenIds.add(id);
      if (title) seenTitles.add(title);
      return true;
    });
  }

  async function loadFranchiseParts(releaseId, activeRelease) {
    const block = $("#franchiseBlock");
    const list = $("#franchiseList");
    if (!block || !list) return;
    block.hidden = true;
    list.innerHTML = "";

    let parts = [];
    try {
      const payload = await fetchApi(`${DB.api.franchise}${encodeURIComponent(releaseId)}`);
      const franchiseRows = Array.isArray(payload) ? payload : payload.data || [];
      parts = franchiseRows.flatMap((franchise) =>
        (franchise.franchise_releases || []).map((row) => row.release).filter(Boolean)
      );
    } catch (_) {}

    if (!parts.length) {
      const base = franchiseBaseTitle(activeRelease);
      if (base) {
        try {
          const payload = await fetchApi(
            `${DB.api.search}?query=${encodeURIComponent(titleOf(activeRelease))}&limit=100`
          );
          parts = unwrapItems(payload).filter((item) =>
            franchiseBaseTitle(item) === base
          );
        } catch (_) {}
      }
    }

    if (!parts.length) {
      const base = franchiseBaseTitle(activeRelease);
      if (base) {
        parts = state.catalog.filter((item) =>
          franchiseBaseTitle(item) === base
        );
      }
    }

    parts = dedupeFranchiseParts([activeRelease, ...parts]);
    parts.sort((a, b) =>
      (Number(a.year) || 9999) - (Number(b.year) || 9999)
    );

    if (parts.length < 2) {
      block.hidden = true;
      return;
    }

    list.innerHTML = parts.map((part, index) => {
      const partId = itemId(part);
      const active = partId && partId === itemId(activeRelease);
      return `
        <button class="franchise-button ${active ? "active" : ""}" type="button"
          data-franchise-id="${escapeHtml(partId)}" aria-pressed="${active ? "true" : "false"}">
          ${escapeHtml(franchisePartLabel(part, index))}
        </button>`;
    }).join("");
    block.hidden = false;
  }

  async function openPlayer(releaseId, fallbackRelease = null, historyEntry = null) {
    if (!$("#watchPage").hidden) saveCurrentPlaybackProgress(true);
    const requestId = ++state.watchRequestId;
    state.watchReturnPage = state.activePage;
    const selected = [...state.catalog, ...state.searchItems].find((item) =>
      itemId(item) === String(releaseId)
    ) || fallbackRelease || { id: releaseId, name: { main: "Завантаження..." }, genres: [] };

    state.currentAnime = selected;
    openWatchPage(selected);
    configureCvhPlayer(selected, requestId);

    if (selected._source === "jikan") {
      const trailerUrl = selected.trailer?.embed_url || selected.trailer?.url;
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(titleOf(selected) + " anime trailer")}`;
      const episodeCount = Number(selected.episodes_total);
      $("#episodeGridCount").textContent =
        Number.isInteger(episodeCount) && episodeCount > 0 ? `${episodeCount} серій` : "";
      $("#episodeGrid").innerHTML = Number.isInteger(episodeCount) && episodeCount > 0 && episodeCount <= 500
        ? Array.from({ length: episodeCount }, (_, index) => `
          <button class="episode-button ${index === 0 ? "active" : ""}" type="button" data-cvh-episode="${index + 1}">
            <strong>Серія ${index + 1}</strong>
            <span>Перегляд серії</span>
          </button>`).join("")
        : '<p class="episode-empty">Прямі серії AniLiberty для цього тайтлу недоступні.</p>';
      $("#videoPlaceholder").innerHTML = trailerUrl
        ? `<a class="trailer-fallback-link" href="${escapeHtml(trailerUrl)}" target="_blank" rel="noopener noreferrer">▶ Відкрити трейлер</a>`
        : `<a class="trailer-fallback-link" href="${escapeHtml(searchUrl)}" target="_blank" rel="noopener noreferrer">▶ Знайти трейлер / озвучку</a>`;
      $("#videoPlaceholder").classList.remove("hidden");
      $("#videoPlaceholder").style.pointerEvents = "auto";
      $("#playerSourceNote").textContent = "Jikan · Немає прямого релізу AniLiberty";
      $("#watchDescription").textContent = selected.description || "Опис завантажено з Jikan.";
      return;
    }

    try {
      let payload = null;
      const cleanId = encodeURIComponent(String(releaseId).trim());
      const paths = [
        `${DB.api.detail}/${cleanId}`,
        `/api/v1/anime/releases/${cleanId}`,
        `/api/v1/anime/catalog/releases/${cleanId}`
      ];
      for (const p of paths) {
        try {
          payload = await fetchApi(p);
          if (payload) break;
        } catch (_) {}
      }
      if (!payload) {
        throw new Error("Не вдалося завантажити деталі релізу за жодним шляхом");
      }

      if (requestId !== state.watchRequestId) return;
      const release = unwrapRelease(payload);
      state.currentAnime = release;
      loadFranchiseParts(releaseId, release);
      renderWatchDetails(release);
      renderWatchCollections();
      renderAnimeComments();
      const episodes = release.episodes || [];
      renderEpisodeGrid(episodes);
      if (episodes.length) {
        const episodeIndex = historyEntry
          ? findHistoryEpisodeIndex(episodes, historyEntry)
          : 0;
        selectEpisode(episodeIndex, historyEntry);
            } else {
        $("#videoPlaceholder").querySelector("p").textContent = "Серії для цього релізу відсутні.";
      }
    } catch (error) {
      if (requestId !== state.watchRequestId) return;
      $("#watchDescription").textContent = "Не вдалося завантажити повний опис.";
      $("#episodeGrid").innerHTML = '<p class="episode-empty">Не вдалося завантажити серії.</p>';
      $("#videoPlaceholder").querySelector("p").textContent = "Серії тимчасово недоступні.";
      console.error("openPlayer error:", error);
    }
  }

  async function openRandomAnime() {
    const button = $("#randomAnimeButton");
    if (button.disabled) return;
    button.disabled = true;

    try {
      const releases = state.catalog.filter((release) =>
        itemId(release) && release._source !== "jikan"
      );
      let release;

      if (releases.length) {
        release = releases[Math.floor(Math.random() * releases.length)];
      } else {
        const payload = await fetchApi(`${DB.api.detail}/random`);
        const result = unwrapRelease(payload);
        release = Array.isArray(result) ? result[0] : result;
        if (!release || typeof release !== "object" || !itemId(release)) {
          throw new Error("AniLiberty random endpoint returned an invalid release");
        }
      }

      if (state.activePage === "chat") navigateToPage("home");
      await openPlayer(itemId(release), release);
    } catch (error) {
      console.error(error);
      showToast("Не вдалося відкрити випадкове аніме. Спробуйте ще раз.");
    } finally {
      button.disabled = false;
    }
  }

  function openWatchPage(release) {
    clearTimeout(state.cvhTimeout);
    stopPlayerPlayback();
    state.currentEpisode = null;
    state.currentEpisodeIndex = 0;
    state.cvhEpisode = null;
    state.cvhDuration = 0;
    $("#franchiseBlock").hidden = true;
    $("#franchiseList").innerHTML = "";
    $("#videoPlaceholder").innerHTML =
      '<span>▶</span><p>Оберіть серію нижче, щоб почати перегляд</p>';
    $("#videoPlaceholder").style.pointerEvents = "none";
    $("#homeCatalogView")?.setAttribute("hidden", "true");
    $("#historyPage")?.setAttribute("hidden", "true");
    $("#chatPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.setAttribute("hidden", "true");
    $("#settingsPage")?.setAttribute("hidden", "true");
    $("#watchPage")?.removeAttribute("hidden");
    $("#episodeGrid").innerHTML = '<p class="episode-empty">Завантажуємо список серій...</p>';
    $("#currentEpisodeTitle").textContent = "Оберіть серію";
    $("#watchDescription").textContent = "Завантажуємо повний опис...";
    renderWatchDetails(release);
    renderWatchCollections();
    renderAnimeComments();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeWatchPage() {
    state.watchRequestId += 1;
    clearTimeout(state.cvhTimeout);
    saveCurrentPlaybackProgress(true);
    stopPlayerPlayback();
    $("#franchiseBlock").hidden = true;
    $("#franchiseList").innerHTML = "";
    $("#watchPage")?.setAttribute("hidden", "true");
    const returnToHistory = state.watchReturnPage === "history";
    const returnToAdmin = state.watchReturnPage === "admin";
    const returnToSettings = state.watchReturnPage === "settings";
    if (returnToHistory) {
      $("#historyPage")?.removeAttribute("hidden");
    } else if (returnToAdmin) {
      $("#communityPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.removeAttribute("hidden");
    } else if (returnToSettings) {
      $("#settingsPage")?.removeAttribute("hidden");
    } else if (state.watchReturnPage === "chat") {
      $("#chatPage")?.removeAttribute("hidden");
    } else {
      $("#homeCatalogView")?.removeAttribute("hidden");
    }
    state.activePage = state.watchReturnPage;
    setActiveNavigation(state.activePage);
    window.scrollTo({ top: 0, behavior: "smooth" });
    syncHistoryArrows();
    setTimeout(syncHistoryArrows, 350);
  }

  function renderWatchDetails(release) {
    const originalTitle = release.name?.original || release.name?.alternative ||
      release.name?.english || release.title_english || "Оригінальну назву не вказано";
    const typeValue = String(release.type?.value || release.type || "").toUpperCase();
    const typeLabels = {
      TV: "ТВ",
      MOVIE: "Фільм",
      FILM: "Фільм",
      OVA: "OVA",
      ONA: "ONA",
      SPECIAL: "Спецвипуск"
    };
    const type = typeLabels[typeValue] || release.type?.description || "Тип не вказано";
    const episodeCount = release.episodes_total ?? release.episodes?.length ?? "—";
    const rating = release.rating?.average ?? release.mal?.rating;
    const statusValue = String(
      release.status?.value || release.status?.description || release.status || ""
    ).toUpperCase();
    const isOngoing = release.is_ongoing || /ONGOING|AIRING/.test(statusValue);

    $("#watchPoster").src = posterUrl(release);
    $("#watchPoster").alt = titleOf(release);
    $("#watchTitle").textContent = titleOf(release);
    $("#watchOriginal").textContent = originalTitle;
    $("#watchYear").textContent = `Рік: ${release.year || "—"}`;
    $("#watchType").textContent = `Тип: ${type}`;
    $("#watchStatus").textContent = `Статус: ${isOngoing ? "Онґоїнг" : "Вийшов"}`;
    $("#watchStatus").classList.toggle("watch-status-ongoing", isOngoing);
    $("#watchEpisodeCount").textContent = `Серій: ${episodeCount}`;
    $("#watchRating").textContent = rating ? `★ ${Number(rating).toFixed(1)}` : "★ —";
    $("#watchDescription").textContent = release.description || "Опис для цього тайтлу ще не додано.";
    $("#watchGenres").innerHTML = genreNames(release).map((name) =>
      `<button type="button" data-watch-genre="${escapeHtml(normalizeTitle(name))}">${escapeHtml(name)}</button>`
    ).join("");
    renderSimilarAnime(release);
  }

  function genreNames(release) {
    const genres = Array.isArray(release.genres) ? release.genres : [];
    return [...new Set(genres
      .map((genre) => genre?.name || genre?.ru || genre?.label || genre)
      .filter((name) => typeof name === "string" && name.trim())
      .map((name) => name.trim()))];
  }

  function renderSimilarAnime(release) {
    const section = $("#similarAnimeSection");
    const grid = $("#similarAnimeGrid");
    const count = $("#similarAnimeCount");
    const currentGenres = new Set(genreNames(release).map(normalizeTitle));
    const currentId = itemId(release);
    const similar = state.catalog
      .filter((item) => itemId(item) && itemId(item) !== currentId)
      .map((item) => {
        const sharedGenres = genreNames(item).filter((genre) => currentGenres.has(normalizeTitle(genre)));
        return { item, sharedGenres: [...new Set(sharedGenres)] };
      })
      .filter((entry) => entry.sharedGenres.length)
      .sort((left, right) => right.sharedGenres.length - left.sharedGenres.length)
      .slice(0, 6);

    section.hidden = similar.length === 0;
    count.textContent = similar.length ? `${similar.length} тайтлів` : "";
    grid.innerHTML = similar.map(({ item, sharedGenres }) => `
      <button class="similar-anime-card" type="button" data-similar-anime-id="${escapeHtml(itemId(item))}">
        <img src="${escapeHtml(posterUrl(item))}" alt="" loading="lazy">
        <span class="similar-anime-copy">
          <strong>${escapeHtml(titleOf(item))}</strong>
          <small>${escapeHtml(sharedGenres[0])}${item.year ? ` · ${escapeHtml(item.year)}` : ""}</small>
        </span>
      </button>`).join("");
  }

  function renderEpisodeGrid(episodes) {
    $("#episodeGridCount").textContent = episodes.length ? `${episodes.length} серій` : "";
    $("#episodeGrid").innerHTML = episodes.length
      ? episodes.map((episode, index) => `
        <button class="episode-button ${index === state.currentEpisodeIndex ? "active" : ""}" type="button" data-episode-index="${index}">
          <strong>Серія ${escapeHtml(episode.ordinal || index + 1)}</strong>
          <span>${escapeHtml(episode.name || "Перегляд серії")}</span>
        </button>`).join("")
      : '<p class="episode-empty">Список серій для цього тайтлу відсутній.</p>';
  }

  function selectEpisode(index, historyEntry = null) {
    const episodes = state.currentAnime?.episodes || [];
    const episode = episodes[index];
    if (!episode) return;
    if (state.currentEpisode) saveCurrentPlaybackProgress(true);
    state.lastHistorySaveAt = 0;
    state.currentEpisodeIndex = index;
    state.currentEpisode = episode;
    selectCvhEpisode(episode.ordinal || index + 1, episode.name || "");
    $("#currentEpisodeTitle").textContent =
      `Серія ${episode.ordinal || index + 1}${episode.name ? ` · ${episode.name}` : ""}`;
    renderEpisodeGrid(episodes);
    loadEpisodeStream(historyEntry);
  }

  function findHistoryEpisodeIndex(episodes, historyEntry) {
    const episodeNumber = historyEpisodeNumber(historyEntry);
    if (episodeNumber !== null) {
      const matchingIndex = episodes.findIndex((episode, index) =>
        String(episode.ordinal || index + 1) === String(episodeNumber)
      );
      if (matchingIndex >= 0) return matchingIndex;
    }
    if (Number.isInteger(historyEntry.episodeIndex) &&
        episodes[historyEntry.episodeIndex]) {
      return historyEntry.episodeIndex;
    }
    return 0;
  }

  function getEpisodeSource(episode, quality) {
    if (!episode) return "";
    const direct = episode[`hls_${quality}`] || episode[`hls${quality}`];
    if (typeof direct === "string") return direct;
    const hls = episode.hls || episode.stream || episode.sources;
    if (typeof hls === "string") return hls;
    if (hls && typeof hls === "object") {
      return hls[quality] || hls[`hls_${quality}`] || hls[`${quality}p`] || "";
    }
    if (Array.isArray(hls)) {
      const match = hls.find((source) =>
        String(source.quality || source.label || "").replace("p", "") === quality
      );
      return match?.url || match?.src || match?.file || hls[0]?.url || hls[0]?.src || "";
    }
    return "";
  }

  function loadEpisodeStream(historyEntry = null, resumePosition = null) {
    const episode = state.currentEpisode;
    const video = $("#playerVideo");
    if (!episode) return;
    stopPlayerPlayback();

    const source = getEpisodeSource(episode, state.currentQuality) ||
      getEpisodeSource(episode, "720") ||
      getEpisodeSource(episode, "480") ||
      getEpisodeSource(episode, "1080");
    if (!source) {
      $("#videoPlaceholder").classList.remove("hidden");
      $("#videoPlaceholder").querySelector("p").textContent = "Потік серії недоступний.";
      $("#playerSourceNote").textContent = "AniLiberty · Потік недоступний";
      return;
    }

    let restoredFromHistory = false;
    const restoreHistoryPosition = () => {
      if ((!historyEntry && resumePosition === null) ||
          restoredFromHistory ||
          video.readyState < 1) return;
      const position = Math.max(
        0,
        Number(historyEntry ? historyEntry.currentTime : resumePosition) || 0
      );
      const duration = Number(video.duration);
      if (position > 0) {
        video.currentTime = Number.isFinite(duration) && duration > 0
          ? Math.min(position, duration)
          : position;
      }
                  restoredFromHistory = true;
      state.historySeekHandler = null;
    };
    if (historyEntry || resumePosition !== null) {
      state.historySeekHandler = restoreHistoryPosition;
      video.addEventListener("loadedmetadata", restoreHistoryPosition, { once: true });
    }

    $("#videoPlaceholder").classList.remove("hidden");
    $("#videoPlaceholder").querySelector("p").textContent = "Завантажуємо відео...";
    $("#playerSourceNote").textContent = `AniLiberty · ${state.currentQuality}p`;
    video.onloadeddata = () => $("#videoPlaceholder").classList.add("hidden");
    video.onerror = () => {
      $("#videoPlaceholder").classList.remove("hidden");
      $("#videoPlaceholder").querySelector("p").textContent =
        "Не вдалося відтворити потік. Спробуйте іншу якість.";
    };

    if (window.Hls && Hls.isSupported()) {
      state.hls = new Hls();
      state.hls.on(Hls.Events.MANIFEST_PARSED, () => {
        $("#videoPlaceholder").classList.add("hidden");
        renderVoiceOptions();
      });
      state.hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => renderVoiceOptions());
      state.hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          $("#videoPlaceholder").classList.remove("hidden");
          $("#videoPlaceholder").querySelector("p").textContent =
            "Не вдалося відтворити потік.";
        }
      });
      state.hls.loadSource(source);
      state.hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = source;
      video.onloadedmetadata = () => $("#videoPlaceholder").classList.add("hidden");
    } else {
      $("#videoPlaceholder").querySelector("p").textContent =
        "Для HLS потрібен сучасний браузер.";
    }
    if (video.readyState >= 1) restoreHistoryPosition();
  }

  function renderVoiceOptions() {
    const control = $("#voiceControl");
    const select = $("#voiceSelect");
    if (!state.hls?.audioTracks?.length) {
      control.hidden = true;
      select.innerHTML = "";
      return;
    }
    select.innerHTML = state.hls.audioTracks.map((track, index) =>
      `<option value="${index}">${escapeHtml(track.name || track.lang || `Озвучка ${index + 1}`)}</option>`
    ).join("");
    control.hidden = false;
  }

  function stopPlayerPlayback() {
    const video = $("#playerVideo");
    if (!video.paused) state.historyPauseEventsToIgnore += 1;
    if (state.historySeekHandler) {
      video.removeEventListener("loadedmetadata", state.historySeekHandler);
      state.historySeekHandler = null;
    }
    if (state.hls) {
      state.hls.destroy();
      state.hls = null;
    }
    video.pause();
    video.onloadeddata = null;
    video.onloadedmetadata = null;
    video.onerror = null;
    video.removeAttribute("src");
    video.load();
  }

  // Authentication
  function getUsers() {
    return readStorage(DB.storage.users, []);
  }

  function getAdminPassword() {
    return localStorage.getItem("anistream_admin_password") || ADMIN_PASSWORD;
  }

  function getCurrentUser() {
    return readStorage(DB.storage.currentUser, null);
  }

  function getGuestIdForChat() {
    return getGuestId();
  }

  function updateHeader() {
    const button = $("#authButton");
    state.currentUser = getCurrentUser();
    const adminButton = $("#openAdminButton");
    const logoutButton = $("#logoutButton");
    const regularLoginButton = $("#regularLoginButton");
    const authTextSpan = $("#authButtonText");

    if (!state.currentUser) {
      button.classList.remove("admin");
      if (authTextSpan) authTextSpan.textContent = t("login");
      if (regularLoginButton) regularLoginButton.hidden = false;
      if (adminButton) adminButton.hidden = true;
      if (logoutButton) logoutButton.hidden = true;
      renderHistory();
      return;
    }

    const isAdmin = state.currentUser.role === "admin";
    button.classList.toggle("admin", isAdmin);
    if (authTextSpan) authTextSpan.textContent = state.currentUser.nickname;
    if (regularLoginButton) regularLoginButton.hidden = true;
    if (adminButton) adminButton.hidden = !isAdmin;
    if (logoutButton) logoutButton.hidden = false;
    renderHistory();
  }

  function openAuthModal() {
    $("#authModal").hidden = false;
    $("#authError").textContent = "";
  }

  function closeAuthModal() {
    $("#authModal").hidden = true;
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    $$("[data-auth-mode]").forEach((tab) => tab.classList.toggle("active", tab.dataset.authMode === mode));
    $("#authSubmit").textContent = mode === "login" ? "Увійти" : "Створити акаунт";
    $("#authTitle").textContent = mode === "login" ? "Вхід до AniStream" : "Створення акаунту";
  }

  async function handleAuth(event) {
    event.preventDefault();
    const nickname = $("#authNickname").value.trim();
    const password = $("#authPassword").value;
    const error = $("#authError");
    const lowerNickname = nickname.toLowerCase();

    if (nickname.length < 2) {
      error.textContent = getLang() === "ru" ? "Никнейм должен содержать минимум 2 символа." : (getLang() === "en" ? "Nickname must be at least 2 characters." : "Нікнейм має містити щонайменше 2 символи.");
      return;
    }

    if (state.authMode === "register") {
      if (lowerNickname === "admin" || lowerNickname === "адмін") {
        error.textContent = getLang() === "ru" ? "Этот никнейм недоступен." : (getLang() === "en" ? "This nickname is unavailable." : "Цей нікнейм недоступний.");
        return;
      }
      if (password.length < 6) {
        error.textContent = getLang() === "ru" ? "Пароль должен содержать минимум 6 символов." : (getLang() === "en" ? "Password must be at least 6 characters." : "Пароль має містити щонайменше 6 символів.");
        return;
      }
      const users = getUsers();
      if (users.some((user) => user.nickname.toLowerCase() === lowerNickname)) {
        error.textContent = getLang() === "ru" ? "Это имя уже занято." : (getLang() === "en" ? "This name is already taken." : "Це ім'я вже зайняте.");
        return;
      }
      const user = { nickname, password, avatar: nickname[0].toUpperCase(), role: "user" };
      users.push(user);
      writeStorage(DB.storage.users, users);
      writeStorage(DB.storage.currentUser, user);
      closeAuthModal();
            await loadHistoryFromFirebase();
            updateHeader();
            renderChat();
      showToast(getLang() === "ru" ? "Аккаунт создан." : (getLang() === "en" ? "Account created." : "Акаунт створено."));
      return;
    }

    if (lowerNickname === ADMIN_LOGIN && password === getAdminPassword()) {
      const adminPassword = getAdminPassword();
      const admin = { nickname: "admin", password: adminPassword, avatar: "A", role: "admin" };
      writeStorage(DB.storage.currentUser, admin);
      closeAuthModal();
            await loadHistoryFromFirebase();
            updateHeader();
            renderChat();
      showToast(getLang() === "ru" ? "Вход выполнен" : (getLang() === "en" ? "Login successful" : "Вхід виконано"));
      return;
    }

    const user = getUsers().find((item) =>
      item.nickname.toLowerCase() === lowerNickname && item.password === password
    );
    if (!user) {
      error.textContent = getLang() === "ru" ? "Неправильный никнейм или пароль." : (getLang() === "en" ? "Invalid nickname or password." : "Неправильний нікнейм або пароль.");
      return;
    }
    writeStorage(DB.storage.currentUser, user);
    closeAuthModal();
          await loadHistoryFromFirebase();
          updateHeader();
          renderChat();
    showToast(getLang() === "ru" ? "Вход выполнен" : (getLang() === "en" ? "Login successful" : "Вхід виконано"));
  }

  function logout() {
    localStorage.removeItem(DB.storage.currentUser);
    updateHeader();
    renderChat();
    showToast("Ви вийшли з акаунта");
  }



  function handleDeleteAccount() {
    const currentUser = getCurrentUser();
    if (!currentUser || currentUser.role === "admin") return;

    if (!window.confirm("Ви впевнені, що хочете назавжди видалити свій акаунт, історію та списки?")) {
      return;
    }

    const users = getUsers().filter((u) => u?.nickname !== currentUser.nickname);
    writeStorage(DB.storage.users, users);

    const history = readStorage(DB.storage.history, {});
    delete history[currentUser.nickname];
    writeStorage(DB.storage.history, history);

    const collections = readStorage(DB.storage.collections, {});
    delete collections[currentUser.nickname];
    writeStorage(DB.storage.collections, collections);

    localStorage.removeItem(DB.storage.currentUser);
    updateHeader();
    renderChat();
    renderHistory();

    closeSettingsModal();
    navigateToPage("home");
    showToast("Акаунт видалено назавжди");
  }

  // Chat
  function renderChat() {
    const messages = readStorage(DB.storage.chat, []);
    const container = $("#chatMessages");
    if (!messages.length) {
      container.innerHTML = '<p class="chat-empty">Повідомлень ще немає. Напишіть перше!</p>';
      return;
    }
    container.innerHTML = messages.map((message) => {
      const ownsMessage = (state.currentUser && state.currentUser.nickname === message.nickname) ||
        message.ownerId === getGuestIdForChat();
      const canDelete = Boolean(state.currentUser?.role === "admin" || ownsMessage);
      const canReport = state.currentUser && state.currentUser.nickname !== message.nickname;
      return `
        <article class="chat-message ${message.role === "admin" ? "admin" : ""}">
          <div class="chat-avatar">${escapeHtml(message.avatar || message.nickname?.[0] || "?")}</div>
          <div>
            <div class="message-top">
              <span class="message-author">${escapeHtml(message.nickname)}</span>
              <time class="message-time">${new Date(message.time).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })}</time>
            </div>
            <p class="message-text">${escapeHtml(message.text)}</p>
          </div>
          <div class="message-actions">
            ${canDelete ? `<button class="delete-message" type="button" data-delete-message="${escapeHtml(message.id)}">×</button>` : ""}
            ${canReport ? `<button class="report-message" type="button" data-report-message="${escapeHtml(message.id)}">⚑</button>` : ""}
          </div>
        </article>`;
    }).join("");
    container.scrollTop = container.scrollHeight;
  }

  function sendChatMessage(event) {
    event.preventDefault();
    const input = $("#chatInput");
    const text = input.value.trim();
    if (!text) return;
    const sender = state.currentUser || { nickname: "Гість", avatar: "Г", role: "guest" };
    const messages = readStorage(DB.storage.chat, []);
    messages.push({
      id: "msg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      ownerId: state.currentUser ? null : getGuestIdForChat(),
      nickname: sender.nickname,
      avatar: sender.avatar,
      role: sender.role,
      text,
      time: Date.now()
    });
    writeStorage(DB.storage.chat, messages);
    input.value = "";
    renderChat();
  }

  function deleteChatMessage(id) {
    const messages = readStorage(DB.storage.chat, []);
    const target = messages.find((message) => message.id === id);
    if (!target) return;
    const ownsMessage = (state.currentUser && state.currentUser.nickname === target.nickname) ||
      target.ownerId === getGuestIdForChat();
    if (state.currentUser?.role !== "admin" && !ownsMessage) return;
    writeStorage(DB.storage.chat, messages.filter((message) => message.id !== id));
    renderChat();
    renderAdminChat();
  }

  function reportChatMessage(id) {
    if (!state.currentUser) {
      openAuthModal();
      showToast("Спочатку увійдіть, щоб подати скаргу");
      return;
    }
    const messages = readStorage(DB.storage.chat, []);
    const target = messages.find((message) => message.id === id);
    if (!target) return;
    const reason = window.prompt("Чому ви скаржитесь на це повідомлення?", "Неприйнятний вміст");
    if (reason === null) return;
    const reports = readStorage(DB.storage.reports, []);
    reports.unshift({
      id: "report-" + Date.now(),
      messageId: target.id,
      author: target.nickname,
      text: target.text,
      reporter: state.currentUser.nickname,
      reason: reason.trim() || "Не вказано",
      time: Date.now()
    });
    writeStorage(DB.storage.reports, reports);
    updateAdminReportCount();
    showToast("Скаргу відправлено розробнику");
  }

  function seedChat() {
    const chat = readStorage(DB.storage.chat, null);
    if (!Array.isArray(chat)) writeStorage(DB.storage.chat, []);
  }

  // Collections and comments
  function renderWatchCollections() {
    const animeId = itemId(state.currentAnime);
    const owner = state.currentUser?.nickname || "__guest";
    const collections = readStorage(DB.storage.collections, {});
    const userCollections = collections[owner] || {};
    $$("#watchCollections [data-collection]").forEach((button) => {
      const selected = (userCollections[button.dataset.collection] || []).includes(animeId);
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  }

  function toggleWatchCollection(collectionName) {
    const animeId = itemId(state.currentAnime);
    if (!animeId) return;
    const owner = state.currentUser?.nickname || "__guest";
    const collections = readStorage(DB.storage.collections, {});
    collections[owner] = collections[owner] || {};
    collections[owner][collectionName] = collections[owner][collectionName] || [];
    const list = collections[owner][collectionName];
    const index = list.indexOf(animeId);
    if (index >= 0) list.splice(index, 1);
    else list.push(animeId);
    writeStorage(DB.storage.collections, collections);
    renderWatchCollections();
  }

  function animeCommentKey() {
    return itemId(state.currentAnime);
  }

  function renderAnimeComments() {
    const allComments = readStorage(DB.storage.animeComments, {});
    const comments = allComments[animeCommentKey()] || [];
    $("#commentList").innerHTML = comments.map((comment) => `
      <article class="anime-comment">
        <header><strong>${escapeHtml(comment.author)}</strong><time>${new Date(comment.time).toLocaleString("uk-UA")}</time></header>
        <p>${escapeHtml(comment.text)}</p>
      </article>`).join("") || '<p class="empty-comments">Поки немає відгуків. Поділіться враженнями першими.</p>';
  }

  function postAnimeComment(event) {
    event.preventDefault();
    const text = $("#commentInput").value.trim();
    if (!text || !state.currentAnime) return;
    const allComments = readStorage(DB.storage.animeComments, {});
    const key = animeCommentKey();
    allComments[key] = allComments[key] || [];
    allComments[key].unshift({
      author: state.currentUser?.nickname || "Гість",
      text,
      time: Date.now()
    });
    writeStorage(DB.storage.animeComments, allComments);
    $("#commentInput").value = "";
    renderAnimeComments();
  }

  // Navigation and history
  function setActiveNavigation(page) {
    $$("[data-page]").forEach((link) => {
      link.style.display = "";
      const active = link.dataset.page === page;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function resetCatalogFilters() {
    clearTimeout(state.searchTimer);
    state.searchRequestId += 1;
    state.searchMode = false;
    state.searchQuery = "";
    state.searchItems = [];
    $("#searchInput").value = "";
    $("#genreFilter").value = "";
    $("#yearFilter").value = "";
    $("#typeFilter").value = "";
    $("#filtersForm").classList.remove("open");
  }

  function navigateToPage(page) {
    if (page === "history") {
      openHistoryPage();
      return;
    }
    if (page === "community") {
      openCommunityPage();
      return;
    }
    if (page === "chat") {
      if (!$("#watchPage").hidden) closeWatchPage();
      $("#historyPage")?.setAttribute("hidden", "true");
      $("#adminPage")?.setAttribute("hidden", "true");
      $("#settingsPage")?.setAttribute("hidden", "true");
      $("#communityPage")?.setAttribute("hidden", "true");
      $("#homeCatalogView")?.setAttribute("hidden", "true");
      $("#chatPage")?.removeAttribute("hidden");
      state.activePage = "chat";
      setActiveNavigation(page);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (!$("#watchPage").hidden) closeWatchPage();
    $("#historyPage")?.setAttribute("hidden", "true");
    $("#chatPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.setAttribute("hidden", "true");
    $("#settingsPage")?.setAttribute("hidden", "true");
    $("#homeCatalogView")?.removeAttribute("hidden");
    resetCatalogFilters();
    state.ongoingOnly = page === "ongoing";
    state.activePage = page;
    setActiveNavigation(page);
    applyClientFilters();
    syncHistoryArrows();
    setTimeout(syncHistoryArrows, 350);
  }

  function getUserHistory() {
    const user = getCurrentUser();
    if (!user) return [];
    const history = readStorage(DB.storage.history, {});
    return Array.isArray(history[user.nickname]) ? history[user.nickname] : [];
  }

  function historyEpisodeNumber(item) {
    if (item.episodeOrdinal !== undefined && item.episodeOrdinal !== null) {
      return item.episodeOrdinal;
    }
    const match = String(item.episodeLabel || "").match(/(?:серія|episode)\s*(\d+)/iu);
    return match?.[1] || null;
  }

  async function saveHistory(release, episode = null, episodeIndex = -1, progress = null) {
    if (!progress && $("#playerVideo")?.paused) return;
    const user = getCurrentUser();
    if (!user) return;
    const history = readStorage(DB.storage.history, {});
    const userHistory = Array.isArray(history[user.nickname]) ? history[user.nickname] : [];
    const episodeNumber = episode?.ordinal ?? (episodeIndex >= 0 ? episodeIndex + 1 : null);
    const video = $("#playerVideo");
    const currentTime = Number.isFinite(progress?.currentTime)
      ? Math.max(0, progress.currentTime)
      : Number.isFinite(video?.currentTime) ? Math.max(0, video.currentTime) : 0;
    const duration = Number.isFinite(progress?.duration)
      ? Math.max(0, progress.duration)
      : Number.isFinite(video?.duration) ? Math.max(0, video.duration) : 0;
    const record = {
      id: itemId(release),
      title: titleOf(release),
      poster: posterUrl(release),
      episodeLabel: episodeNumber === null ? "Перегляд" : `Серія ${episodeNumber}`,
      episodeOrdinal: episodeNumber,
      seasonNumber: episode?.seasonNumber || null,
      episodeTitle: episode?.name || "",
      voiceName: episode?.voiceName || "",
      episodeIndex: episodeIndex >= 0 ? episodeIndex : null,
      currentTime,
      duration,
      time: Date.now()
    };
    const targetId = String(record.id);
    const episodeKey = episodeNumber === null ? "unknown" : String(episodeNumber);

    history[user.nickname] = [
      record,
      ...userHistory.filter((item) => {
        if (String(item.id) !== targetId) return true;
        const previousEpisode = historyEpisodeNumber(item);
        if (previousEpisode === null) return episodeNumber !== null;
        return String(previousEpisode) !== episodeKey;
      })
    ];
        writeStorage(DB.storage.history, history);
    await cloudSet(DB.storage.history, history);
    renderHistory();
  }

  async function saveCurrentPlaybackProgress(force = false) {
    if (!state.currentAnime || !state.currentEpisode) return;
    const now = Date.now();
    if (!force && now - state.lastHistorySaveAt < 5000) return;
    state.lastHistorySaveAt = now;
    const video = $("#playerVideo");
    saveHistory(state.currentAnime, state.currentEpisode, state.currentEpisodeIndex, {
      currentTime: video.currentTime,
      duration: video.duration
    });
  }

  function saveCvhPlaybackProgress(currentTime, duration) {
    const now = Date.now();
    if (now - state.lastHistorySaveAt < 5000) return;
    state.lastHistorySaveAt = now;
    const episode = state.cvhEpisode || state.currentEpisode;
    let episodeIndex = state.currentEpisodeIndex;
    if (state.cvhEpisode && Array.isArray(state.currentAnime?.episodes)) {
      episodeIndex = state.currentAnime.episodes.findIndex((item, index) =>
        String(item.ordinal || index + 1) === String(state.cvhEpisode.ordinal)
      );
    }
    saveHistory(state.currentAnime, episode, episodeIndex, { currentTime, duration });
  }

  function formatHistoryTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const remainder = total % 60;
    return [hours, minutes, remainder].map((part) => String(part).padStart(2, "0")).join(":");
  }

  function renderHistoryCard(item) {
    const episodeNumber = historyEpisodeNumber(item);
    const currentTime = Number(item.currentTime) || 0;
    const duration = Number(item.duration) || 0;
    const progress = duration > 0 ? Math.min(100, currentTime / duration * 100) : 0;
    const timeLabel = `${formatHistoryTime(currentTime)} / ${formatHistoryTime(duration)}`;
    const episodeLabel = episodeNumber === null ? "Перегляд" : `Серія ${episodeNumber}`;
    return `
      <button class="history-card" type="button"
        data-history-id="${escapeHtml(item.id)}"
        data-history-episode="${escapeHtml(episodeNumber === null ? "unknown" : episodeNumber)}"
        aria-label="Відкрити ${escapeHtml(item.title)}, ${escapeHtml(episodeLabel)}, ${escapeHtml(timeLabel)}">
        <span class="history-poster">
          <img src="${escapeHtml(item.poster || posterUrl(item.anime))}" alt="" loading="lazy">
          <span class="history-card-overlay">
            <span>${escapeHtml(episodeLabel)}</span>
            <span class="history-time">${escapeHtml(timeLabel)}</span>
          </span>
          <span class="history-progress"><span style="width:${progress}%"></span></span>
        </span>
        <span class="history-title">${escapeHtml(item.title || "Аніме")}</span>
      </button>`;
  }

  function syncHistoryArrows() {
    const strip = $("#historyList");
    const prevButton = $("#historyPrevious");
    const nextButton = $("#historyNext");
    const user = getCurrentUser();
    if (!user || !strip || !prevButton || !nextButton) {
      if (prevButton) {
        prevButton.hidden = true;
        prevButton.style.display = "none";
      }
      if (nextButton) {
        nextButton.hidden = true;
        nextButton.style.display = "none";
      }
      return;
    }
    const hasItems = strip.querySelectorAll(".history-card").length > 0;
    const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);

    if (!hasItems || maxScroll <= 5) {
      prevButton.hidden = true;
      prevButton.style.display = "none";
      nextButton.hidden = true;
      nextButton.style.display = "none";
      return;
    }

    const scrollLeft = strip.scrollLeft;

    if (scrollLeft > 5) {
      prevButton.hidden = false;
      prevButton.style.display = "";
    } else {
      prevButton.hidden = true;
      prevButton.style.display = "none";
    }

    if (scrollLeft < maxScroll - 5) {
      nextButton.hidden = false;
      nextButton.style.display = "";
    } else {
      nextButton.hidden = true;
      nextButton.style.display = "none";
    }
  }

  function renderHistory() {
    const strip = $("#historyList");
    const fullList = $("#fullHistoryList");
    const clearButton = $("#clearHistoryButton");
    const user = getCurrentUser();
    if (!user) {
      const message = '<p class="history-empty">Увійдіть, щоб зберігати історію перегляду.</p>';
      strip.innerHTML = message;
      fullList.innerHTML = message;
      clearButton.hidden = true;
      syncHistoryArrows();
      return;
    }

    const items = getUserHistory().slice().sort((left, right) =>
      Number(right.time || 0) - Number(left.time || 0)
    );
    clearButton.hidden = items.length === 0;
    strip.innerHTML = items.length
      ? items.slice(0, 20).map(renderHistoryCard).join("")
      : '<p class="history-empty">Тут з’являться переглянуті серії.</p>';

    syncHistoryArrows();
    setTimeout(syncHistoryArrows, 350);

    if (!items.length) {
      fullList.innerHTML = '<p class="history-empty">Історія перегляду поки порожня.</p>';
      return;
    }

    const groups = new Map();
    items.forEach((item) => {
      const date = new Date(Number(item.time) || 0);
      const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      if (!groups.has(key)) groups.set(key, { date, items: [] });
      groups.get(key).items.push(item);
    });
    const monthNames = ["Січ", "Лют", "Бер", "Кві", "Тра", "Чер", "Лип", "Сер", "Вер", "Жов", "Лис", "Гру"];
    fullList.innerHTML = [...groups.values()].map(({ date, items: dayItems }) => `
      <section class="history-day">
        <h2>${date.getDate()} ${monthNames[date.getMonth()]}</h2>
        <div class="history-day-grid">${dayItems.map(renderHistoryCard).join("")}</div>
      </section>`).join("");
  }

  function openHistoryPage() {
    $("#homeCatalogView")?.setAttribute("hidden", "true");
    $("#watchPage")?.setAttribute("hidden", "true");
    $("#chatPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.setAttribute("hidden", "true");
    $("#settingsPage")?.setAttribute("hidden", "true");
    $("#communityPage")?.setAttribute("hidden", "true");
    $("#historyPage")?.removeAttribute("hidden");
    state.activePage = "history";
    setActiveNavigation("history");
    renderHistory();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeHistoryPage() {
    $("#historyPage")?.setAttribute("hidden", "true");
    $("#homeCatalogView")?.removeAttribute("hidden");
    state.activePage = "home";
    setActiveNavigation("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
    syncHistoryArrows?.();
    setTimeout(() => syncHistoryArrows?.(), 350);
  }

  function openCommunityPage() {
    if (!$("#watchPage")?.hidden) closeWatchPage();
    $("#homeCatalogView")?.setAttribute("hidden", "true");
    $("#historyPage")?.setAttribute("hidden", "true");
    $("#watchPage")?.setAttribute("hidden", "true");
    $("#chatPage")?.setAttribute("hidden", "true");
    $("#settingsPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.setAttribute("hidden", "true");
    $("#communityPage")?.removeAttribute("hidden");
    state.activePage = "community";
    setActiveNavigation("community");
    renderCommunityNews();

    const currentUser = getCurrentUser();
    const newsFormWrap = $("#adminNewsFormWrap");
    if (newsFormWrap) {
      if (currentUser?.role === "admin") {
        newsFormWrap.removeAttribute("hidden");
        newsFormWrap.style.display = "block";
      } else {
        newsFormWrap.setAttribute("hidden", "true");
        newsFormWrap.style.display = "none";
      }
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeCommunityPage() {
    $("#communityPage")?.setAttribute("hidden", "true");
    $("#homeCatalogView")?.removeAttribute("hidden");
    state.activePage = "home";
    setActiveNavigation("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function getCommunityNews() {
    const stored = readStorage(DB.storage.news, null);
    if (Array.isArray(stored) && stored.length > 0) return stored;
    const defaults = [
      {
        id: "news_1",
        title: "Ласкаво просимо до AniStream!",
        text: "Ми раді вітати вас на нашій оновленій платформі AniStream! Насолоджуйтесь переглядом улюблених аніме та спілкуйтеся в чаті.",
        date: "19.12.2026"
      },
      {
        id: "news_2",
        title: "Оновлення каталогу та плеєра",
        text: "Додано підтримку нових потоків, покращено плеєр, історію переглядів та можливості для адміністраторів та спільноти.",
        date: "19.12.2026"
      }
    ];
    writeStorage(DB.storage.news, defaults);
    return defaults;
  }

  function renderCommunityNews() {
    const listSelectors = ["#communityNewsList", "#historyCommunityNewsList"];
    listSelectors.forEach(selector => {
      const newsList = $(selector);
      if (!newsList) return;
      const news = getCommunityNews();
      const currentUser = getCurrentUser();
      const isAdmin = currentUser?.role === "admin";

      if (!news.length) {
        newsList.innerHTML = '<p class="catalog-status" style="display:block !important;">Поки немає новин.</p>';
        return;
      }

      newsList.innerHTML = news.map((item) => `
        <div class="settings-card" style="padding: 20px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow);">
          <div style="display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 8px;">
            <h3 style="margin: 0; font-size: 16px;">${escapeHtml(item.title)}</h3>
            <span style="color: var(--muted); font-size: 11px; white-space: nowrap;">${escapeHtml(item.date)}</span>
          </div>
          <p style="margin: 0 0 ${isAdmin ? '14px' : '0'}; color: var(--muted); font-size: 13px; line-height: 1.6; white-space: pre-line;">${escapeHtml(item.text)}</p>
          ${isAdmin ? `<button type="button" class="danger-button" data-delete-news="${escapeHtml(item.id)}" style="background: #dc2626; color: #fff; border: 0; padding: 6px 12px; border-radius: 6px; font-weight: 750; font-size: 11px; cursor: pointer;">Видалити новину</button>` : ''}
        </div>
      `).join("");
    });
  }

  function postNews(event) {
    event.preventDefault();
    const currentUser = getCurrentUser();
    if (!currentUser || currentUser.role !== "admin") return;

    const titleInput = $("#newsTitleInput");
    const textInput = $("#newsTextInput");
    const title = titleInput?.value.trim() || "";
    const text = textInput?.value.trim() || "";

    if (!title || !text) return;

    const news = getCommunityNews();
    const now = new Date();
    const dateStr = String(now.getDate()).padStart(2, '0') + '.' + String(now.getMonth() + 1).padStart(2, '0') + '.' + now.getFullYear();

    const newEntry = {
      id: "news_" + Date.now(),
      title,
      text,
      date: dateStr
    };

    news.unshift(newEntry);
    writeStorage(DB.storage.news, news);

    if (titleInput) titleInput.value = "";
    if (textInput) textInput.value = "";

    renderCommunityNews();
    showToast("Новину успішно опубліковано");
  }

  function deleteNews(newsId) {
    const currentUser = getCurrentUser();
    if (!currentUser || currentUser.role !== "admin") return;

    if (!window.confirm("Видалити цю новину?")) return;

    let news = getCommunityNews();
    news = news.filter((item) => item.id !== newsId);
    writeStorage(DB.storage.news, news);
    renderCommunityNews();
    showToast("Новину видалено");
  }

  function clearHistory() {
    const user = getCurrentUser();
    if (!user) return;
    if (!window.confirm("Очистити всю історію перегляду?")) return;
    const history = readStorage(DB.storage.history, {});
    history[user.nickname] = [];
    writeStorage(DB.storage.history, history);
    renderHistory();
  }

  function openHistoryCard(card) {
    const episode = card.dataset.historyEpisode || "unknown";
    const item = getUserHistory().find((entry) =>
      String(entry.id) === card.dataset.historyId &&
      String(historyEpisodeNumber(entry) ?? "unknown") === episode
    );
    if (!item) return;
    const fallbackRelease = item.anime || {
      id: item.id,
      title: item.title,
      name: { main: item.title },
      poster: { preview: item.poster }
    };
    openPlayer(item.id, fallbackRelease, item);
  }

  // Presence & Online / Registered Stats Tracker
  const tabId = "tab-" + Math.random().toString(36).slice(2);
  
  function updatePresence() {
    try {
      const presence = readStorage("anistream_presence", {});
      const now = Date.now();
      const activePresence = {};
      Object.entries(presence).forEach(([id, timestamp]) => {
        if (now - Number(timestamp) < 30000) {
          activePresence[id] = timestamp;
        }
      });
      activePresence[tabId] = now;
      writeStorage("anistream_presence", activePresence);
    } catch (_) {}
  }

  window.addEventListener("beforeunload", () => {
    try {
      const presence = readStorage("anistream_presence", {});
      delete presence[tabId];
      writeStorage("anistream_presence", presence);
    } catch (_) {}
  });

  updatePresence();
  setInterval(updatePresence, 10000);

  function updateAdminStatsCounters() {
    try {
      const users = getUsers() || [];
      const regCountEl = $("#adminRegisteredCount");
      const nickEl = $("#adminRegisteredNicknames");
      if (regCountEl) regCountEl.textContent = users.length;
      if (nickEl) {
        nickEl.textContent = users.length > 0 
          ? users.map(u => u?.nickname).filter(Boolean).join(", ") 
          : "Немає зареєстрованих акаунтів";
      }

      const presence = readStorage("anistream_presence", {});
      const now = Date.now();
      let onlineCount = 1;
      const activeEntries = Object.values(presence).filter(ts => now - Number(ts) < 25000);
      if (activeEntries.length > 0) {
        onlineCount = Math.max(1, activeEntries.length);
      }
      const onlineNumEl = $("#adminOnlineNumber");
      if (onlineNumEl) onlineNumEl.textContent = onlineCount;
    } catch (err) {
      console.error("updateAdminStatsCounters error:", err);
    }
  }

  setInterval(() => {
    const adminPage = $("#adminPage");
    if (adminPage && !adminPage.hidden) {
      updateAdminStatsCounters();
    }
  }, 5000);

  // Admin panel
  function openAdminModal() {
    renderAdminChat();
    renderAdminReports();
    renderAdminUsers();
    updateAdminCatalogStats();
    updateAdminStatsCounters();
    $("#homeCatalogView")?.setAttribute("hidden", "true");
    $("#watchPage")?.setAttribute("hidden", "true");
    $("#historyPage")?.setAttribute("hidden", "true");
    $("#chatPage")?.setAttribute("hidden", "true");
    $("#communityPage")?.setAttribute("hidden", "true");
    $("#settingsPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.removeAttribute("hidden");
    setActiveNavigation("admin");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeAdminModal() {
    $("#adminPage")?.setAttribute("hidden", "true");
    $("#homeCatalogView")?.removeAttribute("hidden");
    state.activePage = "home";
    setActiveNavigation("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderAdminChat() {
    const messages = readStorage(DB.storage.chat, []);
    $("#adminChatList").innerHTML = messages.map((message) => `
      <div class="admin-list-row">
        <div><strong>${escapeHtml(message.nickname)}</strong> — ${escapeHtml(message.text)}</div>
        <div class="admin-row-actions">
          <button type="button" data-delete-message="${escapeHtml(message.id)}">Видалити</button>
        </div>
      </div>`).join("");
  }

  function renderAdminReports() {
    const reports = readStorage(DB.storage.reports, []);
    $("#adminReportsList").innerHTML = reports.map((report) => `
      <div class="admin-list-row">
        <div>
          <strong>Скарга на ${escapeHtml(report.author)}</strong>
          <small>Від ${escapeHtml(report.reporter)} · ${escapeHtml(report.reason)}</small>
          <p class="report-text">„${escapeHtml(report.text)}“</p>
        </div>
        <div class="admin-row-actions">
          <button type="button" data-delete-report-message="${escapeHtml(report.messageId)}">Видалити повідомлення</button>
          <button type="button" data-dismiss-report="${escapeHtml(report.id)}">Закрити скаргу</button>
        </div>
      </div>`).join("") || '<p class="catalog-status">Нових скарг немає.</p>';
    updateAdminReportCount();
  }

  function renderAdminUsers() {
    const users = getUsers() || [];
    const countEl = $("#adminUserCount");
    if (countEl) countEl.textContent = users.length ? `(${users.length})` : "";
    const listEl = $("#adminUsersList");
    if (!listEl) return;

    if (!users.length) {
      listEl.innerHTML = '<p class="catalog-status" style="display:block !important;">Немає зареєстрованих користувачів.</p>';
      return;
    }

    listEl.innerHTML = users.map((u) => {
      const nick = u?.nickname || "Користувач";
      const isAdmin = u?.role === "admin";
      const initial = nick.charAt(0).toUpperCase();
      return `
        <div class="admin-list-row" style="grid-template-columns: 44px 1fr auto;">
          <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
            <div class="chat-avatar" style="width: 34px; height: 34px; font-size: 13px; background: ${isAdmin ? 'var(--brand)' : '#59616c'}; flex: 0 0 34px;">${escapeHtml(initial)}</div>
            <div style="min-width: 0;">
              <strong style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(nick)}</strong>
              <small>${isAdmin ? 'Адміністратор' : 'Користувач'}</small>
            </div>
          </div>
          <div class="admin-row-actions">
            ${isAdmin ? '' : `<button type="button" class="danger-button" data-delete-user="${escapeHtml(nick)}" style="background: #dc2626; color: #fff; border: 0; padding: 6px 12px; border-radius: 6px; font-weight: 750; font-size: 11px; cursor: pointer;">Видалити</button>`}
          </div>
        </div>
      `;
    }).join("");
  }

  function handleDeleteUser(nickname) {
    if (!nickname) return;
    if (!window.confirm("Видалити користувача «" + nickname + "» назавжди?")) {
      return;
    }

    const users = getUsers().filter((u) => u?.nickname !== nickname);
    writeStorage(DB.storage.users, users);

    const history = readStorage(DB.storage.history, {});
    delete history[nickname];
    writeStorage(DB.storage.history, history);

    const collections = readStorage(DB.storage.collections, {});
    delete collections[nickname];
    writeStorage(DB.storage.collections, collections);

    const currentUser = getCurrentUser();
    if (currentUser && currentUser.nickname === nickname) {
      localStorage.removeItem(DB.storage.currentUser);
      updateHeader();
      renderChat();
      renderHistory();
    }

    updateAdminStatsCounters();
    renderAdminUsers();
    showToast("Користувача видалено");
  }

  function updateAdminReportCount() {
    const count = readStorage(DB.storage.reports, []).length;
    $("#adminReportCount").textContent = count ? ` (${count})` : "";
  }

  function clearChat() {
    const messages = readStorage(DB.storage.chat, []);
    if (!messages.length) {
      showToast("Чат уже порожній");
      return;
    }
    if (!window.confirm("Видалити всі повідомлення загального чату?")) return;
    writeStorage(DB.storage.chat, []);
    renderChat();
    renderAdminChat();
    showToast("Повідомлення чату видалено");
  }

  async function refreshCatalogDatabase() {
    const button = $("#refreshCatalogButton");
    button.disabled = true;
    button.textContent = "Оновлюємо базу...";
    try {
      await loadInitialSixty(true);
      await loadFullCatalogInBackground();
      await loadJikanCatalogInBackground();
    } finally {
      button.disabled = false;
      button.textContent = "Оновити базу релізів";
    }
  }

  function bindEvents() {
    bindCvhPlayerEvents();
    $$("[data-page]").forEach((link) => link.addEventListener("click", (event) => {
      event.preventDefault();
      navigateToPage(link.dataset.page);
    }));
    $("#authButton").addEventListener("click", () => {
      $("#profileMenu").hidden = !$("#profileMenu").hidden;
    });
    $("#randomAnimeButton").addEventListener("click", openRandomAnime);
    const developerHeaderBtn = $("#developerHeaderButton");
    if (developerHeaderBtn) {
      developerHeaderBtn.addEventListener("click", () => {
        if (developerHeaderBtn.dataset.adminAction === "open") {
          openAdminModal();
          return;
        }
        setAuthMode("login");
        openAuthModal();
        $("#authNickname").value = "admin";
        $("#authPassword").focus();
      });
    }
    $("#regularLoginButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      setAuthMode("login");
      openAuthModal();
    });
    const developerLoginBtn = $("#developerLoginButton");
    if (developerLoginBtn) {
      developerLoginBtn.addEventListener("click", () => {
        $("#profileMenu").hidden = true;
        setAuthMode("login");
        openAuthModal();
        $("#authNickname").value = "admin";
        $("#authPassword").focus();
      });
    }
    $("#openAdminButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      openAdminModal();
    });
    $("#logoutButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      logout();
    });
    $$("[data-close-modal]").forEach((button) => button.addEventListener("click", closeAuthModal));
    $$("[data-auth-mode]").forEach((tab) =>
      tab.addEventListener("click", () => setAuthMode(tab.dataset.authMode))
    );
    $("#authForm").addEventListener("submit", handleAuth);
    $("#authModal").addEventListener("click", (event) => {
      if (event.target === $("#authModal")) closeAuthModal();
    });
    $("#chatForm").addEventListener("submit", sendChatMessage);
    $("#chatMessages").addEventListener("click", (event) => {
      const remove = event.target.closest("[data-delete-message]");
      const report = event.target.closest("[data-report-message]");
      if (remove) deleteChatMessage(remove.dataset.deleteMessage);
      if (report) reportChatMessage(report.dataset.reportMessage);
    });
    $("#searchInput").addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(liveSearch, 350);
    });
    ["#genreFilter", "#yearFilter", "#typeFilter"].forEach((selector) =>
      $(selector).addEventListener("change", applyClientFilters)
    );
    $("#filterToggle").addEventListener("click", () => {
      const open = $("#filtersForm").classList.toggle("open");
      $("#filterToggle").setAttribute("aria-expanded", String(open));
    });
    $("#animeGrid").addEventListener("click", (event) => {
      const card = event.target.closest(".anime-card");
      if (card) openPlayer(card.dataset.animeId);
    });
    $("#animeGrid").addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const card = event.target.closest(".anime-card");
      if (card) openPlayer(card.dataset.animeId);
    });
    $("#backToCatalog").addEventListener("click", closeWatchPage);
    $("#franchiseList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-franchise-id]");
      if (button?.dataset.franchiseId) openPlayer(button.dataset.franchiseId);
    });
    $("#episodeGrid").addEventListener("click", (event) => {
      const button = event.target.closest("[data-episode-index]");
      if (button) selectEpisode(Number(button.dataset.episodeIndex));
      const cvhButton = event.target.closest("[data-cvh-episode]");
      if (cvhButton) {
        $$("#episodeGrid [data-cvh-episode]").forEach((item) =>
          item.classList.toggle("active", item === cvhButton)
        );
        selectCvhEpisode(Number(cvhButton.dataset.cvhEpisode));
      }
    });
    $("#useCvhPlayer").addEventListener("click", () => {
      saveCurrentPlaybackProgress(true);
      stopPlayerPlayback();
      setActivePlayer("cvh");
      $("#playerSourceNote").textContent = "CDNVideoHub";
    });
    $("#useAniLibertyPlayer").addEventListener("click", () => {
      setActivePlayer("aniliberty");
      $("#playerSourceNote").textContent = "AniLiberty · резервний плеєр";
    });
    $("#playerVideo").addEventListener("playing", () => saveCurrentPlaybackProgress(true));
    $("#playerVideo").addEventListener("timeupdate", () => {
      if (!$("#playerVideo").paused) saveCurrentPlaybackProgress();
    });
    $("#playerVideo").addEventListener("pause", () => {
      if (state.historyPauseEventsToIgnore > 0) {
        state.historyPauseEventsToIgnore -= 1;
        return;
      }
      saveCurrentPlaybackProgress(true);
    });
    $("#playerVideo").addEventListener("ended", () => saveCurrentPlaybackProgress(true));
    window.addEventListener("pagehide", () => saveCurrentPlaybackProgress(true));
    $("#qualitySwitch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-quality]");
      if (!button) return;
      const resumePosition = $("#playerVideo").currentTime;
      saveCurrentPlaybackProgress(true);
      state.currentQuality = button.dataset.quality;
      $$("#qualitySwitch button").forEach((item) => item.classList.toggle("active", item === button));
      loadEpisodeStream(null, resumePosition);
    });
    $("#voiceSelect").addEventListener("change", (event) => {
      if (state.hls) state.hls.audioTrack = Number(event.target.value);
    });
    $("#fullscreenButton").addEventListener("click", async () => {
      const videoWrap = $("#videoWrap");
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (videoWrap.requestFullscreen) await videoWrap.requestFullscreen();
    });
    $("#watchCollections").addEventListener("click", (event) => {
      const button = event.target.closest("[data-collection]");
      if (button) toggleWatchCollection(button.dataset.collection);
    });
    $("#watchGenres").addEventListener("click", (event) => {
      const button = event.target.closest("[data-watch-genre]");
      if (!button) return;
      closeWatchPage();
      $("#genreFilter").value = button.dataset.watchGenre;
      applyClientFilters();
    });
    $("#similarAnimeGrid").addEventListener("click", (event) => {
      const button = event.target.closest("[data-similar-anime-id]");
      if (button) openPlayer(button.dataset.similarAnimeId);
    });
    $("#commentForm").addEventListener("submit", postAnimeComment);
    const backAdmin = $("#backFromAdmin");
    if (backAdmin) {
      backAdmin.addEventListener("click", closeAdminModal);
    }
    $$("[data-admin-tab]").forEach((tab) => tab.addEventListener("click", () => {
      $$("[data-admin-tab]").forEach((item) => item.classList.toggle("active", item === tab));
      $$("[data-admin-panel]").forEach((panel) =>
        panel.classList.toggle("active", panel.dataset.adminPanel === tab.dataset.adminTab)
      );
    }));
    $("#refreshCatalogButton").addEventListener("click", refreshCatalogDatabase);
    $("#adminClearChat").addEventListener("click", clearChat);
    $("#adminChatList").addEventListener("click", (event) => {
      const remove = event.target.closest("[data-delete-message]");
      if (remove) deleteChatMessage(remove.dataset.deleteMessage);
    });
    $("#adminReportsList").addEventListener("click", (event) => {
      const removeMessage = event.target.closest("[data-delete-report-message]");
      const dismiss = event.target.closest("[data-dismiss-report]");
      if (removeMessage) {
        deleteChatMessage(removeMessage.dataset.deleteReportMessage);
        const reports = readStorage(DB.storage.reports, [])
          .filter((report) => report.messageId !== removeMessage.dataset.deleteReportMessage);
        writeStorage(DB.storage.reports, reports);
        renderAdminReports();
      }
      if (dismiss) {
        const reports = readStorage(DB.storage.reports, [])
          .filter((report) => report.id !== dismiss.dataset.dismissReport);
        writeStorage(DB.storage.reports, reports);
        renderAdminReports();
        showToast("Скаргу закрито");
      }
    });
    const adminUsersList = $("#adminUsersList");
    if (adminUsersList) {
      adminUsersList.addEventListener("click", (event) => {
        const delBtn = event.target.closest("[data-delete-user]");
        if (delBtn) {
          handleDeleteUser(delBtn.dataset.deleteUser);
        }
      });
    }
    $$("[data-community-tab]").forEach((tab) => tab.addEventListener("click", () => {
      $$("[data-community-tab]").forEach((item) => item.classList.toggle("active", item === tab));
      $$("[data-community-panel]").forEach((panel) =>
        panel.classList.toggle("active", panel.dataset.communityPanel === tab.dataset.communityTab)
      );
    }));
    $$("[data-history-tab]").forEach((tab) => tab.addEventListener("click", () => {
      $$("[data-history-tab]").forEach((item) => item.classList.toggle("active", item === tab));
      const targetTab = tab.dataset.historyTab;
      $$("[data-history-pane]").forEach((pane) => {
        const isActive = pane.dataset.historyPane === targetTab;
        pane.classList.toggle("active", isActive);
        pane.style.display = isActive ? "block" : "none";
      });
      if (targetTab === "community") {
        renderCommunityNews();
      }
    }));
    const backCommunity = $("#backFromCommunity");
    backCommunity?.addEventListener("click", closeCommunityPage);
    const newsForm = $("#newsForm");
    if (newsForm) {
      newsForm.addEventListener("submit", postNews);
    }
    const communityNewsList = $("#communityNewsList");
    if (communityNewsList) {
      communityNewsList.addEventListener("click", (event) => {
        const delNewsBtn = event.target.closest("[data-delete-news]");
        if (delNewsBtn) {
          deleteNews(delNewsBtn.dataset.deleteNews);
        }
      });
    }
    const themeBtn = $("#themeButton");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        document.body.classList.toggle("dark-theme");
        writeStorage(DB.storage.theme, document.body.classList.contains("dark-theme") ? "dark" : "light");
        updateThemeButton();
      });
    }
    $("#openSettingsButton").addEventListener("click", openSettingsModal);
    const backSettings = $("#backFromSettings");
    if (backSettings) {
      backSettings.addEventListener("click", closeSettingsModal);
    }
    const saveSettingsBtn = $("#saveSettingsButton");
    if (saveSettingsBtn) {
      saveSettingsBtn.addEventListener("click", saveSettings);
    }

    const deleteAccountBtn = $("#deleteAccountBtn");
    if (deleteAccountBtn) {
      deleteAccountBtn.addEventListener("click", handleDeleteAccount);
    }
    const settingsModal = $("#settingsModal");
    if (settingsModal) {
      settingsModal.addEventListener("click", (event) => {
        if (event.target === settingsModal) closeSettingsModal();
      });
    }
    document.addEventListener("click", (event) => {
      const passwordToggle = event.target.closest(".password-toggle-btn");
      if (passwordToggle) {
        const wrap = passwordToggle.closest(".password-field-wrap");
        const input = wrap ? wrap.querySelector("input") : null;
        if (input) {
          const isPassword = input.type === "password";
          input.type = isPassword ? "text" : "password";
          passwordToggle.setAttribute("aria-label", isPassword ? "Приховати пароль" : "Показати пароль");
          passwordToggle.innerHTML = isPassword
            ? '<svg class="eye-icon" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>'
            : '<svg class="eye-icon" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
        }
        return;
      }
      const historyToggle = event.target.closest("#historyToggle");
      if (historyToggle) {
        event.preventDefault();
        openHistoryPage();
        return;
      }
      const backHistory = event.target.closest("#backFromHistory");
      if (backHistory) {
        event.preventDefault();
        closeHistoryPage();
        return;
      }
    });

    const historyList = $("#historyList");
    if (historyList) {
      historyList.addEventListener("scroll", syncHistoryArrows);
      historyList.addEventListener("scrollend", syncHistoryArrows);
    }
    window.addEventListener("resize", syncHistoryArrows);
    window.addEventListener("focus", syncHistoryArrows);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        syncHistoryArrows();
        setTimeout(syncHistoryArrows, 350);
      }
    });

    $("#historyPrevious").addEventListener("click", () => {
      $("#historyList").scrollBy({ left: -$("#historyList").clientWidth * 0.8, behavior: "smooth" });
    });
    $("#historyNext").addEventListener("click", () => {
      $("#historyList").scrollBy({ left: $("#historyList").clientWidth * 0.8, behavior: "smooth" });
    });
    $("#backFromHistory").addEventListener("click", closeHistoryPage);
    $("#clearHistoryButton").addEventListener("click", clearHistory);
    ["#historyList", "#fullHistoryList"].forEach((selector) => {
      $(selector).addEventListener("click", (event) => {
        const card = event.target.closest("[data-history-id]");
        if (card) openHistoryCard(card);
      });
    });
  }

  function openSettingsModal() {
    $("#profileMenu")?.setAttribute("hidden", "true");
    const langSelect = $("#languageSelect");
    if (langSelect) langSelect.value = getLang();
    const themeSelect = $("#settingsThemeSelect");
    if (themeSelect) {
      themeSelect.value = document.body.classList.contains("dark-theme") ? "dark" : "light";
    }

    const securitySection = $("#securityAccountSection");
    const deleteBtn = $("#deleteAccountBtn");
    const currentUser = getCurrentUser();
    if (securitySection) {
      if (currentUser !== null && currentUser?.role !== "admin") {
        securitySection.removeAttribute("hidden");
        if (deleteBtn) deleteBtn.hidden = false;
      } else {
        securitySection.setAttribute("hidden", "true");
        if (deleteBtn) deleteBtn.hidden = true;
      }
    }

    $("#homeCatalogView")?.setAttribute("hidden", "true");
    $("#watchPage")?.setAttribute("hidden", "true");
    $("#historyPage")?.setAttribute("hidden", "true");
    $("#chatPage")?.setAttribute("hidden", "true");
    $("#adminPage")?.setAttribute("hidden", "true");
    $("#communityPage")?.setAttribute("hidden", "true");
    $("#settingsPage")?.removeAttribute("hidden");
    state.activePage = "settings";
    setActiveNavigation("settings");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeSettingsModal() {
    $("#settingsPage")?.setAttribute("hidden", "true");
    $("#homeCatalogView")?.removeAttribute("hidden");
    state.activePage = "home";
    setActiveNavigation("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function saveSettings() {
    const lang = $("#languageSelect").value;
    const theme = $("#settingsThemeSelect").value;
    setLang(lang);
    if (theme === "dark") {
      document.body.classList.add("dark-theme");
    } else {
      document.body.classList.remove("dark-theme");
    }
    writeStorage(DB.storage.theme, theme);
    updateThemeButton();
    closeSettingsModal();
    showToast(lang === "ru" ? "Настройки сохранены" : (lang === "en" ? "Settings saved" : "Налаштування збережено"));
  }

  function init() {
    seedChat();
    fillYearFilter();
    bindEvents();
    applyTranslations();
    updateHeader();
    renderChat();
    renderHistory();
    updateAdminReportCount();
    if (readStorage(DB.storage.theme, "light") === "dark") {
      document.body.classList.add("dark-theme");  

    
    }
    loadInitialSixty().finally(() => {
      loadFullCatalogInBackground();
      loadJikanCatalogInBackground();
    });
    // Живе оновлення та синхронне видалення історії на всіх пристроях
    (function startLiveHistory() {
      initCloudSync();
      if (!cloudDb) {
        setTimeout(startLiveHistory, 800);
        return;
      }
      const key = DB.storage.history;
      const ref = cloudDb.collection("anistream_data").doc(key);
      let lastKnownJson = localStorage.getItem(key) || "{}";
      let isApplyingRemote = false;

      const origSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = function(k, v) {
        origSetItem(k, v);
        if (k === key && !isApplyingRemote && v !== lastKnownJson) {
          lastKnownJson = v;
          try {
            ref.set({ value: JSON.parse(v || "{}"), updatedAt: Date.now() });
          } catch (e) {}
        }
      };

      ref.onSnapshot(function(snap) {
        if (!snap.exists || !snap.data() || snap.data().value === undefined) return;
        const remoteJson = JSON.stringify(snap.data().value);
        const currentLocalJson = localStorage.getItem(key) || "{}";
        if (remoteJson !== currentLocalJson) {
          isApplyingRemote = true;
          lastKnownJson = remoteJson;
          origSetItem(key, remoteJson);
          isApplyingRemote = false;
          renderHistory();
          if (typeof renderAllHistory === "function") renderAllHistory();
          if (typeof renderHistoryPage === "function") renderHistoryPage();
        }
      });
    })();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
