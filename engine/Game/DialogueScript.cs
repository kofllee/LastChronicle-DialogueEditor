namespace LastChronicle.Features.Dialogue;

// Engine-independent dialogue content: which lines play for an event, and board text parsing.

// TilePlayed answers both NpcPlays and PlayerPlays.
public enum DialogueEvent { Start, NpcPlays, PlayerPlays, End, NoMovesNpc, NoMovesPlayer, NewTile, TilePlayed }

public enum DialogueRepeat { Always, OncePerCycle, Once }

public readonly record struct DialogueTrigger(string GroupId, DialogueEvent Event, (string, string)? Tile,
    int Priority = 0, int Weight = 1, DialogueRepeat Repeat = DialogueRepeat.Always, DialogueCondition? Condition = null);

// Speaker: "Player", an NpcId, or empty for a stage direction without a speaker.
public readonly record struct DialogueLine(string GroupId, int Step, string Speaker, string TextKey);

// Which groups already played; kept per NPC for the cycle and for the whole game.
public sealed class DialogueMemory
{
    public HashSet<string> PlayedThisCycle { get; } = [];
    public HashSet<string> PlayedEver { get; } = [];
    public void ResetCycle() => PlayedThisCycle.Clear();
}

public sealed class DialogueScript
{
    public const string PlayerSpeaker = "Player";

    private readonly DialogueTrigger[] _triggers;
    private readonly Dictionary<string, DialogueLine[]> _groups;

    public DialogueScript(IEnumerable<DialogueTrigger> triggers, IEnumerable<DialogueLine> lines)
    {
        _triggers = triggers.ToArray();
        _groups = lines.GroupBy(l => l.GroupId)
            .ToDictionary(g => g.Key, g => g.OrderBy(l => l.Step).ToArray());
    }

    public bool Has(DialogueEvent e) => _triggers.Any(t => Answers(t.Event, e));

    // For the debug listing (DlgList / DlgPlay): all triggers in sheet order and the lines of one group.
    public IReadOnlyList<DialogueTrigger> Triggers => _triggers;
    public IReadOnlyList<DialogueLine> Group(string groupId) => _groups.TryGetValue(groupId, out var lines) ? lines : [];

    // Repeat and condition only; the event and tile are matched by Lines.
    public static bool IsAvailable(DialogueTrigger t, DialogueMemory? memory, IDialogueWorld? world) =>
        t.Weight > 0 && Available(t, memory) && (world is null || t.Condition is null || t.Condition.Evaluate(world));

    private static bool Answers(DialogueEvent trigger, DialogueEvent e) =>
        trigger == e || trigger == DialogueEvent.TilePlayed && e is DialogueEvent.NpcPlays or DialogueEvent.PlayerPlays;

    // Highest priority among available groups; equal priorities are chosen by weight.
    // A trigger without a tile answers any tile.
    public IReadOnlyList<DialogueLine> Lines(DialogueEvent e, (string, string)? tile = null,
        DialogueMemory? memory = null, Random? random = null, IDialogueWorld? world = null)
    {
        var candidates = _triggers
            .Where(t => Answers(t.Event, e) && (t.Tile is null || t.Tile == tile) && _groups.ContainsKey(t.GroupId) && IsAvailable(t, memory, world))
            .DistinctBy(t => t.GroupId)
            .ToArray();
        if (candidates.Length == 0) return [];

        int top = candidates.Max(t => t.Priority);
        var pool = candidates.Where(t => t.Priority == top).ToArray();
        var chosen = pool[0];
        if (pool.Length > 1)
        {
            int roll = (random ?? Random.Shared).Next(pool.Sum(t => t.Weight));
            foreach (var t in pool)
            {
                if (roll < t.Weight) { chosen = t; break; }
                roll -= t.Weight;
            }
        }
        memory?.PlayedThisCycle.Add(chosen.GroupId);
        memory?.PlayedEver.Add(chosen.GroupId);
        return _groups[chosen.GroupId];
    }

    private static bool Available(DialogueTrigger t, DialogueMemory? memory) => memory is null || t.Repeat switch
    {
        DialogueRepeat.OncePerCycle => !memory.PlayedThisCycle.Contains(t.GroupId),
        DialogueRepeat.Once => !memory.PlayedEver.Contains(t.GroupId),
        _ => true,
    };
}

// Start: where the NPC puts the first tile (null = nearest free place to the centre).
public sealed record BoardShape(int Columns, int Rows, IReadOnlyList<BoardCell> Blocked, TilePlacement? Start = null);

public static class BoardText
{
    // Rows top to bottom separated by '/' or new lines: '.' free, '#' obstacle,
    // '1' and '2' the first tile of the NPC (its first and second concept), two neighbouring cells.
    public static bool TryParse(string? text, out BoardShape? layout, out string error)
    {
        layout = null;
        error = "";
        if (string.IsNullOrWhiteSpace(text)) return true;

        var rows = text.Split(['/', '\n'], StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        int columns = rows[0].Length;
        var blocked = new List<BoardCell>();
        BoardCell? first = null, second = null;
        for (int y = 0; y < rows.Length; y++)
        {
            if (rows[y].Length != columns)
            {
                error = $"row {y + 1} has {rows[y].Length} cells, expected {columns}";
                return false;
            }
            for (int x = 0; x < columns; x++)
            {
                switch (rows[y][x])
                {
                    case '.': break;
                    case '#': blocked.Add(new BoardCell(x, y)); break;
                    case '1' or '2':
                        ref BoardCell? mark = ref rows[y][x] == '1' ? ref first : ref second;
                        if (mark is not null)
                        {
                            error = $"start cell '{rows[y][x]}' is set twice";
                            return false;
                        }
                        mark = new BoardCell(x, y);
                        break;
                    default:
                        error = $"unknown cell '{rows[y][x]}' at {x},{y}";
                        return false;
                }
            }
        }
        TilePlacement? start = null;
        if (first is { } a && second is { } b)
        {
            var d = b - a;
            int turns = Array.IndexOf(Directions, d);
            if (turns < 0)
            {
                error = "start cells '1' and '2' must be neighbours";
                return false;
            }
            start = new TilePlacement(Math.Min(a.X, b.X) * 2, Math.Min(a.Y, b.Y) * 2, turns);
        }
        else if (first is not null || second is not null)
        {
            error = "start needs both cells '1' and '2'";
            return false;
        }
        layout = new BoardShape(columns, rows.Length, blocked, start);
        return true;
    }

    // Same order as TilePlacement.Turns: the second half lies right, down, left, up of the first.
    private static readonly BoardCell[] Directions = [new(1, 0), new(0, 1), new(-1, 0), new(0, -1)];
}
