import i18n from "i18n";

export function meetingProgramFields(weekProgram, kind) {
    return kind === "weekend"
        ? { midSong: weekProgram.w_study_opening_song, endSong: weekProgram.w_study_concluding_song }
        : { beginSong: weekProgram.mwb_song_first, midSong: weekProgram.mwb_song_middle, endSong: weekProgram.mwb_song_conclude };
}

export function meetingProgramAssignments(weekProgram, kind, locale, meeting) {
    if (!weekProgram) {
        return kind === "weekend" ? [{ type: "bibleTalk", topic: "", defaultTopic: "", meeting }] : [];
    }
    const translate = phrase => i18n.__({ phrase, locale });
    const defaultAssignmentsMap = {
        weekend: [
            { type: "bibleTalk" },
            { type: "watchtowerStudy", topic: weekProgram?.w_study_title },
        ],
        week: [
            { type: "treasuresFromGodsWord", topic: weekProgram?.mwb_tgw_talk },
            { type: "treasuresFromGodsWord", defaultTopic: translate("spiritualGems") },
            { type: "treasuresFromGodsWord", defaultTopic: translate("bibleReading") },

            { type: "applyYourselfToMinistry", topic: weekProgram?.mwb_ayf_part1_type || weekProgram?.mwb_ayf_part1 },
            { type: "applyYourselfToMinistry", topic: weekProgram?.mwb_ayf_part2_type || weekProgram?.mwb_ayf_part2 },
            { type: "applyYourselfToMinistry", topic: weekProgram?.mwb_ayf_part3_type || weekProgram?.mwb_ayf_part3 },
            weekProgram.mwb_ayf_count === 4 ? {type: "applyYourselfToMinistry", topic: weekProgram?.mwb_ayf_part4_type || weekProgram?.mwb_ayf_part4}: null,

            { type: "livingAsChristians", topic: weekProgram?.mwb_lc_part1 },
            weekProgram.lc_count === 2 ? { type: "livingAsChristians", topic: weekProgram?.mwb_lc_part2 }: null,
            { type: "livingAsChristians", defaultTopic: translate("congregationStudy") },
        ]
    };
    return defaultAssignmentsMap[kind].filter(Boolean).map(({ type, defaultTopic, topic }) => ({
        type, defaultTopic: defaultTopic || "", topic: topic || "", meeting,
    }));
}
