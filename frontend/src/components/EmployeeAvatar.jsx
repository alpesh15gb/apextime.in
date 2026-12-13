import { mediaUrl } from '../lib/media';

// Round employee photo with an initial as fallback
export default function EmployeeAvatar({ photo, name, size = 32, square = false, style = {} }) {
    const base = {
        width: size, height: size, borderRadius: square ? 4 : '50%', flexShrink: 0,
        objectFit: 'cover', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        ...style,
    };
    if (photo) return <img src={mediaUrl(photo)} alt={name || 'Employee'} style={base} />;
    return (
        <span style={{ ...base, background: 'var(--bg-tertiary, #e5e7eb)', color: 'var(--text-secondary, #555)', fontWeight: 600, fontSize: Math.max(10, Math.round(size * 0.42)) }}>
            {(name?.[0] || '?').toUpperCase()}
        </span>
    );
}
