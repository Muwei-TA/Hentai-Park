export function clock(seconds: number) {
  const total = Math.floor(Math.max(0, seconds));
  const digits = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.floor(total / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + digits(minutes % 60) : minutes) + ':' + digits(total % 60);
}
