/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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


import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { EventInput, detectLocalTimezone, getAvailableTimezones, toggleAllDay, webCalendarNotes } from './EventInput';
import { CalendarProvider, type EventData } from '@/packages/qr-payload/core';

const event: EventData = {
  title: 'Launch',
  startDate: '2025-12-24T18:00',
  endDate: '2025-12-26T12:00',
  location: '',
  description: '',
};

describe('EventInput', () => {
  it('switches to all-day and back, keeping the days', () => {
    const allDay = toggleAllDay(event, true);
    expect(allDay).toEqual({ allDay: true, startDate: '2025-12-24', endDate: '2025-12-26' });
    expect(toggleAllDay({ ...event, ...allDay }, false)).toEqual({
      allDay: false,
      startDate: '2025-12-24T09:00',
      endDate: '2025-12-26T10:00',
    });
  });

  it('shows date fields and hides the time zone for an all-day event', () => {
    render(<EventInput data={{ ...event, allDay: true, startDate: '2025-12-24', endDate: '2025-12-26' }} onChange={vi.fn()} />);
    expect(screen.getByLabelText('Start Date')).toHaveAttribute('type', 'date');
    expect(screen.getByLabelText('Last Day')).toHaveAttribute('type', 'date');
    expect(screen.queryByLabelText('Timezone')).not.toBeInTheDocument();
  });

  it('sends the all-day change from the switch', () => {
    const onChange = vi.fn();
    render(<EventInput data={event} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'All-day event' }));
    expect(onChange).toHaveBeenCalledWith({ allDay: true, startDate: '2025-12-24', endDate: '2025-12-26' });
  });

  it('says a web calendar receives the details (#1364)', () => {
    expect(webCalendarNotes(CalendarProvider.ICAL)).toEqual([]);
    expect(webCalendarNotes(undefined)).toEqual([]);
    render(<EventInput data={{ ...event, provider: CalendarProvider.GOOGLE }} onChange={vi.fn()} />);
    expect(screen.getByText(/sends the event's title, times, location and description to Google/)).toBeInTheDocument();
    expect(screen.getByLabelText('Target Calendar')).toHaveAttribute('aria-describedby', expect.stringContaining('event-provider-hints'));
  });

  it('renders recurrence frequency and conditional occurrence count controls', () => {
    const onChange = vi.fn();
    const { rerender } = render(<EventInput data={event} onChange={onChange} />);

    // Frequency field should exist and default to "Does not repeat" (NONE)
    const repeatSelect = screen.getByLabelText('Repeat');
    expect(repeatSelect).toHaveValue('NONE');
    expect(screen.queryByLabelText('Occurrence Count')).not.toBeInTheDocument();

    // Select WEEKLY frequency
    fireEvent.change(repeatSelect, { target: { value: 'WEEKLY' } });
    expect(onChange).toHaveBeenCalledWith({ recurrenceFreq: 'WEEKLY' });

    // Rerender with recurrenceFreq = WEEKLY
    rerender(<EventInput data={{ ...event, recurrenceFreq: 'WEEKLY' }} onChange={onChange} />);

    // Conditional occurrence count field should now appear
    const countInput = screen.getByLabelText('Occurrence Count');
    expect(countInput).toBeInTheDocument();

    // Type occurrence count
    fireEvent.change(countInput, { target: { value: '5' } });
    expect(onChange).toHaveBeenCalledWith({ recurrenceCount: 5 });

    // Switch frequency back to NONE -> clears count
    fireEvent.change(repeatSelect, { target: { value: 'NONE' } });
    expect(onChange).toHaveBeenCalledWith({ recurrenceFreq: 'NONE', recurrenceCount: undefined });
  });

  it('shows recurrence controls for ICAL and GOOGLE, but hides them for OUTLOOK, OFFICE365, YAHOO', () => {
    const onChange = vi.fn();
    const { rerender } = render(<EventInput data={{ ...event, provider: CalendarProvider.ICAL }} onChange={onChange} />);
    expect(screen.getByLabelText('Repeat')).toBeInTheDocument();

    rerender(<EventInput data={{ ...event, provider: CalendarProvider.GOOGLE }} onChange={onChange} />);
    expect(screen.getByLabelText('Repeat')).toBeInTheDocument();

    rerender(<EventInput data={{ ...event, provider: CalendarProvider.OUTLOOK }} onChange={onChange} />);
    expect(screen.queryByLabelText('Repeat')).not.toBeInTheDocument();

    rerender(<EventInput data={{ ...event, provider: CalendarProvider.OFFICE365 }} onChange={onChange} />);
    expect(screen.queryByLabelText('Repeat')).not.toBeInTheDocument();

    rerender(<EventInput data={{ ...event, provider: CalendarProvider.YAHOO }} onChange={onChange} />);
    expect(screen.queryByLabelText('Repeat')).not.toBeInTheDocument();
  });

  it('caps occurrence count input at 999', () => {
    const onChange = vi.fn();
    render(<EventInput data={{ ...event, recurrenceFreq: 'DAILY' }} onChange={onChange} />);

    const countInput = screen.getByLabelText('Occurrence Count');
    fireEvent.change(countInput, { target: { value: '1500' } });
    expect(onChange).toHaveBeenCalledWith({ recurrenceCount: 999 });
  });

  it('ignores invalid frequency values when selected', () => {
    const onChange = vi.fn();
    render(<EventInput data={{ ...event, recurrenceFreq: 'DAILY', recurrenceCount: 5 }} onChange={onChange} />);

    const repeatSelect = screen.getByLabelText('Repeat');
    fireEvent.change(repeatSelect, { target: { value: 'HOURLY' } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders inline error on end date when end time precedes start time in timed events', () => {
    render(
      <EventInput
        data={{
          ...event,
          startDate: '2025-12-24T18:00',
          endDate: '2025-12-24T12:00',
        }}
        onChange={vi.fn()}
      />
    );

    const endDateInput = screen.getByLabelText('End Date & Time');
    expect(endDateInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Event end date/time cannot be before start date/time.'
    );
  });

  it('renders inline error on last day when end date precedes start date in all-day events', () => {
    render(
      <EventInput
        data={{
          ...event,
          allDay: true,
          startDate: '2025-12-26',
          endDate: '2025-12-24',
        }}
        onChange={vi.fn()}
      />
    );

    const lastDayInput = screen.getByLabelText('Last Day');
    expect(lastDayInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Event end date/time cannot be before start date/time.'
    );
  });

  it('does not render error for valid chronology or equal start and end times', () => {
    const { rerender } = render(
      <EventInput
        data={{
          ...event,
          startDate: '2025-12-24T12:00',
          endDate: '2025-12-24T18:00',
        }}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('End Date & Time')).toHaveAttribute('aria-invalid', 'false');

    rerender(
      <EventInput
        data={{
          ...event,
          startDate: '2025-12-24T12:00',
          endDate: '2025-12-24T12:00',
        }}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not render error while typing when only one date field is set', () => {
    const { rerender } = render(
      <EventInput
        data={{
          ...event,
          startDate: '2025-12-24T12:00',
          endDate: '',
        }}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(
      <EventInput
        data={{
          ...event,
          startDate: '',
          endDate: '2025-12-24T12:00',
        }}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers Floating / Local Time, detected local timezone, UTC, and region-filtered full IANA timezones', () => {
    const localZone = detectLocalTimezone();
    const zones = getAvailableTimezones('Pacific/Auckland', 'America/Sao_Paulo');
    expect(zones[0]).toBe('UTC');
    expect(zones).toContain('Pacific/Auckland');
    expect(zones).toContain('America/Sao_Paulo');

    // Fallback mode (without Intl.supportedValuesOf) still includes UTC, local zone, and current zone
    const fallbackZones = getAvailableTimezones('Pacific/Chatham', 'Africa/Nairobi', false);
    expect(fallbackZones[0]).toBe('UTC');
    expect(fallbackZones).toContain('Pacific/Chatham');
    expect(fallbackZones).toContain('Africa/Nairobi');

    const onChange = vi.fn();
    render(<EventInput data={{ ...event, timezone: 'Pacific/Auckland' }} onChange={onChange} />);
    const regionSelect = screen.getByLabelText('Timezone Region');
    const tzSelect = screen.getByLabelText('Timezone');
    expect(regionSelect).toHaveValue('Pacific');
    expect(tzSelect).toHaveValue('Pacific/Auckland');
    expect(screen.getByRole('option', { name: 'Floating / Local Time' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Pacific/Auckland' })).toBeInTheDocument();
    if (localZone) {
      expect(screen.getByRole('option', { name: `Local (${localZone})` })).toBeInTheDocument();
    }

    // Switching region exposes that region's full IANA zones while keeping the current value selectable
    fireEvent.change(regionSelect, { target: { value: 'Africa' } });
    expect(screen.getByRole('option', { name: 'Africa/Nairobi' })).toBeInTheDocument();
    fireEvent.change(tzSelect, { target: { value: 'Africa/Nairobi' } });
    expect(onChange).toHaveBeenCalledWith({ timezone: 'Africa/Nairobi' });
  });

  it('explains blank end-time behavior inline for timed events across providers', () => {
    const { rerender } = render(
      <EventInput data={{ ...event, provider: CalendarProvider.ICAL, endDate: '' }} onChange={vi.fn()} />
    );
    const hint = screen.getByText(/Leave blank to omit an end time/i);
    expect(hint).toBeInTheDocument();
    expect(hint).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByLabelText('End Date & Time')).toHaveAttribute('aria-describedby', 'event-end-date-hint');

    rerender(
      <EventInput data={{ ...event, provider: CalendarProvider.GOOGLE, endDate: '' }} onChange={vi.fn()} />
    );
    expect(screen.getByText(/defaults to 1 hour in Google Calendar/i)).toBeInTheDocument();

    rerender(
      <EventInput
        data={{ ...event, allDay: true, startDate: '2025-12-24', endDate: '' }}
        onChange={vi.fn()}
      />
    );
    expect(screen.queryByText(/Leave blank to omit an end time/i)).not.toBeInTheDocument();
  });
});
