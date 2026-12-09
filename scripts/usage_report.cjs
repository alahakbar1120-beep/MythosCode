const fs = require('fs');
const path = require('path');

const LOCAL_STORAGE_PATH = path.join(__dirname, '..', 'node_modules', '.cache', 'local-storage.json');

function parseStorage() {
  try {
    const raw = fs.readFileSync(LOCAL_STORAGE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function groupByKey(store) {
  const out = {};
  for (const key of Object.keys(store)) {
    if (!key.startsWith('mythos.gemini.usage')) continue;
    try {
      out[key] = JSON.parse(store[key]);
    } catch {
      continue;
    }
  }
  return out;
}

function kyivDay(utcMs) {
  const date = new Date(utcMs);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '00';
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  const minutesSinceMidnight = hour * 60 + minute;
  const resetMinutes = 10 * 60;
  if (minutesSinceMidnight < resetMinutes) {
    const previous = new Date(date.getTime() - 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Kyiv',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(previous);
  }
  return day;
}

function dayStartUtc(day) {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function main() {
  const store = parseStorage();
  const records = groupByKey(store);

  const nowUtc = Date.now();
  const todayDay = kyivDay(nowUtc);
  const todayStart = dayStartUtc(todayDay);

  let todayTokens = 0;
  let todayRequests = 0;
  let yesterdayTokens = 0;
  let yesterdayRequests = 0;
  let weekTokens = 0;
  let weekRequests = 0;
  let monthTokens = 0;
  let monthRequests = 0;
  let allTokens = 0;
  let allRequests = 0;
  const byDay = {};

  for (const record of Object.values(records)) {
    if (!record || typeof record.tokens !== 'number') continue;
    const tokens = record.tokens || 0;
    const count = record.count || 0;

    allTokens += tokens;
    allRequests += count;

    if (record.day === todayDay) {
      todayTokens += tokens;
      todayRequests += count;
    } else if (record.day === kyivDay(todayStart - 24 * 60 * 60 * 1000)) {
      yesterdayTokens += tokens;
      yesterdayRequests += count;
    }

    const recordStart = dayStartUtc(record.day);
    if (recordStart >= todayStart - 7 * 24 * 60 * 60 * 1000) {
      weekTokens += tokens;
      weekRequests += count;
    }
    if (recordStart >= todayStart - 30 * 24 * 60 * 60 * 1000) {
      monthTokens += tokens;
      monthRequests += count;
    }

    if (!byDay[record.day]) byDay[record.day] = { tokens: 0, requests: 0 };
    byDay[record.day].tokens += tokens;
    byDay[record.day].requests += count;
  }

  function fmt(value) {
    if (value >= 1000000) return (value / 1000000).toFixed(2) + 'M';
    if (value >= 1000) return (value / 1000).toFixed(1) + 'K';
    return String(value);
  }

  console.log('Mythos Code usage');
  console.log('Today: ' + fmt(todayTokens) + ' tokens, ' + todayRequests + ' requests');
  console.log('Yesterday: ' + fmt(yesterdayTokens) + ' tokens, ' + yesterdayRequests + ' requests');
  console.log('Last week: ' + fmt(weekTokens) + ' tokens, ' + weekRequests + ' requests');
  console.log('Last month: ' + fmt(monthTokens) + ' tokens, ' + monthRequests + ' requests');
  console.log('All time: ' + fmt(allTokens) + ' tokens, ' + allRequests + ' requests');
  console.log('By day:');
  for (const day of Object.keys(byDay).sort()) {
    console.log('  ' + day + ': ' + fmt(byDay[day].tokens) + ' tokens, ' + byDay[day].requests + ' requests');
  }
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
