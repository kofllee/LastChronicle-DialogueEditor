namespace LastChronicle.Features.Dialogue;

public enum DialogueTurn { Player, Npc, Finished }

public sealed class DialogueSession
{
    private readonly DialogueTile[] _player;
    private readonly Func<IEnumerable<DialogueTile>> _npcSource;
    // NPC tiles are re-read before every NPC decision: conditions may change during the conversation.
    private DialogueTile[] _npc => _npcSource().Where(t => t.IsValid).DistinctBy(t => t.Key).ToArray();
    public DialogueRules Rules { get; }
    public DialogueTurn Turn { get; private set; } = DialogueTurn.Npc;
    public DialogueTurn? UnableToPlay { get; private set; }
    public DialogueTile? StartingTile { get; private set; }

    public DialogueSession(DialogueRules rules, IEnumerable<DialogueTile> player, IEnumerable<DialogueTile> npc)
        : this(rules, player, ConstantTiles(npc)) { }

    public DialogueSession(DialogueRules rules, IEnumerable<DialogueTile> player, Func<IEnumerable<DialogueTile>> npc)
    {
        Rules = rules;
        _player = player.Where(t => t.IsValid).DistinctBy(t => t.Key).ToArray();
        _npcSource = npc;
    }

    private static Func<IEnumerable<DialogueTile>> ConstantTiles(IEnumerable<DialogueTile> tiles)
    {
        var fixedTiles = tiles.ToArray();
        return () => fixedTiles;
    }

    public bool Start(IReadOnlySet<(string, string)> previousNpcTiles)
    {
        if (StartingTile is not null || Turn != DialogueTurn.Npc) return false;
        if (Rules.FindStartingPlacement() is not { } p)
        {
            Finish(DialogueTurn.Npc);
            return false;
        }
        foreach (var tile in _npc)
        {
            if (previousNpcTiles.Contains(tile.Key) || !Rules.TryStart(tile, p)) continue;
            StartingTile = tile;
            Next(DialogueTurn.Player);
            return true;
        }
        Finish(DialogueTurn.Npc);
        return false;
    }

    public IReadOnlyList<LegalMove> PlayerMoves(DialogueTile tile) =>
        Turn == DialogueTurn.Player && _player.Any(t => t.Key == tile.Key) ? Rules.GetLegalMoves(tile) : [];

    public bool TryPlayer(DialogueTile tile, TilePlacement placement)
    {
        if (!PlayerMoves(tile).Any(m => m.Placement == placement) || !Rules.TryPlay(tile, placement)) return false;
        Next(DialogueTurn.Npc);
        return true;
    }

    public (DialogueTile Tile, LegalMove Move)? ChooseNpcMove()
    {
        if (Turn != DialogueTurn.Npc || StartingTile is null) return null;
        foreach (var tile in _npc)
        {
            var moves = Rules.GetLegalMoves(tile);
            if (moves.Count > 0) return (tile, moves[0]);
        }
        return null;
    }

    public bool TryNpc(DialogueTile tile, TilePlacement placement)
    {
        if (Turn != DialogueTurn.Npc || StartingTile is null || !_npc.Any(t => t.Key == tile.Key) ||
            !Rules.TryPlay(tile, placement)) return false;
        Next(DialogueTurn.Player);
        return true;
    }

    private void Next(DialogueTurn next)
    {
        var tiles = next == DialogueTurn.Player ? _player : _npc;
        if (tiles.Any(t => Rules.GetLegalMoves(t).Count > 0))
            Turn = next;
        else
            Finish(next);
    }

    private void Finish(DialogueTurn unable)
    {
        Turn = DialogueTurn.Finished;
        UnableToPlay = unable;
    }
}
