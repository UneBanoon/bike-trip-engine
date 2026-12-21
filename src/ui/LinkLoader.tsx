import { useState } from 'react';
import { parseRouteLink, SUPPORTED_SITES } from '../engine/links';

/** "Paste a route link" box: Ride with GPS, Komoot and others. */
export default function LinkLoader({ onLoad, busy, compact }: { onLoad: (url: string) => void; busy?: boolean; compact?: boolean }) {
  const [url, setUrl] = useState('');
  const link = url.trim() ? parseRouteLink(url) : null;
  const bad = url.trim().length > 8 && !link;
  const go = () => {
    if (link && !busy) onLoad(url.trim());
  };
  return (
    <div className={`link-loader ${compact ? 'compact' : ''}`} onClick={(e) => e.stopPropagation()}>
      <div className="link-row">
        <input
          type="url"
          placeholder={compact ? 'Paste a route link' : 'Paste a Ride with GPS or Komoot link'}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && go()}
          aria-label="Route link"
        />
        <button className={compact ? '' : 'primary big'} disabled={!link || busy} onClick={go}>
          {busy ? 'Loading…' : 'Load route'}
        </button>
      </div>
      {!compact && (
        <small className={bad ? 'warn' : 'hint-light'}>
          {bad ? `That doesn't look like a route link. Try ${SUPPORTED_SITES}.` : link ? `${link.site} ${link.kind} ${link.id}` : 'Loads public Ride with GPS routes (with their points of interest) and Komoot tours. For Strava, Garmin and others it points you to the download.'}
        </small>
      )}
    </div>
  );
}
