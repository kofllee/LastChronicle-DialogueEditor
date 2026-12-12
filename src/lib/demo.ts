import { fromText } from "@/lib/dsl";
import { type NpcDoc, type Project, PLAYER, emptyProject, newNpc, uid } from "@/lib/model";

// Demo project for local mode (?local with empty storage): enough to see every page working.

const CHARACTERS: [string, string, string, string][] = [
  [PLAYER, "Хронист", "Chronicler", "#93c5fd"],
  ["Varen", "Варен", "Varen", "#fca5a5"],
  ["Nika", "Ника", "Nika", "#86efac"],
  ["Ren", "Рен", "Ren", "#c4b5fd"],
];

// name, English name, glyph, hue
const CONCEPTS: [string, string, string, number][] = [
  ["Свеча", "Candle", "♨", 35],
  ["Ночь", "Night", "☾", 250],
  ["Башня", "Tower", "♜", 20],
  ["Стража", "Guard", "⛨", 0],
  ["Письмо", "Letter", "✉", 200],
  ["Книга", "Book", "❦", 140],
  ["Ворота", "Gate", "⛩", 30],
  ["Пожар", "Fire", "✺", 15],
  ["Река", "River", "≈", 210],
  ["Мост", "Bridge", "⌒", 180],
  ["Колокол", "Bell", "♪", 50],
  ["Сон", "Dream", "✧", 280],
  ["Отец", "Father", "♁", 100],
  ["Ключ", "Key", "⚷", 45],
];

const TILES: [string, string, string][] = [
  ["Свеча", "Ночь", "свет в окне башни"],
  ["Башня", "Стража", ""],
  ["Стража", "Письмо", "письмо капитану"],
  ["Свеча", "Пожар", ""],
  ["Письмо", "Книга", ""],
  ["Ворота", "Ночь", "ворота закрывают на закате"],
  ["Река", "Мост", ""],
  ["Мост", "Пожар", "мост сгорел три года назад"],
  ["Колокол", "Башня", ""],
  ["Колокол", "Сон", "Нике снится колокол"],
  ["Отец", "Река", "отец Рена утонул"],
  ["Отец", "Ключ", ""],
  ["Ключ", "Ворота", "ключ от северных ворот"],
  ["Сон", "Ночь", ""],
];

const FLAGS: [string, string, boolean][] = [
  ["GateOpen", "Северные ворота открыты", false],
  ["BellRang", "Колокол звонил этой ночью", false],
  ["MetNika", "Хронист говорил с Никой", false],
  ["GuardWarned", "Стражу предупредили", false],
];

const KNOWS: Record<string, [string, string][]> = {
  [PLAYER]: [["#Свеча / #Ночь", ""], ["#Река / #Мост", ""], ["#Колокол / #Башня", ""]],
  Varen: [["#Башня / #Стража", ""], ["#Ворота / #Ночь", ""], ["#Ключ / #Ворота", "flag:GuardWarned"], ["#Стража / #Письмо", "!flag:GuardWarned"], ["#Свеча / #Пожар", "time=night"]],
  Nika: [["#Колокол / #Сон", ""], ["#Сон / #Ночь", "time=night|evening"], ["#Письмо / #Книга", ""], ["#Колокол / #Башня", "flag:BellRang"]],
  Ren: [["#Отец / #Река", ""], ["#Мост / #Пожар", ""], ["#Отец / #Ключ", "cycle>=2"], ["#Река / #Мост", ""]],
};

const LEARNS: Record<string, [string, string, string][]> = {
  Varen: [["#Свеча / #Ночь", PLAYER, ""], ["#Мост / #Пожар", "Ren", ""]],
  Nika: [["#Колокол / #Башня", PLAYER, ""], ["#Свеча / #Ночь", "Any", "time=night"]],
  Ren: [["#Ключ / #Ворота", "Any", "flag:GateOpen"]],
};

const BOARDS: Record<string, [string, string][]> = {
  Varen: [["........../..#......./.......#../..........", ""]],
  Nika: [["......../...##.../......../........", "time=night"], ["", ""]],
  Ren: [["...#....../........../......#.../..........", ""]],
};

const DIALOGUES: Record<string, string> = {
  Varen: `Start
  if flag:GateOpen
    Варен: Ворота открыты. Кто-то не спит в эту ночь.
      en: The gate is open. Someone is awake tonight.
  if time=night
    @once
    Варен: Стой. После заката в город не пускают.
      en: Halt. Nobody enters after sunset.
    Хронист: Я не вхожу. Я записываю.
      en: I'm not entering. I'm writing.
    Варен: Тогда пиши быстрее.
      en: Then write faster.
  if
    60% Варен: Опять ты со своей книгой.
      en: You and your book again.
    40% Варен: Чего надо?
      en: What do you want?

TilePlayed #Свеча / #Ночь
  if !flag:GuardWarned
    Варен: Свет в башне? Там никого не должно быть.
      en: A light in the tower? Nobody should be there.
      if knows:#Колокол / #Башня
        Хронист: А колокол звонил без звонаря.
          en: And the bell rang with no ringer.
        Варен: …Я доложу капитану.
          en: …I'll report to the captain.
  Варен: Свечи жгут все. Это не новость.
    en: Everyone burns candles. That's not news.

TilePlayed #Мост / #Пожар
  @cycle
  Варен: Не напоминай. Я тогда стоял на том берегу.
    en: Don't remind me. I stood on the other bank.
  > Варен отворачивается к воротам.
    en: Varen turns towards the gate.

NewTile
  Хронист: Запишу.
    en: I'll write that down.

NoMovesPlayer
  Варен: Нечего сказать — иди спать.
    en: Nothing to say — go to sleep.

End
  50% Варен: До утра.
    en: Until morning.
  50% Варен: Не броди тут.
    en: Don't wander around.
`,
  Nika: `Start
  if !flag:MetNika
    @once
    Ника: Ты тоже слышал колокол?
      en: Did you hear the bell too?
    Хронист: Какой колокол?
      en: What bell?
    Ника: Значит, только мне снится.
      en: So it's only my dream.
  if time=night
    70% Ника: Не спится. Опять этот звон.
      en: Can't sleep. That ringing again.
    30% Ника: Ночью город другой.
      en: The city is different at night.
  if
    Ника: Привет, Хронист.
      en: Hi, Chronicler.

TilePlayed #Колокол / #Башня
  if flag:BellRang
    Ника: Значит, это не сон.
      en: So it isn't a dream.
  Ника: Колокол на башне молчит сто лет.
    en: The tower bell has been silent for a hundred years.

PlayerPlays #Свеча / #Ночь
  Ника: Я видела этот свет. Думала, мне кажется.
    en: I saw that light. I thought I imagined it.

End
  Ника: Приходи, если услышишь звон.
    en: Come back if you hear the ringing.
`,
  Ren: `Start
  if cycle>=2
    @once
    Рен: Ты опять здесь. Как будто вчера не было.
      en: You're here again. As if yesterday never happened.
  Рен: Мост не чинят. Никто не хочет вспоминать.
    en: Nobody fixes the bridge. Nobody wants to remember.

TilePlayed #Отец / #Река
  @once
  Рен: Откуда ты знаешь?
    en: How do you know?
  Хронист: Это записано.
    en: It is written.
  Рен: Тогда запиши и то, что он не утонул.
    en: Then write that he didn't drown.

NpcPlays
  34% Рен: Вот.
    en: Here.
  33% Рен: Держи.
    en: Take it.
  33%
    Рен: Это тоже правда.
      en: This is true too.

End
  Рен: Иди. Река шумит.
    en: Go. The river is loud.
`,
};

function icon(glyph: string, hue: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = `hsl(${hue} 45% 88%)`;
  g.beginPath();
  g.roundRect(4, 4, 120, 120, 28);
  g.fill();
  g.fillStyle = `hsl(${hue} 45% 30%)`;
  g.font = "72px serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(glyph, 64, 70);
  return c.toDataURL("image/png");
}

export function demoProject(): Project {
  const p = emptyProject();
  p.meta.project = { id: "project", languages: ["en"] };
  CHARACTERS.forEach(([id, name, nameEn, color], order) => (p.characters[id] = { id, name, nameEn, color, order }));
  const concept: Record<string, string> = {};
  CONCEPTS.forEach(([name, nameEn, glyph, hue], order) => {
    const id = uid();
    concept[name] = id;
    p.concepts[id] = { id, name, nameEn, icon: `T_Concept_${nameEn}`, image: icon(glyph, hue), order };
  });
  const tile: Record<string, string> = {};
  TILES.forEach(([a, b, note], order) => {
    const id = uid();
    tile[`#${a} / #${b}`] = id;
    p.tiles[id] = { id, a: concept[a], b: concept[b], note, order };
  });
  FLAGS.forEach(([name, description, initial], order) => {
    const id = uid();
    p.flags[id] = { id, name, description, initial, order };
  });
  for (const [id] of CHARACTERS) {
    const doc: NpcDoc = newNpc(id);
    doc.knows = (KNOWS[id] ?? []).map(([t, condition]) => ({ id: uid(), tile: tile[t], condition }));
    doc.learnable = (LEARNS[id] ?? []).map(([t, from, condition]) => ({ id: uid(), tile: tile[t], from, condition }));
    doc.boards = (BOARDS[id] ?? []).map(([board, condition]) => ({ id: uid(), board, condition }));
    p.npcs[id] = doc;
  }
  for (const [id, text] of Object.entries(DIALOGUES)) {
    const r = fromText(p, text, []);
    if (r.diagnostics.length) console.warn("demo", id, r.diagnostics);
    p.npcs[id].events = r.events;
  }
  return p;
}
