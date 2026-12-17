import type { FocusReasonEntry } from '@prdash/shared';
import { Tag } from '../../ui/index.js';
import { ageText, NOT_KNOWN, orNotKnown, plain } from './focus-model.js';
import './focus.css';

const yesNo = (v: boolean | 'unknown', yes: string, no: string): string => orNotKnown(v, (b) => (b ? yes : no));

/** The block one reason adds to a card (plan D4). Everything here is text: untrusted words are cut and never interpreted. */
export function ReasonDetail({ entry, now }: { entry: FocusReasonEntry; now: number }) {
  switch (entry.reason) {
    case 'requested': {
      const { by, at, via } = entry.detail;
      return (
        <p className="focus-detail">
          Requested by {by === 'unknown' ? NOT_KNOWN : plain(by, 120)}
          {via === undefined ? '' : ` through ${plain(via, 120)}`}, {at === 'unknown' ? `time ${NOT_KNOWN}` : ageText((now - at) / 3_600_000)}. It is your turn.
        </p>
      );
    }
    case 'raised': {
      const d = entry.detail;
      return (
        <div className="focus-detail">
          <p>
            <Tag tone={d.severity === 'high' ? 'danger' : d.severity === 'medium' ? 'warning' : 'neutral'}>{d.severity} severity</Tag> in {plain(d.file, 300)}
            {d.line === undefined ? '' : ` line ${String(d.line)}`}
          </p>
          <p className="focus-detail__label">AI suggestion, may be wrong</p>
          <blockquote className="focus-detail__quote">{plain(d.text)}</blockquote>
          <p className="focus-muted">
            Model {d.model === 'unknown' ? NOT_KNOWN : plain(d.model, 120)}, {ageText(d.ageHours)}
            {d.more > 0 ? `, ${String(d.more)} more ${d.more === 1 ? 'finding' : 'findings'}` : ''}
          </p>
        </div>
      );
    }
    case 'owner': {
      const d = entry.detail;
      return (
        <p className="focus-detail">
          You own {orNotKnown(d.ownedFiles, (n) => `${String(n)} ${n === 1 ? 'file' : 'files'}`)} here by the {d.via === 'codeowners' ? 'CODEOWNERS' : 'path policy'} rule {plain(d.rule, 120)} (pattern {plain(d.pattern, 300)}).
        </p>
      );
    }
    case 'mentioned': {
      const d = entry.detail;
      return (
        <div className="focus-detail">
          <blockquote className="focus-detail__quote">{plain(d.excerpt)}</blockquote>
          <p className="focus-muted">
            {d.author === 'unknown' ? `Author ${NOT_KNOWN}` : plain(d.author, 120)}, {ageText(d.ageHours)}, {d.location === 'unknown' ? `place ${NOT_KNOWN}` : plain(d.location, 300)}
          </p>
        </div>
      );
    }
    case 'yours': {
      const d = entry.detail;
      return (
        <div className="focus-detail">
          {d.needs.length === 0 ? null : <p>Needs: {d.needs.map((n) => plain(n.label, 120)).join(', ')}.</p>}
          {d.waiting.map((w) => (
            <p key={w.author + w.excerpt}>
              {plain(w.author, 120)} is waiting: <q>{plain(w.excerpt)}</q>
            </p>
          ))}
          <p className="focus-muted">
            {yesNo(d.canMerge, `Ready to ${d.platformWord.toLowerCase()}`, `Not ready to ${d.platformWord.toLowerCase()}`)}. Auto-{d.platformWord.toLowerCase()} is {yesNo(d.autoMergeOn, 'on', 'off')}.
          </p>
        </div>
      );
    }
  }
}
