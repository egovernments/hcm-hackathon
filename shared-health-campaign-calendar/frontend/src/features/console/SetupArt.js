/**
 * The pictures beside each first-sign-in step (design prototype Questions.tsx and Language.tsx, unDraw style).
 * Decorative only: every picture is hidden from assistive tech, and its words come from the step's answers or
 * from messages. They react to the answers: the chosen language, the name, the logo, the country.
 */
const ORANGE = "#C84C0E";
const ORANGE_BG = "#FBEEE8";
const TEAL = "#0B4B66";
const INK = "#2F2E41"; // hair, trousers, shoes
const DEVICE = "#3F3D56"; // device outlines
const GREY = "#E6E6E6";
const GREY_2 = "#F2F2F2";

const ARMS = {
  point: { back: "M-6.6 -63 L-9 -52.5 L-8.6 -42.5", front: "M6.6 -63 L12.6 -56 L20.4 -59.6", backHand: [-8.6, -41.6], frontHand: [21.4, -60] },
  clipboard: { back: "M-6.6 -63 L-9 -54 L-5.6 -49.6", front: "M6.6 -63 L9 -54 L5.6 -49.6", backHand: [-5.4, -49.4], frontHand: [5.4, -49.4] },
};

/** A person, feet at 0,0, about 82 px tall at scale 1. */
const Figure = ({ shirt, skin, hair, pose = "point" }) => {
  const arm = ARMS[pose];
  const sleeve = (d) => <path d={d} stroke={shirt} strokeWidth={4.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />;
  return (
    <g>
      {sleeve(arm.back)}
      <circle cx={arm.backHand[0]} cy={arm.backHand[1]} r={2.2} fill={skin} />
      <path d="M-7.6 -0.2 C-7.6 -2.8 -6 -3.6 -4 -3.6 H-0.9 V-0.2 Z" fill={INK} />
      <path d="M7.6 -0.2 C7.6 -2.8 6 -3.6 4 -3.6 H0.9 V-0.2 Z" fill={INK} />
      <path d="M-6.2 -41.6 H6.2 L5.4 -3.2 H1.1 L0 -31 L-1.1 -3.2 H-5.4 Z" fill={INK} />
      <path d="M-8 -60.4 C-8 -64.4 -5.8 -66 -3 -66 H3 C5.8 -66 8 -64.4 8 -60.4 L7.2 -40.6 H-7.2 Z" fill={shirt} />
      {pose === "clipboard" && (
        <>
          <rect x={-6} y={-59} width={12} height={15} rx={1.2} fill={DEVICE} />
          <rect x={-4.6} y={-57} width={9.2} height={11.6} rx={0.5} fill="#FFFFFF" />
          <path d="M-3 -53.6 H3 M-3 -51 H3 M-3 -48.4 H1" stroke={GREY} strokeWidth={0.9} strokeLinecap="round" />
        </>
      )}
      {sleeve(arm.front)}
      <circle cx={arm.frontHand[0]} cy={arm.frontHand[1]} r={2.2} fill={skin} />
      <rect x={-1.8} y={-69.4} width={3.6} height={4.4} rx={1} fill={skin} />
      <circle cx={0} cy={-74.6} r={6.4} fill={skin} />
      <path
        d="M-6.7 -75 C-7.6 -82.6 -2.6 -83.6 0.4 -83.4 C4.6 -83.2 7.6 -80.8 6.7 -75 C5 -78 2.2 -79 -0.6 -78.6 C-3.4 -78.2 -5.4 -77 -6.7 -75 Z"
        fill={hair}
      />
    </g>
  );
};

const Frame = ({ children }) => (
  <svg viewBox="0 0 360 360" className="sf-art" aria-hidden="true" focusable="false" fontFamily="Roboto, sans-serif">
    <circle cx={180} cy={190} r={150} fill={GREY_2} />
    {children}
    <path d="M24 330.5 H346" stroke={GREY} strokeWidth={2} strokeLinecap="round" />
  </svg>
);

const cut = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

// Google's "G", in Google's colours.
const G_PATHS = [
  ["#EA4335", "M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z"],
  ["#4285F4", "M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z"],
  ["#FBBC05", "M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.8-6.1z"],
  ["#34A853", "M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"],
];

/**
 * Step 1 (prototype GoogleArt): signing up with the Google account you already have, an account card with Google's
 * "G" and a tick. The prototype shows its demo person's initial; who signs in is not known yet, so a person instead.
 */
export const GoogleArt = () => (
  <Frame>
    <rect x={60} y={120} width={240} height={120} rx={12} fill="#FFFFFF" stroke="#C9CDD1" strokeWidth={2} />
    <circle cx={112} cy={180} r={30} fill={TEAL} />
    <circle cx={112} cy={172} r={9} fill="#FFFFFF" />
    <path d="M96 197 a16 12 0 0 1 32 0 z" fill="#FFFFFF" />
    <rect x={156} y={164} width={110} height={12} rx={6} fill="#363636" opacity={0.8} />
    <rect x={156} y={186} width={84} height={10} rx={5} fill="#C9CDD1" />
    <g transform="translate(250 96)">
      <circle cx={24} cy={24} r={26} fill="#FFFFFF" stroke="#C9CDD1" strokeWidth={2} />
      <g transform="translate(10 10) scale(0.58)">
        {G_PATHS.map(([fill, d]) => (
          <path key={fill} fill={fill} d={d} />
        ))}
      </g>
    </g>
    <g transform="translate(232 222)">
      <circle cx={22} cy={22} r={22} fill={ORANGE} />
      <path d="M12 22l7 7 14-14" fill="none" stroke="#FFFFFF" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  </Frame>
);

// "Hello" in each language: decorative words, the same in every language of the site.
const HELLO = { en: "Hello", fr: "Bonjour", pt: "Olá", sw: "Habari" };
const SPOTS = [
  { code: "en", x: 60, y: 70 },
  { code: "fr", x: 196, y: 58 },
  { code: "pt", x: 46, y: 168 },
  { code: "sw", x: 210, y: 160 },
];

/** A person greeted in four languages; the chosen one is highlighted. */
export const LanguageArt = ({ chosen }) => (
  <Frame>
    {SPOTS.map((s) => {
      const on = s.code === chosen;
      return (
        <g key={s.code} transform={`translate(${s.x} ${s.y})`} className="sf-svc">
          <path
            d="M0 8a8 8 0 0 1 8-8h88a8 8 0 0 1 8 8v32a8 8 0 0 1-8 8H30l-12 12v-12H8a8 8 0 0 1-8-8z"
            fill={on ? ORANGE : "#FFFFFF"}
            stroke={on ? ORANGE : DEVICE}
            strokeWidth={on ? 2.4 : 1.8}
          />
          <text x={52} y={30} textAnchor="middle" fontSize={15} fontWeight={700} fill={on ? "#FFFFFF" : TEAL}>
            {HELLO[s.code]}
          </text>
        </g>
      );
    })}
    <g transform="translate(180 330) scale(1.75)">
      <Figure shirt={TEAL} skin="#8D5524" hair={INK} />
    </g>
  </Frame>
);

/** A person beside their name card, and the building of their organisation. */
export const NameArt = ({ name, t }) => (
  <Frame>
    <path d="M218 150 L268 122 L318 150 Z" fill={ORANGE} />
    <rect x={224} y={150} width={88} height={180} fill="#FFFFFF" stroke={DEVICE} strokeWidth={2.4} />
    {[0, 1, 2, 3].map((r) =>
      [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={236 + c * 24} y={166 + r * 32} width={14} height={18} rx={2} fill={ORANGE_BG} />)
    )}
    <rect x={256} y={298} width={24} height={32} fill={TEAL} />
    <g transform="translate(40 96)">
      <rect width={150} height={92} rx={10} fill="#FFFFFF" stroke={DEVICE} strokeWidth={2.4} />
      <circle cx={34} cy={40} r={16} fill={ORANGE_BG} />
      <circle cx={34} cy={36} r={6} fill={ORANGE} />
      <path d="M24 50 a10 8 0 0 1 20 0z" fill={ORANGE} />
      <text x={60} y={38} fontSize={11} fontWeight={700} fill={TEAL}>
        {cut(name.trim() || t("SHCC_SU_ART_YOUR_NAME"), 13)}
      </text>
      <text x={60} y={54} fontSize={9} fill="#787878">
        {t("SHCC_SU_ART_TEAM")}
      </text>
      <rect x={16} y={70} width={118} height={6} rx={3} fill={GREY} />
    </g>
    <g transform="translate(150 330) scale(1.75)">
      <Figure shirt={ORANGE} skin="#8D5524" hair={INK} />
    </g>
  </Frame>
);

/** A preview of their pages' header, with their organisation's name and initial. */
export const OrganisationArt = ({ org, logo, t }) => {
  const name = org.trim() || t("SHCC_SU_ART_YOUR_ACCOUNT");
  return (
    <Frame>
      <rect x={40} y={70} width={280} height={190} rx={12} fill="#FFFFFF" stroke={DEVICE} strokeWidth={2.6} />
      <path d="M41.3 96 H318.7" stroke={GREY} strokeWidth={1.4} />
      {[54, 64, 74].map((x) => (
        <circle key={x} cx={x} cy={83} r={3} fill={GREY} />
      ))}
      <rect x={52} y={106} width={256} height={36} rx={6} fill={ORANGE} />
      {logo ? (
        <image href={logo} x={60} y={112} width={24} height={24} preserveAspectRatio="xMidYMid meet" />
      ) : (
        <>
          <rect x={60} y={112} width={24} height={24} rx={6} fill="#FFFFFF" opacity={0.92} />
          <text x={72} y={128.5} textAnchor="middle" fontSize={12} fontWeight={700} fill={ORANGE}>
            {name.charAt(0).toUpperCase()}
          </text>
        </>
      )}
      <text x={92} y={128.5} fontSize={11} fontWeight={700} fill="#FFFFFF">
        {cut(name, 26)}
      </text>
      <rect x={52} y={154} width={150} height={8} rx={4} fill={GREY} />
      <rect x={52} y={170} width={110} height={8} rx={4} fill={GREY_2} />
      <rect x={150} y={196} width={74} height={22} rx={4} fill="#FFFFFF" stroke={ORANGE} strokeWidth={1.4} />
      <rect x={234} y={196} width={74} height={22} rx={4} fill={ORANGE} />
      <g transform="translate(338 330) scale(1.55)">
        <Figure shirt={ORANGE} skin="#C68642" hair={INK} pose="clipboard" />
      </g>
    </Frame>
  );
};

/** The logo dropping onto a campaign card. */
export const LogoArt = ({ org, logo, t }) => {
  const name = org.trim() || t("SHCC_SU_ART_YOUR_ORG");
  return (
    <Frame>
      <g transform="translate(46 70)">
        <rect width={92} height={92} rx={14} fill="#FFFFFF" stroke={logo ? ORANGE : DEVICE} strokeWidth={2.4} strokeDasharray={logo ? "0" : "7 6"} />
        {logo ? (
          <image href={logo} x={10} y={10} width={72} height={72} preserveAspectRatio="xMidYMid meet" />
        ) : (
          <>
            <path d="M46 62V34M34 46l12-12 12 12" stroke={ORANGE} strokeWidth={4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M28 70h36" stroke={GREY} strokeWidth={4} strokeLinecap="round" />
          </>
        )}
      </g>
      <path d="M144 116 C 190 116, 196 150, 214 172" stroke={ORANGE} strokeWidth={2.4} fill="none" strokeDasharray="5 6" strokeLinecap="round" />
      <path d="M206 168l8 5 1-9" stroke={ORANGE} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <g transform="translate(120 186)">
        <rect width={200} height={92} rx={10} fill="#FFFFFF" stroke={DEVICE} strokeWidth={2.4} />
        <rect x={0} y={0} width={8} height={92} rx={4} fill="#1D6FB8" />
        <text x={22} y={30} fontSize={13} fontWeight={700} fill={TEAL}>
          {cut(t("SHCC_SU_ART_CAMPAIGN"), 18)}
        </text>
        <text x={22} y={50} fontSize={10.5} fill="#505A5F">
          {cut(name, 24)}
        </text>
        <rect x={22} y={64} width={96} height={8} rx={4} fill={GREY} />
        <rect x={146} y={18} width={40} height={40} rx={8} fill={logo ? "#FFFFFF" : ORANGE_BG} stroke={GREY} />
        {logo ? (
          <image href={logo} x={150} y={22} width={32} height={32} preserveAspectRatio="xMidYMid meet" />
        ) : (
          <text x={166} y={43} textAnchor="middle" fontSize={15} fontWeight={700} fill={ORANGE}>
            {name.charAt(0).toUpperCase()}
          </text>
        )}
      </g>
    </Frame>
  );
};

/** A map with a pin on the chosen country, and a "coming up" notice for a campaign there; they light up once one is chosen. */
export const CountryArt = ({ name, t }) => {
  const on = !!name;
  return (
    <Frame>
      <rect x={44} y={110} width={186} height={150} rx={10} fill="#FFFFFF" stroke={DEVICE} strokeWidth={2.4} />
      <path
        d="M96 128 C122 118 160 122 178 136 C196 150 200 170 192 188 C184 208 168 216 158 234 C150 246 132 244 128 230 C124 214 106 208 96 194 C84 178 72 164 76 148 C78 138 86 132 96 128 Z"
        fill={on ? ORANGE_BG : GREY}
        stroke={on ? ORANGE : "#C9C9C9"}
        strokeWidth={1.8}
      />
      <path d="M137 260 V304 M117 304 H157" stroke={DEVICE} strokeWidth={2.4} strokeLinecap="round" />
      <g transform="translate(136 196)">
        <path d="M0 0 C-10 -14 -14 -20 -14 -27 A14 14 0 1 1 14 -27 C14 -20 10 -14 0 0 Z" fill={on ? ORANGE : "#B1B4B6"} />
        <circle cx={0} cy={-27} r={5} fill="#FFFFFF" />
      </g>
      <g transform="translate(76 70)">
        <rect width={124} height={30} rx={6} fill="#FFFFFF" stroke={on ? ORANGE : GREY} strokeWidth={2} />
        <text x={62} y={20} textAnchor="middle" fontSize={13} fontWeight={700} fill={on ? TEAL : "#9A9A9A"}>
          {on ? cut(name, 15) : t("SHCC_SU_ART_YOUR_COUNTRY")}
        </text>
      </g>
      <g transform="translate(214 72)" opacity={on ? 1 : 0.5}>
        <rect width={128} height={74} rx={8} fill="#FFFFFF" stroke={on ? TEAL : GREY} strokeWidth={2} />
        <circle cx={22} cy={22} r={12} fill={on ? TEAL : "#C9C9C9"} />
        <path d="M22 14 a5 5 0 0 1 5 5 v4 l2 3 h-14 l2 -3 v-4 a5 5 0 0 1 5 -5 Z M20 28 h4 a2 2 0 0 1 -4 0 Z" fill="#FFFFFF" />
        <rect x={42} y={15} width={70} height={6} rx={3} fill={on ? INK : "#D6D6D6"} opacity={on ? 0.8 : 1} />
        <rect x={42} y={26} width={48} height={5} rx={2.5} fill="#D6D6D6" />
        <rect x={14} y={46} width={100} height={16} rx={4} fill={on ? ORANGE_BG : GREY_2} />
        <text x={64} y={58} textAnchor="middle" fontSize={10} fontWeight={700} fill={on ? "#A33E0B" : "#9A9A9A"}>
          {t("SHCC_SU_ART_COMING_UP")}
        </text>
      </g>
      <g transform="translate(286 330) scale(-1.6 1.6)">
        <Figure shirt={TEAL} skin="#8D5524" hair={INK} pose="point" />
      </g>
    </Frame>
  );
};
