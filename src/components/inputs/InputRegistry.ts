import type { ComponentType } from "react";
import { QRType } from "@/packages/core/types";
import { UrlContract, TextContract } from "@/packages/qr-payload/contracts";
import { findBlockingViolation } from "./linkViolations";
import { getInputRuntime } from "./inputRuntimes";
import {
  INPUT_INITIAL_STATES,
  registerFallbackInputComponentResolver,
  type InputDataMap,
  type InputProps,
} from "./inputInitialStates";

import { UrlInput } from "./UrlInput";
import { LazyPaymentInput } from "./LazyPaymentInput";
import { LazyEventInput } from "./LazyEventInput";
import { LazyBulkCsvInput } from "./LazyBulkCsvInput";
import { createLazyInput, createSkeletonPlaceholder } from "./createLazyInput";

export type { InputDataMap, InputProps };

const SINGLE_FIELD_PLACEHOLDER = createSkeletonPlaceholder(["h-10 w-full rounded-lg"]);
const TEXT_PLACEHOLDER = createSkeletonPlaceholder(["h-32 w-full rounded-lg"]);
const WIFI_PLACEHOLDER = createSkeletonPlaceholder([
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-6 w-40 rounded-lg",
]);
const EMAIL_PLACEHOLDER = createSkeletonPlaceholder([
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-24 w-full rounded-lg",
]);
const VCARD_PLACEHOLDER = createSkeletonPlaceholder([
  "h-24 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
]);
const SMS_PLACEHOLDER = createSkeletonPlaceholder([
  "h-10 w-full rounded-lg",
  "h-24 w-full rounded-lg",
]);
const LOCATION_PLACEHOLDER = createSkeletonPlaceholder([
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
]);
const SOCIAL_PLACEHOLDER = createSkeletonPlaceholder([
  "h-10 w-full rounded-lg",
  "h-10 w-full rounded-lg",
]);

// Each of these nine forms is imported eagerly on its own landing page (via QRTypePage's
// `inputComponent` prop) so that page prerenders the real form in static HTML without a hydration
// skeleton swap, while every other route keeps the form code-split behind `createLazyInput`.
const LazyTextInput = createLazyInput<InputProps<typeof QRType.TEXT>>(
  () => import("./TextInput").then((module) => ({ default: module.TextInput })),
  TEXT_PLACEHOLDER,
  "LazyTextInput"
);
const LazyWifiInput = createLazyInput<InputProps<typeof QRType.WIFI>>(
  () => import("./WifiInput").then((module) => ({ default: module.WifiInput })),
  WIFI_PLACEHOLDER,
  "LazyWifiInput"
);
const LazyEmailInput = createLazyInput<InputProps<typeof QRType.EMAIL>>(
  () => import("./EmailInput").then((module) => ({ default: module.EmailInput })),
  EMAIL_PLACEHOLDER,
  "LazyEmailInput"
);
const LazyVCardInput = createLazyInput<InputProps<typeof QRType.VCARD>>(
  () => import("./VCardInput").then((module) => ({ default: module.VCardInput })),
  VCARD_PLACEHOLDER,
  "LazyVCardInput"
);
const LazyPhoneInput = createLazyInput<InputProps<typeof QRType.PHONE>>(
  () => import("./PhoneInput").then((module) => ({ default: module.PhoneInput })),
  SINGLE_FIELD_PLACEHOLDER,
  "LazyPhoneInput"
);
const LazySmsInput = createLazyInput<InputProps<typeof QRType.SMS>>(
  () => import("./SmsInput").then((module) => ({ default: module.SmsInput })),
  SMS_PLACEHOLDER,
  "LazySmsInput"
);
const LazyLocationInput = createLazyInput<InputProps<typeof QRType.LOCATION>>(
  () => import("./LocationInput").then((module) => ({ default: module.LocationInput })),
  LOCATION_PLACEHOLDER,
  "LazyLocationInput"
);
const LazyMeetingInput = createLazyInput<InputProps<typeof QRType.MEETING>>(
  () => import("./MeetingInput").then((module) => ({ default: module.MeetingInput })),
  SINGLE_FIELD_PLACEHOLDER,
  "LazyMeetingInput"
);
const LazySocialInput = createLazyInput<InputProps<typeof QRType.SOCIAL>>(
  () => import("./SocialInput").then((module) => ({ default: module.SocialInput })),
  SOCIAL_PLACEHOLDER,
  "LazySocialInput"
);

/** One QR type's input: its form, starting state, refusal check and payload conversion. */
export interface InputEntry<K extends QRType> {
  Component: ComponentType<InputProps<K>>;
  initialState: InputDataMap[K];
  /**
   * Why the form's content must not reach the preview, or null when it may. Only values that
   * can never become valid are refused, so typing never trips it halfway (AGENTS.md).
   */
  validate: (data: InputDataMap[K]) => string | null;
  construct: (data: InputDataMap[K]) => string;
  hydrate: (raw: string) => InputDataMap[K];
  canHydrate: (raw: string) => boolean;
}

export type Registry = {
  [K in QRType]: InputEntry<K>;
};

/**
 * Builds an input registry entry whose contract and form validator are supplied by the
 * on-demand runtime registry (`inputRuntimes.ts`) instead of static imports.
 */
function createDeferredEntry<K extends QRType>(
  type: K,
  Component: ComponentType<InputProps<K>>,
): InputEntry<K> {
  const initialState = INPUT_INITIAL_STATES[type];
  return {
    Component,
    initialState,
    validate: (data) => getInputRuntime(type)?.validate(data) ?? null,
    construct: (data) => getInputRuntime(type)?.contract.construct(data) ?? "",
    hydrate: (raw) => getInputRuntime(type)?.contract.hydrate(raw) ?? { ...initialState },
    canHydrate: (raw) => getInputRuntime(type)?.contract.matches(raw) ?? false,
  };
}

export const INPUT_REGISTRY: Registry = {
  [QRType.URL]: {
    Component: UrlInput,
    initialState: INPUT_INITIAL_STATES[QRType.URL],
    validate: (data) => findBlockingViolation(QRType.URL, data),
    construct: UrlContract.construct,
    hydrate: UrlContract.hydrate,
    canHydrate: UrlContract.matches,
  },
  [QRType.TEXT]: {
    Component: LazyTextInput,
    initialState: INPUT_INITIAL_STATES[QRType.TEXT],
    validate: (data) => findBlockingViolation(QRType.TEXT, data),
    construct: TextContract.construct,
    hydrate: TextContract.hydrate,
    canHydrate: TextContract.matches,
  },
  [QRType.WIFI]: createDeferredEntry(QRType.WIFI, LazyWifiInput),
  [QRType.EVENT]: createDeferredEntry(QRType.EVENT, LazyEventInput),
  [QRType.EMAIL]: createDeferredEntry(QRType.EMAIL, LazyEmailInput),
  [QRType.VCARD]: createDeferredEntry(QRType.VCARD, LazyVCardInput),
  [QRType.PHONE]: createDeferredEntry(QRType.PHONE, LazyPhoneInput),
  [QRType.SMS]: createDeferredEntry(QRType.SMS, LazySmsInput),
  [QRType.PAYMENT]: createDeferredEntry(QRType.PAYMENT, LazyPaymentInput),
  [QRType.LOCATION]: createDeferredEntry(QRType.LOCATION, LazyLocationInput),
  [QRType.MEETING]: createDeferredEntry(QRType.MEETING, LazyMeetingInput),
  [QRType.SOCIAL]: createDeferredEntry(QRType.SOCIAL, LazySocialInput),
  [QRType.BULK_CSV]: createDeferredEntry(QRType.BULK_CSV, LazyBulkCsvInput),
};

registerFallbackInputComponentResolver((type) => INPUT_REGISTRY[type].Component);

/** The payload string for a type's form data. */
export const constructInput = <K extends QRType>(type: K, data: InputDataMap[K]): string => INPUT_REGISTRY[type].construct(data);

/** Why a type's form data must not reach the preview, or null when it may. */
export const validateInput = <K extends QRType>(type: K, data: InputDataMap[K]): string | null => INPUT_REGISTRY[type].validate(data);

/** The form data a payload string holds, or null when the type cannot read it. Throws if parsing fails. */
export const hydrateInput = <K extends QRType>(type: K, raw: string): InputDataMap[K] | null => {
  const entry: InputEntry<K> = INPUT_REGISTRY[type];
  return entry.canHydrate(raw) ? entry.hydrate(raw) : null;
};
