import i18n from "i18n";
import { supportedLocale, translate } from "./requestLocalization.js";
import axios from 'axios';
import { loadPub } from 'meeting-schedules-parser/dist/node/index.cjs';

const monthsBG = {
    'януари': 1,
    'февруари': 2,
    'март': 3,
    'април': 4,
    'май': 5,
    'юни': 6,
    'юли': 7,
    'август': 8,
    'септември': 9,
    'октомври': 10,
    'ноември': 11,
    'декември': 12
};

function getJWLanguageCode(languageQuery) {
    const languageMap = {
        'pl': 'P',
        'en': 'E',
        'fr': 'F',
        'de': 'X',
        'es': 'S',
        'it': 'I',
        'ru': 'R',
        'uk': 'U',
        'pt': 'T',
        'bg': 'BL',
        'sq': 'AL',
        'ka': 'GE',
        'ro': 'M'
    };
    const locale = languageQuery.split('-')[0];
    return languageMap[locale] || 'E';
}

function getCorrectIssueMonth(dateString, meetingKind) {
    const [day, month, year] = dateString.split('.').map(Number);
    const date = new Date(year, month - 1, day);

    if (meetingKind === "weekend") {
        const monday = new Date(date);
        const dayOfWeek = monday.getDay() || 7;
        monday.setDate(monday.getDate() - (dayOfWeek - 1));

        let issueMonth = monday.getMonth() + 1;
        let issueYear = monday.getFullYear();

        if (issueMonth === 12 && monday.getDate() <= 7) {
            // pierwsze dni grudnia — cofamy o 3 miesiące
            issueMonth -= 3;
            if (issueMonth <= 0) {
                issueMonth += 12;
                issueYear -= 1;
            }
        } else {
            // normalnie cofamy o 2 miesiące
            issueMonth -= 2;
            if (issueMonth <= 0) {
                issueMonth += 12;
                issueYear -= 1;
            }
        }

        return `${issueYear}${String(issueMonth).padStart(2, '0')}`;
    }

    const issueMonth = month % 2 === 0 ? month - 1 : month;
    return `${year}${String(issueMonth).padStart(2, '0')}`;
}

async function getJWPubUrl(issueMonth, language, meetingKind) {
    const symbol = meetingKind === "weekend" ? "w" : "mwb";
    const apiUrl = `https://b.jw-cdn.org/apis/pub-media/GETPUBMEDIALINKS?pub=${symbol}&issue=${issueMonth}&output=json&langwritten=${language}`;

    const response = await axios.get(apiUrl, {
        timeout: 10000,
        validateStatus: status => (status >= 200 && status < 300) || status === 404,
    });
    // The publication catalogue returns 404 for issues that have not been released.
    if (response.status === 404) return null;
    return response.data.files?.[language]?.JWPUB?.[0]?.file?.url ?? null;
}

function parseWeekDate(text, year) {
  text = text.toLowerCase();

  // Format: 28 юли — 3 август
  let match = text.match(/(\d{1,2})\s+([а-я]+)\s+[—–-]\s+(\d{1,2})\s+([а-я]+)/);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = monthsBG[match[2]];
    if (!month) return null;
    return new Date(year, month - 1, day).toISOString().split('T')[0];
  }

  // Format: 11–17 август
  match = text.match(/(\d{1,2})[—–-](\d{1,2})\s+([а-я]+)/);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = monthsBG[match[3]];
    if (!month) return null;
    return new Date(year, month - 1, day).toISOString().split('T')[0];
  }

  return null;
}


function parseStudyDate(studyString) {
  let text = studyString.toLowerCase();

  // Case 1: date range like "28 юли 2025 — 3 август 2025"
  let match = text.match(/(\d{1,2})\s+([а-я]+)\s+(\d{4})\s+[—-]\s+(\d{1,2})\s+([а-я]+)\s+(\d{4})/i);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = monthsBG[match[2]];
    const year = parseInt(match[3], 10);
    if (month) return new Date(year, month - 1, day + 1).toISOString().split('T')[0];
  }

  // Case 2: week range like "11-17 август 2025"
  match = text.match(/(\d{1,2})-(\d{1,2})\s+([а-я]+)\s+(\d{4})/i);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = monthsBG[match[3]];
    const year = parseInt(match[4], 10);
    if (month) return new Date(year, month - 1, day + 1).toISOString().split('T')[0];
  }

  return null;

}

function addMonthsToIssue(issue, delta) {
    const year = parseInt(issue.substring(0, 4), 10);
    const month = parseInt(issue.substring(4, 6), 10);

    let newMonth = month + delta;
    let newYear = year;

    while (newMonth > 12) {
        newMonth -= 12;
        newYear += 1;
    }

    while (newMonth < 1) {
        newMonth += 12;
        newYear -= 1;
    }

    return `${newYear}${String(newMonth).padStart(2, '0')}`;
}

const rawDateLocales = { AL: "sq", GE: "ka" };
const rawDateMonths = Object.fromEntries(Object.values(rawDateLocales).map(locale => [
    locale,
    Array.from({ length: 12 }, (_, index) => {
        const date = new Date(Date.UTC(2026, index, 1));
        return [false, true].map(withDay => new Intl.DateTimeFormat(locale, {
            month: "long", timeZone: "UTC", ...(withDay && { day: "numeric" }),
        }).formatToParts(date).find(part => part.type === "month").value.toLocaleLowerCase(locale));
    }),
]));

function parseRawWeekStart(label, language, issue) {
    const locale = rawDateLocales[language];
    const text = label.toLocaleLowerCase(locale).normalize("NFC");
    const day = Number(text.match(/\d{1,2}(?=\s*[-–—]|\s+\p{L})/u)?.[0]);
    const firstMonth = rawDateMonths[locale].flatMap((names, month) => names.map(name => ({
        month, position: text.indexOf(name),
    }))).filter(({ position }) => position >= 0)
        .sort((a, b) => a.position - b.position)[0];
    const month = firstMonth?.month ?? -1;
    if (!day || month < 0) return NaN;

    const issueYear = Number(issue.slice(0, 4));
    const issueMonth = Number(issue.slice(4, 6)) - 1;
    const explicitYear = Number(text.match(/\b20\d{2}\b/)?.[0]);
    const year = explicitYear || issueYear + (issueMonth === 11 && month === 0 ? 1 : issueMonth === 0 && month === 11 ? -1 : 0);
    const date = new Date(Date.UTC(year, month, day));
    return date.getUTCMonth() === month ? date.getTime() : NaN;
}

const publicationCache = new Map();
const publishedLifetime = 30 * 60_000;
const missingLifetime = 90_000;
const publicationCacheLimit = 128;

function loadPublication(issue, language, kind, requestCache) {
    const key = `${kind}:${language}:${issue}`;
    if (requestCache.has(key)) return requestCache.get(key);

    const cached = publicationCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
        requestCache.set(key, cached.promise);
        return cached.promise;
    }
    const entry = { expiresAt: Infinity };
    entry.promise = getJWPubUrl(issue, language, kind)
        .then(url => url ? loadPub({ url }) : [])
        .then(programs => {
            entry.expiresAt = Date.now() + (programs.length ? publishedLifetime : missingLifetime);
            return programs;
        }, error => {
            if (publicationCache.get(key) === entry) publicationCache.delete(key);
            throw error;
        });
    publicationCache.delete(key);
    if (publicationCache.size >= publicationCacheLimit) {
        const oldestComplete = [...publicationCache].find(([, item]) => item.expiresAt !== Infinity);
        if (oldestComplete) publicationCache.delete(oldestComplete[0]);
    }
    if (publicationCache.size < publicationCacheLimit) publicationCache.set(key, entry);
    requestCache.set(key, entry.promise);
    return entry.promise;
}

export async function getWeekProgram(dateString, languageQuery, meetingKind, cache = new Map()) {
    const language = getJWLanguageCode(languageQuery);
    const issueMonth = getCorrectIssueMonth(dateString, meetingKind);
    const step = meetingKind === "weekend" ? 1 : 2;
    const [d, m, y] = dateString.split('.').map(Number);
    const targetDate = new Date(Date.UTC(y, m - 1, d));

    const findWeek = (programs, issue) => programs.find(weekInside => {
        const label = meetingKind === "weekend" ? weekInside.w_study_date : weekInside.mwb_week_date;
        if (typeof label !== "string") return false;

        const numeric = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(label.trim());
        let start;
        if (numeric) {
            start = Date.UTC(Number(numeric[1]), Number(numeric[2]) - 1, Number(numeric[3]));
        } else if (language === "BL") {
            const parsed = meetingKind === "weekend" ? parseStudyDate(label) : parseWeekDate(label, Number(issue.slice(0, 4)));
            if (!parsed) return false;
            start = Date.parse(parsed);
        } else if (rawDateLocales[language]) {
            start = parseRawWeekStart(label, language, issue);
        } else {
            return false;
        }
        return targetDate.getTime() >= start && targetDate.getTime() < start + 7 * 86400000;
    });

    const inspect = issue => loadPublication(issue, language, meetingKind, cache)
        .then(programs => findWeek(programs, issue));
    const [primary] = await Promise.allSettled([inspect(issueMonth)]);
    if (primary.status === "fulfilled" && primary.value) return primary.value;

    const neighbors = await Promise.allSettled([
        inspect(addMonthsToIssue(issueMonth, -step)),
        inspect(addMonthsToIssue(issueMonth, step)),
    ]);
    for (const result of neighbors) {
        if (result.status === "fulfilled" && result.value) return result.value;
    }

    const publicationKey = meetingKind === "weekend" ? "watchtowerPublication" : "workbookPublication";
    const publication = i18n.__({ phrase: publicationKey, locale: supportedLocale(languageQuery) });
    const failed = [primary, ...neighbors].some(result => result.status === "rejected");
    const message = translate(failed ? "publicationCheckFailed" : "publicationUnavailable", publication, dateString);
    throw Object.assign(new Error(message), { status: failed ? 502 : 422 });
}
