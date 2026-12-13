// Files under /uploads are served by the backend at /api/uploads/...
export const mediaUrl = (p) => {
    if (!p) return null;
    if (/^(https?:|data:|blob:)/.test(p)) return p;
    return p.startsWith('/api/') ? p : `/api${p.startsWith('/') ? p : `/${p}`}`;
};

// Absolute URL (for Excel exports, where a relative link would not open)
export const absoluteMediaUrl = (p) => {
    const url = mediaUrl(p);
    if (!url || /^(https?:|data:|blob:)/.test(url)) return url;
    return `${window.location.origin}${url}`;
};

export const formatDistance = (m) => {
    if (m === null || m === undefined || Number.isNaN(m)) return '';
    if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km`;
    return `${Math.round(m)} m`;
};

// Same formula as the server (src/lib/geoFence.js)
export const haversineMeters = (lat1, lon1, lat2, lon2) => {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
};
