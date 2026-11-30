/** "Good evening" in Sri Lanka time (rendered on the server). */
export function greeting(date = new Date()) {
  const h = Number(date.toLocaleString("en-GB", { timeZone: "Asia/Colombo", hour: "2-digit", hour12: false }));
  return h < 5 ? "Late night in the studio" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : h < 21 ? "Good evening" : "Tonight's broadcast";
}
