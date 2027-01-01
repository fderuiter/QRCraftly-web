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

import type { ElementType } from "react";
import { getPublicDomain } from "@/packages/core/site";
import {
  CryptoNetwork,
  SocialPlatform,
  CalendarProvider,
  type UrlData,
  type TextData,
  type EmailData,
  type VCardData,
  type PhoneData,
  type SmsData,
  type PaymentData,
  type EventData,
  type LocationData,
  type MeetingData,
  type SocialData,
  type BulkCsvData,
} from "@/packages/qr-payload/core";
import { QRType, WifiEncryption, type WifiData } from "@/packages/core/types";

export type InputDataMap = {
  [QRType.URL]: UrlData;
  [QRType.TEXT]: TextData;
  [QRType.WIFI]: WifiData;
  [QRType.EVENT]: EventData;
  [QRType.EMAIL]: EmailData;
  [QRType.VCARD]: VCardData;
  [QRType.PHONE]: PhoneData;
  [QRType.SMS]: SmsData;
  [QRType.PAYMENT]: PaymentData;
  [QRType.LOCATION]: LocationData;
  [QRType.MEETING]: MeetingData;
  [QRType.SOCIAL]: SocialData;
  [QRType.BULK_CSV]: BulkCsvData;
};

/** Props every input component takes: the form data for its type and a patch callback. */
export interface InputProps<K extends QRType> {
  data: InputDataMap[K];
  onChange: (updates: Partial<InputDataMap[K]>) => void;
}

/** Lightweight starting form states for every QR type, with zero lazy component imports. */
export const INPUT_INITIAL_STATES: { [K in QRType]: InputDataMap[K] } = {
  [QRType.URL]: {
    url: getPublicDomain(),
  },
  [QRType.TEXT]: {
    text: "",
  },
  [QRType.WIFI]: {
    ssid: "",
    password: "",
    encryption: WifiEncryption.WPA,
    hidden: false,
    eapIdentity: "",
  },
  [QRType.EVENT]: {
    title: "",
    startDate: "",
    endDate: "",
    timezone: "",
    location: "",
    description: "",
    provider: CalendarProvider.ICAL,
  },
  [QRType.EMAIL]: {
    email: "",
    cc: "",
    bcc: "",
    subject: "",
    body: "",
  },
  [QRType.VCARD]: {
    version: "3.0",
    firstName: "",
    lastName: "",
    organization: "",
    title: "",
    phone: "",
    workPhone: "",
    homePhone: "",
    fax: "",
    note: "",
    email: "",
    website: "",
    street: "",
    city: "",
    state: "",
    zip: "",
    country: "",
  },
  [QRType.PHONE]: {
    number: "",
  },
  [QRType.SMS]: {
    number: "",
    message: "",
  },
  [QRType.PAYMENT]: {
    network: CryptoNetwork.BITCOIN,
    address: "",
    iban: "",
    amount: "",
    label: "",
  },
  [QRType.LOCATION]: {
    latitude: "",
    longitude: "",
    format: "maps_url",
  },
  [QRType.MEETING]: {
    url: "",
  },
  [QRType.SOCIAL]: {
    platform: SocialPlatform.INSTAGRAM,
    handle: "",
  },
  [QRType.BULK_CSV]: {
    csvContent: "",
    payloadColumn: "",
    filenameColumn: "",
    exportFormat: "png",
  },
};

type FallbackComponentResolver = (type: QRType) => ElementType;

let fallbackComponentResolver: FallbackComponentResolver | null = null;

/**
 * Registers the fallback component resolver populated when `InputRegistry.ts` is evaluated.
 * @param resolver - Function mapping a `QRType` to its registry component.
 */
export function registerFallbackInputComponentResolver(resolver: FallbackComponentResolver): void {
  fallbackComponentResolver = resolver;
}

/**
 * Returns the fallback input component from `InputRegistry` if it has already been loaded.
 * @param type - The QR type.
 * @returns The registered component, or undefined if `InputRegistry` is not loaded yet.
 */
export function getFallbackInputComponent(type: QRType): ElementType | undefined {
  return fallbackComponentResolver?.(type);
}
