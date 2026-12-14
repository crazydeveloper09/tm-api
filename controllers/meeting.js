import express from "express";
import Meeting from "../models/meeting.js";
import flash from "connect-flash";
import methodOverride from "method-override";
import mongoose from "mongoose";
import { __dirname } from "../app.js";
import { months } from "../helpers.js";
import MeetingAssignment from "../models/meetingAssignment.js";
import ordinal from "../models/ordinal.js";
import audioVideo from "../models/audioVideo.js";
import { currentLocale, translate } from "../requestLocalization.js";
import { sendNotificationToPreacher } from "../notifications.js";
import { meetingProgramAssignments, meetingProgramFields } from "./meetingProgram.js";
import { getWeekProgram } from "../fetchProgram.js";
const app = express();

app.use(flash());
app.use(methodOverride("_method"))

export const meetingPopulate = [
    "lead", 
    "beginPrayer",
    "cleaningGroup", 
    "endPrayer", 
    "assignments",
    { 
        path: 'assignments',
        populate: {
            path: 'participant',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'assignments',
        populate: {
            path: 'reader',
            model: 'Preacher'
        } 
    }, 
     { 
        path: 'assignments',
        populate: {
            path: 'helper',
            model: 'Preacher'
        } 
    }, 
    "audioVideo",
    { 
        path: 'audioVideo',
        populate: {
            path: 'microphone1Operator',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'audioVideo',
        populate: {
            path: 'microphone2Operator',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'audioVideo',
        populate: {
            path: 'videoOperator',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'audioVideo',
        populate: {
            path: 'audioOperator',
            model: 'Preacher'
        } 
    },
    "ordinal",
    { 
        path: 'ordinal',
        populate: {
            path: 'hallway1',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'ordinal',
        populate: {
            path: 'hallway2',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'ordinal',
        populate: {
            path: 'auditorium',
            model: 'Preacher'
        } 
    }, 
    { 
        path: 'ordinal',
        populate: {
            path: 'parking',
            model: 'Preacher'
        } 
    },
    { 
        path: 'ordinal',
        populate: {
            path: 'zoom',
            model: 'Preacher'
        } 
    },
]

export const getListOfMeetings = (req, res, next) => {
    
    const objectID = new mongoose.Types.ObjectId(req.user.congregation);
    const congregationID = req.user.username ? req.user._id : req.user.congregation;
    Meeting
        .find({ congregation: congregationID })
        .populate(meetingPopulate)
        .sort({ date: 1 })
        .exec()
        .then((meetings) => {
            res.json(meetings)
        })
        .catch((err) => console.log(err))
}

export const createMeeting = async (req, res, next) => {
    const locale = currentLocale();
    const date = new Date(req.body.date);
    if (!Number.isFinite(date.getTime())) return res.sendStatus(400);
    const meetingKind = req.body.type === translate("weekend") || req.body.type === "weekend" ? "weekend" : "week";
    let weekProgram;
    try {
        weekProgram = await getWeekProgram(date.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw" }), locale, meetingKind);
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        return next(error);
    }

    let month = `${translate(months[new Date(req.body.date).getMonth()])} ${new Date(req.body.date).getFullYear()}`;

    let newMeeting = {
        date: req.body.date,
        month,
        type: req.body.type,
        ...meetingProgramFields(weekProgram, meetingKind)
    }



    Meeting
        .create(newMeeting)
        .then((createdMeeting) => {
            const congregationID = req.user.username ? req.user._id : req.user.congregation;
            createdMeeting.congregation = congregationID;
            if(req.body.otherEndPrayer !== ""){
                createdMeeting.otherEndPrayer = req.body.otherEndPrayer;
            }
            if(req.body.cleaningGroup !== ""){
                createdMeeting.cleaningGroup = req.body.cleaningGroup;
            }
            if(req.body.lead !== ""){
                createdMeeting.lead = req.body.lead;
                sendNotificationToPreacher(req.body.lead, translate("leadLabel"), createdMeeting.date)
            }
            if(meetingKind === "weekend" && req.body.beginSong !== ""){
                createdMeeting.beginSong = +req.body.beginSong;
            }
            if(req.body.beginPrayer !== ""){
                createdMeeting.beginPrayer = req.body.beginPrayer;
                sendNotificationToPreacher(req.body.beginPrayer, translate("beginPrayerLabel"), createdMeeting.date)
            }
            if(req.body.endPrayer !== ""){
                createdMeeting.endPrayer = req.body.endPrayer;
                sendNotificationToPreacher(req.body.endPrayer, translate("endPrayerLabel"), createdMeeting.date)
            }
            const assignmentsData = meetingProgramAssignments(weekProgram, meetingKind, locale, createdMeeting._id);
            MeetingAssignment.insertMany(assignmentsData)
                .then(createdAssignments => {
                    createdMeeting.assignments = createdAssignments.map(a => a._id);
                    return createdMeeting.save(); // Zapisujemy referencje zadań
                })
                .then(() => {
                    res.json(createdMeeting);
                })
                .catch(err => next(err));
        })
        .catch((err) => console.log(err))
}



export const editMeeting = (req, res, next) => {

    Meeting
        .findById(req.params.meeting_id)
        .exec()
        .then((meeting) => {
            if(req.body.meeting.otherEndPrayer !== ""){
                meeting.otherEndPrayer = req.body.meeting.otherEndPrayer;
            }
            if(req.body.meeting.cleaningGroup !== ""){
                meeting.cleaningGroup = req.body.meeting.cleaningGroup;
            }
            if(req.body.meeting.lead !== "" && meeting.lead?.toString() !== req.body.meeting.lead){
                meeting.lead = req.body.meeting.lead;
                sendNotificationToPreacher(req.body.meeting.lead, translate("leadLabel"), meeting.date)
            }
            if(req.body.meeting.beginSong !== ""){
                meeting.beginSong = +req.body.meeting.beginSong;
            }
            if(req.body.meeting.midSong !== ""){
                meeting.midSong = +req.body.meeting.midSong;
            }
            if(req.body.meeting.endSong !== ""){
                meeting.endSong = +req.body.meeting.endSong;
            }
            if(req.body.meeting.beginPrayer !== "" && meeting.beginPrayer?.toString() !== req.body.meeting.beginPrayer){
                meeting.beginPrayer = req.body.meeting.beginPrayer;
                sendNotificationToPreacher(req.body.meeting.beginPrayer, translate("beginPrayerLabel"), meeting.date)
            }
            if(req.body.meeting.endPrayer !== "" && meeting.endPrayer?.toString() !== req.body.meeting.endPrayer){
                meeting.endPrayer = req.body.meeting.endPrayer;
                sendNotificationToPreacher(req.body.meeting.endPrayer, translate("endPrayerLabel"), meeting.date)
            }
            meeting.date = req.body.meeting.date;
      
            meeting.save();
            
            res.json(meeting);
        })
        .catch((err) => console.log(err))
}

export const deleteMeeting = (req, res, next) => {
    Meeting
        .findByIdAndDelete(req.params.meeting_id)
        .exec()
        .then((meeting) => {
            MeetingAssignment
                .deleteMany({ meeting: req.params.meeting_id })
                .then((deletedAssignments) => {
                    ordinal
                        .deleteMany({ meeting: req.params.meeting_id })
                        .then((deletedOrdinals) => {
                            audioVideo
                                .deleteMany({ meeting: req.params.meeting_id })
                                .then((deletedAudioVideos) => res.json(meeting))
                        })
                    
                })
                .catch((err) => console.log(err))
        })
        .catch((err) => console.log(err))
}

export const getListOfMeetingAssignmentsOfPreacher = (req, res, next) => {
    
    Meeting
        .find({ $or: [
                {lead: req.user._id}, 
                {beginPrayer: req.user._id}, 
                {endPrayer: req.user._id}, 
            ] 
        })
        .populate(meetingPopulate)
        .exec()
        .then((meetings) => {
            MeetingAssignment
                .find({ $or: [{participant: req.user._id}, {reader: req.user._id}]})
                .populate(["meeting", "reader"])
                .exec()
                .then((assignments) => {
                    res.json({meetings, assignments})
                })
                .catch((err) => console.log(err))
        })
        .catch((err) => console.log(err))
}

