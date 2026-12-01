'use client';

import { useEffect } from 'react';
import styles from './chart-import.module.css';

export function ChartFilePicker({ accept, label, filename, disabled, onSelect, onMultiple }: {
  accept: string;
  label: string;
  filename?: string;
  disabled?: boolean;
  onSelect: (file: File) => void;
  onMultiple: () => void;
}) {
  useEffect(() => {
    function handleDragOver(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      event.preventDefault();
      transfer.dropEffect = disabled ? 'none' : 'copy';
    }

    function handleDrop(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      event.preventDefault();
      if (disabled) return;
      const { files } = transfer;
      if (files.length > 1) onMultiple();
      else if (files[0]) onSelect(files[0]);
    }

    window.addEventListener('dragover', handleDragOver, true);
    window.addEventListener('drop', handleDrop, true);
    return () => {
      window.removeEventListener('dragover', handleDragOver, true);
      window.removeEventListener('drop', handleDrop, true);
    };
  }, [disabled, onMultiple, onSelect]);

  return (
    <label className={`${styles.file} ${styles.dropZone}`}>
      <span>{label}</span>
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onSelect(file);
          event.currentTarget.value = '';
        }}
      />
      <span className={styles.chooseFile} aria-hidden="true">{filename ? 'Change file' : 'Choose file'}</span>
      {filename && <small aria-live="polite">Selected: {filename}</small>}
    </label>
  );
}
