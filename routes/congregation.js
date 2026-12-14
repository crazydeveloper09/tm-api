import { generateMonthlyPlan, deleteMonthlyPlan, getWeeklyPlan, saveWeeklyPlan, previewMeetingMonth, fillMeetingProgram } from "../controllers/monthlyPlan.js";
import express from "express";
import {
    editCongregation,
    getAllCongregationActivities,
    getCongregationInfo,
    resendTwoFactorCode,
    verifyTwoFactor,
    registerCongregation,
    resendVerificationCode,
    verifyCongregation
} from "../controllers/congregation.js";
import { isLoggedIn } from "../helpers.js";

const router = express.Router({ mergeParams: true });

router.get("/weekly-plan", isLoggedIn, getWeeklyPlan);
router.put("/weekly-plan", isLoggedIn, saveWeeklyPlan);
router.get("/monthly-plan/meetings/:month/preview", isLoggedIn, previewMeetingMonth);
router.post("/meeting-program/:meetingId", isLoggedIn, fillMeetingProgram);
router.post("/monthly-plan/:kind/:month", isLoggedIn, generateMonthlyPlan);
router.delete("/monthly-plan/:kind/:month", isLoggedIn, deleteMonthlyPlan);

router.get("/", isLoggedIn, getCongregationInfo);
router.get("/:congregation_id/activities", isLoggedIn, getAllCongregationActivities);

router.post("/", registerCongregation);
router.post("/:congregation_id/resend/verification", resendVerificationCode);
router.post("/:congregation_id/verification", verifyCongregation);
router.post("/:congregation_id/two-factor", verifyTwoFactor);
router.post("/:congregation_id/resend/two-factor", resendTwoFactorCode);

router.put("/:congregation_id", isLoggedIn, editCongregation);

export default router;
