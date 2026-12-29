import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { learningApi } from "../lib/learning-experience";
import { useDataScope } from "../hooks/useDataScope";
import { useLearningProfile } from "../hooks/useLearningProfile";
import { useLearningActivitySummary } from "../hooks/useLearningActivity";
import { useSettingsStore } from "../stores/settings-store";
import { StudyNote, studyButton } from "../features/study/StudyComponents";
import { isStudyTrackConflict, StudyRequestError } from "../features/study/StudyRequestError";
import TopikProgress from "./TopikProgress";
import { LearningInsights } from '../features/records/LearningInsights';
import { AnswerDistribution } from '../features/records/AnswerDistribution';
import { recordsCopy, recordsLanguage } from '../lib/learning-insights';
import "../features/records/records-layout.css";
export default function LearningRecords() {
  const { t, i18n } = useTranslation(),
    scope = useDataScope(),
    profile = useLearningProfile();
  const track = useSettingsStore((s) => s.learningTrack);
  const [searchParams] = useSearchParams();
  const [window, setWindow] = useState<"7d" | "30d">("7d");
  const activity = useLearningActivitySummary(window);
  const query = useQuery({
    queryKey: ["study-records", scope, window],
    queryFn: () => learningApi.records(window),
    retry: 1,
  });
  const motivation = useQuery({
    queryKey: ["learning-motivation", scope],
    queryFn: learningApi.motivation,
    retry: 1,
  });
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: profile.data?.timezone ?? "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const data = query.data;
  const today = data?.days.find((day) => day.date === date);
  const showTopikProgress = track === "topik-ko" && searchParams.get("detail") === "topik-progress";
  const metricLabels = i18n.language.startsWith("ja")
    ? ["連続", "最長", "XP", "ステップ", "復習"]
    : i18n.language.startsWith("ko")
      ? ["연속", "최장", "XP", "단계", "복습"]
      : ["Streak", "Longest", "XP", "Level", "Review"];
  return (
    <div className="records-page app-page mx-auto max-w-3xl space-y-6">
      <h1 className="text-3xl font-bold">{t("study.records")}</h1>
      {showTopikProgress && <TopikProgress />}
      <section className="records-page__motivation surface-panel">
        <h2 className="text-xl font-bold">{t("study.motivation")}</h2>
        {motivation.isError ? (
          <p role="status">{t("study.motivationUnavailable")}</p>
        ) : !motivation.data ? (
          <>
            <div className="records-page__motivation-metrics" aria-hidden="true">
              {metricLabels.map(label => <p key={label}><strong>–</strong><span>{label}</span></p>)}
            </div>
            <p className="text-sm" role="status">{t("study.loading")}</p>
          </>
        ) : (
          <>
            <div className="records-page__motivation-metrics">
              {[
                motivation.data.streak,
                motivation.data.longest_streak,
                motivation.data.xp,
                motivation.data.level,
                motivation.data.due_count,
              ].map((value, index) => <p key={metricLabels[index]}><strong>{value}</strong><span>{metricLabels[index]}</span></p>)}
            </div>
            <div className="flex flex-wrap gap-2" aria-label={t("study.badges")}>
              {motivation.data.badges.length === 0 ? (
                <span className="text-sm text-[var(--text-secondary)]">
                  {t("study.noBadges")}
                </span>
              ) : (
                motivation.data.badges.map((badge) => (
                  <span
                    className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-sm"
                    key={badge.id}
                  >
                    {t("study.badge." + badge.id)}
                  </span>
                ))
              )}
            </div>
          </>
        )}
      </section>
      <div className="records-page__period" role="group" aria-label={t("study.period", { days: window === "7d" ? 7 : 30 })}>
        {(["7d", "30d"] as const).map((w) => (
          <button
            className={studyButton}
            aria-pressed={window === w}
            key={w}
            onClick={() => setWindow(w)}
          >
            {t("study.period", { days: w === "7d" ? 7 : 30 })}
          </button>
        ))}
      </div>
      {query.isError ? (
        <div className="space-y-3">
          <StudyRequestError error={query.error} />
          {!isStudyTrackConflict(query.error) && (
            <button className={studyButton} onClick={() => void query.refetch()}>
              {t("study.retry")}
            </button>
          )}
        </div>
      ) : !data ? (
        <div className="records-page__pending" role="status">
          <p>{t("study.loading")}</p>
          <div className="surface-panel h-32" aria-hidden="true" />
          <div className="records-page__summary" aria-hidden="true">
            {[1,2,3,4].map(i => <div key={i} className="surface-panel h-24" />)}
          </div>
        </div>
      ) : (
        <>
          <p className="text-sm">{t("study.newRecords")}</p>
          <section className="records-page__today surface-panel">
            <h2 className="font-bold">{t("study.today")}</h2>
            <p>
              {t("study.learnedMetric")}: {today?.completed ?? 0} ·{" "}
              {t("study.reviewMetric")}: {today?.reviews ?? 0} ·{" "}
              {t("study.count")}: {today?.answers ?? 0}
            </p>
            <p>
              {t("study.minutesMetric")}:{" "}
              {t("study.daily", {
                minutes: Math.round((today?.active_ms ?? 0) / 60000),
              })}
            </p>
          </section>
          <section className="records-page__summary" aria-label={t("study.records")}>
            {[
              [
                "first",
                data.totals.first_correct + "/" + data.totals.first_answers,
              ],
              [
                "retryMetric",
                data.totals.retry_correct + "/" + data.totals.retry_answers,
              ],
              ["learnedMetric", data.totals.learned],
              ["reviewMetric", data.totals.reviews],
            ].map(([label, value]) => (
              <div key={label} className="surface-panel">
                <h2 className="text-sm">{t("study." + label)}</h2>
                <p className="mt-2 text-2xl font-bold">{value}</p>
              </div>
            ))}
          </section>
          <section className="surface-panel space-y-2 p-4">
            <h2 className="font-bold">{t("study.nextReview")}</h2>
            {data.next_review_at && data.next_review_at <= Date.now() / 1000 ? <p className="text-sm text-[var(--text-secondary)]">{recordsCopy[recordsLanguage(i18n.language)].overdue}</p> : null}
            <p>
              {data.next_review_at
                ? new Date(data.next_review_at * 1000).toLocaleString()
                : t("study.noReview")}
            </p>
            <Link
              className={studyButton + " inline-flex items-center"}
              to={track === "jlpt-ja" ? "/review" : "/track/topik-ko/review"}
            >
              {t("study.returnReview")}
            </Link>
          </section>
          {import.meta.env.VITE_ACCOUNT_PERSONALIZATION_ENABLED === 'true' && <AnswerDistribution groups={data.groups} window={window}/>}
          {data.groups.length > 0 && (
            <section className="records-page__grouped surface-panel">
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <caption className="text-left font-bold">
                  {t("study.accuracy")}
                </caption>
                <thead>
                  <tr>
                    <th>{t("study.target")}</th>
                    <th>{t("study.count")}</th>
                    <th>{t("study.accuracy")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.groups.map((g) => (
                    <tr key={g.level + g.section}>
                      <td className="py-3">
                        {g.level} · {t("study.sections." + g.section)}
                      </td>
                      <td>{g.answered}</td>
                      <td>
                        {g.answered>0 ? Math.round((g.correct / g.answered) * 100)+'%' : recordsCopy[recordsLanguage(i18n.language)].noAnswers}{" "}
                        {g.answered < 10 && (
                          <small>{t("study.insufficient")}</small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </section>
          )}
          <section className="space-y-3">
            <h2 className="text-xl font-bold">{t("study.history")}</h2>
            {data.sessions.length === 0 && <p>{t("study.empty")}</p>}
            {data.sessions.map((s) => (
              <Link
                className={
                  studyButton + " flex flex-wrap justify-between gap-3"
                }
                key={s.id}
                to={"/study/" + s.id}
              >
                <span>
                  {s.level} ·{" "}
                  {new Date(s.created_at * 1000).toLocaleDateString()}
                </span>
                <span>
                  {s.done}/{s.total} ·{" "}
                  {t(
                    s.status === "completed" ? "study.learned" : s.status==='abandoned'?'study.closeSession':"study.resume",
                  )}
                </span>
              </Link>
            ))}
          </section>
        </>
      )}
      <section className="surface-panel space-y-3 p-4">
        <h2 className="text-xl font-bold">{t("study.allActivity")}</h2>
        <p className="text-sm">{t("study.allActivityHelp")}</p>
        {activity.isError ? (
          <p role="alert">{t("study.error")}</p>
        ) : activity.data ? (
          <p>
            {t("study.learnedMetric")}: {activity.data.totals.completed} ·{" "}
            {t("study.count")}: {activity.data.totals.quiz_answered} ·{" "}
            {t("study.reviewMetric")}: {activity.data.totals.reviews}
          </p>
        ) : (
          <p>{t("study.loading")}</p>
        )}
      </section>
      {import.meta.env.VITE_ACCOUNT_PERSONALIZATION_ENABLED === 'true' && profile.data && <LearningInsights today={date} />}
      <RecordsNotes key={scope} scope={scope} date={date} />
      <Link
        className={studyButton + " inline-flex items-center"}
        to={track === "jlpt-ja" ? "/stats" : "/records?detail=topik-progress"}
      >
        {t("study.legacy")}
      </Link>
    </div>
  );
}

function RecordsNotes({ scope, date }: { scope: string; date: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <section className="space-y-3" aria-label={t("study.memoranda")}>
      <button
        type="button"
        className={studyButton}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => { setOpen(!open); setOpened(true); }}
      >
        {t("study.memoranda")} · {t("study.journal")}
      </button>
      <div id={id} className="space-y-3" hidden={!open}>
        {opened && <RecordsNotesContent scope={scope} date={date} />}
      </div>
    </section>
  );
}

function RecordsNotesContent({ scope, date }: { scope: string; date: string }) {
  const { t } = useTranslation();
  const notes = useQuery({
    queryKey: ["study-notes", scope],
    queryFn: learningApi.notes,
    retry: 1,
  });
  return (
    <>
      <StudyNote key={date} noteScope="day" reference={date} />
      <h2 className="text-xl font-bold">{t("study.memoranda")}</h2>
      {notes.isError && <StudyRequestError error={notes.error} />}
      {notes.data
        ?.filter((n) => n.scope === "content" && n.text)
        .map((n) => (
          <p className="surface-panel whitespace-pre-wrap p-4" key={n.ref}>
            {n.text}
          </p>
        ))}
    </>
  );
}
