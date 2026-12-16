# Contracts

The contract sketches drafted here now live, compiled and versioned, in
[`packages/contracts/src`](../../../packages/contracts/src) (T010, [#103](https://github.com/wdonaldson/side-car/issues/103)).
Edit them there: that package is the source of truth, and changing a contract means bumping its
`*_CONTRACT_VERSION` ([ADR-0013](../../../docs/adr/0013-extension-registry-and-versioning.md)).

The logger contract's types are implemented in `@prdash/core` and re-exported by the package.
