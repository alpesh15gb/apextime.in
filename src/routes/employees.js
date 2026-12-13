const router = require('express').Router();
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const { requireRole } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

// ── Employee profile photos ──
// Stored on disk next to punch selfies (uploads/ is a docker volume) and served at /api/uploads/employees/...
const PHOTO_DIR = path.join(__dirname, '../../uploads/employees');
const PHOTO_URL_PREFIX = '/uploads/employees/';
const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
if (!fs.existsSync(PHOTO_DIR)) fs.mkdirSync(PHOTO_DIR, { recursive: true });

const photoUpload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, PHOTO_DIR),
        // Extension comes from the validated MIME type, never from the client's file name
        filename: (req, file, cb) => cb(null, `emp_${uuidv4()}${PHOTO_TYPES[file.mimetype]}`),
    }),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
        if (PHOTO_TYPES[file.mimetype]) cb(null, true);
        else cb(Object.assign(new Error('Photo must be a JPG, PNG or WebP image'), { status: 400 }));
    },
}).single('photo');

/** Delete a stored employee photo file (only ever inside PHOTO_DIR). */
function removePhotoFile(photoUrl) {
    if (!photoUrl || !photoUrl.startsWith(PHOTO_URL_PREFIX)) return;
    fs.unlink(path.join(PHOTO_DIR, path.basename(photoUrl)), () => { });
}

/** Normalise geoFenceIds from the request to fence ids owned by this tenant. */
async function resolveGeoFenceIds(tenantId, geoFenceIds) {
    if (!Array.isArray(geoFenceIds)) return null;
    const ids = [...new Set(geoFenceIds.map(id => parseInt(id)).filter(Number.isFinite))];
    if (!ids.length) return [];
    const fences = await prisma.geoFence.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true } });
    return fences.map(f => f.id);
}

const toBool = (v) => v === true || v === 'true' || v === 1 || v === '1';

// GET /api/employees
router.get('/', async (req, res, next) => {
    try {
        const { departmentId, designationId, status, search, page = 1, limit = 50 } = req.query;
        const where = { tenantId: req.tenantId };

        if (departmentId) where.departmentId = parseInt(departmentId);
        if (designationId) where.designationId = parseInt(designationId);
        if (status) where.status = status;
        if (search) {
            where.OR = [
                { employeeCode: { contains: search, mode: 'insensitive' } },
                { contact: { firstName: { contains: search, mode: 'insensitive' } } },
                { contact: { lastName: { contains: search, mode: 'insensitive' } } },
                { contact: { phone: { contains: search } } },
            ];
        }

        const [employees, total] = await Promise.all([
            prisma.employee.findMany({
                where,
                include: {
                    contact: true,
                    department: true,
                    designation: true,
                    geoFences: { select: { geoFenceId: true } },
                },
                orderBy: { employeeCode: 'asc' },
                skip: (parseInt(page) - 1) * parseInt(limit),
                take: parseInt(limit),
            }),
            prisma.employee.count({ where }),
        ]);

        res.json({
            data: employees.map(e => ({
                id: e.id,
                uuid: e.uuid,
                employeeCode: e.employeeCode,
                name: `${e.contact.firstName} ${e.contact.lastName || ''}`.trim(),
                email: e.contact.email,
                phone: e.contact.phone,
                photo: e.contact.photo,
                gender: e.contact.gender,
                department: e.department?.name,
                departmentId: e.departmentId,
                designation: e.designation?.name,
                designationId: e.designationId,
                joiningDate: e.joiningDate,
                leavingDate: e.leavingDate,
                type: e.type,
                category: e.category,
                leaveStartMonth: e.leaveStartMonth,
                status: e.status,
                geoFenceExempt: e.geoFenceExempt,
                geoFenceIds: e.geoFences.map(g => g.geoFenceId),
            })),
            pagination: {
                total,
                page: parseInt(page),
                limit: parseInt(limit),
                totalPages: Math.ceil(total / parseInt(limit)),
            },
        });
    } catch (error) { next(error); }
});

// GET /api/employees/:uuid
router.get('/:uuid', async (req, res, next) => {
    try {
        const employee = await prisma.employee.findUnique({
            where: { uuid: req.params.uuid },
            include: {
                contact: true,
                department: true,
                designation: true,
                users: { select: { id: true, username: true, role: true, status: true } },
                geoFences: { include: { geoFence: { select: { id: true, name: true } } } },
            },
        });
        if (!employee || employee.tenantId !== req.tenantId) {
            return res.status(404).json({ error: 'Employee not found' });
        }
        res.json(employee);
    } catch (error) { next(error); }
});

// POST /api/employees
router.post('/', requireRole('admin', 'super_admin'), async (req, res, next) => {
    try {
        const {
            employeeCode, firstName, lastName, email, phone, gender, dateOfBirth,
            address, city, state, pincode, bloodGroup,
            departmentId, designationId, joiningDate, type, category, leaveStartMonth,
            createUser, password, geoFenceExempt, geoFenceIds,
        } = req.body;
        const fenceIds = await resolveGeoFenceIds(req.tenantId, geoFenceIds);

        if (!employeeCode || !firstName) {
            return res.status(400).json({ error: 'Employee code and first name are required' });
        }

        const result = await prisma.$transaction(async (tx) => {
            // Create contact
            const contact = await tx.contact.create({
                data: {
                    tenantId: req.tenantId,
                    firstName, lastName, email, phone, gender,
                    dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
                    address, city, state, pincode, bloodGroup,
                },
            });

            // Helper to parse IDs
            const parseId = (val) => {
                if (val === null || val === undefined || val === '') return null;
                const parsed = parseInt(val);
                return isNaN(parsed) ? null : parsed;
            };

            // Create employee
            const employee = await tx.employee.create({
                data: {
                    tenantId: req.tenantId,
                    contactId: contact.id,
                    employeeCode,
                    departmentId: parseId(departmentId),
                    designationId: parseId(designationId),
                    joiningDate: new Date(joiningDate || Date.now()),
                    type: type || 'full_time',
                    category: category || 'confirmed',
                    leaveStartMonth: leaveStartMonth ? parseInt(leaveStartMonth) : null,
                    geoFenceExempt: toBool(geoFenceExempt),
                },
                include: { contact: true, department: true, designation: true },
            });

            if (fenceIds?.length) {
                await tx.employeeGeoFence.createMany({
                    data: fenceIds.map(geoFenceId => ({ employeeId: employee.id, geoFenceId })),
                });
            }

            // Optionally create user account (login = employee code)
            if (createUser !== false) {
                const passwordHash = await bcrypt.hash(password || employeeCode, 10);
                await tx.user.create({
                    data: {
                        tenantId: req.tenantId,
                        username: employeeCode,
                        passwordHash,
                        role: 'employee',
                        employeeId: employee.id,
                    },
                });
            }

            return employee;
        });

        res.status(201).json(result);
    } catch (error) { next(error); }
});

// PUT /api/employees/:uuid
router.put('/:uuid', requireRole('admin', 'super_admin'), async (req, res, next) => {
    try {
        const employee = await prisma.employee.findUnique({
            where: { uuid: req.params.uuid },
        });
        if (!employee || employee.tenantId !== req.tenantId) {
            return res.status(404).json({ error: 'Employee not found' });
        }

        const {
            employeeCode, firstName, lastName, email, phone, gender, dateOfBirth,
            address, city, state, pincode, bloodGroup,
            departmentId, designationId, joiningDate, leavingDate, type, status, category, leaveStartMonth,
            geoFenceExempt, geoFenceIds,
        } = req.body;
        const fenceIds = await resolveGeoFenceIds(req.tenantId, geoFenceIds);

        const result = await prisma.$transaction(async (tx) => {
            // Update contact
            // Update contact
            const contactData = {};
            if (firstName) contactData.firstName = firstName;
            if (lastName) contactData.lastName = lastName;
            if (email !== undefined) contactData.email = email;
            if (phone !== undefined) contactData.phone = phone;
            if (gender) contactData.gender = gender;
            if (dateOfBirth) contactData.dateOfBirth = new Date(dateOfBirth);
            if (address !== undefined) contactData.address = address;
            if (city !== undefined) contactData.city = city;
            if (state !== undefined) contactData.state = state;
            if (pincode !== undefined) contactData.pincode = pincode;
            if (bloodGroup !== undefined) contactData.bloodGroup = bloodGroup;

            await tx.contact.update({
                where: { id: employee.contactId },
                data: contactData,
            });

            // Helper to safely parse IDs
            const parseId = (val) => {
                if (val === null || val === undefined || val === '') return null;
                const parsed = parseInt(val);
                return isNaN(parsed) ? null : parsed;
            };

            // Update employee
            const employeeData = {};
            if (employeeCode) employeeData.employeeCode = employeeCode;
            if (departmentId !== undefined) employeeData.departmentId = parseId(departmentId);
            if (designationId !== undefined) employeeData.designationId = parseId(designationId);
            if (joiningDate) employeeData.joiningDate = new Date(joiningDate);
            if (leavingDate !== undefined) employeeData.leavingDate = leavingDate ? new Date(leavingDate) : null;
            if (type) employeeData.type = type;
            if (status) employeeData.status = status;
            if (category) employeeData.category = category;
            if (leaveStartMonth !== undefined) employeeData.leaveStartMonth = leaveStartMonth ? parseInt(leaveStartMonth) : null;
            if (geoFenceExempt !== undefined) employeeData.geoFenceExempt = toBool(geoFenceExempt);

            // Replace geo fence assignments when the client sends the list
            if (fenceIds) {
                await tx.employeeGeoFence.deleteMany({ where: { employeeId: employee.id } });
                if (fenceIds.length) {
                    await tx.employeeGeoFence.createMany({
                        data: fenceIds.map(geoFenceId => ({ employeeId: employee.id, geoFenceId })),
                    });
                }
            }

            return tx.employee.update({
                where: { id: employee.id },
                data: employeeData,
                include: { contact: true, department: true, designation: true },
            });
        });

        res.json(result);
    } catch (error) { next(error); }
});

// DELETE /api/employees/:uuid
router.delete('/:uuid', requireRole('admin', 'super_admin'), async (req, res, next) => {
    try {
        const employee = await prisma.employee.findUnique({ where: { uuid: req.params.uuid }, include: { contact: { select: { photo: true } } } });
        if (!employee || employee.tenantId !== req.tenantId) {
            return res.status(404).json({ error: 'Employee not found' });
        }

        await prisma.$transaction(async (tx) => {
            await tx.user.deleteMany({ where: { employeeId: employee.id } });
            await tx.employee.delete({ where: { id: employee.id } });
            await tx.contact.delete({ where: { id: employee.contactId } });
        });

        removePhotoFile(employee.contact?.photo);
        res.json({ message: 'Employee deleted' });
    } catch (error) { next(error); }
});

// POST /api/employees/:uuid/photo - Upload or replace the employee's profile photo (multipart field "photo")
router.post('/:uuid/photo', requireRole('admin', 'super_admin'), (req, res, next) => {
    photoUpload(req, res, async (uploadErr) => {
        try {
            if (uploadErr) {
                const status = uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
                const message = uploadErr.code === 'LIMIT_FILE_SIZE' ? 'Photo must be 5 MB or smaller' : uploadErr.message;
                return res.status(status).json({ error: message });
            }
            if (!req.file) return res.status(400).json({ error: 'Choose a photo to upload' });

            const employee = await prisma.employee.findUnique({ where: { uuid: req.params.uuid }, include: { contact: true } });
            if (!employee || employee.tenantId !== req.tenantId) {
                fs.unlink(req.file.path, () => { });
                return res.status(404).json({ error: 'Employee not found' });
            }

            const photo = `${PHOTO_URL_PREFIX}${req.file.filename}`;
            await prisma.contact.update({ where: { id: employee.contactId }, data: { photo } });
            removePhotoFile(employee.contact.photo);
            res.json({ photo });
        } catch (error) {
            if (req.file?.path) fs.unlink(req.file.path, () => { });
            next(error);
        }
    });
});

// DELETE /api/employees/:uuid/photo - Remove the employee's profile photo
router.delete('/:uuid/photo', requireRole('admin', 'super_admin'), async (req, res, next) => {
    try {
        const employee = await prisma.employee.findUnique({ where: { uuid: req.params.uuid }, include: { contact: true } });
        if (!employee || employee.tenantId !== req.tenantId) {
            return res.status(404).json({ error: 'Employee not found' });
        }
        await prisma.contact.update({ where: { id: employee.contactId }, data: { photo: null } });
        removePhotoFile(employee.contact.photo);
        res.json({ photo: null });
    } catch (error) { next(error); }
});

// POST /api/employees/generate-users - Generate user accounts for employees who don't have one
router.post('/generate-users', requireRole('admin', 'super_admin'), async (req, res, next) => {
    try {
        const employees = await prisma.employee.findMany({
            where: { tenantId: req.tenantId },
            include: { users: true },
        });

        let created = 0;
        for (const emp of employees) {
            if (emp.users.length === 0 && emp.employeeCode) {
                const passwordHash = await bcrypt.hash(emp.employeeCode, 10);
                await prisma.user.create({
                    data: {
                        tenantId: req.tenantId,
                        username: emp.employeeCode,
                        passwordHash,
                        role: 'employee',
                        employeeId: emp.id,
                    },
                });
                created++;
            }
        }

        res.json({ message: `Generated ${created} user accounts`, created });
    } catch (error) { next(error); }
});

module.exports = router;
