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

import { algorithm, integer, octetString, readDerAll, sequence, TAG } from './der';
import { WalletPassError } from './errors';

/** One PEM block: its label (for example `CERTIFICATE`) and decoded bytes. */
export interface PemBlock {
  label: string;
  bytes: Uint8Array;
}

/** Largest certificate, key, or service-account file parsed, in bytes (256 KiB). */
export const MAX_WALLET_FILE_BYTES = 256 * 1024;

const MAX_WALLET_FILE_KIB = MAX_WALLET_FILE_BYTES / 1024;
const RSA_ENCRYPTION = '1.2.840.113549.1.1.1';
const PEM_MARKER = '-----';
const PEM_BEGIN_PREFIX = '-----BEGIN ';
const PEM_END_PREFIX = '-----END ';
const PEM_LABEL = /^[A-Z0-9 ]+$/;

/**
 * Refuses wallet-pass key or certificate inputs larger than `MAX_WALLET_FILE_BYTES`.
 * @param input - Raw UTF-8 text or binary bytes.
 * @throws WalletPassError when `input` exceeds the byte cap.
 */
export function assertWalletInputSize(input: string | Uint8Array): void {
  if (typeof input !== 'string') {
    if (input.byteLength > MAX_WALLET_FILE_BYTES) {
      throw new WalletPassError(`This file is larger than ${MAX_WALLET_FILE_KIB} KB, so it was not read. Choose a smaller certificate or key file.`);
    }
    return;
  }
  if (input.length > MAX_WALLET_FILE_BYTES || (input.length * 3 > MAX_WALLET_FILE_BYTES && new TextEncoder().encode(input).byteLength > MAX_WALLET_FILE_BYTES)) {
    throw new WalletPassError(`This file is larger than ${MAX_WALLET_FILE_KIB} KB, so it was not read. Choose a smaller certificate or key file.`);
  }
}

/** Decodes standard base64, ignoring whitespace. */
export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) throw new WalletPassError('The file is not valid base64.');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Reads every PEM block in `text` in a single O(n) pass. Text around the blocks (such as the
 * "Bag Attributes" lines OpenSSL writes) and unclosed `BEGIN` headers are ignored.
 */
export function parsePem(text: string): PemBlock[] {
  assertWalletInputSize(text);
  const blocks: PemBlock[] = [];
  let active: { label: string; bodyStart: number } | null = null;
  let cursor = 0;

  while (cursor < text.length) {
    const start = text.indexOf(PEM_MARKER, cursor);
    if (start === -1) break;

    if (text.startsWith(PEM_BEGIN_PREFIX, start)) {
      const labelStart = start + PEM_BEGIN_PREFIX.length;
      const close = text.indexOf(PEM_MARKER, labelStart);
      if (close === -1) break;
      const label = text.slice(labelStart, close);
      if (PEM_LABEL.test(label)) {
        const bodyStart = close + PEM_MARKER.length;
        active = { label, bodyStart };
        cursor = bodyStart;
      } else {
        cursor = close;
      }
      continue;
    }

    if (text.startsWith(PEM_END_PREFIX, start)) {
      const labelStart = start + PEM_END_PREFIX.length;
      const close = text.indexOf(PEM_MARKER, labelStart);
      if (close === -1) break;
      const label = text.slice(labelStart, close);
      if (PEM_LABEL.test(label)) {
        if (active && active.label === label) {
          blocks.push({ label, bytes: base64ToBytes(text.slice(active.bodyStart, start)) });
          active = null;
        }
        cursor = close + PEM_MARKER.length;
      } else {
        cursor = close;
      }
      continue;
    }

    cursor = start + (text[start + PEM_MARKER.length] === '-' ? 1 : PEM_MARKER.length);
  }

  return blocks;
}

/**
 * Finds the private key in PEM text and returns it as PKCS#8, which is what WebCrypto imports.
 * A PKCS#1 `RSA PRIVATE KEY` (OpenSSL's older output) is wrapped into PKCS#8. Encrypted keys
 * are refused with a hint, since the page never asks for a key's password.
 */
export function privateKeyToPkcs8(text: string): Uint8Array {
  const blocks = parsePem(text);
  if (blocks.some((block) => block.label === 'ENCRYPTED PRIVATE KEY') || /Proc-Type: 4,ENCRYPTED/.test(text)) {
    throw new WalletPassError('This private key is protected with a password. Export it without one, for example with "openssl pkey -in key.pem -out key-plain.pem".');
  }
  const pkcs8 = blocks.find((block) => block.label === 'PRIVATE KEY');
  if (pkcs8) return pkcs8.bytes;
  const pkcs1 = blocks.find((block) => block.label === 'RSA PRIVATE KEY');
  if (pkcs1) {
    if (readDerAll(pkcs1.bytes).tag !== TAG.SEQUENCE) throw new WalletPassError('The RSA private key is damaged.');
    return sequence(integer(0), algorithm(RSA_ENCRYPTION), octetString(pkcs1.bytes));
  }
  throw new WalletPassError('No private key was found. Choose a PEM file that contains "BEGIN PRIVATE KEY".');
}

/** Returns every certificate in PEM text, in order. */
export function certificatesFromPem(text: string): Uint8Array[] {
  return parsePem(text)
    .filter((block) => block.label === 'CERTIFICATE')
    .map((block) => block.bytes);
}

/**
 * Reads the certificates in a file: PEM text with one or more certificates, or a single DER
 * certificate, which is how Apple's developer site downloads them (`.cer`).
 */
export function certificatesFromFile(bytes: Uint8Array): Uint8Array[] {
  assertWalletInputSize(bytes);
  const text = new TextDecoder().decode(bytes);
  if (text.includes('-----BEGIN')) return certificatesFromPem(text);
  return bytes.length > 0 && bytes[0] === TAG.SEQUENCE ? [bytes] : [];
}
