import { useEffect, useState } from 'react';

export const LOCAL_LOGO_PATH = '/assets/logo-genesis.png';
export const LOCAL_FAVICON_PATH = '/assets/favicon.png';
export const REMOTE_LOGO_URL = 'https://i.ibb.co/n8rLsXSJ/upscalemedia-transformed-1.png';

const LOGO_STORAGE_KEY = 'genesis_cached_logo_dataurl_v1';
const CACHE_STORAGE_NAME = 'genesis-logo-cache-v1';
const LOGO_CACHED_EVENT = 'genesis-logo-cached';

let memoryLogoDataUrl: string | null = null;
let preloadPromise: Promise<string> | null = null;

export function getAbsoluteLocalLogoUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${LOCAL_LOGO_PATH}`;
  }
  return LOCAL_LOGO_PATH;
}

function readStoredLogoDataUrl(): string | null {
  if (memoryLogoDataUrl) return memoryLogoDataUrl;
  if (typeof window === 'undefined') return null;

  try {
    const stored = window.localStorage.getItem(LOGO_STORAGE_KEY);
    if (stored && stored.startsWith('data:image/')) {
      memoryLogoDataUrl = stored;
      return stored;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao converter logotipo para Data URL.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Erro no FileReader'));
    reader.readAsDataURL(blob);
  });
}

async function fetchLogoBlobWithCache(url: string): Promise<Blob> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(CACHE_STORAGE_NAME);
      const cachedRes = await cache.match(url);
      if (cachedRes && cachedRes.ok) {
        return await cachedRes.blob();
      }
      const networkRes = await fetch(url, { cache: 'force-cache' });
      if (networkRes.ok) {
        try {
          await cache.put(url, networkRes.clone());
        } catch {
          // Ignore cache write errors
        }
        return await networkRes.blob();
      }
    } catch {
      // Fallback to plain fetch below
    }
  }

  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ao carregar logotipo`);
  }
  return await res.blob();
}

export async function preloadLogoToCache(): Promise<string> {
  const existing = readStoredLogoDataUrl();
  if (existing) return existing;

  if (preloadPromise) return preloadPromise;

  preloadPromise = (async () => {
    const sources = [LOCAL_LOGO_PATH, REMOTE_LOGO_URL];

    for (const src of sources) {
      try {
        const blob = await fetchLogoBlobWithCache(src);
        const dataUrl = await blobToDataUrl(blob);
        memoryLogoDataUrl = dataUrl;
        try {
          window.localStorage.setItem(LOGO_STORAGE_KEY, dataUrl);
        } catch {
          // Ignore quota exceeded / private mode errors
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(LOGO_CACHED_EVENT, { detail: dataUrl }));
        }
        return dataUrl;
      } catch {
        // Try next source
      }
    }

    return getAbsoluteLocalLogoUrl();
  })().finally(() => {
    preloadPromise = null;
  });

  // Warm up favicon cache silently as well
  if (typeof window !== 'undefined' && 'caches' in window) {
    window.caches
      .open(CACHE_STORAGE_NAME)
      .then((cache) => cache.add(LOCAL_FAVICON_PATH).catch(() => {}))
      .catch(() => {});
  }

  return preloadPromise;
}

export function getCachedLogoUrl(): string {
  const stored = readStoredLogoDataUrl();
  if (stored) return stored;

  if (typeof window !== 'undefined') {
    void preloadLogoToCache();
  }
  return getAbsoluteLocalLogoUrl();
}

export function handleLogoImgError(img: HTMLImageElement): void {
  const step = img.dataset.logoFallbackStep || '0';
  if (step === '0') {
    img.dataset.logoFallbackStep = '1';
    img.src = getAbsoluteLocalLogoUrl();
    return;
  }
  if (step === '1') {
    img.dataset.logoFallbackStep = '2';
    img.src = REMOTE_LOGO_URL;
    return;
  }
  // All sources failed — hide cleanly so no broken-image icon breaks layout/print
  img.style.display = 'none';
}

export function useCachedLogo() {
  const [src, setSrc] = useState<string>(() => getCachedLogoUrl());

  useEffect(() => {
    let mounted = true;
    const stored = readStoredLogoDataUrl();
    if (stored) {
      setSrc(stored);
    } else {
      preloadLogoToCache().then((cached) => {
        if (mounted && cached) {
          setSrc(cached);
        }
      });
    }

    const onCached = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (mounted && detail) {
        setSrc(detail);
      }
    };

    window.addEventListener(LOGO_CACHED_EVENT, onCached);
    return () => {
      mounted = false;
      window.removeEventListener(LOGO_CACHED_EVENT, onCached);
    };
  }, []);

  const onError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    handleLogoImgError(e.currentTarget);
  };

  return { src, onError };
}
