/** The company works on India time. For a phone or computer set to another zone, the same moment there. */
const INDIA = '+05:30';
const INDIA_MIN = -330;
const at = (day: string, time: string) => new Date(`${day}T${time}:00${INDIA}`);

/** Is this device on another clock on that day? */
export const elsewhere = (day: string) => at(day, '12:00').getTimezoneOffset() !== INDIA_MIN;
/** "9:30 am" on this device's clock. */
export const hereTime = (day: string, time: string) => at(day, time).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
/** Said with an event: "Fri 9:30 pm where you are". '' on India time. */
export const hereText = (day: string, time: string | null) => (time && elsewhere(day) ? `${at(day, time).toLocaleDateString('en-IN', { weekday: 'short' })} ${hereTime(day, time)} where you are` : '');
