import test from 'node:test';
import assert from 'node:assert/strict';
import { utcStamp, googleCalendarUrl, icsText } from '../web/calendar.js';

const ev = { id: 'abc123', title: 'Christmas Ships: Willamette Fleet, Riverplace Marina to Milwaukie', date: '2026-12-08', start: '2026-12-08T19:00:00-08:00', end: '2026-12-08T21:00:00-08:00', venue_name: 'Riverplace Marina', address: '0315 SW Montgomery St, Portland, OR', url: 'https://www.christmasships.org/parade-schedule/a', description: 'Fleet assembles; watch from Milwaukie Bay Park, Tom McCall; bring a blanket.' };

test('calendar: UTC stamps from Portland times', () => {
  assert.equal(utcStamp('2026-12-08T19:00:00-08:00'), '20261209T030000Z');
  assert.equal(utcStamp('2026-07-04T10:30:00-07:00'), '20260704T173000Z');
});

test('calendar: Google Calendar link carries title, times, place and details', () => {
  const u = new URL(googleCalendarUrl(ev));
  assert.equal(u.hostname, 'calendar.google.com');
  assert.equal(u.searchParams.get('action'), 'TEMPLATE');
  assert.equal(u.searchParams.get('dates'), '20261209T030000Z/20261209T050000Z');
  assert.equal(u.searchParams.get('location'), 'Riverplace Marina, 0315 SW Montgomery St, Portland, OR');
  assert.match(u.searchParams.get('details'), /Details: https:\/\/www\.christmasships\.org/);
  const allDay = new URL(googleCalendarUrl({ title: 'ZooLights', date: '2026-12-01', start: '2026-12-01', all_day: true }));
  assert.equal(allDay.searchParams.get('dates'), '20261201/20261202', 'all day = that date to the next');
  const noEnd = new URL(googleCalendarUrl({ title: 'Storytime', start: '2026-12-01T10:30:00-08:00' }));
  assert.equal(noEnd.searchParams.get('dates'), '20261201T183000Z/20261201T193000Z', 'no end time: an hour');
});

test('calendar: .ics file is valid iCalendar with escaped text and folded lines', () => {
  const ics = icsText(ev, new Date('2026-11-29T12:00:00Z'));
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(ics, /\r\nUID:abc123@liloutings\.com\r\n/);
  assert.match(ics, /\r\nDTSTART:20261209T030000Z\r\nDTEND:20261209T050000Z\r\n/);
  assert.match(ics, /DESCRIPTION:Fleet assembles\\; watch from Milwaukie Bay Park\\, Tom McCall/);
  assert.ok(ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `line too long: ${line}`);
  const allDay = icsText({ id: 'z', title: 'ZooLights', date: '2026-12-01', all_day: true });
  assert.match(allDay, /DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261202/);
});
