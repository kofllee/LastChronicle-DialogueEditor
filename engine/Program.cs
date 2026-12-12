using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
using System.Text.Json;
using System.Text.Json.Serialization;
using LastChronicle.Features.Dialogue;

[assembly: SupportedOSPlatform("browser")]

return;

// Browser API over the game's own dialogue code (Game/*.cs are copies of the game sources, see sync-engine).
// Everything goes in and out as JSON.
public static partial class Api
{
    private static Simulator? _sim;

    [JSExport]
    public static string Validate(string sheetsJson)
    {
        var data = Import(sheetsJson);
        return Json(new ValidationResult(data.Issues.Select(Issue).ToArray(), Summary(data)));
    }

    // Everything the importer read, for loading an existing spreadsheet into the editor.
    [JSExport]
    public static string Parse(string sheetsJson)
    {
        var d = Import(sheetsJson);
        var texts = d.Texts.GroupBy(t => t.Key).ToDictionary(g => g.Key, g => g.First().Text);
        var en = d.Translations.TryGetValue("en", out var list) ? list.GroupBy(t => t.Key).ToDictionary(g => g.Key, g => g.First().Text) : new();
        var cultures = d.Translations.ToDictionary(kv => kv.Key, kv => kv.Value.GroupBy(t => t.Key).ToDictionary(g => g.Key, g => g.First().Text));
        Dictionary<string, string> Tr(string key) =>
            cultures.Where(c => c.Value.ContainsKey(key)).ToDictionary(c => c.Key, c => c.Value[key]);
        return Json(new ParsedDto(d.Issues.Select(Issue).ToArray(),
            d.Concepts.Select(c => new ParsedConcept(c.ConceptId, c.Name, en.GetValueOrDefault(c.NameKey, c.ConceptId), c.Icon)).ToArray(),
            d.Tiles.Select(t => new ParsedTile(t.TileId, t.ConceptA, t.ConceptB)).ToArray(),
            d.Flags.Select(f => new ParsedFlag(f.Name, f.Initial)).ToArray(),
            d.Npcs.Select(n => new ParsedNpc(n.NpcId, texts.GetValueOrDefault(n.NameKey, ""), en.GetValueOrDefault(n.NameKey, ""))).ToArray(),
            d.Conversations.Select(c => new ParsedRow(c.NpcId, c.Board, "", c.Priority, c.Condition)).ToArray(),
            d.Knowledge.Select(k => new ParsedRow(k.NpcId, k.TileId, "", k.Priority, k.Condition)).ToArray(),
            d.Learnable.Select(l => new ParsedRow(l.NpcId, l.TileId, l.From, l.Priority, l.Condition)).ToArray(),
            d.Triggers.Select(t => new ParsedTrigger(t.GroupId, t.NpcId, t.Event.ToString(), t.TileId, t.Condition, t.Priority, t.Weight, t.Repeat.ToString())).ToArray(),
            d.Lines.Select(l => new ParsedLine(l.GroupId, l.Step, l.Speaker, texts.GetValueOrDefault(l.TextKey, ""), Tr(l.TextKey))).ToArray()));
    }

    [JSExport]
    public static string CheckCondition(string text) =>
        DialogueCondition.TryParse(text, out _, out var error) ? "" : error;

    [JSExport]
    public static string CheckBoard(string text) =>
        BoardText.TryParse(text, out _, out var error) ? "" : error;

    [JSExport]
    public static string SimStart(string sheetsJson, string setupJson)
    {
        var data = Import(sheetsJson);
        if (data.HasErrors)
            return Json(new SimError(data.Errors.Select(Issue).ToArray(), "Экспорт содержит ошибки"));
        var setup = JsonSerializer.Deserialize(setupJson, JsonCtx.Default.SimSetup)!;
        _sim = new Simulator(data, setup);
        return Json(_sim.State());
    }

    [JSExport]
    public static string SimConversation(string setupJson)
    {
        if (_sim is null) return "null";
        _sim.Conversation(JsonSerializer.Deserialize(setupJson, JsonCtx.Default.SimSetup)!);
        return Json(_sim.State());
    }

    [JSExport]
    public static string SimPlayer(string tileId, int x, int y, int turns)
    {
        _sim?.Player(tileId, new TilePlacement(x, y, turns));
        return _sim is null ? "null" : Json(_sim.State());
    }

    [JSExport]
    public static string SimNpc()
    {
        _sim?.Npc();
        return _sim is null ? "null" : Json(_sim.State());
    }

    private static ImportedDialogue Import(string sheetsJson)
    {
        var sheets = JsonSerializer.Deserialize(sheetsJson, JsonCtx.Default.DictionaryStringString)!;
        return DialogueImport.Build(sheets, _ => false);
    }

    private static IssueDto Issue(ImportIssue i) =>
        new(i.Severity == IssueSeverity.Error ? "error" : "warning", i.Sheet, i.Row, i.Column, i.Message);

    private static string Summary(ImportedDialogue d) =>
        $"концептов {d.Concepts.Count}, фишек {d.Tiles.Count}, флагов {d.Flags.Count}, персонажей {d.Npcs.Count}, " +
        $"досок {d.Conversations.Count}, знаний {d.Knowledge.Count}, перенимает {d.Learnable.Count}, " +
        $"диалогов {d.Triggers.Count}, реплик {d.Lines.Count}";

    private static string Json<T>(T value) => JsonSerializer.Serialize(value, (System.Text.Json.Serialization.Metadata.JsonTypeInfo<T>)JsonCtx.Default.GetTypeInfo(typeof(T))!);
}

public sealed record IssueDto(string Severity, string Sheet, int Row, string Column, string Message);
public sealed record ValidationResult(IssueDto[] Issues, string Summary);
public sealed record SimError(IssueDto[] Issues, string Error);

public sealed record ParsedConcept(string Id, string Name, string NameEn, string Icon);
public sealed record ParsedTile(string Id, string A, string B);
public sealed record ParsedFlag(string Name, bool Initial);
public sealed record ParsedNpc(string Id, string Name, string NameEn);
public sealed record ParsedRow(string Npc, string Value, string From, int Priority, string Condition);
public sealed record ParsedTrigger(string Group, string Npc, string Event, string Tile, string Condition, int Priority, int Weight, string Repeat);
public sealed record ParsedLine(string Group, int Step, string Speaker, string Text, Dictionary<string, string> Tr);
public sealed record ParsedDto(IssueDto[] Issues, ParsedConcept[] Concepts, ParsedTile[] Tiles, ParsedFlag[] Flags, ParsedNpc[] Npcs,
    ParsedRow[] Boards, ParsedRow[] Knows, ParsedRow[] Learnable, ParsedTrigger[] Triggers, ParsedLine[] Lines);

public sealed record SimSetup(string Npc, string Phase, int Cycle, string[] Flags, string[] PlayerTiles, string Language, bool NewCycle);

public sealed record TileDto(string Id, string A, string B);
public sealed record PlacedDto(string Id, string A, string B, int X, int Y, int Turns, bool Npc);
public sealed record MoveDto(int X, int Y, int Turns);
public sealed record HandDto(string Id, string A, string B, bool Used, MoveDto[] Moves);
public sealed record CandidateDto(string Group, int Priority, int Weight, string Repeat, string Condition, string Status);
public sealed record LogDto(string Kind, string Event, string? Tile, string? Group, string Speaker, string Text, CandidateDto[] Candidates);
public sealed record SimState(
    string? Error, string Npc, string Conversation, int Columns, int Rows, int[][] Blocked,
    PlacedDto[] Played, HandDto[] Hand, TileDto[] NpcTiles, string Turn, string? Unable,
    LogDto[] Log, string[] Learned, string[] PlayerKnows, string[] Flags, string Phase, int Cycle);

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(Dictionary<string, string>))]
[JsonSerializable(typeof(ValidationResult))]
[JsonSerializable(typeof(SimError))]
[JsonSerializable(typeof(ParsedDto))]
[JsonSerializable(typeof(SimSetup))]
[JsonSerializable(typeof(SimState))]
internal partial class JsonCtx : JsonSerializerContext;

// Mirrors UDialogueService.Resolve, NpcDialogue and UChronicleDialogueWidget (session flow and speech events)
// over ImportedDialogue instead of Unreal assets. Keep in step with those files.
public sealed class Simulator
{
    private sealed class NpcState
    {
        public Dictionary<(string, string), int> Learned { get; } = new();
        public List<(string, string)> LearnedOrder { get; } = new();
        public HashSet<(string, string)> PreviouslyPlayed { get; } = new();
        public DialogueMemory Memory { get; } = new();

        public void ResetCycle()
        {
            Learned.Clear();
            LearnedOrder.Clear();
            PreviouslyPlayed.Clear();
            Memory.ResetCycle();
        }
    }

    private readonly record struct ConditionalTile(string TileId, int Priority, DialogueCondition Condition);

    private sealed class World(Simulator sim) : IDialogueWorld
    {
        public bool Flag(string name) => sim._flags.Contains(name);
        public string Phase => sim._phase;
        public int Cycle => sim._cycle;
        public bool PlayerKnows(string tileId) => sim._tiles.TryGetValue(tileId, out var t) && sim._player.Contains(t.Key);
        public bool NpcKnows(string tileId) => sim._tiles.TryGetValue(tileId, out var t) && sim.State(sim._npc).Learned.ContainsKey(t.Key);
        public bool LastTopic(string conceptId) => sim._lastTopic is { } topic && (topic.Item1 == conceptId || topic.Item2 == conceptId);
    }

    private readonly ImportedDialogue _data;
    private readonly Dictionary<string, DialogueTile> _tiles = new();
    private readonly Dictionary<(string, string), string> _tileByKey = new();
    private readonly Dictionary<string, string> _texts = new();
    private readonly Dictionary<string, string> _translated = new();
    private readonly Dictionary<string, NpcState> _states = new();
    private readonly Dictionary<string, DialogueCondition> _conditions = new();
    private readonly World _world;

    private string _npc = "";
    private string _phase = "morning";
    private int _cycle = 1;
    private HashSet<string> _flags = new();
    private readonly HashSet<(string, string)> _player = new();
    private readonly List<(string, string)> _playerOrder = new();
    private (string, string)? _lastTopic;

    private ConditionalTile[] _known = [];
    private Dictionary<(string, string), ConditionalTile> _learnable = new();
    private DialogueScript _script = new([], []);
    private DialogueRules _rules = new(new DialogueBoard(), []);
    private DialogueSession? _session;
    private DialogueTile[] _playerStart = [];
    private readonly List<bool> _npcPlaced = new();
    private readonly List<LogDto> _log = new();
    private string? _error;
    private string _conversation = "";
    private DialogueBoard _board = new();
    private bool _endingQueued;

    public Simulator(ImportedDialogue data, SimSetup setup)
    {
        _data = data;
        _world = new World(this);
        foreach (var t in data.Tiles)
        {
            var tile = new DialogueTile(t.ConceptA, t.ConceptB);
            _tiles[t.TileId] = tile;
            _tileByKey.TryAdd(tile.Key, t.TileId);
        }
        foreach (var (key, text) in data.Texts) _texts[key] = text;
        foreach (var (culture, list) in data.Translations)
            if (string.Equals(culture, setup.Language, StringComparison.OrdinalIgnoreCase))
                foreach (var (key, text) in list) _translated[key] = text;
        foreach (var f in data.Flags.Where(f => f.Initial)) _flags.Add(f.Name);
        Conversation(setup, initial: true);
    }

    private NpcState State(string npc) => _states.TryGetValue(npc, out var s) ? s : _states[npc] = new NpcState();

    private DialogueCondition Condition(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return DialogueCondition.Always;
        if (!_conditions.TryGetValue(text, out var c))
            _conditions[text] = c = DialogueCondition.TryParse(text, out var parsed, out _) ? parsed : DialogueCondition.Always;
        return c;
    }

    // A new conversation; world settings come from the setup panel. NewCycle mirrors UDialogueService.StartNewCycle.
    public void Conversation(SimSetup setup, bool initial = false)
    {
        if (setup.NewCycle)
        {
            _cycle++;
            foreach (var s in _states.Values) s.ResetCycle();
            _flags = _data.Flags.Where(f => f.Initial).Select(f => f.Name).ToHashSet();
        }
        else
        {
            _cycle = Math.Max(1, setup.Cycle);
            _flags = setup.Flags.ToHashSet();
        }
        _phase = DialogueCondition.NormalizePhase(setup.Phase) ?? "morning";
        if (initial || !setup.NewCycle)
        {
            _player.Clear();
            _playerOrder.Clear();
            foreach (var id in setup.PlayerTiles)
                if (_tiles.TryGetValue(id, out var t) && _player.Add(t.Key)) _playerOrder.Add(t.Key);
        }
        _npc = setup.Npc;
        _log.Clear();
        _npcPlaced.Clear();
        _error = null;
        _session = null;
        _lastTopic = null;
        _endingQueued = false;
        Open();
    }

    // UDialogueService.Resolve + UChronicleDialogueWidget.ShowTiles.
    private void Open()
    {
        if (!_data.Npcs.Any(n => n.NpcId == _npc) || _npc == DialogueScript.PlayerSpeaker) { _error = $"Нет персонажа '{_npc}'"; return; }

        _known = _data.Knowledge.Where(k => k.NpcId == _npc)
            .Select(k => new ConditionalTile(k.TileId, k.Priority, Condition(k.Condition))).ToArray();
        _learnable = new();
        foreach (var row in _data.Learnable)
            if (row.NpcId == _npc && (row.From == DialogueScript.PlayerSpeaker || row.From == DialogueImport.Any) && _tiles.TryGetValue(row.TileId, out var t))
                _learnable.TryAdd(t.Key, new ConditionalTile(row.TileId, row.Priority, Condition(row.Condition)));

        var triggers = _data.Triggers.Where(t => t.NpcId == _npc).ToArray();
        var groups = triggers.Select(t => t.GroupId).ToHashSet();
        _script = new DialogueScript(
            triggers.Select(t => new DialogueTrigger(t.GroupId, t.Event, RuleKey(t.TileId), t.Priority, t.Weight, t.Repeat, Condition(t.Condition))),
            _data.Lines.Where(l => groups.Contains(l.GroupId)).Select(l => new DialogueLine(l.GroupId, l.Step, l.Speaker, l.TextKey)));

        var conversations = _data.Conversations.Where(c => c.NpcId == _npc).ToArray();
        var conversation = conversations.Select((c, i) => (c, i))
            .Where(e => Condition(e.c.Condition).Evaluate(_world))
            .OrderByDescending(e => e.c.Priority).ThenBy(e => e.i)
            .Select(e => e.c).FirstOrDefault();
        if (conversations.Length > 0 && conversation is null) { _error = "Ни одна доска не подходит под условия"; return; }
        BoardText.TryParse(conversation?.Board, out var shape, out _);
        _conversation = conversation?.ConversationId ?? "";

        _board = new DialogueBoard(shape?.Columns ?? 10, shape?.Rows ?? 4);
        PlayEvent(DialogueEvent.Start, null);
        _rules = new DialogueRules(_board, shape?.Blocked ?? [], shape?.Start);

        _playerStart = _playerOrder.Select(k => _tiles[_tileByKey[k]]).ToArray();
        if (NpcTiles().Length == 0) { _error = "У персонажа нет фишек при этих условиях"; return; }
        _session = new DialogueSession(_rules, _playerStart, NpcTiles);
        if (_session.Start(State(_npc).PreviouslyPlayed) && _session.StartingTile is { } first)
        {
            _lastTopic = first.Key;
            _npcPlaced.Add(true);
            RecordNpcTile(first);
        }
        OnTurnChanged();
    }

    private (string, string)? RuleKey(string tileId) =>
        tileId.Length > 0 && _tiles.TryGetValue(tileId, out var t) ? (t.First, t.Second) : null;

    // NpcDialogue.CurrentTiles: own tiles whose condition holds, plus learned ones; priority first, table order next.
    private DialogueTile[] NpcTiles()
    {
        var state = State(_npc);
        var own = _known.Where(k => k.Condition.Evaluate(_world) && _tiles.ContainsKey(k.TileId)).Select(k => (Tile: _tiles[k.TileId], k.Priority));
        var learned = state.LearnedOrder.Select(k => (Tile: _tiles[_tileByKey[k]], Priority: state.Learned[k]));
        return own.Concat(learned)
            .Select((e, index) => (e.Tile, e.Priority, index))
            .OrderByDescending(e => e.Priority).ThenBy(e => e.index)
            .Select(e => e.Tile)
            .DistinctBy(t => t.Key)
            .ToArray();
    }

    private void RecordNpcTile(DialogueTile tile)
    {
        var key = tile.Key;
        State(_npc).PreviouslyPlayed.Add(key);
        _lastTopic = key;
        bool isNew = _player.Add(key);
        if (isNew) _playerOrder.Add(key);
        PlayEvent(DialogueEvent.NpcPlays, key);
        if (isNew) PlayEvent(DialogueEvent.NewTile, key);
    }

    public void Player(string tileId, TilePlacement placement)
    {
        if (_session is null || !_tiles.TryGetValue(tileId, out var tile)) return;
        if (!_session.TryPlayer(tile, placement)) return;
        _npcPlaced.Add(false);
        _lastTopic = tile.Key;
        PlayEvent(DialogueEvent.PlayerPlays, tile.Key);
        TryLearnFromPlayer(tile);
        OnTurnChanged();
    }

    public void Npc()
    {
        if (_session is not { Turn: DialogueTurn.Npc } session) return;
        if (session.ChooseNpcMove() is not { } choice || !session.TryNpc(choice.Tile, choice.Move.Placement))
        {
            _log.Add(new LogDto("system", "", null, null, "", "Ход NPC не удался, разговор закрыт", []));
            return;
        }
        _npcPlaced.Add(true);
        RecordNpcTile(choice.Tile);
        OnTurnChanged();
    }

    private void TryLearnFromPlayer(DialogueTile tile)
    {
        var state = State(_npc);
        if (!_learnable.TryGetValue(tile.Key, out var entry) || !entry.Condition.Evaluate(_world) || state.Learned.ContainsKey(tile.Key)) return;
        state.Learned[tile.Key] = entry.Priority;
        state.LearnedOrder.Add(tile.Key);
        _log.Add(new LogDto("learn", "", TileName(tile.Key), null, "", "", []));
    }

    private void OnTurnChanged()
    {
        if (_session is not { Turn: DialogueTurn.Finished } session || _endingQueued) return;
        _endingQueued = true;
        var noMoves = session.UnableToPlay == DialogueTurn.Player ? DialogueEvent.NoMovesPlayer : DialogueEvent.NoMovesNpc;
        if (!PlayEvent(noMoves, null) && !PlayEvent(DialogueEvent.End, null))
            _log.Add(new LogDto("line", "End", null, null, _npc, "...", []));
    }

    // NpcDialogue.Lines plus a report of every trigger that answered the event and why it did or did not play.
    private bool PlayEvent(DialogueEvent e, (string, string)? tile)
    {
        var memory = State(_npc).Memory;
        var answering = _script.Triggers
            .Where(t => (t.Event == e || t.Event == DialogueEvent.TilePlayed && e is DialogueEvent.NpcPlays or DialogueEvent.PlayerPlays)
                        && (t.Tile is null || t.Tile == tile))
            .DistinctBy(t => t.GroupId).ToArray();
        var status = answering.ToDictionary(t => t.GroupId, t => Status(t, memory));

        var lines = _script.Lines(e, tile, memory, null, _world);
        string? chosen = lines.Count > 0 ? lines[0].GroupId : null;
        var candidates = answering.Select(t => new CandidateDto(t.GroupId, t.Priority, t.Weight, t.Repeat.ToString(),
            t.Condition?.Text ?? "", t.GroupId == chosen ? "played" : status[t.GroupId])).ToArray();
        string tileName = tile is { } k ? TileName(k) : "";
        if (lines.Count == 0)
        {
            _log.Add(new LogDto("event", e.ToString(), tileName, null, "", "", candidates));
            return false;
        }
        _log.Add(new LogDto("event", e.ToString(), tileName, chosen, "", "", candidates));
        foreach (var line in lines)
            _log.Add(new LogDto("line", e.ToString(), tileName, line.GroupId, line.Speaker, Text(line.TextKey), []));
        return true;
    }

    private string Status(DialogueTrigger t, DialogueMemory memory)
    {
        if (t.Weight <= 0) return "weight0";
        if (t.Repeat == DialogueRepeat.Once && memory.PlayedEver.Contains(t.GroupId)) return "playedOnce";
        if (t.Repeat == DialogueRepeat.OncePerCycle && memory.PlayedThisCycle.Contains(t.GroupId)) return "playedCycle";
        if (t.Condition is { } c && !c.Evaluate(_world)) return "condition";
        return "lower";
    }

    private string Text(string key) => _translated.GetValueOrDefault(key) ?? _texts.GetValueOrDefault(key) ?? $"<{key}>";

    private string TileName((string, string) key) => _tileByKey.GetValueOrDefault(key) ?? $"{key.Item1}_{key.Item2}";

    public SimState State()
    {
        var hand = _playerStart.Select(t => new HandDto(TileName(t.Key), t.First, t.Second, _rules.IsUsed(t),
            (_session?.PlayerMoves(t) ?? []).Select(m => new MoveDto(m.Placement.X, m.Placement.Y, m.Placement.Turns)).ToArray())).ToArray();
        var played = _rules.Played.Select((p, i) => new PlacedDto(TileName(p.Tile.Key), p.Tile.First, p.Tile.Second,
            p.Placement.X, p.Placement.Y, p.Placement.Turns, i < _npcPlaced.Count && _npcPlaced[i])).ToArray();
        var state = State(_npc);
        return new SimState(_error, _npc, _conversation, _board.Columns, _board.Rows,
            _rules.Blocked.Select(c => new[] { c.X, c.Y }).ToArray(), played, hand,
            (_session is null ? [] : NpcTiles()).Select(t => new TileDto(TileName(t.Key), t.First, t.Second)).ToArray(),
            _session?.Turn.ToString() ?? "Finished", _session?.UnableToPlay?.ToString(), _log.ToArray(),
            state.LearnedOrder.Select(TileName).ToArray(), _playerOrder.Select(TileName).ToArray(),
            _flags.Order().ToArray(), _phase, _cycle);
    }
}
