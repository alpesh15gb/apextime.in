/**
 * Geo fencing for mobile / portal punches.
 *
 * - Fences are circles (centre + radius in metres) stored in `geo_fences`.
 * - An employee with assigned fences may only punch inside one of those.
 *   An employee with no assignments may punch inside ANY active fence of the tenant.
 * - `employee.geoFenceExempt` skips the check (field staff).
 * - Enforcement mode is per tenant, in tenant.config.geoFence.mode:
 *     block → punch outside is rejected (default)
 *     flag  → punch outside is accepted but marked "outside" for the approver
 *     off   → no check
 * - When a tenant has no active fences, nothing is enforced.
 */
const prisma = require('./prisma');

const MODES = ['block', 'flag', 'off'];
const DEFAULT_MODE = 'block';
const DEFAULT_RADIUS = 200; // metres
const MIN_RADIUS = 10;
const MAX_RADIUS = 50000;

const EARTH_RADIUS_M = 6371000;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance between two points, in metres. */
function haversineMeters(lat1, lon1, lat2, lon2) {
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2
        + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Parse a coordinate pair; returns null when missing or out of range. 0,0 is treated as "no fix". */
function parseCoords(latitude, longitude) {
    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    if (lat === 0 && lng === 0) return null;
    return { lat, lng };
}

function getMode(tenantConfig) {
    const mode = tenantConfig?.geoFence?.mode;
    return MODES.includes(mode) ? mode : DEFAULT_MODE;
}

async function getTenantMode(tenantId) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { config: true } });
    return getMode(tenant?.config);
}

/** Active fences that apply to an employee (assigned ones, else every active fence of the tenant). */
async function getApplicableFences(tenantId, employeeId) {
    const assigned = await prisma.employeeGeoFence.findMany({
        where: { employeeId, geoFence: { tenantId, status: 'active' } },
        include: { geoFence: true },
    });
    if (assigned.length) return { fences: assigned.map(a => a.geoFence), assigned: true };
    const fences = await prisma.geoFence.findMany({ where: { tenantId, status: 'active' }, orderBy: { name: 'asc' } });
    return { fences, assigned: false };
}

/** Pure check of a point against a list of fences. */
function checkPoint(fences, coords) {
    let best = null;
    for (const f of fences) {
        const distance = haversineMeters(coords.lat, coords.lng, f.latitude, f.longitude);
        const inside = distance <= f.radius;
        // Prefer any fence we're inside; among equals, the closest.
        if (!best || (inside && !best.inside) || (inside === best.inside && distance < best.distance)) {
            best = { fence: f, distance, inside };
        }
    }
    return best;
}

/**
 * Evaluate a punch location for an employee.
 * Returns { allowed, status, mode, fenceId, fenceName, distance, radius, message }
 * status: inside | outside | no_location | exempt | not_configured | not_checked
 */
async function evaluatePunchLocation({ tenantId, employee, latitude, longitude }) {
    const mode = await getTenantMode(tenantId);
    if (mode === 'off') return { allowed: true, status: 'not_checked', mode };
    if (employee.geoFenceExempt) return { allowed: true, status: 'exempt', mode };

    const { fences } = await getApplicableFences(tenantId, employee.id);
    if (!fences.length) return { allowed: true, status: 'not_configured', mode };

    const coords = parseCoords(latitude, longitude);
    if (!coords) {
        return {
            allowed: mode !== 'block',
            status: 'no_location',
            mode,
            message: 'GPS location is required to punch. Please enable location services and try again.',
        };
    }

    const best = checkPoint(fences, coords);
    const result = {
        mode,
        status: best.inside ? 'inside' : 'outside',
        allowed: best.inside || mode !== 'block',
        fenceId: best.fence.id,
        fenceName: best.fence.name,
        distance: Math.round(best.distance),
        radius: best.fence.radius,
    };
    if (!best.inside) {
        result.message = `You are ${formatDistance(result.distance)} from ${best.fence.name}. `
            + `Punching is allowed only within ${formatDistance(best.fence.radius)} of your work location.`;
    }
    return result;
}

function formatDistance(m) {
    if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km`;
    return `${Math.round(m)} m`;
}

/** Compact form stored in timesheet.meta.in/out.geofence */
function toMeta(result) {
    if (!result) return null;
    const meta = { status: result.status, mode: result.mode };
    if (result.fenceId) {
        meta.fence_id = result.fenceId;
        meta.fence_name = result.fenceName;
        meta.distance_m = result.distance;
        meta.radius_m = result.radius;
    }
    return meta;
}

module.exports = {
    MODES,
    DEFAULT_MODE,
    DEFAULT_RADIUS,
    MIN_RADIUS,
    MAX_RADIUS,
    haversineMeters,
    parseCoords,
    getMode,
    getTenantMode,
    getApplicableFences,
    checkPoint,
    evaluatePunchLocation,
    formatDistance,
    toMeta,
};
