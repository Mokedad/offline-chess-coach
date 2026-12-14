// Add the keys in ios-config/Info.plist.additions.xml to ios/App/App/Info.plist.
// Keys that already exist are left alone, so it is safe to run more than once.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const plistPath = join(root, 'ios', 'App', 'App', 'Info.plist');

/** Split the additions file into [key, valueXml] pairs. Exported for tests. */
export function parseAdditions(xml) {
  const body = xml.replace(/<!--[\s\S]*?-->/g, '');
  const pairs = [];
  const re = /<key>([^<]+)<\/key>\s*(<(true|false)\/>|<(string|integer)>[\s\S]*?<\/\4>|<(array|dict)>[\s\S]*?<\/\5>)/g;
  let m;
  while ((m = re.exec(body))) pairs.push([m[1], m[2]]);
  return pairs;
}

// Google's public sample AdMob app ID: serves test ads only. Never ship it to the App Store.
export const GOOGLE_SAMPLE_APP_ID = 'ca-app-pub-3940256099942544~1458002511';

export function patchPlist(plist, additions, appId = '') {
  let out = plist;
  const added = [];
  for (const [key, value] of additions) {
    if (out.includes(`<key>${key}</key>`)) continue;
    const v = value.replace('ADMOB_APP_ID', appId || GOOGLE_SAMPLE_APP_ID);
    const at = out.lastIndexOf('</dict>');
    out = `${out.slice(0, at)}\t<key>${key}</key>\n\t${v}\n${out.slice(at)}`;
    added.push(key);
  }
  return { plist: out, added };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!existsSync(plistPath)) {
    console.error('No ios/App/App/Info.plist yet. Run `npm run ios:add` on a Mac first.');
    process.exit(1);
  }
  const additions = parseAdditions(readFileSync(join(root, 'ios-config', 'Info.plist.additions.xml'), 'utf8'));
  const { plist, added } = patchPlist(readFileSync(plistPath, 'utf8'), additions, process.env.ADMOB_APP_ID);
  writeFileSync(plistPath, plist);
  console.log(added.length ? `Added: ${added.join(', ')}` : 'Info.plist already has every key.');
  if (plist.includes(GOOGLE_SAMPLE_APP_ID)) console.warn('GADApplicationIdentifier is Google\'s sample (test) ID. Replace it with your own AdMob app ID before an App Store build.');
}
