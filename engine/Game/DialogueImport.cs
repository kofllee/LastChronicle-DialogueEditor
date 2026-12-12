using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace LastChronicle.Features.Dialogue;

// Engine-independent import of the narrative spreadsheet (one CSV per sheet) with validation.
// Layout (Tools/DialogueSheetSync.gs builds it): sheets Characters, Concepts, Tiles, Flags, and one sheet per NPC
// named after its ID with the tables Dialogues, Knows, Boards and Learnable. A table starts at its header row;
// sheet titles, help text, '_' sheets and '_' columns are ignored. Concepts and tiles are written by their
// Russian names (#Свеча / #Ночь); the English name (Name_en) is the concept ID used by the game assets.

public sealed record ConceptRecord(string ConceptId, string NameKey, string Name, string Icon);
public sealed record TileRecord(string TileId, string ConceptA, string ConceptB);
public sealed record FlagRecord(string Name, bool Initial);
public sealed record NpcRecord(string NpcId, string NameKey);
public sealed record ConversationRecord(string ConversationId, string NpcId, int Priority, string Condition, string Board);
public sealed record KnowledgeRecord(string NpcId, string TileId, int Priority, string Condition);
public sealed record LearnableRecord(string NpcId, string TileId, string From, int Priority, string Condition);
public sealed record TriggerRecord(string GroupId, string NpcId, DialogueEvent Event, string TileId, string Condition,
    int Priority, int Weight, DialogueRepeat Repeat);
// Speaker: "Player", an NpcId, or empty for a stage direction.
public sealed record LineRecord(string GroupId, int Step, string Speaker, string TextKey);

public enum IssueSeverity { Error, Warning }

// Sheet/Row/Column point to the spreadsheet cell; Row is the spreadsheet row number.
public sealed record ImportIssue(IssueSeverity Severity, string Sheet, int Row, string Column, string Message)
{
    public override string ToString()
    {
        string where = Sheet.Length == 0 ? "" : Row > 0
            ? $"[{Sheet}, row {Row}{(Column.Length > 0 ? $", column '{Column}'" : "")}] "
            : $"[{Sheet}{(Column.Length > 0 ? $", column '{Column}'" : "")}] ";
        return $"{(Severity == IssueSeverity.Error ? "ERROR" : "WARNING")} {where}{Message}";
    }

    // Tab-separated form for tools: severity, sheet, row, column, message.
    public string ToLine() => string.Join('\t', Severity == IssueSeverity.Error ? "ERROR" : "WARN", Sheet, Row, Column, Message);
}

public sealed class ImportedDialogue
{
    public const string NativeCulture = "ru";

    public List<ConceptRecord> Concepts { get; } = [];
    public List<TileRecord> Tiles { get; } = [];
    public List<FlagRecord> Flags { get; } = [];
    public List<NpcRecord> Npcs { get; } = [];
    public List<ConversationRecord> Conversations { get; } = [];
    public List<KnowledgeRecord> Knowledge { get; } = [];
    public List<LearnableRecord> Learnable { get; } = [];
    public List<TriggerRecord> Triggers { get; } = [];
    public List<LineRecord> Lines { get; } = [];
    // Source (Russian) texts, then translations per culture: key -> text.
    public List<(string Key, string Text)> Texts { get; } = [];
    public SortedDictionary<string, List<(string Key, string Text)>> Translations { get; } = new(StringComparer.OrdinalIgnoreCase);
    public List<ImportIssue> Issues { get; } = [];

    public IEnumerable<ImportIssue> Errors => Issues.Where(i => i.Severity == IssueSeverity.Error);
    public bool HasErrors => Errors.Any();

    public static string TextsCsv(IEnumerable<(string Key, string Text)> texts)
    {
        var sb = new StringBuilder("Key,SourceString\n");
        foreach (var (key, text) in texts)
            sb.Append(Csv.Quote(key)).Append(',').Append(Csv.Quote(text)).Append('\n');
        return sb.ToString();
    }
}

public static class DialogueImport
{
    public const string Any = "Any";
    public const string Player = DialogueScript.PlayerSpeaker;
    public const string Variant = "Variant";

    public const string CharactersSheet = "Characters", ConceptsSheet = "Concepts", TilesSheet = "Tiles", FlagsSheet = "Flags";

    // Values shown in the sheet dropdowns.
    public static readonly string[] EventNames = [.. Enum.GetNames<DialogueEvent>(), Variant];
    public static readonly string[] RepeatNames = Enum.GetNames<DialogueRepeat>();

    private static readonly Dictionary<string, DialogueEvent> Events =
        Enum.GetValues<DialogueEvent>().ToDictionary(e => e.ToString(), e => e, StringComparer.OrdinalIgnoreCase);

    private static readonly Dictionary<string, DialogueRepeat> Repeats = new(StringComparer.OrdinalIgnoreCase)
    {
        [""] = DialogueRepeat.Always, ["Always"] = DialogueRepeat.Always,
        ["OncePerCycle"] = DialogueRepeat.OncePerCycle, ["Once"] = DialogueRepeat.Once,
    };

    private static readonly Regex CultureSuffix = new(@"^(?<base>.+?)[ _](?<culture>[a-z]{2}(-[A-Za-z]{2,4})?)$", RegexOptions.CultureInvariant);
    private static readonly Regex TileId = new(@"^[\p{L}\p{N}]+_[\p{L}\p{N}]+$", RegexOptions.CultureInvariant);
    private static readonly Regex BoardCells = new(@"^[.#12/\s]+$", RegexOptions.CultureInvariant);

    public static string ConceptKey(string conceptId) => $"Concept_{conceptId}";
    public static string NameKey(string npcId) => $"Npc_{npcId}";
    public static string LineKey(string groupId, int step) => $"{groupId}_{step}";

    // Concept ID from its English name: "Night" -> Night, "old gate" -> OldGate.
    public static string IdFromName(string name) =>
        string.Concat(Regex.Split(name.Trim(), @"[^\p{L}\p{N}]+")
            .Where(w => w.Length > 0).Select(w => char.ToUpperInvariant(w[0]) + w[1..]));

    public static string Normalize(string header) =>
        new string(header.Trim().TrimStart('﻿').ToLowerInvariant().Replace('ё', 'е')
            .Where(char.IsLetterOrDigit).ToArray());

    // --- table layout ---------------------------------------------------------------

    public enum TableKind { Characters, Concepts, Tiles, Flags, Dialogues, Knows, Boards, Learnable }

    public sealed record TableSpec(TableKind Kind, string[] Required, string[] Optional, string[] Translatable);

    private static readonly string[] Conditions = ["Time", "Flag", "PlayerKnows", "Condition"];

    // Order matters: the first spec whose required columns are all in a row makes it a header.
    private static readonly TableSpec[] GlobalTables =
    [
        new(TableKind.Characters, ["ID", "Name"], ["Color"], ["Name"]),
        new(TableKind.Concepts, ["Name", "Icon"], [], ["Name"]),
        new(TableKind.Tiles, ["A", "B"], ["Note", "Color"], []),
        new(TableKind.Flags, ["Flag"], ["Description", "Initial", "Color"], []),
    ];

    private static readonly TableSpec[] NpcTables =
    [
        new(TableKind.Dialogues, ["Event", "Speaker", "Text"], ["Tile", .. Conditions, "Repeat", "Chance"], ["Text"]),
        new(TableKind.Learnable, ["Tile", "From"], Conditions, []),
        new(TableKind.Knows, ["Tile"], Conditions, []),
        new(TableKind.Boards, ["Board"], Conditions, []),
    ];

    private static readonly Dictionary<string, TableKind> GlobalSheetTables = new(StringComparer.OrdinalIgnoreCase)
    {
        [CharactersSheet] = TableKind.Characters, [ConceptsSheet] = TableKind.Concepts, [TilesSheet] = TableKind.Tiles, [FlagsSheet] = TableKind.Flags,
    };

    // sheets: sheet title -> CSV text. tileAssetExists: a tile asset already exists for TileId.
    public static ImportedDialogue Build(IReadOnlyDictionary<string, string> sheets, Func<string, bool> tileAssetExists) =>
        new Builder(sheets, tileAssetExists).Run();

    private sealed class Builder(IReadOnlyDictionary<string, string> sheets, Func<string, bool> tileAssetExists)
    {
        private readonly ImportedDialogue _result = new();
        private List<ImportIssue> Issues => _result.Issues;

        private readonly Dictionary<string, string> _conceptByName = new(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<(string, string), string> _tileByPair = new();
        private readonly HashSet<string> _tileIds = new(StringComparer.Ordinal);
        private readonly HashSet<string> _flags = new(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _characterByName = new(StringComparer.OrdinalIgnoreCase);
        private bool _hasFlagSheet;

        public ImportedDialogue Run()
        {
            var global = new Dictionary<TableKind, List<Table>>();
            var npcSheets = new List<(string Name, List<List<string>> Records)>();
            foreach (var (name, csv) in sheets)
            {
                if (name.StartsWith('_')) continue; // help, lists, template, drafts
                var records = Csv.Read(csv);
                if (GlobalSheetTables.TryGetValue(name, out var kind))
                    foreach (var table in FindTables(name, records, GlobalTables.Where(t => t.Kind == kind).ToArray(), global: true))
                        (global.TryGetValue(table.Spec.Kind, out var list) ? list : global[table.Spec.Kind] = []).Add(table);
                else npcSheets.Add((name, records));
            }
            if (!global.ContainsKey(TableKind.Characters))
                Issues.Add(new(IssueSeverity.Error, CharactersSheet, 0, "", "table with columns ID and Name is missing"));
            if (_result.HasErrors) return _result;

            IEnumerable<Table.Row> Rows(TableKind kind) => global.GetValueOrDefault(kind)?.SelectMany(t => t.Rows()) ?? [];

            ReadConcepts(Rows(TableKind.Concepts));
            ReadTiles(Rows(TableKind.Tiles));
            _hasFlagSheet = global.ContainsKey(TableKind.Flags);
            foreach (var r in Rows(TableKind.Flags))
            {
                string name = r["Flag"];
                if (!_flags.Add(name)) { r.Error("Flag", $"flag '{name}' is already defined above"); continue; }
                _result.Flags.Add(new FlagRecord(name, r.Bool("Initial")));
            }
            if (!_hasFlagSheet) Issues.Add(new(IssueSeverity.Warning, FlagsSheet, 0, "", "sheet is missing: flag names are not checked"));
            ReadCharacters(Rows(TableKind.Characters));

            var npcIds = _result.Npcs.Select(n => n.NpcId).ToHashSet(StringComparer.Ordinal);
            var withSheet = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (name, records) in npcSheets)
            {
                string? id = npcIds.FirstOrDefault(n => string.Equals(n, name.Trim(), StringComparison.OrdinalIgnoreCase));
                if (id is null || id == Player)
                {
                    Issues.Add(new(IssueSeverity.Warning, name, 0, "", $"sheet is skipped: no character with ID '{name}' on sheet '{CharactersSheet}'"));
                    continue;
                }
                withSheet.Add(id);
                ReadNpc(id, name, FindTables(name, records, NpcTables, global: false));
            }
            foreach (var id in npcIds.Where(n => n != Player && !withSheet.Contains(n)))
                Issues.Add(new(IssueSeverity.Warning, CharactersSheet, 0, "", $"character '{id}' has no sheet: it has no dialogues"));

            foreach (var (culture, texts) in _result.Translations)
            {
                var keys = texts.Select(t => t.Key).ToHashSet();
                int missing = _result.Texts.Count(t => !keys.Contains(t.Key));
                if (missing > 0)
                    Issues.Add(new(IssueSeverity.Warning, "", 0, "", $"translation '{culture}': {missing} of {_result.Texts.Count} texts missing, Russian text will be used"));
            }
            return _result;
        }

        // --- global sheets -------------------------------------------------------------

        private void ReadConcepts(IEnumerable<Table.Row> rows)
        {
            var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var r in rows)
            {
                string name = r["Name"], english = r.Translation("Name", "en");
                string id = IdFromName(english);
                if (id.Length == 0) { r.Error("Name_en", $"concept '{name}' needs an English name: it is the concept ID in the game"); continue; }
                if (!ids.Add(id)) { r.Error("Name_en", $"concept ID '{id}' is already used above"); continue; }
                if (_conceptByName.ContainsKey(name)) { r.Error("Name", $"concept '{name}' is already defined above"); continue; }
                _conceptByName[name] = id;
                _conceptByName.TryAdd(english, id);
                _conceptByName.TryAdd(id, id);
                _result.Concepts.Add(new ConceptRecord(id, ConceptKey(id), name, r["Icon"]));
                r.AddText(_result, ConceptKey(id), "Name");
            }
        }

        private void ReadTiles(IEnumerable<Table.Row> rows)
        {
            foreach (var r in rows)
            {
                string? a = Concept(r, "A", r["A"]), b = Concept(r, "B", r["B"]);
                if (a is null || b is null) continue;
                string id = $"{a}_{b}";
                if (!_tileIds.Add(id) || !_tileByPair.TryAdd(Pair(a, b), id))
                {
                    r.Error("A", $"tile {r["A"]} / {r["B"]} is already defined above");
                    continue;
                }
                _result.Tiles.Add(new TileRecord(id, a, b));
            }
        }

        private void ReadCharacters(IEnumerable<Table.Row> rows)
        {
            foreach (var r in rows)
            {
                string id = r["ID"], name = r["Name"];
                if (id.Length == 0) { r.Error("ID", "empty"); continue; }
                if (_result.Npcs.Any(n => n.NpcId == id)) { r.Error("ID", $"character '{id}' is already defined above"); continue; }
                if (id is Any) { r.Error("ID", $"'{Any}' is reserved"); continue; }
                _result.Npcs.Add(new NpcRecord(id, NameKey(id)));
                r.AddText(_result, NameKey(id), "Name");
                _characterByName.TryAdd(id, id);
                if (name.Length > 0 && !_characterByName.TryAdd(name, id) && _characterByName[name] != id)
                    r.Error("Name", $"name '{name}' is used by '{_characterByName[name]}' too: Speaker cannot tell them apart");
            }
            if (!_result.Npcs.Any(n => n.NpcId == Player))
                Issues.Add(new(IssueSeverity.Error, CharactersSheet, 0, "ID", $"row '{Player}' is required (the Chronicler)"));
        }

        // --- NPC sheet -----------------------------------------------------------------

        private sealed class Group(string id, DialogueEvent e, string tile, string condition, int priority, DialogueRepeat repeat, double? chance, int row)
        {
            public string Id { get; } = id;
            public DialogueEvent Event { get; } = e;
            public string Tile { get; } = tile;
            public string Condition { get; } = condition;
            public int Priority { get; } = priority;
            public DialogueRepeat Repeat { get; } = repeat;
            public double? Chance { get; } = chance;
            public int Row { get; } = row;
            public int Steps { get; set; }
        }

        private void ReadNpc(string npc, string sheet, List<Table> tables)
        {
            if (!tables.Any(t => t.Spec.Kind == TableKind.Dialogues))
                Issues.Add(new(IssueSeverity.Warning, sheet, 0, "", "no dialogue table (columns Event, Speaker, Text)"));

            // Top of the sheet wins: earlier rows get higher priority.
            int priority = 100000;
            Group? main = null, current = null;
            var chanceSets = new List<List<(Group Group, Table.Row Row)>>();
            foreach (var r in tables.Where(t => t.Spec.Kind == TableKind.Dialogues).SelectMany(t => t.Rows()))
            {
                string e = r["Event"];
                if (e.Length > 0)
                {
                    string condition = RowCondition(r);
                    var repeat = Repeat(r);
                    double? chance = Chance(r);
                    if (string.Equals(e, Variant, StringComparison.OrdinalIgnoreCase))
                    {
                        if (main is null) { r.Error("Event", "Variant needs a dialogue above it"); current = null; continue; }
                        if (r["Tile"].Length > 0) r.Warning("Tile", "a variant takes the tile of its dialogue: this cell is ignored");
                        string joined = string.Join(", ", new[] { main.Condition, condition }.Where(c => c.Length > 0));
                        current = new Group($"{npc}_{r.Line}", main.Event, main.Tile, joined, main.Priority, repeat, chance, r.Line);
                        chanceSets[^1].Add((current, r));
                    }
                    else if (!Events.TryGetValue(e, out var ev))
                    {
                        r.Error("Event", $"unknown event '{e}' (allowed: {string.Join(", ", EventNames)})");
                        main = current = null;
                        continue;
                    }
                    else
                    {
                        string tile = "";
                        if (r["Tile"].Length > 0)
                        {
                            if (ev is DialogueEvent.NpcPlays or DialogueEvent.PlayerPlays or DialogueEvent.TilePlayed or DialogueEvent.NewTile)
                                tile = TileRef(r, "Tile", r["Tile"]) ?? "";
                            else r.Error("Tile", $"event '{e}' does not take a tile");
                        }
                        main = current = new Group($"{npc}_{r.Line}", ev, tile, condition, priority--, repeat, chance, r.Line);
                        chanceSets.Add([(current, r)]);
                    }
                }
                else
                {
                    if (current is null) { r.Error("Event", "the first line of a dialogue needs an Event"); continue; }
                    foreach (var column in new[] { "Tile", "Repeat", "Chance" }.Concat(Conditions).Where(c => r[c].Length > 0))
                        r.Warning(column, "conditions are read only from the first line of a dialogue: this cell is ignored");
                }

                string speaker = "";
                if (r["Speaker"].Length > 0)
                {
                    if (_characterByName.TryGetValue(r["Speaker"], out var id)) speaker = id;
                    else r.Error("Speaker", $"'{r["Speaker"]}' is not on sheet '{CharactersSheet}'");
                }
                if (r["Text"].Length == 0) { r.Error("Text", "empty"); continue; }
                string key = LineKey(current.Id, ++current.Steps);
                _result.Lines.Add(new LineRecord(current.Id, current.Steps, speaker, key));
                r.AddText(_result, key, "Text");
            }

            foreach (var set in chanceSets)
            {
                double given = set.Where(s => s.Group.Chance is not null).Sum(s => s.Group.Chance!.Value);
                int empty = set.Count(s => s.Group.Chance is null);
                double rest = empty == set.Count ? 100 : Math.Max(0, 100 - given) / Math.Max(1, empty);
                if (empty > 0 && empty < set.Count && rest <= 0)
                    set.First(s => s.Group.Chance is null).Row.Warning("Chance", "the other variants already take 100%: this one never plays");
                foreach (var (g, _) in set)
                    _result.Triggers.Add(new TriggerRecord(g.Id, npc, g.Event, g.Tile, g.Condition, g.Priority,
                        (int)Math.Round((g.Chance ?? rest) * 100), g.Repeat));
            }

            var knows = tables.Where(t => t.Spec.Kind == TableKind.Knows).SelectMany(t => t.Rows()).ToList();
            for (int i = 0; i < knows.Count; i++)
                if (TileRef(knows[i], "Tile", knows[i]["Tile"]) is { } tile)
                    _result.Knowledge.Add(new KnowledgeRecord(npc, tile, knows.Count - i, RowCondition(knows[i])));

            var learnable = tables.Where(t => t.Spec.Kind == TableKind.Learnable).SelectMany(t => t.Rows()).ToList();
            for (int i = 0; i < learnable.Count; i++)
            {
                var r = learnable[i];
                string from = r["From"];
                if (string.Equals(from, Any, StringComparison.OrdinalIgnoreCase)) from = Any;
                else if (_characterByName.TryGetValue(from, out var id)) from = id;
                else { r.Error("From", $"expected {Player}, {Any} or a character, got '{from}'"); continue; }
                if (TileRef(r, "Tile", r["Tile"]) is { } tile)
                    _result.Learnable.Add(new LearnableRecord(npc, tile, from, learnable.Count - i, RowCondition(r)));
            }

            var boards = tables.Where(t => t.Spec.Kind == TableKind.Boards).SelectMany(t => t.Rows()).ToList();
            for (int i = 0; i < boards.Count; i++)
            {
                string board = boards[i]["Board"];
                if (!BoardText.TryParse(board, out _, out var error)) { boards[i].Error("Board", error); continue; }
                _result.Conversations.Add(new ConversationRecord($"{npc}_Board{i + 1}", npc, boards.Count - i, RowCondition(boards[i]), board));
            }
            if (boards.Count == 0)
                Issues.Add(new(IssueSeverity.Warning, sheet, 0, "", "no board rows: the default board is used"));
        }

        private static DialogueRepeat Repeat(Table.Row r)
        {
            if (Repeats.TryGetValue(r["Repeat"], out var repeat)) return repeat;
            r.Error("Repeat", $"unknown repeat '{r["Repeat"]}' (allowed: {string.Join(", ", RepeatNames)})");
            return DialogueRepeat.Always;
        }

        // "60%" from CSV, 0.6 from a percent cell in .xlsx; plain numbers above 1 are percents.
        private static double? Chance(Table.Row r)
        {
            string text = r["Chance"].Replace(',', '.').Trim();
            if (text.Length == 0) return null;
            bool percent = text.EndsWith('%');
            if (!double.TryParse(percent ? text[..^1] : text, NumberStyles.Float, CultureInfo.InvariantCulture, out double v) || v < 0)
            {
                r.Error("Chance", $"'{r["Chance"]}' is not a percent");
                return null;
            }
            return percent || v > 1 ? v : v * 100;
        }

        // --- conditions ----------------------------------------------------------------

        // Time, Flag, PlayerKnows and Condition of one row, as one condition text the game evaluates.
        private string RowCondition(Table.Row r)
        {
            var parts = new List<string>();
            foreach (var (negated, value) in Values(r["Time"]))
            {
                var phases = value.Split('|', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                    .Select(p => (p, DialogueCondition.NormalizePhase(p))).ToArray();
                foreach (var (p, _) in phases.Where(p => p.Item2 is null))
                    r.Error("Time", $"unknown time of day '{p}' (allowed: {string.Join(", ", DialogueCondition.Phases)})");
                if (phases.All(p => p.Item2 is not null)) parts.Add($"{(negated ? "!" : "")}time={string.Join('|', phases.Select(p => p.Item2))}");
            }
            foreach (var (negated, value) in Values(r["Flag"]))
                if (Flag(r, "Flag", value)) parts.Add($"{(negated ? "!" : "")}flag:{value}");
            foreach (var (negated, value) in Values(r["PlayerKnows"]))
                if (TileRef(r, "PlayerKnows", value) is { } tile) parts.Add($"{(negated ? "!" : "")}knows:{tile}");

            string text = r["Condition"];
            if (!DialogueCondition.TryParse(text, out var c, out var error)) r.Error("Condition", error);
            else
            {
                // Keeps the condition's shape (|| and parentheses); every part is checked and gets its game id.
                string rewritten = c.Rewrite(p =>
                {
                    string not = p.Negated ? "!" : "";
                    switch (p.Kind)
                    {
                        case ConditionKind.Time: return $"{not}time={p.Value}";
                        case ConditionKind.Cycle: return $"{not}cycle{p.Op}{p.Number}";
                        case ConditionKind.Flag: return Flag(r, "Condition", p.Value) ? $"{not}flag:{p.Value}" : null;
                        case ConditionKind.Knows:
                        case ConditionKind.NpcKnows:
                            return TileRef(r, "Condition", p.Value) is { } tile ? $"{not}{(p.Kind == ConditionKind.Knows ? "knows" : "npcKnows")}:{tile}" : null;
                        case ConditionKind.LastTopic:
                            return Concept(r, "Condition", p.Value) is { } concept ? $"{not}lastTopic:{concept}" : null;
                    }
                    return null;
                });
                if (rewritten.Length > 0) parts.Add(parts.Count > 0 && rewritten.Contains("||") ? $"({rewritten})" : rewritten);
            }
            return string.Join(", ", parts);
        }

        // "night", "not GuardWarned", several values separated by commas.
        private static IEnumerable<(bool Negated, string Value)> Values(string cell)
        {
            foreach (var raw in cell.Split([',', ';'], StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
            {
                bool negated = raw.StartsWith("not ", StringComparison.OrdinalIgnoreCase) || raw.StartsWith('!');
                yield return (negated, negated ? raw[(raw[0] == '!' ? 1 : 4)..].Trim() : raw);
            }
        }

        private bool Flag(Table.Row r, string column, string name)
        {
            if (!_hasFlagSheet || _flags.Contains(name)) return true;
            r.Error(column, $"flag '{name}' is not on sheet '{FlagsSheet}'");
            return false;
        }

        private string? Concept(Table.Row r, string column, string name)
        {
            string clean = name.Trim().TrimStart('#').Trim();
            if (_conceptByName.TryGetValue(clean, out var id)) return id;
            r.Error(column, $"concept '{clean}' is not on sheet '{ConceptsSheet}'");
            return null;
        }

        // "#Свеча / #Ночь" in either order, or a tile ID (Candle_Night). Returns the tile ID.
        private string? TileRef(Table.Row r, string column, string text)
        {
            text = text.Trim();
            if (text.Length == 0) { r.Error(column, "empty"); return null; }
            if (!text.Contains('/'))
            {
                if (_tileIds.Contains(text) || tileAssetExists(text)) return text;
                r.Error(column, $"tile '{text}' is not on sheet '{TilesSheet}' (write it as #Concept / #Concept)");
                return null;
            }
            var names = text.Split('/', StringSplitOptions.TrimEntries);
            if (names.Length != 2) { r.Error(column, $"'{text}' is not a tile: expected #Concept / #Concept"); return null; }
            string? a = Concept(r, column, names[0]), b = Concept(r, column, names[1]);
            if (a is null || b is null) return null;
            if (_tileByPair.TryGetValue(Pair(a, b), out var id)) return id;
            foreach (var candidate in new[] { $"{a}_{b}", $"{b}_{a}" })
                if (tileAssetExists(candidate))
                {
                    r.Warning(column, $"tile {text} is not on sheet '{TilesSheet}', the game asset {candidate} is used");
                    return candidate;
                }
            r.Error(column, $"tile {text} is not on sheet '{TilesSheet}'");
            return null;
        }

        private static (string, string) Pair(string a, string b) => string.CompareOrdinal(a, b) <= 0 ? (a, b) : (b, a);

        // --- tables --------------------------------------------------------------------

        private List<Table> FindTables(string sheet, List<List<string>> records, TableSpec[] specs, bool global)
        {
            var tables = new List<Table>();
            Table? current = null;
            for (int i = 0; i < records.Count; i++)
            {
                var row = records[i];
                var cells = row.Select(Normalize).ToHashSet();
                var spec = specs.FirstOrDefault(s => s.Required.All(c => cells.Contains(Normalize(c))));
                if (spec is not null)
                {
                    current = new Table(sheet, spec, row, i + 1, Issues);
                    tables.Add(current);
                    continue;
                }
                if (current is null) continue;
                // Unticked checkboxes alone (FALSE on every empty table row) do not make a row.
                bool blank = row.All(v => v.Trim().Length == 0 || v.Trim().Equals("FALSE", StringComparison.OrdinalIgnoreCase));
                // Global tables end at a blank row; NPC tables keep blank separators and end at a section title.
                if (blank) { if (global) current = null; continue; }
                if (!global && row.Skip(1).All(v => v.Trim().Length == 0) && !current.IsData(row[0].Trim())) { current = null; continue; }
                current.Add(row, i + 1);
            }
            return tables;
        }
    }

    internal sealed class Table
    {
        private readonly string _sheet;
        private readonly Dictionary<string, int> _columns = new();
        private readonly Dictionary<string, string> _titles = new();
        private readonly Dictionary<string, Dictionary<string, int>> _translations = new();
        private readonly List<ImportIssue> _issues;
        private readonly List<(List<string> Values, int Line)> _rows = [];

        public TableSpec Spec { get; }

        public Table(string sheet, TableSpec spec, List<string> header, int line, List<ImportIssue> issues)
        {
            _sheet = sheet;
            Spec = spec;
            _issues = issues;
            var known = spec.Required.Concat(spec.Optional).ToArray();
            for (int i = 0; i < header.Count; i++)
            {
                string raw = header[i].Trim().TrimStart('﻿');
                if (Normalize(raw).Length == 0 || raw.StartsWith('_')) continue;
                if (known.FirstOrDefault(c => Normalize(c) == Normalize(raw)) is { } column)
                {
                    if (!_columns.TryAdd(column, i)) issues.Add(new(IssueSeverity.Error, sheet, line, raw, "duplicate column"));
                    _titles[column] = raw;
                    continue;
                }
                var m = CultureSuffix.Match(raw);
                if (m.Success && spec.Translatable.FirstOrDefault(c => Normalize(c) == Normalize(m.Groups["base"].Value)) is { } translated)
                {
                    string culture = m.Groups["culture"].Value.ToLowerInvariant();
                    if (culture == ImportedDialogue.NativeCulture) continue;
                    if (!_translations.TryGetValue(culture, out var map)) _translations[culture] = map = new();
                    map[translated] = i;
                    _titles[$"{translated}_{culture}"] = raw;
                    continue;
                }
                issues.Add(new(IssueSeverity.Warning, sheet, line, raw, "column is not used by the import"));
            }
        }

        // A row with only column A filled belongs to the table when A looks like its data; otherwise it is a title.
        public bool IsData(string first) => Spec.Kind switch
        {
            TableKind.Dialogues => Events.ContainsKey(first) || string.Equals(first, Variant, StringComparison.OrdinalIgnoreCase),
            TableKind.Knows or TableKind.Learnable => first.StartsWith('#') || TileId.IsMatch(first),
            TableKind.Boards => BoardCells.IsMatch(first),
            _ => true,
        };

        public void Add(List<string> values, int line) => _rows.Add((values, line));

        public IEnumerable<Row> Rows() => _rows.Select(r => new Row(this, r.Line, r.Values)).Where(r => r.HasAny());

        public sealed class Row(Table table, int line, List<string> values)
        {
            public int Line { get; } = line;
            private string Cell(int index) => index >= 0 && index < values.Count ? values[index].Trim() : "";
            public string this[string column] => table._columns.TryGetValue(column, out int i) ? Cell(i) : "";
            public bool HasAny() => table._columns.Values.Any(i => Cell(i).Length > 0);

            public string Translation(string column, string culture) =>
                table._translations.TryGetValue(culture, out var map) && map.TryGetValue(column, out int i) ? Cell(i) : "";

            private string Title(string column) => table._titles.GetValueOrDefault(column, column);

            public void Error(string column, string message) =>
                table._issues.Add(new(IssueSeverity.Error, table._sheet, Line, Title(column), message));

            public void Warning(string column, string message) =>
                table._issues.Add(new(IssueSeverity.Warning, table._sheet, Line, Title(column), message));

            public bool Bool(string column) =>
                this[column].ToLowerInvariant() is "1" or "true" or "yes" or "да" or "x" or "+" or "истина";

            public void AddText(ImportedDialogue result, string key, string column)
            {
                result.Texts.Add((key, this[column]));
                foreach (var (culture, map) in table._translations)
                    if (map.TryGetValue(column, out int i) && Cell(i).Length > 0)
                    {
                        if (!result.Translations.TryGetValue(culture, out var list)) result.Translations[culture] = list = [];
                        list.Add((key, Cell(i)));
                    }
            }
        }
    }
}

public static class Csv
{
    // RFC 4180: quoted fields, doubled quotes, line breaks inside quotes. First row is the header.
    public static List<Dictionary<string, string>> ReadTable(string text)
    {
        var records = Read(text);
        var result = new List<Dictionary<string, string>>();
        if (records.Count == 0) return result;
        var header = records[0].Select(h => h.Trim().TrimStart('﻿')).ToArray();
        foreach (var record in records.Skip(1))
        {
            var row = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < header.Length; i++)
                if (header[i].Length > 0) row[header[i]] = i < record.Count ? record[i] : "";
            result.Add(row);
        }
        return result;
    }

    public static List<List<string>> Read(string text)
    {
        var records = new List<List<string>>();
        var record = new List<string>();
        var field = new StringBuilder();
        bool quoted = false;
        for (int i = 0; i < text.Length; i++)
        {
            char c = text[i];
            if (quoted)
            {
                if (c != '"') field.Append(c);
                else if (i + 1 < text.Length && text[i + 1] == '"') { field.Append('"'); i++; }
                else quoted = false;
            }
            else if (c == '"') quoted = true;
            else if (c == ',') { record.Add(field.ToString()); field.Clear(); }
            else if (c is '\n' or '\r')
            {
                if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                record.Add(field.ToString()); field.Clear();
                records.Add(record); record = [];
            }
            else field.Append(c);
        }
        if (field.Length > 0 || record.Count > 0) { record.Add(field.ToString()); records.Add(record); }
        return records;
    }

    public static string Quote(string value) =>
        value.IndexOfAny([',', '"', '\n', '\r']) >= 0 ? $"\"{value.Replace("\"", "\"\"")}\"" : value;
}
