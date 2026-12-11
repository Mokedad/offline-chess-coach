import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Monetization, shouldShowInterstitial } from '../js/monetization.js';
import { MONETIZATION } from '../js/monetization-config.js';
import { parseAdditions, patchPlist, GOOGLE_SAMPLE_APP_ID } from '../tools/patch-ios-plist.mjs';
import { readFileSync } from 'node:fs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('shipped config keeps ads and purchases off with no IDs filled in', () => {
  assert.equal(MONETIZATION.adsEnabled, false);
  assert.equal(MONETIZATION.iapEnabled, false);
  assert.equal(MONETIZATION.admob.iosInterstitialId, '');
  assert.equal(MONETIZATION.admob.iosBannerId, '');
  assert.equal(MONETIZATION.removeAdsProductId, '');
  assert.equal(MONETIZATION.admob.testMode, true);
});

test('interstitial rule: every Nth game, with a minimum gap', () => {
  const base = { adsActive: true, every: 3, lastShownAt: 0, now: 1e6, minGapMs: 180000 };
  assert.equal(shouldShowInterstitial({ ...base, gamesFinished: 2 }), false);
  assert.equal(shouldShowInterstitial({ ...base, gamesFinished: 3 }), true);
  assert.equal(shouldShowInterstitial({ ...base, gamesFinished: 4 }), false);
  assert.equal(shouldShowInterstitial({ ...base, gamesFinished: 6, lastShownAt: 1e6 - 1000 }), false);
  assert.equal(shouldShowInterstitial({ ...base, gamesFinished: 3, adsActive: false }), false);
});

function fakeAdmob(consent = { status: 'OBTAINED', canRequestAds: true, privacyOptionsRequirementStatus: 'NOT_REQUIRED' }) {
  const calls = [];
  const rec = (name, value) => async (arg) => { calls.push([name, arg]); return value; };
  return {
    calls,
    initialize: rec('initialize'),
    requestConsentInfo: rec('requestConsentInfo', consent),
    showConsentForm: rec('showConsentForm', { ...consent, status: 'OBTAINED' }),
    trackingAuthorizationStatus: rec('trackingAuthorizationStatus', { status: 'notDetermined' }),
    requestTrackingAuthorization: rec('requestTrackingAuthorization'),
    prepareInterstitial: rec('prepareInterstitial'),
    showInterstitial: rec('showInterstitial'),
    showBanner: rec('showBanner'),
    removeBanner: rec('removeBanner'),
    showPrivacyOptionsForm: rec('showPrivacyOptionsForm'),
    addListener: rec('addListener'),
  };
}

const enabled = { ...MONETIZATION, adsEnabled: true, iapEnabled: false, admob: { ...MONETIZATION.admob, iosInterstitialId: 'test-unit', iosBannerId: 'test-banner' } };

test('with everything off, nothing calls the ad SDK', async () => {
  const admob = fakeAdmob();
  const m = new Monetization({ config: MONETIZATION, storage: memoryStorage(), admob });
  await m.start();
  assert.equal(admob.calls.length, 0);
  assert.equal(m.adsActive, false);
  assert.deepEqual(m.view(), { showRemoveAds: false, showRestore: false, showPrivacy: false, owned: false, price: '' });
});

test('when enabled: consent, then tracking prompt, then an interstitial every third game', async () => {
  const admob = fakeAdmob();
  let now = 1e6;
  const m = new Monetization({ config: enabled, storage: memoryStorage(), admob, now: () => now });
  await m.start();
  const order = admob.calls.map((c) => c[0]);
  assert.ok(order.indexOf('requestConsentInfo') < order.indexOf('requestTrackingAuthorization'));
  assert.ok(order.includes('prepareInterstitial'));
  assert.equal(admob.calls.find((c) => c[0] === 'initialize')[1].initializeForTesting, true);
  let shown = 0;
  for (let g = 0; g < 6; g++) {
    m.noteGameFinished();
    now += 10 * 60 * 1000;
    if (await m.beforeNewGame()) shown++;
    m.interstitialLoaded = true; // the fake has no Dismissed event
  }
  assert.equal(shown, 2);
});

test('no ads when consent says ads cannot be requested', async () => {
  const admob = fakeAdmob({ status: 'REQUIRED', isConsentFormAvailable: true, canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' });
  admob.showConsentForm = async () => ({ status: 'OBTAINED', canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' });
  const m = new Monetization({ config: enabled, storage: memoryStorage(), admob });
  await m.start();
  assert.equal(m.adsActive, false);
  assert.equal(m.view().showPrivacy, true);
});

test('owning Remove ads turns ads off and is remembered', async () => {
  const storage = memoryStorage();
  const admob = fakeAdmob();
  const m = new Monetization({ config: enabled, storage, admob });
  await m.start();
  assert.equal(m.adsActive, true);
  m.setOwned(true);
  assert.equal(m.adsActive, false);
  const again = new Monetization({ config: enabled, storage, admob: fakeAdmob() });
  assert.equal(again.removeAdsOwned, true);
});

test('store ownership syncs both ways (refunds take it away)', async () => {
  const cdv = { ProductType: { NON_CONSUMABLE: 'non consumable' }, Platform: { APPLE_APPSTORE: 'ios-appstore' } };
  let owned = false;
  const handlers = {};
  const when = { approved: (f) => { handlers.approved = f; return when; }, productUpdated: (f) => { handlers.product = f; return when; }, receiptUpdated: (f) => { handlers.receipt = f; return when; } };
  const product = { id: 'remove_ads', pricing: { price: '$2.99' }, getOffer: () => ({ order: async () => { owned = true; handlers.receipt(); } }) };
  const store = {
    register: () => {}, when: () => when, initialize: async () => [], get: () => product,
    owned: () => owned, restorePurchases: async () => undefined,
  };
  const config = { ...enabled, iapEnabled: true, removeAdsProductId: 'remove_ads' };
  const m = new Monetization({ config, storage: memoryStorage(), admob: fakeAdmob(), store, cdv });
  await m.start();
  handlers.product(product);
  assert.equal(m.view().price, '$2.99');
  assert.equal(m.view().showRemoveAds, true);
  assert.deepEqual(await m.buyRemoveAds(), { ok: true });
  assert.equal(m.removeAdsOwned, true);
  owned = false;
  handlers.receipt();
  assert.equal(m.removeAdsOwned, false);
});

test('Info.plist patch adds each key once and uses the sample ID only as a fallback', () => {
  const additions = parseAdditions(readFileSync(new URL('../ios-config/Info.plist.additions.xml', import.meta.url), 'utf8'));
  const keys = additions.map(([k]) => k);
  for (const k of ['GADApplicationIdentifier', 'NSUserTrackingUsageDescription', 'SKAdNetworkItems', 'ITSAppUsesNonExemptEncryption']) assert.ok(keys.includes(k), k);
  const base = '<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>App</string>\n</dict>\n</plist>\n';
  const first = patchPlist(base, additions);
  assert.ok(first.plist.includes(GOOGLE_SAMPLE_APP_ID));
  const second = patchPlist(first.plist, additions);
  assert.equal(second.added.length, 0);
  const real = patchPlist(base, additions, 'ca-app-pub-1~2');
  assert.ok(real.plist.includes('<string>ca-app-pub-1~2</string>'));
});
