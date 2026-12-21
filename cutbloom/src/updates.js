// Check only the current site's small version marker. Never reload silently:
// the editor holds work in memory until the user downloads it.
export function watchForUpdates({ markerUrl, currentVersion, onUpdate, interval = 30000 }) {
  let stopped = false;
  let pending = false;
  let controller = null;
  async function check() {
    if (stopped || pending) return;
    pending = true;
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 10000);
    try {
      const url = new URL(markerUrl, window.location.href);
      if (url.origin !== window.location.origin) return;
      url.searchParams.set('check', String(Date.now()));
      const response = await fetch(url, { method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal });
      if (!response.ok) return;
      const marker = await response.json();
      if (!stopped && marker?.app === 'cutbloom' && /^[a-f0-9]{24}$/.test(marker.version || '') && marker.version !== currentVersion) onUpdate(marker.version);
    } catch { /* Offline or unavailable; retry later without disturbing work. */ }
    finally { clearTimeout(timeout); pending = false; controller = null; }
  }
  const timer = setInterval(check, interval);
  const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
  document.addEventListener('visibilitychange', onVisible);
  void check();
  return () => { stopped = true; clearInterval(timer); controller?.abort(); document.removeEventListener('visibilitychange', onVisible); };
}

export function latestPageUrl(currentUrl, now = Date.now()) {
  const url = new URL(currentUrl);
  url.searchParams.set('updated', String(now));
  return url.href;
}
