import React from 'react';

/** A part of /admin that folds away under its heading. */
export default function AdminSection({
  title,
  open,
  danger,
  onToggle,
  innerRef,
  children,
}: {
  title: React.ReactNode;
  /** Open to begin with; after that it is the organiser's to open and shut. */
  open?: boolean;
  danger?: boolean;
  onToggle?: (open: boolean) => void;
  innerRef?: React.Ref<HTMLDetailsElement>;
  children: React.ReactNode;
}) {
  return (
    <details
      ref={innerRef}
      className={`admin-block admin-sec${danger ? ' danger' : ''}`}
      open={open}
      onToggle={onToggle ? (e) => onToggle(e.currentTarget.open) : undefined}
    >
      <summary>{title}</summary>
      {children}
    </details>
  );
}
