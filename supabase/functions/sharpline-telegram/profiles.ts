interface Profile {
  sport: string;
  min_books: number;
  multi_pct: number;
  single_pre_pct: number | null;
  single_live_pct: number | null;
  odds_min: number;
  odds_max: number;
}

type Patch = Partial<Omit<Profile, 'sport'>> | {reset: true};
type Action = {kind: 'list' | 'help'} | {kind: 'show' | 'edit'; sport: string; patch?: Patch};
type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
interface Update {
  update_id: number;
  message?: {text?: string; chat: {type: string; id: number}; from?: {id: number; is_bot: boolean}};
}

const sports: Record<string, [string, string, ...string[]]> = {
  table_tennis: ['🏓', 'Πινγκ πονγκ', 'tt', 'pingpong', 'table tennis', 'επιτραπέζια αντισφαίριση'],
  futbol: ['⚽', 'Ποδόσφαιρο', 'football', 'soccer'],
  basket: ['🏀', 'Μπάσκετ', 'basketball'],
  tennis: ['🎾', 'Τένις', 'tenis'],
  hockey: ['🏒', 'Χόκεϊ'], ice_hockey: ['🏒', 'Χόκεϊ επί πάγου'],
  volleyball: ['🏐', 'Βόλεϊ'], handball: ['🤾', 'Χάντμπολ'], baseball: ['⚾', 'Μπέιζμπολ'],
  rugby: ['🏉', 'Ράγκμπι'], cricket: ['🏏', 'Κρίκετ'], esports: ['🎮', 'Esports'],
};

const normalize = (s: string) => s.normalize('NFD').replace(/[\p{M}]/gu, '').toLowerCase().replace(/[-_\s]+/g, '');
const decimal = (n: number) => String(n).replace('.', ',');
const price = (n: number) => n.toFixed(2).replace('.', ',');
const pct = (n: number | null) => n === null ? 'κλειστό' : `≥${decimal(n)}%`;
const label = (sport: string) => sports[sport] ? sports[sport].slice(0, 2).join(' ') : `🏅 ${sport}`;
const shortcut = (sport: string) => sports[sport]?.[0] ?? sport;

const largeDropNote = 'Αν η απόδοση πέσει ≥20% στην ίδια στοιχηματική και φτάσει κάτω από 1,60, μπορεί να έρθει σήμα κάτω από το ελάχιστό σου.';
const help = [
  'Ρύθμιση ανά άθλημα',
  '/filter 🏓 πριν 12 — πτώση ≥12% σε μία στοιχηματική πριν την έναρξη.',
  '/filter 🏓 live 15 — πτώση ≥15% σε μία στο live. Βάλε off για παύση αυτού του κανόνα.',
  '/filter 🏓 μαζί 2 10 — πτώση ≥10% σε καθεμία από τουλάχιστον 2 στοιχηματικές.',
  '/filter 🏓 αποδόσεις 1,60 3,00 — εύρος διαθέσιμης τιμής.',
  '/filter 🏓 αρχικά — επαναφορά του συγκεκριμένου αθλήματος.',
  'Με /filter ⚽ βλέπεις ποιο όριο ισχύει ανάλογα με το πόσο απέχει η σέντρα.',
  largeDropNote,
  'Για άλλο άθλημα βάλε το δικό του emoji ή όνομα. /filters δείχνει τις ρυθμίσεις σου.',
].join('\n');

function numberArg(s: string, percentage = false): number | undefined {
  const value = percentage ? s.replace(/%$/, '') : s;
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(value)) return;
  const n = Number(value.replace(',', '.'));
  if (percentage ? n >= 1 && n <= 90 : n > 1 && n <= 100) return n;
}

function single(s: string) {
  return ['off', '-', 'κλειστό', 'κλειστο'].includes(s.toLowerCase()) ? null : numberArg(s, true);
}

// Match only sports offered by the database. A raw feed ID also works for a newly added sport.
function findSport(args: string[], profiles: Profile[]): {sport: string; rest: string[]} | undefined {
  for (let count = Math.min(3, args.length); count > 0; count--) {
    const name = normalize(args.slice(0, count).join(' '));
    const matches = profiles.filter(p => [p.sport, ...(sports[p.sport] ?? [])].some(alias => normalize(alias) === name));
    if (matches.length === 1) return {sport: matches[0].sport, rest: args.slice(count)};
  }
}

function parse(text: string, profiles: Profile[]): Action | undefined {
  const match = /^\/(filter|filters)(?:@[a-z\d_]+)?(?:\s+([^\n]*))?$/i.exec(text.trim());
  if (!match) return;
  const args = (match[2] ?? '').trim().split(/\s+/).filter(Boolean);
  if (match[1].toLowerCase() === 'filters' && !args.length) return {kind: 'list'};
  const found = findSport(args, profiles);
  if (!found) return {kind: 'help'};
  const {sport, rest} = found;
  if (!rest.length) return {kind: 'show', sport};
  const [field, a = '', b = ''] = rest;
  const key = normalize(field);
  let patch: Patch | undefined;
  if (rest.length === 1 && ['reset', 'αρχικα'].includes(key)) patch = {reset: true};
  if (rest.length === 2 && ['πριν', 'pre', 'live'].includes(key)) {
    const value = single(a);
    if (value !== undefined) patch = key === 'live' ? {single_live_pct: value} : {single_pre_pct: value};
  }
  if (rest.length === 3 && ['μαζι', 'multi'].includes(key)) {
    const value = numberArg(b, true);
    if (/^[23]$/.test(a) && value !== undefined) patch = {min_books: Number(a), multi_pct: value};
  }
  if (rest.length === 3 && ['αποδοσεις', 'odds'].includes(key)) {
    const min = numberArg(a), max = numberArg(b);
    if (min !== undefined && max !== undefined && min <= max) patch = {odds_min: min, odds_max: max};
  }
  if (rest.length === 4 && /^[23]$/.test(field)) {
    const multi = numberArg(a, true), pre = single(b), live = single(rest[3]);
    if (multi !== undefined && pre !== undefined && live !== undefined) {
      patch = {min_books: Number(field), multi_pct: multi, single_pre_pct: pre, single_live_pct: live};
    }
  }
  return patch ? {kind: 'edit', sport, patch} : {kind: 'help'};
}

function summary(p: Profile) {
  if (p.sport === 'futbol') {
    const pre = p.single_pre_pct === null ? 'κλειστό' :
      `τελευταίο 24ωρο ${pct(p.single_pre_pct)} · νωρίτερα ${pct(Math.max(15, p.single_pre_pct))}`;
    return [label(p.sport), `Πριν και live · ${pct(p.multi_pct)} σε καθεμία από ${p.min_books}+ στοιχηματικές`,
      `1 στοιχηματική πριν · ${pre}`, `1 στοιχηματική live · ${pct(p.single_live_pct)}`,
      'Στο live απαιτείται ίδιο επιβεβαιωμένο σκορ πριν και μετά την πτώση.', `Τιμή ${price(p.odds_min)}–${price(p.odds_max)}`].join('\n');
  }
  return `${label(p.sport)}\n${p.min_books}+ στοιχηματικές ${pct(p.multi_pct)} η καθεμία · Τιμή ${price(p.odds_min)}–${price(p.odds_max)}\n1 στοιχηματική · πριν ${pct(p.single_pre_pct)} · live ${pct(p.single_live_pct)}`;
}

// Cursor CAS decides which worker replies. Setters also enforce ownership and reject old update IDs in SQL.
export async function profileReply(updates: Update[], owner: number | null, rpc: Rpc): Promise<string | null> {
  if (!Number.isSafeInteger(owner) || !owner || owner < 1) return null;
  const commands = updates.filter(u => {
    const m = u.message;
    return Number.isSafeInteger(u.update_id) && u.update_id >= 0 && m?.chat?.type === 'private' && m.chat.id === owner &&
      m.from?.id === owner && m.from.is_bot === false && typeof m.text === 'string' && /^\/filters?(?:@|\s|$)/i.test(m.text.trim());
  }).sort((a, b) => a.update_id - b.update_id);
  if (!commands.length) return null;
  const rows = await rpc('telegram_profiles', {p_chat: owner});
  if (!Array.isArray(rows)) return null;
  const profiles: Profile[] = rows;
  let reply: string | null = null;
  for (const command of commands) {
    const action = parse(command.message!.text!, profiles);
    if (!action || action.kind === 'help') { reply = help; continue; }
    if (action.kind === 'list') {
      const entries = profiles.map(summary).join('\n\n');
      reply = `Τα φίλτρα σου\n\n${entries}\n\n${largeDropNote}\n\nΓια αλλαγή στείλε /filter.\nΠ.χ. /filter 🏓 live 12`;
      if (reply.length > 4000) {
        reply = `Τα αθλήματά σου\n${profiles.map(p => label(p.sport)).join(' · ').slice(0, 3700)}\n\n${largeDropNote}\n\nΓια τις ρυθμίσεις ενός αθλήματος γράψε π.χ. /filter 🏓`;
      }
      continue;
    }
    if (action.kind !== 'edit' && action.kind !== 'show') continue;
    const idx = profiles.findIndex(p => p.sport === action.sport);
    if (action.kind === 'edit') {
      const saved = await rpc('telegram_set_profile', {p_chat: owner, p_sport: action.sport, p_patch: action.patch, p_update_id: command.update_id});
      if (!saved) return null;
      profiles[idx] = saved as Profile;
    }
    const prefix = action.kind === 'edit' ? '✅ Αποθηκεύτηκαν\n' : '';
    const s = shortcut(action.sport);
    const note = action.kind === 'show' ? `\n${largeDropNote}` : '';
    reply = `${prefix}${summary(profiles[idx])}${note}\n\nΠ.χ. /filter ${s} live 12 ή /filter ${s} live off\nΌλες οι επιλογές με /filter.`;
  }
  return reply;
}
