import { translate } from "../requestLocalization.js";

const requests = new Map();
const windowMs = 15 * 60_000;
const maxClients = 4096;
const listId = "901223633717";

function allowSubmission(ip, now = Date.now()) {
    const current = requests.get(ip);
    if (current && current.expiresAt > now) {
        if (current.count >= 5) return false;
        current.count++;
        return true;
    }
    if (requests.size >= maxClients) {
        for (const [client, entry] of requests) {
            if (entry.expiresAt <= now) requests.delete(client);
        }
        if (requests.size >= maxClients) return false;
    }
    requests.set(ip, { count: 1, expiresAt: now + windowMs });
    return true;
}

function readText(value, limit) {
    if (typeof value !== "string" || value.length > limit) return "";
    return value.trim();
}

function taskFor(kind, body) {
    const name = readText(body.name, 120);
    const email = readText(body.contactEmail, 254);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
    const metadata = [`Zgłaszający: ${name}`, `E-mail kontaktowy: ${email}`];
    const version = readText(body.version, 40);
    if (version) metadata.push(`Wersja aplikacji: ${version}`);
    if (["ios", "android", "web", "other"].includes(body.platform)) {
        metadata.push(`Platforma: ${body.platform}`);
    }
    if (kind === "translation") {
        const primary = readText(body.primaryLanguage, 80);
        const target = readText(body.toLanguage, 120);
        if (!primary || !target) return;
        return {
            name: `[Tłumaczenie] ${target}`,
            description: [`Język podstawowy: ${primary}\nJęzyk tłumaczenia: ${target}`, metadata.join("\n")].join("\n\n"),
        };
    }
    const title = readText(body.shortDescription, 120);
    const description = readText(body.detailedDescription, 3000);
    if (!title || !description) return;
    return {
        name: `[${kind === "issue" ? "Błąd" : "Sugestia"}] ${title}`,
        description: [description, metadata.join("\n")].join("\n\n"),
    };
}

function submitContribution(kind) {
    return async (req, res) => {
        const task = taskFor(kind, req.body ?? {});
        if (!task) return res.status(400).json({ message: translate("invalidContribution") });

        const token = process.env.CLICKUP_API_TOKEN?.trim();
        if (!token) return res.status(503).json({ message: translate("contributionUnavailable") });
        if (!allowSubmission(req.ip)) {
            return res.status(429).json({ message: translate("contributionRateLimited") });
        }

        try {
            const response = await fetch(`https://api.clickup.com/api/v2/list/${listId}/task`, {
                method: "POST",
                headers: { Authorization: token, "Content-Type": "application/json" },
                body: JSON.stringify(task),
                signal: AbortSignal.timeout(8000),
                redirect: "error",
            });
            if (response.ok) return res.status(201).json({ ok: true });
        } catch {
            // Keep credentials and submissions out of API error responses and logs.
        }
        return res.status(502).json({ message: translate("contributionFailed") });
    };
}

export const shareIdea = submitContribution("suggestion");
export const raiseIssue = submitContribution("issue");
export const helpInTranslation = submitContribution("translation");
