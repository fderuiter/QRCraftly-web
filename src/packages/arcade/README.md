# `arcade` (`@/packages/arcade`)

Headless game logic behind the QR Arcade (`/arcade`): target matrices, the Damage Simulator (blasts, barrages, and Reed-Solomon damage analytics), the Arcade Blaster (micro-cell damage grid, projectile and particle physics), and the empirical scan pipeline that verifies whether a damaged code still decodes.

## Entry points

- `index.ts`: target matrix builder (`buildTargetMatrix`), damage analytics (`analyzeDamage`, `applyBlast`, `planBarrage`), `MicroGrid`, physics helpers, mode definitions (`ARCADE_MODES`, `parseArcadeMode`, `arcadeModeHref`), and `EmpiricalScanPipeline`.
- `client.ts`: React hooks (`useEmpiricalScan`, `useMediaQuery`, `useReducedMotion`, `useLatestRef`).
- `handoff.ts`: in-memory hand-off of a QR design from the generator to the arcade (`stageArcadeTarget`, `getStagedArcadeTarget`, `clearStagedArcadeTarget`).

## Boundary rules

- Import only the root entry points above (`@/packages/arcade`, `@/packages/arcade/client`, `@/packages/arcade/handoff`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
