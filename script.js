// AniStream: основна логіка сайту — авторизація, чат, каталог і плеєр.
// Пароль адміна нижче навмисно простий для демонстрації локального сайту.
// Щоб змінити його, редагуйте значення ADMIN_PASSWORD у цьому блоці.

(() => {
  "use strict";

  const CVH_PUB_ID = "10808";
  const MAL_ID_CACHE_KEY = "anistream_mal_id_cache";
  const DB = window.AniDatabase;
  const ADMIN_LOGIN = "admin";
  const ADMIN_PASSWORD = "1234";
  const LOCAL_MAL_ID_CACHE = {
    "Solo Leveling": 52299,
    "Attack on Titan": 16498,
    "Black Butler": 4898,
    "Jujutsu Kaisen": 40748,
    "Demon Slayer": 38000,
    "Chainsaw Man": 44511,
    "Naruto": 20
  };
  const KNOWN_JIKAN_TITLES = [
    {
      aliases: ["атака титан", "attack on titan", "shingeki no kyojin", "aot"],
      query: "Attack on Titan",
      fallbackQuery: "Shingeki no Kyojin"
    },
    {
      aliases: ["темний дворецький", "темный дворецкий", "black butler", "kuroshitsuji"],
      query: "Kuroshitsuji",
      fallbackQuery: "Black Butler"
    }
  ];

  const state = {
    page: 1,
    catalogPagesLoaded: 0,
    catalogGeneration: 0,
    loading: false,
    hasMore: true,
    aniLoadedCount: 0,
    jikanPage: 1,
    jikanHasMore: true,
    jikanPagesLoaded: 0,
    jikanAddedCount: 0,
    jikanLoading: false,
    jikanError: false,
    jikanAutoLoadBlocked: false,
    jikanNextAllowedAt: 0,
    jikanRetryTimer: null,
    jikanObserver: null,
    ongoingOnly: false,
    activePage: "home",
    watchReturnPage: "home",
    catalogRetryCount: 0,
    catalogTotal: null,
    searchTimer: null,
    searchMode: false,
    searchRequestId: 0,
    activeSearchQuery: "",
    authMode: "login",
    currentUser: null,
    currentAnime: null,
    currentEpisode: null,
    currentEpisodeIndex: 0,
    watchRequestId: 0,
    currentQuality: "720",
    playerProvider: "cvh",
    hls: null,
    localVideoUrl: null,
    loadedItems: [],
    catalogItems: [],
    historyExpanded: false
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

  // Усі дані localStorage читаються через невеликий захисний шар.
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

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function posterUrl(release) {
    if (release.customPoster) return release.customPoster;
    if (release.jikanPoster) return release.jikanPoster;
    if (release.poster?.preview?.startsWith("http")) return release.poster.preview;
    if (release.poster?.optimized?.src) return "https://aniliberty.top" + release.poster.optimized.src;
    if (release.poster?.preview) return "https://aniliberty.top" + release.poster.preview;
    return "https://placehold.co/560x800/24262a/ffffff?text=AniStream";
  }

  function titleOf(release) {
    return release.name?.main || release.title || release.name?.english || "Без назви";
  }

  function matchesQuery(release, query) {
    const normalizedQuery = String(query || "").trim().toLocaleLowerCase("uk");
    if (!normalizedQuery) return false;

    const names = [
      release.name?.main,
      release.name?.english,
      release.name?.alternative,
      release.title,
      release.title_english,
      release.title_japanese,
      release.alias
    ];
    return names.some((name) =>
      String(name || "").toLocaleLowerCase("uk").includes(normalizedQuery)
    );
  }

  function dedupeAnime(items) {
    const seenIds = new Set();
    const seenTitles = new Set();
    return items.filter((item) => {
      const title = titleOf(item).toLocaleLowerCase("uk").trim();
      const id = String(item.id || item.alias || "");
      if (id && seenIds.has(id)) return false;
      if (id.startsWith("jikan-") && title && seenTitles.has(title)) return false;
      if (!id && (!title || seenTitles.has(title))) return false;
      if (id) seenIds.add(id);
      if (title) seenTitles.add(title);
      return true;
    });
  }

  function jikanQueryFor(query) {
    const normalized = String(query || "").trim().toLocaleLowerCase("uk");
    return KNOWN_JIKAN_TITLES.find(({ aliases }) =>
      aliases.some((alias) => normalized.includes(alias))
    )?.query || query;
  }

  function jikanFallbackQueryFor(query) {
    const normalized = String(query || "").trim().toLocaleLowerCase("uk");
    return KNOWN_JIKAN_TITLES.find(({ aliases }) =>
      aliases.some((alias) => normalized.includes(alias))
    )?.fallbackQuery || "";
  }

  async function fetchJikanResults(query) {
    const search = async (term) => {
      const response = await fetch(`${DB.api.jikanSearch}?q=${encodeURIComponent(term)}&limit=12`);
      if (!response.ok) throw new Error("Jikan search failed");
      return response.json();
    };

    const results = await search(query);
    if (results.data?.length) return results;

    const mappedQuery = jikanQueryFor(query);
    if (mappedQuery !== query) {
      const mappedResults = await search(mappedQuery);
      if (mappedResults.data?.length) return mappedResults;
    }

    const fallbackQuery = jikanFallbackQueryFor(query);
    if (!fallbackQuery || fallbackQuery === query || fallbackQuery === mappedQuery) return results;
    return search(fallbackQuery);
  }

  function mapJikanAnime(anime) {
    const poster = anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url;
    return {
      id: `jikan-${anime.mal_id}`,
      malId: anime.mal_id,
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
      jikanPoster: poster,
      description: anime.synopsis || anime.background || "",
      is_ongoing: anime.status === "Currently Airing",
      rating: { average: anime.score },
      genres: (anime.genres || []).map((genre) => ({ name: genre.name })),
      noPlayer: true
    };
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    $("#toastRegion").append(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  // Чат починається порожнім: фальшиві стартові повідомлення не створюються.
  function seedChat() {
    const chat = readStorage(DB.storage.chat, null);
    if (!Array.isArray(chat)) {
      writeStorage(DB.storage.chat, []);
      return;
    }

    // Видаляємо старі демонстраційні записи, якщо вони збережені на попередньому запуску.
    const withoutOldSeeds = chat.filter((message) => !String(message.id).startsWith("seed-"));
    if (withoutOldSeeds.length !== chat.length) writeStorage(DB.storage.chat, withoutOldSeeds);
  }

  function getUsers() {
    return readStorage(DB.storage.users, []);
  }

  function getCurrentUser() {
    return readStorage(DB.storage.currentUser, null);
  }

  function getGuestId() {
    let id = localStorage.getItem("anistream_guest_id");
    if (!id) {
      id = "guest-" + Math.random().toString(36).slice(2);
      localStorage.setItem("anistream_guest_id", id);
    }
    return id;
  }

  function updateHeader() {
    const button = $("#authButton");
    state.currentUser = getCurrentUser();
    const menu = $("#profileMenu");
    const developerButton = $("#developerLoginButton");
    const adminButton = $("#openAdminButton");
    const logoutButton = $("#logoutButton");
    const regularLoginButton = $("#regularLoginButton");

    if (!state.currentUser) {
      button.classList.remove("admin");
      button.innerHTML = "Увійти / Реєстрація";
      button.dataset.action = "auth";
      developerButton.hidden = false;
      regularLoginButton.hidden = false;
      adminButton.hidden = true;
      logoutButton.hidden = true;
      return;
    }

    const isAdmin = state.currentUser.role === "admin";
    button.classList.toggle("admin", isAdmin);
    button.innerHTML = escapeHtml(state.currentUser.nickname) +
      (isAdmin ? '<span class="admin-badge">Розробник</span>' : "") +
      ' <span aria-hidden="true">⌄</span>';
    button.dataset.action = isAdmin ? "admin" : "logout";
    developerButton.hidden = true;
    regularLoginButton.hidden = true;
    adminButton.hidden = !isAdmin;
    logoutButton.hidden = false;
  }

  function openAuthModal() {
    $("#authModal").hidden = false;
    $("#authError").textContent = "";
    $("#authNickname").focus();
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

  // Реєстрація та вхід зберігають нік, пароль, літеру аватара і роль у localStorage.
  function handleAuth(event) {
    event.preventDefault();
    const nickname = $("#authNickname").value.trim();
    const password = $("#authPassword").value;
    const error = $("#authError");

    if (nickname.length < 2) {
      error.textContent = "Нікнейм має містити щонайменше 2 символи.";
      return;
    }

    if (state.authMode === "register") {
      const users = getUsers();
      if (users.some((user) => user.nickname.toLowerCase() === nickname.toLowerCase())) {
        error.textContent = "Такий нікнейм уже зайнятий.";
        return;
      }

      const user = {
        nickname,
        password,
        avatar: nickname[0].toUpperCase(),
        role: "user"
      };
      users.push(user);
      writeStorage(DB.storage.users, users);
      writeStorage(DB.storage.currentUser, user);
      closeAuthModal();
      updateHeader();
      renderChat();
      seedStarterHistory();
      showToast("Акаунт створено. З поверненням!");
      return;
    }

    if (nickname.toLowerCase() === ADMIN_LOGIN && password === ADMIN_PASSWORD) {
      const admin = { nickname: "admin", password: ADMIN_PASSWORD, avatar: "A", role: "admin" };
      writeStorage(DB.storage.currentUser, admin);
      closeAuthModal();
      updateHeader();
      renderChat();
      seedStarterHistory();
      showToast("Вхід розробника виконано");
      openAdminModal();
      return;
    }

    const user = getUsers().find((item) =>
      item.nickname.toLowerCase() === nickname.toLowerCase() && item.password === password
    );

    if (!user) {
      error.textContent = "Неправильний нікнейм або пароль.";
      return;
    }

    writeStorage(DB.storage.currentUser, user);
    closeAuthModal();
    updateHeader();
    renderChat();
    seedStarterHistory();
    showToast("Вхід виконано");
  }

  function logout() {
    localStorage.removeItem(DB.storage.currentUser);
    updateHeader();
    renderChat();
    showToast("Ви вийшли з акаунта");
  }

  // Чат зберігається повністю в localStorage і оновлюється одразу після дії.
  function renderChat() {
    const messages = readStorage(DB.storage.chat, []);
    const container = $("#chatMessages");
    if (!messages.length) {
      container.innerHTML = '<p class="chat-empty">Повідомлень ще немає. Напишіть перше!</p>';
      return;
    }
    container.innerHTML = messages.map((message) => {
      const ownsMessage = (state.currentUser && state.currentUser.nickname === message.nickname) ||
        message.ownerId === getGuestId();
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
            ${canDelete ? `<button class="delete-message" type="button" data-delete-message="${escapeHtml(message.id)}" title="Видалити" aria-label="Видалити свою відповідь">×</button>` : ""}
            ${canReport ? `<button class="report-message" type="button" data-report-message="${escapeHtml(message.id)}" title="Поскаржитися" aria-label="Поскаржитися">⚑</button>` : ""}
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

    const sender = state.currentUser || {
      nickname: "Гість",
      avatar: "Г",
      role: "guest"
    };
    const messages = readStorage(DB.storage.chat, []);
    messages.push({
      id: "msg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      ownerId: state.currentUser ? null : getGuestId(),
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
      target.ownerId === getGuestId();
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

  // Перші п’ять сторінок запитуються разом, щоб одразу показати великий каталог.
  async function fetchInitialCatalog(force = false) {
    if (state.loading && !force) return;
    if (force) {
      state.catalogGeneration += 1;
      state.loading = false;
      state.page = 1;
      state.catalogPagesLoaded = 0;
      state.catalogTotal = null;
      state.hasMore = true;
      state.aniLoadedCount = 0;
      state.jikanPage = 1;
      state.jikanHasMore = true;
      state.jikanPagesLoaded = 0;
      state.jikanAddedCount = 0;
      state.jikanLoading = false;
      state.jikanError = false;
      state.jikanAutoLoadBlocked = false;
      state.jikanNextAllowedAt = 0;
      clearTimeout(state.jikanRetryTimer);
      state.jikanRetryTimer = null;
      state.catalogRetryCount = 0;
      state.catalogItems = [];
      state.loadedItems = [];
      state.searchMode = false;
      state.searchRequestId += 1;
      $("#searchInput").value = "";
      $("#animeGrid").innerHTML = "";
      $("#loadMoreCatalog").hidden = true;
      $("#loadMoreCatalog").disabled = false;
      $("#loadMoreCatalog").textContent = "Завантажити світові тайтли";
      fillGenreFilter([]);
    }

    const generation = state.catalogGeneration;
    state.loading = true;
    setCatalogMessage("Завантажуємо каталог...");

    let useSequentialFallback = false;
    try {
      const pages = await Promise.all(
        Array.from({ length: 5 }, (_, index) => index + 1).map(async (page) => {
          const response = await fetch(`${DB.api.catalog}?limit=50&page=${page}`);
          if (!response.ok) throw new Error(`Не вдалося завантажити сторінку ${page}`);
          const payload = await response.json();
          return {
            items: payload.data || payload.releases || [],
            total: payload.meta?.pagination?.total,
            totalPages: payload.meta?.pagination?.total_pages
          };
        })
      );
      if (generation !== state.catalogGeneration) return;

      state.catalogItems = dedupeAnime(pages.flatMap((page) => page.items));
      state.catalogTotal = pages.find((page) => Number.isFinite(page.total))?.total ?? null;
      state.aniLoadedCount = state.catalogItems.length;
      state.page = 6;
      state.catalogPagesLoaded = pages.filter((page) => page.items.length > 0).length;
      state.hasMore = pages[4].items.length >= 50;
      state.catalogRetryCount = 0;
      fillGenreFilter(state.catalogItems);

      if (state.searchMode) {
        state.loadedItems = dedupeAnime([
          ...state.loadedItems,
          ...state.catalogItems.filter((item) => matchesQuery(item, state.activeSearchQuery))
        ]);
        applyClientFilters();
      } else {
        appendCatalogCards(filterItems(state.catalogItems));
        updateCatalogStatus();
      }

      seedStarterHistory();
    } catch (error) {
      if (generation !== state.catalogGeneration) return;
      useSequentialFallback = true;
      setCatalogMessage("Не вдалося завантажити сторінки разом. Продовжуємо звичайне завантаження...");
    } finally {
      if (generation === state.catalogGeneration) {
        state.loading = false;
        if (useSequentialFallback) {
          setTimeout(() => {
            if (generation === state.catalogGeneration) fetchCatalog(true);
          }, 300);
        } else if (state.hasMore) {
          setTimeout(() => {
            if (generation === state.catalogGeneration) fetchCatalog();
          }, 300);
        } else {
          updateCatalogStatus();
        }
      }
    }
  }

  // Запит наступних сторінок каталогу та пошукові запити до обох API.
  async function fetchCatalog(reset = false) {
    if (state.loading) return;
    if (reset) {
      state.page = 1;
      state.catalogPagesLoaded = 0;
      state.catalogTotal = null;
      state.hasMore = true;
      state.catalogRetryCount = 0;
      state.catalogItems = [];
      state.aniLoadedCount = 0;
    }
    if (!state.hasMore) return;

    const generation = state.catalogGeneration;
    state.loading = true;
    if (!state.catalogItems.length) setCatalogMessage("Підключення до каталогу...");

    try {
      const response = await fetch(`${DB.api.catalog}?limit=50&page=${state.page}`);
      if (!response.ok) throw new Error("API недоступне");
      const payload = await response.json();
      if (generation !== state.catalogGeneration) return;
      const items = payload.data || payload.releases || [];
      const total = payload.meta?.pagination?.total;
      if (Number.isFinite(total)) state.catalogTotal = total;
      const previousCount = state.catalogItems.length;
      state.catalogItems = dedupeAnime([...state.catalogItems, ...items]);
      const newItems = state.catalogItems.slice(previousCount);
      state.aniLoadedCount = state.catalogItems.length - state.jikanAddedCount;
      state.catalogRetryCount = 0;
      if (items.length) {
        state.page += 1;
        state.catalogPagesLoaded += 1;
      }
      state.hasMore = items.length > 0;
      fillGenreFilter(state.catalogItems);
      if (!state.searchMode) {
        appendCatalogCards(filterItems(newItems));
        updateCatalogStatus();
      } else {
        const newMatches = items.filter((item) => matchesQuery(item, state.activeSearchQuery));
        if (newMatches.length) {
          state.loadedItems = dedupeAnime([...state.loadedItems, ...newMatches]);
          applyClientFilters();
        }
      }
    } catch (error) {
      if (generation !== state.catalogGeneration) return;
      state.catalogRetryCount += 1;
      if (state.catalogRetryCount >= 3) {
        state.hasMore = false;
        setCatalogMessage("Не вдалося завантажити наступну сторінку каталогу.");
      } else {
        setCatalogMessage("З’єднання перервано. Повторне завантаження...");
      }
    } finally {
      if (generation === state.catalogGeneration) {
        state.loading = false;
        if (state.hasMore) {
          const delay = state.catalogRetryCount ? 2000 : 300;
          setTimeout(() => {
            if (generation === state.catalogGeneration) fetchCatalog();
          }, delay);
        } else {
          updateCatalogStatus();
        }
      }
    }
  }

  async function fetchJikanCatalogPage() {
    if (state.hasMore || state.jikanLoading || !state.jikanHasMore) return;

    const generation = state.catalogGeneration;
    const wait = state.jikanNextAllowedAt - Date.now();
    if (wait > 0) {
      state.jikanLoading = true;
      $("#loadMoreCatalog").disabled = true;
      $("#loadMoreCatalog").textContent = "Завантажуємо світові тайтли...";
      state.jikanRetryTimer = setTimeout(() => {
        state.jikanRetryTimer = null;
        if (generation !== state.catalogGeneration) return;
        state.jikanLoading = false;
        fetchJikanCatalogPage();
      }, wait);
      return;
    }

    state.jikanLoading = true;
    $("#loadMoreCatalog").disabled = true;
    $("#loadMoreCatalog").textContent = "Завантажуємо світові тайтли...";
    try {
      const response = await fetch(`${DB.api.jikanTop}?page=${state.jikanPage}&limit=25`);
      if (!response.ok) throw new Error(`Jikan returned ${response.status}`);
      const payload = await response.json();
      if (generation !== state.catalogGeneration) return;
      const items = (payload.data || []).map(mapJikanAnime);
      const previousCount = state.catalogItems.length;
      state.catalogItems = dedupeAnime([...state.catalogItems, ...items]);
      const addedItems = state.catalogItems.slice(previousCount);

      state.jikanAddedCount += addedItems.filter((item) =>
        String(item.id).startsWith("jikan-")
      ).length;
      state.jikanPagesLoaded += 1;
      state.jikanPage = (payload.pagination?.current_page || state.jikanPage) + 1;
      state.jikanHasMore = payload.pagination?.has_next_page ?? items.length > 0;
      state.jikanError = false;
      fillGenreFilter(state.catalogItems);

      if (state.searchMode) {
        const matches = addedItems.filter((item) => matchesQuery(item, state.activeSearchQuery));
        if (matches.length) {
          state.loadedItems = dedupeAnime([...state.loadedItems, ...matches]);
          applyClientFilters();
        }
      } else {
        appendCatalogCards(filterItems(addedItems));
      }
      updateCatalogStatus();
    } catch (error) {
      if (generation !== state.catalogGeneration) return;
      state.jikanError = true;
      state.jikanAutoLoadBlocked = true;
      console.error("Не вдалося завантажити сторінку Jikan:", error);
      showToast("Світовий каталог тимчасово недоступний.");
    } finally {
      if (generation === state.catalogGeneration) {
        state.jikanLoading = false;
        state.jikanNextAllowedAt = Date.now() + 600;
        $("#loadMoreCatalog").disabled = false;
        $("#loadMoreCatalog").textContent = "Завантажити світові тайтли";
        updateCatalogStatus();
      }
    }
  }

  function observeCatalogLoadMore() {
    if (!("IntersectionObserver" in window)) return;
    state.jikanObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) &&
          !$("#homeCatalogView").hidden &&
          !state.jikanAutoLoadBlocked) {
        fetchJikanCatalogPage();
      }
    }, { rootMargin: "400px" });
    state.jikanObserver.observe($("#loadMoreCatalog"));
  }

  async function liveSearch() {
    const query = $("#searchInput").value.trim();
    const requestId = ++state.searchRequestId;
    if (!query) {
      state.searchMode = false;
      state.activeSearchQuery = "";
      state.loadedItems = [];
      applyClientFilters();
      return;
    }

    state.searchMode = true;
    state.activeSearchQuery = query;
    const localMatches = state.catalogItems.filter((item) => matchesQuery(item, query));
    state.loadedItems = localMatches;
    if (query.length < 3) {
      $("#catalogStatus").textContent = "Введіть щонайменше 3 символи для онлайн-пошуку.";
      applyClientFilters();
      return;
    }

    $("#catalogStatus").textContent = "Шукаємо в AniLiberty, Jikan і завантаженому каталозі...";
    applyClientFilters();

    const [aniResult, jikanResult] = await Promise.allSettled([
      fetch(`${DB.api.search}?query=${encodeURIComponent(query)}`)
        .then((response) => {
          if (!response.ok) throw new Error("AniLiberty search failed");
          return response.json();
        }),
      fetchJikanResults(query)
    ]);

    if (requestId !== state.searchRequestId || !state.searchMode) return;

    let aniItems = [];
    if (aniResult.status === "fulfilled") {
      const payload = aniResult.value;
      aniItems = payload.data || payload.value || payload.releases || [];
    }

    let jikanItems = [];
    if (jikanResult.status === "fulfilled") {
      const payload = jikanResult.value;
      jikanItems = (payload.data || []).map(mapJikanAnime);
    }

    state.loadedItems = dedupeAnime([...aniItems, ...localMatches, ...jikanItems]);
    fillGenreFilter([...state.catalogItems, ...state.loadedItems]);
    applyClientFilters();
    if (aniResult.status === "rejected" && jikanResult.status === "rejected" && !localMatches.length) {
      $("#catalogStatus").textContent = "Пошук-сервери зараз недоступні; перевірте з’єднання.";
    }
  }

  function fillGenreFilter(items) {
    const select = $("#genreFilter");
    const selected = select.value;
    const genres = new Map();
    const popularGenres = [
      "Екшн", "Пригоди", "Фентезі", "Романтика", "Комедія",
      "Драма", "Містика", "Сьонен", "Повсякденність", "Фантастика", "Трилер"
    ];

    popularGenres.forEach((name) => genres.set(name.toLowerCase(), name));

    items.forEach((item) => {
      (item.genres || []).forEach((genre) => {
        const name = genre?.name || genre?.ru || genre?.label || genre;
        if (typeof name === "string" && name.trim()) {
          genres.set(name.trim().toLowerCase(), name.trim());
        }
      });
    });

    select.innerHTML = '<option value="">Усі жанри</option>' +
      [...genres.entries()].sort((a, b) => a[1].localeCompare(b[1], "uk"))
        .map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`)
        .join("");
    select.value = genres.has(selected) ? selected : "";
  }

  function filterItems(items) {
    const genre = $("#genreFilter").value.trim().toLowerCase();
    const year = $("#yearFilter").value;
    const type = $("#typeFilter").value;
    let filteredItems = items;

    if (state.ongoingOnly) {
      filteredItems = filteredItems.filter((item) => Boolean(item.is_ongoing));
    }
    if (year) filteredItems = filteredItems.filter((item) => String(item.year) === year);
    if (type) filteredItems = filteredItems.filter((item) => {
      const itemType = String(item.type?.value || item.type || "").toUpperCase();
      return itemType === type || (type === "MOVIE" && itemType === "FILM");
    });
    if (genre) {
      filteredItems = filteredItems.filter((item) =>
        (item.genres || []).some((g) => String(g.name || g.ru || g).toLowerCase().includes(genre))
      );
    }

    return filteredItems;
  }

  function applyClientFilters() {
    const source = state.searchMode ? state.loadedItems : state.catalogItems;
    renderCatalog(filterItems(source));
  }

  function animeCardMarkup(item) {
    const rating = item.rating?.average ?? item.mal?.rating ?? item.shikimori?.rating ?? "";
    const type = item.type?.description || item.type?.value || item.type || "Тайтл";
    const status = item.is_ongoing ? "Онгоїнг" : "Завершено";
    return `
      <article class="anime-card" data-anime-id="${escapeHtml(item.id || item.alias)}" tabindex="0">
        <div class="poster-wrap">
          <img src="${escapeHtml(posterUrl(item))}" alt="${escapeHtml(titleOf(item))}" loading="lazy">
          ${rating ? `<span class="card-rating">★ ${escapeHtml(Number(rating).toFixed(rating >= 10 ? 0 : 1))}</span>` : ""}
          <span class="status-label ${item.is_ongoing ? "" : "finished"}">${escapeHtml(status)}</span>
        </div>
        <div class="card-body">
          <h3 class="card-title">${escapeHtml(titleOf(item))}</h3>
          <div class="card-meta"><span>${escapeHtml(type)}</span><span>${escapeHtml(item.year || "")}</span></div>
        </div>
      </article>`;
  }

  function appendCatalogCards(items) {
    const grid = $("#animeGrid");
    if (!items.length) {
      if (!grid.children.length) {
        grid.innerHTML = '<div class="catalog-status empty-catalog">За вибраними фільтрами нічого не знайдено.</div>';
      }
      return;
    }

    grid.querySelector(".empty-catalog")?.remove();
    grid.insertAdjacentHTML("beforeend", items.map(animeCardMarkup).join(""));
  }

  function updateCatalogStatus() {
    $("#catalogStatus").textContent = state.searchMode
      ? "Результати пошуку AniLiberty та Jikan."
      : state.hasMore
      ? "Каталог AniLiberty завантажується у фоні."
      : state.jikanError
        ? "Світовий каталог тимчасово недоступний. Натисніть кнопку, щоб спробувати ще раз."
      : state.jikanHasMore
        ? "Прокрутіть нижче, щоб продовжити каталог світовими тайтлами."
        : "";
    $("#loadMoreCatalog").hidden = state.searchMode || state.hasMore || !state.jikanHasMore;
    updateAdminCatalogStats();
  }

  function setCatalogMessage(message) {
    $("#catalogStatus").textContent = message;
    updateAdminCatalogStats(message);
  }

  function updateAdminCatalogStats(message = "") {
    const total = (state.catalogTotal ?? state.aniLoadedCount) + state.jikanAddedCount;
    $("#adminAnimeCount").textContent = total.toLocaleString("uk-UA");
    $("#adminPagesCount").textContent =
      (state.catalogPagesLoaded + state.jikanPagesLoaded).toLocaleString("uk-UA");
    $("#adminCatalogStatus").textContent = message ||
      (state.hasMore
        ? "База AniLiberty завантажується у фоновому режимі."
        : state.jikanError
          ? "Jikan тимчасово недоступний; можна повторити завантаження."
        : state.jikanHasMore
          ? "Доступні наступні сторінки світового каталогу Jikan."
          : "Усі доступні сторінки завантажено.");
  }

  function renderCatalog(items) {
    const grid = $("#animeGrid");
    if (!items.length) {
      grid.innerHTML = '<div class="catalog-status empty-catalog">За вибраними фільтрами нічого не знайдено.</div>';
      updateCatalogStatus();
      return;
    }

    grid.innerHTML = items.map(animeCardMarkup).join("");
    updateCatalogStatus();
  }

  function fillYearFilter() {
    const select = $("#yearFilter");
    for (let year = 2026; year >= 1990; year -= 1) {
      select.insertAdjacentHTML("beforeend", `<option value="${year}">${year}</option>`);
    }
  }

  // Відкриваємо сторінку тайтлу всередині колонки каталогу, не змінюючи шапку й чат.
  async function openPlayer(releaseId) {
    const requestId = ++state.watchRequestId;
    state.watchReturnPage = state.activePage;
    const sourceItems = [...state.catalogItems, ...state.loadedItems];
    const catalogItem = sourceItems.find((item) =>
      String(item.id || item.alias) === String(releaseId)
    );
    const savedHistory = readStorage(DB.storage.history, {})[state.currentUser?.nickname] || [];
    const previousJikanRecord = savedHistory.find((item) => String(item.id) === String(releaseId));
    const jikanItem = String(releaseId).startsWith("jikan-")
      ? state.loadedItems.find((item) => String(item.id) === String(releaseId)) ||
        previousJikanRecord?.anime || (previousJikanRecord ? {
          id: String(releaseId),
          title: previousJikanRecord.title,
          name: { main: previousJikanRecord.title },
          jikanPoster: previousJikanRecord.poster,
          noPlayer: true
        } : null)
      : null;
    const selected = jikanItem || catalogItem || {
      id: releaseId,
      title: "Завантаження...",
      name: { main: "Завантаження..." },
      genres: []
    };

    state.currentAnime = selected;
    openWatchPage(selected);
    $("#playerSourceNote").textContent = "AniLiberty";
    if (jikanItem || catalogItem) saveHistory(selected);

    if (jikanItem) {
      renderEpisodeGrid([]);
      $("#playerSourceNote").textContent = "AniLiberty";
      $("#videoPlaceholder").querySelector("p").textContent =
        "Завантажуємо CVH-плеєр та доступні озвучки...";
      loadCvhPlayer(selected, requestId);
      if (jikanItem && (!jikanItem.description || !jikanItem.genres?.length || !jikanItem.year)) {
        loadJikanDetails(requestId, jikanItem);
      }
      return;
    }

    $("#watchDescription").textContent = "Завантажуємо повний опис...";
    $("#episodeGrid").innerHTML = '<p class="episode-empty">Завантажуємо список серій...</p>';
    $("#videoPlaceholder").querySelector("p").textContent = "Завантажуємо дані серій...";
    updateTitleSearchLink(selected, false);

    try {
      const response = await fetch(`${DB.api.detail}/${releaseId}`);
      if (!response.ok) throw new Error("Не вдалося отримати деталі релізу");
      const release = await response.json();
      if (requestId !== state.watchRequestId) return;

      state.currentAnime = release;
      state.playerProvider = "cvh";
      renderWatchDetails(release);
      renderWatchCollections();
      renderAnimeComments();
      $("#playerSourceNote").textContent = "CVH";
      $("#videoPlaceholder").querySelector("p").textContent =
        "Завантажуємо CVH-плеєр та доступні озвучки...";
      loadCvhPlayer(release, requestId);

      const episodes = release.episodes || [];
      renderEpisodeGrid(episodes);
      if (episodes.length) {
        updateTitleSearchLink(release, false);
        selectEpisode(0);
      } else {
        $("#videoPlaceholder").querySelector("p").textContent =
          "Серій у базі AniLiberty немає. Завантажується CVH-плеєр.";
        saveHistory(release);
      }
    } catch (error) {
      if (requestId !== state.watchRequestId) return;
      $("#watchDescription").textContent = "Не вдалося завантажити повний опис. Спробуйте повернутися до каталогу й відкрити тайтл ще раз.";
      $("#episodeGrid").innerHTML = '<p class="episode-empty">Не вдалося завантажити серії.</p>';
      $("#videoPlaceholder").querySelector("p").textContent =
        "Не вдалося завантажити реліз AniLiberty. Спробуйте CVH або пошук тайтлу.";
      $("#playerSourceNote").textContent = "CVH";
      loadCvhPlayer(selected, requestId);
    }
  }

  async function loadJikanDetails(requestId, item) {
    const malId = item.malId || Number(String(item.id).replace(/^jikan-/, ""));
    if (!malId) return;

    try {
      const response = await fetch(`${DB.api.jikanSearch}/${malId}/full`);
      if (!response.ok) throw new Error(`Jikan returned ${response.status}`);
      const payload = await response.json();
      if (requestId !== state.watchRequestId || !payload.data) return;

      const release = mapJikanAnime(payload.data);
      state.currentAnime = release;
      renderWatchDetails(release);
      renderWatchCollections();
      renderAnimeComments();
      saveHistory(release);
      if (state.playerProvider === "cvh") loadCvhPlayer(release, requestId);
    } catch (error) {
      if (requestId !== state.watchRequestId) return;
      console.warn("Не вдалося завантажити повні метадані Jikan:", error);
      showToast("Не вдалося оновити деталі тайтлу з Jikan.");
    }
  }

  function openWatchPage(release) {
    stopPlayerPlayback();
    state.playerProvider = "cvh";
    state.currentEpisode = null;
    state.currentEpisodeIndex = 0;
    $("#homeCatalogView").hidden = true;
    $("#watchPage").hidden = false;
    $("#playerVideo").hidden = false;
    $("#cvhPlayerContainer").hidden = true;
    $("#cvhPlayerContainer").replaceChildren();
    $("#titleSearchLink").hidden = true;
    $("#videoPlaceholder").classList.remove("hidden");
    updatePlayerProviderButtons();
    $("#episodeGrid").innerHTML = "";
    $("#currentEpisodeTitle").textContent = "Оберіть серію";
    renderWatchDetails(release);
    renderWatchCollections();
    renderAnimeComments();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updatePlayerProviderButtons() {
    $("#playerProviderSwitch").querySelectorAll("[data-player-provider]").forEach((button) => {
      const active = button.dataset.playerProvider === state.playerProvider;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });

    const usingAniLiberty = state.playerProvider === "aniliberty";
    $("#cvhPlayerContainer").hidden = state.playerProvider !== "cvh";
    $("#playerVideo").hidden = !usingAniLiberty;
    $("#qualitySwitch").hidden = !usingAniLiberty;
    if (usingAniLiberty) $("#titleSearchLink").hidden = true;
  }

  async function waitForCvhPlayer() {
    if (customElements.get("video-player")) return;

    let timeoutId;
    try {
      await Promise.race([
        customElements.whenDefined("video-player"),
        new Promise((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error("CVH player script did not register the web component.")),
            15000
          );
        })
      ]);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  function cleanAnimeSearchName(value) {
    return String(value || "")
      .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, " ")
      .split(/[:：]/, 1)[0]
      .replace(/(?:^|[\s([{])(?:tv|тв)\s*[-–—]?\s*\d+(?=$|[\s)\]}.])/giu, " ")
      .replace(/(?:^|[\s([{])\d+\s*(?:й|ий|st|nd|rd|th)?\s*(?:сезон|season)(?=$|[\s)\]}.])/giu, " ")
      .replace(/(?:^|[\s([{])(?:сезон|season)\s*\d+(?=$|[\s)\]}.])/giu, " ")
      .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function numericMalId(value) {
    return /^\d+$/.test(String(value ?? "").trim()) ? String(value).trim() : "";
  }

  const malIdCache = new Map(
    Object.entries(readStorage(MAL_ID_CACHE_KEY, {}))
      .filter(([key, value]) => key && numericMalId(value))
  );
  Object.entries(LOCAL_MAL_ID_CACHE)
    .map(([key, value]) => [cleanAnimeSearchName(key).toLocaleLowerCase(), value])
    .forEach(([key, value]) => malIdCache.set(key, value));

  function malIdCacheKeys(anime, names) {
    const keys = names
      .map((name) => cleanAnimeSearchName(name).toLocaleLowerCase())
      .filter(Boolean);
    if (anime.id && !String(anime.id).startsWith("jikan-") && anime.source !== "jikan") {
      keys.push(`release:${anime.id}`);
    }
    return [...new Set(keys)];
  }

  function getCachedMalId(keys) {
    for (const key of keys) {
      const malId = numericMalId(malIdCache.get(key));
      if (malId) return malId;
    }
    return "";
  }

  function cacheMalId(keys, malId) {
    const validId = numericMalId(malId);
    if (!validId) return "";
    keys.forEach((key) => malIdCache.set(key, validId));
    try {
      writeStorage(MAL_ID_CACHE_KEY, Object.fromEntries(malIdCache));
    } catch (error) {
      console.warn("Не вдалося зберегти кеш MyAnimeList ID:", error);
    }
    return validId;
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 7000, options = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) throw new Error(`Request returned ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function findMalId(anime) {
    const isJikanRecord = anime.source === "jikan" ||
      String(anime.id || "").startsWith("jikan-") ||
      Boolean(anime.title_english && anime.images?.jpg);
    const directId = [
      anime.malId,
      anime.mal_id,
      anime.external_ids?.mal,
      anime.mal?.id,
      anime.shikimori?.mal_id,
      isJikanRecord ? String(anime.id || "").replace(/^jikan-/, "") : ""
    ].map(numericMalId).find(Boolean);
    if (directId) return directId;

    const primaryName = cleanAnimeSearchName(
      anime.englishName || anime.name?.english || anime.title_english ||
      anime.originalName || anime.name?.original ||
      anime.name?.main || anime.title || titleOf(anime)
    );
    const mainName = cleanAnimeSearchName(
      anime.englishName || anime.originalName || anime.name?.main ||
      anime.title || anime.name?.original || titleOf(anime)
    );
    if (!primaryName && !mainName) return "";

    const cacheKeys = malIdCacheKeys(anime, [
      anime.englishName,
      anime.name?.english,
      anime.title_english,
      anime.originalName,
      primaryName,
      mainName
    ]);
    const cachedId = getCachedMalId(cacheKeys);
    if (cachedId) return cachedId;

    const searchJikan = async (name) => {
      const query = cleanAnimeSearchName(name);
      if (!query) return "";
      const payload = await fetchJsonWithTimeout(
        `${DB.api.jikanSearch}?q=${encodeURIComponent(query)}&limit=1&sfw=true`
      );
      return numericMalId(payload.data?.[0]?.mal_id);
    };

    try {
      const malId = await searchJikan(primaryName);
      if (malId) return cacheMalId(cacheKeys, malId);
    } catch (error) {
      console.warn("Первинний пошук MAL ID у Jikan не вдався:", error);
    }

    const knownFallback = jikanFallbackQueryFor(primaryName);
    if (knownFallback && cleanAnimeSearchName(knownFallback) !== primaryName) {
      try {
        const malId = await searchJikan(knownFallback);
        if (malId) return cacheMalId(cacheKeys, malId);
      } catch (error) {
        console.warn("Додатковий пошук MAL ID у Jikan не вдався:", error);
      }
    }

    try {
      const payload = await fetchJsonWithTimeout(
        "https://graphql.anilist.co",
        7000,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: "query ($search: String) { Media(search: $search, type: ANIME) { idMal } }",
            variables: { search: primaryName || mainName }
          })
        }
      );
      const malId = numericMalId(payload.data?.Media?.idMal);
      if (malId) return cacheMalId(cacheKeys, malId);
    } catch (error) {
      console.warn("Резервний пошук MAL ID в AniList не вдався:", error);
    }

    try {
      const query = encodeURIComponent(mainName || primaryName);
      const payload = await fetchJsonWithTimeout(
        `https://shikimori.one/api/animes?search=${query}&limit=1`
      );
      const malId = numericMalId(payload[0]?.id);
      if (malId) return cacheMalId(cacheKeys, malId);
    } catch (error) {
      console.warn("Резервний пошук MAL ID у Shikimori не вдався:", error);
    }

    const localMalIds = {
      "атака титанов": "16498",
      "атака титанів": "16498",
      "attack on titan": "16498",
      "темный дворецкий": "4898",
      "темний дворецький": "4898",
      "black butler": "4898",
      "поднятие уровня в одиночку": "52299",
      "підняття рівня наодинці": "52299",
      "solo leveling": "52299",
      "магическая битва": "40748",
      "магічна битва": "40748",
      "jujutsu kaisen": "40748",
      "клинок рассекающий демонов": "38000",
      "demon slayer": "38000",
      "человек бензопила": "44511",
      "людина-бензопила": "44511",
      "chainsaw man": "44511",
      "наруто": "20",
      naruto: "20",
      "ван пис": "21",
      "one piece": "21",
      "блич": "269",
      bleach: "269",
      "тетрадь смерти": "1535",
      "death note": "1535"
    };
    const localMalId = [primaryName, mainName]
      .map((name) => cleanAnimeSearchName(name).toLocaleLowerCase())
      .map((name) => localMalIds[name])
      .find(Boolean);
    if (localMalId) return cacheMalId(cacheKeys, localMalId);

    return "";
  }

  async function loadCvhPlayer(anime, requestId) {
    const container = $("#cvhPlayerContainer");
    container.hidden = false;
    $("#playerVideo").hidden = true;
    $("#qualitySwitch").hidden = true;
    $("#titleSearchLink").hidden = true;
    $("#playerSourceNote").textContent = "CVH · пошук тайтлу";
    $("#videoPlaceholder").classList.remove("hidden");
    $("#videoPlaceholder").querySelector("p").textContent =
      "Шукаємо MyAnimeList ID для підключення CVH-плеєра...";

    try {
      const malId = await findMalId(anime);
      if (requestId !== state.watchRequestId || state.playerProvider !== "cvh") return;
      if (!malId) throw new Error("Для цього тайтлу Jikan не повернув MyAnimeList ID.");

      await waitForCvhPlayer();
      if (requestId !== state.watchRequestId || state.playerProvider !== "cvh") return;

      const player = document.createElement("video-player");
      player.id = "myPlayer";
      player.setAttribute("data-publisher-id", CVH_PUB_ID);
      player.setAttribute("data-aggregator", "mali");
      player.setAttribute("data-title-id", malId);
      const currentPlayer = container.querySelector("video-player");
      if (currentPlayer?.getAttribute("data-title-id") === malId) {
        container.hidden = false;
      } else {
        container.replaceChildren(player);
      }
      container.hidden = false;
      state.currentAnime.malId = malId;
      $("#playerSourceNote").textContent = `CVH · MyAnimeList #${malId}`;
      $("#videoPlaceholder").classList.add("hidden");
    } catch (error) {
      if (requestId !== state.watchRequestId || state.playerProvider !== "cvh") return;
      console.error("Не вдалося завантажити CVH-плеєр:", error);
      const playerReady = Boolean(
        customElements.get("video-player") &&
        container.querySelector("video-player")
      );
      if (playerReady) {
        container.hidden = false;
        $("#videoPlaceholder").classList.add("hidden");
        $("#playerSourceNote").textContent = "CVH · не вдалося оновити ID тайтлу";
      } else {
        container.hidden = true;
        $("#videoPlaceholder").classList.remove("hidden");
        $("#videoPlaceholder").querySelector("p").textContent =
          "Не вдалося визначити MyAnimeList ID для CVH. Перемкніться на AniLiberty або знайдіть тайтл окремо.";
        $("#playerSourceNote").textContent = "CVH · не знайдено ID";
      }
      updateTitleSearchLink(anime, true);
    }
  }

  function updateTitleSearchLink(anime, visible) {
    const searchUrl = new URL("https://myanimelist.net/anime.php");
    searchUrl.searchParams.set("q", titleOf(anime));
    searchUrl.searchParams.set("cat", "anime");
    $("#titleSearchLink").href = searchUrl.href;
    $("#titleSearchLink").hidden = !visible;
  }

  function renderWatchDetails(release) {
    const originalTitle = release.name?.original || release.title_japanese || release.name?.alternative || release.name?.english ||
      release.title_english || "Оригінальну назву не вказано";
    const type = release.type?.description || release.type?.value || release.type || "Тип не вказано";
    const episodeCount = release.episodes_total ?? release.episodes?.length ?? "—";
    const rating = release.rating?.average ?? release.mal?.rating ?? release.shikimori?.rating;

    $("#watchPoster").src = posterUrl(release);
    $("#watchPoster").alt = titleOf(release);
    $("#watchTitle").textContent = titleOf(release);
    $("#watchOriginal").textContent = originalTitle;
    $("#watchYear").textContent = release.year || "Рік невідомий";
    $("#watchType").textContent = type;
    $("#watchStatus").textContent = release.is_ongoing ? "Онгоїнг" : "Завершено";
    $("#watchEpisodeCount").textContent = `Серій: ${episodeCount}`;
    $("#watchRating").textContent = rating ? `★ ${Number(rating).toFixed(1)}` : "★ Без оцінки";
    $("#watchRating").classList.toggle("watch-rating", Boolean(rating));
    $("#watchDescription").textContent = release.description || "Опис для цього тайтлу ще не додано.";

    const genres = release.genres || [];
    $("#watchGenres").innerHTML = genres.map((genre) => {
      const name = genre?.name || genre?.ru || genre?.label || genre;
      if (typeof name !== "string" || !name.trim()) return "";
      return `<button type="button" data-watch-genre="${escapeHtml(name.trim().toLocaleLowerCase("uk"))}">${escapeHtml(name.trim())}</button>`;
    }).join("");
  }

  function renderEpisodeGrid(episodes) {
    const grid = $("#episodeGrid");
    $("#episodeGridCount").textContent = episodes.length ? `${episodes.length} серій` : "";
    grid.innerHTML = episodes.length
      ? episodes.map((episode, index) => `
        <button class="episode-button ${index === state.currentEpisodeIndex ? "active" : ""}" type="button" data-episode-index="${index}">
          <strong>Серія ${escapeHtml(episode.ordinal || index + 1)}</strong>
          <span>${escapeHtml(episode.name || "Перегляд серії")}</span>
        </button>
      `).join("")
      : '<p class="episode-empty">Список серій для цього тайтлу відсутній.</p>';
  }

  function selectEpisode(index) {
    const episodes = state.currentAnime?.episodes || [];
    const episode = episodes[index];
    if (!episode) return;

    state.currentEpisodeIndex = index;
    state.currentEpisode = episode;
    $("#currentEpisodeTitle").textContent = `Серія ${episode.ordinal || index + 1}${episode.name ? ` · ${episode.name}` : ""}`;
    renderEpisodeGrid(episodes);
    if (state.playerProvider === "aniliberty") loadEpisodeStream();
    saveHistory(state.currentAnime, episode, index);
  }

  function setPlayerProvider(provider) {
    state.playerProvider = provider;
    updatePlayerProviderButtons();
    if (provider === "aniliberty") {
      $("#cvhPlayerContainer").replaceChildren();
      $("#playerSourceNote").textContent = "AniLiberty";
      if (state.currentEpisode) {
        loadEpisodeStream();
      } else {
        $("#videoPlaceholder").classList.remove("hidden");
        $("#videoPlaceholder").querySelector("p").textContent =
          "Для цього тайтлу немає серій AniLiberty. Скористайтеся CVH або пошуком.";
        if (state.currentAnime) updateTitleSearchLink(state.currentAnime, true);
      }
      return;
    }

    stopPlayerPlayback();
    if (state.currentAnime) loadCvhPlayer(state.currentAnime, state.watchRequestId);
  }

  function getEpisodeStreamSource(episode) {
    const qualities = [...new Set([
      state.currentQuality,
      "720",
      "480",
      "1080"
    ])];
    const candidates = qualities.flatMap((quality) => [
      episode[`hls_${quality}`],
      episode.hls?.[quality],
      episode.hls?.[`${quality}p`]
    ]);

    for (const candidate of candidates) {
      const value = typeof candidate === "string"
        ? candidate
        : candidate?.src || candidate?.url || candidate?.link;
      if (!value || typeof value !== "string") continue;

      try {
        const source = new URL(value, "https://aniliberty.top");
        if (source.protocol === "https:" || source.protocol === "http:") {
          return source.href;
        }
      } catch (_) {
        continue;
      }
    }

    return "";
  }

  function showEpisodePlaybackError(message) {
    $("#videoPlaceholder").classList.remove("hidden");
    $("#videoPlaceholder").querySelector("p").textContent = message;
    if (state.currentAnime) updateTitleSearchLink(state.currentAnime, true);
  }

  function loadEpisodeStream() {
    const episode = state.currentEpisode;
    const video = $("#playerVideo");
    if (!episode) return;
    stopPlayerPlayback();

    const source = getEpisodeStreamSource(episode);
    if (!source) {
      showEpisodePlaybackError(
        "Для цієї серії AniLiberty не повернув HLS-потік. Можна відкрити файл із ПК або пошукати тайтл окремо."
      );
      return;
    }

    $("#titleSearchLink").hidden = true;
    $("#videoPlaceholder").classList.remove("hidden");
    $("#videoPlaceholder").querySelector("p").textContent = "Завантажуємо відео...";
    video.onloadeddata = () => $("#videoPlaceholder").classList.add("hidden");

    if (window.Hls && Hls.isSupported()) {
      let networkRecoveryAttempted = false;
      let mediaRecoveryAttempted = false;
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 30,
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 4
      });
      state.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (state.hls !== hls) return;
        $("#videoPlaceholder").classList.add("hidden");
        startEpisodePlayback(video);
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal || state.hls !== hls) return;

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRecoveryAttempted) {
          networkRecoveryAttempted = true;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryAttempted) {
          mediaRecoveryAttempted = true;
          hls.recoverMediaError();
          return;
        }

        console.error("HLS playback failed:", {
          type: data.type,
          details: data.details,
          responseCode: data.response?.code,
          url: source
        });
        showEpisodePlaybackError(
          "AniLiberty не змогла відтворити цей потік (можливо, тимчасова мережева або CORS-помилка). Спробуйте іншу серію, відкрийте файл із ПК або скористайтеся пошуком тайтлу."
        );
      });
      hls.attachMedia(video);
      hls.loadSource(source);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = source;
      video.onloadedmetadata = () => {
        $("#videoPlaceholder").classList.add("hidden");
        startEpisodePlayback(video);
      }; 
      video.onerror = () => {
        console.error("Native HLS playback failed:", video.error);
        showEpisodePlaybackError(
          "Браузер не зміг відтворити потік AniLiberty. Спробуйте іншу серію або відкрийте відеофайл із ПК."
        );
      };
    } else {
      showEpisodePlaybackError(
        "Цей браузер не підтримує HLS-відео. Відкрийте відеофайл із ПК або пошукайте тайтл окремо."
      );
    }
  }

  function startEpisodePlayback(video) {
    const playback = video.play();
    if (!playback?.catch) return;

    playback.catch((error) => {
      if (error.name === "NotAllowedError") {
        $("#videoPlaceholder").classList.remove("hidden");
        $("#videoPlaceholder").querySelector("p").textContent =
          "Серія готова. Натисніть ▶ у плеєрі, щоб почати перегляд.";
        return;
      }

      console.error("Не вдалося автоматично запустити серію:", error);
      $("#videoPlaceholder").classList.remove("hidden");
      $("#videoPlaceholder").querySelector("p").textContent =
        "Не вдалося запустити серію. Натисніть ▶ у плеєрі для повторної спроби.";
    });
  }

  function stopPlayerPlayback() {
    if (state.hls) {
      state.hls.destroy();
      state.hls = null;
    }
    const video = $("#playerVideo");
    video.pause();
    video.onloadeddata = null;
    video.onloadedmetadata = null;
    video.onerror = null;
    video.removeAttribute("src");
    video.load();
    if (state.localVideoUrl) {
      URL.revokeObjectURL(state.localVideoUrl);
      state.localVideoUrl = null;
    }
  }

  function playLocalVideo(file) {
    if (!file || (file.type && !file.type.startsWith("video/"))) {
      showToast("Оберіть відеофайл.");
      return;
    }

    if (state.playerProvider !== "aniliberty") setPlayerProvider("aniliberty");
    stopPlayerPlayback();
    const video = $("#playerVideo");
    state.localVideoUrl = URL.createObjectURL(file);
    video.src = state.localVideoUrl;
    video.onloadeddata = () => $("#videoPlaceholder").classList.add("hidden");
    video.onerror = () => {
      $("#videoPlaceholder").classList.remove("hidden");
      $("#videoPlaceholder").querySelector("p").textContent = "Браузер не може відтворити цей файл.";
      showToast("Не вдалося відтворити вибраний відеофайл.");
    };
    $("#videoPlaceholder").classList.remove("hidden");
    $("#videoPlaceholder").querySelector("p").textContent = "Завантажуємо локальне відео...";
    $("#playerSourceNote").textContent = `Локальний файл · ${file.name}`;
    video.load();
  }

  function closeWatchPage() {
    state.watchRequestId += 1;
    stopPlayerPlayback();
    $("#titleSearchLink").hidden = true;
    $("#watchPage").hidden = true;
    $("#homeCatalogView").hidden = false;
    state.activePage = state.watchReturnPage;
    setActiveNavigation(state.activePage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderWatchCollections() {
    const animeId = String(state.currentAnime?.id || state.currentAnime?.alias || "");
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
    const animeId = String(state.currentAnime?.id || state.currentAnime?.alias || "");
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
    return String(state.currentAnime?.id || state.currentAnime?.alias || "");
  }

  function renderAnimeComments() {
    const allComments = readStorage(DB.storage.animeComments, {});
    const comments = allComments[animeCommentKey()] || [];
    $("#commentList").innerHTML = comments.map((comment) => `
      <article class="anime-comment">
        <header><strong>${escapeHtml(comment.author)}</strong><time>${new Date(comment.time).toLocaleString("uk-UA")}</time></header>
        <p>${escapeHtml(comment.text)}</p>
      </article>
    `).join("") || '<p class="empty-comments">Поки немає відгуків. Поділіться враженнями першими.</p>';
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

  function setActiveNavigation(page) {
    $$("[data-page]").forEach((link) => {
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
    state.activeSearchQuery = "";
    state.loadedItems = [];
    $("#searchInput").value = "";
    $("#genreFilter").value = "";
    $("#yearFilter").value = "";
    $("#typeFilter").value = "";
    $("#filtersForm").classList.remove("open");
  }

  function navigateToPage(page) {
    if (page === "chat") {
      if (!$("#watchPage").hidden) closeWatchPage();
      $("#homeCatalogView").hidden = true;
      $("#chatPage").hidden = false;
      state.activePage = "chat";
      setActiveNavigation(page);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (!$("#watchPage").hidden) closeWatchPage();
    $("#chatPage").hidden = true;
    $("#homeCatalogView").hidden = false;
    resetCatalogFilters();
    state.ongoingOnly = page === "ongoing";

    if (page === "history") {
      state.historyExpanded = true;
      $("#historyToggle").textContent = "Сховати історію";
      renderHistory();
    }

    state.activePage = page;
    setActiveNavigation(page);
    applyClientFilters();
    (page === "history" ? $("#history") : $("#catalog"))
      .scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function saveHistory(release, episode = null, episodeIndex = 0) {
    if (!state.currentUser) return;
    const history = readStorage(DB.storage.history, {});
    history[state.currentUser.nickname] = history[state.currentUser.nickname] || [];
    const episodeNumber = episode?.ordinal || episode?.name || episodeIndex + 1;
    const record = {
      id: release.id,
      title: titleOf(release),
      poster: posterUrl(release),
      episodeLabel: `Серія ${episodeNumber} • Нещодавно`,
      time: Date.now(),
      anime: {
        id: release.id,
        malId: release.malId,
        title: release.title,
        title_english: release.title_english,
        title_japanese: release.title_japanese,
        name: release.name,
        year: release.year,
        type: release.type,
        episodes_total: release.episodes_total,
        jikanPoster: release.jikanPoster,
        description: release.description,
        is_ongoing: release.is_ongoing,
        rating: release.rating,
        genres: release.genres,
        noPlayer: release.noPlayer
      }
    };
    history[state.currentUser.nickname] = [
      record,
      ...history[state.currentUser.nickname].filter((item) => String(item.id) !== String(release.id))
    ].slice(0, 30);
    writeStorage(DB.storage.history, history);
    renderHistory();
  }

  function seedStarterHistory() {
    const user = getCurrentUser();
    if (!user || !state.catalogItems.length) return;

    const history = readStorage(DB.storage.history, {});
    if (history[user.nickname]?.length) return;

    const starters = state.catalogItems.slice(0, 3).map((anime, index) => ({
      id: anime.id,
      title: titleOf(anime),
      poster: posterUrl(anime),
      episodeLabel: "Серія 1 • Нещодавно",
      time: Date.now() - index * 60_000
    }));

    if (!starters.length) return;
    history[user.nickname] = starters;
    writeStorage(DB.storage.history, history);
    renderHistory();
  }

  function renderHistory() {
    const list = $("#historyList");
    if (!list) return;
    const user = getCurrentUser();
    if (!user) {
      list.innerHTML = '<p class="catalog-status">Увійдіть, щоб зберігати перегляди.</p>';
      return;
    }

    const history = readStorage(DB.storage.history, {});
    const items = history[user.nickname] || [];
    const visibleCount = state.historyExpanded ? items.length : 4;
    list.innerHTML = items.slice(0, visibleCount).map((item) => `
      <article class="history-item" data-history-id="${escapeHtml(item.id)}" role="button"
        aria-label="Відкрити ${escapeHtml(item.title)} — ${escapeHtml(item.episodeLabel || "Нещодавно")}" tabindex="0">
        <img src="${escapeHtml(item.poster)}" alt="">
        <div class="history-copy">
          <strong>${escapeHtml(item.title)}</strong>
          <span>${escapeHtml(item.episodeLabel || "Нещодавно")}</span>
        </div>
      </article>
    `).join("") || '<p class="catalog-status">Тут з’являться переглянуті тайтли.</p>';
  }

  // Адмін-панель містить статистику бази й інструменти модерації чату.
  function openAdminModal() {
    renderAdminChat();
    renderAdminReports();
    updateAdminCatalogStats();
    $("#adminModal").hidden = false;
  }

  function closeAdminModal() {
    $("#adminModal").hidden = true;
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

  function updateAdminReportCount() {
    const count = readStorage(DB.storage.reports, []).length;
    const badge = $("#adminReportCount");
    badge.textContent = count ? ` (${count})` : "";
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
      await fetchInitialCatalog(true);
    } finally {
      button.disabled = false;
      button.textContent = "Оновити базу релізів";
    }
  }

  // Обробники подій зібрані в одному блоці для читабельності коду.
  function bindEvents() {
    $$("[data-page]").forEach((link) => link.addEventListener("click", (event) => {
      event.preventDefault();
      navigateToPage(link.dataset.page);
    }));

    $("#authButton").addEventListener("click", () => {
      $("#profileMenu").hidden = !$("#profileMenu").hidden;
    });
    $("#regularLoginButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      setAuthMode("login");
      openAuthModal();
    });
    $("#developerLoginButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      setAuthMode("login");
      openAuthModal();
      $("#authNickname").value = "admin";
      $("#authPassword").focus();
    });
    $("#openAdminButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      openAdminModal();
    });
    $("#logoutButton").addEventListener("click", () => {
      $("#profileMenu").hidden = true;
      logout();
    });
    $$("[data-close-modal]").forEach((button) => button.addEventListener("click", closeAuthModal));
    $$("[data-auth-mode]").forEach((tab) => tab.addEventListener("click", () => setAuthMode(tab.dataset.authMode)));
    $("#authForm").addEventListener("submit", handleAuth);
    $("#authModal").addEventListener("click", (event) => {
      if (event.target === $("#authModal")) closeAuthModal();
    });

    $("#chatForm").addEventListener("submit", sendChatMessage);
    $("#chatMessages").addEventListener("click", (event) => {
      const deleteButton = event.target.closest("[data-delete-message]");
      const reportButton = event.target.closest("[data-report-message]");
      if (deleteButton) deleteChatMessage(deleteButton.dataset.deleteMessage);
      if (reportButton) reportChatMessage(reportButton.dataset.reportMessage);
    });
    $("#searchInput").addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchRequestId += 1;
      if (!$("#searchInput").value.trim()) {
        state.searchMode = false;
        state.activeSearchQuery = "";
        state.loadedItems = [];
        applyClientFilters();
        return;
      }
      state.searchTimer = setTimeout(liveSearch, 500);
    });
    $("#searchInput").addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      clearTimeout(state.searchTimer);
      liveSearch();
    });
    $("#popularSearches").addEventListener("click", (event) => {
      const button = event.target.closest("[data-popular-query]");
      if (!button) return;
      $("#searchInput").value = button.dataset.popularQuery;
      $("#searchInput").dispatchEvent(new Event("input", { bubbles: true }));
      $("#searchInput").focus();
    });
    ["#genreFilter", "#yearFilter", "#typeFilter"].forEach((selector) =>
      $(selector).addEventListener("change", applyClientFilters)
    );
    $("#filterToggle").addEventListener("click", () => {
      const open = $("#filtersForm").classList.toggle("open");
      $("#filterToggle").setAttribute("aria-expanded", String(open));
    });
    $("#loadMoreCatalog").addEventListener("click", () => {
      state.jikanAutoLoadBlocked = false;
      fetchJikanCatalogPage();
    });

    $("#animeGrid").addEventListener("click", (event) => {
      const card = event.target.closest(".anime-card");
      if (!card) return;
      openPlayer(card.dataset.animeId);
    });
    $("#animeGrid").addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const card = event.target.closest(".anime-card");
      if (card) openPlayer(card.dataset.animeId);
    });
    $("#backToCatalog").addEventListener("click", closeWatchPage);
    $("#playerProviderSwitch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-player-provider]");
      if (button) setPlayerProvider(button.dataset.playerProvider);
    });
    $("#localVideoButton").addEventListener("click", () => $("#localVideoInput").click());
    $("#localVideoInput").addEventListener("change", (event) => {
      playLocalVideo(event.target.files?.[0]);
      event.target.value = "";
    });
    $("#episodeGrid").addEventListener("click", (event) => {
      const button = event.target.closest("[data-episode-index]");
      if (button) selectEpisode(Number(button.dataset.episodeIndex));
    });
    $("#qualitySwitch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-quality]");
      if (!button) return;
      state.currentQuality = button.dataset.quality;
      $$("#qualitySwitch button").forEach((item) => item.classList.toggle("active", item === button));
      loadEpisodeStream();
    });
    $("#fullscreenButton").addEventListener("click", async () => {
      const videoWrap = $("#videoWrap");
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (videoWrap.requestFullscreen) {
        await videoWrap.requestFullscreen();
      } else if ($("#playerVideo").webkitEnterFullscreen) {
        $("#playerVideo").webkitEnterFullscreen();
      }
    });
    $("#watchCollections").addEventListener("click", (event) => {
      const button = event.target.closest("[data-collection]");
      if (button) toggleWatchCollection(button.dataset.collection);
    });
    $("#watchGenres").addEventListener("click", (event) => {
      const button = event.target.closest("[data-watch-genre]");
      if (!button) return;
      const genre = button.dataset.watchGenre;
      closeWatchPage();
      const select = $("#genreFilter");
      if (![...select.options].some((option) => option.value === genre)) {
        select.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(genre)}">${escapeHtml(button.textContent)}</option>`);
      }
      select.value = genre;
      applyClientFilters();
    });
    $("#commentForm").addEventListener("submit", postAnimeComment);

    $$("[data-close-admin]").forEach((button) => button.addEventListener("click", closeAdminModal));
    $$("[data-admin-tab]").forEach((tab) => tab.addEventListener("click", () => {
      $$("[data-admin-tab]").forEach((item) => item.classList.toggle("active", item === tab));
      $$("[data-admin-panel]").forEach((panel) => panel.classList.toggle("active", panel.dataset.adminPanel === tab.dataset.adminTab));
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

    $("#themeButton").addEventListener("click", () => {
      document.body.classList.toggle("dark-theme");
      writeStorage(DB.storage.theme, document.body.classList.contains("dark-theme") ? "dark" : "light");
    });
    $("#historyToggle").addEventListener("click", () => {
      state.historyExpanded = !state.historyExpanded;
      $("#historyToggle").textContent = state.historyExpanded ? "Сховати історію" : "Вся історія";
      renderHistory();
    });
    $("#historyList").addEventListener("click", (event) => {
      const item = event.target.closest("[data-history-id]");
      if (item) openPlayer(item.dataset.historyId);
    });
    $("#historyList").addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const item = event.target.closest("[data-history-id]");
      if (!item) return;
      event.preventDefault();
      openPlayer(item.dataset.historyId);
    });
  }

  // Запуск: теми, стартових повідомлень, року, шапки, чату і каталогу.
  function init() {
    seedChat();
    fillYearFilter();
    bindEvents();
    updateHeader();
    renderChat();
    renderHistory();
    updateAdminReportCount();
    observeCatalogLoadMore();
    if (readStorage(DB.storage.theme, "light") === "dark") document.body.classList.add("dark-theme");
    fetchInitialCatalog();

  }

  document.addEventListener("DOMContentLoaded", init);
})();
