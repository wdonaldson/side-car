import { sourceConnectorContract } from '../src/source-connector.kit.js';
import { createFakeConnector } from './fakes/fake-connector.js';

sourceConnectorContract('fake connector (full capabilities)', () => createFakeConnector());

sourceConnectorContract('fake connector (minimal capabilities)', () =>
  createFakeConnector({
    voteKinds: ['comment'],
    rerunChecks: 'none',
    autoMerge: false,
    iterations: true,
    ownershipSource: 'none',
  }),
);
