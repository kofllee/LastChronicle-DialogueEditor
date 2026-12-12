namespace LastChronicle.Features.Dialogue;

// Condition cell syntax. Parts are joined with ',' or '&&' (all must hold) and '||' (any must hold);
// '&&' binds tighter than '||', parentheses group, '!' negates a part or a group:
//   flag:GateOpen, (time=night || cycle>=3)      !(knows:Tower_Guard || flag:Seen)
// Parts:
//   time=morning|noon       phase of the day: morning, noon, evening, night (утро, полдень, вечер, ночь)
//   flag:GateOpen           world flag is set
//   knows:Tower_Guard       the player knows the tile
//   npcKnows:Tower_Guard    this NPC heard the tile during the current cycle
//   cycle>=2                cycle number compared with =, !=, <, <=, >, >=
//   lastTopic:tower         the last tile placed in this conversation contains the concept

public interface IDialogueWorld
{
    bool Flag(string name);
    string Phase { get; }
    int Cycle { get; }
    bool PlayerKnows(string tileId);
    bool NpcKnows(string tileId);
    bool LastTopic(string conceptId);
}

public enum ConditionKind { Time, Flag, Knows, NpcKnows, Cycle, LastTopic }

public readonly record struct ConditionPart(ConditionKind Kind, bool Negated, string Value, string Op = "", int Number = 0);

public sealed class DialogueCondition
{
    public static readonly DialogueCondition Always = new(null, [], "");
    public static readonly string[] Phases = ["morning", "noon", "evening", "night"];

    private static readonly Dictionary<string, string> PhaseAliases = new(StringComparer.OrdinalIgnoreCase)
    {
        ["morning"] = "morning", ["утро"] = "morning",
        ["noon"] = "noon", ["полдень"] = "noon", ["день"] = "noon",
        ["evening"] = "evening", ["вечер"] = "evening",
        ["night"] = "night", ["ночь"] = "night",
    };

    // Expression tree: a part, a negation, all of (And) or any of (Or).
    private abstract record Node;
    private sealed record PartNode(ConditionPart Part) : Node;
    private sealed record NotNode(Node Inner) : Node;
    private sealed record AndNode(Node[] Items) : Node;
    private sealed record OrNode(Node[] Items) : Node;

    private readonly Node? _root;

    private DialogueCondition(Node? root, ConditionPart[] parts, string text) { _root = root; Parts = parts; Text = text; }

    // Every part of the condition, for reference checks; Negated is set for a part written as "!part".
    public IReadOnlyList<ConditionPart> Parts { get; }
    public string Text { get; }

    public static string? NormalizePhase(string value) => PhaseAliases.GetValueOrDefault(value.Trim());

    public static DialogueCondition Parse(string? text) =>
        TryParse(text, out var c, out var error) ? c : throw new FormatException(error);

    public static bool TryParse(string? text, out DialogueCondition condition, out string error)
    {
        condition = Always;
        error = "";
        if (string.IsNullOrWhiteSpace(text)) return true;
        var parser = new Parser(text);
        var root = parser.Expression();
        if (parser.Error is null && !parser.AtEnd) parser.Fail(parser.Peek() == ")" ? "unbalanced parentheses: extra ')'" : $"unexpected '{parser.Peek()}'");
        if (parser.Error is not null) { error = parser.Error; return false; }
        condition = new DialogueCondition(root, parser.Parts.ToArray(), text.Trim());
        return true;
    }

    // Rebuilds the condition with every part replaced by map(part) (normalized ids); null drops the part.
    public string Rewrite(Func<ConditionPart, string?> map) => _root is null ? "" : Write(_root, map, top: true) ?? "";

    private static string? Write(Node node, Func<ConditionPart, string?> map, bool top)
    {
        switch (node)
        {
            case PartNode p: return map(p.Part);
            case NotNode n:
                var inner = Write(n.Inner, map, top: false);
                return inner is null ? null : n.Inner is PartNode ? "!" + inner : $"!({inner})";
            case AndNode a:
                var all = a.Items.Select(i => Write(i, map, top: false)).Where(x => x is not null).ToArray();
                return all.Length == 0 ? null : string.Join(", ", all);
            case OrNode o:
                var any = o.Items.Select(i => Write(i, map, top: false)).Where(x => x is not null).ToArray();
                if (any.Length == 0) return null;
                var joined = string.Join(" || ", any);
                return top || any.Length == 1 ? joined : $"({joined})";
        }
        return null;
    }

    private sealed class Parser(string text)
    {
        private int _pos;
        public string? Error { get; private set; }
        public List<ConditionPart> Parts { get; } = new();

        public void Fail(string message) => Error ??= message;

        private void Skip() { while (_pos < text.Length && char.IsWhiteSpace(text[_pos])) _pos++; }

        public bool AtEnd { get { Skip(); return _pos >= text.Length; } }

        public string Peek()
        {
            Skip();
            if (_pos >= text.Length) return "";
            if (Starts("&&") || Starts("||")) return text.Substring(_pos, 2);
            return text[_pos].ToString();
        }

        private bool Starts(string s) => string.CompareOrdinal(text, _pos, s, 0, s.Length) == 0;

        private bool Eat(string s)
        {
            Skip();
            if (!Starts(s)) return false;
            _pos += s.Length;
            return true;
        }

        public Node? Expression()
        {
            var items = new List<Node>();
            do
            {
                if (And() is { } n) items.Add(n);
                else return null;
            } while (Error is null && Eat("||"));
            return items.Count == 1 ? items[0] : new OrNode(items.ToArray());
        }

        private Node? And()
        {
            var items = new List<Node>();
            do
            {
                if (Unary() is { } n) items.Add(n);
                else return null;
            } while (Error is null && (Eat("&&") || Eat(",") || Eat(";")));
            return items.Count == 1 ? items[0] : new AndNode(items.ToArray());
        }

        private Node? Unary()
        {
            Skip();
            if (_pos < text.Length && text[_pos] == '!' && !Starts("!="))
            {
                _pos++;
                Skip();
                if (_pos < text.Length && text[_pos] != '(')
                {
                    // "!part": kept on the part itself, as before.
                    var part = Atom(negated: true);
                    return part;
                }
                return Unary() is { } inner ? new NotNode(inner) : null;
            }
            if (Eat("("))
            {
                var inner = Expression();
                if (Error is not null) return null;
                if (!Eat(")")) { Fail("unbalanced parentheses: missing ')'"); return null; }
                return inner;
            }
            return Atom(negated: false);
        }

        private Node? Atom(bool negated)
        {
            Skip();
            int start = _pos;
            while (_pos < text.Length && text[_pos] is not ('(' or ')' or ',' or ';') && !Starts("&&") && !Starts("||")) _pos++;
            string raw = text[start.._pos].Trim();
            if (raw.Length == 0)
            {
                Fail(_pos >= text.Length ? "condition ends with an operator" : $"missing condition before '{Peek()}'");
                return null;
            }
            if (!TryPart(raw, negated, out var part, out var error)) { Fail(error); return null; }
            Parts.Add(part);
            return new PartNode(part);
        }
    }

    private static bool TryPart(string part, bool negated, out ConditionPart result, out string error)
    {
        string raw = negated ? "!" + part : part;
        error = "";
        result = default;
        if (TryPrefix(part, "flag:", out var flag) || TryPrefix(part, "флаг:", out flag))
            result = new(ConditionKind.Flag, negated, flag);
        else if (TryPrefix(part, "npcKnows:", out var npcTile) || TryPrefix(part, "нпсзнает:", out npcTile))
            result = new(ConditionKind.NpcKnows, negated, npcTile);
        else if (TryPrefix(part, "knows:", out var tile) || TryPrefix(part, "знает:", out tile))
            result = new(ConditionKind.Knows, negated, tile);
        else if (TryPrefix(part, "lastTopic:", out var topic) || TryPrefix(part, "тема:", out topic))
            result = new(ConditionKind.LastTopic, negated, topic);
        else if (TryPrefix(part, "time=", out var phases) || TryPrefix(part, "время=", out phases))
        {
            var normalized = new List<string>();
            foreach (var p in phases.Split('|', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
            {
                if (NormalizePhase(p) is not { } phase)
                {
                    error = $"unknown time of day '{p}' in '{raw}' (allowed: morning, noon, evening, night)";
                    return false;
                }
                normalized.Add(phase);
            }
            if (normalized.Count == 0) { error = $"no time of day in '{raw}'"; return false; }
            result = new(ConditionKind.Time, negated, string.Join('|', normalized));
        }
        else if (TryCycle(part, out var op, out int number))
            result = new(ConditionKind.Cycle, negated, "", op, number);
        else
        {
            error = $"unknown condition '{raw}' (allowed: time=, flag:, knows:, npcKnows:, cycle>=, lastTopic:)";
            return false;
        }
        if (result.Kind != ConditionKind.Time && result.Kind != ConditionKind.Cycle && result.Value.Length == 0)
        {
            error = $"empty value in '{raw}'";
            return false;
        }
        return true;
    }

    public bool Evaluate(IDialogueWorld world) => _root is null || Eval(_root, world);

    private static bool Eval(Node node, IDialogueWorld world) => node switch
    {
        PartNode p => Holds(p.Part, world) != p.Part.Negated,
        NotNode n => !Eval(n.Inner, world),
        AndNode a => a.Items.All(i => Eval(i, world)),
        OrNode o => o.Items.Any(i => Eval(i, world)),
        _ => true,
    };

    private static bool Holds(ConditionPart p, IDialogueWorld world) => p.Kind switch
    {
        ConditionKind.Time => p.Value.Split('|').Contains(world.Phase),
        ConditionKind.Flag => world.Flag(p.Value),
        ConditionKind.Knows => world.PlayerKnows(p.Value),
        ConditionKind.NpcKnows => world.NpcKnows(p.Value),
        ConditionKind.LastTopic => world.LastTopic(p.Value),
        ConditionKind.Cycle => p.Op switch
        {
            "=" or "==" => world.Cycle == p.Number,
            "!=" => world.Cycle != p.Number,
            "<" => world.Cycle < p.Number,
            "<=" => world.Cycle <= p.Number,
            ">" => world.Cycle > p.Number,
            _ => world.Cycle >= p.Number,
        },
        _ => true,
    };

    private static bool TryPrefix(string part, string prefix, out string value)
    {
        value = part.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? part[prefix.Length..].Trim() : "";
        return part.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }

    private static bool TryCycle(string part, out string op, out int number)
    {
        op = "";
        number = 0;
        string rest;
        if (part.StartsWith("cycle", StringComparison.OrdinalIgnoreCase)) rest = part[5..].Trim();
        else if (part.StartsWith("цикл", StringComparison.OrdinalIgnoreCase)) rest = part[4..].Trim();
        else return false;
        foreach (var candidate in new[] { ">=", "<=", "!=", "==", "=", "<", ">" })
            if (rest.StartsWith(candidate))
            {
                op = candidate;
                return int.TryParse(rest[candidate.Length..].Trim(), out number);
            }
        return false;
    }
}
