import { describe, expect, it } from "vitest";
import {
  PLAYER_NAME_TRANSLATIONS,
  formatLocalizedCommentary,
  getLocalizedCommentaryLabels,
  localizeDismissalText,
  localizePlayerName,
  type LocalizableBallInput,
} from "../src/index.js";

const base = (overrides: Partial<LocalizableBallInput>): LocalizableBallInput => ({
  seq: 1,
  runsBat: 0,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  playerOut: null,
  striker: "Rohit Verma",
  bowler: "Jasprit Desai",
  commentary: "Original English line.",
  ...overrides,
});

describe("Multi-Language Commentary Templates (@krikbuzz/shared)", () => {
  it("returns ball.commentary unchanged for en", () => {
    const ball = base({ runsBat: 4 });
    expect(formatLocalizedCommentary(ball, "en")).toBe("Original English line.");
  });

  it("prefers AI commentaryTranslations when provided", () => {
    const ball = base({
      runsBat: 6,
      commentaryTranslations: {
        hi: "AI हिंदी छक्का!",
        te: "AI తెలుగు సిక్స్!",
      },
    });
    expect(formatLocalizedCommentary(ball, "hi")).toBe("AI हिंदी छक्का!");
    expect(formatLocalizedCommentary(ball, "te")).toBe("AI తెలుగు సిక్స్!");
  });

  it("generates Hindi (Devanagari) and Telugu output for every delivery type", () => {
    const cases: LocalizableBallInput[] = [
      base({ seq: 1, runsBat: 0 }),
      base({ seq: 2, runsBat: 1 }),
      base({ seq: 3, runsBat: 4 }),
      base({ seq: 4, runsBat: 6 }),
      base({ seq: 5, isWicket: true, wicketType: "run_out", playerOut: "Ishaan Nair" }),
      base({ seq: 6, extraType: "wide", extras: 1 }),
      base({ seq: 7, extraType: "noball", extras: 1, runsBat: 2 }),
      base({ seq: 8, extraType: "bye", extras: 1 }),
      base({ seq: 9, extraType: "legbye", extras: 2 }),
    ];

    for (const c of cases) {
      const hi = formatLocalizedCommentary(c, "hi");
      const te = formatLocalizedCommentary(c, "te");
      expect(hi.length).toBeGreaterThan(10);
      expect(te.length).toBeGreaterThan(10);
      // Devanagari block check
      expect(/[\u0900-\u097F]/.test(hi)).toBe(true);
      // Telugu block check
      expect(/[\u0C00-\u0C7F]/.test(te)).toBe(true);
    }

    // Check run-out uses localized playerOut name in Hindi & Telugu
    const wicket = cases[4]!;
    expect(formatLocalizedCommentary(wicket, "hi")).toContain("ईशान नायर");
    expect(formatLocalizedCommentary(wicket, "te")).toContain("ఇషాన్ నాయర్");
  });

  it("localizes player names in commentary and safely falls back for unknown players", () => {
    expect(Object.keys(PLAYER_NAME_TRANSLATIONS).length).toBeGreaterThanOrEqual(22);
    expect(localizePlayerName("Rohit Verma", "en")).toBe("Rohit Verma");
    expect(localizePlayerName("Rohit Verma", "hi")).toBe("रोहित वर्मा");
    expect(localizePlayerName("Rohit Verma", "te")).toBe("రోహిత్ వర్మ");
    expect(localizePlayerName("Custom Batter", "hi")).toBe("Custom Batter");
    expect(localizePlayerName("Custom Batter", "te")).toBe("Custom Batter");

    const sixBall = base({ seq: 10, runsBat: 6, striker: "Surya Iyer", bowler: "Umran Malik" });
    expect(formatLocalizedCommentary(sixBall, "hi")).toContain("सूर्या अय्यर");
    expect(formatLocalizedCommentary(sixBall, "te")).toContain("సూర్య అయ్యర్");
  });

  it("localizes End-of-Over labels and all cricket dismissal texts in Hindi & Telugu", () => {
    const hiLabels = getLocalizedCommentaryLabels("hi");
    const teLabels = getLocalizedCommentaryLabels("te");
    expect(hiLabels.endOfOver(3)).toBe("ओवर 3 समाप्त");
    expect(teLabels.endOfOver(3)).toBe("ఓవర్ 3 ముగిసింది");
    expect(hiLabels.wicketPill).toBe("विकेट");
    expect(teLabels.wicketPill).toBe("వికెట్");

    expect(localizeDismissalText("c Rohit Verma b Jasprit Desai", "hi")).toBe(
      "कैच रोहित वर्मा गेंद जसप्रीत देसाई",
    );
    expect(localizeDismissalText("run out (Ishaan Nair)", "te")).toBe(
      "రన్ అవుట్ (ఇషాన్ నాయర్)",
    );
    expect(localizeDismissalText("lbw b Umran Malik", "hi")).toBe(
      "LBW बोल्ड उमरान मलिक",
    );
    expect(localizeDismissalText("st †KL Sharma b Yuzvendra Rawat", "te")).toBe(
      "స్టంప్ †కెఎల్ శర్మ బౌలింగ్ యుజ్వేంద్ర రావత్",
    );
    expect(localizeDismissalText("b Bhuvneshwar Das", "hi")).toBe(
      "बोल्ड भुवनेश्वर दास",
    );
  });
});
