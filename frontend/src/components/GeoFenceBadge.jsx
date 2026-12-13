import { formatDistance } from '../lib/media';

// Shows the geo fence result stored with a punch: { status, fence_name, distance_m, radius_m, mode }
export default function GeoFenceBadge({ geofence, compact = false }) {
    if (!geofence || !geofence.status) return null;
    const { status, fence_name: fence, distance_m: distance } = geofence;
    let cls = 'badge-info';
    let text = '';
    if (status === 'inside') { cls = 'badge-success'; text = compact ? `In ${fence}` : `Inside ${fence}`; }
    else if (status === 'outside') { cls = 'badge-danger'; text = `Outside ${fence} (${formatDistance(distance)} away)`; }
    else if (status === 'exempt') { text = 'Geo fence exempt'; }
    else if (status === 'no_location') { cls = 'badge-warning'; text = 'No GPS'; }
    else return null;
    return <span className={`badge ${cls}`} title="Geo fence check at punch time" style={{ whiteSpace: 'nowrap' }}>📍 {text}</span>;
}
