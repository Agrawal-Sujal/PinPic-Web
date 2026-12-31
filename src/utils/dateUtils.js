import { format } from 'date-fns';

/**
 * Parses a Date / ISO string / timestamp and returns a valid Date, or null if invalid.
 */
export const parseValidDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Formats a date value safely with date-fns without throwing RangeError on malformed values.
 */
export const safeFormatDate = (value, fmt, fallback = '') => {
  const date = parseValidDate(value);
  if (!date) return fallback;
  try {
    return format(date, fmt);
  } catch {
    return fallback;
  }
};

/**
 * Constructs a Date and verifies no calendar rollover occurred (e.g. rejects 32/02/2026).
 * @param {number} year - Full 4-digit year
 * @param {number} monthIndex - 0-based month (0 = Jan, 11 = Dec)
 * @param {number} day - 1-based day of month
 */
export const buildValidatedDate = (year, monthIndex, day, hours = 0, minutes = 0, seconds = 0) => {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthIndex) ||
    !Number.isInteger(day) ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31 ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return null;
  }

  const d = new Date(year, monthIndex, day, hours, minutes, seconds, 0);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== year || d.getMonth() !== monthIndex || d.getDate() !== day) {
    return null;
  }
  return d;
};
