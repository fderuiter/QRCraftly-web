# `wallet-pass` (`@/packages/wallet-pass`)

Client-side Apple Wallet (`.pkpass`) and Google Wallet pass builder written in-house using WebCrypto with zero third-party cryptography dependencies. Parses PEM certificates and keys, imports private keys as non-extractable in memory, builds `pass.json` and `manifest.json`, and creates detached CMS SignedData (RFC 5652) signatures.

## Entry points

- `index.ts`: `describePassContent`, `passColorsFrom`, `createPassSigner`, `buildApplePass`, `buildGoogleSaveLink`, `isIssuerId`, `readServiceAccount`, `WalletPassError`, and certificate, PEM, and DER types (`CertificateInfo`, `PemBlock`, `DerNode`).

## Boundary rules

- Import only through `@/packages/wallet-pass` (`index.ts`).
- Never import internal files under `lib/` or `tests/` from outside this package.
- Verified automatically by `pnpm run lint:boundaries`.

## Documentation

- [Packages overview](../README.md)
- [Developer integration guide](../../../docs/public/INTEGRATION.md)
