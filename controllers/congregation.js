import mongoose from "mongoose";
import { currentPlanMonth, generateMonth, normalizeRules, prepareMeetingPrograms } from "./monthlyPlan.js";
import express from "express";
import Congregation from "../models/congregation.js";
import MinistryGroup from "../models/ministryGroup.js";
import flash from "connect-flash";
import passport from "passport";
import jwt from "jsonwebtoken";
import dotenv from 'dotenv';
import node_geocoder from "node-geocoder";
import methodOverride from "method-override";
import { hashEmail, sendEmail } from "../helpers.js";
import Activity from "../models/activity.js";
import { currentLocale, translate } from "../requestLocalization.js";

dotenv.config();

const app = express();
app.use(flash());
app.use(methodOverride("_method"));

let options = {
    provider: 'google',
    httpAdapter: 'https',
    apiKey: process.env.GEOCODER_API_KEY,
    formatter: null
  };
let geocoder = node_geocoder(options);


export const getCongregationInfo = (req, res, next) => {
  const congregationID = req.user.username ? req.user._id : req.user.congregation;
    Congregation
        .findById(congregationID)
        .populate(["preacher", "territories"])
        .exec()
        .then((congregation) => {
            res.json({ congregation })
        })
        .catch((err) =>  console.log(err))
}

export const editCongregation = (req, res, next) => {
    Congregation
        .findByIdAndUpdate(req.params.congregation_id, req.body.congregation)
        .exec()
        .then((congregation) => {
            let mainAdminEmailHash = hashEmail(req.body.congregation.territoryServantEmail);
            let secondAdminEmailHash = hashEmail(req.body.congregation.ministryOverseerEmail);

            congregation.territoryServantEmail = mainAdminEmailHash;
            congregation.ministryOverseerEmail = secondAdminEmailHash;
            congregation.save();
            
            res.json(congregation)
        })
        .catch((err) => console.log(err))
}

export const registerCongregation = (req, res, next) => {
    let scheduleRules;
    try {
        scheduleRules = normalizeRules(req.body.scheduleRules ?? []);
    } catch (error) {
        return res.status(400).json({ message: error.message });
    }

            let verificationCode = '';
            for (let i = 0; i <= 5; i++) {
                let number = Math.floor(Math.random() * 10);
                let numberString = number.toString();
                verificationCode += numberString;
            }
            let mainAdminEmailHash = hashEmail(req.body.mainAdminEmail);
            let secondAdminEmailHash = hashEmail(req.body.secondAdminEmail);
            let newUser = new Congregation({
                username: req.body.username,
                scheduleRules,
                scheduleLocale: currentLocale(),
                territoryServantEmail: req.body.mainAdminEmail,
                ministryOverseerEmail: req.body.secondAdminEmail,
                territoryServantEmailHash: mainAdminEmailHash,
                ministryOverseerEmailHash: secondAdminEmailHash,
                verificationNumber: verificationCode,
                verificationExpires: Date.now() + 360000
            });
            Congregation.register(newUser, req.body.password, function(err, congregation) {
                if(err) {
                    
                    return res.send(err.message);
                } 
                passport.authenticate("local")(req, res, function() {
                    const subject = translate("emailVerificationTitle");
                    const emailText = translate("emailVerificationMessage");
                    sendEmail(subject, congregation.territoryServantEmail, emailText, congregation)
                    sendEmail(subject, congregation.ministryOverseerEmail, emailText, congregation)
                    res.json({userID: congregation._id});
                });
            });
    
}

export const verifyCongregation = async (req, res, next) => {
    const id = req.params.congregation_id;
    const code = String(req.body.code);
    if (!mongoose.Types.ObjectId.isValid(id) || !/^\d{6}$/.test(code)) return res.sendStatus(422);

    let session;
    try {
        const month = currentPlanMonth();
        const verification = {
            _id: id,
            verificated: false,
            verificationExpires: { $gt: new Date() },
            verificationNumber: Number(code),
        };
        const pending = await Congregation.findOne(verification);
        if (!pending) return res.status(422).json({ message: translate("wrongCode") });
        const programs = await prepareMeetingPrograms(pending, month);

        session = await mongoose.startSession();
        await session.withTransaction(async () => {
            const congregation = await Congregation.findOneAndUpdate({
                ...verification, verificationExpires: { $gt: new Date() },
            }, { $set: { verificated: true }, $unset: { verificationNumber: "", verificationExpires: "" } }, { new: true, session });
            if (!congregation) throw Object.assign(new Error(translate("wrongCode")), { status: 422 });
            await generateMonth(congregation, month, session, programs);
        });
        res.json({ message: translate("welcomePlanner"), token: jwt.sign({ userId: id }, process.env.JWT_SECRET) });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        next(error);
    } finally {
        if (session) await session.endSession();
    }
};

export const resendVerificationCode = (req, res, next) => {

    Congregation
        .findById(req.params.congregation_id)
        .exec()
        .then((congregation) => {
            let verificationCode = '';
            for (let i = 0; i <= 5; i++) {
                let number = Math.floor(Math.random() * 10);
                let numberString = number.toString();
                verificationCode += numberString;
            }
            congregation.verificationNumber = verificationCode;
            congregation.verificationExpires = Date.now() + 360000;
            congregation.save()
            const subject = translate("resendEmailVerificationTitle");
            const emailText = translate("resendEmailVerificationMessage");
            sendEmail(subject, congregation.territoryServantEmail, emailText, congregation)
            sendEmail(subject, congregation.ministryOverseerEmail, emailText, congregation)
            res.json(translate("verificationCodeSent"));
        })
        .catch((err) => console.log(err))
}



export const verifyTwoFactor = (req, res, next) => {
    Congregation
        .findOne({
            $and: [
                {_id: req.params.congregation_id},
                {verificationExpires: { $gt: Date.now()}},
                {verificationNumber: +req.body.code}
            ]
        })
        .exec()
        .then((congregation) => {
            if(congregation){
                const token = jwt.sign({ userId: congregation._id }, process.env.JWT_SECRET)
                res.send({message: `Pomyślnie zalogowałeś się do ${req.query.app ? 'Congregation Planner': 'Territory Manager'}`, token})
            } else {
                res.status(422).send("Kod weryfikacyjny wygasł lub nie ma takiego konta. Kliknij przycisk Wyślij kod ponownie poniżej ")
            }
        })
        .catch((err) => console.log(err))
}

export const resendTwoFactorCode = (req, res, next) => {
    Congregation
        .findById(req.params.congregation_id)
        .exec()
        .then((congregation) => {
            let verificationCode = '';
            for (let i = 0; i <= 5; i++) {
                let number = Math.floor(Math.random() * 10);
                let numberString = number.toString();
                verificationCode += numberString;
            }
            congregation.verificationNumber = verificationCode;
            congregation.verificationExpires = Date.now() + 360000;
            congregation.save()
            const subject = 'Ponowne wysłanie kodu weryfikacyjnego';
            let emailText = `Właśnie dostałem prośbę o ponowne wysłanie kodu do
            dwustopniowej weryfikacji logowania do Territory Manager.
            Jeśli to nie byłeś ty, zignoruj wiadomość.`;
            
            sendEmail(subject, congregation.territoryServantEmail, emailText, congregation, req.query.app)
            sendEmail(subject, congregation.ministryOverseerEmail, emailText, congregation, req.query.app)
            res.send(translate("twoFactorCodeSent"));
        })
        .catch((err) => console.log(err))
}

export const getAllCongregationActivities = (req, res, next) => {
    Activity
        .find({ $and: [{ congregation: req.params.congregation_id }, { appName: req.query.app }] })
        .exec()
        .then((activities) => res.json(activities))
        .catch((err) => console.log(err))
}