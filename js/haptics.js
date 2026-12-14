// A light tap on the phone when a piece lands. In the iOS app this uses Capacitor's
// Haptics plugin when it is installed; in a browser it falls back to navigator.vibrate,
// which Android supports and iPhone Safari ignores.

export function createHaptics(win = globalThis.window) {
  let enabled = true;

  function nativeHaptics() {
    const cap = win && win.Capacitor;
    if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return null;
    return (cap.Plugins && cap.Plugins.Haptics) || null;
  }

  function tap(strength = 'light') {
    if (!enabled) return false;
    const native = nativeHaptics();
    if (native && native.impact) {
      const style = strength === 'heavy' ? 'HEAVY' : strength === 'medium' ? 'MEDIUM' : 'LIGHT';
      native.impact({ style }).catch(() => {});
      return true;
    }
    const nav = win && win.navigator;
    if (nav && typeof nav.vibrate === 'function') {
      nav.vibrate(strength === 'heavy' ? 30 : strength === 'medium' ? 18 : 10);
      return true;
    }
    return false;
  }

  return {
    setEnabled(on) { enabled = Boolean(on); },
    enabled: () => enabled,
    tap,
  };
}
