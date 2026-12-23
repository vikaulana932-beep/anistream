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
    apiKey: "AIzaSyBqeKeex65wBdxVly0p5HyDIYvomXxeJ0c",
    authDomain: "anistream-7b3d0." + "firebaseapp.com",
    projectId: "anistream-7b3d0",
    storageBucket: "anistream-7b3d0.firebasestorage.app",
    messagingSenderId: "259609730260",
    appId: "1:259609730260:web:b259c86fc5e44c97aaaf41"
  },

  cloudSync: {
    enabled: true,
    provider: "firestore"
  }
};

