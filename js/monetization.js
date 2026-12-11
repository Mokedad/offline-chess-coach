// Ads (AdMob via @capacitor-community/admob) and a one-off "Remove ads" purchase
// (cordova-plugin-purchase). Both are off unless switched on in monetization-config.js,
// and both do nothing in a normal browser or the PWA: they only run inside the iOS app.
//
// The logic is written against small adapters so it can be tested in Node without a phone.

const OWNED_KEY = 'offline-chess-coach:remove-ads';
const COUNT_KEY = 'offline-chess-coach:games-finished';

/** Pure rule: should a full-screen ad show before the next game? */
export function shouldShowInterstitial({ adsActive, gamesFinished, every, lastShownAt, now, minGapMs }) {
  if (!adsActive || !every || every < 1) return false;
  if (gamesFinished < every || gamesFinished % every !== 0) return false;
  if (lastShownAt && now - lastShownAt < minGapMs) return false;
  return true;
}

export class Monetization {
  /**
   * @param config   MONETIZATION from monetization-config.js
   * @param storage  { getItem, setItem } (localStorage)
   * @param admob    the AdMob plugin, or null outside the iOS app
   * @param store    CdvPurchase.store, or null
   * @param cdv      the CdvPurchase namespace (enums), or null
   */
  constructor({ config, storage, admob = null, store = null, cdv = null, now = () => Date.now(), onChange = () => {} }) {
    this.config = config;
    this.storage = storage;
    this.admob = admob;
    this.store = store;
    this.cdv = cdv;
    this.now = now;
    this.onChange = onChange;
    this.removeAdsOwned = this.read(OWNED_KEY) === '1';
    this.gamesFinished = Number(this.read(COUNT_KEY) || 0);
    this.adsReady = false;
    this.canRequestAds = false;
    this.privacyOptionsRequired = false;
    this.interstitialLoaded = false;
    this.lastInterstitialAt = 0;
    this.bannerShowing = false;
    this.price = '';
  }

  read(key) {
    try { return this.storage.getItem(key); } catch { return null; }
  }

  write(key, value) {
    try { this.storage.setItem(key, value); } catch { /* private mode: keep it in memory */ }
  }

  get adsActive() {
    return Boolean(this.config.adsEnabled && this.admob && this.adsReady && this.canRequestAds && !this.removeAdsOwned);
  }

  get purchaseAvailable() {
    return Boolean(this.config.iapEnabled && this.store && this.config.removeAdsProductId);
  }

  /** What the settings sheet should show. */
  view() {
    return {
      showRemoveAds: this.purchaseAvailable && this.config.adsEnabled && !this.removeAdsOwned,
      showRestore: this.purchaseAvailable,
      showPrivacy: Boolean(this.config.adsEnabled && this.admob && this.privacyOptionsRequired),
      owned: this.removeAdsOwned,
      price: this.price,
    };
  }

  async start() {
    if (this.purchaseAvailable) {
      try { await this.startStore(); } catch (err) { console.warn('[IAP] start failed', err); }
    }
    if (this.config.adsEnabled && this.admob && !this.removeAdsOwned) {
      try { await this.startAds(); } catch (err) { console.warn('[Ads] start failed', err); }
    }
    this.onChange();
  }

  // ---------- Purchases ----------

  async startStore() {
    const { store, cdv, config } = this;
    const id = config.removeAdsProductId;
    store.register([{ id, type: cdv.ProductType.NON_CONSUMABLE, platform: cdv.Platform.APPLE_APPSTORE }]);
    store.when()
      .approved((transaction) => transaction.finish())
      .productUpdated((product) => {
        if (product.id !== id) return;
        const pricing = product.pricing;
        this.price = pricing && pricing.price ? pricing.price : '';
        this.syncOwnership();
      })
      .receiptUpdated(() => this.syncOwnership());
    await store.initialize([cdv.Platform.APPLE_APPSTORE]);
    this.syncOwnership();
  }

  /** The store's word wins: it can grant the purchase, and it can take it back (refunds). */
  syncOwnership() {
    const id = this.config.removeAdsProductId;
    const product = this.store && this.store.get(id, this.cdv.Platform.APPLE_APPSTORE);
    if (!product) return;
    this.setOwned(Boolean(this.store.owned(product)));
  }

  setOwned(owned) {
    if (owned === this.removeAdsOwned) return;
    this.removeAdsOwned = owned;
    this.write(OWNED_KEY, owned ? '1' : '0');
    if (owned) this.hideBanner();
    this.onChange();
  }

  /** Start the App Store purchase sheet. Apple's sheet shows the price and asks the user to confirm. */
  async buyRemoveAds() {
    if (!this.purchaseAvailable) return { ok: false, reason: 'unavailable' };
    const product = this.store.get(this.config.removeAdsProductId, this.cdv.Platform.APPLE_APPSTORE);
    const offer = product && product.getOffer();
    if (!offer) return { ok: false, reason: 'not-loaded' };
    const error = await offer.order();
    if (error) return { ok: false, reason: error.message || 'cancelled' };
    return { ok: true };
  }

  /** Apple requires a visible Restore Purchases button for non-consumables. */
  async restore() {
    if (!this.purchaseAvailable) return { ok: false, reason: 'unavailable' };
    const error = await this.store.restorePurchases();
    this.syncOwnership();
    return error ? { ok: false, reason: error.message || 'failed' } : { ok: true, owned: this.removeAdsOwned };
  }

  // ---------- Ads ----------

  async startAds() {
    const { admob, config } = this;
    const a = config.admob;
    await admob.initialize({
      initializeForTesting: a.testMode,
      tagForChildDirectedTreatment: a.childDirected,
      tagForUnderAgeOfConsent: a.childDirected,
    });

    // 1) Google's consent message (GDPR / US state privacy). Shown only where the law needs it.
    let canRequest = true;
    try {
      let consent = await admob.requestConsentInfo();
      if (consent.status === 'REQUIRED' && consent.isConsentFormAvailable) consent = await admob.showConsentForm();
      canRequest = consent.canRequestAds !== false;
      this.privacyOptionsRequired = consent.privacyOptionsRequirementStatus === 'REQUIRED';
    } catch (err) {
      console.warn('[Ads] consent check failed', err);
    }

    // 2) Apple's App Tracking Transparency prompt. Ads still show if the user says no (just not personalised).
    try {
      const { status } = await admob.trackingAuthorizationStatus();
      if (status === 'notDetermined') await admob.requestTrackingAuthorization();
    } catch (err) {
      console.warn('[Ads] tracking prompt failed', err);
    }

    this.canRequestAds = canRequest;
    this.adsReady = true;
    if (!this.adsActive) return;
    admob.addListener('interstitialAdDismissed', () => { this.interstitialLoaded = false; this.loadInterstitial(); });
    admob.addListener('bannerAdSizeChanged', (size) => this.onBannerSize(size));
    this.loadInterstitial();
  }

  async loadInterstitial() {
    const adId = this.config.admob.iosInterstitialId;
    if (!this.adsActive || !adId || this.interstitialLoaded) return;
    try {
      await this.admob.prepareInterstitial({ adId, isTesting: this.config.admob.testMode });
      this.interstitialLoaded = true;
    } catch (err) {
      console.warn('[Ads] interstitial did not load', err);
    }
  }

  /** Call when a game ends (or is abandoned after a real start). */
  noteGameFinished() {
    this.gamesFinished += 1;
    this.write(COUNT_KEY, String(this.gamesFinished));
  }

  /** Call just before a new game starts. Never blocks the game for long: failures are ignored. */
  async beforeNewGame() {
    const show = shouldShowInterstitial({
      adsActive: this.adsActive && this.interstitialLoaded,
      gamesFinished: this.gamesFinished,
      every: this.config.interstitialEveryNGames,
      lastShownAt: this.lastInterstitialAt,
      now: this.now(),
      minGapMs: this.config.interstitialMinGapMs,
    });
    if (!show) return false;
    try {
      this.lastInterstitialAt = this.now();
      this.interstitialLoaded = false;
      await this.admob.showInterstitial();
      return true;
    } catch (err) {
      console.warn('[Ads] interstitial did not show', err);
      this.loadInterstitial();
      return false;
    }
  }

  async showBanner(bottomMargin) {
    const adId = this.config.admob.iosBannerId;
    if (!this.adsActive || !this.config.bannerOnOpenings || !adId || this.bannerShowing) return;
    try {
      this.bannerShowing = true;
      await this.admob.showBanner({
        adId,
        adSize: 'ADAPTIVE_BANNER',
        position: 'BOTTOM_CENTER',
        margin: bottomMargin,
        isTesting: this.config.admob.testMode,
      });
    } catch (err) {
      this.bannerShowing = false;
      console.warn('[Ads] banner did not show', err);
    }
  }

  async hideBanner() {
    if (!this.bannerShowing || !this.admob) return;
    this.bannerShowing = false;
    this.onBannerSize({ height: 0 });
    try { await this.admob.removeBanner(); } catch { /* already gone */ }
  }

  onBannerSize(size) {
    const height = size && size.height ? size.height : 0;
    if (typeof document !== 'undefined') document.documentElement.style.setProperty('--ad-height', `${height}px`);
  }

  async showPrivacyOptions() {
    if (!this.admob) return;
    try { await this.admob.showPrivacyOptionsForm(); } catch (err) { console.warn('[Ads] privacy form failed', err); }
  }
}

/** Build the app's instance from the globals the iOS app provides (nothing in a browser). */
export function createMonetization(config, onChange) {
  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  const native = Boolean(cap && cap.isNativePlatform && cap.isNativePlatform());
  const plugins = (native && cap.Plugins) || {};
  const cdv = native && typeof window !== 'undefined' ? window.CdvPurchase || null : null;
  return new Monetization({
    config,
    storage: typeof localStorage !== 'undefined' ? localStorage : { getItem: () => null, setItem: () => {} },
    admob: config.adsEnabled ? plugins.AdMob || null : null,
    store: config.iapEnabled && cdv ? cdv.store : null,
    cdv,
    onChange,
  });
}

/** cordova-plugin-purchase is ready only after Cordova's deviceready event. */
export function whenDeviceReady() {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !window.Capacitor) return Promise.resolve();
  if (window.CdvPurchase) return Promise.resolve();
  return new Promise((resolve) => {
    document.addEventListener('deviceready', () => resolve(), { once: true });
    setTimeout(resolve, 3000); // never hang the app if the event already fired
  });
}
