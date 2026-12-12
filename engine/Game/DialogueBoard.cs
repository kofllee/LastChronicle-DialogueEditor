namespace LastChronicle.Features.Dialogue;

// Coordinates are half-cell units; ordinary tiles occupy 4x2 or 2x4.
public readonly record struct TilePlacement(int X, int Y, int Turns)
{
    public int Width => Turns % 2 == 0 ? 4 : 2;
    public int Height => Turns % 2 == 0 ? 2 : 4;

    public bool Overlaps(TilePlacement other) =>
        X < other.X + other.Width && X + Width > other.X &&
        Y < other.Y + other.Height && Y + Height > other.Y;
}

public sealed class DialogueBoard
{
    public int Columns { get; }
    public int Rows { get; }
    public int MicroColumns => Columns * 2;
    public int MicroRows => Rows * 2;

    public DialogueBoard(int columns = 10, int rows = 4)
    {
        Columns = Math.Clamp(columns, 1, 128);
        Rows = Math.Clamp(rows, 1, 128);
    }

    public BoardLayout CalculateLayout(double width, double height)
    {
        double cell = Math.Max(0, Math.Min(width / Columns, height / Rows));
        return new BoardLayout(cell, (width - cell * Columns) / 2, (height - cell * Rows) / 2);
    }

    public bool Fits(TilePlacement placement, IEnumerable<TilePlacement> others) =>
        placement.X >= 0 && placement.Y >= 0 &&
        placement.X + placement.Width <= MicroColumns &&
        placement.Y + placement.Height <= MicroRows &&
        !others.Any(placement.Overlaps);
}

public readonly record struct BoardLayout(double Cell, double X, double Y);
