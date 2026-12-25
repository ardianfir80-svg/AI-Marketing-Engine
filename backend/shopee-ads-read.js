const parseDate = (value, field) => {
  if (typeof value !== "string" || !/^\d{2}-\d{2}-\d{4}$/.test(value)) {
    throw new TypeError(`${field} must use DD-MM-YYYY format`);
  }
  const [day, month, year] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new TypeError(`${field} is not a valid calendar date`);
  }
  return date;
};

export function validateAdsDateRange(startDate, endDate) {
  const start = parseDate(startDate, "start_date");
  const end = parseDate(endDate, "end_date");
  if (end < start) throw new RangeError("end_date must be on or after start_date");
  const days = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  if (days > 31) throw new RangeError("date range must not exceed 31 days");
  return { start_date: startDate, end_date: endDate };
}
