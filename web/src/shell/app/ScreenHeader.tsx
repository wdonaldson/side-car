import type { ReactNode, Ref } from 'react';
import { Button } from '../Button.js';

export interface ScreenHeaderProps {
  title: string;
  /** Takes focus when the user arrives here, so keyboard and screen-reader users start at the top of the new screen. */
  titleRef: Ref<HTMLHeadingElement>;
  /** The place "← Back" returns to; when given, the header shows the Back button (AC-F18-1.1). */
  backTo?: string | null;
  onBack?: () => void;
  /** More controls beside the title. */
  children?: ReactNode;
}

export function ScreenHeader({ title, titleRef, backTo, onBack, children }: ScreenHeaderProps) {
  return (
    <div className="app-screen__head">
      {onBack === undefined ? null : (
        <Button className="app-screen__back" icon="back" onClick={onBack}>
          {`Back to ${backTo ?? 'Focus'}`}
        </Button>
      )}
      <h1 className="app-screen__title" tabIndex={-1} ref={titleRef}>
        {title}
      </h1>
      {children}
    </div>
  );
}
