import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { api } from "../../lib/api";
import { learningApi } from "../../lib/learning-experience";
import { useSettingsStore } from "../../stores/settings-store";
import LearningRecords from "../LearningRecords";

vi.mock("../../hooks/useLearningProfile", () => ({
  useLearningProfile: () => ({ data: { timezone: "Asia/Seoul" } }),
}));
vi.mock("../../hooks/useLearningActivity", () => ({
  useLearningActivitySummary: () => ({ data: { totals: { completed: 0, quiz_answered: 0, reviews: 0 } } }),
}));

it("shows the guided summary before fetching notes or insights, and resets notes on track change", async () => {
  vi.stubEnv("VITE_ACCOUNT_PERSONALIZATION_ENABLED", "true");
  const originalTrack = useSettingsStore.getState().learningTrack;
  const originalLanguage = i18n.language;
  useSettingsStore.setState({ learningTrack: "jlpt-ja" });
  await i18n.changeLanguage("ko");
  const get = vi.spyOn(api, "get");
  const records = vi.spyOn(learningApi, "records").mockResolvedValue({
    window: "7d", days: [], groups: [], sessions: [], next_review_at: null,
    totals: { first_answers: 0, first_correct: 0, retry_answers: 0, retry_correct: 0, learned: 0, reviews: 0, active_ms: 0 },
  });
  vi.spyOn(learningApi, "motivation").mockResolvedValue({ streak: 0, longest_streak: 0, xp: 0, level: 1, due_count: 0, badges: [] });
  const notes = vi.spyOn(learningApi, "notes").mockResolvedValue([{ scope: "content", ref: "sample", text: "테스트에 저장한 메모", revision: 1 }]);
  const client = new QueryClient();
  try {
    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <LearningRecords />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nextProvider>,
    );
    expect(await screen.findByRole("heading", { name: i18n.t("study.nextReview") })).toBeVisible();
    expect(records).toHaveBeenCalledWith("7d");
    expect(notes).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    const disclosure = screen.getByRole("button", { name: /개인 암기장/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(disclosure);
    expect(await screen.findByText("테스트에 저장한 메모")).toBeVisible();
    expect(notes).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
    fireEvent.click(disclosure);
    expect(screen.getByText("테스트에 저장한 메모")).not.toBeVisible();
    fireEvent.click(disclosure);
    expect(screen.getByText("테스트에 저장한 메모")).toBeVisible();
    expect(notes).toHaveBeenCalledTimes(1);
    act(() => useSettingsStore.setState({ learningTrack: "topik-ko" }));
    expect(screen.queryByText("테스트에 저장한 메모")).toBeNull();
    expect(screen.getByRole("button", { name: /개인 암기장/ })).toHaveAttribute("aria-expanded", "false");
    expect(notes).toHaveBeenCalledTimes(1);
  } finally {
    cleanup();
    client.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    useSettingsStore.setState({ learningTrack: originalTrack });
    await i18n.changeLanguage(originalLanguage);
  }
});
