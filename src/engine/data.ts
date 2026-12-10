// Country names and colours. Polish names (the UI translates them, see src/i18n/names.ts).
// Polska is first so it takes part in every game (it is also the default player country).
export const COUNTRY_NAMES = ['Polska', 'Niemcy', 'Francja', 'USA', 'Indie', 'Australia', 'Anglia', 'Chiny', 'Pakistan', 'Irak',
  'Brazylia', 'Argentyna', 'Wietnam', 'Rosja', 'Włochy', 'Hiszpania', 'Japonia', 'Kanada', 'Meksyk', 'Turcja',
  'Ukraina', 'Kazachstan', 'Litwa', 'Gruzja', 'Chorwacja', 'Wenezuela', 'Bułgaria', 'Chile', 'Szwecja', 'Norwegia',
  'Finlandia', 'Dania', 'Izrael', 'Grecja', 'Szwajcaria', 'Kuba', 'Estonia', 'Portugalia', 'Rumunia', 'RPA',
  'Korea', 'Iran', 'Holandia', 'Irlandia', 'Islandia', 'Armenia', 'Azerbejdżan', 'Afganistan', 'Mongolia', 'Syria',
  'Kambodża', 'Tajlandia', 'Mołdawia', 'Łotwa', 'Białoruś', 'Węgry', 'Czechy', 'Słowacja', 'Serbia', 'Austria',
  'Belgia', 'Algieria', 'Egipt', 'Libia', 'Nigeria', 'Kamerun', 'Maroko', 'Etiopia', 'Kenia', 'Angola',
  'Somalia', 'Ghana', 'Kolumbia', 'Peru', 'Boliwia', 'Urugwaj', 'Paragwaj', 'Panama', 'Nikaragua', 'Honduras'];

// Country colour table converted to #RRGGBB. A few near-white/black entries are kept;
// the UI draws borders so they stay distinguishable.
export const COUNTRY_COLORS = ['#FF0000', '#000080', '#008000', '#000000', '#008080', '#00FFFF', '#800080', '#FFFF00', '#808000', '#808080',
  '#0080FF', '#FF80FF', '#80FF80', '#8080FF', '#FF8040', '#8080C0', '#E1E1E1', '#FF8080', '#FFFFC8', '#400080',
  '#FF0080', '#808040', '#800000', '#008040', '#FF00FF', '#80FF00', '#00FF80', '#FFFF80', '#FF9B6A', '#E6E600',
  '#B3FFB3', '#0000FF', '#CC00CC', '#FF5555', '#DBDBDB', '#000040', '#00DFDF', '#0080C0', '#FBBF44', '#053A1C',
  '#00A6A6', '#FDD802', '#FF4000', '#730D38', '#946B76', '#8C0046', '#0000C1', '#FF8000', '#F0F000', '#EEB402',
  '#05FA30', '#05FA92', '#FA05CF', '#0398FC', '#DF0000', '#006A00', '#804040', '#804000', '#FFBFFF', '#0000FF',
  '#330000', '#FDD64D', '#FFFF4A', '#FCBB4E', '#121316', '#1E5F05', '#E4FEB4', '#FFFFE6', '#E2FB55', '#D0F15F',
  '#9DC611', '#BFAA17', '#BB6B1C', '#FD8364', '#AADE83', '#A2CA97', '#78B167', '#B30000', '#923521', '#512F49'];

// Distinct map palette for the UI (OKLCH, golden-angle hue spacing so neighbouring ids differ, 4 lightness rings).
export const UI_PALETTE = [
  '#F771A0', '#6CBC4A', '#8798FF', '#F58127', '#00C4BC', '#DB7ADA', '#B5A900', '#0FAEFF', '#FD7277', '#00C379',
  '#AE8BFF', '#E48F00', '#00BFDF', '#EF73B8', '#8CB623', '#69A1FF', '#FB794A', '#00C5A4', '#CC80ED', '#CA9F00',
  '#AF3C3A', '#00824E', '#7750B1', '#975900', '#007B9E', '#A63C71', '#4B7800', '#4361BE', '#AB4400', '#008370',
  '#8E479D', '#816700', '#0073B2', '#AD3A50', '#007F35', '#6756B9', '#A15100', '#007F8E', '#9E3F83', '#637300',
  '#FFB589', '#69E2D7', '#EFB2F2', '#D8CE76', '#85D4FF', '#FFADB0', '#8EE0AB', '#CCBDFF', '#F9BE78', '#66DFEF',
  '#FFADDB', '#BDD684', '#A1CCFF', '#FFB197', '#74E2C7', '#E3B6FE', '#E6C873', '#76D9FF', '#FFACC1', '#A0DD9B',
  '#6C4300', '#005A6D', '#743355', '#3E570F', '#324A83', '#79371B', '#005E4F', '#633970', '#5E4B00', '#00557A',
  '#793240', '#1E5B2B', '#484381', '#723E00', '#005C63', '#6F3560', '#4C5300', '#1E4E82', '#7A342A', '#005E42',
];

export const STANDARD_MAPS = [
  { label: 'Mała (5 państw)', n: 5, size: 50 },
  { label: 'Średnia (20 państw)', n: 20, size: 100 },
  { label: 'Duża (45 państw)', n: 45, size: 150 },
  { label: 'Ogromna (80 państw)', n: 80, size: 200 },
];

/** Default player country (pre-selected on the country pick screen). */
export const DEFAULT_COUNTRY = 'Polska';
