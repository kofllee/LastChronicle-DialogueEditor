namespace LastChronicle.Features.Dialogue;

public readonly record struct BoardCell(int X, int Y)
{
    public static BoardCell operator +(BoardCell a, BoardCell b) => new(a.X + b.X, a.Y + b.Y);
    public static BoardCell operator -(BoardCell a, BoardCell b) => new(a.X - b.X, a.Y - b.Y);
    public static BoardCell operator *(BoardCell a, int n) => new(a.X * n, a.Y * n);
}

public readonly record struct DialogueTile(string First, string Second)
{
    public bool IsValid => !string.IsNullOrWhiteSpace(First) && !string.IsNullOrWhiteSpace(Second);
    public bool IsDouble => First == Second;
    public (string, string) Key => string.CompareOrdinal(First, Second) <= 0 ? (First, Second) : (Second, First);
}

public readonly record struct OpenEnd(BoardCell Center, BoardCell Inward, string Concept, BoardCell OnlyDirection = default)
{
    public bool Allows(BoardCell direction) => direction != Inward && (OnlyDirection == default || direction == OnlyDirection);
}
public readonly record struct PlayedTile(DialogueTile Tile, TilePlacement Placement);
public readonly record struct LegalMove(TilePlacement Placement, OpenEnd Connection, BoardCell Direction, bool Cross = false, bool MatchesFirst = true);

public sealed class DialogueRules
{
    private static readonly BoardCell[] Directions = [new(1, 0), new(0, 1), new(-1, 0), new(0, -1)];
    private readonly DialogueBoard _board;
    private readonly HashSet<BoardCell> _blocked;
    private readonly List<PlayedTile> _played = new();
    private readonly List<OpenEnd> _ends = new();
    private readonly HashSet<(string, string)> _used = new();

    private readonly TilePlacement? _start;

    public DialogueRules(DialogueBoard board, IEnumerable<BoardCell> blocked, TilePlacement? start = null)
    {
        _board = board;
        _start = start;
        _blocked = blocked.Where(c => c.X >= 0 && c.X < board.Columns && c.Y >= 0 && c.Y < board.Rows).ToHashSet();
    }

    public IReadOnlyCollection<BoardCell> Blocked => _blocked;
    public IReadOnlyList<PlayedTile> Played => _played;
    public IReadOnlyList<OpenEnd> OpenEnds => _ends;
    public bool IsUsed(DialogueTile tile) => _used.Contains(tile.Key);

    public bool Fits(TilePlacement p)
    {
        if (p.Turns is < 0 or > 3 || !_board.Fits(p, _played.Select(t => t.Placement)))
            return false;
        for (int y = p.Y / 2; y <= (p.Y + p.Height - 1) / 2; y++)
        for (int x = p.X / 2; x <= (p.X + p.Width - 1) / 2; x++)
            if (_blocked.Contains(new(x, y))) return false;
        return true;
    }

    public TilePlacement? FindStartingPlacement()
    {
        // The board may name the place of the first tile; otherwise the nearest free place to the centre.
        if (_start is { } start && Fits(start)) return start;
        TilePlacement? best = null;
        double bestDistance = double.PositiveInfinity;
        for (int turn = 0; turn < 2; turn++)
        for (int y = 0; y < _board.MicroRows; y += 2)
        for (int x = 0; x < _board.MicroColumns; x += 2)
        {
            var p = new TilePlacement(x, y, turn);
            if (!Fits(p)) continue;
            double dx = x + p.Width / 2.0 - _board.Columns;
            double dy = y + p.Height / 2.0 - _board.Rows;
            double distance = dx * dx + dy * dy;
            if (distance >= bestDistance) continue;
            best = p;
            bestDistance = distance;
        }
        return best;
    }

    public bool TryStart(DialogueTile tile, TilePlacement p)
    {
        if (_played.Count != 0 || !tile.IsValid || !Fits(p)) return false;
        var (first, second) = Ends(tile, p);
        _ends.Add(first);
        _ends.Add(second);
        Record(tile, p);
        return true;
    }

    public IReadOnlyList<LegalMove> GetLegalMoves(DialogueTile tile)
    {
        var moves = new List<LegalMove>();
        if (!tile.IsValid || IsUsed(tile)) return moves;
        var seen = new HashSet<TilePlacement>();
        foreach (var end in _ends)
        {
            if (end.Concept != tile.First && end.Concept != tile.Second) continue;
            foreach (var direction in Directions)
            {
                if (!end.Allows(direction)) continue;
                var matched = end.Center + direction * 2;
                for (int turn = 0; turn < 4; turn++)
                {
                    var axis = Directions[turn];
                    if (tile.IsDouble && axis.X * direction.X + axis.Y * direction.Y == 0)
                    {
                        var cross = new TilePlacement(matched.X - (turn % 2 == 0 ? 2 : 1),
                            matched.Y - (turn % 2 == 0 ? 1 : 2), turn);
                        if (Fits(cross) && seen.Add(cross)) moves.Add(new(cross, end, direction, true));
                    }
                    for (int half = 0; half < 2; half++)
                    {
                        bool first = half == 0;
                        if (end.Concept != (first ? tile.First : tile.Second)) continue;
                        var other = matched + axis * (first ? 2 : -2);
                        var p = new TilePlacement(Math.Min(matched.X, other.X) - 1, Math.Min(matched.Y, other.Y) - 1, turn);
                        if (Fits(p) && seen.Add(p)) moves.Add(new(p, end, direction, false, first));
                    }
                }
            }
        }
        return moves;
    }

    public bool CanPlay(DialogueTile tile, TilePlacement p) => GetLegalMoves(tile).Any(m => m.Placement == p);

    public bool TryPlay(DialogueTile tile, TilePlacement p)
    {
        foreach (var move in GetLegalMoves(tile))
        {
            if (move.Placement != p) continue;
            var (first, second) = Ends(tile, p);
            _ends.Remove(move.Connection);
            if (move.Cross)
            {
                var center = move.Connection.Center + move.Direction * 2;
                var side = new BoardCell(-move.Direction.Y, move.Direction.X);
                _ends.Add(new(center, move.Direction * -1, tile.First, move.Direction));
                _ends.Add(new(center + side, side * -1, tile.First, side));
                _ends.Add(new(center - side, side, tile.First, side * -1));
            }
            else
                _ends.Add(move.MatchesFirst ? second : first);
            Record(tile, p);
            return true;
        }
        return false;
    }

    private void Record(DialogueTile tile, TilePlacement p)
    {
        _played.Add(new(tile, p));
        _used.Add(tile.Key);
    }

    private static (OpenEnd First, OpenEnd Second) Ends(DialogueTile tile, TilePlacement p)
    {
        var direction = Directions[p.Turns];
        var first = new BoardCell(p.X + (p.Turns == 2 ? 3 : 1), p.Y + (p.Turns == 3 ? 3 : 1));
        return (new(first, direction, tile.First), new(first + direction * 2, direction * -1, tile.Second));
    }
}
