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

1. Create a Google OAuth web client and enable Google in Supabase Authentication → Sign In / Providers. Use the callback URL shown by Supabase. Enable new user sign-ups so editors can sign in with Google for the first time. Disable the Email provider if this project only uses Google login.
2. In Authentication → URL Configuration, use the Pages URL as the Site URL and allow that URL as a redirect.
3. In SQL Editor, run `supabase/schema.sql`. On an existing site, coordinate this with the Google-login deployment because the old email-only sessions will no longer have editor permissions.
4. Add the exact Google email addresses of the owner and each editor to the allowlist using SQL Editor. The list starts empty. To revoke access, delete that email from the table.
   ```sql
   insert into public.editor_allowlist (email)
   values (lower('owner@example.com')), (lower('editor@example.com'))
   on conflict do nothing;
   ```
   To let any verified Google account in (open testing), add the row `all`; delete it to go back to the list:
   ```sql
   insert into public.editor_allowlist (email) values ('all') on conflict do nothing;
   delete from public.editor_allowlist where email = 'all';
   ```
5. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` (publishable key) for the build.

## Export to the game

Export page → **Отправить в игру** stores the sheets and icons as the latest export.
Unreal reads it via `latest_export(token)`; the token and ini snippet are on the Export page.
**.zip** gives the same sheets as CSV plus `Icons/*.png` for offline import.
**Загрузить таблицу** imports the old sheet (CSV files or a zip) and replaces all data.
