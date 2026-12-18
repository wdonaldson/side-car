import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { Icon, type IconName } from './Icon.js';
import './ui.css';

export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  icon?: IconName;
  /** A request is running: the button shows a spinner, keeps its label and ignores clicks (it stays focusable). */
  loading?: boolean;
  children: ReactNode;
}

const className = (variant: ButtonVariant, extra?: string): string =>
  ['ui-btn', variant === 'default' ? '' : `ui-btn--${variant}`, extra ?? ''].filter(Boolean).join(' ');

/** A button at least 44 px square. A danger button must say what it destroys in its label. */
export function Button({ variant = 'default', icon, loading = false, children, onClick, className: extra, type = 'button', 'aria-disabled': ariaDisabled, ...rest }: ButtonProps) {
  // `aria-disabled` (a button that stays focusable so its reason can be read, and does nothing) is kept; `loading` also sets it.
  const inert = ariaDisabled === true || ariaDisabled === 'true';
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };
  return (
    <button {...rest} type={type} className={className(variant, extra)} aria-busy={loading || undefined} aria-disabled={loading || inert || undefined} data-inert={(inert && !loading) || undefined} onClick={click}>
      {loading ? <span className="ui-spin"><Icon name="spinner" /></span> : icon === undefined ? null : <Icon name={icon} />}
      <span className="ui-btn__label">{children}</span>
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  ref?: Ref<HTMLButtonElement>;
  icon: IconName;
  /** What the button does; spoken, and the text of its tooltip when wrapped in one. */
  label: string;
  variant?: ButtonVariant;
  loading?: boolean;
}

/** An icon-only button: a square at least 44 px, named by `label`. */
export function IconButton({ icon, label, variant = 'ghost', loading = false, onClick, className: extra, type = 'button', ...rest }: IconButtonProps) {
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };
  return (
    <button {...rest} type={type} aria-label={label} className={className(variant, `ui-btn--icon ${extra ?? ''}`.trim())} aria-busy={loading || undefined} aria-disabled={loading || undefined} onClick={click}>
      {loading ? <span className="ui-spin"><Icon name="spinner" /></span> : <Icon name={icon} />}
    </button>
  );
}
