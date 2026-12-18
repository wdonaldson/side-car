import { useId, useState, type ReactNode } from 'react';
import { Button, Tooltip, type ButtonVariant } from '../../ui/index.js';

/**
 * A control that cannot be used right now, in the shell's disabled-with-reason pattern: it stays visible, it is announced as
 * disabled (`aria-disabled`, still focusable so the reason can be reached from the keyboard), pressing it does nothing, and the
 * reason is in a tooltip (a tap toggles it on touch) and in its accessible description. With `reason` left out it is an ordinary button.
 */
export function ReasonButton({ reason, onClick, children, variant, loading, label }: { reason?: string | undefined; onClick: () => void; children: ReactNode; variant?: ButtonVariant; loading?: boolean; label?: string }) {
  const why = useId();
  const [open, setOpen] = useState(false);
  if (reason === undefined) {
    return (
      <Button {...(variant === undefined ? {} : { variant })} {...(loading === undefined ? {} : { loading })} {...(label === undefined ? {} : { 'aria-label': label })} onClick={onClick}>
        {children}
      </Button>
    );
  }
  return (
    <>
      <Tooltip content={reason} open={open} onOpenChange={setOpen}>
        {/* The ui Button owns `aria-disabled` for its loading state, so this one is the same element and classes with its own. */}
        <button
          type="button"
          className={['ui-btn', variant === undefined || variant === 'default' ? '' : `ui-btn--${variant}`].filter(Boolean).join(' ')}
          {...(label === undefined ? {} : { 'aria-label': label })}
          aria-disabled="true"
          aria-describedby={why}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="ui-btn__label">{children}</span>
        </button>
      </Tooltip>
      <span id={why} className="ui-visually-hidden">
        {reason}
      </span>
    </>
  );
}
