import { AsyncLocalStorage } from "node:async_hooks";
import i18n from "i18n";

export const supportedLocales = ["en", "pl", "fr", "it", "de", "es", "sq", "ka", "ro", "pt"];
const locales = new AsyncLocalStorage();

export function supportedLocale(language, fallback = "en") {
    const code = typeof language === "string" ? language.toLowerCase().split("-")[0] : "";
    return supportedLocales.includes(code) ? code : fallback;
}

export function requestLocale(req, res, next) {
    locales.run(supportedLocale(req.query.locale, supportedLocale(req.language)), next);
}

export function currentLocale() {
    return locales.getStore() ?? "en";
}

export function translate(phrase, ...values) {
    return i18n.__({ phrase, locale: currentLocale() }, ...values);
}
