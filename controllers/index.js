import express from "express";
import flash from "connect-flash";
import passport from "passport";
import methodOverride from "method-override";
import { sendEmail, encrypt, sendNotificationEmail, sendEmailWithLink, hashEmail } from "../helpers.js";
import Activity from "../models/activity.js";
import ipWare from "ipware";
import { translate } from "../requestLocalization.js";
import { addPushToken } from "../notifications.js";
import Congregation from "../models/congregation.js";
import crypto from 'crypto';
import mailgun from 'mailgun-js';

const app = express();
const getIP = ipWare().get_ip;

app.use(flash());
app.use(methodOverride("_method"));

export const redirectToApp = (req, res, next) => {
  res.redirect("https://app.congregationplanner.pl")
}

export const renderForgotForm = (req, res, next) => {

    res.render("forgot", {
        header: `${translate("forgotPasswordHeader")} | Congregation Planner`
    });
}

export const editCongregationEmailHash = (req, res, next) => {
  Congregation
    .find({})
    .exec()
    .then((congregations) => {
      for(let congreagation of congregations){
        congreagation.territoryServantEmailHash = hashEmail(congreagation.territoryServantEmail);
        congreagation.ministryOverseerEmailHash = hashEmail(congreagation.ministryOverseerEmail || "");
        congreagation.save();
      }
      res.json("done")
    })
}

export const sendPasswordResetEmail = (req, res, next) => {

  Congregation
    .findOne({ username: req.body.username })
    .exec()
    .then(async (congregation) => {
      let token = crypto.randomBytes(20).toString('hex');
      congregation.resetPasswordToken = token;
      congregation.resetPasswordExpires = Date.now() + 360000;
      congregation.save();

      let resetEmailTitle = translate("resetEmailTitle");
      let linkText = translate("resetLinkLabel");
      let linkURL = 'https://' + req.headers.host + '/reset/' + token;
      let text = translate("resetEmailText");

      await sendEmailWithLink(resetEmailTitle, congregation.territoryServantEmail, text, congregation, linkURL, linkText);
      await sendEmailWithLink(resetEmailTitle, congregation.ministryOverseerEmail, text, congregation, linkURL, linkText);

      req.flash("success", translate("resetEmailSuccess"));
      res.redirect("/forgot")
    })
    .catch((err) => console.log(err))
}

export const renderResetForm = (req, res, next) => {

  Congregation
    .findOne({resetPasswordToken: req.params.token, resetPasswordExpires: { $gt: Date.now() }})
    .exec()
    .then((congregation) => {
        if(!congregation) {
            req.flash("error", translate("resetPasswordTokenError"));
            return res.redirect("/forgot");
        }
        let header = `${translate("resetPasswordHeader")} | Congregation Planner`;
        res.render("reset", { token: req.params.token, header: header });
    })
    .catch((err) => console.log(err))
}


export const resetPassword = (req, res, next) => {

  Congregation
    .findOne({resetPasswordToken: req.params.token, resetPasswordExpires: { $gt: Date.now() }})
    .exec()
    .then((congregation) => {
        if(!congregation) {
            req.flash("error", translate("resetPasswordTokenError"));
            return res.redirect("/forgot");
        }
       if (req.body.password === req.body.confirm) {
         congregation.setPassword(req.body.password, function (err) {
            congregation.resetPasswordExpires = undefined;
            congregation.resetPasswordToken = undefined;
            congregation.save();
            res.redirect("/reset/success")
         });
       } else {
         req.flash("error", translate("passwordsNotTheSame"));
         return res.redirect("back");
       }
    })
    .catch((err) => console.log(err))
}

export const renderResetSuccessPage = (req, res, next) => {

  res.render("reset_success", { header: `${translate("resetPasswordSuccessHeader")} | Congregation Planner` })
}

export const renderLoginForm = (req, res, next) => {

    let ipInfo = getIP(req);
    res.render("login", {
        header: `${translate("loginHeader")} | Congregation Planner`,
        ipInfo
    });
}

export const sendSupportEmail = (req, res, next) => {
  const DOMAIN = 'websiteswithpassion.pl';
    const mg = mailgun({ apiKey: process.env.MAILGUN_API_KEY, domain: DOMAIN, host: "api.eu.mailgun.net" });
    const title = `Właśnie ktoś poprosił o kontakt w Congregation Planner. Oto szczegóły: `;
    const details = `Imię i nazwisko: <strong>${req.body.name}</strong> <br> Krótki opis: <strong>${req.body.shortDescription}</strong> <br> Dłuższy opis: <strong>${req.body.detailedDescription}</strong> <br> Email kontaktowy: <strong>${req.body.email}</strong>`
    const data = {
        from: `Powiadomienie o nowej prośbie <admin@websiteswithpassion.pl>`,
        to: "congregationplanner33@gmail.com",
        subject: "Nowa prośba o wsparcie",
        template: "powiadomienie",
        "h:X-Mailgun-Variables": JSON.stringify({
          title,
          details
        }),
    };
    mg.messages().send(data, function (error, body) {
        if (error) {
            console.log(error)
        }
    });
    req.flash("success", translate("successSupport"))
    res.redirect("/support")
}

export const renderSupportForm = (req, res, next) => {

  res.render("support", {
    header: `${translate("supportSectionHeader")} | Congregation Planner`
  })
}

export const renderPrivacyPolicy = (req, res, next) => {

    res.render(`policy_${req.language === "pl" ? "pl": "en"}`, {
        header: `${translate("policyLabel")} | Congregation Planner`
    });
}



export const authenticateCongregation = (req, res, next) => {

    passport.authenticate('local', function(err, user, info) {
        if (err) { return next(err); }
        if (!user) {
            return res.send(translate("badLogIn"));
        }
        if(user.verificated){
            req.logIn(user, function (err) {
        
                if (err) { return next(err); }

                let verificationCode = '';
                for (let i = 0; i <= 5; i++) {
                    let number = Math.floor(Math.random() * 10);
                    let numberString = number.toString();
                    verificationCode += numberString;
                }
                user.verificationNumber = verificationCode;
                user.verificationExpires = Date.now() + 360000;
                user.save()
                const subject = translate("twoFactorTitle");
                const emailText = `${translate("twoFactorFirstPart")} ${req.query.app ? translate("twoFactorSecondPartPlanner") : translate("twoFactorSecondPartTerritory")}. ${translate("twoFactorThirdPart")}`;
                sendEmail(subject, user.territoryServantEmail, emailText, user, req.query.app)
                sendEmail(subject, user.ministryOverseerEmail, emailText, user, req.query.app)
                let ipInfo = getIP(req);
                Activity
                    .create({ipAddress: ipInfo.clientIp, platform: req.header('sec-ch-ua-platform'), userAgent: req.header('user-agent'), applicationType: 'Aplikacja mobilna', congregation: user._id})
                    .then((createdActivity) => {
                        if(req.query.app){
                            createdActivity.appName = req.query.app;
                            createdActivity.save();
                        }
                        if(user.username === 'Mobile application testing' || user.username === "London Test") {
                            return  res.send({ message: `${translate("successfulLogInWithCode")} ${verificationCode}`, userID: user._id})
                        }
                        res.send({ message: translate("successfulLogIn"), userID: user._id})
                    })
                    .catch((err) => res.send(err))
            });
        } else {
            res.send(translate("verifyAccountAgain"))
        }
      
    })(req, res, next);
}

export const logOutCongregation = (req, res, next) => {
    req.logout();
    res.send(translate("signedOut"));
}

export const registerDevice = async (req, res, next) => {
    if(req.body.preacherId) {
      console.log(req.body)
      await addPushToken(req.body.preacherId.replaceAll('"', ''), req.body.token);
      res.json(translate("notificationDeviceAdded"))
    }
    return null;
}

export const askAccess = async (req, res, next) => {
  const emailTitle = `Właśnie pojawiła się nowa prośba o dostęp w Congregation Planner. Oto szczegóły: `;
  const details = `Imię i nazwisko: <strong>${req.body.name}</strong> <br> Nazwa zboru: <strong>${req.body.congName}</strong> <br> Email kontaktowy: <strong>${req.body.contactEmail}</strong>`
  await sendNotificationEmail("congregationplanner33@gmail.com", emailTitle, details);
  res.json("done")
}
