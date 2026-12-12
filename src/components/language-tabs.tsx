import { useEffect, useState, type ReactNode } from "react";
import { LANGUAGE_NAME } from "@/lib/model";
import { cn } from "@/lib/utils";

export function LanguageTabs({ languages, active, onToggle, value, filled, className }: {
  languages: string[];
  active: string[];
  onToggle: (language: string) => void;
  value?: (language: string) => string;
  filled?: (language: string) => boolean;
  className?: string;
}) {
  if (!languages.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {languages.map((lang) => {
        const text = value?.(lang);
        const pressed = active.includes(lang);
        const complete = filled?.(lang) ?? Boolean(text?.trim());
        const language = LANGUAGE_NAME[lang] ?? lang;
        return (
          <button key={lang} type="button" aria-pressed={pressed}
            data-editor-language={value ? "Name_" + lang : undefined}
            aria-label={language}
            title={text?.trim() || (complete ? language : "Нет перевода: " + language)}
            onClick={() => onToggle(lang)}
            className={cn(
              "nodrag nopan cursor-pointer rounded px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide transition-colors hover:bg-stone-300 dark:hover:bg-[#46413e] hover:text-stone-700",
              complete ? "bg-stone-200 text-stone-700" : "border border-dashed border-stone-300 text-stone-400 hover:border-stone-500",
              pressed && "ring-2 ring-sky-400/60",
            )}>
            {lang}
          </button>
        );
      })}
    </div>
  );
}

export function TranslationFields({ languages, value, reveal, children }: {
  languages: string[];
  value: (language: string) => string;
  reveal?: string;
  children: (language: string) => ReactNode;
}) {
  const [open, setOpen] = useState<string[]>([]);
  useEffect(() => {
    if (reveal) setOpen((items) => items.includes(reveal) ? items : [...items, reveal]);
  }, [reveal]);
  if (!languages.length) return null;
  return (
    <div className="mt-2 space-y-1">
      <LanguageTabs languages={languages} active={open} value={value} className="px-1"
        onToggle={(lang) => setOpen((items) => items.includes(lang) ? items.filter((item) => item !== lang) : [...items, lang])} />
      {open.filter((lang) => languages.includes(lang)).map((lang) => (
        <div key={lang} className="flex items-baseline gap-1.5 rounded-md border border-stone-200 bg-background px-1.5 py-1 animate-in fade-in-0 slide-in-from-top-1">
          <span className="w-5 shrink-0 leading-none text-[11px] font-semibold uppercase text-stone-400">{lang}</span>
          {children(lang)}
        </div>
      ))}
    </div>
  );
}
