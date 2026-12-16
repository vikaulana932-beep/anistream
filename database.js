// database.js — налаштування API та назви ключів localStorage.
// Змінюючи адреси тут, решта JavaScript-коду не потребує редагування.

window.AniDatabase = {
  api: {
    catalog: "https://aniliberty.top/api/v1/anime/catalog/releases",
    search: "https://aniliberty.top/api/v1/app/search/releases",
    jikanSearch: "https://api.jikan.moe/v4/anime",
    jikanTop: "https://api.jikan.moe/v4/top/anime",
    detail: "https://aniliberty.top/api/v1/anime/releases"
  },
  storage: {
    users: "anistream_users",
    currentUser: "anistream_current_user",
    chat: "anistream_chat",
    reports: "anistream_reports",
    collections: "anistream_collections",
    animeComments: "anistream_anime_comments",
    history: "anistream_history",
    theme: "anistream_theme"
  }
};
