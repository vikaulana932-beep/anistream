// AniStream — публічні налаштування AniLibria/AniLiberty, Shikimori, CVH та сховище.
window.AniDatabase = {
  api: {
    mirrors: [
      "https://aniliberty.top",
      "https://anilibria.top",
      "https://api.anilibria.tv"
    ],
    catalog: "/api/v1/anime/catalog/releases",
    search: "/api/v1/app/search/releases",
    detail: "/api/v1/anime/releases",
    shikimori: "https://shikimori.io/api/animes"
  },

  cvh: {
    script: "https://cdnvideohub.com",
    publisherId: "10808",
    aggregator: "mali"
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
  },

  catalog: {
    pageLimit: 50,
    backgroundDelayMs: 400
  }
};
