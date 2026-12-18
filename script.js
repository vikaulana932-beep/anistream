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
    catalogObserver: null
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
        if (!response.ok) throw new Error(`API повернув статус ${response.status}`);
        return await response.json();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("AniLiberty API недоступне");
  }

  function unwrapItems(payload) {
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
      $("#searchInput").value = "";
      $("#animeGrid").innerHTML = "";
    }
    if (state.catalogLoading) return;
    const generation = state.catalogGeneration;
    state.catalogLoading = true;
    setCatalogMessage("Завантажуємо перші 60 тайтлів...");

    try {
      const [firstPayload, secondPayload] = await Promise.all([
        fetchApi(`${DB.api.catalog}?limit=50&page=1`),
        fetchApi(`${DB.api.catalog}?limit=50&page=2`)
      ]);
      if (generation !== state.catalogGeneration) return;

      const firstItems = unwrapItems(firstPayload).slice(0, 50);
      const secondItems = unwrapItems(secondPayload).slice(0, 10);
      const items = dedupeAnime([...firstItems, ...secondItems]).slice(0, INITIAL_CARD_COUNT);
      const pagination = getPagination(firstPayload);
      if (Number.isFinite(pagination.total)) state.catalogTotal = pagination.total;

      state.catalog = dedupeAnime([...state.catalog, ...items]);
      state.catalogPage = 2;
      state.catalogPageOffset = 10;
      state.catalogPagesLoaded = 2;
      state.catalogHasMore = true;
      fillGenreFilter(state.catalog);
      renderCatalog(state.catalog);
      updateCatalogStatus();
    } catch (error) {
      if (generation !== state.catalogGeneration) return;
      console.error(error);
      setCatalogMessage("Не вдалося завантажити стартову порцію AniLiberty.");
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
    const el = $("#catalogStatus");
    if (el) el.textContent = message;
  }

  function updateCatalogStatus() {
    if (!$("#watchPage").hidden && state.currentAnime) {
      renderSimilarAnime(state.currentAnime);
    }
    if (state.searchMode) return;
    const total = `Завантажено ${state.catalog.length.toLocaleString("uk-UA")} унікатальних тайтлів`;
    setCatalogMessage(state.catalogHasMore
      ? `${total} · Завантаження наступної порції`
      : `${total} · Вся база завантажена`);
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

    if (selected._source === "jikan") {
      saveHistory(selected);
      const trailerUrl = selected.trailer?.embed_url || selected.trailer?.url;
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(titleOf(selected) + " anime trailer")}`;
      $("#episodeGrid").innerHTML = '<p class="episode-empty">Прямі серії AniLiberty для цього тайтлу недоступні.</p>';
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
      const payload = await fetchApi(`${DB.api.detail}/${encodeURIComponent(releaseId)}`);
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
        saveHistory(release);
      }
    } catch (error) {
      if (requestId !== state.watchRequestId) return;
      $("#watchDescription").textContent = "Не вдалося завантажити повний опис.";
      $("#episodeGrid").innerHTML = '<p class="episode-empty">Не вдалося завантажити серії.</p>';
      $("#videoPlaceholder").querySelector("p").textContent = "Серії тимчасово недоступні.";
      console.error(error);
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
    stopPlayerPlayback();
    state.currentEpisode = null;
    state.currentEpisodeIndex = 0;
    $("#franchiseBlock").hidden = true;
    $("#franchiseList").innerHTML = "";
    $("#videoPlaceholder").innerHTML =
      '<span>▶</span><p>Оберіть серію нижче, щоб почати перегляд</p>';
    $("#videoPlaceholder").style.pointerEvents = "none";
    $("#homeCatalogView").hidden = true;
    $("#historyPage").hidden = true;
    $("#chatPage").hidden = true;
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
    saveCurrentPlaybackProgress(true);
    stopPlayerPlayback();
    $("#franchiseBlock").hidden = true;
    $("#franchiseList").innerHTML = "";
    $("#watchPage").hidden = true;
    const returnToHistory = state.watchReturnPage === "history";
    $("#historyPage").hidden = !returnToHistory;
    $("#chatPage").hidden = state.watchReturnPage !== "chat";
    $("#homeCatalogView").hidden = returnToHistory || state.watchReturnPage === "chat";
    state.activePage = state.watchReturnPage;
    setActiveNavigation(state.activePage);
    window.scrollTo({ top: 0, behavior: "smooth" });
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
    $("#currentEpisodeTitle").textContent =
      `Серія ${episode.ordinal || index + 1}${episode.name ? ` · ${episode.name}` : ""}`;
    renderEpisodeGrid(episodes);
    loadEpisodeStream(historyEntry);
    if (!historyEntry) {
      saveHistory(state.currentAnime, episode, index, { currentTime: 0, duration: 0 });
    }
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
      saveHistory(state.currentAnime, episode, state.currentEpisodeIndex, {
        currentTime: video.currentTime,
        duration: video.duration
      });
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

  function getCurrentUser() {
    return readStorage(DB.storage.currentUser, null);
  }

  function getGuestIdForChat() {
    return getGuestId();
  }

  function updateHeader() {
    const button = $("#authButton");
    state.currentUser = getCurrentUser();
    const developerButton = $("#developerLoginButton");
    const adminButton = $("#openAdminButton");
    const logoutButton = $("#logoutButton");
    const regularLoginButton = $("#regularLoginButton");
    const headerDeveloperButton = $("#developerHeaderButton");

    if (!state.currentUser) {
      button.classList.remove("admin");
      button.innerHTML =
        '<span class="header-button-icon" aria-hidden="true">⌁</span><span>Вхід</span>';
      developerButton.hidden = false;
      regularLoginButton.hidden = false;
      adminButton.hidden = true;
      logoutButton.hidden = true;
      headerDeveloperButton.classList.remove("admin");
      headerDeveloperButton.innerHTML =
        '<span class="header-button-icon" aria-hidden="true">◆</span><span>Адмін</span>';
      headerDeveloperButton.dataset.adminAction = "login";
      renderHistory();
      return;
    }

    const isAdmin = state.currentUser.role === "admin";
    button.classList.toggle("admin", isAdmin);
    button.innerHTML =
      '<span class="header-button-icon" aria-hidden="true">●</span>' +
      `<span>${escapeHtml(state.currentUser.nickname)}</span>` +
      ' <span aria-hidden="true">⌄</span>';
    developerButton.hidden = true;
    regularLoginButton.hidden = true;
    adminButton.hidden = !isAdmin;
    logoutButton.hidden = false;
    headerDeveloperButton.classList.toggle("admin", isAdmin);
    headerDeveloperButton.innerHTML = isAdmin
      ? '<span class="header-button-icon" aria-hidden="true">◆</span><span>Панель керування</span>'
      : '<span class="header-button-icon" aria-hidden="true">◆</span><span>Адмін</span>';
    headerDeveloperButton.dataset.adminAction = isAdmin ? "open" : "login";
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
      showToast("Акаунт створено.");
      return;
    }
    if (nickname.toLowerCase() === ADMIN_LOGIN && password === ADMIN_PASSWORD) {
      const admin = { nickname: "admin", password: ADMIN_PASSWORD, avatar: "A", role: "admin" };
      writeStorage(DB.storage.currentUser, admin);
      closeAuthModal();
      updateHeader();
      renderChat();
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
    showToast("Вхід виконано");
  }

  function logout() {
    localStorage.removeItem(DB.storage.currentUser);
    updateHeader();
    renderChat();
    showToast("Ви вийшли з акаунта");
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
    if (page === "chat") {
      if (!$("#watchPage").hidden) closeWatchPage();
      $("#historyPage").hidden = true;
      $("#homeCatalogView").hidden = true;
      $("#chatPage").hidden = false;
      state.activePage = "chat";
      setActiveNavigation(page);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (!$("#watchPage").hidden) closeWatchPage();
    $("#historyPage").hidden = true;
    $("#chatPage").hidden = true;
    $("#homeCatalogView").hidden = false;
    resetCatalogFilters();
    state.ongoingOnly = page === "ongoing";
    state.activePage = page;
    setActiveNavigation(page);
    applyClientFilters();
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

  function saveHistory(release, episode = null, episodeIndex = -1, progress = null) {
    const user = getCurrentUser();
    if (!user) return;
    const history = readStorage(DB.storage.history, {});
    const userHistory = Array.isArray(history[user.nickname]) ? history[user.nickname] : [];
    const episodeNumber = episode?.ordinal ?? (episodeIndex >= 0 ? episodeIndex + 1 : null);
    const video = $("#playerVideo");
    const currentTime = Number.isFinite(progress?.currentTime)
      ? Math.max(0, progress.currentTime)
      : Number.isFinite(video.currentTime) ? Math.max(0, video.currentTime) : 0;
    const duration = Number.isFinite(progress?.duration)
      ? Math.max(0, progress.duration)
      : Number.isFinite(video.duration) ? Math.max(0, video.duration) : 0;
    const record = {
      id: itemId(release),
      title: titleOf(release),
      poster: posterUrl(release),
      episodeLabel: episodeNumber === null ? "Перегляд" : `Серія ${episodeNumber}`,
      episodeOrdinal: episodeNumber,
      episodeIndex: episodeIndex >= 0 ? episodeIndex : null,
      currentTime,
      duration,
      time: Date.now()
    };
    const episodeKey = episodeNumber === null ? "unknown" : String(episodeNumber);
    history[user.nickname] = [
      record,
      ...userHistory.filter((item) => {
        if (String(item.id) !== String(record.id)) return true;
        const previousEpisode = historyEpisodeNumber(item);
        if (previousEpisode === null) return episodeNumber === null;
        return String(previousEpisode) !== episodeKey;
      })
    ];
    writeStorage(DB.storage.history, history);
    renderHistory();
  }

  function saveCurrentPlaybackProgress(force = false) {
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

  function renderHistory() {
    const strip = $("#historyList");
    const fullList = $("#fullHistoryList");
    const nextButton = $("#historyNext");
    const clearButton = $("#clearHistoryButton");
    const user = getCurrentUser();
    if (!user) {
      const message = '<p class="history-empty">Увійдіть, щоб зберігати історію перегляду.</p>';
      strip.innerHTML = message;
      fullList.innerHTML = message;
      nextButton.hidden = true;
      clearButton.hidden = true;
      return;
    }

    const items = getUserHistory().slice().sort((left, right) =>
      Number(right.time || 0) - Number(left.time || 0)
    );
    nextButton.hidden = items.length < 2;
    clearButton.hidden = items.length === 0;
    strip.innerHTML = items.length
      ? items.slice(0, 20).map(renderHistoryCard).join("")
      : '<p class="history-empty">Тут з’являться переглянуті серії.</p>';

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
    $("#homeCatalogView").hidden = true;
    $("#watchPage").hidden = true;
    $("#chatPage").hidden = true;
    $("#historyPage").hidden = false;
    state.activePage = "history";
    setActiveNavigation("history");
    renderHistory();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeHistoryPage() {
    $("#historyPage").hidden = true;
    $("#homeCatalogView").hidden = false;
    state.activePage = "home";
    setActiveNavigation("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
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

  // Admin panel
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
      await loadInitialSixty(true);
      await loadFullCatalogInBackground();
      await loadJikanCatalogInBackground();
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
    $("#randomAnimeButton").addEventListener("click", openRandomAnime);
    $("#developerHeaderButton").addEventListener("click", () => {
      if ($("#developerHeaderButton").dataset.adminAction === "open") {
        openAdminModal();
        return;
      }
      setAuthMode("login");
      openAuthModal();
      $("#authNickname").value = "admin";
      $("#authPassword").focus();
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
    });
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
      updateThemeButton();
    });
    $("#historyToggle").addEventListener("click", openHistoryPage);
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

  function updateThemeButton() {
    const button = $("#themeButton");
    const isDark = document.body.classList.contains("dark-theme");
    const action = isDark ? "Увімкнути світлу тему" : "Увімкнути темну тему";
    button.textContent = isDark ? "☾" : "☀";
    button.title = action;
    button.setAttribute("aria-label", action);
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
    updateThemeButton();
    loadInitialSixty().finally(() => {
      loadFullCatalogInBackground();
      loadJikanCatalogInBackground();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
