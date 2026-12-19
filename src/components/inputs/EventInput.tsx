import React, { useEffect, useMemo, useState } from "react";
import { type EventData, CalendarProvider, describeViolation } from "@/packages/qr-payload/core";
import { hasChronologicalViolation } from "@/packages/qr-payload/event";
import { TextField, TextAreaField, SelectField } from "../ui/FormFields";
import { FieldNotes, LinkHints, firstWebAddress, hintsId } from "./FieldHints";
import { CONTAINER_SPACING_CLASSES, GRID_TWO_COLUMNS_CLASSES } from "../ui/styles";
import { ToggleSwitch } from "../ui/ToggleSwitch";

/** Provider names for the web-calendar notice. */
const WEB_CALENDAR_OWNERS: Partial<Record<string, string>> = {
  [CalendarProvider.GOOGLE]: "Google",
  [CalendarProvider.OUTLOOK]: "Microsoft",
  [CalendarProvider.OFFICE365]: "Microsoft",
  [CalendarProvider.YAHOO]: "Yahoo",
};

/**
 * The notice under the calendar choice: a web calendar code is a link, so the provider receives
 * the event details when someone opens it (#1364).
 * @param provider - The chosen calendar.
 * @returns The notice, or nothing for iCalendar.
 */
export function webCalendarNotes(provider: string | undefined): string[] {
  const owner = provider ? WEB_CALENDAR_OWNERS[provider] : undefined;
  if (!owner) return [];
  return [`This code is a link to ${owner}. Whoever scans and opens it sends the event's title, times, location and description to ${owner}. Choose iCalendar to keep the event inside the code.`];
}

/**
 * Switches the event between timed and all-day, keeping the chosen days.
 * @param data - The event as it stands.
 * @param allDay - Whether the event becomes all-day.
 * @returns The fields to update.
 */
export function toggleAllDay(data: EventData, allDay: boolean): Partial<EventData> {
  const day = (value: string): string => value.slice(0, 10);
  if (allDay) return { allDay, startDate: day(data.startDate), endDate: day(data.endDate) };
  return {
    allDay,
    startDate: data.startDate ? `${day(data.startDate)}T09:00` : "",
    endDate: data.endDate ? `${day(data.endDate)}T10:00` : "",
  };
}

/** Curated fallback IANA timezones used during SSR and on runtimes without `Intl.supportedValuesOf`. */
const FALLBACK_TIMEZONES: readonly string[] = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Asia/Shanghai",
  "Asia/Kolkata",
  "Australia/Sydney",
];

/**
 * Safely detects the user's local IANA timezone identifier via `Intl.DateTimeFormat`.
 * @returns The detected IANA timezone string, or an empty string if unavailable.
 */
export function detectLocalTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === "string" && tz.trim().length > 0 ? tz.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Builds the sorted list of selectable IANA timezones, using `Intl.supportedValuesOf('timeZone')`
 * when available and falling back to a curated list. Always includes `UTC`, any detected local
 * timezone, and any currently selected timezone.
 * @param localZone - Detected browser IANA timezone, if available.
 * @param currentZone - Currently selected timezone value on the event, if any.
 * @param useIntlCatalog - When true, queries `Intl.supportedValuesOf('timeZone')` if supported.
 * @returns Deduplicated list of IANA timezone identifiers (with `UTC` first, then alphabetical).
 */
export function getAvailableTimezones(
  localZone?: string,
  currentZone?: string,
  useIntlCatalog: boolean = true
): string[] {
  let base: readonly string[] = FALLBACK_TIMEZONES;
  if (useIntlCatalog && typeof Intl !== "undefined" && typeof Intl.supportedValuesOf === "function") {
    try {
      const supported = Intl.supportedValuesOf("timeZone");
      if (supported.length > 0) base = supported;
    } catch {
      base = FALLBACK_TIMEZONES;
    }
  }
  const set = new Set<string>(base);
  set.add("UTC");
  if (localZone && localZone.trim()) set.add(localZone.trim());
  if (currentZone && currentZone.trim()) set.add(currentZone.trim());
  set.delete("UTC");
  const sorted = Array.from(set).sort((a, b) => a.localeCompare(b));
  return ["UTC", ...sorted];
}

/** Region selector value that shows curated common IANA timezones before narrowing by continent. */
const COMMON_TIMEZONE_REGION = "Common";

/** Lookup set of curated fallback IANA timezones for O(1) membership checks. */
const FALLBACK_TIMEZONE_SET = new Set<string>(FALLBACK_TIMEZONES);

/** Extracts the continent/region prefix from an IANA timezone identifier. */
function getTimezoneRegion(tz: string): string {
  const slashIdx = tz.indexOf("/");
  return slashIdx > 0 ? tz.slice(0, slashIdx) : "Other";
}

/** Chooses the initial region filter so any preselected non-common timezone is immediately grouped. */
function initialTimezoneRegion(tz: string | undefined): string {
  if (!tz || tz === "UTC" || FALLBACK_TIMEZONE_SET.has(tz)) return COMMON_TIMEZONE_REGION;
  return getTimezoneRegion(tz);
}

interface EventInputProps {
  data: EventData;
  onChange: (updates: Partial<EventData>) => void;
}

export const EventInput: React.FC<EventInputProps> = ({ data, onChange }) => {
  const currentProvider = data.provider || CalendarProvider.ICAL;
  const supportsRecurrence =
    currentProvider === CalendarProvider.ICAL || currentProvider === CalendarProvider.GOOGLE;
  const chronologicalViolation = hasChronologicalViolation(data.startDate, data.endDate);
  const endDateError = chronologicalViolation
    ? describeViolation("EVENT_CHRONOLOGICAL_VIOLATION")
    : undefined;
  const [localTimezone, setLocalTimezone] = useState<string>("");
  const [clientMounted, setClientMounted] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<string>(() =>
    initialTimezoneRegion(data.timezone)
  );

  // Detect browser timezone and expand the full IANA catalog on client mount so SSR HTML stays deterministic.
  useEffect(() => {
    setLocalTimezone(detectLocalTimezone());
    setClientMounted(true);
  }, []);

  const availableTimezones = useMemo(
    () => getAvailableTimezones(localTimezone, data.timezone, clientMounted),
    [localTimezone, data.timezone, clientMounted]
  );
  const zonesByRegion = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const tz of availableTimezones) {
      if (tz === "UTC" || tz === localTimezone) continue;
      const region = getTimezoneRegion(tz);
      const list = groups.get(region);
      if (list) list.push(tz);
      else groups.set(region, [tz]);
    }
    return groups;
  }, [availableTimezones, localTimezone]);
  const availableRegions = useMemo(
    () => Array.from(zonesByRegion.keys()).sort((a, b) => a.localeCompare(b)),
    [zonesByRegion]
  );
  const visibleTimezones = useMemo(() => {
    const base =
      selectedRegion === COMMON_TIMEZONE_REGION
        ? FALLBACK_TIMEZONES.filter((tz) => tz !== "UTC" && tz !== localTimezone)
        : (zonesByRegion.get(selectedRegion) ?? []);
    if (
      data.timezone &&
      data.timezone !== "UTC" &&
      data.timezone !== localTimezone &&
      !base.includes(data.timezone)
    ) {
      return [data.timezone, ...base];
    }
    return base;
  }, [selectedRegion, zonesByRegion, localTimezone, data.timezone]);
  const blankEndTimeNote =
    currentProvider === CalendarProvider.GOOGLE
      ? "Optional. Leaving end time blank defaults to 1 hour in Google Calendar."
      : "Optional. Leave blank to omit an end time.";

  return (
    <div className={CONTAINER_SPACING_CLASSES}>
      <SelectField
        id="event-provider"
        label="Target Calendar"
        value={currentProvider}
        onChange={(e) => {
          const nextProvider = Object.values(CalendarProvider).find((p) => p === e.target.value);
          if (!nextProvider) return;
          const isSupported =
            nextProvider === CalendarProvider.ICAL || nextProvider === CalendarProvider.GOOGLE;
          onChange({
            provider: nextProvider,
            ...(!isSupported
              ? { recurrenceFreq: undefined, recurrenceCount: undefined }
              : {}),
          });
        }}
        aria-describedby={hintsId("event-provider")}
      >
        <option value={CalendarProvider.ICAL}>iCalendar (.ics)</option>
        <option value={CalendarProvider.GOOGLE}>Google Calendar</option>
        <option value={CalendarProvider.OUTLOOK}>Outlook Web</option>
        <option value={CalendarProvider.OFFICE365}>Office 365</option>
        <option value={CalendarProvider.YAHOO}>Yahoo Calendar</option>
      </SelectField>
      <FieldNotes fieldId="event-provider" notes={webCalendarNotes(data.provider)} />
      <TextField
        id="event-title"
        label="Event Title"
        type="text"
        placeholder="e.g. Birthday Party"
        maxLength={200}
        value={data.title}
        onChange={(e) => onChange({ title: e.target.value })}
        showCharCount
      />
      <ToggleSwitch
        id="event-all-day"
        label="All-day event"
        checked={Boolean(data.allDay)}
        onChange={(allDay) => onChange(toggleAllDay(data, allDay))}
      />
      <TextField
        id="event-start-date"
        label={data.allDay ? "Start Date" : "Start Date & Time"}
        type={data.allDay ? "date" : "datetime-local"}
        value={data.startDate}
        onChange={(e) => onChange({ startDate: e.target.value })}
      />
      <TextField
        id="event-end-date"
        label={data.allDay ? "Last Day" : "End Date & Time"}
        type={data.allDay ? "date" : "datetime-local"}
        value={data.endDate}
        onChange={(e) => onChange({ endDate: e.target.value })}
        error={endDateError}
        aria-describedby={!data.allDay && !endDateError ? "event-end-date-hint" : undefined}
      />
      {!data.allDay && !endDateError && (
        <p id="event-end-date-hint" aria-live="polite" className="mt-1 text-xs text-fg-muted">
          {blankEndTimeNote}
        </p>
      )}
      {!data.allDay && (
        <div className={GRID_TWO_COLUMNS_CLASSES}>
          <SelectField
            id="event-timezone-region"
            label="Timezone Region"
            value={selectedRegion}
            onChange={(e) => setSelectedRegion(e.target.value)}
          >
            <option value={COMMON_TIMEZONE_REGION}>Common</option>
            {availableRegions.map((region) => (
              <option key={region} value={region}>
                {region}
              </option>
            ))}
          </SelectField>
          <SelectField
            id="event-timezone"
            label="Timezone"
            value={data.timezone || ""}
            onChange={(e) => onChange({ timezone: e.target.value })}
          >
            <option value="">Floating / Local Time</option>
            {localTimezone && localTimezone !== "UTC" && (
              <option value={localTimezone}>Local ({localTimezone})</option>
            )}
            <option value="UTC">{localTimezone === "UTC" ? "Local (UTC)" : "UTC"}</option>
            {visibleTimezones.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      {supportsRecurrence && (
        <>
          <SelectField
            id="event-recurrence-freq"
            label="Repeat"
            value={data.recurrenceFreq || "NONE"}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "DAILY" || val === "WEEKLY" || val === "MONTHLY" || val === "YEARLY") {
                onChange({ recurrenceFreq: val });
              } else if (val === "NONE") {
                onChange({ recurrenceFreq: "NONE", recurrenceCount: undefined });
              }
            }}
          >
            <option value="NONE">Does not repeat</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
            <option value="YEARLY">Yearly</option>
          </SelectField>
          {data.recurrenceFreq && data.recurrenceFreq !== "NONE" && (
            <TextField
              id="event-recurrence-count"
              label="Occurrence Count"
              type="number"
              min={1}
              max={999}
              placeholder="e.g. 5 (leave blank for indefinite)"
              value={data.recurrenceCount ?? ""}
              onChange={(e) => {
                const count = parseInt(e.target.value, 10);
                if (!e.target.value || isNaN(count) || count <= 0) {
                  onChange({ recurrenceCount: undefined });
                } else {
                  onChange({ recurrenceCount: Math.min(999, count) });
                }
              }}
            />
          )}
        </>
      )}
      <TextField
        id="event-location"
        label="Location"
        type="text"
        placeholder="e.g. 123 Main St, City"
        maxLength={300}
        value={data.location}
        onChange={(e) => onChange({ location: e.target.value })}
        aria-describedby={hintsId("event-location")}
        showCharCount
      />
      <LinkHints fieldId="event-location" address={firstWebAddress(data.location)} />
      <TextAreaField
        id="event-description"
        label="Description"
        rows={3}
        placeholder="Event details…"
        maxLength={2000}
        value={data.description}
        onChange={(e) => onChange({ description: e.target.value })}
        aria-describedby={hintsId("event-description")}
        showCharCount
      />
      <LinkHints fieldId="event-description" address={firstWebAddress(data.description)} />
    </div>
  );
};
