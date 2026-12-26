import type { ExtraType } from "./schemas.js";

export type CommentaryLang = "en" | "hi" | "te";

export interface CommentaryTranslations {
  hi?: string;
  te?: string;
}

export interface LocalizableBallInput {
  seq: number;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  playerOut: string | null;
  striker: string;
  nonStriker?: string;
  bowler: string;
  commentary: string;
  commentaryTranslations?: CommentaryTranslations;
}

/**
 * Natural broadcast-style player name translations for all Playing XI + Bench
 * players across Team A and Team B in Hindi (Devanagari) and Telugu script.
 */
export const PLAYER_NAME_TRANSLATIONS: Record<
  string,
  { hi: string; te: string }
> = {
  // Team A — Playing XI
  "Rohit Verma": { hi: "रोहित वर्मा", te: "రోహిత్ వర్మ" },
  "Ishaan Nair": { hi: "ईशान नायर", te: "ఇషాన్ నాయర్" },
  "Virat Menon": { hi: "विराट मेनन", te: "విరాట్ మీనన్" },
  "Surya Iyer": { hi: "सूर्या अय्यर", te: "సూర్య అయ్యర్" },
  "Hardik Rao": { hi: "हार्दिक राव", te: "హార్దిక్ రావు" },
  "Rishabh Jain": { hi: "ऋषभ जैन", te: "రిషబ్ జైన్" },
  "Ravindra Gill": { hi: "रवींद्र गिल", te: "రవీంద్ర గిల్" },
  "Axar Kulkarni": { hi: "अक्षर कुलकर्णी", te: "అక్షర్ కులకర్ణి" },
  "Shardul Joshi": { hi: "शार्दुल जोशी", te: "శార్దూల్ జోషి" },
  "Jasprit Desai": { hi: "जसप्रीत देसाई", te: "జస్‌ప్రీత్ దేశాయ్" },
  "Arshdeep Sethi": { hi: "अर्शदीप सेठी", te: "అర్ష్‌దీప్ సేథీ" },
  // Team A — Bench
  "Prithvi Rao": { hi: "पृथ्वी राव", te: "పృథ్వీ రావు" },
  "Tilak Varma": { hi: "तिलक वर्मा", te: "తిలక్ వర్మ" },
  "Dhruv Jurel": { hi: "ध्रुव जुरेल", te: "ధ్రువ్ జురెల్" },
  "Avesh Khan": { hi: "आवेश खान", te: "ఆవేశ్ ఖాన్" },

  // Team B — Playing XI
  "Shubman Kapoor": { hi: "शुभमन कपूर", te: "శుభ్‌మన్ కపూర్" },
  "KL Sharma": { hi: "केएल शर्मा", te: "కెఎల్ శర్మ" },
  "Shreyas Patil": { hi: "श्रेयस पाटिल", te: "శ్రేయస్ పాటిల్" },
  "Rinku Bose": { hi: "रिंकू बोस", te: "రింకు బోస్" },
  "Sanju Reddy": { hi: "संजू रेड्डी", te: "సంజు రెడ్డి" },
  "Krunal Bhat": { hi: "क्रुणाल भट", te: "కృనాల్ భట్" },
  "Deepak Chahal": { hi: "दीपक चहल", te: "దీపక్ చాహల్" },
  "Bhuvneshwar Das": { hi: "भुवनेश्वर दास", te: "భువనేశ్వర్ దాస్" },
  "Mohammed Siraj": { hi: "मोहम्मद सिराज", te: "మహమ్మద్ సిరాజ్" },
  "Yuzvendra Rawat": { hi: "युजवेंद्र रावत", te: "యుజ్వేంద్ర రావత్" },
  "Umran Malik": { hi: "उमरान मलिक", te: "ఉమ్రాన్ మాలిక్" },
  // Team B — Bench
  "Devdutt Nair": { hi: "देवदत्त नायर", te: "దేవదత్ నాయర్" },
  "Washington Sundar": { hi: "वाशिंगटन सुंदर", te: "వాషింగ్టన్ సుందర్" },
  "Jitesh Sharma": { hi: "जितेश शर्मा", te: "జితేష్ శర్మ" },
  "Mukesh Kumar": { hi: "मुकेश कुमार", te: "ముఖేష్ కుమార్" },
  "Harshit Rana": { hi: "हर्षित राणा", te: "హర్షిత్ రాణా" },
};

export function localizePlayerName(name: string, lang: CommentaryLang): string {
  if (lang === "en") return name;
  return PLAYER_NAME_TRANSLATIONS[name]?.[lang] ?? name;
}

export interface CommentaryUiLabels {
  endOfOver: (overNumber: number) => string;
  runsLabel: (count: number) => string;
  wicketsLabel: (count: number) => string;
  bowlerLabel: string;
  wicketPill: string;
  toLabel: string;
}

export function getLocalizedCommentaryLabels(
  lang: CommentaryLang,
): CommentaryUiLabels {
  if (lang === "hi") {
    return {
      endOfOver: (n) => `ओवर ${n} समाप्त`,
      runsLabel: () => "रन",
      wicketsLabel: () => "विकेट",
      bowlerLabel: "गेंदबाज़:",
      wicketPill: "विकेट",
      toLabel: "से",
    };
  }
  if (lang === "te") {
    return {
      endOfOver: (n) => `ఓవర్ ${n} ముగిసింది`,
      runsLabel: (c) => (c === 1 ? "పరుగు" : "పరుగులు"),
      wicketsLabel: () => "వికెట్",
      bowlerLabel: "బౌలర్:",
      wicketPill: "వికెట్",
      toLabel: "టు",
    };
  }
  return {
    endOfOver: (n) => `End of Over ${n}`,
    runsLabel: (c) => (c === 1 ? "run" : "runs"),
    wicketsLabel: (c) => (c === 1 ? "wkt" : "wkts"),
    bowlerLabel: "Bowler:",
    wicketPill: "Wicket",
    toLabel: "to",
  };
}

/**
 * Localizes an English cricket dismissal string (e.g., `c Fielder b Bowler`,
 * `c & b Bowler`, `run out (Fielder)`, `st †Keeper b Bowler`, `lbw b Bowler`,
 * `b Bowler`, `hit wicket b Bowler`, `retired hurt`) into Hindi/Telugu with
 * localized player names.
 */
export function localizeDismissalText(
  englishDismissal: string,
  lang: CommentaryLang,
): string {
  if (lang === "en") return englishDismissal;
  const trimmed = englishDismissal.trim();

  // c & b <Bowler>
  const cb = trimmed.match(/^c\s*&\s*b\s+(.+)$/i);
  if (cb?.[1]) {
    const bowler = localizePlayerName(cb[1].trim(), lang);
    return lang === "hi"
      ? `कैच और बोल्ड ${bowler}`
      : `క్యాచ్ & బౌల్డ్ ${bowler}`;
  }

  // c <Fielder> b <Bowler>
  const caught = trimmed.match(/^c\s+(.+?)\s+b\s+(.+)$/i);
  if (caught?.[1] && caught[2]) {
    const fielder = localizePlayerName(caught[1].trim(), lang);
    const bowler = localizePlayerName(caught[2].trim(), lang);
    return lang === "hi"
      ? `कैच ${fielder} गेंद ${bowler}`
      : `క్యాచ్ ${fielder} బౌలింగ్ ${bowler}`;
  }

  // st †<Keeper> b <Bowler>
  const stumped = trimmed.match(/^st\s+†?(.+?)\s+b\s+(.+)$/i);
  if (stumped?.[1] && stumped[2]) {
    const keeper = localizePlayerName(stumped[1].trim(), lang);
    const bowler = localizePlayerName(stumped[2].trim(), lang);
    return lang === "hi"
      ? `स्टंप †${keeper} गेंद ${bowler}`
      : `స్టంప్ †${keeper} బౌలింగ్ ${bowler}`;
  }

  // lbw b <Bowler>
  const lbw = trimmed.match(/^lbw\s+b\s+(.+)$/i);
  if (lbw?.[1]) {
    const bowler = localizePlayerName(lbw[1].trim(), lang);
    return lang === "hi"
      ? `LBW बोल्ड ${bowler}`
      : `LBW బౌల్డ్ ${bowler}`;
  }

  // hit wicket b <Bowler>
  const hitWkt = trimmed.match(/^hit\s+wicket\s+b\s+(.+)$/i);
  if (hitWkt?.[1]) {
    const bowler = localizePlayerName(hitWkt[1].trim(), lang);
    return lang === "hi"
      ? `हिट विकेट बोल्ड ${bowler}`
      : `హిట్ వికెట్ బౌల్డ్ ${bowler}`;
  }

  // b <Bowler>
  const bowled = trimmed.match(/^b\s+(.+)$/i);
  if (bowled?.[1]) {
    const bowler = localizePlayerName(bowled[1].trim(), lang);
    return lang === "hi" ? `बोल्ड ${bowler}` : `బౌల్డ్ ${bowler}`;
  }

  // run out (<Fielder>)
  const runOutFielder = trimmed.match(/^run\s+out\s*\((.+?)\)$/i);
  if (runOutFielder?.[1]) {
    const fielder = localizePlayerName(runOutFielder[1].trim(), lang);
    return lang === "hi" ? `रन आउट (${fielder})` : `రన్ అవుట్ (${fielder})`;
  }

  if (/^run\s+out$/i.test(trimmed)) {
    return lang === "hi" ? "रन आउट" : "రన్ అవుట్";
  }

  if (/^retired\s+hurt$/i.test(trimmed)) {
    return lang === "hi" ? "रिटायर्ड हर्ट" : "రిటైర్డ్ హర్ట్";
  }

  return trimmed;
}

const pick = <T,>(items: readonly T[], seed: number): T =>
  items[Math.abs(Math.floor(seed)) % items.length]!;

function formatHindiDismissal(wicketType: string | null): string {
  if (!wicketType) return "आउट";
  const norm = wicketType.toLowerCase().replace(/[\s-]/g, "_");
  switch (norm) {
    case "bowled":
      return "क्लीन बोल्ड";
    case "lbw":
      return "LBW आउट";
    case "caught":
      return "कैच आउट";
    case "run_out":
    case "runout":
      return "रन आउट";
    case "stumped":
      return "स्टंप आउट";
    case "hit_wicket":
      return "हिट विकेट";
    default:
      return "आउट";
  }
}

function formatTeluguDismissal(wicketType: string | null): string {
  if (!wicketType) return "అవుట్";
  const norm = wicketType.toLowerCase().replace(/[\s-]/g, "_");
  switch (norm) {
    case "bowled":
      return "క్లీన్ బౌల్డ్";
    case "lbw":
      return "LBW అవుట్";
    case "caught":
      return "క్యాచ్ అవుట్";
    case "run_out":
    case "runout":
      return "రన్ అవుట్";
    case "stumped":
      return "స్టంప్ అవుట్";
    case "hit_wicket":
      return "హిట్ వికెట్";
    default:
      return "అవుట్";
  }
}

/**
 * Pure, zero-cost deterministic localized commentary generator for EN / HI / TE.
 * Uses `ball.seq` to rotate through natural broadcast-style phrasing variants.
 */
export function formatLocalizedCommentary(
  ball: LocalizableBallInput,
  lang: CommentaryLang,
): string {
  if (lang === "en") {
    return ball.commentary;
  }

  // Prefer single-call AI translation when available for this ball.
  const aiLine = ball.commentaryTranslations?.[lang];
  if (aiLine && aiLine.trim().length > 0) {
    return aiLine;
  }

  const { seq, runsBat, extras, extraType, isWicket, wicketType } = ball;
  const bowler = localizePlayerName(ball.bowler, lang);
  const striker = localizePlayerName(ball.striker, lang);
  const dismissed = localizePlayerName(ball.playerOut ?? ball.striker, lang);

  if (lang === "hi") {
    if (isWicket) {
      const how = formatHindiDismissal(wicketType);
      return pick(
        [
          `विकेट! ${bowler} की शानदार गेंद — ${dismissed} ${how}!`,
          `बड़ा झटका! ${dismissed} ${how} होकर पवेलियन लौटते हुए।`,
          `आउट! ${bowler} ने दिलाई अहम सफलता, ${dismissed} ${how}।`,
        ],
        seq,
      );
    }
    if (extraType === "wide") {
      return pick(
        [
          `${bowler} की वाइड गेंद, लाइन से भटके (${extras} अतिरिक्त रन)।`,
          `वाइड का इशारा! ${extras} अतिरिक्त रन बल्लेबाज़ी टीम के खाते में।`,
        ],
        seq,
      );
    }
    if (extraType === "noball") {
      return pick(
        [
          `नो-बॉल! ${bowler} से ओवरस्टेप, अब फ्री-हिट का मौका${runsBat > 0 ? ` (${runsBat} रन बल्ले से)` : ""}।`,
          `${bowler} ने डाली नो-बॉल! ${extras} एक्स्ट्रा${runsBat > 0 ? ` और ${runsBat} रन` : ""}, फ्री-हिट तैयार।`,
        ],
        seq,
      );
    }
    if (extraType === "bye") {
      return pick(
        [
          `${striker} चूक गए, लेकिन बाई के रूप में ${extras} रन मिल गए।`,
          `बल्ले से संपर्क नहीं, विकेटकीपर के पीछे से ${extras} बाई रन।`,
        ],
        seq,
      );
    }
    if (extraType === "legbye") {
      return pick(
        [
          `पैड से लगी गेंद, तेज़ी से ${extras} लेग-बाई रन पूरा।`,
          `${striker} के पैड पर लगकर गेंद गैप में, ${extras} लेग-बाई रन।`,
        ],
        seq,
      );
    }
    if (runsBat === 6) {
      return pick(
        [
          `छक्का! ${striker} ने ${bowler} की गेंद को सीधे बाउंड्री के पार भेज दिया!`,
          `शानदार छक्का! ${striker} का दमदार शॉट, गेंद दर्शकों के बीच!`,
          `ऊंचा और दूर! ${striker} के बल्ले से निकला ज़बरदस्त छक्का!`,
        ],
        seq,
      );
    }
    if (runsBat === 4) {
      return pick(
        [
          `चौका! ${striker} का करारा शॉट और गेंद गोली की रफ़्तार से सीमा रेखा पार!`,
          `शानदार टाइमिंग! ${bowler} की गेंद पर ${striker} ने जड़ा चार रन।`,
          `गैप में खेल दिया और चार रन! ${striker} शानदार लय में।`,
        ],
        seq,
      );
    }
    if (runsBat === 0) {
      return pick(
        [
          `डॉट बॉल। ${bowler} ने ${striker} को बिल्कुल बांधकर रखा।`,
          `कोई रन नहीं। ${bowler} की सटीक लाइन और लेंथ।`,
          `अच्छी गेंदबाज़ी! ${striker} ने संभलकर खेला, कोई रन नहीं।`,
        ],
        seq,
      );
    }
    return pick(
      [
        `${striker} ने ${bowler} की गेंद पर समझदारी से ${runsBat} रन लिए।`,
        `गैप में धकेलकर ${runsBat} रन, स्ट्राइक रोटेशन जारी।`,
        `${striker} के बल्ले से ${runsBat} रन, बढ़िया रनिंग बिटवीन द विकेट्स।`,
      ],
      seq,
    );
  }

  // Telugu (te)
  if (isWicket) {
    const how = formatTeluguDismissal(wicketType);
    return pick(
      [
        `వికెట్! ${bowler} అద్భుత బంతి — ${dismissed} ${how}!`,
        `పెద్ద దెబ్బ! ${dismissed} ${how} అయ్యారు, ${bowler}కు కీలక వికెట్.`,
        `అవుట్! ${bowler} మ్యాచ్‌ను మలుపు తిప్పే వికెట్ తీశాడు — ${dismissed} ${how}!`,
      ],
      seq,
    );
  }
  if (extraType === "wide") {
    return pick(
      [
        `${bowler} వైడ్ బంతి వేశాడు (${extras} అదనపు పరుగులు).`,
        `వైడ్ సిగ్నల్! బ్యాటింగ్ జట్టుకు ${extras} ఎక్స్‌ట్రా పరుగులు.`,
      ],
      seq,
    );
  }
  if (extraType === "noball") {
    return pick(
      [
        `నో-బాల్! ${bowler} ఓవర్‌స్టెప్ చేశాడు, ఇప్పుడు ఫ్రీ-హిట్${runsBat > 0 ? ` (బ్యాట్‌పై ${runsBat} పరుగులు)` : ""}.`,
        `${bowler} నుండి నో-బాల్! ${extras} ఎక్స్‌ట్రా${runsBat > 0 ? ` + ${runsBat} పరుగులు` : ""}, ఫ్రీ-హిట్ సిద్ధం.`,
      ],
      seq,
    );
  }
  if (extraType === "bye") {
    return pick(
      [
        `${striker} మిస్ అయ్యారు, కానీ బై రూపంలో ${extras} పరుగులు వచ్చాయి.`,
        `బ్యాట్‌కు తగలలేదు, ${extras} బై పరుగులు పూర్తి.`,
      ],
      seq,
    );
  }
  if (extraType === "legbye") {
    return pick(
      [
        `ప్యాడ్‌కు తగిలి గ్యాప్‌లోకి, ${extras} లెగ్-బై పరుగులు.`,
        `${striker} ప్యాడ్‌పై తగిలిన బంతితో ${extras} లెగ్-బై పరుగులు.`,
      ],
      seq,
    );
  }
  if (runsBat === 6) {
    return pick(
      [
        `సిక్స్! ${striker} ${bowler} బంతిని నేరుగా బౌండరీ అవతలికి పంపించాడు!`,
        `భారీ సిక్సర్! ${striker} అద్భుతమైన షాట్, బంతి గ్యాలరీలోకి!`,
        `అదుర్స్! ${striker} బ్యాట్ నుండి పవర్‌ఫుల్ సిక్స్!`,
      ],
      seq,
    );
  }
  if (runsBat === 4) {
    return pick(
      [
        `ఫోర్! ${striker} క్లాసిక్ షాట్, బంతి వేగంగా బౌండరీ దాటింది!`,
        `అద్భుత టైమింగ్! ${bowler} బంతిపై ${striker} నాలుగు పరుగులు రాబట్టాడు.`,
        `గ్యాప్‌లో కొట్టి ఫోర్! ${striker} మంచి ఫామ్‌లో ఉన్నాడు.`,
      ],
      seq,
    );
  }
  if (runsBat === 0) {
    return pick(
      [
        `డాట్ బాల్. ${bowler} ${striker}ను కట్టడి చేశాడు.`,
        `పరుగు లేదు. ${bowler} ఖచ్చితమైన లైన్ అండ్ లెంత్.`,
        `మంచి బౌలింగ్! ${striker} జాగ్రత్తగా ఆడాడు, డాట్ బాల్.`,
      ],
      seq,
    );
  }
  return pick(
    [
      `${striker} ${bowler} బంతిపై ${runsBat} పరుగులు తీశాడు.`,
      `గ్యాప్‌లో ఆడి ${runsBat} పరుగులు, మంచి స్ట్రైక్ రొటేషన్.`,
      `${striker} బ్యాట్ నుండి ${runsBat} పరుగులు, వేగంగా పరుగెత్తారు.`,
    ],
    seq,
  );
}
