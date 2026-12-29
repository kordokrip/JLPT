import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LearningLessonCatalog, LearningProfile, StudySession } from "@nihongo-n3/shared";
import i18n from "../../i18n";
import { learningApi, readStudyLocal, writeStudyLocal } from "../../lib/learning-experience";
import { localUserIdFor } from "../../lib/db";
import { useAuthStore } from "../../stores/auth-store";
import { useSettingsStore } from "../../stores/settings-store";
import { useUiStore } from "../../stores/ui-store";
import { LearningMap } from "./LearningMap";

const profile: LearningProfile = {
  learning_track: "jlpt-ja", target_level: "N3", instruction_language: "ko",
  daily_minutes: 20, timezone: "Asia/Seoul", configured: true,
};
const catalog: LearningLessonCatalog = {
  level: "N3", next_lesson_id: "lesson-1",
  lessons: [{ id: "lesson-1", version: "v1", title: "실제 레슨 제목", ordinal: 1, completed: false, active_session_id: null }],
};
const session = (id = "accepted-session"): StudySession => ({
  id, learning_track: "jlpt-ja", level: "N3", daily_minutes: 5, mode: "quick",
  lesson_id: "lesson-1", lesson_version: "v1", status: "active",
  created_at: 1, updated_at: 1, notices: [], steps: [],
});
const motivation = (due_count: number) => ({ streak: 0, longest_streak: 0, xp: 0, level: 1, due_count, badges: [] });
const clients: QueryClient[] = [];

function setAccount(id: string) {
  useAuthStore.setState({
    status: "authenticated",
    user: { id, email: `${id}@example.test`, display_name: "Map fixture", role: "user", learning_track: "jlpt-ja" },
  });
}
function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
function mount(mapProfile: LearningProfile = profile, prepare?: (client: QueryClient) => void, combined = false) {
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, retryDelay: 0 }, mutations: { retry: false },
  } });
  clients.push(client);
  prepare?.(client);
  const view = render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/"]}>
            <LearningMap combined={combined} profile={mapProfile} onSetup={vi.fn()} />
            <Location />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>
    </StrictMode>,
  );
  return { ...view, client };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  onlineManager.setOnline(true);
  useUiStore.setState({ isOnline: true });
  setAccount("account-a");
  useSettingsStore.setState({ learningTrack: "jlpt-ja", language: "ko" });
  await i18n.changeLanguage("ko");
  vi.spyOn(learningApi, "current").mockResolvedValue(null);
  vi.spyOn(learningApi, "lessons").mockResolvedValue(catalog);
  vi.spyOn(learningApi, "motivation").mockResolvedValue(motivation(0));
  vi.spyOn(learningApi, "start").mockResolvedValue(session());
  vi.spyOn(learningApi, "status").mockResolvedValue({ ...session(), status: "abandoned" });
});
it("uses one overview for progress and a reviewed practice recommendation", async () => {
  const overview = vi.spyOn(learningApi, "overview").mockResolvedValue({
    profile, current:null, today_active_ms:180000,
    motivation: { ...motivation(0), rules: { xp_scope:"guided-sessions", daily_cap:100, cap_scope:"track-local-day",level_step:100 } },
    focus:{lesson_id:"lesson-2", attempts:12, misses:3},
    catalog:{...catalog,lessons:[...catalog.lessons,{...catalog.lessons[0]!,id:"lesson-2",ordinal:2,title:"다른 상황"}]},
  });
  mount(profile, undefined, true);
  const button = await screen.findByRole("button", {name:"다시 연습하기"});
  expect(screen.getByRole("progressbar").getAttribute("value")).toBe("3");
  expect(screen.getByText(/첫 응답 12건/)).toBeTruthy();
  expect(overview).toHaveBeenCalledTimes(1);
  for (const fn of [learningApi.current, learningApi.motivation, learningApi.lessons]) expect(fn).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(learningApi.start).toHaveBeenCalledWith(expect.any(String),"quick","lesson-2"));
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  onlineManager.setOnline(true);
  useUiStore.setState({ isOnline: true });
});

it("keeps daily start disabled until the initial lesson layout has settled", async () => {
  let resolve!: (value: LearningLessonCatalog) => void;
  vi.mocked(learningApi.lessons).mockImplementation(() => new Promise((done) => { resolve = done; }));
  mount(profile, (client) => client.setQueryData(["study-current", localUserIdFor("account-a", "jlpt-ja")], null));
  const daily = screen.getByRole("button", { name: "20분 공부 시작" });
  expect(daily).toBeDisabled();
  fireEvent.click(daily);
  expect(learningApi.start).not.toHaveBeenCalled();
  await act(async () => { resolve(catalog); });
  await waitFor(() => expect(daily).toBeEnabled());
  fireEvent.click(daily);
  await waitFor(() => expect(learningApi.start).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId("location")).toHaveTextContent("/study/accepted-session");
});

it("reacts immediately to offline state without creating a new session", async () => {
  mount();
  await screen.findByRole('button', { name: '다음 레슨 시작' });
  act(() => { useUiStore.setState({ isOnline: false }); });
  expect(screen.queryByRole('button', { name: '다음 레슨 시작' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '20분 공부 시작' })).toBeDisabled();
  expect(learningApi.start).not.toHaveBeenCalled();
});

it("restores a scoped current session on a cold offline home without sending a start", async () => {
  const saved = { ...session("offline-session"), status: "paused" as const };
  writeStudyLocal(localUserIdFor("account-a", "jlpt-ja"), "current", saved);
  onlineManager.setOnline(false);
  useUiStore.setState({ isOnline: false });
  mount();
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "이어서 공부" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/study/offline-session");
  expect(learningApi.start).not.toHaveBeenCalled();
  expect(learningApi.current).not.toHaveBeenCalled();
});

it.each([false, true])("keeps generic quick learning available with completed catalog=%s", async (completed) => {
  vi.mocked(learningApi.lessons).mockResolvedValue({ level: "N3", next_lesson_id: null, lessons: completed ? catalog.lessons.map(lesson => ({ ...lesson, completed: true })) : [] });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "3~5분 빠르게 시작" }));
  await waitFor(() => expect(learningApi.start).toHaveBeenCalledExactlyOnceWith(expect.any(String), "quick", undefined));
});

it("persists only the accepted current response and clears it when the server reports none", async () => {
  const key = localUserIdFor("account-a", "jlpt-ja");
  vi.mocked(learningApi.current).mockResolvedValue(session("saved-current"));
  const { client } = mount();
  await waitFor(() => expect(readStudyLocal<StudySession>(key, "current")?.id).toBe("saved-current"));
  vi.mocked(learningApi.current).mockResolvedValue(null);
  await act(async () => { await client.refetchQueries({ queryKey: ["study-current", key] }); });
  await waitFor(() => expect(readStudyLocal(key, "current")).toBeNull());
});

it("does not restore an offline completed session or another account's saved current", async () => {
  const key = localUserIdFor("account-a", "jlpt-ja");
  writeStudyLocal(key, "current", session("finished"));
  writeStudyLocal(key, "session:finished", { ...session("finished"), status: "completed" });
  writeStudyLocal(localUserIdFor("account-b", "jlpt-ja"), "current", session("private-b"));
  onlineManager.setOnline(false);
  useUiStore.setState({ isOnline: false });
  mount();
  expect(screen.queryByRole("button", { name: "이어서 공부" })).not.toBeInTheDocument();
  expect(learningApi.start).not.toHaveBeenCalled();
});

it("navigates after an accepted start under StrictMode's effect cleanup and setup", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "다음 레슨 시작" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/study/accepted-session"));
  expect(learningApi.start).toHaveBeenCalledExactlyOnceWith(expect.any(String), "quick", "lesson-1");
});

it("does not navigate when a previous account's in-flight start resolves", async () => {
  let resolve!: (value: StudySession) => void;
  vi.mocked(learningApi.start).mockImplementation(() => new Promise((done) => { resolve = done; }));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "다음 레슨 시작" }));
  await waitFor(() => expect(learningApi.start).toHaveBeenCalledTimes(1));
  await act(async () => { setAccount("account-b"); });
  await act(async () => { resolve(session("account-a-session")); });
  expect(screen.getByTestId("location").textContent).toBe("/");
});

it.each([
  ["jlpt-ja", "/review", "N3"],
  ["topik-ko", "/track/topik-ko/review", "3"],
] as const)("routes %s due reviews ahead of the catalog without starting a lesson", async (track, to, level) => {
  useSettingsStore.setState({ learningTrack: track });
  useAuthStore.setState({ user: { ...useAuthStore.getState().user!, learning_track: track } });
  vi.mocked(learningApi.lessons).mockResolvedValue({ ...catalog, level });
  vi.mocked(learningApi.motivation).mockResolvedValue(motivation(3));
  mount({ ...profile, learning_track: track, target_level: level });
  const review = await screen.findByRole("link", { name: "복습하기" });
  expect(review).toHaveAttribute("href", to);
  expect(screen.queryByRole("button", { name: "다음 레슨 시작" })).not.toBeInTheDocument();
  fireEvent.click(review);
  expect(screen.getByTestId("location").textContent).toBe(to);
  expect(learningApi.start).not.toHaveBeenCalled();
});

it("resumes the current session ahead of due reviews even when the catalog is empty", async () => {
  vi.mocked(learningApi.current).mockResolvedValue({ ...session("paused-session"), status: "paused" });
  vi.mocked(learningApi.lessons).mockResolvedValue({ level: "N3", lessons: [], next_lesson_id: null });
  vi.mocked(learningApi.motivation).mockResolvedValue(motivation(4));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "이어서 공부" }));
  expect(screen.getByTestId("location").textContent).toBe("/study/paused-session");
  expect(screen.queryByRole("link", { name: "복습하기" })).not.toBeInTheDocument();
  expect(learningApi.start).not.toHaveBeenCalled();
});

it("shows an active-session dialog once, and lets the learner dismiss it with Escape", async () => {
  vi.mocked(learningApi.current).mockResolvedValue(session("notice-session"));
  mount();
  const dialog = await screen.findByRole("dialog", { name: "진행 중인 학습" });
  expect(dialog.parentElement?.parentElement).toBe(document.body);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "이어서 공부" })).toBeVisible();
});

it("does not automatically reopen a dismissed active-session dialog after remount", async () => {
  vi.mocked(learningApi.current).mockResolvedValue(session("remembered-session"));
  const first = mount();
  fireEvent.click(await screen.findByRole("button", { name: "나중에" }));
  first.unmount();
  mount();
  await screen.findByRole("button", { name: "이어서 공부" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("remembers confirmation to resume so the same session does not reopen the dialog", async () => {
  vi.mocked(learningApi.current).mockResolvedValue(session("resumed-session"));
  const first = mount();
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "이어서 공부" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/study/resumed-session");
  first.unmount();
  mount();
  await screen.findByRole("button", { name: "이어서 공부" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows the dialog for a new active session and keeps dismissal isolated by track", async () => {
  vi.mocked(learningApi.current).mockResolvedValue(session("first-session"));
  const first = mount();
  fireEvent.click(await screen.findByRole("button", { name: "나중에" }));
  first.unmount();

  vi.mocked(learningApi.current).mockResolvedValue(session("new-session"));
  const second = mount();
  expect(await screen.findByRole("dialog", { name: "진행 중인 학습" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "나중에" }));
  second.unmount();

  useSettingsStore.setState({ learningTrack: "topik-ko" });
  useAuthStore.setState({ user: { ...useAuthStore.getState().user!, learning_track: "topik-ko" } });
  vi.mocked(learningApi.current).mockResolvedValue({ ...session("first-session"), learning_track: "topik-ko", level: "3" });
  vi.mocked(learningApi.lessons).mockResolvedValue({ ...catalog, level: "3" });
  mount({ ...profile, learning_track: "topik-ko", target_level: "3" });
  expect(await screen.findByRole("dialog", { name: "진행 중인 학습" })).toBeVisible();
});

it("cleans up the active-session dialog when its scope changes", async () => {
  vi.mocked(learningApi.current).mockImplementation(async () =>
    useSettingsStore.getState().learningTrack === "jlpt-ja" ? session("scope-session") : null,
  );
  mount();
  await screen.findByRole("dialog", { name: "진행 중인 학습" });
  act(() => { useSettingsStore.setState({ learningTrack: "topik-ko" }); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.body.style.overflow).toBe("");
});

it("opens the resume dialog when selecting a lesson while a dismissed session remains active", async () => {
  vi.mocked(learningApi.current).mockResolvedValue(session("select-session"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "나중에" }));
  const lesson = screen.getByRole("button", { name: "실제 레슨 제목: 현재 위치" });
  lesson.focus();
  fireEvent.click(lesson);
  expect(await screen.findByRole("dialog", { name: "진행 중인 학습" })).toBeVisible();
  expect(learningApi.start).not.toHaveBeenCalled();
  fireEvent.mouseDown(screen.getByRole("dialog").parentElement!);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(lesson);
});

it.each(["start", "close"] as const)("rejects a paused %s mutation after the account changes before execution", async (operation) => {
  if (operation === "close") {
    vi.mocked(learningApi.current).mockImplementation(async () => {
      if (useAuthStore.getState().user?.id === "account-a")
        throw Object.assign(new Error("Lesson withdrawn"), { status: 410 });
      return null;
    });
  }
  const { client } = mount();
  const button = await screen.findByRole("button", { name: operation === "start" ? "다음 레슨 시작" : "세션 닫기" });
  // Simulate connectivity changing after the button rendered but before the
  // mutation executes. TanStack pauses the request independently of the DOM.
  act(() => { onlineManager.setOnline(false); });
  fireEvent.click(button);
  await waitFor(() => expect(client.getMutationCache().getAll().some((mutation) => mutation.state.isPaused)).toBe(true));
  await act(async () => { setAccount("account-b"); });
  await act(async () => {
    onlineManager.setOnline(true);
    await client.resumePausedMutations();
  });
  await waitFor(() => expect(client.getMutationCache().getAll().some((mutation) => mutation.state.status === "error")).toBe(true));
  expect(learningApi.start).not.toHaveBeenCalled();
  expect(learningApi.status).not.toHaveBeenCalled();
  expect(screen.getByTestId("location").textContent).toBe("/");
});
