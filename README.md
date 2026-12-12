# Last Chronicle · Dialogue Editor

Editor for Last Chronicle dialogues, tiles, starting tiles and boards, with a conversation simulator that runs the game's own C# dialogue code (WebAssembly).

## Run

```
npm install
npm run engine   # builds engine/ (.NET 10) into public/engine
npm run dev      # http://localhost:5180  (?local = browser storage, no login)
```

`npm run sync-engine` copies the dialogue C# files from `../LastChronicle` before `npm run engine`.

## Supabase (one-time)

1. SQL Editor → run `supabase/schema.sql`.
2. Authentication → Users → Add user → Send invitation for each editor (no passwords: sign-in is a link or code by email). Sign-ups stay off.
   Authentication → URL Configuration: Site URL = the Pages address.
3. `.env`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY` (publishable key).

## Export to the game

Export page → **Отправить в игру** stores the sheets and icons as the latest export.
Unreal reads it via `latest_export(token)`; the token and ini snippet are on the Export page.
**.zip** gives the same sheets as CSV plus `Icons/*.png` for offline import.
**Загрузить таблицу** imports the old sheet (CSV files or a zip) and replaces all data.
