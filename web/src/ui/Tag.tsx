import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.js';
import './ui.css';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'ai';

export interface TagProps {
  tone?: Tone;
  icon?: IconName;
  /** The tag's text. A tag always has text: colour and icon alone never carry its meaning. */
  children: ReactNode;
  /** Set by a surrounding Tooltip that makes the tag focusable and tappable (it then gets a 44 px touch size). */
  tappable?: boolean;
  tabIndex?: number;
  'aria-describedby'?: string;
}

/** A small status or reason label: risk, checks, AI state, review requested. */
export function Tag({ tone = 'neutral', icon, children, tappable = false, ...rest }: TagProps) {
  return (
    <span className="ui-tag" data-tone={tone} data-tappable={tappable || undefined} {...rest}>
      {icon === undefined ? null : <Icon name={icon} />}
      <span>{children}</span>
    </span>
  );
}
