/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

/**
 * Wallet passes made and signed in the browser (ADR 0048): Apple `.pkpass` files signed with the
 * person's own Pass Type ID certificate, and Google Wallet save links signed with their own
 * service-account key. Keys are imported as non-extractable WebCrypto keys and
 * live only in memory; nothing is sent anywhere.
 */
export { WalletPassError } from './lib/errors';
export { describePassContent, passColorsFrom, type PassColors, type PassContent, type PassField } from './lib/content';
export { createPassSigner, type ApplePassKeys, type PassSigner } from './lib/signer';
export { buildApplePass, type ApplePass, type ApplePassInput, type PassImageName, type PassJson } from './lib/pkpass';
export { buildGoogleSaveLink, isIssuerId, readServiceAccount, type GoogleSaveLink, type GoogleServiceAccount, type GoogleWalletInput } from './lib/google';
export type { CertificateInfo } from './lib/certificate';
export { MAX_WALLET_FILE_BYTES, type PemBlock } from './lib/pem';
// The minimal DER reader and writer behind the certificate and CMS code; the tests build their
// throwaway certificate authority with it, so no private key is ever committed.
export type { DerNode } from './lib/der';
