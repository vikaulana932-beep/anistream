// AniStream: каталог AniLiberty/AniLibria, авторизація, історія, чат і HTML5/HLS-плеєр.
(() => {
  "use strict";

  const DB = window.AniDatabase;
  const ADMIN_LOGIN = "admin";
  const ADMIN_PASSWORD = "1234";

  const state = {
    catalogItems: [],
    catalogPage: 1,
    catalogTotal: null,
    catalogLoadedPages: 0,
    catalogLoading: false,
    catalogHasMore: true,
    catalogGeneration: 0,
    catalogLimit: 50,
    catalogAutoLoading: false,
    shikimoriPage: 1,
    shikimoriLoading: false,
    shikimoriHasMore: true,
    shikimoriItems: [],
    shikimoriGeneration: 0,
    shikimoriObserver: null,
    searchMode: false,
    searchQuery: "",
    searchRequestId: 0,
    searchTimer: null,
    loadedItems: [],
    ongoingOnly: false,
    activePage: "home",
    watchReturnPage: "home",
    watchRequestId: 0,
    currentUser: null,
    currentAnime: null,
    currentEpisode: null,
    currentEpisodeIndex: 0,
    currentQuality: "720",
    playerProvider: "aniliberty",
    hls: null,
    cvhScriptPromise: null,
    historyExpanded: false
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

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

  function titleOf(release) {
    return release.name?.main || release.title || release.name?.english || "Без назви";
  }

  function posterUrl(release) {
    if (release.customPoster) return release.customPoster;
    const poster = release.poster?.preview || release.poster?.optimized?.preview ||
      release.poster?.src || release.poster;
    if (typeof poster === "string" && poster.startsWith("http")) return poster;
    if (typeof poster === "string" && poster) return "https://aniliberty.top" + (poster.startsWith("/") ? poster : "/" + poster);
    return "https://placehold.co/560x800/24262a/ffffff?text=AniStream";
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

  function seedChat() {
    const chat = readStorage(DB.storage.chat, null);
    if (!Array.isArray(chat)) {
      writeStorage(DB.storage.chat, []);
      return;
    }
    const cleaned = chat.filter((message) => !String(message.id).startsWith("seed-"));
    if (cleaned.length !== chat.length) writeStorage(DB.storage.chat, cleaned);
  }

  function normalizeAnimeTitle(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase("uk")
      .replace(/\s+/g, " ")
      .replace(/[^a-zа-яёіїєґ0-9\s]/giu, "")
      .trim();
  }

  function animeTitleKeys(item) {
    const titles = [
      titleOf(item),
      item.name?.main,
      item.name?.english,
      item.name?.alternative,
      item.title,
      item.title_english,
      item.title_japanese
    ];
    return new Set(titles.map(normalizeAnimeTitle).filter(Boolean));
  }

  function animeIdKey(item) {
    return String(item.id || item.alias || item._anilibriaId || item._shikimoriId || "").trim();
  }

  function maliId(item) {
    return item._maliId || item.mal?.id || item.malId ||
      item._shikimoriId || (item._apiSource === "shikimori" ? item.id : "");
  }

  function isAniLibriaAnime(item) {
    return item._apiSource === "anilibria" || item.source === "anilibria";
  }

  function isShikimoriAnime(item) {
    return item._apiSource === "shikimori" || item.source === "shikimori";
  }

  function mergeAnimeItems(existing, incoming) {
    const ani = isAniLibriaAnime(incoming) ? incoming : isAniLibriaAnime(existing) ? existing : null;
    const shiki = isShikimoriAnime(incoming) ? incoming : isShikimoriAnime(existing) ? existing : null;
    if (!ani && !shiki) return incoming;

    const base = ani || shiki;
    const resolvedMalId = ani?.mal?.id || ani?.malId || shiki?._maliId || shiki?.id || base?._maliId || "";
    return {
      ...base,
      ...ani,
      _maliId: String(resolvedMalId),
      _shikimoriId: String(shiki?._shikimoriId || shiki?.id || ani?.shikimori?.id || ""),
      _anilibriaId: String(ani?.id || ani?._anilibriaId || ""),
      mal: ani?.mal || existing?.mal || incoming?.mal,
      shikimori: ani?.shikimori || shiki?.shikimori || existing?.shikimori || incoming?.shikimori,
      poster: ani?.poster || shiki?.poster || base?.poster,
      name: {
        main: ani?.name?.main || shiki?.name?.main || base?.name?.main,
        english: ani?.name?.english || shiki?.name?.english,
        alternative: ani?.name?.alternative || shiki?.name?.alternative,
        original: ani?.name?.original || shiki?.name?.original
      },
      rating: ani?.rating || shiki?.rating || base?.rating,
      episodes: ani?.episodes?.length ? ani.episodes : base?.episodes || [],
      episodes_total: ani?.episodes_total || shiki?.episodes_total || base?.episodes_total
    };
  }

  function dedupeAnime(items) {
    const result = [];
    const ids = new Map();
    const titles = new Map();
    const malIds = new Map();

    items.forEach((item) => {
      if (!item) return;
      const id = animeIdKey(item);
      const malId = String(maliId(item) || "");
      const itemTitles = [...animeTitleKeys(item)];
      const idMatchIndex = id ? ids.get(id) : undefined;
      const malMatchIndex = malId ? malIds.get(malId) : undefined;
      let titleMatchIndex;
      for (const title of itemTitles) {
        if (titles.has(title)) {
          titleMatchIndex = titles.get(title);
          break;
        }
      }
      const matchIndex = malMatchIndex !== undefined
        ? malMatchIndex
        : idMatchIndex !== undefined
          ? idMatchIndex
          : titleMatchIndex;

      if (matchIndex === undefined) {
        const index = result.length;
        result.push(item);
        if (id) ids.set(id, index);
        if (malId) malIds.set(malId, index);
        itemTitles.forEach((title) => titles.set(title, index));
        return;
      }

      const replaced = result[matchIndex];
      result[matchIndex] = mergeAnimeItems(replaced, item);
      const merged = result[matchIndex];
      const mergedMalId = String(maliId(merged) || "");
      if (mergedMalId) malIds.set(mergedMalId, matchIndex);
      const mergedId = animeIdKey(merged);
      if (mergedId) ids.set(mergedId, matchIndex);
      animeTitleKeys(merged).forEach((title) => titles.set(title, matchIndex));
    });

    return result;
  }

  async function fetchApi(path, options = {}) {
    let lastError = null;
    for (const mirror of DB.api.mirrors) {
      try {
        const response = await fetch(mirror + path, options);
        if (!response.ok) throw new Error(`API ${response.status}`);
        return await response.json();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("AniLiberty API недоступне");
  }

  function unwrapItems(payload) {
    const items = payload?.data || payload?.releases || payload?.items || payload?.value || [];
    return items.map((item) => item && typeof item === "object"
      ? { ...item, _apiSource: "anilibria" }
      : item);
  }

  function unwrapRelease(payload) {
    const release = payload?.data || payload?.release || payload;
    return release && typeof release === "object"
      ? { ...release, _apiSource: "anilibria" }
      : release;
  }

  function getCvhTitleId(anime) {
    return String(
      anime?._maliId ||
      anime?._shikimoriId ||
      anime?.mal?.id ||
      anime?.malId ||
      anime?.shikimori?.id ||
      maliId(anime) ||
      ""
    );
  }

  function loadCvhScript() {
    if (window.customElements?.get("video-player")) return Promise.resolve();
    if (state.cvhScriptPromise) return state.cvhScriptPromise;

    state.cvhScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="https://cdnvideohub.com"]');
      if (existing) {
        existing.addEventListener("load", resolve, { once: true });
        existing.addEventListener("error", () => reject(new Error("CVH script unavailable")), { once: true });
        return;
      }

      const script = document.createElement("script");
      script.async = true;
      script.src = "https://cdnvideohub.com";
      script.onload = resolve;
      script.onerror = () => reject(new Error("CVH script unavailable"));
      document.head.append(script);
    });
    return state.cvhScriptPromise;
  }

  function mapShikimoriAnime(anime) {
    const malId = String(anime.id || "");
    const preview = anime.image?.preview || anime.image?.original;
    return {
      id: malId,
      _maliId: malId,
      _shikimoriId: malId,
      malId,
      mal: { id: Number(malId) },
      shikimori: { id: Number(malId), score: anime.score },
      title: anime.name,
      title_english: anime.name,
      title_japanese: anime.name,
      name: {
        main: anime.russian || anime.name,
        english: anime.name,
        alternative: anime.name
      },
      poster: {
        preview: preview ? `https://shikimori.io${preview}` : ""
      },
      customPoster: preview ? `https://shikimori.io${preview}` : "",
      year: Number(String(anime.aired_on || "").slice(0, 4)) || "",
      type: { value: String(anime.kind || "TV").toUpperCase(), description: String(anime.kind || "Тайтл").toUpperCase() },
      episodes_total: anime.episodes,
      episodes: [],
      is_ongoing: anime.status === "ongoing" || anime.status === "anons",
      rating: { average: Number(anime.score) || "" },
      genres: [],
      description: "",
      _apiSource: "shikimori",
      source: "shikimori"
    };
  }

  function getCatalogPagination(payload) {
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
      state.catalogItems = [];
      state.loadedItems = [];
      state.catalogPage = 1;
      state.catalogLoadedPages = 0;
      state.catalogTotal = null;
      state.catalogHasMore = true;
      state.catalogAutoLoading = false;
      state.shikimoriPage = 1;
      state.shikimoriHasMore = true;
      state.shikimoriLoading = false;
      state.shikimoriItems = [];
      $("#animeGrid").innerHTML = "";
      $("#searchInput").value = "";
      state.searchMode = false;
      fillGenreFilter([]);
    }
    if (!state.catalogHasMore) {
      updateCatalogStatus();
      return;
    }

    const generation = state.catalogGeneration;
    state.catalogLoading = true;
    $("#loadMoreCatalog").disabled = true;
    $("#loadMoreCatalog").textContent = "Завантаження...";
    setCatalogMessage("Завантажуємо повний каталог AniLiberty...");

    try {
      const path = `${DB.api.catalog}?limit=${state.catalogLimit}&page=${state.catalogPage}`;
      const payload = await fetchApi(path);
      if (generation !== state.catalogGeneration) return;
      const items = unwrapItems(payload);
      const pagination = getCatalogPagination(payload);
      if (Number.isFinite(pagination.total)) state.catalogTotal = pagination.total;

      const before = state.catalogItems.length;
      state.catalogItems = dedupeAnime([...state.catalogItems, ...items]);
      state.catalogLoadedPages += items.length ? 1 : 0;
      fillGenreFilter(state.catalogItems);

      if (state.searchMode) {
        applyClientFilters();
      } else if (!reset) {
        appendCatalogCards(state.catalogItems.slice(before));
      } else {
        appendCatalogCards(state.catalogItems);
      }

      if (!items.length) {
        state.catalogHasMore = false;
      } else if (Number.isFinite(pagination.totalPages) && state.catalogPage >= pagination.totalPages) {
        state.catalogHasMore = false;
      } else {
        state.catalogPage += 1;
        state.catalogHasMore = true;
      }
      updateCatalogStatus();
      seedStarterHistory();
    } catch (error) {
      if (generation !== state.catalogGeneration) return;
      console.error(error);
      state.catalogHasMore = false;
      setCatalogMessage("Каталог тимчасово недоступний. Спробуйте оновити базу в панелі розробника.");
    } finally {
      if (generation === state.catalogGeneration) {
        state.catalogLoading = false;
        $("#loadMoreCatalog").disabled = true;
        $("#loadMoreCatalog").textContent = "Автоматичне завантаження...";
        $("#loadMoreCatalog").hidden = true;
      }
    }
  }

  async function fetchInitialCatalog(force = false) {
    await loadCatalogPage(force);
    await loadAllCatalogPages();
  }

  async function loadShikimoriPage(reset = false) {
    if (state.shikimoriLoading) return;
    if (reset) {
      state.shikimoriGeneration += 1;
      state.shikimoriPage = 1;
      state.shikimoriHasMore = true;
      state.shikimoriItems = [];
    }
    if (!state.shikimoriHasMore) return;

    const generation = state.shikimoriGeneration;
    state.shikimoriLoading = true;
    try {
      const response = await fetch(
        `${DB.api.shikimori}?page=${state.shikimoriPage}&limit=50&order=ranked`
      );
      if (!response.ok) throw new Error(`Shikimori returned ${response.status}`);
      const payload = await response.json();
      if (generation !== state.shikimoriGeneration) return;
      const items = payload.map(mapShikimoriAnime);
      state.shikimoriItems = dedupeAnime([...state.shikimoriItems, ...items]);
      state.catalogItems = dedupeAnime([...state.catalogItems, ...items]);
      fillGenreFilter(state.catalogItems);

      if (!state.searchMode) {
        appendCatalogCards(state.catalogItems);
      } else {
        applyClientFilters();
      }

      state.shikimoriPage += 1;
      state.shikimoriHasMore = items.length === 50;
      updateCatalogStatus();
      updateAdminCatalogStats();
      seedStarterHistory();
    } catch (error) {
      if (generation !== state.shikimoriGeneration) return;
      console.error("Не вдалося завантажити Shikimori:", error);
      showToast("Shikimori тимчасово недоступний.");
    } finally {
      if (generation === state.shikimoriGeneration) {
        state.shikimoriLoading = false;
      }
    }
  }

  function observeShikimoriLoading() {
    if (!("IntersectionObserver" in window)) return;
    if (state.shikimoriObserver) state.shikimoriObserver.disconnect();
    state.shikimoriObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) &&
          state.shikimoriHasMore &&
          !state.searchMode) {
        loadShikimoriPage();
      }
    }, { rootMargin: "700px" });
    state.shikimoriObserver.observe($("#catalogSentinel"));
  }

  async function loadAllShikimoriPages() {
    const generation = state.shikimoriGeneration;
    while (state.shikimoriHasMore &&
           generation === state.shikimoriGeneration &&
           !state.searchMode) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (generation !== state.shikimoriGeneration || state.searchMode) break;
      await loadShikimoriPage(false);
    }
  }

  async function loadAllCatalogPages() {
    if (state.catalogAutoLoading) return;
    state.catalogAutoLoading = true;
    const generation = state.catalogGeneration;

    try {
      while (state.catalogHasMore &&
             generation === state.catalogGeneration) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (generation !== state.catalogGeneration) break;
        await loadCatalogPage(false);
      }
    } finally {
      if (generation === state.catalogGeneration) {
        state.catalogAutoLoading = false;
      }
    }
  }

  async function liveSearch() {
    const query = $("#searchInput").value.trim();
    const requestId = ++state.searchRequestId;
    if (!query) {
      state.searchMode = false;
      state.searchQuery = "";
      state.loadedItems = [];
      applyClientFilters();
      updateCatalogStatus();
      return;
    }

    state.searchMode = true;
    state.searchQuery = query;
    const localMatches = state.catalogItems.filter((item) => matchesQuery(item, query));
    state.loadedItems = dedupeAnime(localMatches);
    applyClientFilters();
    setCatalogMessage("Шукаємо по всій базі AniLiberty і Shikimori...");

    try {
      const [aniResult, shikimoriResult] = await Promise.allSettled([
        fetchApi(`${DB.api.search}?query=${encodeURIComponent(query)}&limit=100`),
        fetch(`${DB.api.shikimori}?search=${encodeURIComponent(query)}&limit=50`)
          .then((response) => {
            if (!response.ok) throw new Error(`Shikimori returned ${response.status}`);
            return response.json();
          })
      ]);
      if (requestId !== state.searchRequestId || !state.searchMode) return;

      const aniItems = aniResult.status === "fulfilled"
        ? unwrapItems(aniResult.value)
        : [];
      const shikimoriItems = shikimoriResult.status === "fulfilled"
        ? shikimoriResult.value.map(mapShikimoriAnime)
        : [];
      state.loadedItems = dedupeAnime([...aniItems, ...shikimoriItems, ...localMatches]);
      fillGenreFilter([...state.catalogItems, ...state.loadedItems]);
      applyClientFilters();
      setCatalogMessage(state.loadedItems.length
        ? `Знайдено у каталозі: ${state.loadedItems.length}`
        : "За вашим запитом нічого не знайдено.");
    } catch (error) {
      if (requestId !== state.searchRequestId) return;
      setCatalogMessage("Пошук тимчасово недоступний. Показано локальні результати.");
    }
  }

  function matchesQuery(release, query) {
    const normalized = String(query || "").trim().toLocaleLowerCase("uk");
    if (!normalized) return false;
    return [
      release.name?.main,
      release.name?.english,
      release.name?.alternative,
      release.name?.original,
      release.title,
      release.alias
    ].some((name) => String(name || "").toLocaleLowerCase("uk").includes(normalized));
  }

  function fillGenreFilter(items) {
    const select = $("#genreFilter");
    const selected = select.value;
    const genres = new Map();
    items.forEach((item) => {
      (item.genres || []).forEach((genre) => {
        const name = genre?.name || genre?.ru || genre?.label || genre;
        if (typeof name === "string" && name.trim()) {
          genres.set(name.trim().toLocaleLowerCase("uk"), name.trim());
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
    const genre = $("#genreFilter").value.trim().toLocaleLowerCase("uk");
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
          String(genreItem?.name || genreItem?.ru || genreItem?.label || genreItem)
            .toLocaleLowerCase("uk").includes(genre)
        );
        if (!matches) return false;
      }
      return true;
    });
  }

  function applyClientFilters() {
    const source = state.searchMode ? state.loadedItems : state.catalogItems;
    renderCatalog(filterItems(source));
  }

  function animeCardMarkup(item) {
    const rating = item.rating?.average ?? item.mal?.rating ?? item.shikimori?.rating;
    const type = item.type?.description || item.type?.value || item.type || "Тайтл";
    const cardId = maliId(item) || item.id || item.alias;
    return `
      <article class="anime-card" data-anime-id="${escapeHtml(cardId)}" data-anime-title="${escapeHtml(normalizeAnimeTitle(titleOf(item)))}" tabindex="0">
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
    const uniqueItems = dedupeAnime(items);
    const existing = [...grid.querySelectorAll(".anime-card")];
    const toAppend = uniqueItems.filter((item) => {
      const id = animeIdKey(item);
      const titles = [...animeTitleKeys(item)];
      const matchingCard = existing.find((card) =>
        (id && card.dataset.animeId === id) ||
        titles.some((title) => normalizeAnimeTitle(card.dataset.animeTitle) === title)
      );
      if (matchingCard) {
        if (isAniLibriaAnime(item)) matchingCard.outerHTML = animeCardMarkup(item);
        return false;
      }
      return true;
    });
    if (toAppend.length) grid.insertAdjacentHTML("beforeend", toAppend.map(animeCardMarkup).join(""));
  }

  function renderCatalog(items) {
    const uniqueItems = dedupeAnime(items);
    $("#animeGrid").innerHTML = uniqueItems.length
      ? uniqueItems.map(animeCardMarkup).join("")
      : '<div class="catalog-status empty-catalog">За вибраними фільтрами нічого не знайдено.</div>';
    updateCatalogStatus();
  }

  function setCatalogMessage(message) {
    $("#catalogStatus").textContent = message;
  }

  function updateCatalogStatus() {
    if (state.searchMode) return;
    const totalText = state.catalogTotal
      ? `Завантажено ${state.catalogItems.length.toLocaleString("uk-UA")} з ${state.catalogTotal.toLocaleString("uk-UA")} тайтлів`
      : `Завантажено ${state.catalogItems.length.toLocaleString("uk-UA")} тайтлів`;
    setCatalogMessage(state.catalogHasMore
      ? `${totalText} · AniLibria завантажується; Shikimori підвантажується при прокручуванні`
      : `${totalText} · AniLibria завантажена; Shikimori підвантажується при прокручуванні`);
    $("#loadMoreCatalog").hidden = true;
    updateAdminCatalogStats();
  }

  function updateAdminCatalogStats(message = "") {
    $("#adminAnimeCount").textContent = state.catalogItems.length.toLocaleString("uk-UA");
    $("#adminPagesCount").textContent = state.catalogLoadedPages.toLocaleString("uk-UA");
    $("#adminCatalogStatus").textContent = message || (state.catalogHasMore
      ? "База AniLibria завантажується пагінаціями; Shikimori — автоматично при прокручуванні."
      : "Усі доступні сторінки AniLibria завантажено; Shikimori — при прокручуванні.");
  }

  async function openPlayer(releaseId) {
    const requestId = ++state.watchRequestId;
    state.watchReturnPage = state.activePage;
    const selected = [...state.catalogItems, ...state.loadedItems].find((item) => {
      const cardId = String(item.id || item.alias || item._anilibriaId || item._shikimoriId || "");
      const malId = String(maliId(item) || "");
      return cardId === String(releaseId) || malId === String(releaseId);
    }) || { id: releaseId, name: { main: "Завантаження..." }, genres: [] };

    state.currentAnime = selected;
    openWatchPage(selected);
    saveHistory(selected);

    const anilibriaId = selected._anilibriaId || (isAniLibriaAnime(selected) ? selected.id : "");
    if (!anilibriaId) {
      setPlayerProvider("voice");
      return;
    }

    try {
      const payload = await fetchApi(`${DB.api.detail}/${encodeURIComponent(anilibriaId)}`);
      if (requestId !== state.watchRequestId) return;
      const release = unwrapRelease(payload);
      release._maliId = String(selected._maliId || release.mal?.id || release.shikimori?.id || "");
      release._shikimoriId = String(selected._shikimoriId || release.shikimori?.id || release.mal?.id || "");
      release._anilibriaId = String(anilibriaId);
      state.currentAnime = release;
      renderWatchDetails(release);
      renderWatchCollections();
      renderAnimeComments();
      renderEpisodeGrid(release.episodes || []);
      if (release.episodes?.length) {
        setPlayerProvider("aniliberty");
        selectEpisode(0);
      } else {
        setPlayerProvider("voice");
        $("#videoPlaceholder").classList.remove("hidden");
        $("#videoPlaceholder").querySelector("p").textContent = "Публічні серії для цього тайтлу відсутні.";
      }
      saveHistory(release);
    } catch (error) {
      if (requestId !== state.watchRequestId) return;
      $("#watchDescription").textContent = "Не вдалося завантажити повний опис. Спробуйте відкрити тайтл ще раз.";
      $("#episodeGrid").innerHTML = '<p class="episode-empty">Не вдалося завантажити серії.</p>';
      $("#videoPlaceholder").querySelector("p").textContent = "Потік серій тимчасово недоступний.";
      setPlayerProvider("voice");
      console.error(error);
    }
  }

  function openWatchPage(release) {
    stopPlayerPlayback();
    state.currentEpisode = null;
    state.currentEpisodeIndex = 0;
    const anilibriaId = release._anilibriaId || (isAniLibriaAnime(release) ? release.id : "");
    state.playerProvider = anilibriaId ? "aniliberty" : "voice";
    setPlayerProvider(state.playerProvider);
    $("#homeCatalogView").hidden = true;
    $("#watchPage").hidden = false;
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
    stopPlayerPlayback();
    $("#cvhPlayer").hidden = true;
    $("#cvhPlayer").innerHTML = "";
    $("#watchPage").hidden = true;
    $("#homeCatalogView").hidden = false;
    state.activePage = state.watchReturnPage;
    setActiveNavigation(state.activePage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderWatchDetails(release) {
    const originalTitle = release.name?.original || release.name?.alternative ||
      release.name?.english || release.title_english || "Оригінальну назву не вказано";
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

    $("#watchGenres").innerHTML = (release.genres || []).map((genre) => {
      const name = genre?.name || genre?.ru || genre?.label || genre;
      return typeof name === "string" && name.trim()
        ? `<button type="button" data-watch-genre="${escapeHtml(name.trim().toLocaleLowerCase("uk"))}">${escapeHtml(name.trim())}</button>`
        : "";
    }).join("");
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

  function selectEpisode(index) {
    const episodes = state.currentAnime?.episodes || [];
    const episode = episodes[index];
    if (!episode) return;
    state.currentEpisodeIndex = index;
    state.currentEpisode = episode;
    $("#currentEpisodeTitle").textContent = `Серія ${episode.ordinal || index + 1}${episode.name ? ` · ${episode.name}` : ""}`;
    renderEpisodeGrid(episodes);
    renderVoiceOptions();
    loadEpisodeStream();
    saveHistory(state.currentAnime, episode, index);
  }

  function getEpisodeSource(episode, quality) {
    if (!episode) return "";
    const direct = episode[`hls_${quality}`] || episode[`hls${quality}`];
    if (typeof direct === "string") return direct;
    const hls = episode.hls || episode.stream || episode.sources;
    if (typeof hls === "string") return hls;
    if (hls && typeof hls === "object") {
      return hls[quality] || hls[`hls_${quality}`] || hls[`${quality}p`] ||
        hls.find?.((source) => String(source.quality).replace("p", "") === quality)?.url || "";
    }
    if (Array.isArray(hls)) {
      const match = hls.find((source) =>
        String(source.quality || source.label || "").replace("p", "") === quality
      );
      return match?.url || match?.src || match?.file || hls[0]?.url || hls[0]?.src || "";
    }
    return "";
  }

  function loadEpisodeStream() {
    if (state.playerProvider !== "aniliberty") return;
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
      $("#videoPlaceholder").querySelector("p").textContent =
        "Потік цієї серії недоступний. Можна відкрити локальний відеофайл.";
      $("#playerSourceNote").textContent = "AniLiberty · Потік недоступний";
      return;
    }

    $("#videoPlaceholder").classList.remove("hidden");
    $("#videoPlaceholder").querySelector("p").textContent = "Завантажуємо відео...";
    $("#playerSourceNote").textContent = `AniLiberty · ${state.currentQuality}p`;
    video.onloadeddata = () => $("#videoPlaceholder").classList.add("hidden");
    video.onerror = () => {
      $("#videoPlaceholder").classList.remove("hidden");
      $("#videoPlaceholder").querySelector("p").textContent =
        "Не вдалося відтворити потік. Спробуйте іншу якість або локальний файл.";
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
            "Не вдалося відтворити потік. Спробуйте іншу якість.";
        }
      });
      state.hls.loadSource(source);
      state.hls.attachMedia(video);
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = source;
      video.onloadedmetadata = () => $("#videoPlaceholder").classList.add("hidden");
    } else {
      $("#videoPlaceholder").querySelector("p").textContent =
        "Цей браузер не підтримує HLS. Скористайтеся сучасним Chrome, Edge, Firefox або Safari.";
    }
  }

  function renderVoiceOptions() {
    const control = $("#voiceControl");
    const select = $("#voiceSelect");
    const episode = state.currentEpisode;
    const release = state.currentAnime;
    const labels = [
      episode?.voice,
      episode?.dub,
      episode?.voiceActing,
      episode?.voice_acting,
      release?.player?.voices,
      release?.voices,
      release?.teams
    ].flatMap((value) => Array.isArray(value) ? value : value ? [value] : []);

    const tracks = state.hls?.audioTracks || [];
    const options = tracks.length
      ? tracks.map((track, index) => track.name || track.lang || `Озвучка ${index + 1}`)
      : [...new Set(labels.map((label) => typeof label === "string"
        ? label
        : label?.name || label?.title || label?.label).filter(Boolean))];

    if (!options.length) {
      control.hidden = true;
      select.innerHTML = "";
      return;
    }
    select.innerHTML = options.map((label, index) =>
      `<option value="${index}">${escapeHtml(label)}</option>`
    ).join("");
    control.hidden = false;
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
  }

  function setPlayerProvider(provider) {
    state.playerProvider = provider;
    $$("#playerProviderSwitch [data-player-provider]").forEach((button) => {
      const active = button.dataset.playerProvider === provider;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    const video = $("#playerVideo");
    const cvh = $("#cvhPlayer");
    if (provider === "voice") {
      stopPlayerPlayback();
      video.hidden = true;
      $("#videoPlaceholder").classList.add("hidden");
      $("#voiceControl").hidden = true;
      $$("#qualitySwitch button").forEach((button) => button.disabled = true);
      cvh.hidden = false;
      cvh.innerHTML = '<p class="cvh-loading">Завантаження плеєра...</p>';
      $("#playerSourceNote").textContent = "Усі озвучки";
      const titleId = getCvhTitleId(state.currentAnime);
      if (!titleId) {
        cvh.innerHTML = '<p class="cvh-unavailable">Для цього тайтлу немає ідентифікатора MAL/Shikimori.</p>';
        return;
      }
      loadCvhScript()
        .then(() => {
          if (state.playerProvider !== "voice") return;
          cvh.innerHTML = `
            <video-player
              id="myPlayer"
              data-publisher-id="10808"
              data-aggregator="mali"
              data-title-id="${escapeHtml(titleId)}"
            ></video-player>`;
        })
        .catch(() => {
          if (state.playerProvider !== "voice") return;
          cvh.innerHTML = '<p class="cvh-unavailable">Не вдалося завантажити плеєр усіх озвучок.</p>';
        });
    } else if (provider === "aniliberty") {
      cvh.hidden = true;
      cvh.innerHTML = "";
      video.hidden = false;
      $$("#qualitySwitch button").forEach((button) => button.disabled = false);
      $("#playerSourceNote").textContent = "AniLiberty";
      loadEpisodeStream();
    }
  }

  function getUsers() {
    return readStorage(DB.storage.users, []);
  }

  function getCurrentUser() {
    return readStorage(DB.storage.currentUser, null);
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
      const user = { nickname, password, avatar: nickname[0].toUpperCase(), role: "user" };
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
            ${canDelete ? `<button class="delete-message" type="button" data-delete-message="${escapeHtml(message.id)}" title="Видалити">×</button>` : ""}
            ${canReport ? `<button class="report-message" type="button" data-report-message="${escapeHtml(message.id)}" title="Поскаржитися">⚑</button>` : ""}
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
    state.searchQuery = "";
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
    const episodeNumber = episode?.ordinal || episodeIndex + 1;
    const record = {
      id: maliId(release) || release.id || release.alias,
      title: titleOf(release),
      poster: posterUrl(release),
      episodeLabel: `Серія ${episodeNumber} • Нещодавно`,
      time: Date.now(),
      anime: release
    };
    history[state.currentUser.nickname] = [
      record,
      ...history[state.currentUser.nickname].filter((item) => String(item.id) !== String(record.id))
    ].slice(0, 30);
    writeStorage(DB.storage.history, history);
    renderHistory();
  }

  function seedStarterHistory() {
    const user = getCurrentUser();
    if (!user || !state.catalogItems.length) return;
    const history = readStorage(DB.storage.history, {});
    if (history[user.nickname]?.length) return;
    history[user.nickname] = state.catalogItems.slice(0, 3).map((anime, index) => ({
      id: maliId(anime) || anime.id || anime.alias,
      title: titleOf(anime),
      poster: posterUrl(anime),
      episodeLabel: "Серія 1 • Нещодавно",
      time: Date.now() - index * 60000
    }));
    writeStorage(DB.storage.history, history);
    renderHistory();
  }

  function renderHistory() {
    const list = $("#historyList");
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
        aria-label="Відкрити ${escapeHtml(item.title)}" tabindex="0">
        <img src="${escapeHtml(item.poster)}" alt="" loading="lazy">
        <div class="history-copy">
          <strong>${escapeHtml(item.title)}</strong>
          <span>${escapeHtml(item.episodeLabel || "Нещодавно")}</span>
        </div>
      </article>`).join("") || '<p class="catalog-status">Тут з’являться переглянуті тайтли.</p>';
  }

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
      await fetchInitialCatalog(true);
    } finally {
      button.disabled = false;
      button.textContent = "Оновити базу релізів";
    }
  }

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
    $("#popularSearches").addEventListener("click", (event) => {
      const button = event.target.closest("[data-popular-query]");
      if (!button) return;
      $("#searchInput").value = button.dataset.popularQuery;
      liveSearch();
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
    $("#playerProviderSwitch").addEventListener("click", (event) => {
      const button = event.target.closest("[data-player-provider]");
      if (button) setPlayerProvider(button.dataset.playerProvider);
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
    $("#voiceSelect").addEventListener("change", (event) => {
      if (state.hls) state.hls.audioTrack = Number(event.target.value);
    });
    $("#fullscreenButton").addEventListener("click", async () => {
      const videoWrap = $("#videoWrap");
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (videoWrap.requestFullscreen) await videoWrap.requestFullscreen();
      else if ($("#playerVideo").webkitEnterFullscreen) $("#playerVideo").webkitEnterFullscreen();
    });
    $("#watchCollections").addEventListener("click", (event) => {
      const button = event.target.closest("[data-collection]");
      if (button) toggleWatchCollection(button.dataset.collection);
    });
    $("#watchGenres").addEventListener("click", (event) => {
      const button = event.target.closest("[data-watch-genre]");
      if (!button) return;
      closeWatchPage();
      const select = $("#genreFilter");
      select.value = button.dataset.watchGenre;
      applyClientFilters();
    });
    $("#commentForm").addEventListener("submit", postAnimeComment);

    $$("[data-close-admin]").forEach((button) => button.addEventListener("click", closeAdminModal));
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

  function init() {
    seedChat();
    fillYearFilter();
    bindEvents();
    updateHeader();
    renderChat();
    renderHistory();
    updateAdminReportCount();
    if (readStorage(DB.storage.theme, "light") === "dark") {
      document.body.classList.add("dark-theme");
    }
    fetchInitialCatalog(false);
    loadShikimoriPage(true);
    observeShikimoriLoading();
    loadAllShikimoriPages();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
