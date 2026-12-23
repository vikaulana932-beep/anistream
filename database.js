window.AniDatabase = {
  api: {
    catalog: "/api/v1/anime/catalog/releases",
    search: "/api/v1/app/search/releases",
    franchise: "/api/v1/anime/franchises/release/",
    detail: "/api/v1/anime/releases/",
    jikanSearch: "https://jikan.moe",
    jikanCatalog: "https://jikan.moe",
    mirrors: [
      "https://aniliberty.top",
      "https://anilibria.top"
    ]
  },
  storage: {
    users: "anistream_users",
    currentUser: "anistream_current_user",
    chat: "anistream_chat",
    reports: "anistream_reports",
    history: "anistream_history",
    collections: "anistream_collections",
    animeComments: "anistream_anime_comments",
    theme: "anistream_theme",
    news: "anistream_news"
  },
  firebaseConfig: {
    apiKey: "AIzaSyD-PLACEHOLDER-YOUR-FIREBASE-KEY",
    authDomain: "anistream-cloud.firebaseapp.com",
    projectId: "anistream-cloud",
    storageBucket: "anistream-cloud.appspot.com",
    messagingSenderId: "1234567890",
    appId: "1:1234567890:web:abcdef"
  },
  cloudSync: {
    enabled: true,
    provider: "firestore"
  }
};

