import { useState, useEffect, useRef } from 'react';
import api from '../lib/api';
import { mediaUrl } from '../lib/media';
import EmployeeAvatar from '../components/EmployeeAvatar';
import { Plus, Edit, Trash2, Search, Key, UserPlus, Camera, X } from 'lucide-react';

const EMPTY_FORM = { employeeCode: '', firstName: '', lastName: '', email: '', phone: '', gender: 'male', departmentId: '', designationId: '', joiningDate: '', password: '', category: 'confirmed', leaveStartMonth: '', geoFenceExempt: false, geoFenceIds: [] };
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export default function Employees() {
    const [employees, setEmployees] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [designations, setDesignations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [search, setSearch] = useState('');
    const [showModal, setShowModal] = useState(false);
    const [editItem, setEditItem] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [geoFences, setGeoFences] = useState([]);
    // Photo: a newly chosen file (uploaded after save), or a request to remove the current one
    const [photoFile, setPhotoFile] = useState(null);
    const [photoPreview, setPhotoPreview] = useState(null);
    const [removePhoto, setRemovePhoto] = useState(false);
    const [saving, setSaving] = useState(false);
    const photoInputRef = useRef(null);

    const loadData = () => {
        Promise.all([
            api.get('/employees', { params: { search, limit: 100 } }),
            api.get('/departments'),
            api.get('/designations'),
            api.get('/geo-fences', { params: { status: 'active' } }).catch(() => ({ data: [] })),
        ]).then(([empRes, deptRes, desigRes, geoRes]) => {
            setEmployees(empRes.data.data || []);
            setDepartments(deptRes.data || []);
            setDesignations(desigRes.data || []);
            setGeoFences(geoRes.data || []);
            setLoadError('');
            setLoading(false);
        }).catch((err) => {
            setLoadError(err.response?.data?.error || err.response?.data?.message || 'Could not load employees. Please try again.');
            setLoading(false);
        });
    };

    useEffect(() => { loadData(); }, [search]);

    const syncUser = async (uuid) => {
        try {
            await api.post(`/devices/sync-user-all/${uuid}`);
            alert('Success: User sync command queued for all active devices.');
        } catch (err) { alert('Failed to queue sync command'); }
    };

    const resetPhotoState = (currentPhoto = null) => {
        if (photoPreview && photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
        setPhotoFile(null);
        setPhotoPreview(currentPhoto ? mediaUrl(currentPhoto) : null);
        setRemovePhoto(false);
        if (photoInputRef.current) photoInputRef.current.value = '';
    };

    const onPhotoChosen = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!PHOTO_TYPES.includes(file.type)) { alert('Photo must be a JPG, PNG or WebP image.'); e.target.value = ''; return; }
        if (file.size > MAX_PHOTO_BYTES) { alert('Photo must be 5 MB or smaller.'); e.target.value = ''; return; }
        if (photoPreview && photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
        setPhotoFile(file);
        setPhotoPreview(URL.createObjectURL(file));
        setRemovePhoto(false);
    };

    const onPhotoRemoved = () => {
        if (photoPreview && photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
        setPhotoFile(null);
        setPhotoPreview(null);
        setRemovePhoto(!!editItem?.photo);
        if (photoInputRef.current) photoInputRef.current.value = '';
    };

    const toggleFence = (id) => {
        setForm(f => ({ ...f, geoFenceIds: f.geoFenceIds.includes(id) ? f.geoFenceIds.filter(x => x !== id) : [...f.geoFenceIds, id] }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setSaving(true);
        let saved = null;
        try {
            // Clean payload
            const payload = { ...form };
            if (payload.departmentId === '') payload.departmentId = null;
            if (payload.designationId === '') payload.designationId = null;

            if (editItem) {
                saved = (await api.put(`/employees/${editItem.uuid}`, payload)).data;
            } else {
                saved = (await api.post('/employees', { ...payload, createUser: true, password: form.password || form.employeeCode })).data;
            }
        } catch (err) {
            setSaving(false);
            alert(err.response?.data?.error || err.response?.data?.message || 'Failed to save');
            return;
        }

        // Photo changes go in a second request (multipart)
        const uuid = saved?.uuid || editItem?.uuid;
        try {
            if (photoFile && uuid) {
                const fd = new FormData();
                fd.append('photo', photoFile);
                await api.post(`/employees/${uuid}/photo`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
            } else if (removePhoto && uuid) {
                await api.delete(`/employees/${uuid}/photo`);
            }
        } catch (err) {
            alert(`Employee saved, but the photo could not be updated: ${err.response?.data?.error || err.message}`);
        }

        setSaving(false);
        setShowModal(false);
        setEditItem(null);
        setForm(EMPTY_FORM);
        resetPhotoState();
        loadData();
    };

    const handleEdit = (emp) => {
        setEditItem(emp);
        setForm({
            employeeCode: emp.employeeCode, firstName: emp.name?.split(' ')[0] || '', lastName: emp.name?.split(' ').slice(1).join(' ') || '',
            email: emp.email || '', phone: emp.phone || '', gender: emp.gender || 'male',
            departmentId: emp.departmentId || '', designationId: emp.designationId || '',
            joiningDate: emp.joiningDate?.split('T')[0] || '', password: '',
            category: emp.category || 'confirmed', leaveStartMonth: emp.leaveStartMonth || '',
            geoFenceExempt: !!emp.geoFenceExempt, geoFenceIds: emp.geoFenceIds || [],
        });
        resetPhotoState(emp.photo);
        setShowModal(true);
    };

    const handleDelete = async (uuid) => {
        if (!confirm('Delete this employee?')) return;
        try { await api.delete(`/employees/${uuid}`); loadData(); } catch (err) { alert('Failed to delete'); }
    };

    const generateUsers = async () => {
        if (!confirm('This will create portal accounts for all employees who do not have one. The username and password will be their Employee Code. Continue?')) return;
        try {
            const res = await api.post('/employees/generate-users');
            alert(res.data.message);
        } catch (err) { alert('Failed to generate users'); }
    };

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '22px', fontWeight: 700 }}>Employees</h2>
                <div>
                    <button className="btn btn-ghost btn-sm" onClick={generateUsers} title="Create portal accounts for employees" style={{ marginRight: '8px', border: '1px solid var(--border)' }}>
                        <Key size={16} style={{ marginRight: '6px' }} /> Enable Portal Access
                    </button>
                    <button className="btn btn-primary" onClick={() => { setEditItem(null); setForm(EMPTY_FORM); resetPhotoState(); setShowModal(true); }}>
                        <Plus size={16} /> Add Employee
                    </button>
                </div>
            </div>

            <div style={{ marginBottom: '16px' }}>
                <div style={{ position: 'relative', maxWidth: '320px' }}>
                    <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input className="form-input" style={{ paddingLeft: '36px' }} placeholder="Search by name, code, phone..." value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
            </div>

            <div className="card">
                <table className="data-table">
                    <thead><tr>
                        <th style={{ width: 48 }}>Photo</th><th>Code</th><th>Name</th><th>Department</th><th>Designation</th><th>Phone</th><th>Status</th><th>Actions</th>
                    </tr></thead>
                    <tbody>
                        {employees.map(emp => (
                            <tr key={emp.uuid}>
                                <td><EmployeeAvatar photo={emp.photo} name={emp.name} size={34} /></td>
                                <td><strong>{emp.employeeCode}</strong></td>
                                <td>{emp.name}</td>
                                <td>{emp.department || '-'}</td>
                                <td>{emp.designation || '-'}</td>
                                <td>{emp.phone || '-'}</td>
                                <td><span className={`badge badge-${emp.status === 'active' ? 'success' : 'danger'}`}>{emp.status}</span></td>
                                <td style={{ display: 'flex', gap: '6px' }}>
                                    <button className="btn btn-ghost btn-sm" onClick={() => syncUser(emp.uuid)} title="Push to Biometric Devices" style={{ color: 'var(--primary)' }}><UserPlus size={14} /></button>
                                    <button className="btn btn-ghost btn-sm" onClick={() => handleEdit(emp)}><Edit size={14} /></button>
                                    <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(emp.uuid)}><Trash2 size={14} /></button>
                                </td>
                            </tr>
                        ))}
                        {employees.length === 0 && <tr><td colSpan="8" style={{ textAlign: 'center', padding: '40px', color: loadError ? 'var(--danger, #ef4444)' : 'var(--text-muted)' }}>{loadError || (loading ? 'Loading...' : 'No employees found')}</td></tr>}
                    </tbody>
                </table>
            </div>

            {showModal && (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3 className="modal-title">{editItem ? 'Edit Employee' : 'Add Employee'}</h3>
                            <button className="btn btn-ghost btn-sm" onClick={() => setShowModal(false)}>✕</button>
                        </div>
                        <form onSubmit={handleSubmit}>
                            <div className="modal-body">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
                                    {photoPreview
                                        ? <img src={photoPreview} alt="Employee" style={{ width: 84, height: 84, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--border)' }} />
                                        : <EmployeeAvatar name={form.firstName || '?'} size={84} />}
                                    <div>
                                        <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={onPhotoChosen} style={{ display: 'none' }} />
                                        <div style={{ display: 'flex', gap: 8 }}>
                                            <button type="button" className="btn btn-ghost btn-sm" style={{ border: '1px solid var(--border)' }} onClick={() => photoInputRef.current?.click()}>
                                                <Camera size={14} /> {photoPreview ? 'Change photo' : 'Upload photo'}
                                            </button>
                                            {photoPreview && (
                                                <button type="button" className="btn btn-ghost btn-sm" onClick={onPhotoRemoved}><X size={14} /> Remove</button>
                                            )}
                                        </div>
                                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>JPG, PNG or WebP, up to 5 MB. Used in reports and attendance approvals.</div>
                                    </div>
                                </div>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Employee Code *</label>
                                        <input className="form-input" value={form.employeeCode} onChange={e => setForm({ ...form, employeeCode: e.target.value })} required />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Gender</label>
                                        <select className="form-select" value={form.gender} onChange={e => setForm({ ...form, gender: e.target.value })}>
                                            <option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
                                        </select>
                                    </div>
                                </div>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">First Name *</label>
                                        <input className="form-input" value={form.firstName} onChange={e => setForm({ ...form, firstName: e.target.value })} required />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Last Name</label>
                                        <input className="form-input" value={form.lastName} onChange={e => setForm({ ...form, lastName: e.target.value })} />
                                    </div>
                                </div>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Email</label>
                                        <input className="form-input" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Phone</label>
                                        <input className="form-input" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
                                    </div>
                                </div>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Department</label>
                                        <select className="form-select" value={form.departmentId} onChange={e => setForm({ ...form, departmentId: e.target.value ? parseInt(e.target.value) : '' })}>
                                            <option value="">Select</option>
                                            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                                        </select>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Designation</label>
                                        <select className="form-select" value={form.designationId} onChange={e => setForm({ ...form, designationId: e.target.value ? parseInt(e.target.value) : '' })}>
                                            <option value="">Select</option>
                                            {designations
                                                .filter(d => !form.departmentId || d.departmentId === parseInt(form.departmentId) || !d.departmentId)
                                                .map(d => <option key={d.id} value={d.id}>{d.name}</option>)
                                            }
                                        </select>
                                    </div>
                                </div>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Joining Date</label>
                                        <input className="form-input" type="date" value={form.joiningDate} onChange={e => setForm({ ...form, joiningDate: e.target.value })} />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Category</label>
                                        <select className="form-select" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                                            <option value="confirmed">Confirmed</option>
                                            <option value="time_scale">Time-Scale</option>
                                            <option value="contract">Contract</option>
                                            <option value="adhoc">Adhoc</option>
                                            <option value="part_time">Part-Time</option>
                                        </select>
                                    </div>
                                </div>
                                <div className="form-group">
                                    <label className="form-label">Leave Start Month</label>
                                    <select className="form-select" value={form.leaveStartMonth} onChange={e => setForm({ ...form, leaveStartMonth: e.target.value ? parseInt(e.target.value) : '' })}>
                                        <option value="">Not Set</option>
                                        <option value="1">January</option><option value="2">February</option><option value="3">March</option>
                                        <option value="4">April</option><option value="5">May</option><option value="6">June</option>
                                        <option value="7">July</option><option value="8">August</option><option value="9">September</option>
                                        <option value="10">October</option><option value="11">November</option><option value="12">December</option>
                                    </select>
                                </div>
                                <div className="form-group">
                                    <label className="form-label">Geo fence (mobile punch locations)</label>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 8 }}>
                                        <input type="checkbox" checked={form.geoFenceExempt} onChange={e => setForm({ ...form, geoFenceExempt: e.target.checked })} />
                                        Exempt: can punch from anywhere (field staff)
                                    </label>
                                    {!form.geoFenceExempt && (
                                        geoFences.length === 0 ? (
                                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No sites set up yet. Add them under Geo Fences.</div>
                                        ) : (
                                            <>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                                    {geoFences.map(f => (
                                                        <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, padding: '4px 10px', border: '1px solid var(--border)', borderRadius: 16, cursor: 'pointer' }}>
                                                            <input type="checkbox" checked={form.geoFenceIds.includes(f.id)} onChange={() => toggleFence(f.id)} />
                                                            {f.name} <span style={{ color: 'var(--text-muted)' }}>({f.radius} m)</span>
                                                        </label>
                                                    ))}
                                                </div>
                                                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                                                    {form.geoFenceIds.length ? 'Can punch only at the ticked sites.' : 'None ticked: can punch at any active site.'}
                                                </div>
                                            </>
                                        )
                                    )}
                                </div>
                                {!editItem && (
                                    <div className="form-group">
                                        <label className="form-label">Password (default = employee code)</label>
                                        <input className="form-input" type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} placeholder="Leave blank to use employee code" />
                                    </div>
                                )}
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-ghost" onClick={() => setShowModal(false)}>Cancel</button>
                                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : editItem ? 'Update' : 'Create'}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
