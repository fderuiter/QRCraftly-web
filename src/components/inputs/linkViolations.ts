import type { UrlData, MeetingData, TextData } from "@/packages/qr-payload/core";
import { CONTAINMENT_PROFILES } from "@/packages/qr-payload/core";
import { UrlContract, TextContract } from "@/packages/qr-payload/contracts";
import { QRType } from "@/packages/core/types";
import { isDangerousUrl, validateUrlAndInject, UNSUPPORTED_SCHEME_PREFIX } from "@/packages/core/security";
import { normalizeUrl, shouldNormalizeUrl } from "@/packages/core/url";

/**
 * The first violation that should stop a link or text field from reaching the preview: a script or
 * data scheme in any of them, or a scheme outside the allowlist in the link types. Returns a
 * violation code, or null when the content may be rendered.
 */
export const findBlockingViolation = (
  type: typeof QRType.URL | typeof QRType.MEETING | typeof QRType.TEXT,
  data: UrlData | MeetingData | TextData,
): string | null => {
  if (type === QRType.TEXT && 'text' in data) {
    if (!data.text) return null;
    const constructed = TextContract.construct(data);
    return isDangerousUrl(constructed) ? 'URI_INJECTION_VIOLATION' : null;
  }

  if (!('url' in data) || !data.url) return null;

  const constructed =
    type === QRType.URL
      ? UrlContract.construct(data)
      : (() => {
          const trimmed = data.url.trim();
          return shouldNormalizeUrl(trimmed) ? normalizeUrl(trimmed) : trimmed;
        })();

  const violations = validateUrlAndInject(constructed, CONTAINMENT_PROFILES.URL);
  const blocking = violations.find(
    (v) => v === 'URI_INJECTION_VIOLATION' || v.startsWith(UNSUPPORTED_SCHEME_PREFIX),
  );
  return blocking ?? null;
};
