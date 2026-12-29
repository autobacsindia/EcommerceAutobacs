/** Does the text hold what looks like a full card number (12 to 19 digits that pass the card check)? The server's own rule (utils/cardNumber.js); it decides. */
export function looksLikeCardNumber(text: string): boolean {
  return (String(text || '').match(/\d(?:[ -]?\d)+/g) || []).some((run) => {
    const digits = run.replace(/[ -]/g, '');
    if (digits.length < 12 || digits.length > 19) return false;
    const sum = [...digits].reverse().reduce((n, c, i) => {
      const x = Number(c) * (i % 2 ? 2 : 1);
      return n + (x > 9 ? x - 9 : x);
    }, 0);
    return sum % 10 === 0;
  });
}
