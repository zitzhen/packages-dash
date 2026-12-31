let mePromise = null;
let cachedMe = undefined; // undefined = not fetched yet, null = logged out, object = /api/v1/me payload

export async function fetchMe({ force = false } = {}) {
  if (!force && cachedMe !== undefined) {
    return cachedMe;
  }
  if (!force && mePromise) {
    return mePromise;
  }
  mePromise = fetch('/api/v1/me', {
    headers: { Accept: 'application/json' },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      return await res.json().catch(() => null);
    })
    .catch(() => null)
    .then((data) => {
      cachedMe = data;
      mePromise = null;
      return data;
    });
  return mePromise;
}

export function getCachedMe() {
  return cachedMe;
}

export async function logout({ redirectTo = '' } = {}) {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore network errors on logout
  }
  cachedMe = null;
  mePromise = null;
  if (redirectTo) {
    window.location.href = redirectTo;
  } else {
    window.location.reload();
  }
}
