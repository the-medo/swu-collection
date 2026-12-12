import { addDays, format, isSaturday, isValid, parseISO, startOfWeek } from 'date-fns';

export function weekendName(date?: string) {
  if (!date) return '';
  const saturday = parseISO(date);
  if (!isValid(saturday) || !isSaturday(saturday)) return '';
  const sunday = addDays(saturday, 1);
  const sameMonth = saturday.getMonth() === sunday.getMonth();
  return `Weekend ${format(saturday, sameMonth ? 'do' : 'do MMMM')}-${format(sunday, 'do MMMM')}`;
}

export function weekendSaturday(today = new Date()) {
  return format(addDays(startOfWeek(today, { weekStartsOn: 1 }), 5), 'yyyy-MM-dd');
}
