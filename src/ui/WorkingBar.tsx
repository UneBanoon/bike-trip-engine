import { useEffect, useState } from 'react';

/** Pinned to the top while the app is looking things up, so it never looks stuck. */
export default function WorkingBar({ step, detail }: { step: string | null; detail: string | null }) {
  const [start, setStart] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const active = step != null;

  useEffect(() => {
    if (!active) {
      setStart(null);
      return;
    }
    setStart(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);

  if (!active) return null;
  const secs = start ? Math.max(0, Math.round((now - start) / 1000)) : 0;
  const elapsed = secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`;
  return (
    <div className="working-bar" role="status" aria-live="polite">
      <span className="spinner" aria-hidden />
      <div className="working-text">
        <b>{step}</b>
        {detail && <span>{detail}</span>}
      </div>
      <span className="working-time">{elapsed}</span>
      <div className="working-track" aria-hidden>
        <div />
      </div>
    </div>
  );
}
