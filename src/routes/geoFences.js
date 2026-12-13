const router = require('express').Router();
const prisma = require('../lib/prisma');
const { requireRole } = require('../middleware/auth');
const geo = require('../lib/geoFence');

const isAdmin = requireRole('admin', 'super_admin');

/** Validate and normalise a fence payload. Returns { data } or { error }. */
function parseFencePayload(body, { partial = false } = {}) {
    const data = {};
    const { name, address, latitude, longitude, radius, status } = body;

    if (name !== undefined) {
        if (!String(name).trim()) return { error: 'Name is required' };
        data.name = String(name).trim();
    } else if (!partial) return { error: 'Name is required' };

    if (address !== undefined) data.address = address ? String(address).trim() : null;

    if (latitude !== undefined || longitude !== undefined || !partial) {
        const coords = geo.parseCoords(latitude, longitude);
        if (!coords) return { error: 'A valid latitude and longitude are required' };
        data.latitude = coords.lat;
        data.longitude = coords.lng;
    }

    if (radius !== undefined && radius !== '') {
        const r = parseInt(radius);
        if (!Number.isFinite(r) || r < geo.MIN_RADIUS || r > geo.MAX_RADIUS) {
            return { error: `Radius must be between ${geo.MIN_RADIUS} and ${geo.MAX_RADIUS} metres` };
        }
        data.radius = r;
    } else if (!partial) data.radius = geo.DEFAULT_RADIUS;

    if (status !== undefined) {
        if (!['active', 'inactive'].includes(status)) return { error: 'Status must be active or inactive' };
        data.status = status;
    }
    return { data };
}

const serialize = (f) => ({
    id: f.id,
    uuid: f.uuid,
    name: f.name,
    address: f.address,
    latitude: f.latitude,
    longitude: f.longitude,
    radius: f.radius,
    status: f.status,
    employeeCount: f._count?.employees ?? undefined,
    createdAt: f.createdAt,
});

// GET /api/geo-fences/settings
router.get('/settings', async (req, res, next) => {
    try {
        const mode = await geo.getTenantMode(req.tenantId);
        res.json({ mode, modes: geo.MODES, defaultRadius: geo.DEFAULT_RADIUS });
    } catch (error) { next(error); }
});

// PUT /api/geo-fences/settings  { mode: block | flag | off }
router.put('/settings', isAdmin, async (req, res, next) => {
    try {
        const { mode } = req.body;
        if (!geo.MODES.includes(mode)) return res.status(400).json({ error: `Mode must be one of: ${geo.MODES.join(', ')}` });

        const tenant = await prisma.tenant.findUnique({ where: { id: req.tenantId }, select: { config: true } });
        const config = { ...(tenant?.config || {}) };
        config.geoFence = { ...(config.geoFence || {}), mode };
        await prisma.tenant.update({ where: { id: req.tenantId }, data: { config } });
        res.json({ mode });
    } catch (error) { next(error); }
});

// GET /api/geo-fences
router.get('/', async (req, res, next) => {
    try {
        const where = { tenantId: req.tenantId };
        if (req.query.status) where.status = req.query.status;
        const fences = await prisma.geoFence.findMany({
            where,
            include: { _count: { select: { employees: true } } },
            orderBy: { name: 'asc' },
        });
        res.json(fences.map(serialize));
    } catch (error) { next(error); }
});

// POST /api/geo-fences
router.post('/', isAdmin, async (req, res, next) => {
    try {
        const { data, error } = parseFencePayload(req.body);
        if (error) return res.status(400).json({ error });
        const fence = await prisma.geoFence.create({ data: { ...data, tenantId: req.tenantId } });
        res.status(201).json(serialize(fence));
    } catch (error) { next(error); }
});

// PUT /api/geo-fences/:uuid
router.put('/:uuid', isAdmin, async (req, res, next) => {
    try {
        const fence = await prisma.geoFence.findUnique({ where: { uuid: req.params.uuid } });
        if (!fence || fence.tenantId !== req.tenantId) return res.status(404).json({ error: 'Geo fence not found' });

        const { data, error } = parseFencePayload(req.body, { partial: true });
        if (error) return res.status(400).json({ error });
        const updated = await prisma.geoFence.update({ where: { id: fence.id }, data });
        res.json(serialize(updated));
    } catch (error) { next(error); }
});

// DELETE /api/geo-fences/:uuid  (employee assignments cascade)
router.delete('/:uuid', isAdmin, async (req, res, next) => {
    try {
        const fence = await prisma.geoFence.findUnique({ where: { uuid: req.params.uuid } });
        if (!fence || fence.tenantId !== req.tenantId) return res.status(404).json({ error: 'Geo fence not found' });
        await prisma.geoFence.delete({ where: { id: fence.id } });
        res.json({ message: 'Geo fence deleted' });
    } catch (error) { next(error); }
});

// POST /api/geo-fences/check  { latitude, longitude, employeeId? }  — test a point (admin tool)
router.post('/check', isAdmin, async (req, res, next) => {
    try {
        const coords = geo.parseCoords(req.body.latitude, req.body.longitude);
        if (!coords) return res.status(400).json({ error: 'A valid latitude and longitude are required' });

        let fences;
        if (req.body.employeeId) {
            const employee = await prisma.employee.findFirst({ where: { id: parseInt(req.body.employeeId), tenantId: req.tenantId } });
            if (!employee) return res.status(404).json({ error: 'Employee not found' });
            ({ fences } = await geo.getApplicableFences(req.tenantId, employee.id));
        } else {
            fences = await prisma.geoFence.findMany({ where: { tenantId: req.tenantId, status: 'active' } });
        }
        if (!fences.length) return res.json({ status: 'not_configured' });

        const best = geo.checkPoint(fences, coords);
        res.json({
            status: best.inside ? 'inside' : 'outside',
            fenceName: best.fence.name,
            distance: Math.round(best.distance),
            radius: best.fence.radius,
        });
    } catch (error) { next(error); }
});

module.exports = router;
