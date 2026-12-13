import { useState, useEffect } from 'react';
import api from '../lib/api';
import { Plus, Edit, Trash2, MapPin, Crosshair } from 'lucide-react';

const EMPTY_FORM = { name: '', address: '', latitude: '', longitude: '', radius: 200, status: 'active' };

const MODE_OPTIONS = [
    { value: 'block', label: 'Block', help: 'Punches from outside the allowed site are refused.' },
    { value: 'flag', label: 'Allow but flag', help: 'Punches from outside are accepted and marked "Outside" for the approver.' },
    { value: 'off', label: 'Off', help: 'Location is recorded but not checked.' },
];

// OpenStreetMap embed centred on the fence, zoomed to roughly fit the radius
const mapEmbedUrl = (lat, lng, radius) => {
    const la = parseFloat(lat), lo = parseFloat(lng);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
    const dLat = Math.max(0.002, ((parseInt(radius) || 200) / 111000) * 2.5);
    const dLng = dLat / Math.max(0.2, Math.cos((la * Math.PI) / 180));
    const bbox = [lo - dLng, la - dLat, lo + dLng, la + dLat].map(n => n.toFixed(6)).join(',');
    return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${la},${lo}`;
};

const mapLink = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

export default function GeoFences() {
    const [fences, setFences] = useState([]);
    const [mode, setMode] = useState('block');
    const [savedMode, setSavedMode] = useState('block');
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [editItem, setEditItem] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [locating, setLocating] = useState(false);

    const loadData = () => {
        Promise.all([api.get('/geo-fences'), api.get('/geo-fences/settings')])
            .then(([fRes, sRes]) => {
                setFences(fRes.data || []);
                setMode(sRes.data.mode);
                setSavedMode(sRes.data.mode);
                setLoading(false);
            })
            .catch(() => setLoading(false));
    };

    useEffect(() => { loadData(); }, []);

    const saveMode = async () => {
        try {
            await api.put('/geo-fences/settings', { mode });
            setSavedMode(mode);
        } catch (err) {
            alert(err.response?.data?.error || 'Failed to save setting');
        }
    };

    const openCreate = () => { setEditItem(null); setForm(EMPTY_FORM); setShowModal(true); };
    const openEdit = (f) => {
        setEditItem(f);
        setForm({ name: f.name, address: f.address || '', latitude: f.latitude, longitude: f.longitude, radius: f.radius, status: f.status });
        setShowModal(true);
    };

    const useMyLocation = () => {
        if (!navigator.geolocation) return alert('This browser cannot share its location.');
        setLocating(true);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setForm(f => ({ ...f, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) }));
                setLocating(false);
            },
            (e) => {
                setLocating(false);
                alert(e.code === 1 ? 'Location permission denied.' : 'Could not get your location.');
            },
            { enableHighAccuracy: true, timeout: 15000 },
        );
    };

    // Accept "lat, lng" pasted into the latitude box (e.g. copied from Google Maps)
    const onLatitudeChange = (value) => {
        const m = value.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
        if (m) setForm(f => ({ ...f, latitude: m[1], longitude: m[2] }));
        else setForm(f => ({ ...f, latitude: value }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        try {
            if (editItem) await api.put(`/geo-fences/${editItem.uuid}`, form);
            else await api.post('/geo-fences', form);
            setShowModal(false);
            loadData();
        } catch (err) {
            alert(err.response?.data?.error || 'Failed to save');
        }
    };

    const handleDelete = async (f) => {
        if (!confirm(`Delete "${f.name}"? Employees assigned only to this site will then be checked against your other sites.`)) return;
        try { await api.delete(`/geo-fences/${f.uuid}`); loadData(); } catch { alert('Failed to delete'); }
    };

    const activeCount = fences.filter(f => f.status === 'active').length;
    const preview = mapEmbedUrl(form.latitude, form.longitude, form.radius);

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <h2 style={{ fontSize: 22, fontWeight: 700 }}>Geo Fences</h2>
                <button className="btn btn-primary" onClick={openCreate}><Plus size={16} /> Add Site</button>
            </div>

            <div className="card" style={{ padding: 16, marginBottom: 16 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Mobile punch enforcement</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
                    Applies to selfie punches from the employee portal. Biometric device punches are not affected.
                    {activeCount === 0 && ' No active sites yet, so nothing is checked until you add one.'}
                </div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'stretch' }}>
                    {MODE_OPTIONS.map(o => (
                        <label key={o.value} style={{
                            flex: '1 1 200px', cursor: 'pointer', padding: 12, borderRadius: 8,
                            border: `1px solid ${mode === o.value ? 'var(--primary)' : 'var(--border)'}`,
                            background: mode === o.value ? 'var(--bg-tertiary)' : 'transparent',
                        }}>
                            <input type="radio" name="geo-mode" value={o.value} checked={mode === o.value} onChange={() => setMode(o.value)} style={{ marginRight: 8 }} />
                            <strong>{o.label}</strong>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{o.help}</div>
                        </label>
                    ))}
                </div>
                <div style={{ marginTop: 12 }}>
                    <button className="btn btn-primary btn-sm" onClick={saveMode} disabled={mode === savedMode}>Save setting</button>
                </div>
            </div>

            <div className="card">
                <table className="data-table">
                    <thead><tr>
                        <th>Site</th><th>Location</th><th>Radius</th><th>Assigned employees</th><th>Status</th><th>Actions</th>
                    </tr></thead>
                    <tbody>
                        {fences.map(f => (
                            <tr key={f.uuid}>
                                <td><strong>{f.name}</strong>{f.address && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{f.address}</div>}</td>
                                <td>
                                    <a href={mapLink(f.latitude, f.longitude)} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                        <MapPin size={12} /> {Number(f.latitude).toFixed(5)}, {Number(f.longitude).toFixed(5)}
                                    </a>
                                </td>
                                <td>{f.radius} m</td>
                                <td>{f.employeeCount ? f.employeeCount : <span style={{ color: 'var(--text-muted)' }}>Open to all</span>}</td>
                                <td><span className={`badge badge-${f.status === 'active' ? 'success' : 'danger'}`}>{f.status}</span></td>
                                <td style={{ display: 'flex', gap: 6 }}>
                                    <button className="btn btn-ghost btn-sm" onClick={() => openEdit(f)}><Edit size={14} /></button>
                                    <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(f)}><Trash2 size={14} /></button>
                                </td>
                            </tr>
                        ))}
                        {!loading && fences.length === 0 && (
                            <tr><td colSpan="6" style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>No sites yet. Add your office or work site to start checking punch locations.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 10 }}>
                Employees with no sites chosen in their profile can punch at any active site. Pick sites in the employee form to limit someone to specific locations, or mark field staff as exempt.
            </p>

            {showModal && (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3 className="modal-title">{editItem ? 'Edit Site' : 'Add Site'}</h3>
                            <button className="btn btn-ghost btn-sm" onClick={() => setShowModal(false)}>✕</button>
                        </div>
                        <form onSubmit={handleSubmit}>
                            <div className="modal-body">
                                <div className="form-group">
                                    <label className="form-label">Site name *</label>
                                    <input className="form-input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Head Office" required />
                                </div>
                                <div className="form-group">
                                    <label className="form-label">Address</label>
                                    <input className="form-input" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
                                </div>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Latitude *</label>
                                        <input className="form-input" value={form.latitude} onChange={e => onLatitudeChange(e.target.value)} placeholder="17.385044 or paste lat, lng" required />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Longitude *</label>
                                        <input className="form-input" value={form.longitude} onChange={e => setForm({ ...form, longitude: e.target.value })} placeholder="78.486671" required />
                                    </div>
                                </div>
                                <button type="button" className="btn btn-ghost btn-sm" onClick={useMyLocation} disabled={locating} style={{ marginBottom: 12, border: '1px solid var(--border)' }}>
                                    <Crosshair size={14} /> {locating ? 'Getting location...' : 'Use my current location'}
                                </button>
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Radius (metres) *</label>
                                        <input className="form-input" type="number" min="10" max="50000" value={form.radius} onChange={e => setForm({ ...form, radius: e.target.value })} required />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Status</label>
                                        <select className="form-select" value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}>
                                            <option value="active">Active</option>
                                            <option value="inactive">Inactive</option>
                                        </select>
                                    </div>
                                </div>
                                {preview && (
                                    <iframe title="Site map" src={preview} style={{ width: '100%', height: 220, border: '1px solid var(--border)', borderRadius: 8 }} loading="lazy" />
                                )}
                                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                                    Phone GPS is often off by 20 to 50 m indoors, so a radius of 100 m or more avoids refusing people who are really on site.
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button type="button" className="btn btn-ghost" onClick={() => setShowModal(false)}>Cancel</button>
                                <button type="submit" className="btn btn-primary">{editItem ? 'Update' : 'Create'}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
