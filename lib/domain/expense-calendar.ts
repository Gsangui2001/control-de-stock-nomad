const panamaDate = new Intl.DateTimeFormat("en-CA", {timeZone: "America/Panama", year: "numeric", month: "2-digit", day: "2-digit"});

export function expenseDay(now = new Date()): string {
  return panamaDate.format(now);
}

export function expenseMonth(now = new Date()) {
  const day = expenseDay(now);
  const year = Number(day.slice(0, 4)), month = Number(day.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {from: day.slice(0, 7) + "-01", to: day.slice(0, 7) + "-" + lastDay};
}
