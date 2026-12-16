import { Button, IconButton } from '../Button.js';
import { Icon, ICON_NAMES } from '../Icon.js';
import { Tag } from '../Tag.js';
import { Tooltip } from '../Tooltip.js';
import './sample.css';

/** Every button, tag, tooltip and icon in one page, for the e2e proof and the evidence screenshots. */
export function ComponentsGallery() {
  return (
    <div className="sample-stack gallery">
      <h2>Buttons</h2>
      <div className="gallery-row">
        <Button>Default</Button>
        <Button variant="primary" icon="check">
          Approve
        </Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger" icon="close">
          Discard draft
        </Button>
        <Button disabled>Disabled</Button>
        <Button loading variant="primary">
          Posting
        </Button>
      </div>
      <h2>Icon buttons</h2>
      <div className="gallery-row">
        <Tooltip content="Search">
          <IconButton icon="search" label="Search" />
        </Tooltip>
        <IconButton icon="settings" label="Settings" variant="default" />
        <IconButton icon="more" label="More actions" />
        <IconButton icon="close" label="Close" variant="danger" />
        <IconButton icon="check" label="Approving" loading variant="primary" />
      </div>
      <h2>Tags</h2>
      <div className="gallery-row">
        <Tag>Needs review</Tag>
        <Tag tone="info" icon="requested">
          Requested
        </Tag>
        <Tag tone="success" icon="check">
          Checks passed
        </Tag>
        <Tag tone="warning" icon="stale">
          Stale 5d
        </Tag>
        <Tag tone="danger" icon="alert">
          High risk
        </Tag>
        <Tooltip content="Raised to the top of your queue by auto-review" focusable>
          <Tag tone="ai" icon="ai">
            Raised by AI
          </Tag>
        </Tooltip>
        <Tag tone="warning" icon="alert">
          Waiting on a reviewer from the billing reconciliation platform team for more than two working weeks
        </Tag>
      </div>
      <h2>Icons</h2>
      <ul className="gallery-icons">
        {ICON_NAMES.map((name) => (
          <li key={name}>
            <Icon name={name} />
            <span>{name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
