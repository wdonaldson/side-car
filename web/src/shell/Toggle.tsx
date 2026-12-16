import { useId, type ReactNode } from 'react';
import './ui.css';

export interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** What the switch controls. The whole row is the target, at least 44 px high. */
  label: ReactNode;
  /** One line under the label saying what On does; announced with the switch. */
  hint?: ReactNode;
  disabled?: boolean;
}

/**
 * An on/off switch for a setting that takes effect at once (a setting that needs Save is a checkbox).
 * State is shown by position and by a check mark in the thumb, never by colour alone.
 */
export function Toggle({ checked, onChange, label, hint, disabled = false }: ToggleProps) {
  const hintId = useId();
  return (
    <div className="ui-toggle-row">
      <button
        type="button"
        role="switch"
        className="ui-toggle"
        aria-checked={checked}
        aria-describedby={hint === undefined ? undefined : hintId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="ui-toggle__label">{label}</span>
        <span className="ui-toggle__track" aria-hidden="true">
          <span className="ui-toggle__thumb">{checked ? '✓' : ''}</span>
        </span>
      </button>
      {hint === undefined ? null : (
        <p className="ui-toggle__hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}
