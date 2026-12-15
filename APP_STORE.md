# Chess Coach on the App Store: checklist

The iOS app is the same web app wrapped with [Capacitor](https://capacitorjs.com) (MIT).
It is free, with ads and a one-off "Remove ads" purchase. Both are **off** until you switch them on
in `js/monetization-config.js`.

## 1. Only you can do these

| What | Where | Notes |
| --- | --- | --- |
| Confirm the piece pictures can be sold | Terms of the AI image tool you used for `pieces/*.png` | Some tools only allow commercial use on paid plans, or ask for credit. |
| Licence | `LICENSE` now says All rights reserved, and `package.json` says UNLICENSED | Copies made while the repository said Unlicense stay free for whoever took them. Make the repository private on GitHub so the code is no longer public. |
| Bundle ID | `capacitor.config.json` → `appId` (set to `com.mokedad.chesscoach`) | Change it before the first build if you want another; it can't change once the app is live. |
| Agreements, tax, banking | App Store Connect → Business | The Paid Apps agreement must be active before any in-app purchase works. |
| App record | App Store Connect → Apps → + | Name, primary language, bundle ID, SKU. "Chess Coach" may be taken; have a second name ready. |
| "Remove ads" product | App Store Connect → your app → In-App Purchases → Non-Consumable | Product ID (e.g. `remove_ads`) goes in `removeAdsProductId`. You set the price there. Needs a review screenshot. |
| AdMob account and app | admob.google.com → Apps → Add app (iOS) | Gives the **app ID** (`ca-app-pub-…~…`) and **ad unit IDs** (one Interstitial, one Banner). |
| Consent messages | AdMob → Privacy & messaging | Create the European regulations (GDPR) message and the IDFA explainer. The app shows them through Google's consent tool. |
| app-ads.txt | A website you own, listed as the app's marketing or support URL | AdMob asks for it; ads earn less without it. |
| Privacy policy URL | Any page you host | Required for apps with ads or purchases. I can draft one. |

## 2. Build it on your Mac

Needs Node 20+, Xcode 16+ and CocoaPods or Swift Package Manager (Capacitor 9 uses SPM by default).

```bash
npm install
npm run ios:add                                   # creates ios/, then adds the Info.plist keys
ADMOB_APP_ID=ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY npm run ios:plist   # once you have the real ID
npm run ios:assets                                # app icons from resources/icon.png (1024x1024, no transparency)
npm run ios:open                                  # opens Xcode
```

In Xcode: App target → Signing & Capabilities → pick your team; add the **In-App Purchase** capability;
General → Supported Destinations: keep **iPhone only** unless you want to make iPad screenshots too;
Minimum Deployments: iOS 15 or later (the engine runs in a module Web Worker).

After any change to the web files: `npm run ios:sync`, then build again in Xcode.
Commit the generated `ios/` folder (the `.gitignore` already leaves out Pods and the copied web files).

Until you run `ios:plist` with your own ID, the app uses Google's public **sample** app ID, which only
serves test ads. Never upload an App Store build with it.

## 3. Switch on ads and Remove ads

In `js/monetization-config.js`:

1. Paste the interstitial and banner ad unit IDs and the product ID.
2. Set `adsEnabled: true` and `iapEnabled: true`.
3. Keep `testMode: true` for TestFlight. Check: the consent message (use a VPN to an EU country or AdMob's test settings), the tracking prompt, a test ad after every 3rd game, the banner on the Openings tab only, Remove ads (sandbox account), and Restore purchases.
4. Set `testMode: false` only for the App Store build. Never tap your own live ads.

What the app does with ads:
- One full-screen ad when a new game starts after every 3rd finished game, at most every 3 minutes. Never during a game.
- A small banner on the Openings tab only, never next to the board.
- "Remove ads" (one-off) and "Restore purchases" appear in the New game sheet when the store is on.
- Apple's tracking prompt is asked once, after Google's consent message. Saying no still shows ads, just not personalised ones.

## 4. App Store Connect pages

- **App Privacy**: with AdMob on, declare what Google's SDK collects. Follow Google's guide "Prepare for Apple's App Store data disclosure requirements" (AdMob help). Expect: Identifiers (Device ID), Usage Data (Advertising Data, Product Interaction), Diagnostics, Location (coarse, from IP), with "used for tracking" = yes for the device ID. The app itself collects nothing: games and settings stay on the phone.
- **Age rating**: answer the questionnaire; the app has no user content or chat. Don't choose the Kids category (ads SDKs aren't allowed there).
- **Category**: Games → Board (secondary: Education).
- **Screenshots**: iPhone 6.9" (1320 × 2868) at minimum. Good shots: board with the 3 coach arrows, threat markers, the Openings tab, level picker.
- **Text**: subtitle (30 characters), description, keywords (100 characters), support URL, copyright line.
- **Review notes**: "Offline chess coach. No account needed. Ads and the Remove ads purchase use Apple's sandbox in review. The coach runs on-device."
- **Export compliance**: `ITSAppUsesNonExemptEncryption` is set to false (the app uses no encryption of its own).

## 5. Review risks I checked

- **Licences**: Stockfish (GPL-3.0) is gone. Shipped code is yours plus chess.js (BSD-2-Clause, licence file included) and Capacitor, the AdMob plugin and cordova-plugin-purchase (all MIT). Opening names are CC0. Google's ad SDK has its own terms you accept in AdMob.
- **Guideline 4.2 (minimum functionality)**: wrapped web apps get rejected when they feel like a website. This one works offline with a real engine and coach, runs full screen and has no browser controls, which helps.
- **Guideline 3.1.1**: removing ads must be an in-app purchase. It is.
- **Guideline 5.1.2 / ATT**: the tracking prompt text is in `ios-config/Info.plist.additions.xml`; edit it if you like, but keep it honest.
- **Trademarks**: the app no longer names Stockfish anywhere.
