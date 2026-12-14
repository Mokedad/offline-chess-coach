// Ads and the "Remove ads" purchase. Everything is OFF until Ronald fills this in.
//
// Nothing here is secret: AdMob ad unit IDs and App Store product IDs ship inside every app.
// Still, leave them empty in the repository until the accounts exist, and keep testMode on
// until a TestFlight build has shown test ads correctly.
//
// See APP_STORE.md for where each value comes from.
export const MONETIZATION = {
  // Master switches. With both false the app behaves exactly as before: no ads, no store.
  adsEnabled: false,
  iapEnabled: false,

  // AdMob (Google). The *application* ID goes in Info.plist (see ios-config/Info.plist.additions.xml),
  // the *ad unit* IDs go here. Empty = that ad format is not shown.
  admob: {
    iosInterstitialId: '',
    iosBannerId: '',
    // true = Google test ads, never real ones. Turn off only for the App Store release build.
    testMode: true,
    // Chess Coach is meant for a general audience, not the Kids category. If you ever target
    // children, set this to true and read Apple guideline 1.3 first: Kids apps can't use most ad SDKs.
    childDirected: false,
  },

  // App Store Connect > your app > In-App Purchases > Non-Consumable. Price is set there, not here.
  removeAdsProductId: '',

  // Show one full-screen ad when a new game starts after every Nth finished game, never mid-game.
  interstitialEveryNGames: 3,
  // And never more often than this.
  interstitialMinGapMs: 3 * 60 * 1000,
  // Small banner on the Openings tab only (never on the board, where it could catch mis-taps).
  bannerOnOpenings: true,
};
