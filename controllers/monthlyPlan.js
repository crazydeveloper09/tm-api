import { supportedLocale, supportedLocales, translate } from "../requestLocalization.js";
import i18n from "i18n";
import { months } from "../helpers.js";
import { getWeekProgram } from "../fetchProgram.js";
import { meetingProgramAssignments, meetingProgramFields } from "./meetingProgram.js";
import mongoose from "mongoose";
import Congregation from "../models/congregation.js";
import Meeting from "../models/meeting.js";
import MinistryMeeting from "../models/ministryMeeting.js";
import CartDay from "../models/cartsDay.js";
import CartHour from "../models/cartsHour.js";
import MeetingAssignment from "../models/meetingAssignment.js";
import AudioVideo from "../models/audioVideo.js";
import Ordinal from "../models/ordinal.js";

const timeZone = "Europe/Warsaw";
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const monthPattern = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
const formatDate = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const formatClock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function invalid(message, status = 400) {
    return Object.assign(new Error(message), { status });
}

export function currentPlanMonth(now = new Date()) {
    const parts = Object.fromEntries(formatDate.formatToParts(now).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}`;
}

export function normalizeRules(raw) {
    if (!Array.isArray(raw) || raw.length > 100) throw invalid(translate("invalidWeeklySchedule"));
    const slots = new Set();
    return raw.map(rule => {
        if (!rule || !["meetings", "ministry", "carts"].includes(rule.kind) ||
            !Number.isInteger(rule.weekday) || rule.weekday < 0 || rule.weekday > 6 ||
            typeof rule.start !== "string" || !clock.test(rule.start)) throw invalid(translate("invalidScheduleDate"));
        const { kind, weekday, start, end, meetingType } = rule;
        const place = typeof rule.place === "string" ? rule.place.trim() : "";
        if (kind !== "meetings" && (!place || place.length > 160)) throw invalid(translate("scheduleLocationRequired"));
        if (kind === "meetings" && !["midweek", "weekend"].includes(meetingType)) throw invalid(translate("invalidMeetingType"));
        if (kind === "carts" && (typeof end !== "string" || !clock.test(end) || start >= end)) {
            throw invalid(translate("cartEndAfterStart"));
        }
        const key = JSON.stringify([kind, weekday, kind === "carts" ? place.toLowerCase() : start, kind === "meetings" ? meetingType : place.toLowerCase()]);
        if (slots.has(key)) throw invalid(translate("duplicateScheduleEntry"));
        slots.add(key);
        return { kind, weekday, start, ...(kind === "meetings" ? { meetingType } : { place }), ...(kind === "carts" ? { end } : {}) };
    });
}

const toMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const toClock = value => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;

export function cartHourDescriptions(start, end) {
    const finish = toMinutes(end);
    const hours = [];
    for (let time = toMinutes(start); time < finish; time += 60) {
        hours.push(`${toClock(time)} - ${toClock(Math.min(time + 60, finish))}`);
    }
    return hours;
}

function zonedDate(year, month, day, time = "00:00") {
    const expectedMinutes = toMinutes(time);
    let timestamp = Date.UTC(year, month, day, 0, expectedMinutes);
    for (let attempt = 0; attempt < 2; attempt++) {
        const observed = toMinutes(formatClock.format(new Date(timestamp)));
        const difference = (expectedMinutes - observed + 2160) % 1440 - 720;
        if (difference === 0) break;
        timestamp += difference * 60000;
    }
    return new Date(timestamp);
}

function monthDays(month) {
    if (!monthPattern.test(month)) throw invalid(translate("invalidMonth"));
    const [year, monthNumber] = month.split("-").map(Number);
    const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    return {
        days: Array.from({ length: count }, (_, index) => {
            const day = index + 1;
            return {
                weekday: new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay(),
                cartDate: new Date(Date.UTC(year, monthNumber - 1, day, 12)).toLocaleDateString("pl-PL", { timeZone }),
                legacyCartDate: `${String(day).padStart(2, "0")}.${String(monthNumber).padStart(2, "0")}.${year}`,
                at: time => zonedDate(year, monthNumber - 1, day, time),
            };
        }),
        dateRange: { $gte: zonedDate(year, monthNumber - 1, 1), $lt: zonedDate(year, monthNumber, 1) },
    };
}

function monthLabel(month, locale) {
    const [, number] = month.split("-");
    return `${i18n.__({ phrase: months[Number(number) - 1], locale })} ${month.slice(0, 4)}`;
}

function meetingInfo(congregation, rule, day) {
    const locale = supportedLocale(congregation.scheduleLocale, "pl");
    const kind = rule.meetingType === "weekend" ? "weekend" : "week";
    const type = i18n.__({ phrase: kind === "weekend" ? "weekend" : "midWeek", locale });
    const date = day.at(rule.start);
    return { kind, locale, query: { congregation: congregation._id, date, type } };
}

const meetingTypes = {
    week: ["week", "midweek", "midWeek"],
    weekend: ["weekend"],
};

function meetingTypeLabels(kind) {
    const phrase = kind === "weekend" ? "weekend" : "midWeek";
    return [...new Set([...meetingTypes[kind], ...supportedLocales.map(locale => i18n.__({ phrase, locale }))])];
}

const slotKey = (date, kind) => `${date.toISOString()}:${kind}`;

async function inspectMeetingPrograms(congregation, month, includeExisting = false) {
    const { days, dateRange } = monthDays(month);
    const labels = { week: meetingTypeLabels("week"), weekend: meetingTypeLabels("weekend") };
    const existing = includeExisting ? [] :
        await Meeting.find({ congregation: congregation._id, date: dateRange }).select("date type").lean();
    const recorded = new Set(existing.flatMap(item =>
        Object.keys(labels)
            .filter(kind => labels[kind].includes(item.type))
            .map(kind => slotKey(item.date, kind))
    ));
    const cache = new Map();
    const checks = [];
    const rules = (congregation.scheduleRules || []).filter(rule => rule.kind === "meetings");
    for (const day of days) {
        for (const rule of rules.filter(item => item.weekday === day.weekday)) {
            const { kind, locale, query } = meetingInfo(congregation, rule, day);
            const key = slotKey(query.date, kind);
            if (recorded.has(key)) continue;
            checks.push(getWeekProgram(day.cartDate, locale, kind, cache)
                .then(program => ({ kind, key, program }))
                .catch(error => ({ kind, key, error })));
        }
    }
    return Promise.all(checks);
}

export async function prepareMeetingPrograms(congregation, month, allowMissing = false) {
    const programs = new Map();
    for (const result of await inspectMeetingPrograms(congregation, month)) {
        const { key, program, error } = result;
        if (error && !(allowMissing && error.status === 422)) {
            if (error.status) throw error;
            throw invalid(translate("programImportFailed"), 502);
        }
        programs.set(key, program ?? null);
    }
    return programs;
}

export async function generateMonth(congregation, month, session, programs = new Map(), kind) {
    const { days } = monthDays(month);
    const scope = { congregation: congregation._id };
    const locale = supportedLocale(congregation.scheduleLocale, "pl");
    const monthName = monthLabel(month, locale);

    const rules = congregation.scheduleRules || [];
    for (const day of days) {
        for (const rule of rules.filter(item => item.weekday === day.weekday && (!kind || item.kind === kind))) {
            const date = day.at(rule.start);
            if (rule.kind === "meetings") {
                const { kind, query } = meetingInfo(congregation, rule, day);
                const existing = { ...query, type: { $in: meetingTypeLabels(kind) } };
                if (await Meeting.findOne(existing).select("_id").session(session)) continue;
                const key = slotKey(date, kind);
                if (!programs.has(key)) throw invalid(translate("meetingPlanChanged"), 409);
                const program = programs.get(key);
                const fields = program ? meetingProgramFields(program, kind) : { jwProgramPending: { kind, locale } };
                const [meeting] = await Meeting.create([{ ...query, month: monthName, ...fields }], { session });
                const initialAssignments = meetingProgramAssignments(program, kind, locale, meeting._id);
                if (initialAssignments.length) {
                    const assignments = await MeetingAssignment.insertMany(initialAssignments, { session });
                    meeting.assignments = assignments.map(assignment => assignment._id);
                    await meeting.save({ session });
                }
            } else if (rule.kind === "ministry") {
                const key = { ...scope, date, hour: rule.start, place: rule.place };
                await MinistryMeeting.updateOne(key, { $setOnInsert: { month: monthName } }, { upsert: true, session });
            } else {
                const key = { ...scope, date: day.cartDate, place: rule.place };
                if (await CartDay.findOne({ ...key, date: { $in: [day.cartDate, day.legacyCartDate] } }).select("_id").session(session)) continue;
                const [cart] = await CartDay.create([key], { session });
                const hours = await CartHour.insertMany(cartHourDescriptions(rule.start, rule.end).map(timeDescription => ({
                    ...scope, cartDay: cart._id, timeDescription,
                })), { session });
                cart.hours = hours.map(hour => hour._id);
                await cart.save({ session });
            }
        }
    }
}

const deleteSchedules = {
    async meetings(congregation, month, session) {
        const { dateRange } = monthDays(month);
        const query = { congregation: congregation._id, date: dateRange };
        const meetings = await Meeting.find(query).select("_id").session(session);
        const meeting = { $in: meetings.map(item => item._id) };
        await MeetingAssignment.deleteMany({ meeting }).session(session);
        await AudioVideo.deleteMany({ meeting }).session(session);
        await Ordinal.deleteMany({ meeting }).session(session);
        await Meeting.deleteMany(query).session(session);
    },
    async ministry(congregation, month, session) {
        const { dateRange } = monthDays(month);
        await MinistryMeeting.deleteMany({ congregation: congregation._id, date: dateRange }).session(session);
    },
    async carts(congregation, month, session) {
        const { days } = monthDays(month);
        const query = { congregation: congregation._id, date: { $in: days.flatMap(day => [day.cartDate, day.legacyCartDate]) } };
        const carts = await CartDay.find(query).select("_id").session(session);
        await CartHour.deleteMany({ cartDay: { $in: carts.map(item => item._id) } }).session(session);
        await CartDay.deleteMany(query).session(session);
    },
};

const sectionEditRoles = {
    meetings: "can_edit_meetings",
    ministry: "can_edit_minimeetings",
    carts: "can_edit_cartSchedule",
};

function congregationForRole(user, role) {
    if (user.constructor.modelName === "Congregation") return user._id;
    if (role && user.roles?.includes(role)) return user.congregation;
}

async function applyMonth(req, res, next, generate) {
    const { kind, month } = req.params;
    if (!Object.prototype.hasOwnProperty.call(deleteSchedules, kind)) return res.sendStatus(404);
    const congregationId = congregationForRole(req.user, generate ? sectionEditRoles[kind] : undefined);
    if (!congregationId) return res.sendStatus(403);
    if (!monthPattern.test(month)) return res.status(400).json({ message: translate("invalidMonth") });
    let session;
    try {
        let programs;
        if (generate) {
            const congregation = await Congregation.findById(congregationId);
            if (!congregation) return res.sendStatus(404);
            if (!congregation.scheduleRules?.some(rule => rule.kind === kind)) {
                return res.status(422).json({ code: "NO_WEEKLY_RULES" });
            }
            if (kind === "meetings") programs = await prepareMeetingPrograms(congregation, month, req.body?.allowMissingPrograms === true);
        }
        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            const congregation = await Congregation.findByIdAndUpdate(congregationId,
                { $inc: { monthlyPlanRevision: 1 } }, { new: true, session });
            if (!congregation) throw invalid(translate("congregationNotFound"), 404);
            if (generate) await generateMonth(congregation, month, session, programs, kind);
            else await deleteSchedules[kind](congregation, month, session);
        });
        res.sendStatus(204);
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    } finally {
        if (session) await session.endSession();
    }
}

export async function previewMeetingMonth(req, res, next) {
    const congregationId = congregationForRole(req.user, sectionEditRoles.meetings);
    if (!congregationId) return res.sendStatus(403);
    try {
        const congregation = await Congregation.findById(congregationId);
        if (!congregation) return res.sendStatus(404);
        const summary = Object.fromEntries(["week", "weekend"].map(kind => [
            kind, { available: 0, missing: 0, unchecked: 0 },
        ]));
        for (const { kind, error } of await inspectMeetingPrograms(congregation, req.params.month, true)) {
            const status = !error ? "available" : error.status === 422 ? "missing" : "unchecked";
            summary[kind][status]++;
        }
        res.json(summary);
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    }
}

function assignmentKey(assignment) {
    return JSON.stringify([assignment.type, (assignment.topic || assignment.defaultTopic || "").trim()]);
}

async function addMissingAssignments(program, kind, locale, meeting, session) {
    const existing = await MeetingAssignment.find({ meeting: meeting._id }).session(session);
    const unmatched = [...existing];
    const missing = [];
    for (const assignment of meetingProgramAssignments(program, kind, locale, meeting._id)) {
        const singleton = assignment.type === "bibleTalk" || assignment.type === "watchtowerStudy";
        const index = unmatched.findIndex(item =>
            assignmentKey(item) === assignmentKey(assignment) || (singleton && item.type === assignment.type)
        );
        if (index < 0) {
            missing.push(assignment);
            continue;
        }
        const [item] = unmatched.splice(index, 1);
        if (!item.topic && !item.defaultTopic && assignment.topic) {
            item.topic = assignment.topic;
            await item.save({ session });
        }
    }
    if (missing.length) {
        const created = await MeetingAssignment.insertMany(missing, { session });
        meeting.assignments.push(...created.map(assignment => assignment._id));
    }
}

export async function fillMeetingProgram(req, res, next) {
    const congregation = congregationForRole(req.user, sectionEditRoles.meetings);
    if (!congregation) return res.sendStatus(403);
    if (!mongoose.Types.ObjectId.isValid(req.params.meetingId)) return res.sendStatus(400);
    const scope = { _id: req.params.meetingId, congregation };
    let session;
    try {
        const meeting = await Meeting.findOne(scope);
        if (!meeting) return res.sendStatus(404);
        const pending = meeting.jwProgramPending;
        if (!pending?.kind) return res.sendStatus(204);
        const date = meeting.date.toLocaleDateString("pl-PL", { timeZone });
        const program = await getWeekProgram(date, pending.locale, pending.kind);
        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            const current = await Meeting.findOne(scope).session(session);
            if (!current) throw invalid(translate("meetingPlanChanged"), 409);
            if (!current.jwProgramPending?.kind) return;
            if (current.date.getTime() !== meeting.date.getTime() || current.type !== meeting.type) {
                throw invalid(translate("meetingPlanChanged"), 409);
            }
            await addMissingAssignments(program, pending.kind, pending.locale, current, session);
            for (const [field, value] of Object.entries(meetingProgramFields(program, pending.kind))) {
                if (current[field] == null || current[field] === "" || current[field] === 0) current[field] = value;
            }
            current.jwProgramPending = undefined;
            await current.save({ session });
        });
        res.sendStatus(204);
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    } finally {
        if (session) await session.endSession();
    }
}

export const generateMonthlyPlan = (req, res, next) => applyMonth(req, res, next, true);
export const deleteMonthlyPlan = (req, res, next) => applyMonth(req, res, next, false);

export async function getWeeklyPlan(req, res, next) {
    const congregationId = congregationForRole(req.user, "can_edit_weekly_plans");
    if (!congregationId) return res.sendStatus(403);
    try {
        const congregation = await Congregation.findById(congregationId).select("scheduleRules");
        if (!congregation) return res.sendStatus(404);
        res.json(congregation.scheduleRules || []);
    } catch (error) {
        next(error);
    }
}

export async function saveWeeklyPlan(req, res, next) {
    const congregationId = congregationForRole(req.user, "can_edit_weekly_plans");
    if (!congregationId) return res.sendStatus(403);
    try {
        const rules = normalizeRules(req.body.rules);
        await Congregation.updateOne({ _id: congregationId }, { $set: { scheduleRules: rules } });
        res.sendStatus(204);
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    }
}
