import { useId } from 'react';

import { Checkbox } from '~/ui/Checkbox';

import styles from './AllPage.module.css';
import { DETAIL_COLUMNS, type DetailColumn } from './columnPrefs';

export function AllColumns({
  selected,
  onToggle,
}: {
  selected: readonly DetailColumn[];
  onToggle: (column: DetailColumn) => void;
}) {
  const id = useId();
  return (
    <details className={styles.columns}>
      <summary>Columns</summary>
      <div className={styles.columnList} role="group" aria-labelledby={id}>
        <span id={id} className="visually-hidden">
          Columns to show
        </span>
        {DETAIL_COLUMNS.map(({ key, label }) => (
          <label key={key} className={styles.columnOption}>
            <Checkbox checked={selected.includes(key)} onChange={() => onToggle(key)} />
            {label}
          </label>
        ))}
      </div>
    </details>
  );
}
