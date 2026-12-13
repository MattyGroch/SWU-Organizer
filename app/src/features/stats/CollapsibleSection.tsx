import { useState, type ReactNode } from 'react';

import styles from './CollapsibleSection.module.css';

const KEY = 'stats:closed';

function readClosed(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    // Unreadable: everything open.
  }
  return [];
}

function writeClosed(ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Not remembered; fine.
  }
}

/**
 * A Stats section whose heading folds it away. Open by default; which sections are closed
 * is remembered on this device (not synced).
 */
export function CollapsibleSection({
  id,
  title,
  actions,
  className,
  children,
}: {
  id: string;
  title: string;
  /** Controls beside the heading; shown only while the section is open. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => !readClosed().includes(id));

  function toggle() {
    const next = !open;
    setOpen(next);
    const closed = readClosed().filter((c) => c !== id);
    writeClosed(next ? closed : [...closed, id]);
  }

  const bodyId = `stats-${id}-body`;
  return (
    <section className={className} aria-labelledby={`stats-${id}`}>
      <div className={styles.head}>
        <h2 id={`stats-${id}`} className={styles.heading}>
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={toggle}
          >
            <span className={styles.chevron} aria-hidden="true" data-open={open} />
            {title}
          </button>
        </h2>
        {open && actions}
      </div>
      <div id={bodyId} hidden={!open} className={styles.body}>
        {children}
      </div>
    </section>
  );
}
